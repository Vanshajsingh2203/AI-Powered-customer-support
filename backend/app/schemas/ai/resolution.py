"""
Schemas for the ticket resolution assistant (LangGraph workflow).

TicketAnalysis is what the model returns in the "analyse" step. It is
untrusted: the workflow only uses `route` to pick the next step from a
fixed list, and length limits are applied in code (see workflow nodes),
so an oversized reply never fails with a parsing error.

The other models are the API response shown to the agent.
"""

from typing import Literal

from pydantic import BaseModel, Field

from app.schemas.ai.knowledge_answer import KnowledgeCitation

Route = Literal["KNOWLEDGE_BASE", "NEED_DETAILS", "ESCALATE"]

Outcome = Literal[
    "ANSWERED_FROM_KNOWLEDGE_BASE",  # a checked, cited reply was drafted
    "NEEDS_CUSTOMER_DETAILS",        # reply asks the customer for missing information
    "ESCALATE",                      # a person must handle it (no customer reply drafted)
    "NO_MATCHING_ARTICLE",           # nothing usable in the knowledge base; agent replies manually
]


class TicketAnalysis(BaseModel):
    """The model's reading of the ticket (step "analyse")."""

    issue_summary: str = Field(description="One or two sentences: what the problem is.")
    customer_goal: str = Field(
        description=(
            "What the customer wants to know or have done, written as a short question that a help "
            "article could answer, e.g. 'What should I do if my laptop shuts down when it gets hot?'"
        )
    )
    route: Route = Field(
        description=(
            "KNOWLEDGE_BASE if general help articles (how-to, troubleshooting, policies) could answer it. "
            "NEED_DETAILS if the customer must first give more information before anyone can help. "
            "ESCALATE if it needs a person: complaints, refund or compensation requests, legal or safety "
            "threats, account-specific actions, or anything an article cannot settle."
        )
    )
    search_query: str = Field(
        description="Words to search the help articles with, e.g. 'laptop shuts down overheating'. Empty if not KNOWLEDGE_BASE."
    )
    missing_details: list[str] = Field(
        description=(
            "Up to 4 short, polite questions to ask the customer for information that is missing "
            "(e.g. 'Which laptop model do you have?'). Empty if nothing is missing."
        )
    )
    escalation_reason: str = Field(description="Why a person must handle it. Empty unless route is ESCALATE.")


class ResolutionStep(BaseModel):
    """One box of the flowchart that ran, for the agent to see the path taken."""

    name: str
    label: str
    detail: str


class TicketResolutionResponse(BaseModel):
    outcome: Outcome
    issue_summary: str
    customer_goal: str
    # A reply for the agent to review, edit and send. None when no reply
    # should be drafted (escalation or no matching article).
    draft_reply: str | None
    # Shown only to the agent: what happened and what to do next.
    agent_note: str
    citations: list[KnowledgeCitation]
    steps: list[ResolutionStep]
    draft_attempts: int


class TicketResolutionStatus(BaseModel):
    enabled: bool
    message: str
