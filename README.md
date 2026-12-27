# CipherChat

I made CipherChat to learn how real-time messaging works. Two people can chat from different devices without refreshing the page.

I used HTML, CSS and JavaScript for the frontend and Python with FastAPI for the backend. WebSockets handle live messages, and I used SQLAlchemy with SQLite to save users and chat history.

## How it works

After logging in, click **New Chat**, enter the other person's username and set a shared chat password. The other person can select **Join Chat** and enter your username and the same chat password.

When a new message arrives, the chat moves to the top. The message preview stays bold until you open the chat. A green or red dot on the profile picture shows whether the person is online or offline.

You can also send emojis, edit your profile, change your photo, manage contacts, block users and turn message sounds on or off.

## How to run

Open two terminals in the project folder.

**Terminal 1 — Backend**

```bash
cd backend
python3 -m venv .venv
source .venv/bin/activate
python -m pip install -r requirements.txt
python -m uvicorn main:app --host 0.0.0.0 --port 8000
```

You only need to create the virtual environment and install the packages once.

**Terminal 2 — Frontend**

```bash
cd frontend
python3 -m http.server 5500 --bind 0.0.0.0
```

Open [http://localhost:5500](http://localhost:5500) on your laptop.

To try it on your phone, connect both devices to the same Wi-Fi. Run `hostname -I` on the laptop in another terminal. If the laptop's Wi-Fi address is `192.168.1.25`, open `http://192.168.1.25:5500` on your phone and log in with a second account.

Use a trusted network and test accounts. The chat password is for joining a conversation. Messages are stored as plain text in SQLite.

## Developer

Karan Ahire
