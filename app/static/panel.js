import { terrain } from "./terrain.js";

const token = localStorage.getItem("token");
if (!token) window.location.replace("/login");

const $ = (id) => document.getElementById(id);
const calm = matchMedia("(prefers-reduced-motion: reduce)");
const page = new URLSearchParams(location.search);

let tickets = [];
let view = page.get("view") === "closed" ? "closed" : "open";
let current = null;          // the open ticket with the customer's details
let messages = [];
let shownTicket = null;      // whose messages are on the screen
let shownMessages = 0;
let listReady = false;
const drafts = new Map();    // unsent replies, one for every ticket


/* ---------- Words and numbers ---------- */

const amount = (value, unit) =>
    new Intl.NumberFormat("en", { style: "unit", unit, unitDisplay: unit === "day" ? "long" : "short" }).format(value);
const clock = new Intl.DateTimeFormat("en", { hour: "numeric", minute: "2-digit" });
const day = new Intl.DateTimeFormat("en", { month: "long", day: "numeric" });
const shortDay = new Intl.DateTimeFormat("en", { month: "short", day: "numeric" });

const minutesSince = (iso, until = Date.now()) => Math.max(0, Math.floor((until - new Date(iso)) / 60000));

function duration(minutes) {
    if (minutes < 1) return "under a minute";
    if (minutes < 60) return amount(minutes, "minute");
    if (minutes < 1440) return amount(Math.floor(minutes / 60), "hour");
    return amount(Math.floor(minutes / 1440), "day");
}

const isToday = (iso) => new Date(iso).toDateString() === new Date().toDateString();
const when = (iso) => (isToday(iso) ? clock : shortDay).format(new Date(iso));

function dayName(iso) {
    const date = new Date(iso);
    const daysAgo = Math.round((new Date().setHours(0, 0, 0, 0) - new Date(iso).setHours(0, 0, 0, 0)) / 86400000);
    if (daysAgo === 0) return "Today";
    if (daysAgo === 1) return "Yesterday";
    return day.format(date);
}

// Everything that people write is added as text, never as HTML
function element(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
}


/* ---------- Server ---------- */

async function apiFetch(url, options = {}) {
    const response = await fetch(url, {
        ...options,
        headers: { ...(options.headers || {}), "Authorization": `Bearer ${token}` }
    });
    if (response.status === 401 || response.status === 403) {
        localStorage.removeItem("token");
        window.location.replace("/login");
        throw new Error("Logged out");
    }
    return response;
}

async function getJson(url) {
    const response = await apiFetch(url);
    if (!response.ok) throw new Error(`${url}: ${response.status}`);
    return response.json();
}

async function loadTickets() {
    tickets = await getJson("/tickets");
    renderQueue();
}

async function openTicket(id, { focus = false } = {}) {
    if (current) drafts.set(current.id, $("replyInput").value);

    const [ticket, list] = await Promise.all([getJson(`/tickets/${id}`), getJson(`/tickets/${id}/messages`)]);
    const switched = current?.id !== id;
    current = ticket;
    messages = list;

    if (switched) {
        $("replyInput").value = drafts.get(id) ?? "";
        $("replyError").textContent = "";
        fitReply();
        askToClose(false);
    }
    $("desk").dataset.pane = "talk";
    rememberPlace();
    renderQueue();
    renderTalk();
    renderCustomer();
    if (focus) $("talk").focus({ preventScroll: true });
}

async function refreshTicket() {
    if (!current) return;
    const id = current.id;
    const [ticket, list] = await Promise.all([getJson(`/tickets/${id}`), getJson(`/tickets/${id}/messages`)]);
    if (current?.id !== id) return;
    current = ticket;
    messages = list;
    renderTalk();
    renderCustomer();
}

function rememberPlace() {
    const place = new URLSearchParams();
    if (view !== "open") place.set("view", view);
    if (current) place.set("ticket", current.id);
    history.replaceState(null, "", place.size ? `?${place}` : location.pathname);
}


