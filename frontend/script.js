const body = document.body;
const homePage = document.getElementById("homePage");
const dashboardPage = document.getElementById("dashboardPage");
const mobileMenu = document.getElementById("mobileMenu");
const toastEl = document.getElementById("toast");
const siteHeader = document.getElementById("siteHeader");
const API_URL = `http://${window.location.hostname}:8000`;
let socket = null;
let currentUsername = sessionStorage.getItem("cipherchat-username");
function connectWebSocket() {

    if (!currentUsername) {
        console.log("No logged-in user.");
        return;
    }

    if (socket && socket.readyState === WebSocket.OPEN) {
        console.log("WebSocket already connected.");
        return;
    }

    socket = new WebSocket(
    `ws://${window.location.hostname}:8000/ws/${encodeURIComponent(currentUsername)}`
);

    socket.onopen = () => {
        console.log("WebSocket connected as:", currentUsername);
    };

    socket.onmessage = (event) => {

        const message = JSON.parse(event.data);

        console.log("LIVE MESSAGE RECEIVED:", message);

	const activePerson = selectedUsername;

const isCurrentChat =
    (message.sender === currentUsername &&
     message.receiver === activePerson) ||
    (message.sender === activePerson &&
     message.receiver === currentUsername);
if (isCurrentChat) {

    console.log("Displaying live message:", message);

    displayMessage(message);

    const messageArea =
        document.getElementById("messageArea");

    if (messageArea) {
        messageArea.scrollTop =
            messageArea.scrollHeight;
    }
}
/*
         * If message is from another user,
         * create notification.
         */
	if (message.sender !== currentUsername) {
    console.log("Creating notification from:", message.sender);

    addNotification(message);

    // Show popup only if this sender's chat is not currently open
    if (message.sender !== selectedUsername) {
        showMessagePopup(message);
    }
}
    };

    socket.onclose = () => {

        console.log("WebSocket disconnected.");

        /*
         * Reconnect after 2 seconds
         */
        setTimeout(() => {

            if (currentUsername) {
                console.log("Reconnecting WebSocket...");
                connectWebSocket();
            }

        }, 2000);
    };

    socket.onerror = (error) => {
        console.error("WebSocket error:", error);
    };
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
if (profileUsername) {
    profileUsername.textContent = "@" + username;
}
 
  const profileAvatar = document.querySelector(".profile-avatar");
  if (profileAvatar) profileAvatar.textContent = username.charAt(0).toUpperCase();
}
const NOTIFICATION_STORAGE_KEY = `cipherchat-notifications-${currentUsername}`;

function getSavedNotifications() {
    try {
        return JSON.parse(localStorage.getItem(NOTIFICATION_STORAGE_KEY)) || [];
    } catch {
        return [];
    }
}

function saveNotifications(notifications) {
    localStorage.setItem(
        NOTIFICATION_STORAGE_KEY,
        JSON.stringify(notifications)
    );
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

    notificationList.innerHTML = "";

    if (notifications.length === 0) {
        notificationList.innerHTML = `
            <div class="notification-empty" id="notificationEmpty">
                <div style="font-size:40px;">🔔</div>
                <h3>No new notifications</h3>
                <p>New messages will appear here.</p>
            </div>
        `;
        updateNotificationCount();
        return;
    }

    notifications.forEach(message => {
        const notification = document.createElement("div");
        notification.className = "notification-item";

        if (!message.read) {
            notification.classList.add("unread");
        }

        const date = new Date(message.created_at);
        const time = date.toLocaleTimeString([], {
            hour: "2-digit",
            minute: "2-digit"
        });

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
        timestamp.textContent = time;

        content.append(username, text, timestamp);
        notification.append(avatar, content);

        notification.addEventListener("click", () => {
            showAppPage("dashboard");

            const target = [...document.querySelectorAll(".dash-conversation")]
                .find(x => x.dataset.name === message.sender);

            if (target) {
                target.click();
            }

            // Mark this notification as read
            const updated = getSavedNotifications().map(item =>
                item.id === message.id ? { ...item, read: true } : item
            );

            saveNotifications(updated);
            renderNotifications();
        });

        notificationList.appendChild(notification);
    });

    updateNotificationCount();
}
/* ================= INSTANT MESSAGE POPUP ================= */

