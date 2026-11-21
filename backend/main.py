from fastapi import FastAPI, Depends, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from sqlalchemy.orm import Session
from passlib.context import CryptContext
from fastapi import FastAPI, Depends, HTTPException, WebSocket, WebSocketDisconnect
from database import engine, Base, SessionLocal
from models import User, Message, Chat, ChatMember, Contact
from schemas import UserRegister, UserLogin

app = FastAPI(title="CipherChat API")

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=False,
    allow_methods=["*"],
    allow_headers=["*"],
)
# Create database tables
Base.metadata.create_all(bind=engine)


# Password hashing
pwd_context = CryptContext(
    schemes=["bcrypt"],
    deprecated="auto"
)
class ConnectionManager:
    def __init__(self):
        self.active_connections = {}

    async def connect(self, username, websocket):
        await websocket.accept()
        self.active_connections[username] = websocket

    def disconnect(self, username):
        self.active_connections.pop(username, None)

    async def send_to_user(self, username, message):
        websocket = self.active_connections.get(username)

        if websocket:
            await websocket.send_json(message)


manager = ConnectionManager()


# Database session
def get_db():
    db = SessionLocal()

    try:
        yield db
    finally:
        db.close()


@app.get("/")
def home():
    return {
        "message": "CipherChat backend is running!"
    }


@app.get("/users")
def get_users(db: Session = Depends(get_db)):
    users = db.query(User).all()

    return [
        {
            "id": user.id,
            "username": user.username,
            "is_online": user.is_online
        }
        for user in users
    ]
@app.get("/contacts/{username}")
def get_contacts(username: str, db: Session = Depends(get_db)):

    user = db.query(User).filter(
        User.username == username
    ).first()

    if not user:
        raise HTTPException(status_code=404, detail="User not found")

    contacts = db.query(User).join(
        Contact, Contact.contact_id == User.id
    ).filter(
        Contact.user_id == user.id
    ).all()

    return [
        {
            "id": contact.id,
            "username": contact.username,
            "is_online": contact.is_online
        }
        for contact in contacts
    ]
@app.get("/contacts/{username}")
def get_contacts(username: str, db: Session = Depends(get_db)):
    # tumhara existing GET contacts code
    ...


@app.post("/contacts")
def add_contact(
    username: str,
    contact_username: str,
    db: Session = Depends(get_db)
):
    user = db.query(User).filter(
        User.username == username
    ).first()

    contact_user = db.query(User).filter(
        User.username == contact_username
    ).first()

    if not user:
        raise HTTPException(status_code=404, detail="User not found")

    if not contact_user:
        raise HTTPException(status_code=404, detail="Contact user not found")

    if user.id == contact_user.id:
        raise HTTPException(status_code=400, detail="Cannot add yourself")

    existing = db.query(Contact).filter(
        Contact.user_id == user.id,
        Contact.contact_id == contact_user.id
    ).first()

    if existing:
        raise HTTPException(status_code=400, detail="Contact already added")

    new_contact = Contact(
        user_id=user.id,
        contact_id=contact_user.id
    )

    db.add(new_contact)
    db.commit()

    return {"message": "Contact added successfully"}


    # tumhara existing profile code
@app.delete("/contacts/{username}/{contact_username}")
def remove_contact(
    username: str,
    contact_username: str,
    db: Session = Depends(get_db)
):
    user = db.query(User).filter(
        User.username == username
    ).first()

    contact_user = db.query(User).filter(
        User.username == contact_username
    ).first()

    if not user or not contact_user:
        raise HTTPException(status_code=404, detail="User not found")

    contact = db.query(Contact).filter(
        Contact.user_id == user.id,
        Contact.contact_id == contact_user.id
    ).first()

    if not contact:
        raise HTTPException(status_code=404, detail="Contact not found")

    db.delete(contact)
    db.commit()

    return {"message": "Contact removed successfully"}
