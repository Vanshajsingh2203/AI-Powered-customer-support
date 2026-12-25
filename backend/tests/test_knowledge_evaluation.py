"""
Tests for the retrieval evaluation framework.

Uses the offline hashing embedder only (no network). These tests check
that the metrics are correct and the pipeline runs end to end through
pgvector; they do not judge real semantic retrieval quality.
"""

import hashlib

import pytest

from app.ai.evaluation import local_embeddings
from app.ai.evaluation.metrics import hit_at_k, precision_at_k, recall_at_k, reciprocal_rank
from app.ai.evaluation.retrieval_evaluation import (
    ExpectedEvidence,
    evidence_matches,
    format_report,
    load_dataset,
    run_retrieval_evaluation,
)
from app.models.knowledge import KnowledgeChunk, KnowledgeDocument
from app.services.knowledge_search_service import KnowledgeSearchResult


# --- metrics ---------------------------------------------------------------

def test_hit_rate_and_reciprocal_rank():
    ranking = [False, False, True, False, True]
    assert hit_at_k(ranking, 2) == 0.0
    assert hit_at_k(ranking, 3) == 1.0
    assert reciprocal_rank(ranking) == pytest.approx(1 / 3)
    assert reciprocal_rank([False, False]) == 0.0
    assert hit_at_k([], 3) == 0.0


def test_precision_divides_by_k():
    assert precision_at_k([True, False, True], 3) == pytest.approx(2 / 3)
    assert precision_at_k([True], 5) == pytest.approx(1 / 5)
    with pytest.raises(ValueError):
        precision_at_k([True], 0)


def test_recall_counts_evidence_items_found_within_k():
    assert recall_at_k([0, 4], 3) == 0.5
    assert recall_at_k([0, 2], 3) == 1.0
    assert recall_at_k([None, None], 5) == 0.0
    with pytest.raises(ValueError):
        recall_at_k([], 3)


def test_evidence_matching_checks_document_phrase_and_page():
    result = KnowledgeSearchResult(
        chunk_id=None, document_id=None, document_title="Refund Policy",
        content="Card refunds usually appear within 5 to 10\nbusiness days.",
        page_start=2, page_end=3, distance=0.1, similarity=0.9,
    )
    assert evidence_matches(result, ExpectedEvidence("Refund Policy", "5 to 10 business days", page=2))
    assert evidence_matches(result, ExpectedEvidence("Refund Policy", "5 TO 10 business DAYS"))
    assert not evidence_matches(result, ExpectedEvidence("Other Doc", "5 to 10 business days"))
    assert not evidence_matches(result, ExpectedEvidence("Refund Policy", "14 business days"))
    assert not evidence_matches(result, ExpectedEvidence("Refund Policy", "5 to 10 business days", page=1))


# --- dataset ---------------------------------------------------------------

def test_dataset_is_complete_and_labels_point_at_real_text():
    dataset = load_dataset()
    pages = {doc.title: doc.pages for doc in dataset.documents}

    assert len(dataset.cases) >= 20
    assert len({case.id for case in dataset.cases}) == len(dataset.cases)
    assert {case.category for case in dataset.cases} >= {
        "direct", "paraphrase", "multi_evidence", "page_reference", "unanswerable", "conflicting",
    }

    for case in dataset.cases:
        if not case.answerable:
            assert case.expected == (), case.id
            continue
        assert case.expected, case.id
        for evidence in case.expected:
            # Every label must quote text that really is on that page.
            assert evidence.document in pages, case.id
            page_text = " ".join(pages[evidence.document][evidence.page - 1].lower().split())
            assert " ".join(evidence.contains.lower().split()) in page_text, case.id

    # Multi-evidence and conflict cases really need several pieces of evidence.
    for case in dataset.cases:
        if case.category in ("multi_evidence", "conflicting"):
            assert len(case.expected) >= 2, case.id
    conflicts = [c for c in dataset.cases if c.category == "conflicting"]
    assert all(len({e.document for e in c.expected}) >= 2 for c in conflicts)


# --- end to end through pgvector -------------------------------------------

async def test_evaluation_runs_end_to_end_with_offline_embeddings(db_session):
    report = await run_retrieval_evaluation(
        db_session,
        embed_documents=local_embeddings.embed_documents,
        embed_query=local_embeddings.embed_query,
        embedding_model=local_embeddings.LOCAL_EMBEDDING_MODEL,
        dimensions=local_embeddings.LOCAL_EMBEDDING_DIMENSIONS,
    )

    dataset = load_dataset()
    assert len(report.case_results) == len(dataset.cases)
    assert report.chunk_count >= len(dataset.documents)
    for k in (3, 5):
        assert 0.0 <= report.hit_rate(k) <= 1.0
        assert 0.0 <= report.precision(k) <= 1.0
        assert 0.0 <= report.recall(k) <= 1.0
    assert report.hit_rate(5) >= report.hit_rate(3)
    assert 0.0 <= report.mrr() <= 1.0
    # A direct question that repeats the document's words is found first.
    direct = next(r for r in report.case_results if r.case.id == "direct-03")
    assert direct.relevant[0] is True

    text = format_report(report)
    assert "Hit Rate@3" in text and "Threshold analysis" in text


async def test_evaluation_never_searches_real_knowledge(db_session):
    """Real chunks (not labelled "eval:") must not appear in evaluation results."""
    data = b"real company document"
    real = KnowledgeDocument(
        title="Real Internal Document", original_filename="real.txt", file_type="TXT",
        file_size=len(data), content_sha256=hashlib.sha256(data).hexdigest(), file_data=data,
        status="READY", is_published=True,
    )
    db_session.add(real)
    await db_session.flush()
    question = "How long does express shipping take?"
    db_session.add(KnowledgeChunk(
        document_id=real.id, chunk_index=0, page_start=1, page_end=1,
        content=question, char_count=len(question),
        embedding=local_embeddings.embed_text(question),
        embedding_model=local_embeddings.LOCAL_EMBEDDING_MODEL,
    ))
    await db_session.flush()

    report = await run_retrieval_evaluation(
        db_session,
        embed_documents=local_embeddings.embed_documents,
        embed_query=local_embeddings.embed_query,
        embedding_model=local_embeddings.LOCAL_EMBEDDING_MODEL,
        dimensions=local_embeddings.LOCAL_EMBEDDING_DIMENSIONS,
    )
    case = next(r for r in report.case_results if r.case.id == "direct-03")
    assert case.relevant[0] is True  # the identical real chunk was not returned first


def test_local_embedder_is_deterministic_and_never_zero():
    first = local_embeddings.embed_text("Refunds are processed quickly")
    assert first == local_embeddings.embed_text("Refunds are processed quickly")
    assert len(first) == local_embeddings.LOCAL_EMBEDDING_DIMENSIONS
    assert any(local_embeddings.embed_text("the and of"))  # stop words only
