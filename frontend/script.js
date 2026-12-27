const body = document.body;
const homePage = document.getElementById("homePage");
const dashboardPage = document.getElementById("dashboardPage");
const mobileMenu = document.getElementById("mobileMenu");
const toastEl = document.getElementById("toast");
const siteHeader = document.getElementById("siteHeader");
const API_URL = `http://${window.location.hostname}:8000`;
let socket = null;
let currentUsername = sessionStorage.getItem("cipherchat-username");

let selectedUsername = null;
let sessionVersion = 0;
let historyRequest = null;
let reconnectTimer;
let messagePopupTimer;
let chatsRequest = null;
let chatListVersion = 0;
let contactsVersion = 0;
let profileVersion = 0;

const loginModal = document.getElementById("loginModal");
const newChatModal = document.getElementById("newChatModal");
const sidebar = document.getElementById("dashboardSidebar");
const userDropdown = document.getElementById("userDropdown");
const messageArea = document.getElementById("messageArea");
const chatList = document.getElementById("dashConversationList");
const emptyNotification = document.getElementById("notificationEmpty");
const appPages = ["dashboard", "contacts", "profile", "settings", "notifications"];

function toast(message) {
    toastEl.textContent = message;
    toastEl.classList.add("show");
    clearTimeout(window.toastTimer);
    window.toastTimer = setTimeout(() => toastEl.classList.remove("show"), 2200);
}

// FastAPI may return either a string or a list of validation errors.
function errorText(data, fallback) {
    const detail = data?.detail;
    if (typeof detail === "string") return detail || fallback;
    const error = Array.isArray(detail) ? detail[0] : detail;
    if (error?.loc?.includes("email")) return "Please enter a valid @gmail.com address.";
    return typeof error?.msg === "string" ? error.msg : fallback;
}

async function postJSON(path, fields) {
    const response = await fetch(API_URL + path, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(fields)
    });
    const data = await response.json();
    return { ok: response.ok, data };
}

function formatTime(value) {
    return new Date(value || Date.now()).toLocaleTimeString([], {
        hour: "2-digit", minute: "2-digit"
    });
}

// A connection in progress must not be replaced when the user opens a chat.
function connectWebSocket() {
    if (!currentUsername || socket?.readyState === WebSocket.OPEN ||
        socket?.readyState === WebSocket.CONNECTING) return;

    clearTimeout(reconnectTimer);
    const connection = new WebSocket(
        "ws://" + window.location.hostname + ":8000/ws/" + encodeURIComponent(currentUsername)
    );
    socket = connection;
    connection.onopen = () => {
        if (socket === connection) connection.send(JSON.stringify({presence:true, token:sessionStorage.getItem("cipherchat-token")}));
    };

    connection.onmessage = event => {
        if (socket !== connection || !currentUsername) return;
        let message;
        try {
            message = JSON.parse(event.data);
        } catch {
            return;
        }
        if (message?.type === "presence") {
            presenceChanged(message.name, message.online);
            return;
        }
        if (message?.type === "ready") {
            livePresence.clear();
            recentPreviews.clear();
            chatsRequest = null;
            loadUsers();
        }
        if (message?.type === "rename") return handleRename(message.old, message.new);
        if (message?.type === "ready" || message?.type === "refresh_photos") return refreshChatPhotos();
        if (message?.type === "unavailable") return toast("Message not sent. Chat unavailable.");
        if (!message || typeof message.sender !== "string" ||
            typeof message.content !== "string") return;
        if (message.sender === currentUsername) {
            previewChanged(message.receiver, message);
            if (message.receiver === selectedUsername) appendLiveMessage(message);
            return;
        }
        if (message.receiver && message.receiver !== currentUsername) return;
        previewChanged(message.sender, message);
        const viewingChat = message.sender === selectedUsername &&
            !dashboardPage.classList.contains("hidden");
        if (viewingChat) appendLiveMessage(message);
        messagePing();
        addNotification(message);
        if (alerts.popup && (!viewingChat || document.hidden)) showMessagePopup(message);
    };
    connection.onclose = event => {
        if (socket !== connection) return;
        socket = null;
        if (event?.code === 4401) {
            logout();
            toast("Session expired. Please log in again.");
            return;
        }
        if (currentUsername) reconnectTimer = setTimeout(connectWebSocket, 2000);
    };
    connection.onerror = () => console.error("WebSocket connection error");
}

function updateUserUI(username) {
    if (!username) return;

    const dashUser = document.querySelector(".dash-user b");
    if (dashUser) dashUser.textContent = username;

    const dashAvatar = document.querySelector(".dash-user .avatar");
    if (dashAvatar) dashAvatar.textContent = username.charAt(0).toUpperCase();

    const profileName = document.querySelector(".profile-hero-card h2");
    if (profileName) profileName.textContent = username;

    const profileUsername = document.getElementById("profileUsername");
    if (profileUsername) profileUsername.textContent = "@" + username;
    const profileAvatar = document.querySelector(".profile-avatar");
    if (profileAvatar) profileAvatar.textContent = username.charAt(0).toUpperCase();
}

// Resolve the key after login, including after switching accounts in the same tab.
function notificationKey() {
    return "cipherchat-notifications-" + currentUsername;
}

function getSavedNotifications() {
    if (!currentUsername) return [];
    try {
        const items = JSON.parse(localStorage.getItem(notificationKey()));
        return Array.isArray(items) ? items : [];
    } catch {
        return [];
    }
}

function saveNotifications(notifications) {
    if (!currentUsername) return;
    try {
        localStorage.setItem(notificationKey(), JSON.stringify(notifications));
    } catch {
        toast("Could not save notifications on this device.");
    }
}

function addNotification(message) {
    const notifications = getSavedNotifications();

    const notificationData = {
        id: Date.now() + Math.random(),
        sender: message.sender,
        content: message.content,
        created_at: message.created_at || new Date().toISOString(),
        read: false
    };

    notifications.unshift(notificationData);
    saveNotifications(notifications);

    renderNotifications();
}

function renderNotifications() {
    const notificationList = document.getElementById("notificationList");
    if (!notificationList) return;

    const notifications = getSavedNotifications();

    notificationList.replaceChildren();
    updateNotificationCount(notifications);
    if (!notifications.length) {
        notificationList.appendChild(emptyNotification);
        return;
    }

    notifications.forEach(message => {
        const notification = document.createElement("div");
        notification.className = "notification-item";

        if (!message.read) {
            notification.classList.add("unread");
        }

        const avatar = document.createElement("div");
        avatar.className = "avatar green";
        avatar.textContent = message.sender.charAt(0).toUpperCase();

        const content = document.createElement("div");
        content.className = "notification-content";

        const username = document.createElement("b");
        username.textContent = message.sender;

        const text = document.createElement("p");
        text.textContent = message.content;

        const timestamp = document.createElement("small");
        timestamp.textContent = formatTime(message.created_at);
        content.append(username, text, timestamp);
        notification.append(avatar, content);

        notification.addEventListener("click", () => {
            openChatByName(message.sender);
            // Mark this notification as read
            const updated = getSavedNotifications().map(item =>
                item.id === message.id ? { ...item, read: true } : item
            );

            saveNotifications(updated);
            renderNotifications();
        });

        notificationList.appendChild(notification);
    });
}

/* ================= INSTANT MESSAGE POPUP ================= */

function showMessagePopup(message) {
    let popup = document.getElementById("messagePopup");

    if (!popup) {
        popup = document.createElement("div");
        popup.id = "messagePopup";
        popup.className = "message-popup";

        popup.innerHTML = `
            <div class="message-popup-header">
                <div class="message-popup-avatar"></div>
                <div class="message-popup-sender"></div>
            </div>
            <div class="message-popup-text"></div>
        `;

        document.body.appendChild(popup);
        // Establish the initial position before the first slide-in.
        void popup.offsetWidth;
    }

    popup.querySelector(".message-popup-avatar").textContent =
        message.sender.charAt(0).toUpperCase();

    popup.querySelector(".message-popup-sender").textContent =
        message.sender;

    popup.querySelector(".message-popup-text").textContent =
        message.content;

    popup.onclick = () => {
        popup.classList.remove("show");

        openChatByName(message.sender);
    };
    clearTimeout(messagePopupTimer);
    popup.classList.add("show");
    messagePopupTimer = setTimeout(() => {
        popup.classList.remove("show");
    }, 2000);
}

