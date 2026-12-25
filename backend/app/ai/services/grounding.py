"""
Deterministic claim-to-source grounding checks for knowledge-base answers.

The model answers with a list of claims. Each claim is one fact, the
numbers of the sources that state it, and the exact words ("quotes")
copied from those sources. These checks decide, without any AI model,
whether every claim is tied to the source it cites:

1. Structure: claim text, at least one source number, at least one quote.
2. Source numbers exist (1 .. number of sources given to the model).
3. Quote anchoring (the main guarantee): every quote appears word for
   word in one of the claim's cited sources, after normalising case,
   spacing and punctuation. A quote found only in a different source is
   a wrong citation; a quote found nowhere is invented.
4. Numbers and currency in the claim appear in its quotes (catches
   changed time limits and invented prices).
5. Negation matches: a claim may not add "not", "never", "excluded" and
   similar words its quotes lack, or state what a quote negates without
   the negation ("must never disable" -> "may disable").
6. Relatedness: the claim shares at least one content word with its quotes.
7. No borrowed or invented details (a heuristic, see below):
   - a two-word phrase in the claim that is missing from the cited sources
     but present in another retrieved source is "borrowed" from a source
     the claim does not cite (this is how the "compressed air" detail
     attached to the wrong source is caught), and
   - a two-word phrase made of words found in no source at all, or more
     than a few such words, is an invented detail.

Check 7 compares two-word phrases rather than single words on purpose:
single everyday words ("power", "off") appear in many chunks, so a
single-word rule would reject ordinary paraphrases.

What these checks prove: the claim's quoted words, numbers and key
phrases come from the source it cites. What they do not prove: that the
claim's meaning matches the quote (a claim could misread a correctly
quoted sentence). That would need semantic verification (e.g. a local
NLI model), which is intentionally not part of this module.
"""

import re
import unicodedata
from dataclasses import dataclass
from typing import Protocol, Sequence

MAX_CLAIMS = 10
MAX_CLAIM_CHARS = 400
MAX_SOURCE_IDS_PER_CLAIM = 5
MAX_QUOTES_PER_CLAIM = 3
# A quote needs enough words to be a real anchor ("update the BIOS" is fine,
# "the laptop" or "thermal protection" alone is not). Atomic claims often
# quote short instructions, so 4+ words was too strict in live testing.
MIN_QUOTE_WORDS = 3
MIN_QUOTE_CONTENT_WORDS = 2
MAX_QUOTE_CHARS = 300
# Content words found in no retrieved source (paraphrase words such as
# "disconnect"). A few are normal; more suggests invented content.
MAX_UNSUPPORTED_WORDS = 3
# How many content words after "not", "never", ... count as negated.
NEGATION_WINDOW = 2

# Reason codes (safe to log: they never contain answer or source text).
NO_CLAIMS = "no_claims"
TOO_MANY_CLAIMS = "too_many_claims"
EMPTY_CLAIM = "empty_claim"
CLAIM_TOO_LONG = "claim_too_long"
NO_SOURCE_IDS = "no_source_ids"
TOO_MANY_SOURCE_IDS = "too_many_source_ids"
INVALID_SOURCE_ID = "invalid_source_id"
NO_QUOTES = "no_quotes"
TOO_MANY_QUOTES = "too_many_quotes"
QUOTE_TOO_SHORT = "quote_too_short"
QUOTE_TOO_LONG = "quote_too_long"
QUOTE_IN_UNCITED_SOURCE = "quote_in_uncited_source"
QUOTE_NOT_FOUND = "quote_not_found"
NUMBER_MISMATCH = "number_mismatch"
CURRENCY_MISMATCH = "currency_mismatch"
NEGATION_MISMATCH = "negation_mismatch"
QUOTE_UNRELATED = "quote_unrelated"
BORROWED_DETAIL = "borrowed_detail"
UNSUPPORTED_DETAIL = "unsupported_detail"

