"""
Integration tests for the admin knowledge base (upload, processing, management).

Background jobs: FastAPI runs BackgroundTasks after the response, and the
httpx ASGI transport waits for them, so processing has finished when
`client.post(...)` returns. Jobs use a separate session bound to the
test connection (injected through `get_background_session_factory`), so
they see the test data and everything is rolled back after each test.
No Gemini, embedding or other external calls are made.
"""

import asyncio
import hashlib
import io
import logging
import uuid

import pytest
import pytest_asyncio
from pypdf import PdfWriter
from pypdf.generic import DecodedStreamObject, DictionaryObject, NameObject
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker

from app.core.background import get_background_session_factory, run_document_job
from app.main import app as fastapi_app
from app.models.knowledge import KnowledgeChunk, KnowledgeDocument
from app.services import knowledge_service

BASE = "/api/v1/admin/knowledge/documents"


# ---------------------------------------------------------------------------
# Helpers and fixtures
# ---------------------------------------------------------------------------

def make_pdf(pages_lines: list[list[str]]) -> bytes:
    """Build a small text PDF (Helvetica) with one list of lines per page."""
    writer = PdfWriter()
    font = DictionaryObject({
        NameObject("/Type"): NameObject("/Font"),
        NameObject("/Subtype"): NameObject("/Type1"),
        NameObject("/BaseFont"): NameObject("/Helvetica"),
    })
    font_ref = writer._add_object(font)
    for lines in pages_lines:
        page = writer.add_blank_page(width=612, height=792)
        ops = ["BT", "/F1 11 Tf", "14 TL", "72 740 Td"]
        ops += [f"({line}) Tj T*" for line in lines]
        ops.append("ET")
        stream = DecodedStreamObject()
        stream.set_data("\n".join(ops).encode("latin-1"))
        page[NameObject("/Contents")] = writer._add_object(stream)
        page[NameObject("/Resources")] = DictionaryObject(
            {NameObject("/Font"): DictionaryObject({NameObject("/F1"): font_ref})}
        )
    buffer = io.BytesIO()
    writer.write(buffer)
    return buffer.getvalue()


def three_page_pdf() -> bytes:
    topics = ["refunds", "shipping", "warranty"]
    pages = []
    for number, topic in enumerate(topics, start=1):
        lines = ["ACME Support Handbook", f"Section {number}: {topic}"]
        lines += [f"Our {topic} rule number {i} explains what customers can expect from us." for i in range(1, 25)]
        lines.append(f"Page {number} of 3")
        pages.append(lines)
    return make_pdf(pages)


def long_text(paragraphs: int = 12, marker: str = "") -> bytes:
    body = "\n\n".join(
        f"Paragraph {p}{marker}. " + " ".join(f"Sentence {s} about returns and exchanges." for s in range(1, 12))
        for p in range(1, paragraphs + 1)
    )
    return body.encode("utf-8")


@pytest_asyncio.fixture
async def kb_session_factory(db_session):
    """A separate session factory on the test connection, for background jobs."""
    return async_sessionmaker(
        bind=db_session.bind,
        class_=AsyncSession,
        expire_on_commit=False,
        autoflush=False,
        join_transaction_mode="create_savepoint",
    )


@pytest_asyncio.fixture
async def kb_client(client, kb_session_factory):
    fastapi_app.dependency_overrides[get_background_session_factory] = lambda: kb_session_factory
    yield client
    fastapi_app.dependency_overrides.pop(get_background_session_factory, None)


@pytest_asyncio.fixture
async def admin_headers(user_factory, auth_headers, db_session):
    admin = await user_factory(role="ADMIN")
    # Commit, so an endpoint that rolls back (e.g. a 404 on delete) cannot
    # undo the admin user in the shared test session.
    await db_session.commit()
    return auth_headers(admin)


async def upload(client, headers, filename, content, title=None):
    data = {"title": title} if title is not None else None
    return await client.post(
        BASE,
        files={"file": (filename, content, "application/octet-stream")},
        data=data,
        headers=headers,
    )


