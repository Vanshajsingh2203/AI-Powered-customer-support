"""
API tests for /api/v1/ai/knowledge (the knowledge-base assistant).

Uses fakes for the query embedding and the language model (no Gemini).
"""

import pytest
import pytest_asyncio
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker

from app.ai.services import rag_service
from app.ai.services.embedding_service import EmbeddingRateLimitError
from app.api.v1.endpoints import ai_knowledge
from app.config import settings
from app.database.session import get_session_factory
from app.main import app as fastapi_app
from app.services import knowledge_search_service
from tests.rag_fakes import FakeEmbedQuery, FakeLLM, add_document, draft, enable_rag, install

BASE = "/api/v1/ai/knowledge"
REFUND = "Annual plans can be refunded within 30 days of the purchase date."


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
    ai_knowledge.question_rate_limiter.reset()
    yield client
    fastapi_app.dependency_overrides.pop(get_session_factory, None)
    ai_knowledge.question_rate_limiter.reset()


@pytest_asyncio.fixture
async def customer_headers(user_factory, auth_headers, db_session):
    user = await user_factory(role="CUSTOMER")
    await db_session.commit()
    return auth_headers(user)


@pytest_asyncio.fixture
async def knowledge(db_session):
    await add_document(db_session, "Refund Policy", [(REFUND, [1.0, 0.0, 0.0], 2, 2)])
    await add_document(
        db_session, "Unpublished Draft", [("SECRET unpublished pricing", [1.0, 0.0, 0.0], 1, 1)], published=False
    )
    # A first-time upload still being processed is never published, and a
    # failed one is excluded. (A published document that is being
    # *re*processed keeps serving its previous version; see the search tests.)
    await add_document(
        db_session, "Being Processed", [("PENDING document text", [1.0, 0.0, 0.0], 1, 1)],
        status="PENDING", published=False,
    )
    await add_document(
        db_session, "Failed Upload", [("FAILED document text", [1.0, 0.0, 0.0], 1, 1)], status="FAILED"
    )


async def ask(client, headers, question="How long do I have to request a refund?"):
    return await client.post(f"{BASE}/ask", json={"question": question}, headers=headers)


# --- authentication and roles ---------------------------------------------------

async def test_unauthenticated_requests_are_rejected(ai_client):
    assert (await ai_client.get(f"{BASE}/status")).status_code in (401, 403)
    assert (await ai_client.post(f"{BASE}/ask", json={"question": "refund?"})).status_code in (401, 403)


@pytest.mark.parametrize("role", ["CUSTOMER", "AGENT", "ADMIN"])
async def test_every_signed_in_role_can_ask(ai_client, monkeypatch, knowledge, user_factory, auth_headers, db_session, role):
    enable_rag(monkeypatch)
    install(monkeypatch)
    user = await user_factory(role=role)
    await db_session.commit()

    response = await ask(ai_client, auth_headers(user))

    assert response.status_code == 200, response.text
    assert response.json()["status"] == "answered"


async def test_customers_still_cannot_manage_documents(ai_client, customer_headers):
    response = await ai_client.get("/api/v1/admin/knowledge/documents", headers=customer_headers)
    assert response.status_code == 403


# --- successful answers ---------------------------------------------------------

async def test_successful_answer_with_citations(ai_client, monkeypatch, knowledge, customer_headers):
    enable_rag(monkeypatch)
    install(monkeypatch)

    response = await ask(ai_client, customer_headers)

    assert response.status_code == 200, response.text
    body = response.json()
    assert body["status"] == "answered"
    assert body["evidence_found"] is True
    assert body["answer"] == "Annual plans can be refunded within 30 days [S1]."
    assert body["notice"] == rag_service.ANSWERED_NOTICE
    assert body["has_conflicting_information"] is False
    [citation] = body["citations"]
    assert citation["source_number"] == 1
    assert citation["document_title"] == "Refund Policy"
    assert (citation["page_start"], citation["page_end"]) == (2, 2)
    assert citation["excerpt"] == REFUND
    assert set(citation) == {
        "source_number", "document_id", "document_title", "chunk_id",
        "page_start", "page_end", "excerpt", "similarity",
    }