_MARKER = re.compile(r"\[\s*S?\s*\d+(?:\s*[,;]\s*S?\s*\d+)*\s*\]", re.IGNORECASE)
_TOKEN = re.compile(r"\d+(?:\.\d+)?|[^\W\d_]+")
_TYPOGRAPHY = str.maketrans({"’": "'", "‘": "'", "“": '"', "”": '"',
                             "–": "-", "—": "-", "−": "-"})

NUMBER_WORDS = {
    "zero": "0", "one": "1", "once": "1", "two": "2", "twice": "2", "three": "3", "thrice": "3",
    "four": "4", "five": "5", "six": "6", "seven": "7", "eight": "8", "nine": "9", "ten": "10",
    "eleven": "11", "twelve": "12", "fifteen": "15", "twenty": "20", "thirty": "30",
    "forty": "40", "fifty": "50", "sixty": "60", "ninety": "90", "hundred": "100",
}
NEGATION_WORDS = {
    "not", "no", "never", "cannot", "without", "none", "nothing", "neither", "nor",
    "avoid", "exclude", "excluded", "excludes", "except",
}
CURRENCY_SYMBOLS = ("₹", "$", "€", "£")  # rupee, dollar, euro, pound
CURRENCY_WORDS = {"rupee", "rupees", "rs", "inr", "dollar", "dollars", "usd", "euro", "euros", "eur", "gbp"}
# Everyday words that carry no policy content of their own.
STOPWORDS = {
    "a", "about", "after", "again", "all", "also", "an", "and", "any", "are", "as", "at", "be",
    "been", "before", "being", "both", "but", "by", "can", "could", "did", "do", "does", "doing",
    "during", "each", "either", "else", "even", "every", "first", "for", "from", "further", "get",
    "gets", "had", "has", "have", "having", "he", "her", "here", "him", "his", "how", "however", "i",
    "if", "in", "into", "is", "it", "its", "itself", "just", "may", "me", "might", "more", "most",
    "must", "my", "need", "needs", "of", "off", "on", "only", "or", "other", "our", "out", "over",
    "own", "per", "please", "same", "she", "should", "so", "some", "such", "than", "that", "the",
    "their", "them", "then", "there", "these", "they", "this", "those", "through", "to", "too",
    "under", "until", "up", "us", "very", "was", "we", "were", "what", "when", "where", "whether",
    "which", "while", "who", "whom", "why", "will", "with", "would", "yes", "you", "your", "yours",
    "yourself", "make", "sure", "ensure", "able", "allowed", "way", "ways", "case", "cases", "like",
}


class ClaimLike(Protocol):
    text: str
    source_ids: list[int]
    quotes: list[str]


@dataclass(frozen=True)
class GroundingResult:
    ok: bool
    # One reason code per failing claim (the first check it failed).
    reasons: tuple[str, ...] = ()


# --- text normalisation ----------------------------------------------------------

def strip_markers(text: str) -> str:
    """Remove source markers such as [S1] or [S1, S3] the model may have written."""
    return " ".join(_MARKER.sub(" ", text).split())


def tokens(text: str) -> list[str]:
    """Lower-case words and numbers, with typography and contractions normalised."""
    text = unicodedata.normalize("NFKC", text).translate(_TYPOGRAPHY).lower()
    text = re.sub(r"\bcan't\b", "cannot", text)
    text = re.sub(r"\bwon't\b", "will not", text)
    text = re.sub(r"n't\b", " not", text)
    return _TOKEN.findall(text)


def _phrase(words: list[str]) -> str:
    return f" {' '.join(words)} "


def stem(word: str) -> str:
    """Very small suffix stripper, applied the same way to claims and sources."""
    for suffix, replacement in (("ies", "y"), ("ing", ""), ("ed", ""), ("es", ""), ("s", ""), ("ly", "")):
        if word.endswith(suffix) and len(word) - len(suffix) >= 3:
            word = word[: len(word) - len(suffix)] + replacement
            break
    if word.endswith("e") and len(word) > 4:
        word = word[:-1]
    return word


