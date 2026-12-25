"""
Small helpers for running slow work after the HTTP response is sent.

Built on FastAPI ``BackgroundTasks``: jobs run inside the same server
process, after the response. They are NOT durable. If the server stops
while a job is running, the job is lost. That is why anything with a
status (such as knowledge documents) must also be recovered at startup.

Every job receives a ``session_factory`` and opens its own database
session(s) with it. A job must never reuse the request's session,
because that session is closed once the response has been sent.
"""

import asyncio
import logging
import weakref
from collections.abc import Awaitable, Callable
from typing import Any

from fastapi import BackgroundTasks
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker

from app.database.session import AsyncSessionLocal

logger = logging.getLogger(__name__)

SessionFactory = async_sessionmaker[AsyncSession]

# A job is any async function that accepts `session_factory` as a keyword.
BackgroundJob = Callable[..., Awaitable[Any]]


# One semaphore per event loop, so only ONE document-processing job runs
# at a time (protects CPU, memory and future AI quotas).
# asyncio primitives belong to the loop that first uses them, so a single
# global Semaphore would break when tests create a new loop per test.
# This module-level mapping gives each loop its own Semaphore(1).
_document_semaphores: "weakref.WeakKeyDictionary[asyncio.AbstractEventLoop, asyncio.Semaphore]" = (
    weakref.WeakKeyDictionary()
)


def get_document_processing_semaphore() -> asyncio.Semaphore:
    """Return the Semaphore(1) that serialises document jobs on this loop."""
    loop = asyncio.get_running_loop()
    semaphore = _document_semaphores.get(loop)
    if semaphore is None:
        semaphore = asyncio.Semaphore(1)
        _document_semaphores[loop] = semaphore
    return semaphore


def get_background_session_factory() -> SessionFactory:
    """
    FastAPI dependency: the session factory background jobs should use.

    Production uses the normal AsyncSessionLocal. Tests override this
    dependency so background jobs talk to the test database.
    """
    return AsyncSessionLocal


async def run_document_job(
    job: BackgroundJob,
    *args: Any,
    session_factory: SessionFactory | None = None,
) -> bool:
    """
    Run one document job, one at a time, without ever raising.

    Returns True if the job finished, False if it raised. Errors are
    logged (with traceback) instead of propagating, so a failing job can
    never crash the server.
    """
    factory = session_factory or AsyncSessionLocal
    job_name = getattr(job, "__name__", repr(job))

    async with get_document_processing_semaphore():
        try:
            await job(*args, session_factory=factory)
            return True
        except Exception:
            logger.exception("Background job %s failed", job_name)
            return False


def schedule_document_job(
    background_tasks: BackgroundTasks,
    job: BackgroundJob,
    *args: Any,
    session_factory: SessionFactory | None = None,
) -> None:
    """Queue a document job to run after the current response is sent."""
    background_tasks.add_task(
        run_document_job,
        job,
        *args,
        session_factory=session_factory,
    )


async def run_background_job(
    job: BackgroundJob,
    *args: Any,
    session_factory: SessionFactory | None = None,
) -> bool:
    """
    Run one short job (e.g. AI ticket classification) without ever raising.

    Unlike document jobs these are not serialised: each is a single small
    AI call, and making a new ticket wait behind a long document would be
    wrong. Returns True if the job finished, False if it raised.
    """
    factory = session_factory or AsyncSessionLocal
    job_name = getattr(job, "__name__", repr(job))
    try:
        await job(*args, session_factory=factory)
        return True
    except Exception:
        logger.exception("Background job %s failed", job_name)
        return False


def schedule_background_job(
    background_tasks: BackgroundTasks,
    job: BackgroundJob,
    *args: Any,
    session_factory: SessionFactory | None = None,
) -> None:
    """Queue a short job to run after the current response is sent."""
    background_tasks.add_task(run_background_job, job, *args, session_factory=session_factory)
