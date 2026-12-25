"""
API tests for /api/v1/ai/ticket-resolution (the LangGraph resolution assistant).

Gemini is faked (one fake answers both the "analyse" and the "draft"
calls, picked by the requested output schema) and the query embedding is
faked; the knowledge-base search runs against the test database.
"""

import pytest
import pytest_asyncio
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker

from app.ai.services import embedding_service, llm_service
from app.ai.services.llm_service import LLMTimeoutError
from app.api.v1.endpoints import ai_resolution
from app.config import settings
from app.database.session import get_session_factory
from app.main import app as fastapi_app
from app.models import Ticket, TicketMessage
from app.schemas.ai.resolution import TicketAnalysis
from tests.rag_fakes import FakeEmbedQuery, add_document, draft, enable_rag

BASE = "/api/v1/ai/ticket-resolution"
REFUND = "Annual plans can be refunded within 30 days of the purchase date."
INTERNAL_NOTE = "INTERNAL: customer is on the watch list"


def analysis(route="KNOWLEDGE_BASE", **overrides):
    values = dict(
        issue_summary="Customer asks about refunding an annual plan.",
        customer_goal="Can annual plans be refunded?",
        route=route,
        search_query="annual plan refund",
        missing_details=[],
        escalation_reason="",
    )
    values.update(overrides)
    return TicketAnalysis(**values)


class FakeGemini:
    """Answers the analyse call with `result` and draft calls with `drafts` in order."""

    def __init__(self, result=None, drafts=None, error=None):
        self.result = result or analysis()
        self.drafts = list(drafts or [draft()])
        self.error = error
        self.calls = []

    async def __call__(self, prompt, output_model, **kwargs):
        self.calls.append({"prompt": prompt, "output_model": output_model, **kwargs})
        if self.error:
            raise self.error
        if output_model is TicketAnalysis:
            return self.result
        return self.drafts.pop(0)


def enable(monkeypatch, gemini=None, *, max_runs=5):
    enable_rag(monkeypatch)
    monkeypatch.setattr(settings, "TICKET_RESOLUTION_ENABLED", True)
    monkeypatch.setattr(settings, "TICKET_RESOLUTION_MAX_RUNS_PER_MINUTE", max_runs)
    gemini = gemini or FakeGemini()
    monkeypatch.setattr(embedding_service, "embed_query", FakeEmbedQuery())
    monkeypatch.setattr(llm_service, "generate_structured", gemini)
    return gemini


@pytest_asyncio.fixture
async def ai_client(client, db_session):
    factory = async_sessionmaker(
        bind=db_session.bind,
        class_=AsyncSession,
        expire_on_commit=False,
        autoflush=False,
        join_transaction_mode="create_savepoint",
    )
    fastapi_app.dependency_overrides[get_session_factory] = lambda: factory
    ai_resolution.run_rate_limiter.reset()
    yield client
    fastapi_app.dependency_overrides.pop(get_session_factory, None)
    ai_resolution.run_rate_limiter.reset()


@pytest_asyncio.fixture
async def setup(db_session, user_factory, auth_headers):
    """A customer's ticket assigned to an agent, with a public reply and an internal note."""
    customer = await user_factory(role="CUSTOMER", full_name="Asha Verma")
    agent = await user_factory(role="AGENT", full_name="Ravi Kumar")
    other_agent = await user_factory(role="AGENT")
    admin = await user_factory(role="ADMIN", full_name="Meera Admin")
    ticket = Ticket(
        title="Refund for my annual plan",
        description="I bought the annual plan last week. Can I get a refund?",
        customer_id=customer.id,
        assigned_agent_id=agent.id,
    )
    db_session.add(ticket)
    await db_session.flush()
    db_session.add_all([
        TicketMessage(ticket_id=ticket.id, sender_id=customer.id, content="Any update on my refund?"),
        TicketMessage(ticket_id=ticket.id, sender_id=agent.id, content=INTERNAL_NOTE, is_internal=True),
    ])
    await db_session.commit()
    await add_document(db_session, "Refund Policy", [(REFUND, [1.0, 0.0, 0.0], 2, 2)])
    return {
        "ticket": ticket,
        "url": f"{BASE}/tickets/{ticket.id}",
        "customer": auth_headers(customer),
        "agent": auth_headers(agent),
        "other_agent": auth_headers(other_agent),
        "admin": auth_headers(admin),
    }


# --- access ---------------------------------------------------------------------------

async def test_unauthenticated_requests_are_rejected(ai_client, setup):
    assert (await ai_client.get(f"{BASE}/status")).status_code in (401, 403)
    assert (await ai_client.post(setup["url"])).status_code in (401, 403)


async def test_customers_cannot_use_it(ai_client, setup, monkeypatch):
    gemini = enable(monkeypatch)
    assert (await ai_client.get(f"{BASE}/status", headers=setup["customer"])).status_code == 403
    assert (await ai_client.post(setup["url"], headers=setup["customer"])).status_code == 403
    assert gemini.calls == []


async def test_agent_not_assigned_gets_403(ai_client, setup, monkeypatch):
    gemini = enable(monkeypatch)
    response = await ai_client.post(setup["url"], headers=setup["other_agent"])
    assert response.status_code == 403
    assert gemini.calls == []