def _is_content(word: str) -> bool:
    return (
        len(word) >= 3
        and not word[0].isdigit()
        and word not in STOPWORDS
        and word not in NEGATION_WORDS
        and word not in NUMBER_WORDS
    )


def content_stems(words: list[str]) -> list[str]:
    return [stem(w) for w in words if _is_content(w)]


def _bigrams(sequence: list[str]) -> set[tuple[str, str]]:
    return set(zip(sequence, sequence[1:]))


def numbers(words: list[str]) -> set[str]:
    found = set()
    for word in words:
        if word[0].isdigit():
            found.add(word.rstrip("0").rstrip(".") if "." in word else word)
        elif word in NUMBER_WORDS:
            found.add(NUMBER_WORDS[word])
    return found


def _singular_one(claim_words: list[str], quote_lists: list[list[str]]) -> set[str]:
    """
    {"1"} if every "one X" in the claim is written "a X", "an X" or "per X"
    in a quote ("twice in one week" = "twice in a week"); otherwise empty.
    Only the exact following word counts, so "one week" never matches
    "a month".
    """
    pairs = {(words[i], words[i + 1]) for words in quote_lists for i in range(len(words) - 1)}
    uses = [claim_words[i + 1] for i, w in enumerate(claim_words[:-1]) if w == "one"]
    if "1" in numbers([w for w in claim_words if w != "one"]) or "one" not in claim_words[:-1] or not uses:
        return set()
    if all(any((article, nxt) in pairs for article in ("a", "an", "per")) for nxt in uses):
        return {"1"}
    return set()


def _negated_words(quote_lists: list[list[str]]) -> set[str]:
    """
    Content words a quote negates: the first few content words after each
    negation word ("must never try to disable" -> try, disable). A claim
    without any negation must not state these words, or it has dropped the
    negation. A negation elsewhere in the quote ("no longer available")
    does not affect a claim that is about something else.
    """
    negated = set()
    for words in quote_lists:
        for index, word in enumerate(words):
            if word not in NEGATION_WORDS:
                continue
            following = content_stems(words[index + 1:])
            negated.update(following[:NEGATION_WINDOW])
    return negated


@dataclass(frozen=True)
class _Source:
    phrase: str
    stems: frozenset[str]
    bigrams: frozenset[tuple[str, str]]


def _index(text: str) -> _Source:
    words = tokens(text)
    sequence = content_stems(words)
    return _Source(phrase=_phrase(words), stems=frozenset(sequence), bigrams=frozenset(_bigrams(sequence)))


# --- checks -----------------------------------------------------------------------