let messagePopupTimer = null;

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
    }

    popup.querySelector(".message-popup-avatar").textContent =
        message.sender.charAt(0).toUpperCase();

    popup.querySelector(".message-popup-sender").textContent =
        message.sender;

    popup.querySelector(".message-popup-text").textContent =
        message.content;

    popup.onclick = () => {
        popup.classList.remove("show");

        showAppPage("dashboard");

        const target = [...document.querySelectorAll(".dash-conversation")]
            .find(x => x.dataset.name === message.sender);

        if (target) target.click();
    };

    clearTimeout(messagePopupTimer);

    popup.classList.remove("show");

    requestAnimationFrame(() => {
        popup.classList.add("show");
    });

    messagePopupTimer = setTimeout(() => {
        popup.classList.remove("show");
    }, 2000);
}

function updateNotificationCount() {
    const unreadCount = getSavedNotifications()
        .filter(notification => !notification.read).length;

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

// Load saved notifications on startup
renderNotifications();
function toast(message) {
  toastEl.textContent = message;
  toastEl.classList.add("show");
  clearTimeout(window.toastTimer);
  window.toastTimer = setTimeout(() => toastEl.classList.remove("show"), 2200);
}
async function loadUsers() {

    if (!currentUsername) {
        return;
    }

    const list =
        document.getElementById("dashConversationList");

    if (!list) {
        return;
    }

    try {

        // Get only chats that this user has access to
        const response = await fetch(
            `${API_URL}/chats/${encodeURIComponent(currentUsername)}`
        );

        if (!response.ok) {
            throw new Error("Failed to load chats");
        }

        const chats = await response.json();

        list.innerHTML = "";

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


        chats.forEach(chat => {

            const button =
                document.createElement("button");

            button.type = "button";
            button.className = "dash-conversation";

            button.dataset.name =
                chat.other_user;

            const firstLetter =
                chat.other_user
                    .charAt(0)
                    .toUpperCase();

            const status =
                chat.is_online
                    ? "● Online"
                    : "● Offline";


            button.innerHTML = `
                <div class="avatar green">
                    ${firstLetter}
                </div>

                <div>
                    <b>${chat.other_user}</b>
                    <small>${status}</small>
                </div>
            `;


            button.addEventListener("click", () => {

                openConversation(
                    chat.other_user,
                    button
                );

            });


            list.appendChild(button);

        });

    } catch (error) {

        console.error(
            "Error loading chats:",
            error
        );

        list.innerHTML = `
            <div style="padding:20px; text-align:center;">
                <p>Unable to load chats.</p>
            </div>
        `;

        toast("Unable to load chats.");

    }
}
// Load all registered users in Contacts page
async function loadContacts() {
    if (!currentUsername) return;

    const onlineList = document.getElementById("onlineContacts");
    const offlineList = document.getElementById("offlineContacts");

    if (!onlineList || !offlineList) return;
	try {
    const response = await fetch(
        `${API_URL}/chats/${encodeURIComponent(currentUsername)}`
    );

    if (!response.ok) {
        throw new Error("Failed to fetch chats");
    }

    const chats = await response.json();

    onlineList.innerHTML = "";
    offlineList.innerHTML = "";

    const contacts = chats.map(chat => ({
        username: chat.other_user,
        is_online: chat.is_online
    }));

    const onlineUsers = contacts.filter(user => user.is_online);
    const offlineUsers = contacts.filter(user => !user.is_online);

    document.getElementById("onlineCount").textContent = onlineUsers.length;
    document.getElementById("offlineCount").textContent = offlineUsers.length;
	
        function createContactCard(user) {
            const card = document.createElement("button");
            card.type = "button";
            card.className = "contact-card";
            card.dataset.contact = user.username;

            const initial = user.username.charAt(0).toUpperCase();

            card.innerHTML = `
                <div class="avatar green">${initial}</div>
                <div>
                    <b></b>
                    <small>${user.is_online ? "Online" : "Offline"}</small>
                </div>
                ${user.is_online ? '<i class="online-dot"></i>' : ""}
            `;

            card.querySelector("b").textContent = user.username;

            card.addEventListener("click", () => {
                showAppPage("dashboard");

                setTimeout(() => {
                    const target = [
                        ...document.querySelectorAll(".dash-conversation")
                    ].find(item => item.dataset.name === user.username);

                    if (target) {
                        target.click();
                    } else {
                        toast("Use New Chat to start a conversation.");
                    }
                }, 250);
            });

            return card;
        }

        onlineUsers.forEach(user => {
            onlineList.appendChild(createContactCard(user));
        });

        offlineUsers.forEach(user => {
            offlineList.appendChild(createContactCard(user));
        });

    } catch (error) {
        console.error("Contacts loading error:", error);
        toast("Unable to load contacts.");
    }
}

// Alias used by New Chat
function loadUserChats() {
    loadUsers();
}
let selectedUsername = null;
function openConversation(username, button) {

    document.querySelectorAll(".dash-conversation")
        .forEach(item => item.classList.remove("active"));

    button?.classList.add("active");

    selectedUsername = username;

    document.getElementById("chatWelcome")?.classList.add("hidden");
    document.getElementById("conversationContent")?.classList.remove("hidden");

    const activePerson = document.getElementById("activePerson");

    if (activePerson) {
        activePerson.textContent = username;
    }

    // Mobile: switch from chats list to chat screen
    if (window.matchMedia("(max-width: 800px)").matches) {
        document.querySelector("#dashboardPage .dashboard-content")
            ?.classList.add("mobile-chat-open");
    }

    loadMessageHistory(username);

    if (!socket || socket.readyState !== WebSocket.OPEN) {
        connectWebSocket();
    }
}
// Mobile back button: return to chats list
document.querySelector(".mobile-back")?.addEventListener("click", () => {

    document.querySelector("#dashboardPage .dashboard-content")
        ?.classList.remove("mobile-chat-open");

    document.getElementById("conversationContent")
        ?.classList.add("hidden");

    document.querySelectorAll(".dash-conversation")
        .forEach(item => item.classList.remove("active"));

    selectedUsername = null;
});
function setPage(page) {
  const isDashboard = page === "dashboard";
  homePage.classList.toggle("hidden", isDashboard);
  dashboardPage.classList.toggle("hidden", !isDashboard);
  document.getElementById("contactsPage")?.classList.add("hidden");
  document.getElementById("profilePage")?.classList.add("hidden");
  document.getElementById("settingsPage")?.classList.add("hidden");
  document.getElementById("registerPage")?.classList.add("hidden");
	siteHeader?.classList.remove("hidden");
  mobileMenu.classList.remove("open");
  window.scrollTo({top: 0, behavior: "smooth"});
}

document.querySelectorAll("[data-page]").forEach(link => {
  link.addEventListener("click", (e) => {
    e.preventDefault();
    setPage(link.dataset.page || "home");
    if (link.getAttribute("href")?.startsWith("#")) {
      setTimeout(() => {
        const target = document.querySelector(link.getAttribute("href"));
        if (target && !dashboardPage.classList.contains("hidden")) return;
        if (target) target.scrollIntoView({behavior:"smooth"});
      }, 50);
    }
  });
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

document.querySelectorAll(".get-started-btn, .mobile-start").forEach(btn => {
  btn.addEventListener("click", (e) => {
    e.preventDefault();

    document.getElementById("loginModal")?.classList.remove("open");

    showAppPage("register");
  });
});
document.querySelectorAll(".dashboard-home").forEach(btn => {
  btn.addEventListener("click", () => setPage("home"));
});

/* Theme */
function applyTheme(theme) {
  body.classList.toggle("light", theme === "light");
  localStorage.setItem("cipherchat-theme", theme);
  document.querySelectorAll(".theme-toggle").forEach(btn => {
    btn.textContent = theme === "light" ? "☀" : "☾";
    btn.setAttribute("aria-label", theme === "light" ? "Switch to dark mode" : "Switch to light mode");
  });
}
applyTheme(localStorage.getItem("cipherchat-theme") || "dark");

document.querySelectorAll(".theme-toggle").forEach(btn => {
  btn.addEventListener("click", () => {
    applyTheme(body.classList.contains("light") ? "dark" : "light");
  });
});

/* Mobile menu */
document.querySelector(".menu-toggle")?.addEventListener("click", () => {
  mobileMenu.classList.toggle("open");
});

/* Login modal */
const loginModal = document.getElementById("loginModal");
document.querySelectorAll(".login-btn").forEach(btn => {
  btn.addEventListener("click", () => loginModal.classList.add("open"));
});

/* New chat modal */
const newChatModal = document.getElementById("newChatModal");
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

// Start Chat
document.getElementById("createChatBtn")?.addEventListener("click", async () => {    
	const targetUsername =
        document.getElementById("newChatUsername")
            ?.value
            .trim();

    const password =
		document.getElementById("modalNewChatPassword")
            ?.value;

    // Check username
    if (!targetUsername) {
        toast("Enter a username");
        return;
    }

    // Check password
    if (!password) {
        toast("Enter shared password");
        return;
    }

    // Check login
    if (!currentUsername) {
        toast("Please login first");
        return;
    }


    try {

        // First try to CREATE the chat
        const createResponse = await fetch(
            `${API_URL}/chat/create?creator_username=${encodeURIComponent(currentUsername)}&target_username=${encodeURIComponent(targetUsername)}&password=${encodeURIComponent(password)}`,
            {
                method: "POST"
            }
        );


        // Chat created successfully
        if (createResponse.ok) {

            const result = await createResponse.json();

            console.log("Chat created:", result);

            newChatModal?.classList.remove("open");

            toast("Chat created successfully");

            // Open dashboard
            showAppPage("dashboard");

            // Refresh chat list
            loadUserChats();

            return;
        }


        // If chat already exists, try to JOIN it
        if (createResponse.status === 409) {

            const joinResponse = await fetch(
                `${API_URL}/chat/join?username=${encodeURIComponent(currentUsername)}&other_username=${encodeURIComponent(targetUsername)}&password=${encodeURIComponent(password)}`,
                {
                    method: "POST"
                }
            );


            // Join successful
            if (joinResponse.ok) {

                const result = await joinResponse.json();

                console.log("Chat joined:", result);

                newChatModal?.classList.remove("open");

                toast("Chat joined successfully");

                showAppPage("dashboard");

                loadUserChats();

                return;
            }


            // Wrong password
            if (joinResponse.status === 403) {

                toast("Wrong shared password");

                return;
            }


            // Other join error
            const joinError = await joinResponse.json();

            toast(
                joinError.detail || "Unable to join chat"
            );

            return;
        }


        // Target user does not exist
        if (createResponse.status === 404) {

            const error = await createResponse.json();

            toast(
                error.detail || "User not found"
            );

            return;
        }


        // Other error
        const error = await createResponse.json();

        toast(
            error.detail || "Unable to create chat"
        );

    } catch (error) {

        console.error("New Chat Error:", error);

        toast("Unable to connect to server");

    }

});

/* Dashboard sidebar */
const sidebar = document.getElementById("dashboardSidebar");

document.querySelector(".sidebar-open")?.addEventListener("click", () => {
    sidebar.classList.toggle("open");
});

document.getElementById("sidebarOpenBtn")?.addEventListener("click", () => {
    sidebar.classList.remove("open");
});
/* Dashboard nav demo */
document.querySelectorAll(".dash-nav").forEach(btn => {
  btn.addEventListener("click", () => {
    if (btn.classList.contains("dashboard-home")) {
      setPage("home");
      return;
    }
    document.querySelectorAll(".dash-nav").forEach(x => x.classList.remove("active"));
    btn.classList.add("active");
    toast(`${btn.querySelector("span")?.textContent || "Section"} selected`);
    sidebar.classList.remove("open");
  });
});
/* Search conversations */
document.getElementById("chatSearch")?.addEventListener("input", (e) => {
  const query = e.target.value.toLowerCase().trim();

  document.querySelectorAll(".dash-conversation").forEach(item => {
    item.style.display =
      item.dataset.name.toLowerCase().includes(query) ? "grid" : "none";
  });
});
/* Send message through WebSocket */
document.getElementById("messageForm")?.addEventListener("submit", (e) => {

    e.preventDefault();

    const input = document.getElementById("messageInput");

    if (!input) {
        console.error("messageInput not found.");
        return;
    }

    const content = input.value.trim();

    if (!content) {
        return;
    }
    const receiver = selectedUsername;
	
    if (!receiver) {
        toast("Select a conversation first.");
        return;
    }

    if (!socket || socket.readyState !== WebSocket.OPEN) {

        toast("Connecting to chat...");

        connectWebSocket();

        return;
    }

    console.log("Sending message:", {
        receiver: receiver,
        content: content
    });

    const messageData = {
    sender: currentUsername,
    receiver: receiver,
    content: content,
    created_at: new Date().toISOString()
};

// Show immediately on sender screen
displayMessage(messageData);

const messageArea =
    document.getElementById("messageArea");

if (messageArea) {
    messageArea.scrollTop = messageArea.scrollHeight;
}

// Send to backend
socket.send(JSON.stringify({
    receiver: receiver,
    content: content
}));

input.value = "";
});


/* Escape closes overlays */
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape") {
    document.querySelectorAll(".modal-backdrop.open").forEach(x => x.classList.remove("open"));
    mobileMenu.classList.remove("open");
    sidebar.classList.remove("open");
  }
});

