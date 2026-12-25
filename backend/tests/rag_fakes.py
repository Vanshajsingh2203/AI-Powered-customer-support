"""
Shared fakes for RAG tests. Nothing here talks to Gemini.

- FakeEmbedQuery returns a fixed vector per question (default [1, 0, 0]).
- FakeLLM stands in for llm_service.generate_structured: it records the
  prompt and options it was given and returns a prepared answer (or
  raises a prepared error).
- TrackingSessionFactory counts open sessions, so tests can prove no
  database session is open while "Gemini" is working.
"""

import hashlib
import uuid

from app.ai.services import embedding_service, llm_service
from app.config import settings
from app.models.knowledge import KnowledgeChunk, KnowledgeDocument
from app.schemas.ai.knowledge_answer import KnowledgeAnswerDraft, KnowledgeClaim

MODEL = "fake-embedding-model"
DIMS = 3
MIN_SIMILARITY = 0.5


def enable_rag(monkeypatch, *, min_similarity=MIN_SIMILARITY, top_k=5):
    """RAG on, with the local embedding provider under a fake name and size."""
    monkeypatch.setattr(settings, "KNOWLEDGE_EMBEDDINGS_ENABLED", True)
    monkeypatch.setattr(settings, "KNOWLEDGE_EMBEDDING_PROVIDER", "local")
    monkeypatch.setattr(settings, "LOCAL_EMBEDDING_MODEL", MODEL)
    monkeypatch.setattr(settings, "LOCAL_EMBEDDING_DIMENSIONS", DIMS)
    monkeypatch.setattr(settings, "KNOWLEDGE_RAG_ENABLED", True)
    monkeypatch.setattr(settings, "KNOWLEDGE_RAG_MIN_SIMILARITY", min_similarity)
    monkeypatch.setattr(settings, "KNOWLEDGE_RAG_TOP_K", top_k)


class FakeEmbedQuery:
    def __init__(self, vector=None, error=None):
        self.vector = vector or [1.0, 0.0, 0.0]
        self.error = error
        self.calls = []
        self.on_call = None

    async def __call__(self, text, *, timeout_seconds=None):
        self.calls.append({"text": text, "timeout_seconds": timeout_seconds})
        if self.on_call:
            self.on_call()
        if self.error:
            raise self.error
        return list(self.vector)


class FakeLLM:
    def __init__(self, draft=None, error=None):
        self.draft = draft
        self.error = error
        self.calls = []
        self.on_call = None

    async def __call__(self, prompt, output_model, system_instruction="", timeout_seconds=60.0, model_name=None):
        self.calls.append({
            "prompt": prompt,
            "output_model": output_model,
            "system_instruction": system_instruction,
            "timeout_seconds": timeout_seconds,
            "model_name": model_name,
        })
        if self.on_call:
            self.on_call()
        if self.error:
            raise self.error
        return self.draft


REFUND_QUOTE = "Annual plans can be refunded within 30 days"


def claim(text=REFUND_QUOTE, source_ids=(1,), quotes=(REFUND_QUOTE,)):
    """One model claim: a fact, the source numbers stating it, exact quotes."""
    return KnowledgeClaim(text=text, source_ids=list(source_ids), quotes=list(quotes))


def draft(*claims, answerable=True, conflict=False, partial=False):
    """
    A structured model reply. With no claims given it holds one correct claim
    about the refund fixture, which the service turns into
    "Annual plans can be refunded within 30 days [S1]."
    """
    return KnowledgeAnswerDraft(
        answerable=answerable,
        claims=list(claims) if claims else [claim()],
        partially_answered=partial,
        conflicting_information=conflict,
    )


def install(monkeypatch, *, embed=None, llm=None):
    embed = embed or FakeEmbedQuery()
    llm = llm or FakeLLM(draft())
    monkeypatch.setattr(embedding_service, "embed_query", embed)
    monkeypatch.setattr(llm_service, "generate_structured", llm)
    return embed, llm


async def add_document(db_session, title, chunks, *, status="READY", published=True, model=MODEL):
    """chunks: list of (content, vector, page_start, page_end)."""
    data = f"{title}-{uuid.uuid4()}".encode()
    document = KnowledgeDocument(
        title=title,
        original_filename=f"{title}.txt",
        file_type="TXT",
        file_size=len(data),
        content_sha256=hashlib.sha256(data).hexdigest(),
        file_data=data,
        status=status,
        is_published=published,
        chunk_count=len(chunks),
    )
    db_session.add(document)
    await db_session.flush()
    rows = []
    for index, (content, vector, page_start, page_end) in enumerate(chunks):
        row = KnowledgeChunk(
            document_id=document.id,
            chunk_index=index,
            page_start=page_start,
            page_end=page_end,
            content=content,
            char_count=len(content),
            embedding=vector,
            embedding_model=model if vector is not None else None,
        )
        db_session.add(row)
        rows.append(row)
    await db_session.commit()
    return document, rows


class TrackingSessionFactory:
    """Wraps a session factory and counts sessions that are currently open."""

    def __init__(self, factory):
        self._factory = factory
        self.open = 0
        self.opened = 0

    def __call__(self):
        tracker = self

        class _Session:
            async def __aenter__(self):
                self._session = tracker._factory()
                tracker.open += 1
                tracker.opened += 1
                return await self._session.__aenter__()

            async def __aexit__(self, *exc):
                try:
                    return await self._session.__aexit__(*exc)
                finally:
                    tracker.open -= 1

        return _Session()
