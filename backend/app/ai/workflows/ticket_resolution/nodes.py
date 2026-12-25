"""
The boxes ("nodes") of the ticket resolution flowchart and the decisions
("routers") that choose the next box.

A node is an async function: it reads the state and returns a dict with
the entries to update. A router is a plain function: it reads the state
and returns the NAME of the next node. Only routers make decisions, and
they only ever pick from a fixed list, so the model's output can steer the
flow but never invent a step.
"""

import re

from app.ai.services import grounding, rag_service
from app.ai.workflows.ticket_resolution.dependencies import ResolutionDependencies
from app.ai.workflows.ticket_resolution.state import ResolutionState
from app.schemas.ai.knowledge_answer import QUESTION_MAX_LENGTH, QUESTION_MIN_LENGTH
from app.schemas.ai.resolution import ResolutionStep, TicketAnalysis

MAX_DRAFT_ATTEMPTS = 2           # the first draft plus one retry
MAX_QUESTIONS = 4
MAX_FIELD_CHARS = 500
MAX_QUESTION_CHARS = 200

# Node names (used by graph.py and the routers).
ANALYSE = "analyse"
SEARCH = "search_knowledge_base"
DRAFT = "draft_answer"
COMPOSE = "compose_knowledge_reply"
ASK = "ask_for_details"
ESCALATE = "escalate"
NO_ARTICLE = "no_matching_article"

# Plain-language fixes for each grounding rejection, sent with a retry.
RETRY_ADVICE = {
    grounding.QUOTE_NOT_FOUND: "Copy every quote word for word from the source you cite.",
    grounding.QUOTE_IN_UNCITED_SOURCE: "Cite the source each quote actually comes from.",
    grounding.BORROWED_DETAIL: "A claim may only contain details stated by the sources it cites; cite every source a detail comes from.",
    grounding.UNSUPPORTED_DETAIL: "Do not add details that are not in the sources.",
    grounding.NUMBER_MISMATCH: "Keep numbers and time limits exactly as the quoted passage states them.",
    grounding.CURRENCY_MISMATCH: "Do not add prices or currencies that the quotes do not contain.",
    grounding.NEGATION_MISMATCH: "Keep words like 'not', 'never' and 'except' exactly as the quotes state them.",
    grounding.QUOTE_TOO_SHORT: "Each quote must be at least 3 words long.",
    grounding.QUOTE_UNRELATED: "Each quote must support the claim it belongs to.",
    grounding.NO_CLAIMS: "Give at least one claim, or set answerable to false.",
    grounding.NO_QUOTES: "Every claim needs at least one exact quote.",
    grounding.NO_SOURCE_IDS: "Every claim must list the source numbers it comes from.",
    grounding.INVALID_SOURCE_ID: "Only cite source numbers that appear in the sources.",
    rag_service.MALFORMED_REPLY: "Fill in every field of the answer format.",
}
# Rejections that a retry cannot fix: the sources simply do not answer it.
NOT_RETRYABLE = {rag_service.NOT_ANSWERABLE}


def _clip(text: str | None, limit: int = MAX_FIELD_CHARS) -> str:
    text = " ".join((text or "").split())
    return text if len(text) <= limit else text[: limit - 1].rstrip() + "…"


def _first_name(full_name: str) -> str:
    parts = (full_name or "").split()
    return parts[0] if parts else "there"


def _step(name: str, label: str, detail: str) -> list[ResolutionStep]:
    return [ResolutionStep(name=name, label=label, detail=detail)]


def _question(state: ResolutionState) -> str:
    """What to search the knowledge base for: the customer's goal, as a question."""
    analysis = state["analysis"]
    return analysis.customer_goal or analysis.search_query or state["ticket"].title


def _customer_reply(state: ResolutionState, body: str) -> str:
    """Greeting and sign-off are fixed text written here, never by the model."""
    ticket = state["ticket"]
    return (
        f"Hi {_first_name(ticket.customer_name)},\n\n"
        f"Thank you for contacting us.\n\n"
        f"{body}\n\n"
        f"If you have any other questions, just reply to this message.\n\n"
        f"Best regards,\n{_first_name(ticket.agent_name) if ticket.agent_name.strip() else 'The support team'}"
    )


def _plain_answer(answer_text: str) -> str:
    """Remove [S1]-style markers (they are for the agent, not the customer)."""
    text = answer_text.replace(rag_service.PARTIAL_ANSWER_NOTE, "")
    text = grounding.strip_markers(text)
    return re.sub(r"\s+([.,;:!?])", r"\1", text).strip()