function updateNotificationCount(notifications) {
    const unreadCount = notifications.filter(item => !item.read).length;

    document
        .querySelectorAll(".notification-bell em")
        .forEach(badge => {
            badge.textContent = unreadCount > 99 ? "99+" : unreadCount;
            badge.parentElement.setAttribute("aria-label", unreadCount ? `Notifications, ${unreadCount} unread` : "Notifications");
            badge.style.display = unreadCount > 0 ? "" : "none";
        });
}

// Mark all notifications as read
document.getElementById("markAllReadBtn")?.addEventListener("click", () => {
    const notifications = getSavedNotifications().map(notification => ({
        ...notification,
        read: true
    }));

    saveNotifications(notifications);
    renderNotifications();
    toast("All notifications marked as read.");
});

// Delete all notifications
document.getElementById("deleteAllNotificationsBtn")?.addEventListener("click", () => {
    saveNotifications([]);
    renderNotifications();
    toast("All notifications deleted.");
});

// Both views use the same list of accessible chats. Share only a pending request.
function getChats() {
    if (chatsRequest) return chatsRequest;
    const request = fetch(API_URL + "/chats/" + encodeURIComponent(currentUsername), {headers:authHeaders(), cache:"no-store"})
        .then(response => {
            if (!response.ok) throw new Error("Failed to load chats");
            return response.json();
        })
        .finally(() => {
            if (chatsRequest === request) chatsRequest = null;
        });
    chatsRequest = request;
    return request;
}

let chatPhotos = new Map();
let photoRequest = 0;

function showChatPhoto(node, name) {
    drawAvatar(node, chatPhotos.get(name), name);
}

function paintChatPhotos() {
    for (const button of chatList.querySelectorAll(".dash-conversation")) {
        showChatPhoto(button.querySelector(".avatar"), button.dataset.name);
    }
    if (selectedUsername) showChatPhoto(document.getElementById("chatAvatar"), selectedUsername);
}

async function refreshChatPhotos() {
    if (!currentUsername) return;
    const version = ++photoRequest;
    const account = currentUsername;
    try {
        const response = await fetch(API_URL + "/chat-photos/" + encodeURIComponent(account), {
            headers:authHeaders(), cache:"no-store"
        });
        if (!response.ok) throw new Error();
        const photos = await response.json();
        if (version !== photoRequest || account !== currentUsername) return;
        chatPhotos = new Map(Object.entries(photos).filter(([,url]) => typeof url === "string"));
    } catch {
        if (version !== photoRequest || account !== currentUsername) return;
        chatPhotos.clear();
    }
    paintChatPhotos();
}

const recentPreviews = new Map();
const livePresence = new Map();

function previewText(content) {
    return (content || "").replace(/\s+/gu, " ").trim() || "No messages yet";
}
function setPresence(button, online) {
    const node = button.querySelector(".chat-portrait");
    if (!node) return;
    node.classList.toggle("online", !!online);
    const label = online ? "Online" : "Offline";
    node.setAttribute("title", label);
    node.setAttribute("aria-label", label);
}
function presenceChanged(name, online) {
    livePresence.set(name, online);
    for (const button of chatList.querySelectorAll(".dash-conversation")) {
        if (button.dataset.name === name) setPresence(button, online);
    }
}
function readKey(button) {
    return "cipherchat-seen-" + JSON.stringify([currentUsername, button.dataset.chatId || button.dataset.name]);
}
function markChatSeen(button) {
    button.classList.remove("unread-preview");
    const id = Number(button.dataset.latest || 0);
    try {
        const key = readKey(button);
        if (id >= Number(localStorage.getItem(key))) localStorage.setItem(key, String(id));
    } catch {}
}
function applyPreview(button, latest, live) {
    const id = latest.id;
    button.dataset.latest = String(id);
    button.querySelector("small").textContent = latest.snippet;
    const viewing = selectedUsername === button.dataset.name && !document.hidden &&
        !dashboardPage.classList.contains("hidden");
    let read = null;
    try { read = localStorage.getItem(readKey(button)); } catch {}
    if (live && read === null) {
        try { localStorage.setItem(readKey(button), "0"); } catch {}
    }
    if (viewing || latest.sender === currentUsername || (!live && read === null)) {
        markChatSeen(button);
    } else {
        button.classList.toggle("unread-preview", Boolean(latest.sender && (id > Number(read) || (!id && live))));
    }
}
document.addEventListener("visibilitychange", () => {
    if (document.hidden || !currentUsername || dashboardPage.classList.contains("hidden")) return;
    for (const row of chatList.querySelectorAll(".dash-conversation")) {
        if (row.dataset.name === selectedUsername) markChatSeen(row);
    }
});
function previewChanged(name, message) {
    if (!name) return;
    const latest = {snippet:previewText(message.content), id:Number(message.id) || 0, sender:message.sender};
    if (latest.id && recentPreviews.get(name)?.id > latest.id) return;
    for (const button of chatList.querySelectorAll(".dash-conversation")) {
        if (button.dataset.name !== name) continue;
        if (latest.id && Number(button.dataset.latest) > latest.id) return;
        recentPreviews.set(name, latest);
        applyPreview(button, latest, true);
        if (button !== chatList.firstElementChild) chatList.prepend(button);
        return;
    }
    recentPreviews.set(name, latest);
    if (!chatsRequest) loadUsers();
}
function makePersonButton(user, isContact) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = isContact ? "contact-card" : "dash-conversation";
    button.dataset[isContact ? "contact" : "name"] = user.username;

    const avatar = document.createElement("div");
    avatar.className = "avatar green";
    if (isContact) avatar.textContent = user.username.charAt(0).toUpperCase();
    else showChatPhoto(avatar, user.username);
    const info = document.createElement("div");
    const name = document.createElement("b");
    name.textContent = user.username;
    const status = document.createElement("small");
    info.append(name, status);
    if (isContact) {
        status.textContent = user.is_online ? "Online" : "Offline";
        button.append(avatar, info);
    } else {
        const portrait = document.createElement("span");
        portrait.className = "chat-portrait";
        portrait.setAttribute("role","img");
        portrait.appendChild(avatar);
        button.append(portrait, info);
        setPresence(button, livePresence.get(user.username) ?? user.is_online);
        button.dataset.chatId = user.chat_id ? String(user.chat_id) : "";
        const recent = recentPreviews.get(user.username);
        const savedId = Number(user.last_message_id || 0);
        if (recent && recent.id >= savedId) applyPreview(button, recent, true);
        else applyPreview(button, {
            id:savedId, sender:user.last_sender, snippet:previewText(user.last_message)
        }, false);
    }
    if (isContact && user.is_online) {
        const dot = document.createElement("i");
        dot.className = "online-dot";
        button.appendChild(dot);
    }
    button.addEventListener("click", () => {
        if (isContact) openChatByName(user.username);
        else openConversation(user.username, button);
    });
    return button;
}

function filterPeople(input, selector, key) {
    const query = input.value.trim().toLowerCase();
    document.querySelectorAll(selector).forEach(item => {
        item.classList.toggle("hidden", !item.dataset[key].toLowerCase().includes(query));
    });
}

const chatSearch = document.getElementById("chatSearch");
const contactSearch = document.getElementById("contactSearch");
function filterChats() { filterPeople(chatSearch, ".dash-conversation", "name"); }
function filterContacts() { closeContactMenu(); filterPeople(contactSearch, ".contact-tile", "contact"); }
chatSearch.addEventListener("input", filterChats);
contactSearch.addEventListener("input", filterContacts);

async function loadUsers() {
    if (!currentUsername) return;
    const version = ++chatListVersion;
    const list = chatList;
    try {
        const chats = await getChats();
        if (version !== chatListVersion) return;
        list.replaceChildren();
        if (chats.length === 0) {

            list.innerHTML = `
                <div style="padding:20px; text-align:center;">
                    <p>No chats yet.</p>
                    <small>
                        Click "New Chat" to start a secure conversation.
                    </small>
                </div>
            `;

            return;
        }

        const latestId = row => Math.max(row.last_message_id || 0, recentPreviews.get(row.other_user)?.id || 0);
        for (const chat of [...chats].sort((a,b) => latestId(b) - latestId(a))) {
            const button = makePersonButton({
                username: chat.other_user, is_online: chat.is_online,
                chat_id: chat.chat_id, last_sender: chat.last_sender, last_message: chat.last_message, last_message_id: chat.last_message_id
            }, false);
            button.classList.toggle("active", chat.other_user === selectedUsername);
            list.appendChild(button);
        }
        filterChats();
    } catch {
        if (version !== chatListVersion) return;
        list.innerHTML = `
            <div style="padding:20px; text-align:center;">
                <p>Unable to load chats.</p>
            </div>
        `;

        toast("Unable to load chats.");

    }
}