async def test_unpublished_and_unready_documents_never_reach_the_answer(ai_client, monkeypatch, knowledge, customer_headers):
    """Permissions are applied during retrieval, not after generation."""
    enable_rag(monkeypatch)
    embed, llm = install(monkeypatch)

    response = await ask(ai_client, customer_headers)

    prompt = llm.calls[0]["prompt"]
    assert "SECRET" not in prompt and "PENDING document text" not in prompt
    assert "FAILED document text" not in prompt
    assert "SECRET" not in response.text
    assert [c["document_title"] for c in response.json()["citations"]] == ["Refund Policy"]
    assert response.json()["sources_considered"] == 1


async def test_insufficient_evidence_response(ai_client, monkeypatch, knowledge, customer_headers):
    enable_rag(monkeypatch)
    install(monkeypatch, embed=FakeEmbedQuery([0.0, 0.0, 1.0]))

    response = await ask(ai_client, customer_headers, "Do you offer a student discount?")

    assert response.status_code == 200
    body = response.json()
    assert body["status"] == "insufficient_evidence"
    assert body["evidence_found"] is False
    assert body["citations"] == []
    assert body["answer"] == rag_service.INSUFFICIENT_EVIDENCE_ANSWER
    assert body["notice"] == rag_service.INSUFFICIENT_NOTICE


async def test_empty_knowledge_base_returns_insufficient_evidence(ai_client, monkeypatch, customer_headers):
    enable_rag(monkeypatch)
    embed, llm = install(monkeypatch)

    response = await ask(ai_client, customer_headers)

    assert response.status_code == 200
    assert response.json()["status"] == "insufficient_evidence"
    assert llm.calls == []


# --- request validation -----------------------------------------------------------

@pytest.mark.parametrize("payload", [{}, {"question": ""}, {"question": "  a "}, {"question": "x" * 1001}, {"question": 5}])
async def test_invalid_requests_return_422(ai_client, monkeypatch, customer_headers, payload):
    enable_rag(monkeypatch)
    embed, llm = install(monkeypatch)

    response = await ai_client.post(f"{BASE}/ask", json=payload, headers=customer_headers)

    assert response.status_code == 422
    assert embed.calls == []


async def test_question_whitespace_is_normalised(ai_client, monkeypatch, knowledge, customer_headers):
    enable_rag(monkeypatch)
    embed, llm = install(monkeypatch)

    await ask(ai_client, customer_headers, "  How   long\n for a refund?  ")

    assert embed.calls[0]["text"] == "How long for a refund?"


# --- disabled feature and configuration --------------------------------------------

async def test_status_reports_disabled_without_details(ai_client, customer_headers):
    response = await ai_client.get(f"{BASE}/status", headers=customer_headers)

    assert response.status_code == 200
    assert response.json() == {"enabled": False, "message": ai_knowledge.NOT_AVAILABLE_DETAIL}


async def test_status_reports_enabled(ai_client, monkeypatch, customer_headers):
    enable_rag(monkeypatch)
    response = await ai_client.get(f"{BASE}/status", headers=customer_headers)
    assert response.json()["enabled"] is True


async def test_disabled_feature_returns_503_and_calls_nothing(ai_client, monkeypatch, knowledge, customer_headers):
    embed, llm = install(monkeypatch)  # RAG stays disabled (conftest default)

    response = await ask(ai_client, customer_headers)

    assert response.status_code == 503
    assert response.json()["detail"] == ai_knowledge.NOT_AVAILABLE_DETAIL
    assert embed.calls == [] and llm.calls == []