/* Close mobile menu when clicking a normal link */
mobileMenu.querySelectorAll("a").forEach(a => {
  a.addEventListener("click", () => mobileMenu.classList.remove("open"));
});

/* =========================================================
   EXTRA APP PAGES
   ========================================================= */
const appPages = [
    "dashboard",
    "contacts",
    "profile",
    "settings",
    "notifications",
    "register"
];
const allAppPages = [
  "dashboardPage",
  "contactsPage",
  "profilePage",
  "settingsPage",
  "notificationsPage",
  "registerPage"
];
function showAppPage(page) {
	    if (page === "chats") page = "dashboard";
sessionStorage.setItem("cipherchat-current-page", page);
    // Hide all app pages
    allAppPages.forEach(id => {
        document.getElementById(id)?.classList.add("hidden");
    });

    // Hide home page
    homePage?.classList.add("hidden");

    // Show selected page
    const targetId =
        page === "dashboard" ? "dashboardPage" : page + "Page";

    document.getElementById(targetId)?.classList.remove("hidden");
	if (page === "dashboard") {
    const dashboard = document.getElementById("dashboardPage");
    dashboard?.classList.remove("hidden");
    dashboard?.style.removeProperty("display");
}

// Responsive dashboard view
if (page === "dashboard") {
    const welcome = document.getElementById("chatWelcome");
    const conversation = document.getElementById("conversationContent");
    const isMobileOrTablet = window.matchMedia("(max-width: 1024px)").matches;

    if (isMobileOrTablet) {
        // Mobile: show chats list by default
        welcome?.classList.add("hidden");
        conversation?.classList.add("hidden");
    } else {
        // Desktop: show welcome screen
        welcome?.classList.remove("hidden");
        conversation?.classList.add("hidden");
    }
}
    // Load profile
    if (page === "profile") {
        loadProfilePage();
    }
// Load profile
if (page === "profile") {
    loadProfilePage();
}

// Load contacts
if (page === "contacts") {
    loadContacts();
}

siteHeader?.classList.add("hidden");
    siteHeader?.classList.add("hidden");

    document.querySelectorAll("[data-dash]").forEach(btn => {
        btn.classList.toggle("active", btn.dataset.dash === page);
    });

    document.querySelectorAll("[data-app-page]").forEach(btn => {
        btn.classList.toggle("active", btn.dataset.appPage === page);
    });

    mobileMenu?.classList.remove("open");

    window.scrollTo({
        top: 0,
        behavior: "smooth"
    });
}
// Load logged-in user's profile from backend
async function loadProfilePage() {
    if (!currentUsername) {
        toast("Please login first.");
        return;
    }

    try {
        const response = await fetch(
            `${API_URL}/profile/${encodeURIComponent(currentUsername)}`
        );

        if (!response.ok) {
            throw new Error("Unable to load profile.");
        }

        const user = await response.json();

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
        console.error("Profile loading error:", error);
        toast("Failed to load profile.");
    }
}
document.querySelectorAll("[data-dash]").forEach(btn => {
  btn.addEventListener("click", () => showAppPage(btn.dataset.dash));
});