// Keep the original chat contacts and include contacts saved through Add Contact.
// Older backends may only expose /chats/{username}.
let blockedNames = new Set();
let hiddenNames = new Set();
let privacyVersion = 0;
function authHeaders() {
    return { Authorization: "Bearer " + sessionStorage.getItem("cipherchat-token") };
}
const contactMenu = document.getElementById("contactActions");
const blockedDialog = document.getElementById("blockedDialog");
let contactAnchor = null;

function closeContactMenu(restoreFocus = false) {
    if (!contactAnchor) return;
    const anchor = contactAnchor;
    contactAnchor = null;
    anchor.setAttribute("aria-expanded", "false");
    contactMenu.classList.remove("open");
    contactMenu.replaceChildren();
    if (restoreFocus) anchor.focus({preventScroll:true});
}

function toggleContactMenu(anchor, name) {
    const wasOpen = contactAnchor === anchor;
    closeContactMenu();
    if (wasOpen) return;
    contactAnchor = anchor;
    anchor.setAttribute("aria-expanded", "true");
    contactMenu.setAttribute("aria-label", "Actions for " + name);
    contactMenu.append(contactAction(name, blockedNames.has(name) ? "Unblock" : "Block"),
                       contactAction(name, "Delete"));
    contactMenu.classList.add("open");
    const rect = anchor.getBoundingClientRect();
    const width = contactMenu.offsetWidth;
    const height = contactMenu.offsetHeight;
    const nav = document.querySelector(".common-bottom-nav");
    const limit = nav?.offsetHeight ? nav.getBoundingClientRect().top : window.innerHeight;
    const y = rect.bottom + 6 + height <= limit ? rect.bottom + 6 : rect.top - height - 6;
    contactMenu.style.left = Math.max(8, Math.min(rect.left, window.innerWidth - width - 8)) + "px";
    contactMenu.style.top = Math.max(8, Math.min(y, window.innerHeight - height - 8)) + "px";
    contactMenu.querySelector("button").focus({preventScroll:true});
}
function dismissOutside(event) {
    if (contactAnchor && !contactAnchor.contains(event.target) && !contactMenu.contains(event.target)) closeContactMenu();
}
document.addEventListener("pointerdown", dismissOutside);
document.addEventListener("focusin", dismissOutside);
document.addEventListener("keydown", event => {
    if (event.key === "Escape") closeContactMenu(true);
});
document.addEventListener("scroll", event => {
    if (event.target !== contactMenu) closeContactMenu();
}, true);
window.addEventListener("resize", () => closeContactMenu());

document.querySelectorAll(".open-blocked").forEach(button => {
    button.addEventListener("click", () => {
        closeContactMenu();
        blockedDialog.showModal();
        document.getElementById("blockedStatus").textContent = "";
        blockedDialog.querySelector(".blocked-list").textContent = "Loading…";
        refreshPrivacy().catch(() => {});
    });
});
document.getElementById("closeBlocked").addEventListener("click", () => blockedDialog.close());
blockedDialog.addEventListener("click", event => {
    if (event.target !== blockedDialog) return;
    const r = blockedDialog.getBoundingClientRect();
    if (event.clientX < r.left || event.clientX > r.right || event.clientY < r.top || event.clientY > r.bottom) blockedDialog.close();
});
function contactNotice(text) {
    if (blockedDialog.open) document.getElementById("blockedStatus").textContent = text;
    else toast(text);
}

function contactAction(name, action) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.textContent = action;
    btn.className = "person-action" + (action === "Delete" ? " delete-person" : "");
    btn.setAttribute("aria-label", action + " " + name);
    btn.addEventListener("click", async () => {
        if (!currentUsername || btn.disabled) return;
        closeContactMenu(true);
        const deleting = action === "Delete";
        const blocking = action === "Block";
        if (deleting && !confirm("Delete " + name + " from Contacts? Chat history and block settings will be kept.")) return;
        if (blocking && !confirm("Block " + name + "? Neither of you will be able to send messages to each other.")) return;
        const version = sessionVersion;
        const path = (deleting ? "/contacts/" : "/blocks/") + encodeURIComponent(currentUsername) + "/" + encodeURIComponent(name);
        btn.disabled = true;
        try {
            const res = await fetch(API_URL + path, {method: blocking ? "PUT" : "DELETE", headers: authHeaders()});
            if (version !== sessionVersion) return;
            if (!res.ok) return contactNotice(res.status === 401 ? "Please log in again." : "Could not update contact.");
            if (deleting) hiddenNames.add(name);
            else if (blocking) blockedNames.add(name);
            else blockedNames.delete(name);
            if (blocking) document.getElementById("messagePopup")?.remove();
            renderBlocked();
            contactNotice(deleting ? "Contact removed." : blocking ? "User blocked." : "User unblocked.");
            if (!document.getElementById("contactsPage").classList.contains("hidden")) await loadContacts();
            else await refreshPrivacy();
        } catch {
            if (version === sessionVersion) contactNotice("Unable to update contact.");
        } finally { btn.disabled = false; }
    });
    return btn;
}
function renderBlocked() {
    for (const list of document.querySelectorAll(".blocked-list")) {
        list.replaceChildren();
        if (!blockedNames.size) list.textContent = "No blocked users.";
        for (const name of blockedNames) {
            const row = document.createElement("div");
            row.className = "blocked-row";
            const label = document.createElement("b");
            label.textContent = name;
            const avatar = document.createElement("div");
            avatar.className = "avatar green";
            avatar.textContent = name.charAt(0).toUpperCase();
            row.append(avatar, label, contactAction(name, "Unblock"));
            list.appendChild(row);
        }
    }
    document.querySelectorAll(".blocked-count").forEach(count => count.textContent = blockedNames.size);
}
async function refreshPrivacy() {
    const request = ++privacyVersion;
    try {
        const res = await fetch(API_URL + "/privacy/" + encodeURIComponent(currentUsername), {headers:authHeaders()});
        if (!res.ok) throw new Error();
        const data = await res.json();
        if (request !== privacyVersion) return;
        blockedNames = new Set(data.blocked);
        hiddenNames = new Set(data.hidden);
        renderBlocked();
    } catch {
        if (request !== privacyVersion) return;
        document.querySelectorAll(".blocked-list").forEach(el => el.textContent = "Unable to load blocked users.");
        throw new Error("Privacy settings unavailable");
    }
}
function contactTile(user) {
    const tile = document.createElement("div");
    tile.className = "contact-tile";
    tile.dataset.contact = user.username;
    const person = makePersonButton(user, true);
    const blocked = blockedNames.has(user.username);
    if (blocked) {
        person.querySelector("small").textContent = "Blocked";
        person.querySelector(".online-dot")?.remove();
    }
    const trigger = document.createElement("button");
    trigger.type = "button";
    trigger.className = "user-menu-toggle contact-more";
    trigger.textContent = "⋮";
    trigger.setAttribute("aria-label", "Actions for " + user.username);
    trigger.setAttribute("aria-expanded", "false");
    trigger.setAttribute("aria-controls", "contactActions");
    trigger.addEventListener("click", () => toggleContactMenu(trigger, user.username));
    tile.append(person, trigger);
    return tile;
}

async function savedContacts(username) {
    const response = await fetch(API_URL + "/contacts/" + encodeURIComponent(username), {headers:authHeaders()});
    if (response.status === 404 || response.status === 405) return [];
    if (!response.ok) throw new Error("Could not load saved contacts");
    const data = await response.json();
    return Array.isArray(data) ? data : (data.contacts || []);
}

async function loadContacts() {
    if (!currentUsername) return;
    const request = ++contactsVersion;
    const results = await Promise.allSettled([getChats(), savedContacts(currentUsername), refreshPrivacy()]);
    if (request !== contactsVersion) return;
    const [chats, saved, privacy] = results;
    if (privacy.status === "rejected") return toast("Unable to refresh contacts. Please log in again.");
    const people = new Map();
    function add(username, online) {
        if (!username || username === currentUsername || hiddenNames.has(username)) return;
        people.set(username, { username, is_online: online ?? people.get(username)?.is_online });
    }
    for (const chat of chats.value || []) add(chat.other_user, chat.is_online);
    for (const user of saved.value || []) add(user.username || user.contact_username, user.is_online);
    for (const group of ["online", "offline"]) {
        const list = document.getElementById(group + "Contacts");
        list.replaceChildren();
        for (const user of people.values()) {
            if (Boolean(user.is_online) === (group === "online")) {
                list.appendChild(contactTile(user));
            }
        }
        document.getElementById(group + "Count").textContent = list.childElementCount;
    }
    filterContacts();
    if (results.some(r => r.status === "rejected")) toast("Unable to load all contacts.");
}