/* ---------- Tickets ---------- */

const waitingTickets = () => tickets.filter((t) => t.waiting_since);

function renderHeadline() {
    const waiting = waitingTickets().sort((a, b) => a.waiting_since.localeCompare(b.waiting_since));
    $("queueTitle").textContent = waiting.length === 0 ? "Nobody is waiting"
        : waiting.length === 1 ? "1 customer is waiting"
        : `${waiting.length} customers are waiting`;
    document.title = waiting.length ? `(${waiting.length}) Support CRM` : "Support CRM";

    const button = $("longestWait");
    button.hidden = waiting.length === 0;
    if (waiting.length) {
        button.textContent = `Longest wait: ${waiting[0].client_name}, ${duration(minutesSince(waiting[0].waiting_since))}`;
        button.onclick = () => openTicket(waiting[0].id, { focus: true });
    }
}

function fillRow(row, ticket) {
    const button = row.firstChild;
    const waiting = Boolean(ticket.waiting_since);
    row.classList.toggle("waiting", waiting);
    if (ticket.id === current?.id) button.setAttribute("aria-current", "true");
    else button.removeAttribute("aria-current");

    const [name, time, text, gauge, state] = button.children;
    name.textContent = ticket.client_name;
    time.textContent = when(ticket.last_message_at);
    time.dateTime = ticket.last_message_at;
    text.textContent = ticket.last_message ?? "No messages yet";
    text.classList.toggle("reply", ticket.last_sender === "manager");
    gauge.hidden = !waiting;
    if (waiting) {
        const minutes = minutesSince(ticket.waiting_since);
        gauge.style.setProperty("--ticks", Math.min(30, Math.floor(minutes / 2) + 1)); // two minutes a tick, an hour in all
        state.textContent = minutes < 1 ? "just wrote" : `waiting ${duration(minutes)}`;
    } else {
        state.textContent = ticket.assigned_manager ? `Answered by ${ticket.assigned_manager}` : `Ticket #${ticket.id}`;
    }
}

function newRow(ticket) {
    const row = element("li", "ticket");
    row.dataset.id = ticket.id;
    const button = element("button");
    button.type = "button";
    button.append(element("strong"), element("time"), element("span", "text"), element("span", "gauge"), element("span", "state"));
    button.children[3].setAttribute("aria-hidden", "true");
    button.addEventListener("click", () => openTicket(ticket.id));
    row.append(button);
    return row;
}

function renderQueue() {
    renderHeadline();
    for (const tab of document.querySelectorAll(".tabs button")) {
        tab.setAttribute("aria-pressed", String(tab.dataset.view === view));
        tab.querySelector("span").textContent = tickets.filter((t) => t.status === tab.dataset.view).length;
    }

    const list = $("ticketsList");
    const wanted = tickets
        .filter((t) => t.status === view)
        .sort((a, b) => b.last_message_at.localeCompare(a.last_message_at));

    // Rows are kept and moved, so the eye can follow a ticket that jumps to the top
    const before = new Map([...list.children].map((row) => [row.dataset.id, row]));
    const places = new Map([...before].map(([id, row]) => [id, row.offsetTop]));
    const rows = wanted.map((ticket) => {
        const row = before.get(String(ticket.id)) ?? newRow(ticket);
        fillRow(row, ticket);
        return row;
    });
    if (rows.length !== list.children.length || rows.some((row, i) => row !== list.children[i])) {
        const keep = new Set(rows);
        for (const row of before.values()) if (!keep.has(row)) row.remove();
        rows.forEach((row, i) => { if (list.children[i] !== row) list.insertBefore(row, list.children[i] ?? null); });
        if (listReady && !calm.matches) {
            for (const row of rows) {
                const from = places.get(row.dataset.id);
                if (from === undefined) {
                    row.classList.add("fresh");
                    setTimeout(() => row.classList.remove("fresh"), 2500);
                }
                else if (from !== row.offsetTop) {
                    row.animate([{ transform: `translateY(${from - row.offsetTop}px)` }, { transform: "none" }],
                        { duration: 420, easing: "cubic-bezier(.2,.8,.2,1)" });
                }
            }
        }
    }
    listReady = true;

    $("queueEmpty").hidden = wanted.length > 0;
    $("queueEmpty").textContent = view === "open"
        ? "No open tickets. A new one appears here as soon as a customer writes to the bot."
        : "No closed tickets yet. Close a ticket when the question is solved, and it moves here.";
}


