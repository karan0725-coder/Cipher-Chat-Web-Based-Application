"""CipherChat's local FastAPI backend. Start with one Uvicorn worker."""

import json
import base64, struct, zlib
from models import ProfilePhoto
import re
from fastapi import BackgroundTasks
from pydantic import BaseModel
from sqlalchemy import update, or_
from models import PreviousUsername
from hashlib import sha256
from secrets import token_urlsafe
from time import time
from asyncio import wait_for
from sqlalchemy import delete
from fastapi import Header, Request
from models import ContactPreference, LoginSession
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


def profile_data(username, db):
    user = require_user(db, username)
    return {
        **user_summary(user),
        "email": user.email,
        "phone": user.phone,
        "about": user.about,
        "profile_picture": photo_url(db, user),
        "created_at": user.created_at.isoformat() if user.created_at else None,
    }


@app.post("/register")
def register(user_data: UserRegister, db: DbSession):
    with pair_lock:
        return register_locked(user_data, db)


def register_locked(user_data, db):
    if db.get(PreviousUsername, user_data.username) or find_user(db, user_data.username) is not None:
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
    token = token_urlsafe(32)
    db.execute(delete(LoginSession).where(LoginSession.expires <= int(time())))
    db.add(LoginSession(digest=token_hash(token), user_id=user.id, expires=int(time()) + 7*86400))
    user.is_online = True
    db.commit()
    return {"message": "Login successful", "username": user.username, "token": token}


def token_hash(token):
    return sha256(token.encode()).hexdigest()


def valid_session(db, username, token):
    if not isinstance(token, str) or not token:
        return False
    session = db.get(LoginSession, token_hash(token))
    if session is None or session.expires <= time():
        return False
    user = db.get(User, session.user_id)
    return bool(user and user.username == username)


def check_owner(username: str, db: DbSession, authorization: str = Header("")):
    token = authorization.removeprefix("Bearer ")
    if not valid_session(db, username, token):
        raise HTTPException(401, "Please log in again.")
    return token_hash(token)


Owner = Annotated[str, Depends(check_owner)]


def photo_url(db, user):
    photo = db.get(ProfilePhoto, user.id)
    if photo is None:
        return None
    return "data:image/png;base64," + base64.b64encode(photo.png).decode("ascii")


def square_png(pixels):
    # Only fixed-size RGBA pixels from the crop canvas enter the encoder.
    # Original files, EXIF metadata and user-supplied file paths are never stored.
    def chunk(kind, data):
        return (struct.pack(">I", len(data)) + kind + data
                + struct.pack(">I", zlib.crc32(kind + data)))
    header = struct.pack(">IIBBBBB", 256, 256, 8, 6, 0, 0, 0)
    rows = b"".join(b"\0" + pixels[i:i+1024] for i in range(0, len(pixels), 1024))
    return (b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", header)
            + chunk(b"IDAT", zlib.compress(rows)) + chunk(b"IEND", b""))


def photo_peers(db, user_id):
    # Both people must have joined the same conversation.
    from sqlalchemy.orm import aliased
    peer = aliased(ChatMember)
    restricted = select(ContactPreference.target).where(
        ContactPreference.owner == user_id, ContactPreference.blocked.is_(True))
    restricted_by = select(ContactPreference.owner).where(
        ContactPreference.target == user_id, ContactPreference.blocked.is_(True))
    return (select(User.id, User.username)
            .select_from(ChatMember)
            .join(peer, peer.chat_id == ChatMember.chat_id)
            .join(User, User.id == peer.user_id)
            .where(ChatMember.user_id == user_id, User.id != user_id,
                   User.id.not_in(restricted), User.id.not_in(restricted_by))
            .distinct())


@app.get("/chat-photos/{username}")
def chat_photos(username: str, db: DbSession, owner: Owner):
    user = require_user(db, username)
    peers = photo_peers(db, user.id).subquery()
    rows = db.execute(select(peers.c.username, ProfilePhoto.png)
                      .join(ProfilePhoto, ProfilePhoto.user_id == peers.c.id))
    return {name: "data:image/png;base64," + base64.b64encode(png).decode("ascii")
            for name, png in rows}


