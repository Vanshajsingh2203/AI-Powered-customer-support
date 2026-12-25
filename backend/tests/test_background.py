"""Tests for the in-process background job runner (app/core/background.py)."""

import asyncio
import logging

from fastapi import BackgroundTasks
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker

from app.core.background import (
    get_background_session_factory,
    get_document_processing_semaphore,
    run_document_job,
    schedule_document_job,
)
from app.database.session import AsyncSessionLocal


async def test_successful_job_is_awaited_and_returns_true():
    calls = []

    async def job(value, *, session_factory):
        # Something only happens after an await: proves the job was awaited.
        await asyncio.sleep(0)
        calls.append(value)

    result = await run_document_job(job, "doc-1", session_factory=AsyncSessionLocal)

    assert result is True
    assert calls == ["doc-1"]


async def test_default_session_factory_is_async_session_local():
    received = {}

    async def job(*, session_factory):
        received["factory"] = session_factory

    await run_document_job(job)

    assert received["factory"] is AsyncSessionLocal
    assert get_background_session_factory() is AsyncSessionLocal


async def test_injected_session_factory_opens_its_own_session(db_session):
    # A separate session bound to the test connection (as the knowledge tests do).
    test_factory = async_sessionmaker(
        bind=db_session.bind,
        class_=AsyncSession,
        expire_on_commit=False,
        autoflush=False,
        join_transaction_mode="create_savepoint",
    )
    seen = {}

    async def job(*, session_factory):
        async with session_factory() as session:
            seen["is_request_session"] = session is db_session
            seen["select_one"] = (await session.execute(text("SELECT 1"))).scalar_one()

    result = await run_document_job(job, session_factory=test_factory)

    assert result is True
    assert seen == {"is_request_session": False, "select_one": 1}


async def test_semaphore_serialises_concurrent_jobs():
    running = 0
    max_running = 0
    order = []

    async def job(name, *, session_factory):
        nonlocal running, max_running
        running += 1
        max_running = max(max_running, running)
        order.append(f"start-{name}")
        await asyncio.sleep(0.02)
        order.append(f"end-{name}")
        running -= 1

    results = await asyncio.gather(
        *(run_document_job(job, name, session_factory=AsyncSessionLocal) for name in ("a", "b", "c"))
    )

    assert results == [True, True, True]
    assert max_running == 1
    # Each job finishes before the next one starts.
    assert order == ["start-a", "end-a", "start-b", "end-b", "start-c", "end-c"]


async def test_semaphore_is_shared_within_one_event_loop():
    assert get_document_processing_semaphore() is get_document_processing_semaphore()


async def test_failing_job_is_logged_and_does_not_raise(caplog):
    async def broken_job(*, session_factory):
        raise RuntimeError("boom")

    with caplog.at_level(logging.ERROR, logger="app.core.background"):
        result = await run_document_job(broken_job, session_factory=AsyncSessionLocal)

    assert result is False
    assert "Background job broken_job failed" in caplog.text
    assert "RuntimeError: boom" in caplog.text  # traceback is logged


async def test_failure_releases_semaphore_for_next_job():
    async def broken_job(*, session_factory):
        raise ValueError("first job fails")

    async def ok_job(*, session_factory):
        return None

    assert await run_document_job(broken_job, session_factory=AsyncSessionLocal) is False
    # Would hang forever if the failed job had not released the semaphore.
    assert await asyncio.wait_for(run_document_job(ok_job, session_factory=AsyncSessionLocal), timeout=1) is True


async def test_schedule_document_job_runs_after_background_tasks_execute():
    calls = []

    async def job(value, *, session_factory):
        calls.append((value, session_factory))

    tasks = BackgroundTasks()
    schedule_document_job(tasks, job, "doc-9", session_factory=AsyncSessionLocal)

    # Nothing runs until FastAPI executes the tasks after the response.
    assert calls == []
    await tasks()
    assert calls == [("doc-9", AsyncSessionLocal)]
