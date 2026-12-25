"""
Ticket resolution assistant API (the LangGraph workflow).

Mounted at /api/v1/ai/ticket-resolution (see app/api/v1/router.py).
For staff only: admins on any ticket, agents on tickets assigned to them.
The result is a suggestion shown to the agent; nothing is sent to the
customer from here.

Off unless TICKET_RESOLUTION_ENABLED is true AND the knowledge-base
assistant (RAG) is enabled and configured; otherwise every run returns 503
and no AI provider is contacted.
"""

import logging
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy.ext.asyncio import AsyncSession

from app.ai.services import rag_service
from app.ai.workflows.ticket_resolution import TicketInput, run_ticket_resolution
from app.ai.workflows.ticket_resolution.dependencies import default_dependencies
from app.config import settings
from app.core.background import SessionFactory
from app.core.permissions import require_roles
from app.core.rate_limit import SlidingWindowRateLimiter
from app.database.session import get_db, get_session_factory
from app.models.user import User
from app.schemas.ai.resolution import TicketResolutionResponse, TicketResolutionStatus
from app.services.ticket_ai_context_service import ticket_ai_context_service

logger = logging.getLogger(__name__)

router = APIRouter()

STAFF_ROLES = ("AGENT", "ADMIN")

NOT_AVAILABLE_DETAIL = "The resolution assistant is not available right now."
BUSY_DETAIL = "The resolution assistant is busy right now. Please try again in a minute."
TIMEOUT_DETAIL = "The resolution assistant took too long. Please try again."
PROVIDER_DETAIL = "The resolution assistant couldn't finish right now. Please try again."
UNEXPECTED_DETAIL = "Something went wrong while preparing the suggestion. Please try again."
TOO_MANY_DETAIL = "You've run the assistant several times in a short time. Please wait a minute and try again."
FORBIDDEN_DETAIL = "Not authorized to use the resolution assistant for this ticket"

# Per-user limit on runs: one run can make up to 3 Gemini calls.
run_rate_limiter = SlidingWindowRateLimiter(window_seconds=60)


def unavailable_reason() -> str | None:
    """Why the assistant can't run (for logs only), or None if it can."""
    if not settings.TICKET_RESOLUTION_ENABLED:
        return "TICKET_RESOLUTION_ENABLED is false"
    return rag_service.unavailable_reason()


@router.get("/status", response_model=TicketResolutionStatus)
async def resolution_status(current_user: User = Depends(require_roles(*STAFF_ROLES))):
    """Whether the assistant can be used. Never reveals configuration details."""
    if unavailable_reason():
        return TicketResolutionStatus(enabled=False, message=NOT_AVAILABLE_DETAIL)
    return TicketResolutionStatus(enabled=True, message="Suggest a reply from the knowledge base.")


@router.post("/tickets/{ticket_id}", response_model=TicketResolutionResponse)
async def resolve_ticket(
    ticket_id: UUID,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_roles(*STAFF_ROLES)),
    session_factory: SessionFactory = Depends(get_session_factory),
):
    """
    Run the resolution workflow on a ticket and return a suggested reply
    (or advice to ask for details / escalate) for the agent to review.
    """
    reason = unavailable_reason()
    if reason:
        logger.info("Ticket resolution unavailable: %s", reason)
        raise HTTPException(status_code=status.HTTP_503_SERVICE_UNAVAILABLE, detail=NOT_AVAILABLE_DETAIL)

    try:
        ticket = await ticket_ai_context_service.get_ticket_for_ai(db, ticket_id, current_user)
    except PermissionError:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail=FORBIDDEN_DETAIL)
    if ticket is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Ticket not found")

    if not run_rate_limiter.allow(str(current_user.id), settings.TICKET_RESOLUTION_MAX_RUNS_PER_MINUTE):
        raise HTTPException(
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            detail=TOO_MANY_DETAIL,
            headers={"Retry-After": "60"},
        )

    # Public messages only: the result may become a customer reply, so
    # internal notes must never reach the prompt.
    messages = await ticket_ai_context_service.get_reply_messages(db, ticket_id)
    customer = await db.get(User, ticket.customer_id)
    ticket_input = TicketInput(
        title=ticket.title,
        description=ticket.description,
        conversation=ticket_ai_context_service.format_reply_conversation(messages),
        customer_name=(customer.full_name if customer else "") or "",
        agent_name=current_user.full_name or "",
    )
    # Everything is loaded. End the read-only transaction so no database
    # connection is held while Gemini works (this commit writes nothing).
    await db.commit()

    try:
        return await run_ticket_resolution(ticket_input, default_dependencies(session_factory))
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
        logger.warning("Ticket resolution provider failure (ticket %s)", ticket_id)
        raise HTTPException(status_code=status.HTTP_502_BAD_GATEWAY, detail=PROVIDER_DETAIL)
    except Exception:
        # Full details go to the server log only, never to the client.
        logger.exception("Unexpected ticket resolution error (ticket %s)", ticket_id)
        raise HTTPException(status_code=status.HTTP_500_INTERNAL_SERVER_ERROR, detail=UNEXPECTED_DETAIL)