async def refresh_peer_photos(names):
    for name in names:
        await manager.send_to_user(name, {"type": "refresh_photos"})


@app.put("/avatar/{username}")
@app.delete("/avatar/{username}")
async def change_photo(tasks: BackgroundTasks, username: str, request: Request, db: DbSession, owner: Owner):
    pixels = bytearray()
    if request.method == "PUT":
        async for part in request.stream():
            if len(pixels) + len(part) > 256*256*4:
                raise HTTPException(413, "Photo is too large")
            pixels.extend(part)
        if len(pixels) != 256*256*4:
            raise HTTPException(400, "Invalid photo size")
    user = require_user(db, username)
    if pixels:
        png = await run_in_threadpool(square_png, bytes(pixels))
        db.merge(ProfilePhoto(user_id=user.id, png=png))
    else:
        db.execute(delete(ProfilePhoto).where(ProfilePhoto.user_id == user.id))
    db.commit()
    tasks.add_task(refresh_peer_photos, [name for _, name in db.execute(photo_peers(db, user.id))])
    return {"profile_picture": photo_url(db, user)}


class ProfileEdit(BaseModel):
    username: str
    email: str
    phone: str
    about: str


@app.get("/profile/{username}")
def get_profile(username: str, db: DbSession, owner: Owner):
    return profile_data(username, db)


async def notify_rename(names, old, new):
    for person in names:
        await manager.send_to_user(person, {"type": "rename", "old": old, "new": new})


@app.put("/profile/{username}")
def edit_profile(username: str, fields: ProfileEdit, db: DbSession, owner: Owner, tasks: BackgroundTasks):
    name = fields.username.strip()
    email = fields.email.strip().lower()
    phone = fields.phone.strip()
    about = fields.about.strip()
    if name != username and (not re.fullmatch(r"[\w.-]{1,50}", name) or name in (".", "..")):
        raise HTTPException(400, "Use 1–50 letters, numbers, dots, underscores or hyphens for your username.")
    if len(email) > 100 or not re.fullmatch(r"[a-z0-9]+(?:\.[a-z0-9]+)*@gmail\.com", email):
        raise HTTPException(400, "Enter a valid @gmail.com address.")
    if len(about) > 500:
        raise HTTPException(400, "Bio must be at most 500 characters.")
    with pair_lock:
        user = require_user(db, username)
        if phone != str(user.phone or "") and not re.fullmatch("[6-9][0-9]{9}", phone):
            raise HTTPException(400, "Enter a valid 10-digit mobile number.")
        if db.scalar(select(User.id).where(User.email == email, User.id != user.id)):
            raise HTTPException(409, "Email already exists.")
        if name != username:
            previous = db.get(PreviousUsername, name)
            if find_user(db, name) or (previous and previous.user_id != user.id):
                raise HTTPException(409, "Username already taken.")
            if previous:
                db.delete(previous)
            db.add(PreviousUsername(name=username, user_id=user.id))
            peers = set(db.scalars(select(User.username).where(or_(
                User.id.in_(select(Chat.created_by).where(Chat.invited_user == user.id)),
                User.id.in_(select(Chat.invited_user).where(Chat.created_by == user.id)),
                User.id.in_(select(Contact.user_id).where(Contact.contact_id == user.id))
            ))))
            peers.add(username)
            db.execute(update(Message).where(Message.sender == username).values(sender=name))
            db.execute(update(Message).where(Message.receiver == username).values(receiver=name))
            user.username = name
            user.is_online = False
        user.email, user.phone, user.about = email, phone or None, about
        try:
            db.commit()
        except IntegrityError:
            db.rollback()
            raise HTTPException(409, "Username or email already exists.") from None
        if name != username:
            tasks.add_task(notify_rename, peers, username, name)
        return profile_data(name, db)