document.querySelectorAll("[data-app-page]").forEach(btn => {
  btn.addEventListener("click", () => {
    const page = btn.dataset.appPage;

    if (!currentUsername) {
      if (page === "dashboard") {
        setPage("home");
        document.querySelectorAll(".common-bottom-nav button")
          .forEach(b => b.classList.remove("active"));
        btn.classList.add("active");
      } else {
        loginModal?.classList.add("open");
      }
      return;
    }

    showAppPage(page);
  });
});

document.querySelectorAll(".register-open").forEach(btn => {
  btn.addEventListener("click", () => {
    document.getElementById("loginModal")?.classList.remove("open");
    showAppPage("register");
  });
});
document.querySelectorAll(".login-open").forEach(btn => {
  btn.addEventListener("click", () => {
    document.getElementById("registerPage")?.classList.add("hidden");
    document.getElementById("loginModal")?.classList.add("open");
  });
});

/* =========================================================
   REAL REGISTRATION
   ========================================================= */


document.getElementById("registerForm")?.addEventListener("submit", async (e) => {

  e.preventDefault();

  const username = document.getElementById("registerUsername").value.trim();
  const email = document.getElementById("registerEmail").value.trim();
  const phone = document.getElementById("registerPhone").value.trim();
  const password = document.getElementById("registerPassword").value;
  const confirmPassword = document.getElementById("confirmPassword").value;


  // Check passwords
  if (password !== confirmPassword) {
    toast("Passwords do not match.");
    return;
  }


  try {

    const response = await fetch(`${API_URL}/register`, {
      method: "POST",

      headers: {
        "Content-Type": "application/json"
      },

      body: JSON.stringify({
        username: username,
        email: email,
	phone: phone,
        password: password
      })
    });


    const data = await response.json();


    if (!response.ok) {
      toast(data.detail || "Registration failed.");
      return;
    }
toast("Registration successful!");

    document.getElementById("registerForm")?.reset();
    showAppPage("dashboard");

  } catch (error) {
    console.error("Registration error:", error);
    toast("Cannot connect to CipherChat server.");
  }
});