async function openChatByName(username) {
    if (!currentUsername) return;
    showAppPage("dashboard");
    const version = sessionVersion;
    const find = () => [...chatList.querySelectorAll(".dash-conversation")]
        .find(item => item.dataset.name === username);
    if (!find()) await loadUsers();
    if (version !== sessionVersion || selectedUsername || dashboardPage.classList.contains("hidden")) return;
    const target = find();
    if (target) openConversation(username, target);
    else toast("Use New Chat to start a conversation.");
}

// CipherChat emoji picker. Emoji travel as ordinary text in the existing message.
const closeEmojiPicker = (() => {
    const field = document.getElementById("messageInput");
    const toggle = document.getElementById("emojiToggle");
    const panel = document.getElementById("emojiPanel");
    const tabs = document.getElementById("emojiCategories");
    const grid = document.getElementById("emojiGrid");
    const title = document.getElementById("emojiTitle");
    const groups = [
        ["Smileys", "😀 😃 😄 😁 😆 😅 😂 🤣 🥲 😊 😇 🙂 🙃 😉 😌 😍 🥰 😘 😋 😛 😝 🤪 🤗 🤭 🤫 🤔 🫡 🤨 😐 😏 😬 😴 🤤 🤯 😎 🥳 🥹 🥺 😢 😭 😤 😡 😱 😳 😮 😞 😔 😩 🤓 🫠 🙄 😜 😵‍💫 😷 😈 💀"],
        ["Hearts", "❤️ 🧡 💛 💚 💙 💜 🖤 🤍 🤎 🩷 🩵 🩶 💔 ❤️‍🔥 ❤️‍🩹 💖 💘 💝 💗 💓 💞 💕 ❣️ 💟 💌 💋 🫶 🌹"],
        ["Gestures", "👍 👎 👋 🤚 ✋ 🖐️ 👌 🤌 🤏 ✌️ 🤞 🤟 🤘 🤙 👈 👉 👆 👇 ☝️ 🙌 👏 🤝 🙏 💪 👊 ✊ 🫂 🫰 👀 🫵 🙋 🙇 🤦 🤷 👨‍💻 👩‍💻 👨‍👩‍👧‍👦 👍🏻 👍🏼 👍🏽 👍🏾 👍🏿"],
        ["Nature", "🐶 🐱 🐭 🐰 🦊 🐻 🐼 🐨 🐯 🦁 🐮 🐵 🐣 🐦 🦋 🐝 🐢 🐬 🐳 🐘 🦚 🌸 🌻 🌷 🌺 🌱 🌴 🍀 🌍 🌙 ☀️ ⭐ 🌈 ☔ ❄️"],
        ["Food", "🍎 🍌 🍉 🍇 🍓 🥭 🍍 🍒 🥑 🍅 🥕 🌽 🍞 🥐 🍔 🍟 🍕 🌮 🥪 🍜 🍛 🍝 🍿 🍩 🍪 🎂 🍰 🧁 🍫 🍦 ☕ 🍵 🧃 🥤 🥛"],
        ["Fun & travel", "🎉 🎊 🎈 🎁 ✨ 🔥 🎆 🏆 🥇 🎯 🏏 ⚽ 🏀 🏸 🎮 🎲 🎵 🎧 🎤 🎸 🎬 📸 📱 💻 ⌚ 🚗 🛵 🚲 🚆 ✈️ 🚀 🏠 🏖️ 🏔️ 🇮🇳"],
        ["Symbols", "✅ ❌ 💯 ✔️ ❗ ❓ ⚠️ ⛔ 🔴 🟢 🔵 🟣 ⚡ 💡 🔔 🔒 🔑 📌 📍 📅 📚 📝 💬 💭 💤 ♻️ ➕ ➖ ➡️ ⬅️ ⬆️ ⬇️ 🆗 🆒 🆕"]
    ];
    let start, end;
    function rememberSelection() {
        start = field.selectionStart;
        end = field.selectionEnd;
    }
    function close() {
        panel.hidden = true;
        toggle.setAttribute("aria-expanded", "false");
    }
    function sizePanel() {
        if (panel.hidden) return;
        const top = field.form.getBoundingClientRect().top;
        const bounds = document.getElementById("conversationContent").getBoundingClientRect();
        panel.style.setProperty("--emoji-space", Math.max(64, top - bounds.top - 12) + "px");
    }
    function choose(icon) {
        field.setRangeText(icon, start, end, "end");
        rememberSelection();
        field.dispatchEvent(new Event("input", { bubbles: true }));
        if (!window.matchMedia("(pointer: coarse)").matches) {
            field.focus({ preventScroll: true });
        }
    }
    function showGroup(index) {
        title.textContent = groups[index][0];
        Array.from(tabs.children).forEach((b, i) => b.setAttribute("aria-pressed", String(i === index)));
        grid.replaceChildren();
        for (const icon of groups[index][1].split(" ")) {
            const button = document.createElement("button");
            button.type = "button";
            button.textContent = icon;
            button.addEventListener("click", () => choose(icon));
            grid.appendChild(button);
        }
        grid.scrollTop = 0;
    }
    function build() {
        groups.forEach(([name, icons], i) => {
            const button = document.createElement("button");
            button.type = "button";
            button.textContent = icons.split(" ")[0];
            button.title = name;
            button.setAttribute("aria-label", name);
            button.addEventListener("click", () => showGroup(i));
            tabs.appendChild(button);
        });
        showGroup(0);
    }
    toggle.addEventListener("pointerdown", rememberSelection);
    toggle.addEventListener("click", event => {
        if (!panel.hidden) return close();
        if (!tabs.childElementCount) build();
        if (!event.detail || start == null) rememberSelection();
        if (window.matchMedia("(pointer: coarse)").matches) field.blur();
        panel.hidden = false;
        toggle.setAttribute("aria-expanded", "true");
        sizePanel();
        if (!event.detail) tabs.querySelector('[aria-pressed="true"]').focus();
    });
    field.addEventListener("input", rememberSelection);
    field.addEventListener("select", rememberSelection);
    field.addEventListener("keydown", close);
    document.getElementById("emojiClose").addEventListener("click", () => {
        close();
        toggle.focus({ preventScroll: true });
    });
    document.addEventListener("pointerdown", event => {
        if (!panel.hidden && !panel.contains(event.target) && !toggle.contains(event.target)) close();
    });
    document.addEventListener("keydown", event => {
        if (event.key === "Escape" && !panel.hidden) {
            close();
            toggle.focus({ preventScroll: true });
        }
    });
    document.addEventListener("focusin", event => {
        if (!panel.hidden && !panel.contains(event.target) && event.target !== toggle && event.target !== field) close();
    });
    window.addEventListener("resize", sizePanel);
    field.form.addEventListener("submit", close);
    return close;
})();

function resetConversation() {
    closeEmojiPicker();
    historyRequest = null;
    selectedUsername = null;
    document.querySelector(".dashboard-content").classList.remove("mobile-chat-open");
    document.getElementById("conversationContent").classList.add("hidden");
    document.getElementById("chatWelcome").classList.remove("hidden");
    document.querySelectorAll(".dash-conversation.active").forEach(item => item.classList.remove("active"));
    messageArea.replaceChildren();
    document.getElementById("chatAvatar").replaceChildren();
    document.getElementById("activePerson").textContent = "";
}

function openConversation(username, button) {
    if (!currentUsername) return;
    resetConversation();
    button.classList.add("active");
    selectedUsername = username;
    markChatSeen(button);
    document.getElementById("chatWelcome").classList.add("hidden");
    document.getElementById("conversationContent").classList.remove("hidden");
    document.getElementById("activePerson").textContent = username;
    showChatPhoto(document.getElementById("chatAvatar"),username);
    // CSS applies the single-panel layout only at mobile and tablet widths.
    document.querySelector(".dashboard-content").classList.add("mobile-chat-open");
    loadMessageHistory(username);
    connectWebSocket();
}
document.querySelector(".mobile-back").addEventListener("click", resetConversation);