@app.delete("/session/{username}")
def end_session(username: str, db: DbSession, owner: Owner):
    db.execute(delete(LoginSession).where(LoginSession.digest == owner))
    db.commit()
    return {"ok": True}


def preference(db, owner_id, other_id):
    pref = db.get(ContactPreference, (owner_id, other_id))
    if pref is None:
        pref = ContactPreference(owner=owner_id, target=other_id)
        db.add(pref)
    return pref


def blocked(db, a, b):
    return any(p and p.blocked for p in (
        db.get(ContactPreference, (a,b)), db.get(ContactPreference, (b,a))
    ))


@app.get("/privacy/{username}")
def privacy(username: str, db: DbSession, owner: Owner):
    user = require_user(db, username)
    rows = db.execute(select(ContactPreference, User.username)
                      .join(User, User.id == ContactPreference.target)
                      .where(ContactPreference.owner == user.id).order_by(User.username)).all()
    return {"blocked": [name for pref,name in rows if pref.blocked],
            "hidden": [name for pref,name in rows if pref.hidden]}


@app.put("/blocks/{username}/{other_username}")
@app.delete("/blocks/{username}/{other_username}")
def set_block(tasks: BackgroundTasks, username: str, other_username: str, request: Request, db: DbSession, owner: Owner):
    with pair_lock:
        user = require_user(db, username)
        other = require_user(db, other_username)
        if user.id == other.id:
            raise HTTPException(400, "Cannot block yourself")
        preference(db, user.id, other.id).blocked = request.method == "PUT"
        db.commit()
    if find_chat(db, user.id, other.id):
        if request.method == "PUT":
            tasks.add_task(manager.send_presence, username, other_username, False)
            tasks.add_task(manager.send_presence, other_username, username, False)
        else:
            tasks.add_task(publish_presence, username)
            tasks.add_task(publish_presence, other_username)
    if find_chat(db, user.id, other.id):
        tasks.add_task(refresh_peer_photos, [username, other_username])
    return {"ok": True}


# Saved contacts are independent of the user's chat memberships.
@app.get("/contacts/{username}")
def get_contacts(username: str, db: DbSession, owner: Owner):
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
def add_contact(username: str, contact_username: str, db: DbSession, owner: Owner):
    user = require_user(db, username)
    other = require_user(db, contact_username, "Contact user not found")
    if user.id == other.id:
        raise HTTPException(status_code=400, detail="Cannot add yourself")

    with pair_lock:
        if find_contact(db, user.id, other.id):
            raise HTTPException(status_code=400, detail="Contact already added")
        preference(db, user.id, other.id).hidden = False
        db.add(Contact(user_id=user.id, contact_id=other.id))
        db.commit()
    return {"message": "Contact added successfully"}


@app.delete("/contacts/{username}/{contact_username}")
def remove_contact(username: str, contact_username: str, db: DbSession, owner: Owner):
    user = require_user(db, username)
    other = require_user(db, contact_username)
    with pair_lock:
        db.execute(delete(Contact).filter_by(user_id=user.id, contact_id=other.id))
        preference(db, user.id, other.id).hidden = True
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
    if blocked(db, creator.id, target.id):
        raise HTTPException(403, "Chat unavailable")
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
def join_chat(tasks: BackgroundTasks, username: str, other_username: str, password: str, db: DbSession):
    user = require_user(db, username)
    other = require_user(db, other_username, "Other user not found")
    if blocked(db, user.id, other.id):
        raise HTTPException(403, "Chat unavailable")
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
            tasks.add_task(refresh_peer_photos, [username, other_username])
    tasks.add_task(publish_presence, username)
    tasks.add_task(publish_presence, other_username)
    return {"message": "Chat joined successfully", "chat_id": chat.id, "with_user": other.username}