def _check_claim(claim: ClaimLike, sources: list[_Source], question_stems: set[str]) -> str | None:
    text = strip_markers(claim.text or "")
    if not text:
        return EMPTY_CLAIM
    if len(text) > MAX_CLAIM_CHARS:
        return CLAIM_TOO_LONG

    ids = list(dict.fromkeys(claim.source_ids or []))
    if not ids:
        return NO_SOURCE_IDS
    if len(ids) > MAX_SOURCE_IDS_PER_CLAIM:
        return TOO_MANY_SOURCE_IDS
    if any(isinstance(i, bool) or not isinstance(i, int) or not 1 <= i <= len(sources) for i in ids):
        return INVALID_SOURCE_ID

    quotes = [q for q in (claim.quotes or []) if q and q.strip()]
    if not quotes:
        return NO_QUOTES
    if len(quotes) > MAX_QUOTES_PER_CLAIM:
        return TOO_MANY_QUOTES

    cited = [sources[i - 1] for i in ids]
    uncited = [s for n, s in enumerate(sources, start=1) if n not in ids]

    quote_words: list[str] = []
    quote_lists: list[list[str]] = []
    for quote in quotes:
        if len(quote) > MAX_QUOTE_CHARS:
            return QUOTE_TOO_LONG
        words = tokens(quote)
        meaningful = len(content_stems(words)) + sum(w in NEGATION_WORDS for w in words)
        if len(words) < MIN_QUOTE_WORDS or meaningful < MIN_QUOTE_CONTENT_WORDS:
            return QUOTE_TOO_SHORT
        phrase = _phrase(words)
        if not any(phrase in s.phrase for s in cited):
            if any(phrase in s.phrase for s in uncited):
                return QUOTE_IN_UNCITED_SOURCE
            return QUOTE_NOT_FOUND
        quote_words.extend(words)
        quote_lists.append(words)

    claim_words = tokens(text)

    # Numbers and currency must come from the quotes themselves.
    if not numbers(claim_words) - _singular_one(claim_words, quote_lists) <= numbers(quote_words):
        return NUMBER_MISMATCH
    quote_text = " ".join(quotes)
    if any(symbol in text and symbol not in quote_text for symbol in CURRENCY_SYMBOLS):
        return CURRENCY_MISMATCH
    if (set(claim_words) & CURRENCY_WORDS) - set(quote_words):
        return CURRENCY_MISMATCH

    claim_negated = bool(set(claim_words) & NEGATION_WORDS)
    if claim_negated and not set(quote_words) & NEGATION_WORDS:
        return NEGATION_MISMATCH  # negation added
    if not claim_negated and _negated_words(quote_lists) & set(content_stems(claim_words)):
        return NEGATION_MISMATCH  # negation dropped: the claim states what the quote negates

    claim_sequence = content_stems(claim_words)
    if claim_sequence and not set(claim_sequence) & set(content_stems(quote_words)):
        return QUOTE_UNRELATED

    # Borrowed or invented details (heuristic; see module docstring).
    cited_stems = set().union(*(s.stems for s in cited))
    cited_bigrams = set().union(*(s.bigrams for s in cited))
    all_stems = set().union(*(s.stems for s in sources))
    uncited_bigrams = set().union(*(s.bigrams for s in uncited)) if uncited else set()

    for pair in zip(claim_sequence, claim_sequence[1:]):  # in claim order, so the reason is stable
        if pair in cited_bigrams or set(pair) <= question_stems:
            continue
        if pair in uncited_bigrams and not set(pair) <= cited_stems:
            return BORROWED_DETAIL
        if not (set(pair) & (all_stems | question_stems)):
            return UNSUPPORTED_DETAIL

    unsupported = {w for w in claim_sequence if w not in all_stems and w not in question_stems}
    if len(unsupported) > MAX_UNSUPPORTED_WORDS:
        return UNSUPPORTED_DETAIL
    return None


def check_claims(claims: Sequence[ClaimLike], sources: Sequence[str], question: str = "") -> GroundingResult:
    """
    Check every claim against the source texts given to the model
    (`sources[0]` is S1). The answer is grounded only if every claim passes.
    """
    if not claims:
        return GroundingResult(False, (NO_CLAIMS,))
    if len(claims) > MAX_CLAIMS:
        return GroundingResult(False, (TOO_MANY_CLAIMS,))
    indexed = [_index(text) for text in sources]
    question_stems = set(content_stems(tokens(question)))
    reasons = tuple(
        reason for reason in (_check_claim(c, indexed, question_stems) for c in claims) if reason is not None
    )
    return GroundingResult(ok=not reasons, reasons=reasons)


def compose_answer(claims: Sequence[ClaimLike]) -> str:
    """
    Build the answer text from grounded claims, one sentence per claim with
    its own source markers, e.g. "Unplug the charger [S1]." The markers use
    the single-source format the frontend turns into links.
    """
    sentences = []
    for claim in claims:
        text = strip_markers(claim.text).rstrip().rstrip(".").rstrip()
        markers = "".join(f"[S{n}]" for n in sorted(dict.fromkeys(claim.source_ids)))
        sentences.append(f"{text} {markers}.")
    return " ".join(sentences)
