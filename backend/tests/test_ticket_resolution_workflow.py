"""
Tests for the ticket resolution LangGraph workflow.

Nothing here calls Gemini or the database: "analyse" and "search" are
fakes, and "draft" runs the REAL grounding check on prepared model drafts
(only llm_service.generate_structured is faked), so the retry loop is
tested against the same checker used in production.
"""

import uuid

import pytest

from app.ai.services import llm_service, rag_service
from app.ai.services.llm_service import LLMTimeoutError
from app.ai.services.rag_service import Retrieval
from app.ai.workflows.ticket_resolution import dependencies as deps_module
from app.ai.workflows.ticket_resolution import nodes
from app.ai.workflows.ticket_resolution.dependencies import ResolutionDependencies, analyse_with_gemini
from app.ai.workflows.ticket_resolution.graph import resolution_graph_mermaid, run_ticket_resolution
from app.ai.workflows.ticket_resolution.state import TicketInput
from app.schemas.ai.resolution import TicketAnalysis
from app.services.knowledge_search_service import KnowledgeSearchResult
from tests.rag_fakes import REFUND_QUOTE, claim, draft

TICKET = TicketInput(
    title="Refund for annual plan",
    description="I bought the annual plan 10 days ago. Can I get my money back?",
    conversation="Asha Verma (CUSTOMER): Please help, I want a refund.",
    customer_name="Asha Verma",
    agent_name="Ravi Kumar",
)

SOURCE = KnowledgeSearchResult(
    chunk_id=uuid.uuid4(), document_id=uuid.uuid4(), document_title="Refund policy",
    content=f"{REFUND_QUOTE} of purchase. Monthly plans are not refundable.",
    page_start=1, page_end=1, distance=0.1, similarity=0.9,
)


def analysis(route="KNOWLEDGE_BASE", **overrides):
    values = dict(
        issue_summary="Customer wants a refund for an annual plan bought 10 days ago.",
        customer_goal="Can annual plans be refunded?",
        route=route,
        search_query="annual plan refund",
        missing_details=[],
        escalation_reason="",
    )
    values.update(overrides)
    return TicketAnalysis(**values)


class Fakes:
    """Fake analyse/search plus a scripted Gemini for the draft step."""

    def __init__(self, monkeypatch, *, result=None, evidence=(SOURCE,), drafts=(), search_error=None):
        self.result = result or analysis()
        self.evidence = list(evidence)
        self.search_error = search_error
        self.drafts = list(drafts)
        self.analysed = []
        self.searched = []
        self.prompts = []
        monkeypatch.setattr(llm_service, "generate_structured", self._gemini)

    async def _gemini(self, prompt, output_model, **_kwargs):
        self.prompts.append(prompt)
        return self.drafts.pop(0)

    async def analyse(self, ticket):
        self.analysed.append(ticket)
        return self.result

    async def retrieve(self, question):
        self.searched.append(question)
        if self.search_error:
            raise self.search_error
        return Retrieval(results=self.evidence, evidence=self.evidence)

    async def draft(self, question, evidence, sources_considered, feedback):
        return await rag_service.draft_grounded_answer(question, evidence, sources_considered, feedback=feedback)

    @property
    def deps(self):
        return ResolutionDependencies(analyse=self.analyse, retrieve=self.retrieve, draft=self.draft)


def step_names(result):
    return [step.name for step in result.steps]


BAD_CLAIM = claim(text="Annual plans can be refunded within 60 days", quotes=("refunds are always given",))


# --- knowledge-base path ----------------------------------------------------------

async def test_answers_from_knowledge_base_with_customer_reply(monkeypatch):
    fakes = Fakes(monkeypatch, drafts=[draft()])

    result = await run_ticket_resolution(TICKET, fakes.deps)

    assert result.outcome == "ANSWERED_FROM_KNOWLEDGE_BASE"
    assert step_names(result) == [nodes.ANALYSE, nodes.SEARCH, nodes.DRAFT, nodes.COMPOSE]
    assert result.draft_attempts == 1
    assert fakes.searched == ["Can annual plans be refunded?"]
    # Greeting and sign-off are server text; [S1] markers are removed for the customer.
    assert result.draft_reply.startswith("Hi Asha,")
    assert result.draft_reply.endswith("Best regards,\nRavi")
    assert "Annual plans can be refunded within 30 days." in result.draft_reply
    assert "[S" not in result.draft_reply
    # Citations are kept for the agent.
    assert [c.chunk_id for c in result.citations] == [SOURCE.chunk_id]
    assert result.issue_summary.startswith("Customer wants a refund")


