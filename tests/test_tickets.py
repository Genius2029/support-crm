from aiogram import Bot
from aiogram.exceptions import TelegramAPIError
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.client import Client
from app.models.message import Message
from app.models.ticket import Ticket


async def test_tickets_require_token(api):
    response = await api.get("/tickets")

    assert response.status_code in (401, 403)


async def test_ticket_list_shows_client_name(api, auth_headers, ticket_id):
    response = await api.get("/tickets", headers=auth_headers)

    assert response.status_code == 200
    tickets = response.json()
    assert len(tickets) == 1
    assert tickets[0]["client_name"] == "Test Client"


async def test_reply_is_sent_to_telegram_and_saved(api, auth_headers, ticket_id, monkeypatch):
    sent = []

    async def fake_send_message(self, chat_id, text, **kwargs):
        sent.append({"chat_id": chat_id, "text": text})

    monkeypatch.setattr(Bot, "send_message", fake_send_message)

    response = await api.post(
        f"/tickets/{ticket_id}/messages",
        json={"text": "Hello!"},
        headers=auth_headers,
    )

    assert response.status_code == 200
    assert sent == [{"chat_id": 111222333, "text": "Hello!"}]

    messages = await api.get(f"/tickets/{ticket_id}/messages", headers=auth_headers)
    assert [m["text"] for m in messages.json()] == ["Hello!"]


async def test_failed_delivery_saves_nothing(api, auth_headers, ticket_id, monkeypatch):
    async def broken_send_message(self, chat_id, text, **kwargs):
        raise TelegramAPIError(method=None, message="bot was blocked by the user")

    monkeypatch.setattr(Bot, "send_message", broken_send_message)

    response = await api.post(
        f"/tickets/{ticket_id}/messages",
        json={"text": "Hello!"},
        headers=auth_headers,
    )

    assert response.status_code == 502

    messages = await api.get(f"/tickets/{ticket_id}/messages", headers=auth_headers)
    assert messages.json() == []


async def add_messages(engine, ticket_id, *messages):
    async with AsyncSession(engine) as session:
        for minute, (sender, text) in enumerate(messages):
            created_at = f"2026-01-01T10:{minute:02}:00+00:00"
            session.add(Message(ticket_id=ticket_id, sender_type=sender, text=text, created_at=created_at))
            await session.flush()
        await session.commit()


async def test_list_shows_last_message_and_waiting_time(api, engine, auth_headers, ticket_id):
    await add_messages(engine, ticket_id, ("client", "Hi"), ("manager", "Hello"), ("client", "One"), ("client", "Two"))

    ticket = (await api.get("/tickets", headers=auth_headers)).json()[0]

    assert ticket["first_message"] == "Hi"
    assert ticket["last_message"] == "Two"
    assert ticket["last_sender"] == "client"
    # counted from the first message after the reply, not from the latest one
    assert ticket["waiting_since"] == "2026-01-01T10:02:00+00:00"


async def test_answered_and_closed_tickets_are_not_waiting(api, engine, auth_headers, ticket_id):
    await add_messages(engine, ticket_id, ("client", "Hi"), ("manager", "Hello"))
    assert (await api.get("/tickets", headers=auth_headers)).json()[0]["waiting_since"] is None

    await add_messages(engine, ticket_id, ("client", "Thanks"))
    assert (await api.get("/tickets", headers=auth_headers)).json()[0]["waiting_since"]

    await api.patch(f"/tickets/{ticket_id}/close", headers=auth_headers)
    assert (await api.get("/tickets", headers=auth_headers)).json()[0]["waiting_since"] is None


async def test_ticket_details_include_other_tickets_of_the_client(api, engine, auth_headers, ticket_id):
    async with AsyncSession(engine) as session:
        client_id = (await session.get(Ticket, ticket_id)).client_id
        stranger = Client(telegram_id=5, first_name="Stranger")
        session.add(stranger)
        await session.flush()
        second = Ticket(client_id=client_id)
        session.add_all([second, Ticket(client_id=stranger.id)])
        await session.flush()
        second_id = second.id
        await session.commit()

    details = (await api.get(f"/tickets/{second_id}", headers=auth_headers)).json()

    assert details["id"] == second_id
    assert [t["id"] for t in details["other_tickets"]] == [ticket_id]


async def test_unknown_ticket_details(api, auth_headers, ticket_id):
    assert (await api.get("/tickets/9999", headers=auth_headers)).status_code == 404
