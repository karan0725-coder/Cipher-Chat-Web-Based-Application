# CipherChat

**Real-time, one-to-one messaging for desktop and mobile browsers.**

CipherChat lets two people create a conversation with a shared password, exchange messages over WebSockets and return to their saved history. The Chats list brings the most recent conversation to the top, highlights unread previews and shows who is connected.

**Python · FastAPI · WebSockets · SQLAlchemy · SQLite · HTML · CSS · JavaScript**

[Quick start](#quick-start) · [Mobile setup](#mobile-setup) · [First conversation](#first-conversation) · [Architecture](#architecture) · [API](#api) · [Testing](#testing) · [Troubleshooting](#troubleshooting)

> [!IMPORTANT]
> This is a learning project for local development and trusted network demos. Use test accounts and non-sensitive messages. The server can read message content, and SQLite stores it as plain text. The current implementation does **not** provide end-to-end encryption. See [Security and limitations](#security-and-limitations) before sharing the app.

## Features

| Area | What you can do |
| --- | --- |
| Accounts | Register, sign in, sign out and return to the current page after a tab refresh. |
| Conversations | Create or join a password-protected chat, search by username and reopen saved messages. |
| Chat list | See the latest message below each name. New activity moves the conversation to the top. Long previews fit on one line. |
| Unread messages | An incoming message in another chat appears in bold. Opening that chat clears the emphasis. Your own messages update the preview without making it unread. |
| Presence | A green dot at the bottom-left of the avatar indicates a connected chat partner. Red indicates offline or unavailable. |
| Emoji | Pick emoji in the composer. Emoji-only messages appear without a regular text bubble. |
| Contacts | Search contacts, add a username and use the three-dot menu to remove or block a contact. Manage blocked users separately. |
| Profile | Edit username, Gmail address, phone number and bio. Preview a profile photo before saving it. |
| Alerts | Open a chat from a message popup, review notifications, mark them as read or clear them. Toggle popups and sounds independently. |
| Layout | Switch between light and dark themes. Use the desktop sidebar or mobile navigation. |

## Quick start

The commands below use Bash on Ubuntu. Start in the project root, the folder containing both `backend/` and `frontend/`. Python 3.12 is the tested version. The frontend runs directly in the browser without a build step.

### 1. Get the project

For a fresh checkout, run

```bash
git clone https://github.com/karan0725-coder/Cipher-Chat-Web-Based-Application.git
cd Cipher-Chat-Web-Based-Application
```

If you already extracted the GitHub ZIP, open that existing folder instead. A typical path is

```bash
cd ~/Downloads/Cipher-Chat-Web-Based-Application-main
```

Use the same project copy in both terminals. If you installed updates locally, a fresh clone may contain an earlier version.

### 2. Install the backend dependencies

From the project root, run once

```bash
cd backend
python3 -m venv .venv
source .venv/bin/activate
python -m pip install -r requirements.txt
```

If Ubuntu reports that `ensurepip` is unavailable, install `python3-venv` with `sudo apt install python3-venv` and repeat the environment setup.

<details>
<summary>Missing requirements.txt in an older copy?</summary>

With the virtual environment active, install the dependencies used by this version.

```bash
python -m pip install 'fastapi>=0.115,<1' 'pydantic>=2.7,<3' \
  'SQLAlchemy>=2.0,<2.1' 'passlib==1.7.4' 'bcrypt==4.0.1' \
  'uvicorn>=0.35,<1' 'websockets>=14,<17'
```

</details>

### 3. Start the backend in terminal 1

Stay inside `backend/` with the environment active.

```bash
python -m uvicorn main:app --host 127.0.0.1 --port 8000 --reload
```

Open [the backend health check](http://127.0.0.1:8000/) and look for a JSON response. The [interactive API docs](http://127.0.0.1:8000/docs) list the available routes.

### 4. Start the frontend in terminal 2

Open a second terminal in the project root.

```bash
cd frontend
python3 -m http.server 5500 --bind 127.0.0.1
```

Open **[CipherChat](http://127.0.0.1:5500/)**. Keep both terminals running. Press `Ctrl+C` in each terminal to stop the servers.

On subsequent runs, start terminal 1 in `backend/` and run `source .venv/bin/activate` before the Uvicorn command. Start terminal 2 in `frontend/` as above.

## Mobile setup

One laptop hosts both servers. A phone or second laptop only needs a browser. Connect both devices to the same trusted Wi-Fi network or hotspot. Stop any local-only servers before switching modes.

**Terminal 1** — start in the project root.

```bash
cd backend
source .venv/bin/activate
python -m uvicorn main:app --host 0.0.0.0 --port 8000
```

**Terminal 2** — start in the same project root.

```bash
cd frontend
hostname -I
python3 -m http.server 5500 --bind 0.0.0.0
```

1. Find the laptop's IPv4 address for the shared network in the `hostname -I` output. If several addresses appear, check the connected Wi-Fi interface with `ip -4 addr`.
2. For example, if the laptop address is `192.168.1.25`, open `http://192.168.1.25:5500/` on the phone.
3. Check `http://192.168.1.25:8000/` on the phone if login fails. Both ports must be reachable.
4. Sign in with a different account on each device.

The frontend reads `window.location.hostname` to build the HTTP and WebSocket URLs on port `8000`. If the laptop's address changes, open the new URL on the phone. No JavaScript edit is required. A different address creates a new browser storage origin, so you may need to log in again.

> Use `http://` for these development servers. `0.0.0.0` is a server bind address. On the phone, `localhost` points to the phone itself.

## First conversation

1. Register two test users, for example `alice` and `bob`, in separate browser profiles or on separate devices. Use distinct Gmail addresses. The registration form expects a ten-digit Indian mobile number starting with 6–9.
2. As Alice, open **New Chat**, enter `bob` and a shared chat password, then select **Create Chat**.
3. As Bob, open **New Chat**, enter `alice` and the same shared chat password, then select **Join Chat**. Keep account passwords private and separate from the shared password.
4. Leave Bob on the Chats list while Alice sends a message. Bob should see Alice's latest message in bold. Open the chat to read it, then reply.
5. Reload the page and reopen the conversation to verify that the messages were saved.

## Architecture

```mermaid
flowchart LR
    A[Browser A] <-->|HTTP and WebSocket| API[FastAPI on Uvicorn]
    B[Browser B] <-->|HTTP and WebSocket| API
    API <-->|SQLAlchemy| DB[(SQLite)]
```

HTTP handles account actions, contacts, profile updates, chat lists and history. A persistent WebSocket carries live messages and presence events.

When Alice sends a message, the browser sends the receiver and content. The backend checks the session and block status, saves the message and sends the saved payload to connected tabs. The frontend uses the message ID to order previews. An offline recipient can retrieve stored messages after reconnecting.

### Project structure

| Path | Responsibility |
| --- | --- |
| `frontend/index.html` | Page structure, forms, dialogs, navigation and chat controls |
| `frontend/style.css` | Responsive layout, themes, message bubbles, status dots and unread styling |
| `frontend/script.js` | UI events, HTTP requests, WebSocket connection, chat ordering, photos, emoji and alerts |
| `backend/main.py` | FastAPI routes, session checks, database operations and active WebSocket connections |
| `backend/models.py` | SQLAlchemy table definitions and relationships |
| `backend/schemas.py` | Pydantic request models and registration email validation |
| `backend/database.py` | SQLite connection, session factory and model base |
| `backend/requirements.txt` | Python dependencies |
| `backend/cipherchat.db` | Local runtime database created on startup |

### Where data lives

| Storage | Contents |
| --- | --- |
| `users`, `profile_photos`, `previous_usernames` | Account details, password hashes, saved avatars and former usernames |
| `chats`, `chat_members`, `messages` | Conversation pairs, shared password hashes, membership, message text and timestamps |
| `contacts`, `contact_preferences` | Saved contacts, hidden entries and block preferences |
| `login_sessions` | Token digests, user IDs and expiration times |
| Server memory | Connected WebSockets for each user. Run one backend worker for this version. |
| Browser `sessionStorage` | Username, session token and current page for the tab |
| Browser `localStorage` | Theme, alert preferences, notification history and per-chat read position |

Unread styling is local to a browser origin and account. It is not a read receipt sent to the other person. On first load, existing history is treated as read. Clearing notifications leaves the saved conversation intact.

## API

Base URL for local development — `http://127.0.0.1:8000`. Routes marked **Owner** expect `Authorization: Bearer <token>` for the named user. Sign in through `POST /login` to obtain the token. The server sets a seven-day session expiry.

| Method | Path | Purpose | Current access check |
| --- | --- | --- | --- |
| GET | `/` | Check that the API is running | Public |
| POST | `/register` | Create an account | Public |
| POST | `/login` | Verify account credentials and issue a token | Credentials |
| DELETE | `/session/{username}` | End the current session | Owner |
| GET | `/users` | List registered users | Public |
| GET, PUT | `/profile/{username}` | Read or edit profile details | Owner |
| PUT, DELETE | `/avatar/{username}` | Save or remove a profile photo | Owner |
| GET | `/chat-photos/{username}` | Fetch available chat avatars | Owner |
| GET | `/contacts/{username}` | List saved contacts | Owner |
| POST | `/contacts` | Add a contact | Owner |
| DELETE | `/contacts/{username}/{contact_username}` | Remove a contact | Owner |
| GET | `/privacy/{username}` | Read blocked and hidden names | Owner |
| PUT, DELETE | `/blocks/{username}/{other_username}` | Block or unblock a user | Owner |
| POST | `/chat/create` | Create a chat | No bearer check |
| POST | `/chat/join` | Join an existing chat | Shared password |
| GET | `/chats/{username}` | Get chat partners, presence and latest previews | Owner |
| GET | `/messages/{username}/{other_username}` | Load a conversation in chronological order | No bearer check |

**Request formats**

- Registration and login accept JSON. Registration uses `username`, `email`, `phone` and `password`. Login uses `username` and `password`.
- Profile edits accept `username`, `email`, `phone` and `about` as JSON. The avatar uploader sends a 256 × 256 RGBA pixel buffer. The server encodes it as PNG.
- `POST /contacts` takes `username` and `contact_username` as query parameters.
- Chat creation uses `creator_username`, `target_username` and `password`. Joining uses `username`, `other_username` and `password`. Both currently use query parameters.

### WebSocket protocol

Connect to `ws://127.0.0.1:8000/ws/{username}`. Send each JSON example as a separate text frame.

**1. Authenticate and request presence updates**

```json
{"token":"<token-from-login>","presence":true}
```

**2. Wait for the server**

```json
{"type":"ready"}
```

**3. Send a message as Alice**

```json
{"receiver":"bob","content":"Are you joining the study group?"}
```

**4. Receive the stored message**

```json
{
  "id": 42,
  "sender": "alice",
  "receiver": "bob",
  "content": "Are you joining the study group?",
  "created_at": "2026-12-27T14:45:00"
}
```

A presence event looks like `{"type":"presence","name":"bob","online":true}`. The frontend retries a disconnected socket after two seconds while a user is signed in. Close code `4401` indicates that a fresh login is needed.

## Database and backups

The database URL is `sqlite:///./cipherchat.db`. The path is relative to the **directory where Uvicorn starts**. Starting the server in the wrong folder can create a second, empty database and make a valid account appear to be missing.

To check the current file without creating a database, run this from `backend/`.

```bash
python3 - <<'PY'
from pathlib import Path
import sqlite3

path = Path("cipherchat.db").resolve()
print(path)
with sqlite3.connect(path.as_uri() + "?mode=ro", uri=True) as db:
    print("Registered users", db.execute("SELECT COUNT(*) FROM users").fetchone()[0])
PY
```

To create a private, timestamped backup from `backend/`, run

```bash
python3 - <<'PY'
from datetime import datetime
from pathlib import Path
import sqlite3

source = Path("cipherchat.db").resolve()
folder = Path.home() / "CipherChat-backups"
folder.mkdir(mode=0o700, exist_ok=True)
target = folder / datetime.now().strftime("cipherchat-%Y%m%d-%H%M%S-%f.db")
with sqlite3.connect(source.as_uri() + "?mode=ro", uri=True) as src:
    with sqlite3.connect(target) as dst:
        src.backup(dst)
        assert dst.execute("PRAGMA integrity_check").fetchone() == ("ok",)
print("Verified backup", target)
PY
```

Keep databases, backups, virtual environments and credentials out of Git. Suggested entries for the root `.gitignore` include

```gitignore
.venv/
venv/
__pycache__/
*.py[cod]
*.db
*.db-*
.env
CipherChat-backups/
```

## Testing

Use the [first conversation](#first-conversation) steps as a starting point. Add a third test user to verify chat ordering.

| Test | Expected result |
| --- | --- |
| Receive a message from the second conversation | That conversation moves to the top and its preview becomes bold. |
| Refresh before opening it, then click the chat | The unread style survives the refresh in the same browser and clears on opening. |
| Send a reply or receive a message in the visible chat | The latest preview updates without an unread highlight. |
| Disconnect the other user's last connected tab | The presence dot turns red after the server detects the disconnect. Reconnecting restores green. |
| Send an emoji, then send text with an emoji | Only the emoji-only message uses the standalone style. |
| Change the profile photo | The preview appears before saving. Check the saved avatar in a joined chat. |
| Block a user, then unblock them | Live messaging is unavailable while blocked. Verify delivery again after unblocking. |
| Disable sound and leave popups enabled | Another chat's message shows a popup without a sound. |
| Clear notifications and reopen a conversation | The chat history remains available. |

If your checkout includes the matching `backend/tests/smoke_test.py`, run it inside `backend/` with the virtual environment active.

```bash
python tests/smoke_test.py
```

The matching test suite uses a temporary SQLite database. It exercises registration, login, contacts, chat creation and joining, profile changes, photos, blocking, presence, previews and WebSocket delivery.

## Troubleshooting

| Symptom | What to check |
| --- | --- |
| A folder listing opens in the browser | Serve `frontend/`, where `index.html` lives. Avoid serving the project root. |
| `Could not import module "main"` | Run Uvicorn from `backend/` and use `main:app`. |
| `No module named uvicorn` | Activate the same virtual environment used for installation, then rerun the dependency command. |
| `401 Unauthorized` on login | Check the credentials and the active SQLite file. Run the user-count check above before replacing any database. |
| Registration fails | Use a unique username and Gmail address. The email rule allows letters, numbers and separated dots before `@gmail.com`. Check that the passwords match. |
| Phone loads the page but login fails | Test port `8000` from the phone. Check the laptop IP, bind address, firewall and hotspot client isolation. |
| HTTP server prints `400 Bad request` with binary characters | Enter the full `http://` URL. An HTTPS connection to the plain HTTP server can cause this. |
| Messages arrive only after refresh | Check the WebSocket connection in browser developer tools. Use one backend worker and sign in again if the session expired. |
| No notification sound | Interact with the page once, turn on **Message Sound** and check media volume and browser audio permissions. |
| Updated styles or scripts do not appear | Verify the folder being served, then hard-refresh the page or reload the site on the phone. |

## Security and limitations

- Passlib and bcrypt hash the account and shared chat passwords. A shared password controls the normal join flow. It does not encrypt messages.
- The development setup uses HTTP and unencrypted WebSockets. Chat passwords in query parameters may appear in request logs. Use disposable credentials for demos.
- Message history, chat creation and joining lack consistent session checks. The message send path checks the session and block status but does not enforce shared membership. Enforce identity and membership for every conversation operation before public deployment.
- The current CORS configuration permits all origins. Restrict allowed origins, validate WebSocket origins, use HTTPS and WSS, and move secrets out of URLs before deployment.
- In-app alerts depend on an active browser connection. There is no background push service for a closed browser. Notification previews can remain in browser storage on a shared device.

## Roadmap

- Enforce session and membership checks across all chat routes.
- Synchronize unread positions across devices.
- Add paginated history for long conversations.
- Add a shared connection and event service before scaling to multiple workers.

## Author

**Karan Ahire** · [GitHub](https://github.com/karan0725-coder) · [Project repository](https://github.com/karan0725-coder/Cipher-Chat-Web-Based-Application)