/* ---------- Conversation ---------- */

function renderTalk() {
    const open = current.status === "open";
    $("chatTitle").textContent = current.client_name;
    $("chatMeta").textContent = `Ticket #${current.id}, opened ${dayName(current.created_at).toLowerCase()} at ${clock.format(new Date(current.created_at))}`
        .replace(/opened (?!today|yesterday)(\w)/, (_, letter) => `opened ${letter.toUpperCase()}`);
    $("replyForm").hidden = !open;
    $("closeBox").hidden = !open;

    const box = $("messagesBox");
    const same = shownTicket === current.id;
    const lastReply = messages.findLastIndex((m) => m.sender_type === "manager");
    const items = [];
    let lastDay = "";

    messages.forEach(function (m, i) {
        const today = dayName(m.created_at);
        if (today !== lastDay) items.push(element("li", "day", today));
        lastDay = today;

        const item = element("li", `message ${m.sender_type}`);
        const time = element("time", "", clock.format(new Date(m.created_at)));
        time.dateTime = m.created_at;
        item.append(time, element("p", "", m.text));
        if (open && i > lastReply && m.sender_type === "client") item.classList.add("unanswered");
        if (same && i >= shownMessages) item.classList.add("fresh");
        items.push(item);
    });
    if (!open) items.push(element("li", "day", "Ticket closed. The next message from this customer opens a new one."));

    box.replaceChildren(...items);
    if (!same || messages.length !== shownMessages) box.scrollTop = box.scrollHeight;
    shownTicket = current.id;
    shownMessages = messages.length;
}

function askToClose(asking) {
    $("closeTicketButton").hidden = asking;
    $("keepOpenButton").hidden = !asking;
    $("confirmCloseButton").hidden = !asking;
}

function fitReply() {
    const input = $("replyInput");
    input.style.height = "auto";
    input.style.height = `${Math.min(input.scrollHeight + 2, 180)}px`;
}


/* ---------- Customer ---------- */

function renderCustomer() {
    $("customer").hidden = false;
    $("customerTitle").textContent = `About ${current.client_name}`;

    const firstQuestion = messages.find((m) => m.sender_type === "client");
    const firstAnswer = messages.find((m) => m.sender_type === "manager");
    const facts = [
        ["Answered by", current.assigned_manager ?? "Nobody yet"],
        ["First answer", firstQuestion && firstAnswer
            ? `in ${duration(minutesSince(firstQuestion.created_at, new Date(firstAnswer.created_at)))}` : "Not yet"],
        ["Messages", new Intl.NumberFormat("en").format(messages.length)],
        ["Customer since", day.format(new Date(current.client_since))]
    ];
    if (current.client_username) facts.push(["Username", `@${current.client_username}`]);
    $("customerFacts").replaceChildren(...facts.map(([name, value]) => {
        const row = element("div");
        row.append(element("dt", "", name), element("dd", "", value));
        return row;
    }));

    const others = current.other_tickets;
    $("historyTitle").textContent = others.length ? "Other tickets" : "This is the first ticket";
    $("customerHistory").replaceChildren(...others.map((t) => {
        const item = element("li");
        const button = element("button");
        button.type = "button";
        button.append(
            element("span", "text", t.first_message ?? "No messages"),
            element("span", "state", `${t.status === "open" ? "Open" : "Closed"}, ${shortDay.format(new Date(t.created_at))}`)
        );
        button.addEventListener("click", () => openTicket(t.id, { focus: true }));
        item.append(button);
        return item;
    }));
}


