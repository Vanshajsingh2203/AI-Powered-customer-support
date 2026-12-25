"""
Attachment upload, list and download.

Files are written to a temporary folder (UPLOAD_DIR is patched), never to
backend/uploads.
"""

import pytest
from sqlalchemy import update

from app.models.attachment import Attachment
from app.services import attachment_service as attachment_module


@pytest.fixture(autouse=True)
def temp_upload_dir(tmp_path, monkeypatch):
    folder = tmp_path / "uploads" / "tickets"
    monkeypatch.setattr(attachment_module, "UPLOAD_DIR", folder)
    return folder


@pytest.fixture
async def setup(user_factory, ticket_factory):
    """An agent (so the ticket gets auto-assigned), a customer and their ticket."""
    agent = await user_factory(role="AGENT")
    customer, ticket = await ticket_factory()
    assert ticket["assigned_agent_id"] == str(agent.id)
    return {"agent": agent, "customer": customer, "ticket": ticket}


async def upload(client, headers, ticket_id, name="notes.txt", data=b"hello support", content_type="text/plain"):
    response = await client.post(
        f"/api/v1/tickets/{ticket_id}/attachments",
        files={"file": (name, data, content_type)},
        headers=headers,
    )
    assert response.status_code == 201, response.text
    return response.json()


async def test_customer_lists_and_downloads_own_attachment(client, auth_headers, setup):
    headers = auth_headers(setup["customer"])
    ticket_id = setup["ticket"]["id"]
    uploaded = await upload(client, headers, ticket_id)

    listing = await client.get(f"/api/v1/tickets/{ticket_id}/attachments", headers=headers)
    assert listing.status_code == 200
    [item] = listing.json()
    assert item["id"] == uploaded["id"]
    assert item["file_name"] == "notes.txt"
    assert item["file_size"] == len(b"hello support")
    assert item["uploader_name"] == setup["customer"].full_name
    assert item["uploader_role"] == "CUSTOMER"

    download = await client.get(f"/api/v1/tickets/{ticket_id}/attachments/{uploaded['id']}/download", headers=headers)
    assert download.status_code == 200
    assert download.content == b"hello support"
    assert download.headers["content-disposition"].startswith("attachment;")
    assert "notes.txt" in download.headers["content-disposition"]
    assert download.headers["x-content-type-options"] == "nosniff"


async def test_claimed_html_type_is_never_served_as_html(client, auth_headers, setup):
    """A browser can claim any type on upload; the served type comes from the extension."""
    headers = auth_headers(setup["customer"])
    ticket_id = setup["ticket"]["id"]
    uploaded = await upload(client, headers, ticket_id, data=b"<script>alert(1)</script>", content_type="text/html")

    [item] = (await client.get(f"/api/v1/tickets/{ticket_id}/attachments", headers=headers)).json()
    assert item["content_type"] == "text/plain; charset=utf-8"

    download = await client.get(f"/api/v1/tickets/{ticket_id}/attachments/{uploaded['id']}/download", headers=headers)
    assert download.headers["content-type"].startswith("text/plain")
    assert download.headers["content-disposition"].startswith("attachment;")


async def test_assigned_agent_and_admin_can_download(client, auth_headers, user_factory, setup):
    ticket_id = setup["ticket"]["id"]
    uploaded = await upload(client, auth_headers(setup["customer"]), ticket_id, name="photo.png", data=b"\x89PNG fake")
    admin = await user_factory(role="ADMIN")

    for user in (setup["agent"], admin):
        url = f"/api/v1/tickets/{ticket_id}/attachments/{uploaded['id']}/download"
        response = await client.get(url, headers=auth_headers(user))
        assert response.status_code == 200, user.role
        assert response.headers["content-type"] == "image/png"
        assert response.content == b"\x89PNG fake"


async def test_other_users_cannot_see_attachments(client, auth_headers, user_factory, setup):
    ticket_id = setup["ticket"]["id"]
    uploaded = await upload(client, auth_headers(setup["customer"]), ticket_id)
    other_customer = await user_factory(role="CUSTOMER")
    other_agent = await user_factory(role="AGENT")  # not assigned to this ticket

    for user in (other_customer, other_agent):
        headers = auth_headers(user)
        listing = await client.get(f"/api/v1/tickets/{ticket_id}/attachments", headers=headers)
        download = await client.get(
            f"/api/v1/tickets/{ticket_id}/attachments/{uploaded['id']}/download", headers=headers
        )
        assert listing.status_code == 404, user.role
        assert download.status_code == 404, user.role


async def test_attachment_cannot_be_read_through_another_ticket(client, auth_headers, ticket_factory, setup):
    """The attachment id must belong to the ticket in the URL."""
    customer = setup["customer"]
    uploaded = await upload(client, auth_headers(customer), setup["ticket"]["id"])
    _, second_ticket = await ticket_factory(customer=customer)

    response = await client.get(
        f"/api/v1/tickets/{second_ticket['id']}/attachments/{uploaded['id']}/download",
        headers=auth_headers(customer),
    )
    assert response.status_code == 404


async def test_missing_file_on_disk_is_404(client, auth_headers, temp_upload_dir, setup):
    headers = auth_headers(setup["customer"])
    ticket_id = setup["ticket"]["id"]
    uploaded = await upload(client, headers, ticket_id)
    for path in temp_upload_dir.rglob("*.txt"):
        path.unlink()

    response = await client.get(f"/api/v1/tickets/{ticket_id}/attachments/{uploaded['id']}/download", headers=headers)
    assert response.status_code == 404


async def test_stored_path_outside_the_upload_folder_is_refused(client, auth_headers, db_session, tmp_path, setup):
    """Even if a database row were tampered with, no file outside uploads/ is served."""
    headers = auth_headers(setup["customer"])
    ticket_id = setup["ticket"]["id"]
    uploaded = await upload(client, headers, ticket_id)
    secret = tmp_path / "secret.txt"
    secret.write_text("do not leak")
    await db_session.execute(
        update(Attachment).where(Attachment.id == uploaded["id"]).values(file_path=str(secret))
    )
    await db_session.commit()

    response = await client.get(f"/api/v1/tickets/{ticket_id}/attachments/{uploaded['id']}/download", headers=headers)
    assert response.status_code == 404
    assert b"do not leak" not in response.content


async def test_empty_list_and_unknown_attachment(client, auth_headers, setup):
    headers = auth_headers(setup["customer"])
    ticket_id = setup["ticket"]["id"]
    assert (await client.get(f"/api/v1/tickets/{ticket_id}/attachments", headers=headers)).json() == []
    response = await client.get(
        f"/api/v1/tickets/{ticket_id}/attachments/00000000-0000-0000-0000-000000000000/download", headers=headers
    )
    assert response.status_code == 404
