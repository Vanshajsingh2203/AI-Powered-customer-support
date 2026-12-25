"""
The workflow's shared state: a "notebook" every step can read, and each
step returns only the entries it wants to add or change. LangGraph merges
those updates into the state before the next step runs.
"""

import operator
from dataclasses import dataclass
from typing import Annotated, TypedDict

from app.ai.services.rag_service import RagAnswer, Retrieval
from app.schemas.ai.resolution import Outcome, ResolutionStep, TicketAnalysis


@dataclass(frozen=True)
class TicketInput:
    """Everything the workflow knows about the ticket (loaded before it starts)."""

    title: str
    description: str
    # Public conversation only ("Name (ROLE): message" lines); internal
    # notes are never included because the result is a customer reply.
    conversation: str
    customer_name: str
    agent_name: str


class ResolutionState(TypedDict, total=False):
    ticket: TicketInput
    analysis: TicketAnalysis
    retrieval: Retrieval
    answer: RagAnswer
    rejection_reasons: tuple[str, ...]
    draft_attempts: int
    # The final result, written by the last step.
    outcome: Outcome
    draft_reply: str | None
    agent_note: str
    # operator.add makes LangGraph APPEND each step's entries instead of
    # replacing the list, so this becomes a log of the path taken.
    steps: Annotated[list[ResolutionStep], operator.add]