@app.get("/profile/{username}")
def get_profile(
    username: str,
    db: Session = Depends(get_db)
):
    user = db.query(User).filter(
        User.username == username
    ).first()

    if not user:
        raise HTTPException(
            status_code=404,
            detail="User not found"
        )

    return {
        "id": user.id,
        "username": user.username,
        "email": user.email,
        "phone": user.phone,
        "about": user.about,
        "profile_picture": user.profile_picture,
        "is_online": user.is_online,
        "created_at": user.created_at.isoformat() if user.created_at else None
    }
@app.post("/register")
def register(
    user_data: UserRegister,
    db: Session = Depends(get_db)
):

    # Check username
    existing_username = db.query(User).filter(
        User.username == user_data.username
    ).first()

    if existing_username:
        raise HTTPException(
            status_code=400,
            detail="Username already exists"
        )


    # Check email
    existing_email = db.query(User).filter(
        User.email == user_data.email
    ).first()

    if existing_email:
        raise HTTPException(
            status_code=400,
            detail="Email already exists"
        )


    # Hash password
    hashed_password = pwd_context.hash(
        user_data.password
    )


    # Create user
    new_user = User(
    username=user_data.username,
    email=user_data.email,
    phone=user_data.phone,
    password_hash=hashed_password
)

    # Save user
    db.add(new_user)
    db.commit()
    db.refresh(new_user)


    return {
        "message": "User registered successfully",
        "username": new_user.username,
        "email": new_user.email
    }

@app.post("/login")
def login(
    user_data: UserLogin,
    db: Session = Depends(get_db)
):
    # Find user
    user = db.query(User).filter(
        User.username == user_data.username
    ).first()

    # Check username
    if not user:
        raise HTTPException(
            status_code=401,
            detail="Invalid username or password"
        )

    # Check password
    if not pwd_context.verify(
        user_data.password,
        user.password_hash
    ):
        raise HTTPException(
            status_code=401,
            detail="Invalid username or password"
        )

    # Mark user as online
    user.is_online = True
    db.commit()

    return {
        "message": "Login successful",
        "username": user.username
    }
@app.post("/chat/create")
def create_chat(
    creator_username: str,
    target_username: str,
    password: str,
    db: Session = Depends(get_db)
):
    # Find creator
    creator = db.query(User).filter(
        User.username == creator_username
    ).first()

    if not creator:
        raise HTTPException(
            status_code=404,
            detail="Creator user not found"
        )

    # Find target user
    target = db.query(User).filter(
        User.username == target_username
    ).first()

    if not target:
        raise HTTPException(
            status_code=404,
            detail="Target user not found"
        )

    # Prevent chatting with yourself
    if creator.id == target.id:
        raise HTTPException(
            status_code=400,
            detail="You cannot create a chat with yourself"
        )

    # Check if chat already exists
    existing_chat = db.query(Chat).filter(
        (
            (Chat.created_by == creator.id) &
            (Chat.invited_user == target.id)
        )
        |
        (
            (Chat.created_by == target.id) &
            (Chat.invited_user == creator.id)
        )
    ).first()

    if existing_chat:
        raise HTTPException(
            status_code=409,
            detail="Chat already exists"
        )

    # Hash shared chat password
    hashed_password = pwd_context.hash(password)

    # Create chat
    new_chat = Chat(
        created_by=creator.id,
        invited_user=target.id,
        password_hash=hashed_password
    )

    db.add(new_chat)
    db.commit()
    db.refresh(new_chat)

    # Add creator as chat member
    creator_member = ChatMember(
        chat_id=new_chat.id,
        user_id=creator.id
    )

    db.add(creator_member)
    db.commit()

    return {
        "message": "Chat created successfully",
        "chat_id": new_chat.id,
        "with_user": target.username
    }

