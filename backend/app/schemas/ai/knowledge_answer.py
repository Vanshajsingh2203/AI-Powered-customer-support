"""
Schemas for knowledge-base question answering (RAG).

KnowledgeAnswerDraft is what the model must return (structured output):
a list of claims, each one fact with the numbers of the sources that
state it and exact words copied from those sources. It is treated as
untrusted. The RAG service checks every claim against the retrieved
chunks (app/ai/services/grounding.py) and writes the final answer text
itself; the model never writes the answer shown to the user directly.

The claim fields are required, so the JSON schema sent to the model
tells it to always fill them (in live testing an optional `claims` was
sometimes left empty). There are no length limits: oversized values are
rejected by the grounding checks. A reply that does not match the schema
is treated by the RAG service as "not enough evidence", never as a
provider failure.

The other models are the API request/response.
"""

from typing import Literal
from uuid import UUID

from pydantic import BaseModel, Field, field_validator

QUESTION_MIN_LENGTH = 3
QUESTION_MAX_LENGTH = 1000


class KnowledgeClaim(BaseModel):
    """One fact from the answer, tied to the sources that state it."""

    text: str = Field(
        description=(
            "ONE short fact that helps answer the question, in plain words, using only what the cited "
            "sources say. No source markers. Do not add details from sources you do not cite."
        ),
    )
    source_ids: list[int] = Field(
        description="Numbers of the sources that state this fact, e.g. [2] for S2. Only numbers that were given.",
    )
    quotes: list[str] = Field(
        description=(
            "1 to 3 exact passages copied word for word from the cited sources that support this fact, "
            "each at least 3 words long. Do not change, shorten inside or join passages."
        ),
    )


class KnowledgeAnswerDraft(BaseModel):
    """Structured answer requested from the model."""

    answerable: bool = Field(
        description=(
            "True only if the numbered sources contain information that answers the question. "
            "False if they do not."
        ),
    )
    claims: list[KnowledgeClaim] = Field(
        description="The answer as separate facts, most important first, at most 10. Empty if not answerable.",
    )
    partially_answered: bool = Field(
        default=False,
        description="True if the sources answer only part of the question.",
    )
    conflicting_information: bool = Field(
        default=False,
        description="True if the sources disagree about something relevant to the question.",
    )


class KnowledgeQuestionRequest(BaseModel):
    question: str = Field(min_length=QUESTION_MIN_LENGTH, max_length=QUESTION_MAX_LENGTH)

    @field_validator("question")
    @classmethod
    def normalise_question(cls, value: str) -> str:
        value = " ".join(value.split())
        if len(value) < QUESTION_MIN_LENGTH:
            raise ValueError(f"Question must be at least {QUESTION_MIN_LENGTH} characters")
        return value


class KnowledgeCitation(BaseModel):
    source_number: int = Field(description="Matches the [S<number>] markers in the answer text.")
    document_id: UUID
    document_title: str
    chunk_id: UUID
    page_start: int
    page_end: int
    excerpt: str
    similarity: float


class KnowledgeAnswerResponse(BaseModel):
    status: Literal["answered", "insufficient_evidence"]
    answer: str
    # True only when the answer cites retrieved knowledge-base sources.
    # It means "based on these sources", not "verified as correct".
    evidence_found: bool
    has_conflicting_information: bool
    citations: list[KnowledgeCitation]
    notice: str
    sources_considered: int


class KnowledgeAssistantStatus(BaseModel):
    enabled: bool
    message: str