async def fetch(client, headers, db_session, document_id):
    """
    GET a document. The test request session is shared across requests,
    so drop its cached objects first to see the background job's writes
    (in production every request has a fresh session).
    """
    db_session.expire_all()
    response = await client.get(f"{BASE}/{document_id}", headers=headers)
    assert response.status_code == 200, response.text
    return response.json()


async def all_chunks(client, headers, db_session, document_id):
    db_session.expire_all()
    response = await client.get(f"{BASE}/{document_id}/chunks?limit=100", headers=headers)
    assert response.status_code == 200, response.text
    return response.json()


async def insert_document(db_session, status="PENDING", content=None, file_type="TXT", is_published=False):
    """Create a document row directly (to set up specific states)."""
    content = content or f"Document body {uuid.uuid4()} with enough text to keep.".encode()
    document = KnowledgeDocument(
        title="Inserted document",
        original_filename="inserted.txt" if file_type == "TXT" else "inserted.pdf",
        file_type=file_type,
        file_size=len(content),
        content_sha256=hashlib.sha256(content).hexdigest(),
        file_data=content,
        status=status,
        chunk_count=0,
        char_count=0,
        is_published=is_published,
    )
    db_session.add(document)
    await db_session.commit()
    return document


async def reload(db_session, document_id) -> KnowledgeDocument:
    """Read a document again from the database, overwriting cached values."""
    result = await db_session.execute(
        select(KnowledgeDocument)
        .where(KnowledgeDocument.id == document_id)
        .execution_options(populate_existing=True)
    )
    return result.scalar_one()


async def chunk_rows(db_session, document_id) -> int:
    return (
        await db_session.execute(
            select(func.count()).select_from(KnowledgeChunk).where(KnowledgeChunk.document_id == document_id)
        )
    ).scalar_one()


# ---------------------------------------------------------------------------
# Authorization
# ---------------------------------------------------------------------------

async def test_admin_can_list_documents(kb_client, admin_headers):
    response = await kb_client.get(BASE, headers=admin_headers)
    assert response.status_code == 200
    assert response.json() == {"items": [], "total": 0, "page": 1, "limit": 20, "total_pages": 0}


@pytest.mark.parametrize("role", ["CUSTOMER", "AGENT"])
async def test_non_admins_get_403_on_every_endpoint(kb_client, user_factory, auth_headers, role):
    headers = auth_headers(await user_factory(role=role))
    doc_id = uuid.uuid4()
    calls = [
        kb_client.get(BASE, headers=headers),
        kb_client.post(BASE, files={"file": ("a.txt", b"hello world text", "text/plain")}, headers=headers),
        kb_client.get(f"{BASE}/{doc_id}", headers=headers),
        kb_client.get(f"{BASE}/{doc_id}/chunks", headers=headers),
        kb_client.post(f"{BASE}/{doc_id}/reprocess", headers=headers),
        kb_client.patch(f"{BASE}/{doc_id}", json={"title": "x"}, headers=headers),
        kb_client.delete(f"{BASE}/{doc_id}", headers=headers),
    ]
    for call in calls:
        response = await call
        assert response.status_code == 403, response.text


async def test_unauthenticated_request_is_rejected(kb_client):
    response = await kb_client.get(BASE)
    assert response.status_code in (401, 403)


# ---------------------------------------------------------------------------
# Upload and processing
# ---------------------------------------------------------------------------