async def test_unknown_ticket_gets_404(ai_client, setup, monkeypatch):
    enable(monkeypatch)
    response = await ai_client.post(f"{BASE}/tickets/00000000-0000-0000-0000-000000000000", headers=setup["admin"])
    assert response.status_code == 404


# --- on/off -----------------------------------------------------------------------------

async def test_off_by_default_returns_503_without_ai_calls(ai_client, setup, monkeypatch):
    gemini = enable(monkeypatch)
    monkeypatch.setattr(settings, "TICKET_RESOLUTION_ENABLED", False)

    status_response = await ai_client.get(f"{BASE}/status", headers=setup["agent"])
    assert status_response.json()["enabled"] is False
    response = await ai_client.post(setup["url"], headers=setup["agent"])
    assert response.status_code == 503
    assert gemini.calls == []


async def test_needs_knowledge_assistant_enabled_too(ai_client, setup, monkeypatch):
    gemini = enable(monkeypatch)
    monkeypatch.setattr(settings, "KNOWLEDGE_RAG_ENABLED", False)

    assert (await ai_client.post(setup["url"], headers=setup["agent"])).status_code == 503
    assert gemini.calls == []


async def test_status_when_enabled(ai_client, setup, monkeypatch):
    enable(monkeypatch)
    response = await ai_client.get(f"{BASE}/status", headers=setup["agent"])
    assert response.status_code == 200
    assert response.json()["enabled"] is True


# --- a full run ---------------------------------------------------------------------------

async def test_assigned_agent_gets_cited_reply(ai_client, setup, monkeypatch):
    gemini = enable(monkeypatch)

    response = await ai_client.post(setup["url"], headers=setup["agent"])

    assert response.status_code == 200, response.text
    body = response.json()
    assert body["outcome"] == "ANSWERED_FROM_KNOWLEDGE_BASE"
    assert body["draft_reply"].startswith("Hi Asha,")
    assert body["draft_reply"].endswith("Best regards,\nRavi")
    assert "[S1]" not in body["draft_reply"]
    assert [c["document_title"] for c in body["citations"]] == ["Refund Policy"]
    assert [s["name"] for s in body["steps"]] == [
        "analyse", "search_knowledge_base", "draft_answer", "compose_knowledge_reply",
    ]
    # The analyse prompt has the ticket and the public reply, never the internal note.
    analyse_prompt = gemini.calls[0]["prompt"]
    assert "Can I get a refund?" in analyse_prompt
    assert "Any update on my refund?" in analyse_prompt
    assert all(INTERNAL_NOTE not in call["prompt"] for call in gemini.calls)


async def test_admin_can_run_on_any_ticket_and_escalation_has_no_reply(ai_client, setup, monkeypatch):
    enable(monkeypatch, FakeGemini(result=analysis(route="ESCALATE", escalation_reason="Legal threat.")))

    response = await ai_client.post(setup["url"], headers=setup["admin"])

    assert response.status_code == 200
    body = response.json()
    assert body["outcome"] == "ESCALATE"
    assert body["draft_reply"] is None
    assert "Legal threat." in body["agent_note"]


async def test_running_it_changes_nothing_in_the_ticket(ai_client, setup, monkeypatch, db_session):
    enable(monkeypatch)
    before = await ai_client.get(f"/api/v1/tickets/{setup['ticket'].id}/messages", headers=setup["agent"])

    assert (await ai_client.post(setup["url"], headers=setup["agent"])).status_code == 200

    after = await ai_client.get(f"/api/v1/tickets/{setup['ticket'].id}/messages", headers=setup["agent"])
    assert before.status_code == 200
    assert after.json() == before.json()  # nothing was sent to the customer


# --- limits and errors ------------------------------------------------------------------------

async def test_rate_limit_per_user(ai_client, setup, monkeypatch):
    enable(monkeypatch, FakeGemini(result=analysis(route="ESCALATE")), max_runs=1)

    assert (await ai_client.post(setup["url"], headers=setup["agent"])).status_code == 200
    second = await ai_client.post(setup["url"], headers=setup["agent"])
    assert second.status_code == 429
    assert second.headers["Retry-After"] == "60"
    # Another user has their own allowance.
    assert (await ai_client.post(setup["url"], headers=setup["admin"])).status_code == 200


@pytest.mark.parametrize(
    "error, expected",
    [(LLMTimeoutError("slow"), 504), (RuntimeError("provider down"), 502)],
)
async def test_provider_errors_are_mapped(ai_client, setup, monkeypatch, error, expected):
    enable(monkeypatch, FakeGemini(error=error))

    response = await ai_client.post(setup["url"], headers=setup["agent"])

    assert response.status_code == expected
    assert "provider down" not in response.text


async def test_unexpected_errors_give_a_safe_500(ai_client, setup, monkeypatch):
    enable(monkeypatch)

    async def broken(*_args, **_kwargs):
        raise KeyError("secret internal detail")

    monkeypatch.setattr(ai_resolution, "run_ticket_resolution", broken)

    response = await ai_client.post(setup["url"], headers=setup["agent"])

    assert response.status_code == 500
    assert "secret" not in response.text