@app.post("/chat/join")
def join_chat(
    username: str,
    other_username: str,
    password: str,
    db: Session = Depends(get_db)
):
    # Find joining user
    user = db.query(User).filter(
        User.username == username
    ).first()

    if not user:
        raise HTTPException(
            status_code=404,
            detail="User not found"
        )

    # Find other user
    other_user = db.query(User).filter(
        User.username == other_username
    ).first()

    if not other_user:
        raise HTTPException(
            status_code=404,
            detail="Other user not found"
        )

    # Find existing chat between both users
    chat = db.query(Chat).filter(
        (
            (Chat.created_by == user.id) &
            (Chat.invited_user == other_user.id)
        )
        |
        (
            (Chat.created_by == other_user.id) &
            (Chat.invited_user == user.id)
        )
    ).first()

    if not chat:
        raise HTTPException(
            status_code=404,
            detail="Chat does not exist"
        )

    # Verify shared chat password
    if not pwd_context.verify(
        password,
        chat.password_hash
    ):
        raise HTTPException(
            status_code=403,
            detail="Invalid chat password"
        )

    # Check if user is already a member
    existing_member = db.query(ChatMember).filter(
        ChatMember.chat_id == chat.id,
        ChatMember.user_id == user.id
    ).first()

    if not existing_member:

        new_member = ChatMember(
            chat_id=chat.id,
            user_id=user.id
        )

        db.add(new_member)
        db.commit()

    return {
        "message": "Chat joined successfully",
        "chat_id": chat.id,
        "with_user": other_user.username
    }
@app.get("/chats/{username}")
def get_user_chats(
    username: str,
    db: Session = Depends(get_db)
):
    # Find user
    user = db.query(User).filter(
        User.username == username
    ).first()

    if not user:
        raise HTTPException(
            status_code=404,
            detail="User not found"
        )

    # Find chats where user is a member
    memberships = db.query(ChatMember).filter(
        ChatMember.user_id == user.id
    ).all()

    chats = []

    for membership in memberships:

        chat = db.query(Chat).filter(
            Chat.id == membership.chat_id
        ).first()

        if not chat:
            continue

        # Find the other user
        if chat.created_by == user.id:
            other_user_id = chat.invited_user
        else:
            other_user_id = chat.created_by

        other_user = db.query(User).filter(
            User.id == other_user_id
        ).first()

        if not other_user:
            continue

        chats.append({
            "chat_id": chat.id,
            "other_user": other_user.username,
            "is_online": other_user.is_online
        })

    return chats
@app.get("/messages/{username}/{other_username}")
def get_messages(
    username: str,
    other_username: str,
    db: Session = Depends(get_db)
):
    messages = db.query(Message).filter(
        (
            (Message.sender == username) &
            (Message.receiver == other_username)
        ) |
        (
            (Message.sender == other_username) &
            (Message.receiver == username)
        )
    ).order_by(Message.created_at.asc()).all()

    return [
        {
            "id": message.id,
            "sender": message.sender,
            "receiver": message.receiver,
            "content": message.content,
            "created_at": message.created_at.isoformat()
        }
        for message in messages
    ]

@app.websocket("/ws/{username}")
async def websocket_endpoint(
    websocket: WebSocket,
    username: str,
    db: Session = Depends(get_db)
):
    await manager.connect(username, websocket)

    user = db.query(User).filter(
        User.username == username
    ).first()

    if user:
        user.is_online = True
        db.commit()

    try:
        while True:
            data = await websocket.receive_json()

            receiver = data.get("receiver")
            content = data.get("content")

            if not receiver or not content:
                continue

            message = Message(
                sender=username,
                receiver=receiver,
                content=content
            )

            db.add(message)
            db.commit()
            db.refresh(message)

            message_data = {
                "id": message.id,
                "sender": message.sender,
                "receiver": message.receiver,
                "content": message.content,
                "created_at": message.created_at.isoformat()
            }

            # Send message to receiver
            await manager.send_to_user(
                receiver,
                message_data
            )


    except WebSocketDisconnect:
        manager.disconnect(username)

        user = db.query(User).filter(
            User.username == username
        ).first()

        if user:
            user.is_online = False
            db.commit()