async def test_txt_upload_is_processed_to_ready(kb_client, admin_headers, db_session):
    response = await upload(kb_client, admin_headers, "Refund_policy-2026.txt", long_text())
    assert response.status_code == 202, response.text
    body = response.json()
    assert body["status"] == "PENDING"
    assert body["title"] == "Refund policy 2026"
    assert body["file_type"] == "TXT"
    assert "file_data" not in body

    document = await fetch(kb_client, admin_headers, db_session, body["id"])
    assert document["status"] == "READY"
    assert document["error_message"] is None
    assert document["page_count"] == 1
    assert document["processed_at"] is not None
    assert document["char_count"] > 0

    chunks = await all_chunks(kb_client, admin_headers, db_session, body["id"])
    assert chunks["total"] == document["chunk_count"] >= 2
    assert [c["chunk_index"] for c in chunks["items"]] == list(range(chunks["total"]))
    assert all(c["page_start"] == c["page_end"] == 1 for c in chunks["items"])
    assert all(c["content"].strip() and c["char_count"] == len(c["content"]) for c in chunks["items"])
    assert all(c["char_count"] <= knowledge_service_chunk_size() for c in chunks["items"])


def knowledge_service_chunk_size() -> int:
    from app.ai.ingestion.chunking import CHUNK_SIZE
    return CHUNK_SIZE


async def test_pdf_upload_keeps_page_metadata(kb_client, admin_headers, db_session):
    response = await upload(kb_client, admin_headers, "handbook.PDF", three_page_pdf(), title="  Support handbook ")
    assert response.status_code == 202, response.text
    doc_id = response.json()["id"]
    assert response.json()["title"] == "Support handbook"

    document = await fetch(kb_client, admin_headers, db_session, doc_id)
    assert document["status"] == "READY", document["error_message"]
    assert document["file_type"] == "PDF"
    assert document["page_count"] == 3

    items = (await all_chunks(kb_client, admin_headers, db_session, doc_id))["items"]
    assert len(items) == document["chunk_count"] >= 3
    assert [c["chunk_index"] for c in items] == list(range(len(items)))
    assert items[0]["page_start"] == 1
    assert items[-1]["page_end"] == 3
    assert all(1 <= c["page_start"] <= c["page_end"] <= 3 for c in items)

    # Every chunk's page range matches the sections it contains.
    for number, topic in enumerate(["refunds", "shipping", "warranty"], start=1):
        containing = [c for c in items if f"Our {topic} rule" in c["content"]]
        assert containing, f"no chunk for page {number}"
        assert all(c["page_start"] <= number <= c["page_end"] for c in containing)

    # Running header and "Page N of 3" footer were removed by cleaning.
    joined = "\n".join(c["content"] for c in items)
    assert "ACME Support Handbook" not in joined
    assert "of 3" not in joined


# ---------------------------------------------------------------------------
# Validation
# ---------------------------------------------------------------------------

@pytest.mark.parametrize(
    "filename, content, expected_status",
    [
        ("notes.docx", b"PK\x03\x04 not supported", 400),
        ("no_extension", b"plain text", 400),
        ("fake.pdf", b"This is not really a PDF file", 400),
        ("empty.txt", b"", 400),
        ("blank.txt", b"   \n\n\t  ", 400),
        ("latin1.txt", "Caf\xe9 cr\xe8me".encode("latin-1"), 400),
        ("binary.txt", b"abc\x00def", 400),
    ],
)
async def test_invalid_uploads_are_rejected(kb_client, admin_headers, db_session, filename, content, expected_status):
    response = await upload(kb_client, admin_headers, filename, content)
    assert response.status_code == expected_status, response.text
    assert await db_session.scalar(select(func.count()).select_from(KnowledgeDocument)) == 0


async def test_utf8_with_bom_is_accepted(kb_client, admin_headers, db_session):
    response = await upload(kb_client, admin_headers, "bom.txt", "﻿Café crème policy text.".encode("utf-8"))
    assert response.status_code == 202, response.text
    items = (await all_chunks(kb_client, admin_headers, db_session, response.json()["id"]))["items"]
    assert items[0]["content"] == "Café crème policy text."


async def test_oversized_upload_returns_413(kb_client, admin_headers):
    too_big = b"a" * (knowledge_service.MAX_KNOWLEDGE_FILE_SIZE + 1)
    response = await upload(kb_client, admin_headers, "big.txt", too_big)
    assert response.status_code == 413