def allowed_peers(user_id):
    from sqlalchemy.orm import aliased
    peer = aliased(ChatMember)
    denied = select(ContactPreference.target).where(
        ContactPreference.owner == user_id, ContactPreference.blocked.is_(True))
    denied_by = select(ContactPreference.owner).where(
        ContactPreference.target == user_id, ContactPreference.blocked.is_(True))
    return (select(User.username).select_from(ChatMember)
            .join(peer, peer.chat_id == ChatMember.chat_id)
            .join(User, User.id == peer.user_id)
            .where(ChatMember.user_id == user_id, User.id != user_id,
                   User.id.not_in(denied), User.id.not_in(denied_by)).distinct())


def peers_for_presence(username):
    with SessionLocal() as db:
        user = find_user(db, username)
        return list(db.scalars(allowed_peers(user.id))) if user else []


async def publish_presence(username):
    names = await run_in_threadpool(peers_for_presence, username)
    for name in names:
        await manager.send_presence(name, username, username in manager.active_connections)


@app.get("/chats/{username}")
def get_user_chats(username: str, db: DbSession, owner: Owner):
    user = require_user(db, username)
    possible = set(db.scalars(allowed_peers(user.id)))
    other_id = case((Chat.created_by == user.id, Chat.invited_user), else_=Chat.created_by)
    latest = (select(Message.id)
              .where(((Message.sender == username) & (Message.receiver == User.username)) |
                     ((Message.sender == User.username) & (Message.receiver == username)))
              .order_by(Message.created_at.desc(), Message.id.desc())
              .limit(1).correlate(User).scalar_subquery())
    rows = db.execute(
        select(Chat.id, User.username, Message.id, Message.content, Message.sender)
        .select_from(ChatMember)
        .join(Chat, Chat.id == ChatMember.chat_id)
        .join(User, User.id == other_id)
        .outerjoin(Message, Message.id == latest)
        .where(ChatMember.user_id == user.id)
        .order_by(ChatMember.id)
    )
    return [
        {"chat_id": cid, "other_user": name,
         "is_online": name in possible and name in manager.active_connections,
         "last_sender": sender, "last_message": (content or "")[:160], "last_message_id": mid or 0}
        for cid, name, mid, content, sender in rows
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


def socket_owner(username, token):
    with SessionLocal() as db:
        return valid_session(db, username, token)


def save_message(sender: str, receiver: str, content: str, token: str):
    with pair_lock, SessionLocal.begin() as db:
        if not valid_session(db, sender, token):
            return {"type": "expired"}
        first, second = find_user(db, sender), find_user(db, receiver)
        if not second or blocked(db, first.id, second.id):
            return {"type": "unavailable"}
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
                notify = True
            else:
                notify = False
        if notify:
            await publish_presence(username)

    async def send_presence(self, name, peer, online):
        for tab in tuple(self.active_connections.get(name, ())):
            if not getattr(tab.state, "presence", False):
                continue
            try:
                await tab.send_json({"type":"presence", "name":peer, "online":online})
            except (WebSocketDisconnect, OSError, RuntimeError):
                await self.disconnect(name, tab)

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
        await websocket.accept()
        try:
            hello = await wait_for(websocket.receive_json(), timeout=10)
        except (TimeoutError, ValueError, KeyError):
            await websocket.close(code=1008)
            return
        token = hello.get("token") if isinstance(hello, dict) else None
        if not await run_in_threadpool(socket_owner, username, token):
            await websocket.close(code=4401)
            return
        websocket.state.presence = hello.get("presence") is True
        if not await manager.connect(username, websocket):
            return
        await websocket.send_json({"type":"ready"})
        await publish_presence(username)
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

            payload = await run_in_threadpool(save_message, username, receiver, content, token)
            if payload.get("type") == "expired":
                await websocket.close(code=4401)
                return
            if payload.get("type") == "unavailable":
                await websocket.send_json(payload)
                continue
            await manager.send_to_user(receiver, payload)
            if receiver != username:
                await manager.send_to_user(username, payload)
    except WebSocketDisconnect:
        pass
    finally:
        await manager.disconnect(username, websocket)