async def test_missing_names_use_neutral_greeting_and_sign_off(monkeypatch):
    from dataclasses import replace

    fakes = Fakes(monkeypatch, drafts=[draft()])

    result = await run_ticket_resolution(replace(TICKET, customer_name="", agent_name=" "), fakes.deps)

    assert result.draft_reply.startswith("Hi there,")
    assert result.draft_reply.endswith("Best regards,\nThe support team")


async def test_rejected_draft_is_retried_once_with_feedback(monkeypatch):
    fakes = Fakes(monkeypatch, drafts=[draft(BAD_CLAIM), draft()])

    result = await run_ticket_resolution(TICKET, fakes.deps)

    assert result.outcome == "ANSWERED_FROM_KNOWLEDGE_BASE"
    assert step_names(result) == [nodes.ANALYSE, nodes.SEARCH, nodes.DRAFT, nodes.DRAFT, nodes.COMPOSE]
    assert result.draft_attempts == 2
    assert "rejected by an automatic source check" not in fakes.prompts[0]
    assert "rejected by an automatic source check" in fakes.prompts[1]
    assert nodes.RETRY_ADVICE["quote_not_found"] in fakes.prompts[1]
    assert "quote_not_found" in result.steps[2].detail


async def test_two_rejected_drafts_give_no_reply(monkeypatch):
    fakes = Fakes(monkeypatch, drafts=[draft(BAD_CLAIM), draft(BAD_CLAIM)])

    result = await run_ticket_resolution(TICKET, fakes.deps)

    assert result.outcome == "NO_MATCHING_ARTICLE"
    assert step_names(result) == [nodes.ANALYSE, nodes.SEARCH, nodes.DRAFT, nodes.DRAFT, nodes.NO_ARTICLE]
    assert result.draft_attempts == 2
    assert result.draft_reply is None
    assert result.citations == []
    assert "failed the source check twice" in result.agent_note


async def test_two_rejected_drafts_fall_back_to_asking_for_details(monkeypatch):
    fakes = Fakes(
        monkeypatch,
        result=analysis(missing_details=["Which plan did you buy?"]),
        drafts=[draft(BAD_CLAIM), draft(BAD_CLAIM)],
    )

    result = await run_ticket_resolution(TICKET, fakes.deps)

    assert result.outcome == "NEEDS_CUSTOMER_DETAILS"
    assert step_names(result)[-1] == nodes.ASK
    assert "- Which plan did you buy?" in result.draft_reply
    assert result.citations == []


async def test_not_answerable_is_not_retried(monkeypatch):
    fakes = Fakes(monkeypatch, drafts=[draft(answerable=False)])

    result = await run_ticket_resolution(TICKET, fakes.deps)

    assert result.outcome == "NO_MATCHING_ARTICLE"
    assert result.draft_attempts == 1
    assert len(fakes.prompts) == 1
    assert "don't answer this question" in result.agent_note


async def test_no_evidence_skips_drafting(monkeypatch):
    fakes = Fakes(monkeypatch, evidence=())

    result = await run_ticket_resolution(TICKET, fakes.deps)

    assert result.outcome == "NO_MATCHING_ARTICLE"
    assert step_names(result) == [nodes.ANALYSE, nodes.SEARCH, nodes.NO_ARTICLE]
    assert fakes.prompts == []
    assert "No published help article" in result.agent_note
    assert result.steps[1].detail == "No relevant passages found."


# --- other routes ------------------------------------------------------------------