/* =========================================================
   REAL LOGIN
   ========================================================= */

document.getElementById("loginSubmit")?.addEventListener("click", async (event) => {
    event.preventDefault();
    event.stopPropagation();

    console.log("LOGIN BUTTON CLICKED");

    const username = document.getElementById("loginUsername").value.trim();
    const password = document.getElementById("loginPassword").value;

    if (!username || !password) {
        toast("Enter username and password.");
        return;
    }

    try {
        console.log("Sending login request...");

        const response = await fetch(`${API_URL}/login`, {
            method: "POST",
            headers: {
                "Content-Type": "application/json"
            },
            body: JSON.stringify({
                username: username,
                password: password
            })
        });

        const data = await response.json();

        console.log("Login response:", data);

        if (!response.ok) {
            toast(data.detail || "Login failed.");
            return;
        }

        sessionStorage.setItem("cipherchat-username", data.username);
        currentUsername = data.username;
	updateBottomNavVisibility();
        updateUserUI(data.username);

        console.log("Login successful:", data.username);

        document.getElementById("loginModal")?.classList.remove("open");

	showAppPage("dashboard");

	connectWebSocket();
	
	loadUsers();

	toast("Login successful!");
    } catch (error) {
        console.error("LOGIN ERROR:", error);
        toast("Cannot connect to CipherChat server.");
    }
});

