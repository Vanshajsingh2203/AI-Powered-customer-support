"""
Knowledge-base assistant API (question answering with citations).

Mounted at /api/v1/ai/knowledge (see app/api/v1/router.py), following the
blueprint's /api/v1/ai/... namespace. Every signed-in, active user may
ask: only published, READY knowledge is ever searched, so customers,
agents and admins see the same public help content. Admin document
management stays under /api/v1/admin/knowledge.

The feature is off unless enabled and fully configured; then every call
returns 503 and no AI provider is contacted.
"""

import logging

from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy.ext.asyncio import AsyncSession

from app.ai.services import rag_service
from app.config import settings
from app.core.background import SessionFactory
from app.core.permissions import require_roles
from app.core.rate_limit import SlidingWindowRateLimiter
from app.database.session import get_db, get_session_factory
from app.models.user import User
from app.schemas.ai.knowledge_answer import (
    KnowledgeAnswerResponse,
    KnowledgeAssistantStatus,
    KnowledgeCitation,
    KnowledgeQuestionRequest,
)

logger = logging.getLogger(__name__)

router = APIRouter()

ASSISTANT_ROLES = ("CUSTOMER", "AGENT", "ADMIN")

NOT_AVAILABLE_DETAIL = "The knowledge assistant is not available right now."
BUSY_DETAIL = "The knowledge assistant is busy right now. Please try again in a minute."
TIMEOUT_DETAIL = "The knowledge assistant took too long to answer. Please try again."
PROVIDER_DETAIL = "The knowledge assistant couldn't produce an answer right now. Please try again."
UNEXPECTED_DETAIL = "Something went wrong while answering your question. Please try again."
TOO_MANY_DETAIL = "You've asked several questions in a short time. Please wait a minute and try again."

# Per-user limit on questions, to protect the free AI quota.
question_rate_limiter = SlidingWindowRateLimiter(window_seconds=60)


@router.get("/status", response_model=KnowledgeAssistantStatus)
async def assistant_status(current_user: User = Depends(require_roles(*ASSISTANT_ROLES))):
    """Whether the assistant can be used. Never reveals configuration details."""
    if rag_service.unavailable_reason():
        return KnowledgeAssistantStatus(enabled=False, message=NOT_AVAILABLE_DETAIL)
    return KnowledgeAssistantStatus(enabled=True, message="Ask a question about our help articles.")


@router.post("/ask", response_model=KnowledgeAnswerResponse)
async def ask_knowledge_base(
    data: KnowledgeQuestionRequest,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_roles(*ASSISTANT_ROLES)),
    session_factory: SessionFactory = Depends(get_session_factory),
):
    """
    Answer a question from published knowledge-base articles, with citations.
    If the articles do not contain the answer, status is "insufficient_evidence".
    """
    # Authentication used the request session. End that read-only
    # transaction now so no database connection is held while Gemini works
    # (nothing was changed, so this commit writes nothing).
    await db.commit()

    reason = rag_service.unavailable_reason()
    if reason:
        logger.info("Knowledge assistant unavailable: %s", reason)
        raise HTTPException(status_code=status.HTTP_503_SERVICE_UNAVAILABLE, detail=NOT_AVAILABLE_DETAIL)

    if not question_rate_limiter.allow(str(current_user.id), settings.KNOWLEDGE_RAG_MAX_QUESTIONS_PER_MINUTE):
        raise HTTPException(
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            detail=TOO_MANY_DETAIL,
            headers={"Retry-After": "60"},
        )

    try:
        answer = await rag_service.answer_question(data.question, session_factory=session_factory)
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc))
    except rag_service.RagNotAvailableError:
        raise HTTPException(status_code=status.HTTP_503_SERVICE_UNAVAILABLE, detail=NOT_AVAILABLE_DETAIL)
    except rag_service.RagBusyError:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail=BUSY_DETAIL,
            headers={"Retry-After": "60"},
        )
    except rag_service.RagTimeoutError:
        raise HTTPException(status_code=status.HTTP_504_GATEWAY_TIMEOUT, detail=TIMEOUT_DETAIL)
    except rag_service.RagProviderError:
        logger.warning("Knowledge assistant provider failure for user %s", current_user.id)
        raise HTTPException(status_code=status.HTTP_502_BAD_GATEWAY, detail=PROVIDER_DETAIL)
    except Exception:
        # Full details go to the server log only, never to the client.
        logger.exception("Unexpected knowledge assistant error for user %s", current_user.id)
        raise HTTPException(status_code=status.HTTP_500_INTERNAL_SERVER_ERROR, detail=UNEXPECTED_DETAIL)

    return KnowledgeAnswerResponse(
        status=answer.status,
        answer=answer.answer,
        evidence_found=answer.evidence_found,
        has_conflicting_information=answer.has_conflicting_information,
        citations=[KnowledgeCitation(**citation.__dict__) for citation in answer.citations],
        notice=answer.notice,
        sources_considered=answer.sources_considered,
    )
