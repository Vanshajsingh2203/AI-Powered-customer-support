"""
pgvector integration tests for KnowledgeChunk embeddings.

These use hand-written vectors only. No embedding model or Gemini call
is involved. pgvector stores 32-bit floats, so values read back are
compared approximately.
"""

import hashlib
import math
import uuid

import pytest
from sqlalchemy import select, text
from sqlalchemy.exc import DBAPIError, IntegrityError
from sqlalchemy.orm import undefer

from app.models.knowledge import KnowledgeChunk, KnowledgeDocument

TEST_MODEL = "test-embedding-model"


async def make_document(db_session) -> KnowledgeDocument:
    data = uuid.uuid4().bytes
    document = KnowledgeDocument(
        title="Vector test document",
        original_filename="vectors.txt",
        file_type="TXT",
        file_size=len(data),
        content_sha256=hashlib.sha256(data).hexdigest(),
        file_data=data,
        status="READY",
    )
    db_session.add(document)
    await db_session.flush()
    return document


def make_chunk(document, index, embedding=None, model=None) -> KnowledgeChunk:
    return KnowledgeChunk(
        document_id=document.id,
        chunk_index=index,
        page_start=1,
        page_end=1,
        content=f"chunk {index}",
        char_count=7,
        embedding=embedding,
        embedding_model=model,
    )


async def test_vector_extension_is_enabled_in_test_database(db_session):
    version = await db_session.scalar(
        text("SELECT extversion FROM pg_extension WHERE extname = 'vector'")
    )
    assert version is not None


async def test_embedding_column_uses_pgvector_type(db_session):
    rows = await db_session.execute(
        text(
            "SELECT column_name, udt_name, is_nullable FROM information_schema.columns "
            "WHERE table_name = 'knowledge_chunks' "
            "AND column_name IN ('embedding', 'embedding_model') ORDER BY column_name"
        )
    )
    assert [tuple(row) for row in rows] == [
        ("embedding", "vector", "YES"),
        ("embedding_model", "varchar", "YES"),
    ]


async def test_vector_round_trip_through_async_sqlalchemy(db_session):
    """Proves the VECTOR type works with async psycopg 3 without registration."""
    document = await make_document(db_session)
    vector = [0.1, -0.25, 3.5, 0.0]
    chunk = make_chunk(document, 0, embedding=vector, model=TEST_MODEL)
    db_session.add(chunk)
    await db_session.flush()
    chunk_id = chunk.id

    # Forget the Python object so the value really comes from PostgreSQL.
    db_session.expunge_all()

    # Stored as a real pgvector value, not as text.
    stored = (
        await db_session.execute(
            text(
                "SELECT pg_typeof(embedding)::text, vector_dims(embedding) "
                "FROM knowledge_chunks WHERE id = :id"
            ),
            {"id": chunk_id},
        )
    ).one()
    assert tuple(stored) == ("vector", 4)

    loaded = await db_session.scalar(
        select(KnowledgeChunk).options(undefer(KnowledgeChunk.embedding)).where(KnowledgeChunk.id == chunk_id)
    )
    assert isinstance(loaded.embedding, list)
    assert all(isinstance(value, float) for value in loaded.embedding)
    assert loaded.embedding == pytest.approx(vector, abs=1e-6)
    assert loaded.embedding_model == TEST_MODEL


async def test_chunk_without_embedding_stays_null_and_is_not_loaded_by_default(db_session):
    document = await make_document(db_session)
    chunk = make_chunk(document, 0)
    db_session.add(chunk)
    await db_session.flush()
    chunk_id = chunk.id
    db_session.expunge_all()

    loaded = await db_session.scalar(select(KnowledgeChunk).where(KnowledgeChunk.id == chunk_id))
    # Deferred: an ordinary query does not fetch the vector.
    assert "embedding" not in loaded.__dict__
    assert loaded.embedding_model is None

    embedding = await db_session.scalar(
        select(KnowledgeChunk.embedding).where(KnowledgeChunk.id == chunk_id)
    )
    assert embedding is None


async def test_cosine_distance_orders_chunks_by_similarity(db_session):
    document = await make_document(db_session)
    vectors = {
        "opposite": [-1.0, 0.0, 0.0],
        "unrelated": [0.0, 1.0, 0.0],
        "same": [2.0, 0.0, 0.0],      # same direction, different length
        "close": [1.0, 1.0, 0.0],
    }
    for index, (name, vector) in enumerate(vectors.items()):
        chunk = make_chunk(document, index, embedding=vector, model=TEST_MODEL)
        chunk.content = name
        db_session.add(chunk)
    await db_session.flush()

    query_vector = [1.0, 0.0, 0.0]
    distance = KnowledgeChunk.embedding.cosine_distance(query_vector).label("distance")
    rows = (
        await db_session.execute(
            select(KnowledgeChunk.content, distance)
            .where(KnowledgeChunk.document_id == document.id)
            .order_by(distance)
        )
    ).all()

    assert [row.content for row in rows] == ["same", "close", "unrelated", "opposite"]
    assert [row.distance for row in rows] == pytest.approx(
        [0.0, 1 - 1 / math.sqrt(2), 1.0, 2.0], abs=1e-6
    )


@pytest.mark.parametrize(
    "embedding, model",
    [
        ([0.1, 0.2], None),     # vector without a model name
        (None, TEST_MODEL),     # model name without a vector
    ],
)
async def test_embedding_and_model_must_be_set_together(db_session, embedding, model):
    document = await make_document(db_session)

    with pytest.raises(IntegrityError, match="check_knowledge_chunk_embedding_pair"):
        async with db_session.begin_nested():
            db_session.add(make_chunk(document, 0, embedding=embedding, model=model))
            await db_session.flush()


async def test_comparing_vectors_of_different_dimensions_is_rejected(db_session):
    """
    The column has no fixed dimension yet, so PostgreSQL accepts any length,
    but pgvector refuses to compare different lengths. Search must therefore
    only compare vectors of the configured dimension.
    """
    document = await make_document(db_session)
    db_session.add(make_chunk(document, 0, embedding=[1.0, 0.0, 0.0], model=TEST_MODEL))
    await db_session.flush()

    with pytest.raises(DBAPIError, match="different vector dimensions"):
        async with db_session.begin_nested():
            await db_session.execute(
                select(KnowledgeChunk.embedding.cosine_distance([1.0, 0.0]))
                .where(KnowledgeChunk.document_id == document.id)
            )
