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

    connection.onmessage = event => {
        if (socket !== connection || !currentUsername) return;
        let message;
        try {
            message = JSON.parse(event.data);
        } catch {
            return;
        }
        if (!message || typeof message.sender !== "string" ||
            typeof message.content !== "string") return;
        // The sender already sees the local copy immediately after sending.
        if (message.sender === currentUsername) return;
        if (message.receiver && message.receiver !== currentUsername) return;
        const viewingChat = message.sender === selectedUsername &&
            !dashboardPage.classList.contains("hidden");
        if (viewingChat) appendLiveMessage(message);
        addNotification(message);
        if (!viewingChat) showMessagePopup(message);
    };
    connection.onclose = () => {
        if (socket !== connection) return;
        socket = null;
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
        .querySelectorAll(".dash-nav[data-dash='notifications'] em")
        .forEach(badge => {
            badge.textContent = unreadCount;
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
    const request = fetch(API_URL + "/chats/" + encodeURIComponent(currentUsername))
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

function makePersonButton(user, isContact) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = isContact ? "contact-card" : "dash-conversation";
    button.dataset[isContact ? "contact" : "name"] = user.username;

    const avatar = document.createElement("div");
    avatar.className = "avatar green";
    avatar.textContent = user.username.charAt(0).toUpperCase();
    const info = document.createElement("div");
    const name = document.createElement("b");
    name.textContent = user.username;
    const status = document.createElement("small");
    status.textContent = (isContact ? "" : "● ") + (user.is_online ? "Online" : "Offline");
    info.append(name, status);
    button.append(avatar, info);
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
function filterContacts() { filterPeople(contactSearch, ".contact-card", "contact"); }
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

        for (const chat of chats) {
            const button = makePersonButton({
                username: chat.other_user, is_online: chat.is_online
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
async function savedContacts(username) {
    const response = await fetch(API_URL + "/contacts/" + encodeURIComponent(username));
    if (response.status === 404 || response.status === 405) return [];
    if (!response.ok) throw new Error("Could not load saved contacts");
    const data = await response.json();
    return Array.isArray(data) ? data : (data.contacts || []);
}

async function loadContacts() {
    if (!currentUsername) return;
    const request = ++contactsVersion;
    const results = await Promise.allSettled([getChats(), savedContacts(currentUsername)]);
    if (request !== contactsVersion) return;
    const [chats, saved] = results;
    const people = new Map();
    function add(username, online) {
        if (!username || username === currentUsername) return;
        people.set(username, { username, is_online: online ?? people.get(username)?.is_online });
    }
    for (const chat of chats.value || []) add(chat.other_user, chat.is_online);
    for (const user of saved.value || []) add(user.username || user.contact_username, user.is_online);
    for (const group of ["online", "offline"]) {
        const list = document.getElementById(group + "Contacts");
        list.replaceChildren();
        for (const user of people.values()) {
            if (Boolean(user.is_online) === (group === "online")) {
                list.appendChild(makePersonButton(user, true));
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

function resetConversation() {
    historyRequest = null;
    selectedUsername = null;
    document.querySelector(".dashboard-content").classList.remove("mobile-chat-open");
    document.getElementById("conversationContent").classList.add("hidden");
    document.getElementById("chatWelcome").classList.remove("hidden");
    document.querySelectorAll(".dash-conversation.active").forEach(item => item.classList.remove("active"));
    messageArea.replaceChildren();
    document.getElementById("activePerson").textContent = "";
}

function openConversation(username, button) {
    if (!currentUsername) return;
    resetConversation();
    button.classList.add("active");
    selectedUsername = username;
    document.getElementById("chatWelcome").classList.add("hidden");
    document.getElementById("conversationContent").classList.remove("hidden");
    document.getElementById("activePerson").textContent = username;
    // CSS applies the single-panel layout only at mobile and tablet widths.
    document.querySelector(".dashboard-content").classList.add("mobile-chat-open");
    loadMessageHistory(username);
    connectWebSocket();
}
document.querySelector(".mobile-back").addEventListener("click", resetConversation);

// One navigation path for the desktop sidebar and the mobile tab bar.
function showAppPage(page) {
    if (page === "chats") page = "dashboard";
    if (!["home", "register", ...appPages].includes(page)) page = "dashboard";
    if (!currentUsername && appPages.includes(page)) page = "home";
    const inApp = appPages.includes(page);
    const isHome = page === "home";
    if (inApp) sessionStorage.setItem("cipherchat-current-page", page);

    body.classList.toggle("in-app", inApp);
    body.classList.toggle("on-dashboard", page === "dashboard");
    homePage.classList.toggle("hidden", !isHome);
    siteHeader.classList.toggle("hidden", !isHome);
    for (const name of [...appPages, "register"]) {
        document.getElementById(name + "Page").classList.toggle("hidden", name !== page);
    }
    document.querySelectorAll("[data-dash], [data-app-page]").forEach(button => {
        const destination = button.dataset.dash || button.dataset.appPage;
        button.classList.toggle("active", destination === page);
    });

    resetConversation();
    sidebar.classList.remove("open");
    userDropdown.classList.remove("open");
    mobileMenu.classList.remove("open");
    loginModal.classList.remove("open");
    newChatModal.classList.remove("open");
    if (page === "profile") loadProfilePage();
    if (page === "contacts") loadContacts();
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

// Load the profile once. Ignore stale results after a new request or logout.
async function loadProfilePage() {
    if (!currentUsername) return;
    const request = ++profileVersion;
    try {
        const response = await fetch(
            `${API_URL}/profile/${encodeURIComponent(currentUsername)}`
        );

        if (!response.ok) {
            throw new Error("Unable to load profile.");
        }

        const user = await response.json();

        if (request !== profileVersion) return;

        document.getElementById("profileName").textContent =
            user.username || "-";

        document.getElementById("profileUsername").textContent =
            user.username || "-";

        document.getElementById("profileEmail").textContent =
            user.email || "-";

        document.getElementById("profilePhone").textContent =
            user.phone || "-";

        document.getElementById("aboutText").value =
            user.about || "";

        document.getElementById("profileAvatar").textContent =
            (user.username || "?").charAt(0).toUpperCase();

    } catch (error) {
        if (request !== profileVersion) return;
        console.error("Profile loading error:", error);
        toast("Failed to load profile.");
    }
}
document.getElementById("editProfileBtn")?.addEventListener("click", () => {
    document.getElementById("aboutText")?.focus();
    toast("Profile editing enabled.");
});
document.getElementById("saveProfileBtn")?.addEventListener("click", () => {
    toast("Profile changes saved (frontend demo).");
});
document.getElementById("avatarEdit")?.addEventListener("click", () => {
    toast("Avatar upload can be connected to your backend later.");
});

document.querySelectorAll(".switch:not(#settingsTheme)").forEach(sw => {
    sw.addEventListener("click", () => sw.classList.toggle("active"));
});

document.getElementById("addContactBtn").addEventListener("click", async () => {
    if (!currentUsername) return;
    const contact = prompt("Enter username to add:")?.trim();
    if (!contact) return;
    const version = sessionVersion;
    const params = new URLSearchParams({ username: currentUsername, contact_username: contact });
    try {
        const response = await fetch(API_URL + "/contacts?" + params, { method: "POST" });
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
    sessionStorage.setItem("cipherchat-username", currentUsername);
    updateBottomNavVisibility();
    updateUserUI(username);
    renderNotifications();
    showAppPage(appPages.includes(page) ? page : "dashboard");
    connectWebSocket();
    loadUsers();
}

async function login(username, password, afterRegister = false) {
    const version = sessionVersion;
    const loginButton = document.getElementById("loginSubmit");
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
                      "messageInput", "aboutText", "chatSearch", "contactSearch"]) {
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
    if (socket?.readyState !== WebSocket.OPEN) {
        connectWebSocket();
        return toast("Connecting to chat...");
    }
    try {
        socket.send(JSON.stringify({ receiver, content }));
    } catch {
        return toast("Unable to send message.");
    }
    appendLiveMessage({ sender: currentUsername, receiver, content, created_at: new Date().toISOString() });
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

function displayMessage(message) {
    const isMine = message.sender === currentUsername;

    const row = document.createElement("div");
    row.className = `message-row ${isMine ? "right" : "left"}`;

    const bubble = document.createElement("div");
    bubble.className = `message ${isMine ? "outgoing" : "incoming"}`;

    bubble.textContent = message.content;

    const time = document.createElement("small");

    time.textContent = formatTime(message.created_at);
    bubble.appendChild(time);
    row.appendChild(bubble);
    messageArea.appendChild(row);
}

if (currentUsername) {
    startSession(currentUsername, sessionStorage.getItem("cipherchat-current-page"));
} else {
    updateBottomNavVisibility();
    renderNotifications();
}