/* ---------- Actions ---------- */

$("replyForm").addEventListener("submit", async function (event) {
    event.preventDefault();
    const input = $("replyInput");
    const button = this.querySelector("button");
    const text = input.value.trim();
    if (!text || !current || button.disabled) return;

    const id = current.id;
    button.disabled = true;
    button.textContent = "Sending…";
    $("replyError").textContent = "";
    try {
        const response = await apiFetch(`/tickets/${id}/messages`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ text })
        });
        if (!response.ok) throw new Error(String(response.status));
        drafts.delete(id);
        if (current.id === id) {
            input.value = "";
            fitReply();
        }
        await Promise.all([refreshTicket(), loadTickets()]);
    } catch {
        $("replyError").textContent = "Not delivered. The customer may have blocked the bot. Your text is still here, so you can try again.";
    }
    button.disabled = false;
    button.textContent = "Send";
});

$("replyInput").addEventListener("input", fitReply);
$("replyInput").addEventListener("keydown", function (event) {
    if (event.key === "Enter" && !event.shiftKey && !event.isComposing) {
        event.preventDefault();
        $("replyForm").requestSubmit();
    }
});

$("closeTicketButton").addEventListener("click", () => { askToClose(true); $("confirmCloseButton").focus(); });
$("keepOpenButton").addEventListener("click", () => { askToClose(false); $("closeTicketButton").focus(); });
$("confirmCloseButton").addEventListener("click", async function () {
    await apiFetch(`/tickets/${current.id}/close`, { method: "PATCH" });
    drafts.delete(current.id);
    $("replyInput").value = "";
    askToClose(false);
    await Promise.all([refreshTicket(), loadTickets()]);
    $("talk").focus({ preventScroll: true });
});

$("backButton").addEventListener("click", function () {
    $("desk").dataset.pane = "queue";
    document.querySelector("#ticketsList [aria-current]")?.focus();
});

for (const tab of document.querySelectorAll(".tabs button")) {
    tab.addEventListener("click", function () {
        view = this.dataset.view;
        listReady = false;
        rememberPlace();
        renderQueue();
        $("ticketsList").scrollTop = 0;
    });
}

$("logoutButton").addEventListener("click", function () {
    localStorage.removeItem("token");
    window.location.href = "/login";
});

addEventListener("beforeunload", function (event) {
    if (current) drafts.set(current.id, $("replyInput").value);
    if ([...drafts.values()].some((text) => text.trim()) && localStorage.getItem("token")) event.preventDefault();
});


/* ---------- Live updates ---------- */

function connectWebSocket() {
    const protocol = location.protocol === "https:" ? "wss" : "ws";
    const socket = new WebSocket(`${protocol}://${location.host}/ws`);
    const status = $("connection");

    socket.addEventListener("open", function () {
        socket.send(token);
        status.textContent = "Live";
        status.classList.add("on");
        // The state could have changed while we were offline
        loadTickets();
        refreshTicket();
    });

    socket.addEventListener("message", function (event) {
        const data = JSON.parse(event.data);
        loadTickets();
        if (data.ticket_id === current?.id) refreshTicket();
    });

    socket.addEventListener("close", function (event) {
        if (event.code === 1008) {
            localStorage.removeItem("token");
            window.location.replace("/login");
            return;
        }
        status.textContent = "Reconnecting…";
        status.classList.remove("on");
        setTimeout(connectWebSocket, 3000);
    });
}

if (token) {
    terrain({ live: false });
    getJson("/me").then((me) => { $("managerName").textContent = me.full_name; });
    loadTickets().then(() => {
        const id = Number(page.get("ticket"));
        if (tickets.some((t) => t.id === id)) openTicket(id);
    });
    connectWebSocket();
    setInterval(renderQueue, 15000); // the waiting time grows on its own
}
