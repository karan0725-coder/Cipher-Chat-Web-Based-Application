"""CipherChat's local FastAPI backend. Start with one Uvicorn worker."""

import json
from asyncio import Lock as AsyncLock
from threading import Lock
from typing import Annotated

from fastapi import Depends, FastAPI, HTTPException, WebSocket, WebSocketDisconnect
from fastapi.concurrency import run_in_threadpool
from fastapi.middleware.cors import CORSMiddleware
from passlib.context import CryptContext
from sqlalchemy import case, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from database import Base, SessionLocal, engine
from models import Chat, ChatMember, Contact, Message, User
from schemas import UserLogin, UserRegister

app = FastAPI(title="CipherChat API")
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=False,
    allow_methods=["*"],
    allow_headers=["*"],
)
Base.metadata.create_all(bind=engine)
pwd_context = CryptContext(schemes=["bcrypt"], deprecated="auto")

# The existing SQLite tables have no unique constraint on these pairs.
# Keep their check and insert together within this single server process.
pair_lock = Lock()


def get_db():
    with SessionLocal() as db:
        yield db


DbSession = Annotated[Session, Depends(get_db)]


def find_user(db: Session, username: str) -> User | None:
    return db.scalar(select(User).where(User.username == username))


def require_user(db: Session, username: str, detail: str = "User not found") -> User:
    user = find_user(db, username)
    if user is None:
        raise HTTPException(status_code=404, detail=detail)
    return user


def user_summary(user: User) -> dict:
    return {"id": user.id, "username": user.username, "is_online": user.is_online}


def message_payload(message: Message) -> dict:
    return {
        "id": message.id,
        "sender": message.sender,
        "receiver": message.receiver,
        "content": message.content,
        "created_at": message.created_at.isoformat(),
    }


@app.get("/")
def home():
    return {"message": "CipherChat backend is running!"}


@app.get("/users")
def get_users(db: DbSession):
    return [user_summary(user) for user in db.scalars(select(User))]


@app.get("/profile/{username}")
def get_profile(username: str, db: DbSession):
    user = require_user(db, username)
    return {
        **user_summary(user),
        "email": user.email,
        "phone": user.phone,
        "about": user.about,
        "profile_picture": user.profile_picture,
        "created_at": user.created_at.isoformat() if user.created_at else None,
    }


@app.post("/register")
def register(user_data: UserRegister, db: DbSession):
    if find_user(db, user_data.username) is not None:
        raise HTTPException(status_code=400, detail="Username already exists")
    if db.scalar(select(User.id).where(User.email == user_data.email)) is not None:
        raise HTTPException(status_code=400, detail="Email already exists")

    user = User(
        username=user_data.username,
        email=user_data.email,
        phone=user_data.phone,
        password_hash=pwd_context.hash(user_data.password),
    )
    db.add(user)
    try:
        db.commit()
    except IntegrityError:
        # Another request may have registered the same username or email.
        db.rollback()
        raise HTTPException(status_code=400, detail="Username or email already exists") from None
    return {
        "message": "User registered successfully",
        "username": user.username,
        "email": user.email,
    }


@app.post("/login")
def login(user_data: UserLogin, db: DbSession):
    user = find_user(db, user_data.username)
    if user is None or not pwd_context.verify(user_data.password, user.password_hash):
        raise HTTPException(status_code=401, detail="Invalid username or password")
    user.is_online = True
    db.commit()
    return {"message": "Login successful", "username": user.username}


# Saved contacts are independent of the user's chat memberships.
@app.get("/contacts/{username}")
def get_contacts(username: str, db: DbSession):
    user = require_user(db, username)
    contacts = (
        select(User)
        .join(Contact, Contact.contact_id == User.id)
        .where(Contact.user_id == user.id)
        .order_by(Contact.id)
    )
    return [user_summary(contact) for contact in db.scalars(contacts)]


def find_contact(db: Session, user_id: int, contact_id: int) -> Contact | None:
    return db.scalar(select(Contact).filter_by(user_id=user_id, contact_id=contact_id))


@app.post("/contacts")
def add_contact(username: str, contact_username: str, db: DbSession):
    user = require_user(db, username)
    other = require_user(db, contact_username, "Contact user not found")
    if user.id == other.id:
        raise HTTPException(status_code=400, detail="Cannot add yourself")

    with pair_lock:
        if find_contact(db, user.id, other.id):
            raise HTTPException(status_code=400, detail="Contact already added")
        db.add(Contact(user_id=user.id, contact_id=other.id))
        db.commit()
    return {"message": "Contact added successfully"}


@app.delete("/contacts/{username}/{contact_username}")
def remove_contact(username: str, contact_username: str, db: DbSession):
    user = require_user(db, username)
    other = require_user(db, contact_username)
    with pair_lock:
        contact = find_contact(db, user.id, other.id)
        if contact is None:
            raise HTTPException(status_code=404, detail="Contact not found")
        db.delete(contact)
        db.commit()
    return {"message": "Contact removed successfully"}


def find_chat(db: Session, first_id: int, second_id: int) -> Chat | None:
    """Either person may have created the chat."""
    return db.scalar(
        select(Chat).where(
            ((Chat.created_by == first_id) & (Chat.invited_user == second_id))
            | ((Chat.created_by == second_id) & (Chat.invited_user == first_id))
        )
    )