async def test_duplicate_content_returns_409(kb_client, admin_headers):
    first = await upload(kb_client, admin_headers, "one.txt", b"Exactly the same knowledge text.")
    assert first.status_code == 202
    second = await upload(kb_client, admin_headers, "two.txt", b"Exactly the same knowledge text.")
    assert second.status_code == 409


async def test_pdf_without_text_fails_with_clear_message(kb_client, admin_headers, db_session):
    response = await upload(kb_client, admin_headers, "scan.pdf", make_pdf([[], []]))
    assert response.status_code == 202, response.text

    document = await fetch(kb_client, admin_headers, db_session, response.json()["id"])
    assert document["status"] == "FAILED"
    assert "OCR" in document["error_message"]
    assert document["chunk_count"] == 0
    assert document["is_published"] is False


async def test_damaged_pdf_fails_safely(kb_client, admin_headers, db_session):
    response = await upload(kb_client, admin_headers, "broken.pdf", b"%PDF-1.7\nthis is not a real pdf body")
    assert response.status_code == 202, response.text
    document = await fetch(kb_client, admin_headers, db_session, response.json()["id"])
    assert document["status"] == "FAILED"
    assert document["error_message"]
    assert "Traceback" not in document["error_message"]


# ---------------------------------------------------------------------------
# Management
# ---------------------------------------------------------------------------

async def test_list_pagination_and_status_filter(kb_client, admin_headers, db_session):
    for index in range(3):
        assert (await upload(kb_client, admin_headers, f"doc{index}.txt", f"Knowledge text {index}.".encode())).status_code == 202
    assert (await upload(kb_client, admin_headers, "scan.pdf", make_pdf([[]]))).status_code == 202
    db_session.expire_all()

    page1 = (await kb_client.get(f"{BASE}?page=1&limit=3", headers=admin_headers)).json()
    page2 = (await kb_client.get(f"{BASE}?page=2&limit=3", headers=admin_headers)).json()
    assert (page1["total"], page1["total_pages"], len(page1["items"])) == (4, 2, 3)
    assert len(page2["items"]) == 1
    assert {d["id"] for d in page1["items"]}.isdisjoint({d["id"] for d in page2["items"]})
    assert "file_data" not in page1["items"][0]

    failed = (await kb_client.get(f"{BASE}?status=FAILED", headers=admin_headers)).json()
    ready = (await kb_client.get(f"{BASE}?status=READY", headers=admin_headers)).json()
    assert failed["total"] == 1 and failed["items"][0]["original_filename"] == "scan.pdf"
    assert ready["total"] == 3

    invalid = await kb_client.get(f"{BASE}?status=DONE", headers=admin_headers)
    assert invalid.status_code == 422


