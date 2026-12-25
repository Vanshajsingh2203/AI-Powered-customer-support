"""
AI ticket classification runs in the background, after the response.

The AI itself is always mocked (no Gemini calls).
"""

from unittest.mock import AsyncMock, patch

import pytest
import pytest_asyncio
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker

from app.models.ticket import Ticket
from app.models.ticket_ai_classification import TicketAIClassification
from app.schemas.ai.classification import TicketClassification
from app.schemas.category import CategoryCreate
from app.services.category_service import category_service
from app.services.ticket_service import classify_ticket_in_background

CLASSIFY = "app.services.ticket_service.classify_ticket"


def classification(category="Billing", priority="HIGH"):
    return TicketClassification(
        category=category, priority=priority, sentiment="FRUSTRATED", confidence=0.9, reasoning="Test reasoning."
    )


@pytest_asyncio.fixture
async def job_sessions(db_session):
    """The session factory a background job gets, on the test connection."""
    return async_sessionmaker(
        bind=db_session.bind,
        class_=AsyncSession,
        expire_on_commit=False,
        autoflush=False,
        join_transaction_mode="create_savepoint",
    )


@pytest_asyncio.fixture
async def billing(db_session):
    category = await category_service.create_category(db_session, CategoryCreate(name="Billing", description="Money"))
    await db_session.commit()
    return category


async def reload(db_session, ticket_id):
    result = await db_session.execute(
        select(Ticket).where(Ticket.id == ticket_id).execution_options(populate_existing=True)
    )
    return result.scalar_one()


async def create_ticket_without_ai(ticket_factory):
    """Create a ticket while the AI is unavailable, so the job can be run by hand later."""
    with patch(CLASSIFY, new_callable=AsyncMock, side_effect=RuntimeError("offline")):
        return await ticket_factory()


async def test_response_does_not_wait_for_the_ai(client, auth_headers, user_factory, db_session, billing):
    """The AI result is applied after the response: the response itself has the defaults."""
    customer = await user_factory(role="CUSTOMER")
    with patch(CLASSIFY, new_callable=AsyncMock, return_value=classification()) as mock:
        response = await client.post(
            "/api/v1/tickets/",
            json={"title": "Charged twice", "description": "I was charged twice this month."},
            headers=auth_headers(customer),
        )
    assert response.status_code == 201
    assert response.json()["priority"] == "MEDIUM" and response.json()["category_id"] is None
    mock.assert_awaited_once()  # ran in the background
    saved = await reload(db_session, response.json()["id"])
    assert (saved.priority, saved.category_id) == ("HIGH", billing.id)


async def test_customer_chosen_category_never_calls_the_ai(client, auth_headers, user_factory, billing):
    customer = await user_factory(role="CUSTOMER")
    with patch(CLASSIFY, new_callable=AsyncMock) as mock:
        response = await client.post(
            "/api/v1/tickets/",
            json={"title": "Charged twice", "description": "I was charged twice.", "category_id": str(billing.id)},
            headers=auth_headers(customer),
        )
    assert response.status_code == 201
    assert response.json()["category_id"] == str(billing.id)
    mock.assert_not_called()


async def test_priority_changed_by_staff_is_never_overwritten(db_session, job_sessions, ticket_factory, billing):
    _, ticket = await create_ticket_without_ai(ticket_factory)
    stored = await reload(db_session, ticket["id"])
    priority_before = stored.priority

    async def staff_changes_priority_while_ai_runs(**kwargs):
        # An agent sets URGENT after the job read the ticket, before the AI answered.
        async with job_sessions() as other:
            row = await other.get(Ticket, stored.id)
            row.priority = "URGENT"
            await other.commit()
        return classification(priority="LOW")

    with patch(CLASSIFY, new=staff_changes_priority_while_ai_runs):
        await classify_ticket_in_background(stored.id, session_factory=job_sessions)

    saved = await reload(db_session, ticket["id"])
    assert priority_before == "MEDIUM"
    assert saved.priority == "URGENT"        # the staff choice wins
    assert saved.category_id == billing.id   # the empty category is still filled in


async def test_category_set_meanwhile_is_kept(db_session, job_sessions, ticket_factory, billing):
    _, ticket = await create_ticket_without_ai(ticket_factory)
    other_category = await category_service.create_category(db_session, CategoryCreate(name="Technical", description="Tech"))
    await db_session.commit()

    async def staff_sets_category(**kwargs):
        async with job_sessions() as other:
            row = await other.get(Ticket, ticket["id"])
            row.category_id = other_category.id
            await other.commit()
        return classification(category="Billing", priority="HIGH")

    with patch(CLASSIFY, new=staff_sets_category):
        await classify_ticket_in_background(ticket["id"], session_factory=job_sessions)

    saved = await reload(db_session, ticket["id"])
    assert saved.category_id == other_category.id
    assert saved.priority == "HIGH"


async def test_running_twice_keeps_one_classification_record(db_session, job_sessions, ticket_factory, billing):
    _, ticket = await create_ticket_without_ai(ticket_factory)
    # Clear the category again after the first run so the second run is not skipped.
    with patch(CLASSIFY, new_callable=AsyncMock, return_value=classification()):
        await classify_ticket_in_background(ticket["id"], session_factory=job_sessions)
        row = await reload(db_session, ticket["id"])
        row.category_id = None
        await db_session.commit()
        await classify_ticket_in_background(ticket["id"], session_factory=job_sessions)

    count = (
        await db_session.execute(
            select(func.count()).select_from(TicketAIClassification).where(TicketAIClassification.ticket_id == row.id)
        )
    ).scalar()
    assert count == 1


async def test_ai_failure_leaves_the_ticket_unchanged(db_session, job_sessions, ticket_factory, billing, caplog):
    _, ticket = await create_ticket_without_ai(ticket_factory)
    with patch(CLASSIFY, new_callable=AsyncMock, side_effect=RuntimeError("quota")):
        with caplog.at_level("ERROR", logger="app.services.ticket_service"):
            await classify_ticket_in_background(ticket["id"], session_factory=job_sessions)

    saved = await reload(db_session, ticket["id"])
    assert (saved.priority, saved.category_id) == ("MEDIUM", None)
    assert "RuntimeError" in caplog.text
    assert "test ticket description" not in caplog.text  # ticket text is never logged


@pytest.mark.parametrize("ticket_id", ["00000000-0000-0000-0000-000000000000"])
async def test_missing_ticket_is_ignored(job_sessions, ticket_id):
    with patch(CLASSIFY, new_callable=AsyncMock) as mock:
        await classify_ticket_in_background(ticket_id, session_factory=job_sessions)
    mock.assert_not_called()