// One navigation path for the desktop sidebar and the mobile tab bar.
const pageHeadings = {
    dashboard: ["Chats", "Secure conversations"],
    contacts: ["Contacts", "Find people and start conversations"],
    profile: ["Profile", "Your account details"],
    settings: ["Settings", "Preferences and privacy"],
    notifications: ["Notifications", "Messages and alerts"]
};
function showAppPage(page) {
    closeContactMenu();
    if (blockedDialog.open) blockedDialog.close();
    if (editor.open) editor.close();
    if (document.getElementById("photoDialog").open) photoEditor.close();
    if (page === "chats") page = "dashboard";
    if (!["home", "register", ...appPages].includes(page)) page = "dashboard";
    if (!currentUsername && appPages.includes(page)) page = "home";
    const inApp = appPages.includes(page);
    const isHome = page === "home";
    if (inApp) sessionStorage.setItem("cipherchat-current-page", page);

    body.classList.toggle("in-app", inApp);
    document.getElementById("appShell").classList.toggle("hidden", !inApp);
    if (inApp) {
        const [title, subtitle] = pageHeadings[page];
        document.querySelector(".dashboard-title h1").textContent = title;
        document.querySelector(".dashboard-title p").textContent = subtitle;
    }
    homePage.classList.toggle("hidden", !isHome);
    siteHeader.classList.toggle("hidden", !isHome);
    for (const name of [...appPages, "register"]) {
        document.getElementById(name + "Page").classList.toggle("hidden", name !== page);
    }
    document.querySelectorAll("[data-dash], [data-app-page]").forEach(button => {
        const destination = button.dataset.dash || button.dataset.appPage;
        button.classList.toggle("active", destination === page);
        if (destination === page) button.setAttribute("aria-current", "page");
        else button.removeAttribute("aria-current");
    });

    resetConversation();
    sidebar.classList.remove("open");
    userDropdown.classList.remove("open");
    mobileMenu.classList.remove("open");
    loginModal.classList.remove("open");
    newChatModal.classList.remove("open");
    if (page === "profile") loadProfilePage();
    if (page === "profile" || page === "settings") {
        refreshPrivacy().catch(() => toast("Unable to refresh blocked users."));
    }
    if (page === "contacts") loadContacts();
    if (page === "dashboard") refreshPrivacy().catch(() => {});
    if (page === "register") document.getElementById("registerPage").scrollTop = 0;
    window.scrollTo({ top: 0, behavior: "smooth" });
}

document.querySelectorAll("[data-dash], [data-app-page]").forEach(button => {
    button.addEventListener("click", () => {
        showAppPage(button.dataset.dash || button.dataset.appPage);
    });
});

// Reuse landing page links in the mobile menu.
document.querySelectorAll(".desktop-nav a").forEach(link => {
    const copy = link.cloneNode(true);
    copy.removeAttribute("class");
    mobileMenu.insertBefore(copy, mobileMenu.querySelector(".mobile-start"));
});
document.querySelectorAll("[data-page]").forEach(link => {
    link.addEventListener("click", event => {
        event.preventDefault();
        showAppPage(link.dataset.page || "home");
        const hash = link.getAttribute("href");
        if (hash?.startsWith("#") && hash.length > 1) {
            document.getElementById(hash.slice(1))?.scrollIntoView({ behavior: "smooth" });
        }
    });
});
document.querySelectorAll(".get-started-btn, .mobile-start, .register-open").forEach(button => {
    button.addEventListener("click", () => showAppPage("register"));
});
document.querySelectorAll(".dashboard-btn").forEach(btn => {
    btn.addEventListener("click", () => {
        if (currentUsername) {
            showAppPage("dashboard");
        } else {
            loginModal?.classList.add("open");
        }
    });
});
/* Theme */
function applyTheme(theme) {
    body.classList.toggle("light", theme === "light");

    document.getElementById("settingsTheme").classList.toggle("active", theme === "light");
    localStorage.setItem("cipherchat-theme", theme);
    document.querySelectorAll(".theme-toggle").forEach(btn => {
        btn.textContent = theme === "light" ? "☀" : "☾";
        btn.setAttribute("aria-label", theme === "light" ? "Switch to dark mode" : "Switch to light mode");
    });
}
applyTheme(localStorage.getItem("cipherchat-theme") || "dark");

document.querySelectorAll(".theme-toggle, #settingsTheme").forEach(btn => {
    btn.addEventListener("click", () => {
        applyTheme(body.classList.contains("light") ? "dark" : "light");
    });
});

/* Mobile menu */
document.querySelector(".menu-toggle")?.addEventListener("click", () => {
    mobileMenu.classList.toggle("open");
});

document.querySelectorAll(".login-btn").forEach(btn => {
    btn.addEventListener("click", () => loginModal.classList.add("open"));
});

/* New chat modal */
document.querySelectorAll(".new-chat-btn, .bottom-new-chat").forEach(btn => {
    btn.addEventListener("click", () => {
        if (!currentUsername) {
            loginModal?.classList.add("open");
            return;
        }
        newChatModal?.classList.add("open");
    });
});
document.querySelectorAll(".modal-close").forEach(btn => {
    btn.addEventListener("click", () => btn.closest(".modal-backdrop").classList.remove("open"));
});
document.querySelectorAll(".modal-backdrop").forEach(backdrop => {
    backdrop.addEventListener("click", (e) => {
        if (e.target === backdrop) backdrop.classList.remove("open");
    });
});

// Create and join use the existing FastAPI query parameters and shared password.
async function startChat(joinOnly) {
    const target = document.getElementById("newChatUsername").value.trim();
    const passwordField = document.getElementById("modalNewChatPassword");
    const password = passwordField.value;
    if (!target) return toast("Enter a username");
    if (!password) return toast("Enter shared password");
    if (!currentUsername) return toast("Please login first");

    const version = sessionVersion;
    const buttons = newChatModal.querySelectorAll("#createChatBtn, #joinChatBtn");
    buttons.forEach(button => button.disabled = true);
    try {
        let joining = joinOnly;
        let response;
        if (!joining) {
            const params = new URLSearchParams({
                creator_username: currentUsername, target_username: target, password
            });
            response = await fetch(API_URL + "/chat/create?" + params, { method: "POST" });
            if (version !== sessionVersion) return;
            joining = response.status === 409;
        }
        if (joining) {
            const params = new URLSearchParams({
                username: currentUsername, other_username: target, password
            });
            response = await fetch(API_URL + "/chat/join?" + params, { method: "POST" });
        }
        if (version !== sessionVersion) return;
        if (!response.ok) {
            if (joining && response.status === 403) return toast("Wrong shared password");
            const data = await response.json();
            return toast(errorText(data, joining ? "Unable to join chat" : "Unable to create chat"));
        }
        // A request started before create/join can still contain the old list.
        chatsRequest = null;
        passwordField.value = "";
        showAppPage("dashboard");
        toast(joining ? "Chat joined successfully" : "Chat created successfully");
        loadUsers();
    } catch {
        if (version === sessionVersion) toast("Unable to connect to server");
    } finally {
        buttons.forEach(button => button.disabled = false);
    }
}
document.getElementById("createChatBtn").addEventListener("click", () => startChat(false));
document.getElementById("joinChatBtn").addEventListener("click", () => startChat(true));

document.querySelector(".sidebar-open")?.addEventListener("click", () => {
    sidebar.classList.toggle("open");
});

document.getElementById("sidebarOpenBtn")?.addEventListener("click", () => {
    sidebar.classList.remove("open");
});
/* Escape closes overlays */
document.addEventListener("keydown", (e) => {
    if (e.key === "Escape") {
        document.querySelectorAll(".modal-backdrop.open").forEach(x => x.classList.remove("open"));
        mobileMenu.classList.remove("open");
        sidebar.classList.remove("open");
    }
});

const editor = document.getElementById("profileEditor");
const editButton = document.getElementById("editProfileBtn");
const saveButton = document.getElementById("saveProfileBtn");
const cancelEdit = document.getElementById("cancelEdit");
const profileError = document.getElementById("profileError");
const editFields = {username:"editName", phone:"editPhone", email:"editEmail", about:"editBio"};
let savedProfile = null;

function showProfile(user) {
    savedProfile = user;
    document.getElementById("changePhoto").disabled = document.getElementById("avatarEdit").disabled = false;
    updateUserUI(user.username);
    syncPhoto();
    document.getElementById("profileUsername").textContent = user.username;
    document.getElementById("profileEmail").textContent = user.email || "—";
    document.getElementById("profilePhone").textContent = user.phone || "—";
    document.getElementById("aboutText").textContent = user.about || "No bio yet.";
    editButton.disabled = false;
}

