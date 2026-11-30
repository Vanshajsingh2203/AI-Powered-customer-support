import asyncio
import inspect
import logging
from unittest.mock import AsyncMock, MagicMock, patch

import pytest
from langchain_core.runnables import RunnableLambda

from app.ai.services import llm_service
from app.ai.services.llm_service import (
    LLMTimeoutError,
    STRUCTURED_LLM_TIMEOUT_SECONDS,
    generate_structured,
)
from app.schemas.ai.summary import TicketSummary

# The service imports get_gemini_model directly, so patch it where it is used.
GET_MODEL_PATH = "app.ai.services.llm_service.get_gemini_model"

# The ticket AI service imports generate_structured directly.
GENERATE_STRUCTURED_PATH = "app.ai.services.ticket_ai_service.generate_structured"


def _fake_model(async_func):
    """
    Build a fake Gemini model whose structured output runs async_func.

    No real API call is made: the chain calls our function instead.
    """
    model = MagicMock()
    model.with_structured_output.return_value = RunnableLambda(
        lambda value: value,
        afunc=async_func,
    )
    return model


def _summary():
    return TicketSummary(
        issue_summary="Duplicate charge.",
        key_points=["Charged twice"],
        troubleshooting_steps=[],
        current_situation="Waiting for details.",
        unresolved_questions=[],
    )


def test_default_structured_timeout_is_60_seconds():
    """All structured AI calls share a 60 second default timeout."""
    default = inspect.signature(generate_structured).parameters["timeout_seconds"].default

    assert STRUCTURED_LLM_TIMEOUT_SECONDS == 60.0
    assert default == STRUCTURED_LLM_TIMEOUT_SECONDS


def test_timeout_error_is_runtime_error():
    """Existing RuntimeError handling still catches timeouts."""
    assert issubclass(LLMTimeoutError, RuntimeError)


@pytest.mark.asyncio
async def test_generate_structured_returns_model_output():
    """A fast model response is returned unchanged."""
    expected = _summary()

    async def respond(_value):
        return expected

    with patch(GET_MODEL_PATH, return_value=_fake_model(respond)):
        result = await generate_structured(
            prompt="Summarise this.",
            output_model=TicketSummary,
        )

    assert result == expected


@pytest.mark.asyncio
async def test_generate_structured_timeout_raises_llm_timeout_error(caplog):
    """A slow model raises LLMTimeoutError and logs a timeout, not a generic failure."""

    async def slow(_value):
        await asyncio.sleep(5)

    with patch(GET_MODEL_PATH, return_value=_fake_model(slow)):
        with caplog.at_level(logging.ERROR, logger=llm_service.__name__):
            with pytest.raises(LLMTimeoutError, match="timed out"):
                await generate_structured(
                    prompt="Summarise this.",
                    output_model=TicketSummary,
                    timeout_seconds=0.05,
                )

    messages = [record.getMessage() for record in caplog.records]

    assert any("timed out after 0.05s" in message for message in messages)
    # The timeout must not be re-wrapped and logged as a generic failure.
    assert not any("invocation failed" in message for message in messages)


@pytest.mark.asyncio
async def test_generate_structured_other_failure_is_not_timeout(caplog):
    """Non-timeout errors stay a generic RuntimeError without provider details."""

    async def broken(_value):
        raise ConnectionError("secret-provider-detail")

    with patch(GET_MODEL_PATH, return_value=_fake_model(broken)):
        with caplog.at_level(logging.ERROR, logger=llm_service.__name__):
            with pytest.raises(RuntimeError) as exc_info:
                await generate_structured(
                    prompt="Summarise this.",
                    output_model=TicketSummary,
                )

    assert not isinstance(exc_info.value, LLMTimeoutError)
    assert str(exc_info.value) == "AI model invocation failed"

    messages = [record.getMessage() for record in caplog.records]

    # Only the exception type is logged, never its message.
    assert any("failed: ConnectionError" in message for message in messages)
    assert not any("secret-provider-detail" in message for message in messages)


async def _create_ticket(client, auth_headers, customer):
    """Create a ticket as the customer and return its JSON."""
    response = await client.post(
        "/api/v1/tickets/",
        headers=auth_headers(customer),
        json={
            "title": "Duplicate charge on my account",
            "description": "I was charged twice for the same subscription.",
        },
    )
    assert response.status_code == 201, response.text
    return response.json()


@pytest.mark.asyncio
@pytest.mark.parametrize(
    "path, expected_detail",
    [
        ("summary", "Unable to generate ticket summary right now."),
        ("suggested-reply", "Unable to generate suggested reply right now."),
    ],
)
async def test_ai_endpoints_return_generic_500_on_timeout(
    client, user_factory, auth_headers, path, expected_detail
):
    """A model timeout becomes a generic 500 with no internal details."""
    customer = await user_factory(role="CUSTOMER")
    admin = await user_factory(role="ADMIN")
    ticket = await _create_ticket(client, auth_headers, customer)

    with patch(GENERATE_STRUCTURED_PATH, new_callable=AsyncMock) as mock_generate:
        mock_generate.side_effect = LLMTimeoutError("AI model invocation timed out")

        response = await client.post(
            f"/api/v1/tickets/{ticket['id']}/{path}",
            headers=auth_headers(admin),
        )

    assert response.status_code == 500, response.text
    assert response.json() == {"detail": expected_detail}
    mock_generate.assert_called_once()
