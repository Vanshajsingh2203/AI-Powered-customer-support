from langchain_google_genai import ChatGoogleGenerativeAI, GoogleGenerativeAIEmbeddings

from app.config import settings


def get_gemini_model(model_name: str | None = None) -> ChatGoogleGenerativeAI:
    """
    Create and return the configured Gemini chat model.

    `model_name` lets one feature (e.g. knowledge-base answers) use a
    different Gemini model; by default GEMINI_MODEL is used.
    """

    return ChatGoogleGenerativeAI(
        model=model_name or settings.GEMINI_MODEL,
        api_key=settings.GEMINI_API_KEY,
        temperature=0.2,
    )


def get_gemini_embeddings() -> GoogleGenerativeAIEmbeddings:
    """
    Create the configured Gemini embedding model.

    Uses the same API key as the chat model. Creating it makes no network
    call. The task type (document vs query) is chosen per call by the
    embedding service. Raises RuntimeError if the model or dimension is
    not configured.
    """

    if not settings.GEMINI_EMBEDDING_MODEL or settings.EMBEDDING_DIMENSIONS is None:
        raise RuntimeError(
            "Embedding model is not configured "
            "(set GEMINI_EMBEDDING_MODEL and EMBEDDING_DIMENSIONS)"
        )

    return GoogleGenerativeAIEmbeddings(
        model=settings.GEMINI_EMBEDDING_MODEL,
        api_key=settings.GEMINI_API_KEY,
        output_dimensionality=settings.EMBEDDING_DIMENSIONS,
    )
