import asyncio
import logging
from contextlib import asynccontextmanager

from fastapi import FastAPI, Depends
from fastapi.middleware.cors import CORSMiddleware
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy import text

from app.config import settings
from app.database.session import AsyncSessionLocal, get_db

from app.ai.services.embedding_service import warm_up_local_model
from app.api.v1.router import api_router
from app.services.knowledge_service import recover_interrupted_documents

logger = logging.getLogger(__name__)


def _show_local_model_logs() -> None:
    """
    Print the local embedding model's load messages in the Uvicorn terminal.

    The app has no logging setup, so its INFO messages are normally hidden.
    This turns them on for this one logger only (load started / loaded
    successfully / failed), leaving all other logging unchanged.
    """
    model_logger = logging.getLogger("app.ai.providers.local_embeddings")
    if not model_logger.handlers:  # once per process, even if re-imported
        handler = logging.StreamHandler()
        handler.setFormatter(logging.Formatter("%(levelname)s:     %(name)s - %(message)s"))
        model_logger.addHandler(handler)
    model_logger.setLevel(logging.INFO)


_show_local_model_logs()


@asynccontextmanager
async def lifespan(app: FastAPI):
    """
    Work that runs once when the server starts and once when it stops.

    Startup: background jobs are in-process and do not survive a restart,
    so knowledge documents left PENDING/PROCESSING are marked FAILED
    (the admin can reprocess them). Uses its own database session.
    A recovery problem is logged and never stops the server from starting.
    """
    try:
        recovered = await recover_interrupted_documents(AsyncSessionLocal)
        if recovered:
            logger.warning("Marked %s interrupted knowledge document(s) as FAILED", recovered)
    except Exception:
        logger.exception("Knowledge document startup recovery failed")

    # Load the local embedding model in the background (only when local
    # embeddings are enabled) so the first question does not wait for it.
    # Never blocks or fails startup.
    warm_up = asyncio.create_task(warm_up_local_model())
    yield
    warm_up.cancel()


app = FastAPI(title = "Customer Support AI",
              description="AI powered customer support and ticket management system",
              version= "1.0.0",
              lifespan=lifespan)

app.add_middleware(
    CORSMiddleware,
    allow_origins = [
        "http://localhost:5173",
        "http://127.0.0.1:5173",
    ],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"]
)

@app.get('/health')
def health_check():
    return {
        "status": "healthy",
        "message": "Customer support API is running"
    }
    
@app.get('/db_check')
async def database_check(db : AsyncSession = Depends(get_db)):
    result = await db.execute(text('SELECT 1'))
    
    return {
        "database": "connected",
        "result": result.scalar_one()
    }
    
app.include_router(
    api_router,
    prefix="/api/v1",
)