function handleRename(oldName, newName) {
    recentPreviews.delete(oldName);
    livePresence.delete(oldName);
    if (!currentUsername || oldName === newName) return;
    if (oldName === currentUsername) {
        const oldKey = notificationKey();
        const previous = getSavedNotifications();
        currentUsername = newName;
        persistAlerts();
        sessionStorage.setItem("cipherchat-username", newName);
        try {
            if (localStorage.getItem(oldKey) !== null) {
                localStorage.setItem(notificationKey(), JSON.stringify(previous));
                localStorage.removeItem(oldKey);
            }
        } catch { toast("Unable to move saved notifications."); }
        const oldSocket = socket;
        socket = null;
        oldSocket?.close();
        updateUserUI(newName);
        syncPhoto();
        if (document.getElementById("photoDialog").open) photoEditor.close();
        connectWebSocket();
        if (!saveButton.disabled && !document.getElementById("profilePage").classList.contains("hidden")) {
            if (editor.open) editor.close();
            loadProfilePage();
        }
    } else {
        if (selectedUsername === oldName) {
            selectedUsername = newName;
            document.getElementById("activePerson").textContent = newName;
            loadMessageHistory(newName);
        }
        const items = getSavedNotifications();
        if (items.some(item => item.sender === oldName)) {
            saveNotifications(items.map(item => item.sender === oldName ? {...item, sender:newName} : item));
            document.getElementById("messagePopup")?.remove();
        }
    }
    chatsRequest = null;
    refreshChatPhotos();
    renderNotifications();
    loadUsers();
    if (!document.getElementById("contactsPage").classList.contains("hidden")) loadContacts();
    else refreshPrivacy().catch(() => {});
}

async function loadProfilePage(silent = false) {
    if (!currentUsername) return;
    const request = ++profileVersion;
    editButton.disabled = true;
    try {
        const response = await fetch(API_URL + "/profile/" + encodeURIComponent(currentUsername), {headers:authHeaders()});
        if (!response.ok) throw new Error();
        const user = await response.json();
        if (request === profileVersion) showProfile(user);
    } catch {
        if (!silent && request === profileVersion) toast("Profile unavailable. Reopen Profile or log in again.");
    }
}
editButton.addEventListener("click", () => {
    if (!savedProfile || savedProfile.username !== currentUsername) return;
    for (const [key,id] of Object.entries(editFields)) {
        document.getElementById(id).value = savedProfile[key] ?? "";
    }
    profileError.textContent = "";
    editor.showModal();
    editor.scrollTop = 0;
});
cancelEdit.addEventListener("click", () => editor.close());
editor.addEventListener("cancel", event => { if (saveButton.disabled) event.preventDefault(); });
document.getElementById("editDetails").addEventListener("submit", async event => {
    event.preventDefault();
    if (!currentUsername || saveButton.disabled || !editor.open) return;
    const fields = {};
    for (const [key,id] of Object.entries(editFields)) fields[key] = document.getElementById(id).value.trim();
    const version = sessionVersion;
    const original = currentUsername;
    profileError.textContent = "";
    saveButton.disabled = cancelEdit.disabled = true;
    saveButton.textContent = "Saving…";
    try {
        const response = await fetch(API_URL + "/profile/" + encodeURIComponent(original), {
            method:"PUT", headers:{...authHeaders(),"Content-Type":"application/json"}, body:JSON.stringify(fields)
        });
        const user = await response.json();
        if (version !== sessionVersion) return;
        if (!response.ok) {
            profileError.textContent = errorText(user, "Unable to save profile.");
            return;
        }
        profileVersion++;
        if (currentUsername !== user.username) handleRename(currentUsername, user.username);
        showProfile(user);
        editor.close();
        toast("Profile saved.");
    } catch {
        if (version === sessionVersion) profileError.textContent = "Could not confirm the save. Reopen Profile to check.";
    } finally {
        saveButton.disabled = cancelEdit.disabled = false;
        saveButton.textContent = "Save Changes";
    }
});
function drawAvatar(el, url, username) {
    if (!el) return;
    el.textContent = (username || "?").charAt(0).toUpperCase();
    if (!url?.startsWith("data:image/png;base64,")) return;
    const img = document.createElement("img");
    img.className = "avatar-photo";
    img.alt = username;
    img.src = url;
    el.replaceChildren(img);
}
function syncPhoto() {
    const url = savedProfile?.profile_picture;
    drawAvatar(document.getElementById("profileAvatar"), url, currentUsername);
    drawAvatar(document.querySelector(".dash-user .avatar"), url, currentUsername);
}

const photoEditor = (() => {
    const byId = id => document.getElementById(id);
    const dialog = byId("photoDialog"), picker = byId("photoFile");
    const canvas = byId("photoCrop"), zoom = byId("photoZoom");
    const save = byId("photoSave"), remove = byId("removePhoto");
    const status = byId("photoStatus"), choose = byId("choosePhoto");
    const current = byId("photoCurrent");
    let image = null, x = 0, y = 0, drag = null, mode = "", revision = 0, busy = false;
    function reset() {
        revision++;
        image = drag = null;
        choose.textContent = "Choose photo";
        picker.value = "";
        mode = "";
        status.textContent = "";
        canvas.hidden = byId("photoAdjust").hidden = true;
        current.hidden = false;
        current.replaceChildren();
        byId("photoName").textContent = "";
        if (canvas.getContext) canvas.getContext("2d")?.clearRect(0,0,256,256);
        pending(false);
    }
    function pending(value) {
        busy = value;
        for (const btn of [picker,remove,zoom,byId("photoClose"),byId("photoCancel")]) btn.disabled = value;
        save.disabled = value || !mode;
        save.textContent = value ? "Saving…" : mode === "remove" ? "Confirm removal" : "Save photo";
    }
    function close() {
        reset();
        if (dialog.open) dialog.close();
    }
    function open() {
        if (!savedProfile || savedProfile.username !== currentUsername) return toast("Please wait for your profile to load.");
        reset();
        byId("photoName").textContent = currentUsername;
        drawAvatar(current, savedProfile.profile_picture, currentUsername);
        remove.hidden = !savedProfile.profile_picture;
        dialog.showModal();
        dialog.scrollTop = 0;
    }
    function paint() {
        if (!image) return;
        const k = 256 * Number(zoom.value) / Math.min(image.naturalWidth, image.naturalHeight);
        const w = image.naturalWidth*k, h = image.naturalHeight*k;
        const limit = (n, size) => Math.min((size-256)/2, Math.max((256-size)/2,n));
        x = limit(x,w); y = limit(y,h);
        const ctx = canvas.getContext("2d");
        ctx.fillStyle = "#ffffff";
        ctx.fillRect(0,0,256,256);
        ctx.imageSmoothingQuality = "high";
        ctx.drawImage(image,128-w/2+x,128-h/2+y,w,h);
    }
    function readData(file) {
        return new Promise((resolve, reject) => {
            const reader = new FileReader();
            reader.onload = () => resolve(reader.result);
            reader.onerror = reader.onabort = () => reject(new Error("File unavailable"));
            reader.readAsDataURL(file);
        });
    }
    function readImage(url) {
        return new Promise((resolve, reject) => {
            const next = new Image();
            const timeout = setTimeout(() => finish(false), 15000);
            function finish(ok) {
                clearTimeout(timeout);
                next.onload = next.onerror = null;
                if (ok && next.naturalWidth && next.naturalHeight) resolve(next);
                else reject(new Error("Image unavailable"));
            }
            next.onload = () => finish(true);
            next.onerror = () => finish(false);
            next.src = url;
        });
    }
    async function previewSelection() {
        const file = picker.files?.[0];
        if (!file || busy || !dialog.open) return;
        const ticket = ++revision;
        const valid = () => ticket === revision && dialog.open;
        let src;
        save.disabled = true;
        mode = "";
        choose.textContent = "Choose another";
        status.textContent = "Preparing preview…";
        dialog.scrollTop = 0;
        try {
            if (file.size > 25*1024*1024 || !file.size ||
                /svg|video|audio/i.test(file.type) || /\.svgz?$/i.test(file.name || "")) {
                status.textContent = "Select a photo up to 25 MB. Try a JPG or PNG.";
                return;
            }
            let next;
            try {
                src = URL.createObjectURL(file);
                next = await readImage(src);
            } catch {
                if (!valid()) return;
                next = await readImage(await readData(file));
            }
            if (!valid()) return;
            image = next;
            x = y = 0;
            zoom.value = "1";
            current.hidden = true;
            canvas.hidden = byId("photoAdjust").hidden = false;
            paint();
            remove.hidden = !savedProfile.profile_picture;
            mode = "save";
            status.textContent = "Preview ready. Tap Save photo.";
        } catch {
            if (valid()) status.textContent = "Could not open this photo. Try a JPG, PNG or a screenshot from Photos.";
        } finally {
            if (valid()) {
                picker.value = "";
                if (!mode) {
                    image = null;
                    current.hidden = false;
                    canvas.hidden = byId("photoAdjust").hidden = true;
                    drawAvatar(current, savedProfile.profile_picture, currentUsername);
                    remove.hidden = !savedProfile.profile_picture;
                }
                pending(false);
            }
            if (src) URL.revokeObjectURL(src);
        }
    }
    picker.addEventListener("change", previewSelection);
    zoom.addEventListener("input", paint);
    canvas.addEventListener("pointerdown", e => {
        if (busy || !image) return;
        canvas.setPointerCapture(e.pointerId);
        drag = {id:e.pointerId, left:e.clientX, top:e.clientY, x, y};
    });
    canvas.addEventListener("pointermove", e => {
        if (busy || !drag || drag.id !== e.pointerId) return;
        const factor = 256/canvas.getBoundingClientRect().width;
        x = drag.x + factor*(e.clientX-drag.left);
        y = drag.y + factor*(e.clientY-drag.top);
        paint();
    });
    canvas.addEventListener("lostpointercapture", () => drag = null);
    canvas.addEventListener("keydown", e => {
        if (busy || !e.key.startsWith("Arrow")) return;
        e.preventDefault();
        x += e.key==="ArrowLeft" ? -5 : e.key==="ArrowRight" ? 5 : 0;
        y += e.key==="ArrowUp" ? -5 : e.key==="ArrowDown" ? 5 : 0;
        paint();
    });
    remove.addEventListener("click", () => {
        revision++;
        mode = "remove";
        canvas.hidden = byId("photoAdjust").hidden = remove.hidden = true;
        current.hidden = false;
        drawAvatar(current,null,currentUsername);
        status.textContent = "Your initial will replace your photo.";
        pending(false);
    });
    save.addEventListener("click", async () => {
        if (busy || !mode || !currentUsername) return;
        const ticket = ++revision, owner = currentUsername;
        pending(true);
        status.textContent = "";
        try {
            const options = {method:"DELETE", headers:authHeaders()};
            if (mode === "save") {
                options.method = "PUT";
                options.headers["Content-Type"] = "application/octet-stream";
                options.body = canvas.getContext("2d").getImageData(0,0,256,256).data.buffer;
            }
            const res = await fetch(API_URL + "/avatar/" + encodeURIComponent(owner), options);
            const data = await res.json();
            if (ticket !== revision || currentUsername !== owner) return;
            if (!res.ok) throw new Error();
            savedProfile.profile_picture = data.profile_picture;
            syncPhoto();
            const message = mode === "remove" ? "Photo removed." : "Profile photo saved.";
            close();
            toast(message);
        } catch {
            if (ticket === revision) status.textContent = "Could not save photo. Please try again.";
        } finally { if (ticket === revision) pending(false); }
    });
    byId("avatarEdit").addEventListener("click", open);
    byId("changePhoto").addEventListener("click", open);
    byId("photoCancel").addEventListener("click", close);
    byId("photoClose").addEventListener("click", close);
    dialog.addEventListener("cancel", e => {e.preventDefault(); if (!busy) close();});
    return { close };
})();

