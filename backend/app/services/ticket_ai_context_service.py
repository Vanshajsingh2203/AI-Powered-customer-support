import logging
from uuid import UUID

from sqlalchemy import Select, select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.models.message import TicketMessage
from app.models.ticket import Ticket
from app.models.user import User

logger = logging.getLogger(__name__)

# Maximum number of messages sent to the AI. The newest messages are kept.
AI_MESSAGE_LIMIT = 200


class TicketAIContextService:
    """
    Prepares ticket data for AI features (summary and suggested reply).

    Keeps access checks, message loading, and conversation formatting in one
    place so the AI endpoints stay thin.

    Summary and reply use separate, explicitly named methods. There is no
    "include internal" flag, so a customer-facing reply prompt cannot receive
    internal notes by passing the wrong argument.
    """

    async def get_ticket_for_ai(
        self,
        db: AsyncSession,
        ticket_id: UUID,
        current_user: User,
    ) -> Ticket | None:
        """
        Return the ticket if the user may use AI features on it.

        Returns None if the ticket does not exist.
        Raises PermissionError if the user is not an admin or the assigned agent.
        """

        result = await db.execute(
            select(Ticket).where(Ticket.id == ticket_id)
        )
        ticket = result.scalar_one_or_none()

        if ticket is None:
            return None

        # Admins can use AI features on any ticket.
        if current_user.role == "ADMIN":
            return ticket

        # Agents can use AI features only on tickets assigned to them.
        if (
            current_user.role == "AGENT"
            and ticket.assigned_agent_id == current_user.id
        ):
            return ticket

        raise PermissionError("Not authorized to use AI features for this ticket")

    async def get_summary_messages(
        self,
        db: AsyncSession,
        ticket_id: UUID,
    ) -> list[TicketMessage]:
        """
        Return the newest messages for a staff-only summary.

        Includes public replies and internal notes, oldest first.
        """

        query = self._base_message_query(ticket_id)

        return await self._fetch_newest(db, query)

    async def get_reply_messages(
        self,
        db: AsyncSession,
        ticket_id: UUID,
    ) -> list[TicketMessage]:
        """
        Return the newest public messages for a customer-facing reply.

        Internal notes are filtered out in the database query, so they are
        never loaded and do not use up the message limit. Oldest first.
        """

        query = self._base_message_query(ticket_id).where(
            TicketMessage.is_internal.is_(False)
        )

        return await self._fetch_newest(db, query)

    def format_summary_conversation(
        self,
        messages: list[TicketMessage],
    ) -> str:
        """
        Format messages for the summary prompt, labelling internal notes.
        """

        lines = []

        for message in messages:
            message_type = (
                "Internal Note" if message.is_internal else "Public Reply"
            )
            sender_name, sender_role = self._sender_details(message)

            lines.append(
                f"{message_type} | {sender_name} ({sender_role}): {message.content}"
            )

        return "\n".join(lines)

    def format_reply_conversation(
        self,
        messages: list[TicketMessage],
    ) -> str:
        """
        Format public messages for the customer-facing reply prompt.

        Skips internal notes even if one is passed in, as a second safeguard
        on top of the database filter in get_reply_messages().
        """

        lines = []

        for message in messages:
            if message.is_internal:
                logger.warning(
                    "Internal note skipped while formatting reply prompt (message_id=%s)",
                    message.id,
                )
                continue

            sender_name, sender_role = self._sender_details(message)

            lines.append(f"{sender_name} ({sender_role}): {message.content}")

        return "\n".join(lines)

    def _base_message_query(self, ticket_id: UUID) -> Select:
        """Build the shared query for a ticket's messages with senders loaded."""

        return (
            select(TicketMessage)
            .options(selectinload(TicketMessage.sender))
            .where(TicketMessage.ticket_id == ticket_id)
        )

    async def _fetch_newest(
        self,
        db: AsyncSession,
        query: Select,
    ) -> list[TicketMessage]:
        """
        Load the newest messages up to the limit, returned oldest first.

        Sorting newest first before applying the limit keeps the latest
        messages when a ticket is very long. The list is then reversed so
        the AI reads the conversation in order.
        """

        result = await db.execute(
            query
            .order_by(TicketMessage.created_at.desc())
            .limit(AI_MESSAGE_LIMIT)
        )

        newest_first = list(result.scalars().all())

        return list(reversed(newest_first))

    def _sender_details(self, message: TicketMessage) -> tuple[str, str]:
        """Return the sender's name and role, with safe fallbacks."""

        sender = message.sender

        if sender is None:
            return "Unknown", "Unknown"

        return sender.full_name or "Unknown", sender.role or "Unknown"


ticket_ai_context_service = TicketAIContextService()
