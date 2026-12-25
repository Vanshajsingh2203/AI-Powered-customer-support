
import logging
from uuid import UUID

from fastapi import APIRouter, BackgroundTasks, Depends, status, HTTPException, Query
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.user import User
from app.models.ticket import Ticket
from app.database.session import get_db
from app.dependencies import get_current_user
from app.schemas.ticket import TicketCreate, TicketUpdate, TicketResponse
from app.schemas.ticket import TicketListResponse
from app.schemas.ai.summary import TicketSummary
from app.schemas.ai.sentiment import TicketSuggestedReply
from app.services.ticket_service import TicketService, classify_ticket_in_background
from app.core.background import SessionFactory, get_background_session_factory, schedule_background_job
from app.services.auto_assignment import auto_assign_ticket
from app.services.ticket_ai_context_service import ticket_ai_context_service

logger = logging.getLogger(__name__)

router = APIRouter()
ticket_service = TicketService()


@router.post(
    '/',
    response_model=TicketResponse,
    status_code=status.HTTP_201_CREATED
)
async def create_ticket(
    ticket_data: TicketCreate,
    background_tasks: BackgroundTasks,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
    session_factory: SessionFactory = Depends(get_background_session_factory),
):
    """
    Create a ticket and answer at once. If the customer chose no category,
    AI classification runs after the response (see
    classify_ticket_in_background) and fills in category and priority.
    """
    try:
        ticket = await ticket_service.create_ticket(
            db, ticket_data, current_user
        )

        await auto_assign_ticket(db=db, ticket_id=ticket.id)
        await db.commit()

        if ticket_data.category_id is None:
            schedule_background_job(
                background_tasks, classify_ticket_in_background, ticket.id, session_factory=session_factory
            )

        # Retrieve ticket with its category eagerly loaded.
        ticket = await ticket_service.get_ticket_with_category(
            db=db,
            ticket_id=ticket.id
        )

        return ticket_service.to_ticket_response(ticket)

    except ValueError as error:
        await db.rollback()

        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail=str(error)
        )

    except Exception:
        await db.rollback()
        raise


@router.get(
    "/",
    response_model=TicketListResponse
)
async def get_customer_tickets(
    category_id: UUID | None = None,

    status: str | None = Query(
        default=None,
        pattern="^(OPEN|IN_PROGRESS|WAITING_ON_CUSTOMER|RESOLVED|CLOSED)$"
    ),

    search: str | None = None,

    page: int = Query(default=1, ge=1),
    limit: int = Query(default=10, ge=1, le=100),

    sort_order: str = Query(
        default="desc",
        pattern="^(asc|desc)$"
    ),

    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user)
):
    result = await ticket_service.list_tickets(
        db=db,
        current_user=current_user,
        category_id=category_id,
        status=status,
        search=search,
        page=page,
        limit=limit,
        sort_order=sort_order
    )

    result["items"] = [
        ticket_service.to_ticket_response(ticket)
        for ticket in result["items"]
    ]

    return result


@router.get('/{ticket_id}', response_model=TicketResponse)
async def get_ticket_by_id(
    ticket_id: UUID,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user)
):
    ticket = await ticket_service.get_ticket_by_id(
        db,
        ticket_id,
        current_user
    )

    if ticket is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Ticket not found",
        )

    return ticket_service.to_ticket_response(ticket)


@router.patch('/{ticket_id}', response_model=TicketResponse)
async def update_ticket(
    ticket_id: UUID,
    ticket_data: TicketUpdate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user)
):
    try:
        ticket = await ticket_service.update_ticket(
            db,
            ticket_id,
            ticket_data,
            current_user
        )

        if ticket is None:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="Ticket not found",
            )

        await db.commit()
        await db.refresh(ticket)

        return ticket_service.to_ticket_response(ticket)

    except ValueError as error:
        await db.rollback()

        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail=str(error),
        )

    except Exception:
        await db.rollback()
        raise


async def _get_ticket_for_ai_or_raise(
    db: AsyncSession,
    ticket_id: UUID,
    current_user: User,
    forbidden_detail: str,
) -> Ticket:
    """
    Load a ticket for an AI feature, turning service results into HTTP errors.
    """

    try:
        ticket = await ticket_ai_context_service.get_ticket_for_ai(
            db,
            ticket_id,
            current_user,
        )

    except PermissionError:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail=forbidden_detail,
        )

    if ticket is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Ticket not found",
        )

    return ticket


@router.post(
    "/{ticket_id}/summary",
    response_model=TicketSummary,
)
async def get_ticket_summary(
    ticket_id: UUID,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    from app.ai.services.ticket_ai_service import summarize_ticket

    # Only administrators and the assigned agent can generate a summary.
    ticket = await _get_ticket_for_ai_or_raise(
        db,
        ticket_id,
        current_user,
        forbidden_detail="Not authorized to view summary for this ticket",
    )

    # Staff-only summary: includes public replies and internal notes.
    messages = await ticket_ai_context_service.get_summary_messages(
        db,
        ticket_id,
    )
    conversation_text = ticket_ai_context_service.format_summary_conversation(
        messages
    )

    try:
        summary = await summarize_ticket(
            title=ticket.title,
            description=ticket.description,
            conversation_text=conversation_text,
        )

        return summary

    except Exception:
        logger.exception(
            "AI ticket summarization failed for ticket_id=%s",
            ticket_id,
        )

        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="Unable to generate ticket summary right now.",
        )


@router.post(
    "/{ticket_id}/suggested-reply",
    response_model=TicketSuggestedReply,
)
async def get_ticket_suggested_reply(
    ticket_id: UUID,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    from app.ai.services.ticket_ai_service import suggest_reply

    # Only administrators and the assigned agent can generate a reply.
    ticket = await _get_ticket_for_ai_or_raise(
        db,
        ticket_id,
        current_user,
        forbidden_detail="Not authorized to generate reply for this ticket",
    )

    # Customer-facing reply: public messages only, internal notes excluded.
    messages = await ticket_ai_context_service.get_reply_messages(
        db,
        ticket_id,
    )
    conversation_text = ticket_ai_context_service.format_reply_conversation(
        messages
    )

    try:
        reply = await suggest_reply(
            title=ticket.title,
            description=ticket.description,
            conversation_text=conversation_text,
        )

        return reply

    except Exception:
        logger.exception(
            "AI ticket suggested reply failed for ticket_id=%s",
            ticket_id,
        )

        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="Unable to generate suggested reply right now.",
        )
