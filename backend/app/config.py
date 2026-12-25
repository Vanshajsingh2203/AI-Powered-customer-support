from typing import Literal

from pydantic import Field
from pydantic_settings import BaseSettings, SettingsConfigDict
from pathlib import Path

APP_DIR = Path(__file__).resolve().parents[1]

class Settings(BaseSettings):
    APP_NAME : str = "Customer Support AI"
    DEBUG : bool = False
    DATABASE_URL : str
    TEST_DATABASE_URL: str | None = None
    JWT_SECRET_KEY: str
    JWT_ALGORITHM: str = "HS256"
    ACCESS_TOKEN_EXPIRE_MINUTES: int = 15
    REFRESH_TOKEN_EXPIRE_DAYS: int = 7
    GEMINI_API_KEY: str
    GEMINI_MODEL: str = "gemini-3.1-flash-lite"
    # Knowledge-base embeddings. Off by default: while False, no embedding
    # is created by any provider.
    KNOWLEDGE_EMBEDDINGS_ENABLED: bool = False
    # Which model turns text into vectors. Chosen explicitly; there is
    # never an automatic fallback from one provider to the other.
    # - "local": a Sentence Transformers model running on this machine
    #   (text never leaves the server). The default.
    # - "gemini": Google's embedding API (text is sent to Google).
    KNOWLEDGE_EMBEDDING_PROVIDER: Literal["local", "gemini"] = "local"
    # Local provider. The weights are read from the local Hugging Face
    # cache only; download them once with scripts/download_embedding_model.py.
    LOCAL_EMBEDDING_MODEL: str = Field(default="sentence-transformers/all-MiniLM-L6-v2", min_length=1, max_length=100)
    LOCAL_EMBEDDING_DIMENSIONS: int = Field(default=384, gt=0, le=16000)
    LOCAL_EMBEDDING_BATCH_SIZE: int = Field(default=32, ge=1, le=256)
    LOCAL_EMBEDDING_CACHE_DIR: str | None = None  # None = Hugging Face's default cache
    # Gemini provider. Stays unset until verified (pgvector allows at most 16000 dims).
    GEMINI_EMBEDDING_MODEL: str | None = None
    EMBEDDING_DIMENSIONS: int | None = Field(default=None, gt=0, le=16000)
    # Knowledge-base question answering (RAG). Off by default. Needs the
    # embedding settings above as well, plus a minimum similarity chosen
    # from an evaluation run with the real embedding model (no default:
    # a made-up threshold would be worse than none).
    KNOWLEDGE_RAG_ENABLED: bool = False
    KNOWLEDGE_RAG_MODEL: str | None = None  # None = use GEMINI_MODEL
    KNOWLEDGE_RAG_TOP_K: int = Field(default=5, ge=1, le=20)
    KNOWLEDGE_RAG_MIN_SIMILARITY: float | None = Field(default=None, ge=-1.0, le=1.0)
    KNOWLEDGE_RAG_TIMEOUT_SECONDS: float = Field(default=25.0, gt=0, le=60)
    KNOWLEDGE_RAG_MAX_QUESTIONS_PER_MINUTE: int = Field(default=5, ge=1, le=60)
    # Ticket resolution assistant (LangGraph workflow for agents). Off by
    # default. Its knowledge-base step also needs the RAG settings above.
    TICKET_RESOLUTION_ENABLED: bool = False
    TICKET_RESOLUTION_MAX_RUNS_PER_MINUTE: int = Field(default=5, ge=1, le=60)
    model_config = SettingsConfigDict(
        env_file= APP_DIR /".env",
        extra = "ignore"
    )

    def active_embedding_model(self) -> tuple[str, int] | None:
        """
        (model identifier, dimensions) of the selected embedding provider,
        or None if that provider is not fully configured.

        Stored vectors are labelled with this identifier, and search only
        compares vectors with the same identifier and dimension, so local
        and Gemini vectors are never mixed.
        """
        if self.KNOWLEDGE_EMBEDDING_PROVIDER == "local":
            return self.LOCAL_EMBEDDING_MODEL, self.LOCAL_EMBEDDING_DIMENSIONS
        if self.GEMINI_EMBEDDING_MODEL and self.EMBEDDING_DIMENSIONS is not None:
            return self.GEMINI_EMBEDDING_MODEL, self.EMBEDDING_DIMENSIONS
        return None


settings = Settings()