@app.post("/chat/create")
def create_chat(creator_username: str, target_username: str, password: str, db: DbSession):
    creator = require_user(db, creator_username, "Creator user not found")
    target = require_user(db, target_username, "Target user not found")
    if creator.id == target.id:
        raise HTTPException(status_code=400, detail="You cannot create a chat with yourself")

    # Do the slow hashing outside the lock.
    password_hash = pwd_context.hash(password)
    with pair_lock:
        # The frontend uses 409 to switch from create to join.
        if find_chat(db, creator.id, target.id):
            raise HTTPException(status_code=409, detail="Chat already exists")
        chat = Chat(created_by=creator.id, invited_user=target.id, password_hash=password_hash)
        db.add(chat)
        db.flush()  # Get the ID without committing a chat with no creator membership.
        db.add(ChatMember(chat_id=chat.id, user_id=creator.id))
        db.commit()
    return {
        "message": "Chat created successfully",
        "chat_id": chat.id,
        "with_user": target.username,
    }


@app.post("/chat/join")
def join_chat(username: str, other_username: str, password: str, db: DbSession):
    user = require_user(db, username)
    other = require_user(db, other_username, "Other user not found")
    chat = find_chat(db, user.id, other.id)
    if chat is None:
        raise HTTPException(status_code=404, detail="Chat does not exist")
    if not pwd_context.verify(password, chat.password_hash):
        raise HTTPException(status_code=403, detail="Invalid chat password")

    with pair_lock:
        member = db.scalar(select(ChatMember).filter_by(chat_id=chat.id, user_id=user.id))
        if member is None:
            db.add(ChatMember(chat_id=chat.id, user_id=user.id))
            db.commit()
    return {"message": "Chat joined successfully", "chat_id": chat.id, "with_user": other.username}


@app.get("/chats/{username}")
def get_user_chats(username: str, db: DbSession):
    user = require_user(db, username)
    # One join retrieves every conversation and the other person's status.
    other_id = case((Chat.created_by == user.id, Chat.invited_user), else_=Chat.created_by)
    rows = db.execute(
        select(Chat.id, User.username, User.is_online)
        .select_from(ChatMember)
        .join(Chat, Chat.id == ChatMember.chat_id)
        .join(User, User.id == other_id)
        .where(ChatMember.user_id == user.id)
        .order_by(ChatMember.id)
    )
    return [
        {"chat_id": chat_id, "other_user": name, "is_online": online}
        for chat_id, name, online in rows
    ]


@app.get("/messages/{username}/{other_username}")
def get_messages(username: str, other_username: str, db: DbSession):
    # The original messages table stores usernames, including history without a matching chat.
    history = (
        select(Message)
        .where(
            ((Message.sender == username) & (Message.receiver == other_username))
            | ((Message.sender == other_username) & (Message.receiver == username))
        )
        .order_by(Message.created_at, Message.id)
    )
    return [message_payload(message) for message in db.scalars(history)]


# WebSocket database work uses short sessions. No session stays open while idle.
def set_online(username: str, online: bool) -> bool:
    with SessionLocal.begin() as db:
        user = find_user(db, username)
        if user is None:
            return False
        user.is_online = online
        return True


def save_message(sender: str, receiver: str, content: str) -> dict:
    with SessionLocal.begin() as db:
        message = Message(sender=sender, receiver=receiver, content=content)
        db.add(message)
        db.flush()
        return message_payload(message)


class ConnectionManager:
    """Keep all tabs for each user and remove only the disconnected tab."""

    def __init__(self):
        self.active_connections: dict[str, set[WebSocket]] = {}
        self.presence_lock = AsyncLock()

    async def connect(self, username: str, websocket: WebSocket) -> bool:
        # Serialize first-connect and last-disconnect during a rapid reconnect.
        async with self.presence_lock:
            if username not in self.active_connections:
                if not await run_in_threadpool(set_online, username, True):
                    await websocket.close(code=1008)
                    return False
            self.active_connections.setdefault(username, set()).add(websocket)
            await websocket.accept()
            return True

    async def disconnect(self, username: str, websocket: WebSocket):
        async with self.presence_lock:
            tabs = self.active_connections.get(username)
            if not tabs or websocket not in tabs:
                return
            tabs.remove(websocket)
            if not tabs:
                del self.active_connections[username]
                await run_in_threadpool(set_online, username, False)

    async def send_to_user(self, username: str, message: dict):
        for tab in tuple(self.active_connections.get(username, ())):
            try:
                await tab.send_json(message)
            except (WebSocketDisconnect, OSError, RuntimeError):
                await self.disconnect(username, tab)


manager = ConnectionManager()


@app.websocket("/ws/{username}")
async def websocket_endpoint(websocket: WebSocket, username: str):
    try:
        if not await manager.connect(username, websocket):
            return
        while True:
            event = await websocket.receive()
            if event["type"] == "websocket.disconnect":
                break
            if not event.get("text"):
                continue
            try:
                data = json.loads(event["text"])
            except json.JSONDecodeError:
                continue

            if not isinstance(data, dict):
                continue
            receiver, content = data.get("receiver"), data.get("content")
            if not isinstance(receiver, str) or not receiver.strip():
                continue
            if not isinstance(content, str) or not content.strip():
                continue

            payload = await run_in_threadpool(save_message, username, receiver, content)
            await manager.send_to_user(receiver, payload)
    except WebSocketDisconnect:
        pass
    finally:
        await manager.disconnect(username, websocket)