async def test_invalid_configuration_returns_503_without_details(ai_client, monkeypatch, knowledge, customer_headers):
    enable_rag(monkeypatch)
    monkeypatch.setattr(settings, "KNOWLEDGE_RAG_MIN_SIMILARITY", None)
    embed, llm = install(monkeypatch)

    response = await ask(ai_client, customer_headers)

    assert response.status_code == 503
    assert "MIN_SIMILARITY" not in response.text
    assert embed.calls == []


# --- provider failures and safe errors ------------------------------------------------

@pytest.mark.parametrize(
    "error, status_code, detail",
    [
        (rag_service.RagBusyError("quota"), 503, ai_knowledge.BUSY_DETAIL),
        (rag_service.RagTimeoutError("slow"), 504, ai_knowledge.TIMEOUT_DETAIL),
        (rag_service.RagProviderError("bad"), 502, ai_knowledge.PROVIDER_DETAIL),
        (RuntimeError("password=hunter2 at db.internal:5432"), 500, ai_knowledge.UNEXPECTED_DETAIL),
    ],
)
async def test_failures_return_safe_messages(ai_client, monkeypatch, customer_headers, error, status_code, detail):
    enable_rag(monkeypatch)

    async def failing(question, *, session_factory):
        raise error

    monkeypatch.setattr(rag_service, "answer_question", failing)

    response = await ask(ai_client, customer_headers)

    assert response.status_code == status_code
    assert response.json() == {"detail": detail}
    assert "hunter2" not in response.text


async def test_busy_response_suggests_retry_after(ai_client, monkeypatch, customer_headers):
    enable_rag(monkeypatch)
    install(monkeypatch, embed=FakeEmbedQuery(error=EmbeddingRateLimitError("429")))

    response = await ask(ai_client, customer_headers)

    assert response.status_code == 503
    assert response.headers["retry-after"] == "60"


async def test_llm_timeout_end_to_end(ai_client, monkeypatch, knowledge, customer_headers):
    from app.ai.services.llm_service import LLMTimeoutError

    enable_rag(monkeypatch)
    install(monkeypatch, llm=FakeLLM(error=LLMTimeoutError("slow")))

    response = await ask(ai_client, customer_headers)

    assert response.status_code == 504


async def test_database_error_during_search_is_hidden(ai_client, monkeypatch, customer_headers):
    enable_rag(monkeypatch)
    install(monkeypatch)

    async def broken_search(*args, **kwargs):
        raise RuntimeError("relation knowledge_chunks does not exist")

    monkeypatch.setattr(knowledge_search_service, "search_chunks", broken_search)

    response = await ask(ai_client, customer_headers)

    assert response.status_code == 500
    assert "knowledge_chunks" not in response.text


# --- per-user rate limit -----------------------------------------------------------------

async def test_per_user_question_limit(ai_client, monkeypatch, knowledge, customer_headers, user_factory, auth_headers, db_session):
    enable_rag(monkeypatch)
    monkeypatch.setattr(settings, "KNOWLEDGE_RAG_MAX_QUESTIONS_PER_MINUTE", 2)
    embed, llm = install(monkeypatch)

    assert (await ask(ai_client, customer_headers)).status_code == 200
    assert (await ask(ai_client, customer_headers)).status_code == 200
    limited = await ask(ai_client, customer_headers)
    assert limited.status_code == 429
    assert limited.headers["retry-after"] == "60"
    assert len(llm.calls) == 2  # the limited request used no quota

    other = await user_factory(role="CUSTOMER")
    await db_session.commit()
    assert (await ask(ai_client, auth_headers(other))).status_code == 200  # limits are per user


def test_rate_limiter_window_slides():
    from app.core.rate_limit import SlidingWindowRateLimiter

    now = [0.0]
    limiter = SlidingWindowRateLimiter(window_seconds=60, clock=lambda: now[0])
    assert limiter.allow("u", 2) and limiter.allow("u", 2)
    assert not limiter.allow("u", 2)
    now[0] = 59.9
    assert not limiter.allow("u", 2)
    now[0] = 60.0
    assert limiter.allow("u", 2)