class ResolutionNodes:
    """All nodes, sharing one set of dependencies (real or fake)."""

    def __init__(self, deps: ResolutionDependencies):
        self.deps = deps

    # --- boxes -------------------------------------------------------------------

    async def analyse(self, state: ResolutionState) -> dict:
        raw = await self.deps.analyse(state["ticket"])
        # Length limits are applied here, not in the schema, so an oversized
        # model reply is shortened instead of failing.
        analysis = TicketAnalysis(
            issue_summary=_clip(raw.issue_summary),
            customer_goal=_clip(raw.customer_goal, QUESTION_MAX_LENGTH),
            route=raw.route,
            search_query=_clip(raw.search_query, 200),
            missing_details=[
                _clip(q, MAX_QUESTION_CHARS) for q in (raw.missing_details or []) if q and q.strip()
            ][:MAX_QUESTIONS],
            escalation_reason=_clip(raw.escalation_reason),
        )
        labels = {
            "KNOWLEDGE_BASE": "can be answered from help articles",
            "NEED_DETAILS": "needs more details from the customer",
            "ESCALATE": "needs a person",
        }
        return {
            "analysis": analysis,
            "steps": _step(ANALYSE, "Read the ticket", f"AI: {labels[analysis.route]}."),
        }

    async def search_knowledge_base(self, state: ResolutionState) -> dict:
        retrieval = await self.deps.retrieve(_question(state))
        found = len(retrieval.evidence)
        detail = f"Found {found} relevant passage{'s' if found != 1 else ''}." if found else "No relevant passages found."
        return {"retrieval": retrieval, "steps": _step(SEARCH, "Searched the knowledge base", detail)}

    async def draft_answer(self, state: ResolutionState) -> dict:
        attempt = state.get("draft_attempts", 0) + 1
        previous = state.get("rejection_reasons", ())
        feedback = None
        if previous:
            fixes = sorted({RETRY_ADVICE[r] for r in previous if r in RETRY_ADVICE})
            feedback = "Your previous answer was rejected by an automatic source check. Fix this:\n- " + "\n- ".join(
                fixes or ["Make every claim match its quotes and cite every source it uses."]
            )
        retrieval = state["retrieval"]
        answer, reasons = await self.deps.draft(
            _question(state), retrieval.evidence, len(retrieval.results), feedback
        )
        if answer.status == "answered":
            detail = "Draft passed the source check."
        else:
            detail = "Draft failed the source check (" + ", ".join(sorted(set(reasons))) + ")."
        label = "Drafted a reply" if attempt == 1 else "Drafted the reply again"
        return {
            "answer": answer,
            "rejection_reasons": reasons,
            "draft_attempts": attempt,
            "steps": _step(DRAFT, label, detail),
        }

    async def compose_knowledge_reply(self, state: ResolutionState) -> dict:
        answer = state["answer"]
        partial = answer.answer.endswith(rag_service.PARTIAL_ANSWER_NOTE)
        notes = ["Every statement was checked against the cited help articles. Review it before sending."]
        if partial:
            notes.append("The articles cover only part of the question; add what is missing yourself.")
        if answer.has_conflicting_information:
            notes.append("The articles disagree on something; check the sources before sending.")
        return {
            "outcome": "ANSWERED_FROM_KNOWLEDGE_BASE",
            "draft_reply": _customer_reply(state, _plain_answer(answer.answer)),
            "agent_note": " ".join(notes),
            "steps": _step(COMPOSE, "Wrote the reply", "Cited reply ready for your review."),
        }

    async def ask_for_details(self, state: ResolutionState) -> dict:
        questions = state["analysis"].missing_details
        body = "To help us look into this, could you please tell us:\n" + "\n".join(f"- {q}" for q in questions)
        note = "The customer needs to give more information first."
        if state.get("retrieval") is not None:
            note = "No checked answer could be written from the help articles, so the reply asks for more details."
        return {
            "outcome": "NEEDS_CUSTOMER_DETAILS",
            "draft_reply": _customer_reply(state, body),
            "agent_note": note,
            "steps": _step(ASK, "Asked for details", f"Reply asks {len(questions)} question{'s' if len(questions) != 1 else ''}."),
        }

    async def escalate(self, state: ResolutionState) -> dict:
        reason = state["analysis"].escalation_reason or "The AI judged that a person should handle this ticket."
        return {
            "outcome": "ESCALATE",
            "draft_reply": None,
            "agent_note": f"Handle this ticket personally or pass it to a senior colleague. Reason: {reason}",
            "steps": _step(ESCALATE, "Recommended escalation", "No customer reply was drafted."),
        }

    async def no_matching_article(self, state: ResolutionState) -> dict:
        if rag_service.NOT_ANSWERABLE in state.get("rejection_reasons", ()):
            note = "Related help articles were found, but they don't answer this question. Reply manually."
        elif state.get("draft_attempts"):
            note = "A draft was written but failed the source check twice, so it is not shown. Reply manually."
        else:
            note = "No published help article covers this question. Reply manually, or add an article to the knowledge base."
        return {
            "outcome": "NO_MATCHING_ARTICLE",
            "draft_reply": None,
            "agent_note": note,
            "steps": _step(NO_ARTICLE, "No usable article", "No customer reply was drafted."),
        }


# --- routers (decisions) -------------------------------------------------------------

def route_after_analysis(state: ResolutionState) -> str:
    analysis = state["analysis"]
    if analysis.route == "ESCALATE":
        return ESCALATE
    if analysis.route == "NEED_DETAILS" and analysis.missing_details:
        return ASK
    if len(_question(state).strip()) >= QUESTION_MIN_LENGTH:
        return SEARCH
    return ASK if analysis.missing_details else NO_ARTICLE


def route_after_search(state: ResolutionState) -> str:
    if state["retrieval"].evidence:
        return DRAFT
    return ASK if state["analysis"].missing_details else NO_ARTICLE


def route_after_draft(state: ResolutionState) -> str:
    if state["answer"].status == "answered":
        return COMPOSE
    reasons = set(state.get("rejection_reasons", ()))
    if state.get("draft_attempts", 0) < MAX_DRAFT_ATTEMPTS and not reasons & NOT_RETRYABLE:
        return DRAFT  # loop back and try once more, with feedback
    return ASK if state["analysis"].missing_details else NO_ARTICLE
