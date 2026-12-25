"""
Evaluate knowledge-base retrieval on the labelled synthetic dataset.

Run from backend\\:
    & "..\\venv\\Scripts\\python.exe" -m scripts.evaluate_knowledge_retrieval
    & "..\\venv\\Scripts\\python.exe" -m scripts.evaluate_knowledge_retrieval --provider hashing
    & "..\\venv\\Scripts\\python.exe" -m scripts.evaluate_knowledge_retrieval --provider gemini --confirm-gemini-calls

Providers (scores from different providers are separate experiments;
chunk sizes differ per provider, so compare them with care):
- "local" (default): the real local embedding model (LOCAL_EMBEDDING_MODEL,
  all-MiniLM-L6-v2). Runs on this machine, no network, no cost. It does
  not need KNOWLEDGE_EMBEDDINGS_ENABLED, because nothing leaves the
  machine; the model must have been downloaded once
  (python -m scripts.download_embedding_model).
- "hashing": an offline word-hashing stand-in. Its scores only prove the
  pipeline works; they are not a measure of semantic retrieval quality.
- "gemini": sends ONLY the synthetic evaluation corpus and questions
  (about 50 short texts) to the configured Gemini embedding model. It
  refuses to run unless Gemini embeddings are enabled and configured and
  --confirm-gemini-calls is given.

No provider calls a language model: this measures retrieval only.

Safety: uses TEST_DATABASE_URL only, inside one transaction that is
always rolled back, so no database is changed.
"""

import argparse
import asyncio
import sys

if sys.platform == "win32":
    asyncio.set_event_loop_policy(asyncio.WindowsSelectorEventLoopPolicy())

from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession, create_async_engine

from app.ai.evaluation import local_embeddings as hashing_embeddings
from app.ai.evaluation.retrieval_evaluation import format_report, run_retrieval_evaluation
from app.ai.ingestion.chunking import chunk_limits_for
from app.config import settings
from app.database.base import Base
import app.models  # noqa: F401  (registers every table)


def _parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--provider", choices=("local", "hashing", "gemini"), default="local")
    parser.add_argument(
        "--confirm-gemini-calls",
        action="store_true",
        help="Required with --provider gemini: confirms you approve sending the synthetic corpus to Gemini.",
    )
    return parser.parse_args()


def _embedding_functions(args: argparse.Namespace):
    """(embed_documents, embed_query, model label, dimensions, chunk limits)."""
    if args.provider == "hashing":
        return (
            hashing_embeddings.embed_documents,
            hashing_embeddings.embed_query,
            hashing_embeddings.LOCAL_EMBEDDING_MODEL,
            hashing_embeddings.LOCAL_EMBEDDING_DIMENSIONS,
            chunk_limits_for("hashing"),  # the default sizes, as in earlier runs
        )

    from app.ai.services import embedding_service

    if args.provider == "local":
        return (
            embedding_service.local_embed_documents,
            embedding_service.local_embed_query,
            settings.LOCAL_EMBEDDING_MODEL,
            settings.LOCAL_EMBEDDING_DIMENSIONS,
            chunk_limits_for("local"),
        )

    if not args.confirm_gemini_calls:
        sys.exit("Refusing to call Gemini without --confirm-gemini-calls.")
    if not (
        settings.KNOWLEDGE_EMBEDDINGS_ENABLED
        and settings.KNOWLEDGE_EMBEDDING_PROVIDER == "gemini"
        and settings.GEMINI_EMBEDDING_MODEL
        and settings.EMBEDDING_DIMENSIONS
    ):
        sys.exit(
            "Gemini embeddings are not enabled and selected "
            "(KNOWLEDGE_EMBEDDING_PROVIDER=gemini); see backend/.env.example."
        )
    return (
        embedding_service.embed_documents,
        embedding_service.embed_query,
        settings.GEMINI_EMBEDDING_MODEL,
        settings.EMBEDDING_DIMENSIONS,
        chunk_limits_for("gemini"),
    )


async def main() -> None:
    args = _parse_args()
    if not settings.TEST_DATABASE_URL:
        sys.exit("TEST_DATABASE_URL is not set.")
    embed_documents, embed_query, model, dimensions, (chunk_size, chunk_overlap) = _embedding_functions(args)

    engine = create_async_engine(settings.TEST_DATABASE_URL)
    try:
        async with engine.connect() as connection:
            transaction = await connection.begin()
            try:
                # PostgreSQL DDL is transactional: tables created here
                # disappear with the rollback below.
                await connection.execute(text("CREATE EXTENSION IF NOT EXISTS vector"))
                await connection.run_sync(Base.metadata.create_all)
                async with AsyncSession(bind=connection, expire_on_commit=False, autoflush=False) as session:
                    report = await run_retrieval_evaluation(
                        session,
                        embed_documents=embed_documents,
                        embed_query=embed_query,
                        embedding_model=model,
                        dimensions=dimensions,
                        chunk_size=chunk_size,
                        chunk_overlap=chunk_overlap,
                    )
            finally:
                await transaction.rollback()
    finally:
        await engine.dispose()

    print(f"Provider: {args.provider}   Dimensions: {dimensions}   Chunks: {chunk_size} chars, {chunk_overlap} overlap")
    print(format_report(report))
    if args.provider == "hashing":
        print(
            "\nNOTE: hashing embeddings only match shared words. These numbers check the "
            "pipeline; they do not measure real semantic retrieval quality."
        )


if __name__ == "__main__":
    asyncio.run(main())
