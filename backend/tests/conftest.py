
import pytest_asyncio
import asyncio

if hasattr(asyncio, "WindowsSelectorEventLoopPolicy"):
    asyncio.set_event_loop_policy(
        asyncio.WindowsSelectorEventLoopPolicy()
    )
from httpx import ASGITransport, AsyncClient

from sqlalchemy import text

from sqlalchemy.ext.asyncio import (
    AsyncSession,
    async_sessionmaker,
    create_async_engine,
)

from app.main import app as fastapi_app
from app.config import settings
from app.database.base import Base
from app.database.session import get_db
from app.core.background import get_background_session_factory

# Import all models so SQLAlchemy knows about every table.
import app.models


# Make sure tests have their own database.
if not settings.TEST_DATABASE_URL:
    raise RuntimeError(
        "TEST_DATABASE_URL is missing from backend/.env"
    )


@pytest_asyncio.fixture
async def test_engine():
    engine = create_async_engine(
        settings.TEST_DATABASE_URL,
        echo=False,
        pool_pre_ping=True,
    )

    # Create all tables before the test. pgvector must be enabled first,
    # because knowledge_chunks has a VECTOR column. drop_all below never
    # removes the extension, so this is a no-op after the first run.
    async with engine.begin() as conn:
        await conn.execute(text("CREATE EXTENSION IF NOT EXISTS vector"))
        await conn.run_sync(Base.metadata.create_all)

    yield engine

    # Remove tables and close the engine after the test.
    async with engine.begin() as conn:
        await conn.run_sync(Base.metadata.drop_all)

    await engine.dispose()


@pytest_asyncio.fixture
async def db_session(test_engine):
    async with test_engine.connect() as connection:

        # Start an outer transaction.
        outer_transaction = await connection.begin()

        # Create a session that uses savepoints.
        TestingSessionLocal = async_sessionmaker(
            bind=connection,
            class_=AsyncSession,
            expire_on_commit=False,
            autoflush=False,
            join_transaction_mode="create_savepoint",
        )

        async with TestingSessionLocal() as session:
            yield session

        # Undo everything performed during the test,
        # including changes committed by API endpoints.
        await outer_transaction.rollback()


@pytest_asyncio.fixture
async def client(db_session):
    async def override_get_db():
        yield db_session

    fastapi_app.dependency_overrides[get_db] = override_get_db
    # Background jobs (AI classification, document processing) open their own
    # sessions; in tests they must use the test database, never the real one.
    background_factory = async_sessionmaker(
        bind=db_session.bind,
        class_=AsyncSession,
        expire_on_commit=False,
        autoflush=False,
        join_transaction_mode="create_savepoint",
    )
    fastapi_app.dependency_overrides[get_background_session_factory] = lambda: background_factory

    transport = ASGITransport(app=fastapi_app)

    async with AsyncClient(
        transport=transport,
        base_url="http://test",
    ) as test_client:
        yield test_client

    fastapi_app.dependency_overrides.pop(get_db, None)
    fastapi_app.dependency_overrides.pop(get_background_session_factory, None)


# ---------------------------------------------------------------------------
# Reusable test helpers
# ---------------------------------------------------------------------------
import pytest
from app.models.user import User
from app.core.security import hash_password, create_access_token


@pytest.fixture(autouse=True)
def isolate_embedding_settings(monkeypatch, request):
    """
    Tests never depend on the real .env embedding settings and can never
    reach Gemini embeddings: embeddings start disabled, the provider is
    the default local one, Gemini embeddings are unconfigured, and
    creating a real Gemini embeddings client fails. Loading the real local
    model also fails, except in tests marked `real_local_model`. Tests
    that need embeddings switch them on and supply fakes themselves.
    """
    from app.ai.providers import local_embeddings
    from app.ai.services import embedding_service
    from app.config import settings as app_settings

    monkeypatch.setattr(app_settings, "KNOWLEDGE_EMBEDDINGS_ENABLED", False)
    monkeypatch.setattr(app_settings, "KNOWLEDGE_EMBEDDING_PROVIDER", "local")
    monkeypatch.setattr(app_settings, "LOCAL_EMBEDDING_MODEL", "sentence-transformers/all-MiniLM-L6-v2")
    monkeypatch.setattr(app_settings, "LOCAL_EMBEDDING_DIMENSIONS", 384)
    monkeypatch.setattr(app_settings, "LOCAL_EMBEDDING_BATCH_SIZE", 32)
    monkeypatch.setattr(app_settings, "GEMINI_EMBEDDING_MODEL", None)
    monkeypatch.setattr(app_settings, "EMBEDDING_DIMENSIONS", None)
    monkeypatch.setattr(app_settings, "KNOWLEDGE_RAG_ENABLED", False)
    monkeypatch.setattr(app_settings, "KNOWLEDGE_RAG_MODEL", None)
    monkeypatch.setattr(app_settings, "KNOWLEDGE_RAG_MIN_SIMILARITY", None)

    def refuse_real_client():
        raise AssertionError("Tests must never create a real Gemini embeddings client")

    monkeypatch.setattr(embedding_service, "get_gemini_embeddings", refuse_real_client)

    if request.node.get_closest_marker("real_local_model") is None:
        def refuse_real_local_model():
            raise AssertionError(
                "Tests must not load the real local embedding model unless marked real_local_model"
            )

        monkeypatch.setattr(local_embeddings, "get_local_embedding_model", refuse_real_local_model)


@pytest_asyncio.fixture
async def user_factory(db_session):
    """Create users with CUSTOMER, AGENT, or ADMIN roles directly in the test DB."""
    async def make_user(
        role="CUSTOMER",
        email=None,
        full_name=None,
        is_active=True,
        password="StrongPassword123",
    ):
        import uuid

        unique = uuid.uuid4().hex[:10]
        user = User(
            full_name=full_name or f"Test {role.title()}",
            email=email or f"{role.lower()}-{unique}@example.com",
            password_hash=hash_password(password),
            role=role,
            is_active=is_active,
        )
        db_session.add(user)
        await db_session.flush()
        return user

    return make_user


@pytest.fixture
def auth_headers():
    """Build a Bearer header for a persisted test user."""
    def make_headers(user):
        token = create_access_token(str(user.id), user.role)
        return {"Authorization": f"Bearer {token}"}
    return make_headers


@pytest_asyncio.fixture
async def ticket_factory(client, user_factory, auth_headers):
    """Create a ticket through the public API as a customer."""
    async def make_ticket(customer=None, category_id=None, title="Test support ticket"):
        customer = customer or await user_factory(role="CUSTOMER")
        payload = {
            "title": title,
            "description": "This is a sufficiently detailed test ticket description.",
        }
        if category_id is not None:
            payload["category_id"] = str(category_id)
        response = await client.post(
            "/api/v1/tickets/",
            json=payload,
            headers=auth_headers(customer),
        )
        assert response.status_code == 201, response.text
        return customer, response.json()

    return make_ticket