document.querySelectorAll(".contact-card").forEach(card => {
  card.addEventListener("click", () => {
    const name = card.dataset.contact;
    toast(`Opening chat with ${name}`);
    setTimeout(() => {
      showAppPage("dashboard");
      const target = [...document.querySelectorAll(".dash-conversation")].find(x => x.dataset.name === name);
      if (target) target.click();
    }, 250);
  });
});

document.getElementById("contactSearch")?.addEventListener("input", e => {
  const q = e.target.value.toLowerCase().trim();
  document.querySelectorAll(".contact-card").forEach(card => {
    card.style.display = card.dataset.contact.toLowerCase().includes(q) ? "" : "none";
  });
});
document.getElementById("addContactBtn")?.addEventListener("click", async () => {
    const name = prompt("Enter username to add:");
    if (!name?.trim()) return;

    const contactUsername = name.trim();

    try {
        const response = await fetch(
            `${API_URL}/contacts?username=${encodeURIComponent(currentUsername)}&contact_username=${encodeURIComponent(contactUsername)}`,
            {
                method: "POST"
            }
        );

        const data = await response.json();

        if (!response.ok) {
            throw new Error(data.detail || "Unable to add contact");
        }

        toast(`${contactUsername} added successfully!`);
        await loadContacts();

    } catch (error) {
        toast(error.message);
    }
});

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

