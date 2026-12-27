from datetime import datetime, timezone

from sqlalchemy import Boolean, LargeBinary, Column, DateTime, ForeignKey, Integer, String

from database import Base


def utc_now():
    """SQLite keeps the original UTC timestamps without timezone information."""
    return datetime.now(timezone.utc).replace(tzinfo=None)


class User(Base):
    __tablename__ = "users"

    id = Column(Integer, primary_key=True, index=True)
    username = Column(String(50), unique=True, index=True, nullable=False)
    email = Column(String(100), unique=True, index=True, nullable=False)
    phone = Column(String(20), nullable=True)
    password_hash = Column(String(255), nullable=False)
    profile_picture = Column(String(500), nullable=True)
    about = Column(String(500), nullable=True)
    created_at = Column(DateTime, default=utc_now)
    is_online = Column(Boolean, default=False)


class Message(Base):
    __tablename__ = "messages"

    id = Column(Integer, primary_key=True, index=True)
    sender = Column(String(50), nullable=False)
    receiver = Column(String(50), nullable=False)
    content = Column(String(5000), nullable=False)
    created_at = Column(DateTime, default=utc_now)


class Chat(Base):
    __tablename__ = "chats"

    id = Column(Integer, primary_key=True, index=True)
    created_by = Column(Integer, ForeignKey("users.id"), nullable=False)
    invited_user = Column(Integer, ForeignKey("users.id"), nullable=False)
    password_hash = Column(String(255), nullable=False)
    created_at = Column(DateTime, default=utc_now)


class ChatMember(Base):
    __tablename__ = "chat_members"

    id = Column(Integer, primary_key=True, index=True)
    chat_id = Column(Integer, ForeignKey("chats.id"), nullable=False)
    user_id = Column(Integer, ForeignKey("users.id"), nullable=False)
    joined_at = Column(DateTime, default=utc_now)


class Contact(Base):
    __tablename__ = "contacts"

    id = Column(Integer, primary_key=True, index=True)
    user_id = Column(Integer, ForeignKey("users.id"), nullable=False)
    contact_id = Column(Integer, ForeignKey("users.id"), nullable=False)
    created_at = Column(DateTime, default=utc_now)


class ContactPreference(Base):
    __tablename__ = "contact_preferences"
    owner = Column(Integer, ForeignKey("users.id"), primary_key=True)
    target = Column(Integer, ForeignKey("users.id"), primary_key=True)
    hidden = Column(Boolean, nullable=False, default=False)
    blocked = Column(Boolean, nullable=False, default=False)


class LoginSession(Base):
    __tablename__ = "login_sessions"
    digest = Column(String(64), primary_key=True)
    user_id = Column(Integer, ForeignKey("users.id"), nullable=False)
    expires = Column(Integer, nullable=False)


class PreviousUsername(Base):
    __tablename__ = "previous_usernames"
    name = Column(String(50), primary_key=True)
    user_id = Column(Integer, ForeignKey("users.id"), nullable=False)


class ProfilePhoto(Base):
    __tablename__ = "profile_photos"
    user_id = Column(Integer, ForeignKey("users.id"), primary_key=True)
    png = Column(LargeBinary, nullable=False)