// Message alerts are independent of the saved notification history.
const popupSwitch = document.getElementById("messageAlerts");
const soundSwitch = document.getElementById("messageSound");
const testButton = document.getElementById("testMessageSound");
const soundHint = document.getElementById("soundHint");
let audioContext = null;
let alerts = {popup:true, sound:true};

function alertKey(username) {
    return "cipherchat-alerts-" + username;
}
function showAlertSettings() {
    for (const [btn, on] of [[popupSwitch,alerts.popup],[soundSwitch,alerts.sound]]) {
        btn.classList.toggle("active", on);
        btn.setAttribute("aria-checked", String(on));
    }
    if (!alerts.popup) {
        clearTimeout(messagePopupTimer);
        document.getElementById("messagePopup")?.remove();
    }
    testButton.disabled = !alerts.sound;
    soundHint.textContent = alerts.sound ? "Play a sound for incoming messages" : "Message sound is off";
}
function loadAlertSettings() {
    let prefs;
    try { prefs = JSON.parse(localStorage.getItem(alertKey(currentUsername))); } catch {}
    alerts = {popup:prefs?.popup !== false, sound:prefs?.sound !== false};
    showAlertSettings();
}
function persistAlerts() {
    try { localStorage.setItem(alertKey(currentUsername),JSON.stringify(alerts)); }
    catch { toast("Settings could not be saved on this device."); }
}
function startAudio() {
    const Audio = window.AudioContext || window.webkitAudioContext;
    if (!Audio) return null;
    try {
        if (!audioContext || audioContext.state === "closed") audioContext = new Audio();
        if (audioContext.state !== "running") audioContext.resume().catch(() => {});
        return audioContext;
    } catch { return null; }
}
function unlockAudio() {
    if (currentUsername && alerts.sound && audioContext?.state !== "running") startAudio();
}
for (const event of ["touchend","pointerup","keydown","click"]) {
    document.addEventListener(event, unlockAudio, true);
}
// A short synthesized notification ping. No external files or network requests.
async function messagePing(test = false) {
    if (!currentUsername || !alerts.sound) return;
    const version = sessionVersion;
    try {
        const ctx = test ? startAudio() : audioContext;
        if (ctx && ctx.state !== "running") {
            await Promise.race([ctx.resume(),new Promise(resolve => setTimeout(resolve,450))]);
        }
        if (version !== sessionVersion || !alerts.sound) return;
        if (!ctx || ctx.state !== "running") throw new Error();
        const now = ctx.currentTime;
        const tone = ctx.createOscillator();
        const volume = ctx.createGain();
        tone.type = "sine";
        tone.frequency.setValueAtTime(880,now);
        tone.frequency.exponentialRampToValueAtTime(1180,now+0.055);
        volume.gain.setValueAtTime(0.0001,now);
        volume.gain.exponentialRampToValueAtTime(0.21,now+0.012);
        volume.gain.exponentialRampToValueAtTime(0.0001,now+0.36);
        tone.connect(volume);
        volume.connect(ctx.destination);
        tone.onended = () => { tone.disconnect(); volume.disconnect(); };
        tone.start(now);
        tone.stop(now+0.38);
        soundHint.textContent = "Play a sound for incoming messages";
    } catch {
        if (version !== sessionVersion) return;
        soundHint.textContent = "Tap Test sound to enable audio on this device.";
        if (test) toast("Audio unavailable. Check browser sound permissions.");
    }
}
popupSwitch.addEventListener("click", () => {
    alerts.popup = !alerts.popup;
    persistAlerts();
    showAlertSettings();
});
soundSwitch.addEventListener("click", () => {
    alerts.sound = !alerts.sound;
    persistAlerts();
    showAlertSettings();
    if (alerts.sound) messagePing(true);
});
testButton.addEventListener("click", () => messagePing(true));
window.addEventListener("storage", event => {
    if (currentUsername && event.key === alertKey(currentUsername)) loadAlertSettings();
});

document.getElementById("addContactBtn").addEventListener("click", async () => {
    if (!currentUsername) return;
    const contact = prompt("Enter username to add:")?.trim();
    if (!contact) return;
    const version = sessionVersion;
    const params = new URLSearchParams({ username: currentUsername, contact_username: contact });
    try {
        const response = await fetch(API_URL + "/contacts?" + params, { method: "POST", headers:authHeaders() });
        const data = await response.json();
        if (version !== sessionVersion) return;
        if (!response.ok) return toast(errorText(data, "Unable to add contact"));
        toast(contact + " added successfully!");
        await loadContacts();
    } catch {
        if (version === sessionVersion) toast("Unable to add contact");
    }
});

// Registration, normal login and session restore share the same initialization.
function updateBottomNavVisibility() {
    body.classList.toggle("logged-in", Boolean(currentUsername));
    body.classList.toggle("logged-out", !currentUsername);
}

function startSession(username, page = "dashboard") {
    sessionVersion++;
    currentUsername = username;
    loadAlertSettings();
    sessionStorage.setItem("cipherchat-username", currentUsername);
    updateBottomNavVisibility();
    updateUserUI(username);
    renderNotifications();
    showAppPage(appPages.includes(page) ? page : "dashboard");
    if (page !== "profile") loadProfilePage(true);
    refreshChatPhotos();
    connectWebSocket();
    loadUsers();
}