document.querySelectorAll(".switch").forEach(sw => {
  sw.addEventListener("click", () => sw.classList.toggle("active"));
});
document.getElementById("settingsTheme")?.addEventListener("click", () => {
  const next = document.body.classList.contains("light") ? "dark" : "light";
  applyTheme(next);
  document.getElementById("settingsTheme")?.classList.toggle("active", next === "light");
});

/* Logout */
document.querySelector(".danger-group .setting-link.danger")?.addEventListener("click", async () => {
    const username = sessionStorage.getItem("cipherchat-username");

    // Close WebSocket
    if (socket) {
        socket.close();
        socket = null;
    }

    // Remove local session
    sessionStorage.removeItem("cipherchat-username");

    currentUsername = null;
	updateBottomNavVisibility();
    sessionStorage.removeItem("cipherchat-current-page");

    toast("Logged out successfully.");

    setTimeout(() => {
        setPage("home");
    }, 500);
});
if (currentUsername) {
    updateUserUI(currentUsername);

    const savedPage =
        sessionStorage.getItem("cipherchat-current-page") || "dashboard";

    showAppPage(savedPage);

    loadUsers();
    connectWebSocket();
}
async function loadMessageHistory(otherUsername) {
    const messageArea = document.getElementById("messageArea");

    if (!messageArea || !currentUsername) return;

    try {
        const response = await fetch(
            `${API_URL}/messages/${encodeURIComponent(currentUsername)}/${encodeURIComponent(otherUsername)}`
        );

        if (!response.ok) {
            throw new Error("Failed to load messages");
        }

        const messages = await response.json();

        messageArea.innerHTML = "";

        messages.forEach(message => {
            displayMessage(message);
        });

        messageArea.scrollTop = messageArea.scrollHeight;

    } catch (error) {
        console.error("Message history error:", error);
        toast("Unable to load chat history.");
    }
}


function displayMessage(message) {
    const messageArea = document.getElementById("messageArea");

    if (!messageArea) return;

    const isMine = message.sender === currentUsername;

    const row = document.createElement("div");
    row.className = `message-row ${isMine ? "right" : "left"}`;

    const bubble = document.createElement("div");
    bubble.className = `message ${isMine ? "outgoing" : "incoming"}`;

    bubble.textContent = message.content;

    const time = document.createElement("small");

    const date = new Date(message.created_at);

    time.textContent = date.toLocaleTimeString([], {
        hour: "2-digit",
        minute: "2-digit"
    });

    bubble.appendChild(time);
    row.appendChild(bubble);
    messageArea.appendChild(row);
}
/* FORCE LOGIN BUTTON */
document.addEventListener("click", function (event) {

    const loginButton = event.target.closest(".login-btn");

    if (!loginButton) {
        return;
    }

    event.preventDefault();

    const loginModal = document.getElementById("loginModal");

    if (loginModal) {
        loginModal.classList.add("open");
        console.log("LOGIN MODAL OPENED");
    } else {
        console.error("loginModal not found");
    }

});

/* User dropdown */
const userMenuToggle = document.getElementById("userMenuToggle");
const userDropdown = document.getElementById("userDropdown");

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

/* Logout */
document.getElementById("logoutMenuBtn")?.addEventListener("click", () => {
    if (confirm("Are you sure you want to logout?")) {
        sessionStorage.removeItem("cipherchat-username");
        location.reload();
    }
});
function updateBottomNavVisibility() {
    if (currentUsername) {
        document.body.classList.add("logged-in");
        document.body.classList.remove("logged-out");
    } else {
        document.body.classList.add("logged-out");
        document.body.classList.remove("logged-in");
    }
}
// Set navbar visibility on initial page load
updateBottomNavVisibility();