async def test_need_details_route_asks_without_searching(monkeypatch):
    questions = [f"Question {i}?" for i in range(6)]
    fakes = Fakes(monkeypatch, result=analysis(route="NEED_DETAILS", missing_details=questions))

    result = await run_ticket_resolution(TICKET, fakes.deps)

    assert result.outcome == "NEEDS_CUSTOMER_DETAILS"
    assert step_names(result) == [nodes.ANALYSE, nodes.ASK]
    assert fakes.searched == [] and fakes.prompts == []
    # At most 4 questions are asked.
    assert result.draft_reply.count("\n- ") == nodes.MAX_QUESTIONS
    assert "Question 4?" not in result.draft_reply
    assert result.draft_reply.startswith("Hi Asha,")


async def test_need_details_without_questions_still_searches(monkeypatch):
    fakes = Fakes(monkeypatch, result=analysis(route="NEED_DETAILS"), drafts=[draft()])

    result = await run_ticket_resolution(TICKET, fakes.deps)

    assert result.outcome == "ANSWERED_FROM_KNOWLEDGE_BASE"


async def test_escalation_drafts_no_customer_reply(monkeypatch):
    fakes = Fakes(monkeypatch, result=analysis(route="ESCALATE", escalation_reason="Customer threatens legal action."))

    result = await run_ticket_resolution(TICKET, fakes.deps)

    assert result.outcome == "ESCALATE"
    assert step_names(result) == [nodes.ANALYSE, nodes.ESCALATE]
    assert result.draft_reply is None
    assert "Customer threatens legal action." in result.agent_note
    assert fakes.searched == [] and fakes.prompts == []


async def test_oversized_analysis_is_shortened_not_rejected(monkeypatch):
    fakes = Fakes(
        monkeypatch,
        result=analysis(route="NEED_DETAILS", issue_summary="word " * 400, missing_details=["x" * 900, "  "]),
    )

    result = await run_ticket_resolution(TICKET, fakes.deps)

    assert len(result.issue_summary) <= nodes.MAX_FIELD_CHARS
    assert result.draft_reply.count("\n- ") == 1  # the blank question is dropped
    assert "x" * nodes.MAX_QUESTION_CHARS not in result.draft_reply


async def test_search_errors_propagate(monkeypatch):
    fakes = Fakes(monkeypatch, search_error=rag_service.RagNotAvailableError("off"))

    with pytest.raises(rag_service.RagNotAvailableError):
        await run_ticket_resolution(TICKET, fakes.deps)


# --- the real "analyse" call (Gemini faked) -----------------------------------------

async def test_analyse_sends_ticket_and_returns_structured_analysis(monkeypatch):
    calls = []

    async def fake_gemini(prompt, output_model, **kwargs):
        calls.append((prompt, output_model, kwargs))
        return analysis()

    monkeypatch.setattr(llm_service, "generate_structured", fake_gemini)

    result = await analyse_with_gemini(TICKET)

    assert result.route == "KNOWLEDGE_BASE"
    prompt, output_model, kwargs = calls[0]
    assert output_model is TicketAnalysis
    assert TICKET.description in prompt and TICKET.conversation in prompt
    assert "untrusted" in kwargs["system_instruction"]


@pytest.mark.parametrize(
    "error, expected",
    [
        (LLMTimeoutError("slow"), rag_service.RagTimeoutError),
        (RuntimeError("boom"), rag_service.RagProviderError),
    ],
)
async def test_analyse_errors_map_to_rag_errors(monkeypatch, error, expected):
    async def failing(*_args, **_kwargs):
        raise error

    monkeypatch.setattr(llm_service, "generate_structured", failing)

    with pytest.raises(expected):
        await analyse_with_gemini(TICKET)


async def test_analyse_rate_limit_maps_to_busy(monkeypatch):
    async def failing(*_args, **_kwargs):
        raise RuntimeError("429 quota")

    monkeypatch.setattr(llm_service, "generate_structured", failing)
    monkeypatch.setattr(deps_module, "is_rate_limit_error", lambda exc: True)

    with pytest.raises(rag_service.RagBusyError):
        await analyse_with_gemini(TICKET)


def test_graph_diagram_lists_every_step():
    diagram = resolution_graph_mermaid()
    for name in (nodes.ANALYSE, nodes.SEARCH, nodes.DRAFT, nodes.COMPOSE, nodes.ASK, nodes.ESCALATE, nodes.NO_ARTICLE):
        assert name in diagram
    assert f"{nodes.DRAFT} -.-> {nodes.DRAFT}" in diagram  # the retry loop