async function login(username, password, afterRegister = false) {
    const version = sessionVersion;
    const loginButton = document.getElementById("loginSubmit");
    startAudio();
    loginButton.disabled = true;
    let result;
    try {
        result = await postJSON("/login", { username, password });
    } catch {
        if (!afterRegister) return toast("Cannot connect to CipherChat server.");
    } finally {
        loginButton.disabled = false;
    }
    if (version !== sessionVersion) return;
    if (!result?.ok || !result.data?.username) {
        if (!afterRegister) return toast(errorText(result?.data, "Login failed."));
        showAppPage("home");
        document.getElementById("loginUsername").value = username;
        loginModal.classList.add("open");
        return toast("Account created. Please login.");
    }
    document.getElementById("loginPassword").value = "";
    if (!result.data.token) return toast("Please start the updated backend.");
    sessionStorage.setItem("cipherchat-token", result.data.token);
    startSession(result.data.username);
    toast(afterRegister ? "Account created successfully!" : "Login successful!");
}

document.getElementById("loginSubmit").addEventListener("click", () => {
    const username = document.getElementById("loginUsername").value.trim();
    const password = document.getElementById("loginPassword").value;
    if (!username || !password) return toast("Enter username and password.");
    login(username, password);
});

document.getElementById("registerForm").addEventListener("submit", async event => {
    event.preventDefault();
    const form = event.currentTarget;
    const submit = form.querySelector('button[type="submit"]');
    if (submit.disabled) return;
    const username = document.getElementById("registerUsername").value.trim();
    const email = document.getElementById("registerEmail").value.trim().toLowerCase();
    const phone = document.getElementById("registerPhone").value.trim();
    const password = document.getElementById("registerPassword").value;
    const confirmPassword = document.getElementById("confirmPassword").value;
    if (!username) return toast("Enter username.");
    if (password !== confirmPassword) return toast("Passwords do not match.");

    submit.disabled = true;
    try {
        const { ok, data } = await postJSON("/register", { username, email, phone, password });
        if (!ok) return toast(errorText(data, "Registration failed."));
        form.reset();
        await login(username, password, true);
    } catch {
        toast("Cannot connect to CipherChat server.");
    } finally {
        submit.disabled = false;
    }
});

function logout() {
    recentPreviews.clear();
    livePresence.clear();
    if (audioContext) {
        audioContext.close().catch(() => {});
        audioContext = null;
    }
    photoRequest++;
    chatPhotos.clear();
    photoEditor.close();
    document.getElementById("changePhoto").disabled = document.getElementById("avatarEdit").disabled = true;
    document.querySelector(".dash-user .avatar")?.replaceChildren();
    savedProfile = null;
    document.getElementById("editDetails").reset();
    document.getElementById("aboutText").textContent = "";
    if (currentUsername) fetch(API_URL + "/session/" + encodeURIComponent(currentUsername),
        {method:"DELETE",headers:authHeaders()}).catch(() => {});
    sessionStorage.removeItem("cipherchat-token");
    privacyVersion++;
    hiddenNames.clear();
    blockedNames.clear();
    renderBlocked();
    sessionVersion++;
    profileVersion++;
    chatListVersion++;
    contactsVersion++;
    currentUsername = null;
    sessionStorage.removeItem("cipherchat-username");
    sessionStorage.removeItem("cipherchat-current-page");
    clearTimeout(reconnectTimer);
    clearTimeout(messagePopupTimer);
    const previousSocket = socket;
    socket = null;
    previousSocket?.close();
    chatsRequest = null;
    document.getElementById("messagePopup")?.remove();
    for (const id of ["loginUsername", "loginPassword", "newChatUsername", "modalNewChatPassword",
                      "messageInput", "chatSearch", "contactSearch"]) {
        document.getElementById(id).value = "";
    }
    for (const id of ["profileName", "profileUsername", "profileEmail", "profilePhone",
                      "profileAvatar", "dashConversationList", "onlineContacts", "offlineContacts"]) {
        document.getElementById(id).replaceChildren();
    }
    document.getElementById("onlineCount").textContent = "0";
    document.getElementById("offlineCount").textContent = "0";
    updateBottomNavVisibility();
    renderNotifications();
    showAppPage("home");
    toast("Logged out successfully.");
}
document.querySelector(".danger-group .setting-link.danger").addEventListener("click", logout);
document.getElementById("logoutMenuBtn").addEventListener("click", () => {
    if (confirm("Are you sure you want to logout?")) logout();
});

/* User dropdown */
const userMenuToggle = document.getElementById("userMenuToggle");

userMenuToggle?.addEventListener("click", (e) => {
    e.stopPropagation();
    userDropdown?.classList.toggle("open");
});

document.addEventListener("click", (e) => {
    if (!e.target.closest(".dash-user")) {
        userDropdown?.classList.remove("open");
    }
});

/* Settings shortcut */
document.getElementById("openSettingsBtn")?.addEventListener("click", () => {
    userDropdown?.classList.remove("open");
    showAppPage("settings");
});

// Preserve messages that arrive while older history is still loading.
function appendLiveMessage(message) {
    if (historyRequest) historyRequest.pending.push(message);
    displayMessage(message);
    messageArea.scrollTop = messageArea.scrollHeight;
}

document.getElementById("messageForm").addEventListener("submit", event => {
    event.preventDefault();
    const input = document.getElementById("messageInput");
    const content = input.value.trim();
    const receiver = selectedUsername;
    if (!content) return;
    if (!receiver) return toast("Select a conversation first.");
    if (blockedNames.has(receiver)) return toast("Unblock this person before messaging.");
    if (socket?.readyState !== WebSocket.OPEN) {
        connectWebSocket();
        return toast("Connecting to chat...");
    }
    try {
        socket.send(JSON.stringify({ receiver, content }));
    } catch {
        return toast("Unable to send message.");
    }
    input.value = "";
});

async function loadMessageHistory(otherUsername) {
    const request = { pending: [] };
    historyRequest = request;
    try {
        const response = await fetch(
            `${API_URL}/messages/${encodeURIComponent(currentUsername)}/${encodeURIComponent(otherUsername)}`
        );

        if (!response.ok) {
            throw new Error("Failed to load messages");
        }

        const messages = await response.json();

        if (historyRequest !== request) return;
        const ids = new Set(messages.map(message => message.id).filter(id => id != null));
        messageArea.replaceChildren();
        messages.forEach(displayMessage);
        for (const message of request.pending) {
            if (message.id == null || !ids.has(message.id)) displayMessage(message);
        }
        messageArea.scrollTop = messageArea.scrollHeight;
    } catch {
        if (historyRequest === request) toast("Unable to load chat history.");
    } finally {
        if (historyRequest === request) historyRequest = null;
    }
}

// Match emoji sequences, including skin tones, joined families, flags and keycaps.
// Ordinary numbers, # and * only count when followed by the keycap mark.
const emojiOnlyPattern = /^(?:(?:[0-9#*]\uFE0F?\u20E3|\p{Regional_Indicator}{2}|(?=\p{Emoji})\p{Extended_Pictographic}\uFE0F?\p{Emoji_Modifier}?(?:\u200D(?=\p{Emoji})\p{Extended_Pictographic}\uFE0F?\p{Emoji_Modifier}?)*(?:[\u{E0020}-\u{E007E}]+\u{E007F})?)\s*)+$/u;

function displayMessage(message) {
    const isMine = message.sender === currentUsername;

    const row = document.createElement("div");
    row.className = `message-row ${isMine ? "right" : "left"}`;

    const emojiText = String(message.content ?? "").replace(/[\u200B\u200E\u200F\uFEFF]/g, "").trim();
    if (emojiOnlyPattern.test(emojiText)) {
        const icon = document.createElement("span");
        icon.className = "emoji-only";
        icon.textContent = emojiText;
        row.appendChild(icon);
        messageArea.appendChild(row);
        return;
    }

    const bubble = document.createElement("div");
    bubble.className = `message ${isMine ? "outgoing" : "incoming"}`;

    bubble.textContent = message.content;

    const time = document.createElement("small");

    time.textContent = formatTime(message.created_at);
    bubble.appendChild(time);
    row.appendChild(bubble);
    messageArea.appendChild(row);
}
if (window.location?.search === "?emoji=2" && emojiOnlyPattern.test("😁") && emojiOnlyPattern.test("🤣")) {
    toast("Emoji v2 ready");
}

if (currentUsername && !sessionStorage.getItem("cipherchat-token")) {
    currentUsername = null;
    sessionStorage.removeItem("cipherchat-username");
    toast("Please log in again after the update.");
}
if (currentUsername) {
    startSession(currentUsername, sessionStorage.getItem("cipherchat-current-page"));
} else {
    updateBottomNavVisibility();
    renderNotifications();
}