async def test_chunk_preview_pagination(kb_client, admin_headers, db_session):
    doc_id = (await upload(kb_client, admin_headers, "long.txt", long_text(paragraphs=20))).json()["id"]
    db_session.expire_all()

    first = (await kb_client.get(f"{BASE}/{doc_id}/chunks?page=1&limit=2", headers=admin_headers)).json()
    second = (await kb_client.get(f"{BASE}/{doc_id}/chunks?page=2&limit=2", headers=admin_headers)).json()
    assert first["total"] >= 3
    assert first["total_pages"] == -(-first["total"] // 2)
    assert [c["chunk_index"] for c in first["items"]] == [0, 1]
    assert [c["chunk_index"] for c in second["items"]] == [2, 3][: len(second["items"])]
    assert first["document_id"] == doc_id


async def test_title_update_and_publication_rules(kb_client, admin_headers, db_session):
    ready_id = (await upload(kb_client, admin_headers, "ok.txt", b"Publishable knowledge text.")).json()["id"]
    failed_id = (await upload(kb_client, admin_headers, "scan.pdf", make_pdf([[]]))).json()["id"]
    db_session.expire_all()

    renamed = await kb_client.patch(f"{BASE}/{ready_id}", json={"title": "  Returns guide  "}, headers=admin_headers)
    assert renamed.status_code == 200 and renamed.json()["title"] == "Returns guide"

    published = await kb_client.patch(f"{BASE}/{ready_id}", json={"is_published": True}, headers=admin_headers)
    assert published.status_code == 200 and published.json()["is_published"] is True

    rejected = await kb_client.patch(f"{BASE}/{failed_id}", json={"is_published": True}, headers=admin_headers)
    assert rejected.status_code == 400
    assert (await fetch(kb_client, admin_headers, db_session, failed_id))["is_published"] is False

    unpublished = await kb_client.patch(f"{BASE}/{ready_id}", json={"is_published": False}, headers=admin_headers)
    assert unpublished.json()["is_published"] is False

    empty_title = await kb_client.patch(f"{BASE}/{ready_id}", json={"title": "   "}, headers=admin_headers)
    assert empty_title.status_code == 422


async def test_publishing_pending_document_is_rejected(kb_client, admin_headers, db_session):
    document = await insert_document(db_session, status="PENDING")
    response = await kb_client.patch(f"{BASE}/{document.id}", json={"is_published": True}, headers=admin_headers)
    assert response.status_code == 400


async def test_reprocess_replaces_chunks_instead_of_duplicating(kb_client, admin_headers, db_session):
    doc_id = (await upload(kb_client, admin_headers, "long.txt", long_text())).json()["id"]
    before = await all_chunks(kb_client, admin_headers, db_session, doc_id)
    await kb_client.patch(f"{BASE}/{doc_id}", json={"is_published": True}, headers=admin_headers)

    response = await kb_client.post(f"{BASE}/{doc_id}/reprocess", headers=admin_headers)
    assert response.status_code == 202, response.text
    assert response.json()["status"] == "PENDING"

    after = await all_chunks(kb_client, admin_headers, db_session, doc_id)
    document = await fetch(kb_client, admin_headers, db_session, doc_id)
    assert document["status"] == "READY"
    assert document["is_published"] is True  # kept after a successful reprocess
    assert after["total"] == before["total"] == document["chunk_count"]
    assert await chunk_rows(db_session, uuid.UUID(doc_id)) == before["total"]
    assert {c["id"] for c in after["items"]}.isdisjoint({c["id"] for c in before["items"]})
    assert [c["content"] for c in after["items"]] == [c["content"] for c in before["items"]]


async def test_reprocess_retries_failed_document(kb_client, admin_headers, db_session):
    document = await insert_document(db_session, status="FAILED", content=long_text(marker=" retry"))
    response = await kb_client.post(f"{BASE}/{document.id}/reprocess", headers=admin_headers)
    assert response.status_code == 202
    refreshed = await fetch(kb_client, admin_headers, db_session, document.id)
    assert refreshed["status"] == "READY"
    assert refreshed["error_message"] is None
    assert refreshed["chunk_count"] >= 1


@pytest.mark.parametrize("state", ["PENDING", "PROCESSING"])
async def test_reprocess_refused_while_queued_or_running(kb_client, admin_headers, db_session, state):
    document = await insert_document(db_session, status=state)
    response = await kb_client.post(f"{BASE}/{document.id}/reprocess", headers=admin_headers)
    assert response.status_code == 409


async def test_delete_cascades_to_chunks(kb_client, admin_headers, db_session):
    doc_id = (await upload(kb_client, admin_headers, "long.txt", long_text())).json()["id"]
    db_session.expire_all()
    assert await chunk_rows(db_session, uuid.UUID(doc_id)) >= 1

    response = await kb_client.delete(f"{BASE}/{doc_id}", headers=admin_headers)
    assert response.status_code == 200
    assert await chunk_rows(db_session, uuid.UUID(doc_id)) == 0
    db_session.expire_all()
    assert (await kb_client.get(f"{BASE}/{doc_id}", headers=admin_headers)).status_code == 404


async def test_missing_documents_return_404(kb_client, admin_headers):
    missing = uuid.uuid4()
    responses = [
        await kb_client.get(f"{BASE}/{missing}", headers=admin_headers),
        await kb_client.get(f"{BASE}/{missing}/chunks", headers=admin_headers),
        await kb_client.post(f"{BASE}/{missing}/reprocess", headers=admin_headers),
        await kb_client.patch(f"{BASE}/{missing}", json={"title": "x"}, headers=admin_headers),
        await kb_client.delete(f"{BASE}/{missing}", headers=admin_headers),
    ]
    assert [r.status_code for r in responses] == [404] * 5
    assert (await kb_client.get(f"{BASE}/not-a-uuid", headers=admin_headers)).status_code == 422


# ---------------------------------------------------------------------------
# Background behaviour (process_document called directly)
# ---------------------------------------------------------------------------

async def test_processing_uses_its_own_sessions(db_session, kb_session_factory):
    document = await insert_document(db_session, content=long_text())
    opened = []

    def tracking_factory():
        session = kb_session_factory()
        opened.append(session)
        return session

    await knowledge_service.process_document(document.id, session_factory=tracking_factory)

    # One short session to claim the document, a new one to save the chunks.
    assert len(opened) == 2
    assert all(session is not db_session for session in opened)
    refreshed = await reload(db_session, document.id)
    assert refreshed.status == "READY"


async def test_processing_skips_documents_that_are_not_pending(db_session, kb_session_factory):
    document = await insert_document(db_session, status="READY")
    await knowledge_service.process_document(document.id, session_factory=kb_session_factory)
    refreshed = await reload(db_session, document.id)
    assert refreshed.status == "READY" and refreshed.chunk_count == 0


async def test_unexpected_processing_error_marks_failed_and_logs(db_session, kb_session_factory, monkeypatch, caplog):
    document = await insert_document(db_session, is_published=False)

    def explode(file_type, data):
        raise RuntimeError("secret internal detail")

    monkeypatch.setattr(knowledge_service, "build_processed_content", explode)

    with caplog.at_level(logging.ERROR, logger="app.services.knowledge_service"):
        await knowledge_service.process_document(document.id, session_factory=kb_session_factory)

    refreshed = await reload(db_session, document.id)
    assert refreshed.status == "FAILED"
    assert refreshed.error_message == knowledge_service.UNEXPECTED_ERROR_MESSAGE
    assert "secret internal detail" not in refreshed.error_message  # never exposed
    assert "secret internal detail" in caplog.text                  # but logged


async def test_runner_serialises_document_processing(db_session, kb_session_factory, monkeypatch):
    first = await insert_document(db_session, content=b"First document text for processing.")
    second = await insert_document(db_session, content=b"Second document text for processing.")

    original = knowledge_service.build_processed_content
    state = {"running": 0, "max": 0}

    def slow_build(file_type, data):
        state["running"] += 1
        state["max"] = max(state["max"], state["running"])
        import time
        time.sleep(0.05)
        state["running"] -= 1
        return original(file_type, data)

    monkeypatch.setattr(knowledge_service, "build_processed_content", slow_build)

    results = await asyncio.gather(
        run_document_job(knowledge_service.process_document, first.id, session_factory=kb_session_factory),
        run_document_job(knowledge_service.process_document, second.id, session_factory=kb_session_factory),
    )

    assert results == [True, True]
    assert state["max"] == 1
    for document in (first, second):
        assert (await reload(db_session, document.id)).status == "READY"


async def test_startup_recovery_marks_interrupted_documents_failed(db_session, kb_session_factory):
    pending = await insert_document(db_session, status="PENDING")
    processing = await insert_document(db_session, status="PROCESSING", is_published=True)
    ready = await insert_document(db_session, status="READY")

    recovered = await knowledge_service.recover_interrupted_documents(kb_session_factory)
    assert recovered == 2

    for document in (pending, processing):
        refreshed = await reload(db_session, document.id)
        assert refreshed.status == "FAILED"
        assert refreshed.error_message == knowledge_service.INTERRUPTED_MESSAGE
        assert refreshed.is_published is False
    assert (await reload(db_session, ready.id)).status == "READY"


async def test_recovered_document_can_be_reprocessed(kb_client, admin_headers, db_session, kb_session_factory):
    document = await insert_document(db_session, status="PROCESSING", content=long_text(marker=" recovered"))
    await knowledge_service.recover_interrupted_documents(kb_session_factory)
    await reload(db_session, document.id)  # drop the cached PROCESSING state

    response = await kb_client.post(f"{BASE}/{document.id}/reprocess", headers=admin_headers)
    assert response.status_code == 202
    assert (await fetch(kb_client, admin_headers, db_session, document.id))["status"] == "READY"


# ---------------------------------------------------------------------------
# Regressions found while building the pipeline
# ---------------------------------------------------------------------------

async def test_short_txt_note_is_ready(kb_client, admin_headers, db_session):
    doc_id = (await upload(kb_client, admin_headers, "hours.txt", b"Open 9-5.")).json()["id"]
    document = await fetch(kb_client, admin_headers, db_session, doc_id)
    assert document["status"] == "READY"
    assert document["chunk_count"] == 1


def test_cleaning_keeps_short_pages_and_sentences():
    from app.ai.ingestion.cleaning import clean_pages
    from app.ai.ingestion.extraction import ExtractedPage

    # Short pages: every line is content, nothing may be removed.
    short = [ExtractedPage(i, "Slide title\nRepeated short line") for i in range(1, 4)]
    assert [p.text for p in clean_pages(short)] == ["Slide title\nRepeated short line"] * 3

    # Long pages: the label header and page footer go, a repeated sentence stays.
    pages = [
        ExtractedPage(
            i,
            f"ACME Handbook\nTopic {i} intro\nBody line one for {i}\nBody line two for {i}\n"
            f"Response times are under one day.\nPage {i} of 3",
        )
        for i in range(1, 4)
    ]
    cleaned = [p.text for p in clean_pages(pages)]
    assert all("ACME Handbook" not in text and "of 3" not in text for text in cleaned)
    assert all("Response times are under one day." in text for text in cleaned)
    assert all(f"Topic {i} intro" in text for i, text in enumerate(cleaned, start=1))


def test_text_cleaning_normalises_safely():
    from app.ai.ingestion.cleaning import clean_text

    raw = "The infor-\nmation is\tsplit   here.\r\n\r\n\r\n\r\nNext\x07 para ﬁle. Self-\nService stays."
    assert clean_text(raw) == "The information is split here.\n\nNext para file. Self-\nService stays."


# ---------------------------------------------------------------------------
# Keeping the last good version when reprocessing fails
# ---------------------------------------------------------------------------

async def _ready_published_document(kb_client, admin_headers, db_session):
    doc_id = (await upload(kb_client, admin_headers, "policy.txt", long_text(marker=" kept"))).json()["id"]
    response = await kb_client.patch(f"{BASE}/{doc_id}", json={"is_published": True}, headers=admin_headers)
    assert response.status_code == 200, response.text
    before = await all_chunks(kb_client, admin_headers, db_session, doc_id)
    return doc_id, before


async def test_failed_reprocess_keeps_previous_published_version(kb_client, admin_headers, db_session, monkeypatch):
    doc_id, before = await _ready_published_document(kb_client, admin_headers, db_session)

    def broken_extraction(file_type, data):
        raise knowledge_service.DocumentProcessingError("The PDF could not be read.")

    monkeypatch.setattr(knowledge_service, "build_processed_content", broken_extraction)
    response = await kb_client.post(f"{BASE}/{doc_id}/reprocess", headers=admin_headers)
    assert response.status_code == 202

    document = await fetch(kb_client, admin_headers, db_session, doc_id)
    after = await all_chunks(kb_client, admin_headers, db_session, doc_id)
    assert document["status"] == "READY"
    assert document["is_published"] is True
    assert document["chunk_count"] == before["total"]
    assert document["error_message"] == knowledge_service.PREVIOUS_VERSION_KEPT_PREFIX + "The PDF could not be read."
    assert [c["id"] for c in after["items"]] == [c["id"] for c in before["items"]]


async def test_unexpected_reprocess_error_also_keeps_previous_version(kb_client, admin_headers, db_session, monkeypatch):
    doc_id, before = await _ready_published_document(kb_client, admin_headers, db_session)

    def explode(file_type, data):
        raise RuntimeError("internal detail")

    monkeypatch.setattr(knowledge_service, "build_processed_content", explode)
    await kb_client.post(f"{BASE}/{doc_id}/reprocess", headers=admin_headers)

    document = await fetch(kb_client, admin_headers, db_session, doc_id)
    assert document["status"] == "READY" and document["is_published"] is True
    assert "internal detail" not in document["error_message"]
    assert document["error_message"].endswith(knowledge_service.UNEXPECTED_ERROR_MESSAGE)
    assert await chunk_rows(db_session, uuid.UUID(doc_id)) == before["total"]


async def test_successful_reprocess_after_kept_failure_clears_the_message(kb_client, admin_headers, db_session, monkeypatch):
    doc_id, _ = await _ready_published_document(kb_client, admin_headers, db_session)
    original = knowledge_service.build_processed_content

    def broken_extraction(file_type, data):
        raise knowledge_service.DocumentProcessingError("Temporary problem.")

    monkeypatch.setattr(knowledge_service, "build_processed_content", broken_extraction)
    await kb_client.post(f"{BASE}/{doc_id}/reprocess", headers=admin_headers)
    monkeypatch.setattr(knowledge_service, "build_processed_content", original)
    await fetch(kb_client, admin_headers, db_session, doc_id)
    await kb_client.post(f"{BASE}/{doc_id}/reprocess", headers=admin_headers)

    document = await fetch(kb_client, admin_headers, db_session, doc_id)
    assert document["status"] == "READY"
    assert document["error_message"] is None


async def test_first_processing_failure_still_fails_without_chunks(db_session, kb_session_factory, monkeypatch):
    """No previous version: behaviour is unchanged (FAILED, unpublished, no chunks)."""
    document = await insert_document(db_session, content=long_text())

    def broken_extraction(file_type, data):
        raise knowledge_service.DocumentProcessingError("Unreadable.")

    monkeypatch.setattr(knowledge_service, "build_processed_content", broken_extraction)
    await knowledge_service.process_document(document.id, session_factory=kb_session_factory)

    refreshed = await reload(db_session, document.id)
    assert refreshed.status == "FAILED"
    assert refreshed.error_message == "Unreadable."
    assert refreshed.is_published is False
    assert await chunk_rows(db_session, document.id) == 0


async def test_interrupted_reprocess_keeps_previous_version_on_restart(db_session, kb_session_factory):
    document = await insert_document(db_session, content=long_text())
    await knowledge_service.process_document(document.id, session_factory=kb_session_factory)
    refreshed = await reload(db_session, document.id)
    chunk_count = refreshed.chunk_count
    refreshed.is_published = True
    refreshed.status = "PROCESSING"  # server stopped during a reprocess
    await db_session.commit()

    recovered = await knowledge_service.recover_interrupted_documents(kb_session_factory)

    refreshed = await reload(db_session, document.id)
    assert recovered == 1
    assert refreshed.status == "READY"
    assert refreshed.is_published is True
    assert refreshed.error_message == knowledge_service.PREVIOUS_VERSION_KEPT_PREFIX + knowledge_service.INTERRUPTED_MESSAGE
    assert await chunk_rows(db_session, document.id) == chunk_count
