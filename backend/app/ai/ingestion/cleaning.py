"""
Clean extracted text without throwing away meaningful content.

Steps (in order): Unicode NFKC normalisation, line-ending/control-character
cleanup, safe hyphenation repair, whitespace normalisation and (for PDFs
with several pages) removal of header/footer lines repeated on most pages.
"""

import re
import unicodedata
from collections import Counter

from app.ai.ingestion.extraction import ExtractedPage

# Control characters except tab (\t) and newline (\n).
_CONTROL_CHARS = re.compile(r"[\x00-\x08\x0b-\x1f\x7f]")
# "infor-\nmation" -> "information": only between two lowercase letters,
# so real hyphenated words at a line end ("e-\nmail" is rare) are mostly safe.
_HYPHEN_BREAK = re.compile(r"([a-z])-\n([a-z])")
_SPACES = re.compile(r"[ \t ]+")
_MANY_NEWLINES = re.compile(r"\n{3,}")
_DIGITS = re.compile(r"\d+")
# After digits become '#': "page # of #", "#", "- # -", "#/#", "p. #".
_PAGE_NUMBER_LINE = re.compile(r"^[\W_]*(page|pg\.?|p\.)?\s*#\s*((of|/)\s*#)?[\W_]*$")

# Header/footer detection settings.
_EDGE_LINES = 2           # look at the first/last 2 non-empty lines of a page
_MIN_PAGES_FOR_EDGES = 3  # need at least 3 pages to call something "repeated"
_REPEAT_RATIO = 0.6       # line must appear on at least 60% of pages
_MAX_EDGE_LINE_LEN = 100  # never remove long lines


def clean_text(text: str) -> str:
    """Normalise one block of text."""
    text = unicodedata.normalize("NFKC", text)
    text = text.replace("\r\n", "\n").replace("\r", "\n").replace("\f", "\n")
    text = _CONTROL_CHARS.sub("", text)
    text = _HYPHEN_BREAK.sub(r"\1\2", text)

    lines = [_SPACES.sub(" ", line).strip() for line in text.split("\n")]
    text = "\n".join(lines)
    text = _MANY_NEWLINES.sub("\n\n", text)
    return text.strip()


def _could_be_header_or_footer(line: str) -> bool:
    """
    Headers/footers are short labels ("ACME Handbook", "Page 3 of 9").
    A line that ends like a sentence is treated as real content and kept.
    """
    return bool(line) and len(line) <= _MAX_EDGE_LINE_LEN and not line.endswith((".", "?", "!"))


def _edge_key(line: str) -> str:
    """
    Key used to spot the same header/footer on different pages.

    Page-number lines ("Page 3 of 9", "- 3 -", "3/9") match whatever the
    numbers are. Every other line must repeat exactly (ignoring case), so
    headings like "Chapter 1" / "Chapter 2" are never treated as headers.
    """
    lowered = line.lower()
    numbered = _DIGITS.sub("#", lowered)
    if _PAGE_NUMBER_LINE.match(numbered):
        return numbered
    return lowered


def _has_body(lines: list[str]) -> bool:
    """
    Only pages with more lines than the top+bottom edges can have a header
    or footer. On shorter pages every line is "content" and must be kept.
    """
    return sum(1 for line in lines if line) > 2 * _EDGE_LINES


def _repeated_edge_keys(pages_lines: list[list[str]]) -> set[str]:
    """Edge lines (by key) that repeat on most pages."""
    counts: Counter[str] = Counter()
    for lines in pages_lines:
        if not _has_body(lines):
            continue
        non_empty = [line for line in lines if line]
        edges = non_empty[:_EDGE_LINES] + non_empty[-_EDGE_LINES:]
        # Count each key once per page.
        counts.update({_edge_key(line) for line in edges if _could_be_header_or_footer(line)})

    threshold = max(_MIN_PAGES_FOR_EDGES, int(len(pages_lines) * _REPEAT_RATIO + 0.9999))
    return {key for key, count in counts.items() if count >= threshold}


def _strip_edges(lines: list[str], repeated: set[str]) -> list[str]:
    """Remove repeated lines, but only from the top and bottom edges of a page."""
    if not _has_body(lines):
        return lines
    non_empty_positions = [i for i, line in enumerate(lines) if line]
    edge_positions = set(non_empty_positions[:_EDGE_LINES] + non_empty_positions[-_EDGE_LINES:])
    return [
        line
        for i, line in enumerate(lines)
        if not (i in edge_positions and _could_be_header_or_footer(line) and _edge_key(line) in repeated)
    ]


def clean_pages(pages: list[ExtractedPage]) -> list[ExtractedPage]:
    """Clean every page and drop running headers/footers on multi-page PDFs."""
    cleaned = [ExtractedPage(page.page_number, clean_text(page.text)) for page in pages]

    if len(cleaned) < _MIN_PAGES_FOR_EDGES:
        return cleaned

    pages_lines = [page.text.split("\n") for page in cleaned]
    repeated = _repeated_edge_keys(pages_lines)
    if not repeated:
        return cleaned

    result = []
    for page, lines in zip(cleaned, pages_lines):
        text = "\n".join(_strip_edges(lines, repeated))
        result.append(ExtractedPage(page.page_number, _MANY_NEWLINES.sub("\n\n", text).strip()))
    return result
