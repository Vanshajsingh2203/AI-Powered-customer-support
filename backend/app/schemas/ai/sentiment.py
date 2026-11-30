from pydantic import BaseModel, Field, ConfigDict
from typing import Literal


class TicketReplyAnalysis(BaseModel):
    """Internal AI output used to draft a suggested reply.

    The model first judges the customer's sentiment and emotion, then
    drafts a reply in a matching tone. This schema is internal only:
    the sentiment fields are never returned by the public API.
    """

    customer_sentiment: Literal["POSITIVE", "NEUTRAL", "NEGATIVE"] = Field(
        ...,
        description="Overall customer sentiment, judged from the customer's own messages.",
    )
    customer_emotion: Literal["FRUSTRATED", "ANGRY", "SATISFIED", "CONFUSED", "NONE"] = Field(
        ...,
        description="Main emotion the customer expresses, or NONE if no clear emotion.",
    )
    sentiment_confidence: float = Field(
        ...,
        ge=0.0,
        le=1.0,
        description="Confidence score between 0 and 1 for the sentiment judgement.",
    )
    sentiment_reasoning: str = Field(
        ...,
        min_length=1,
        max_length=1000,
        description="Brief explanation of why this sentiment and emotion were chosen.",
    )
    suggested_reply: str = Field(
        ...,
        min_length=1,
        max_length=2000,
        description="Draft reply text for the agent to review and send.",
    )
    reply_confidence: float = Field(
        ...,
        ge=0.0,
        le=1.0,
        description="Confidence score between 0 and 1 for the suggested reply.",
    )
    reply_reasoning: str = Field(
        ...,
        min_length=1,
        max_length=1000,
        description="Brief explanation of why this reply was suggested.",
    )


class TicketSuggestedReply(BaseModel):
    """Public AI-generated suggested reply for a support ticket.

    Provides a draft reply that an agent can review, edit, and send
    to the customer. The reply is never sent automatically.
    """

    suggested_reply: str = Field(
        ...,
        min_length=1,
        max_length=2000,
        description="Draft reply text for the agent to review and send.",
    )
    confidence: float = Field(
        ...,
        ge=0.0,
        le=1.0,
        description="Confidence score between 0 and 1 for the suggested reply.",
    )
    reasoning: str = Field(
        ...,
        min_length=1,
        max_length=1000,
        description="Brief explanation of why this reply was suggested.",
    )

    model_config = ConfigDict(
        json_schema_extra={
            "example": {
                "suggested_reply": "Hello, I'm sorry to hear about the duplicate charge on your account. Could you share the dates of both charges so we can look into this for you?",
                "confidence": 0.85,
                "reasoning": "The customer is frustrated about a duplicate charge, so the reply acknowledges the issue, apologises, and asks for the details needed to investigate.",
            }
        }
    )
