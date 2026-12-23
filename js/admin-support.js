import { supabase } from "./supabase-client.js";

const ticketList = document.querySelector("[data-support-ticket-list]");
const ticketStatus = document.querySelector("[data-support-admin-status]");
const settingsForm = document.querySelector("[data-support-settings-form]");
const settingsStatus = document.querySelector("[data-support-settings-status]");

const escapeText = (value) => String(value ?? "").replace(/[&<>\"]/g, (character) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '\"': "&quot;" })[character]);
const formatDate = (value) => {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "—" : new Intl.DateTimeFormat("en-KE", { dateStyle: "medium", timeStyle: "short" }).format(date);
};

function setStatus(element, message, kind = "") {
  element.textContent = message;
  element.dataset.kind = kind;
  element.hidden = !message;
}

async function headers() {
  const { data: { session } } = await supabase.auth.getSession();
  if (!session?.access_token) throw new Error("Sign in to manage support.");
  currentUserId = session.user.id;
  return { Authorization: `Bearer ${session.access_token}`, "Content-Type": "application/json" };
}

async function supportFetch(url, options = {}) {
  const response = await fetch(url, {
    ...options,
    headers: { ...await headers(), ...(options.headers || {}) },
    cache: "no-store",
  });
  const result = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(result.error || "Support data is temporarily unavailable.");
  return result;
}

function renderTickets(tickets) {
  if (!tickets.length) {
    ticketList.innerHTML = '<p class="admin-empty">No support tickets have been submitted yet.</p>';
    return;
  }
  const statuses = ["open", "in_progress", "waiting_on_customer", "resolved", "closed"];
  const priorities = ["low", "normal", "high", "urgent"];
  ticketList.innerHTML = tickets.map((ticket) => {
    const messages = (ticket.messages || []).map((message) => `<article class="support-admin-message" data-role="${escapeText(message.role)}"><strong>${message.role === "user" ? "Customer" : "FAIDI STORES"}</strong><p>${escapeText(message.content)}</p><small>${escapeText(formatDate(message.created_at))}</small></article>`).join("");
    return `<article class="support-admin-ticket" data-ticket-id="${escapeText(ticket.id)}">
      <header class="support-admin-ticket-heading"><div><p class="admin-eyebrow">${escapeText(ticket.ticket_reference)} · ${escapeText(ticket.channel).replaceAll("_", " ")}</p><h3>${escapeText(ticket.ticket_subject || "Support conversation")}</h3><p>${escapeText(ticket.contact_name || "Customer")}${ticket.contact_email ? ` · <a href="mailto:${escapeText(ticket.contact_email)}">${escapeText(ticket.contact_email)}</a>` : ""}</p></div><time>${escapeText(formatDate(ticket.updated_at))}</time></header>
      <div class="support-admin-controls">
        <label>Status<select data-ticket-field="ticket_status">${statuses.map((value) => `<option value="${value}" ${ticket.ticket_status === value ? "selected" : ""}>${value.replaceAll("_", " ")}</option>`).join("")}</select></label>
        <label>Priority<select data-ticket-field="priority">${priorities.map((value) => `<option value="${value}" ${ticket.priority === value ? "selected" : ""}>${value}</option>`).join("")}</select></label>
        <label>Assignment<select data-ticket-field="assigned_to"><option value="" ${!ticket.assigned_to ? "selected" : ""}>Unassigned</option><option value="self" ${ticket.assigned_to === currentUserId ? "selected" : ""}>Assigned to me</option>${ticket.assigned_to && ticket.assigned_to !== currentUserId ? '<option value="other" selected disabled>Assigned to another manager</option>' : ""}</select></label>
        <span class="admin-badge ${ticket.escalated ? "admin-badge-low" : "admin-badge-muted"}">${ticket.escalated ? "Needs human follow-up" : escapeText(ticket.category)}</span>
      </div>
      <div class="support-admin-thread">${messages || '<p class="admin-empty">No messages have been added.</p>'}</div>
      <form class="support-admin-reply-form" data-support-reply>
        <label for="support-reply-${escapeText(ticket.id)}">Reply to ${escapeText(ticket.ticket_reference)}</label>
        <textarea id="support-reply-${escapeText(ticket.id)}" name="message" maxlength="1600" rows="2" required></textarea>
        <button class="admin-button" type="submit">Send reply</button>
      </form>
    </article>`;
  }).join("");
  ticketList.querySelectorAll("[data-ticket-field]").forEach((field) => {
    field.dataset.previousValue = field.value;
  });
}

async function loadTickets() {
  try {
    const result = await supportFetch("/api/admin/support?resource=tickets");
    renderTickets(Array.isArray(result.tickets) ? result.tickets : []);
    setStatus(ticketStatus, "");
  } catch (error) {
    ticketList.innerHTML = '<p class="admin-empty">Support tickets could not be loaded.</p>';
    setStatus(ticketStatus, error.message, "error");
  }
}

async function loadSettings() {
  try {
    const { settings } = await supportFetch("/api/admin/support?resource=settings");
    for (const name of ["greeting", "whatsapp_number", "whatsapp_welcome_message", "default_contact", "agent_status"]) {
      settingsForm.elements[name].value = settings[name] || "";
    }
    settingsForm.elements.ai_enabled.checked = Boolean(settings.ai_enabled);
    settingsForm.elements.whatsapp_enabled.checked = Boolean(settings.whatsapp_enabled);
    setStatus(settingsStatus, "");
  } catch (error) {
    setStatus(settingsStatus, error.message, "error");
  }
}

ticketList.addEventListener("submit", async (event) => {
  const form = event.target.closest("[data-support-reply]");
  if (!form) return;
  event.preventDefault();
  const card = form.closest("[data-ticket-id]");
  const submit = form.querySelector("button[type=submit]");
  const message = form.elements.message.value.trim();
  if (!card || !message) return;
  submit.disabled = true;
  try {
    const result = await supportFetch("/api/admin/support?resource=tickets", {
      method: "PATCH",
      body: JSON.stringify({ action: "reply", id: card.dataset.ticketId, message }),
    });
    await loadTickets();
    setStatus(ticketStatus, result.customerNotified ? "Reply sent and emailed to the customer." : "Reply saved. The customer could not be notified by email.", result.customerNotified ? "success" : "error");
  } catch (error) {
    setStatus(ticketStatus, error.message, "error");
  } finally {
    submit.disabled = false;
  }
});

ticketList.addEventListener("change", async (event) => {
  const field = event.target.closest("[data-ticket-field]");
  const card = field?.closest("[data-ticket-id]");
  if (!field || !card) return;
  const fieldName = field.dataset.ticketField;
  const value = fieldName === "assigned_to" ? (field.value === "self" ? "self" : null) : field.value;
  const previous = field.dataset.previousValue ?? field.value;
  field.disabled = true;
  try {
    const body = { id: card.dataset.ticketId, [fieldName]: value === "self" ? await getCurrentUserId() : value };
    await supportFetch("/api/admin/support?resource=tickets", { method: "PATCH", body: JSON.stringify(body) });
    field.dataset.previousValue = field.value;
    setStatus(ticketStatus, "Ticket updated.", "success");
  } catch (error) {
    field.value = previous;
    setStatus(ticketStatus, error.message, "error");
  } finally {
    field.disabled = false;
  }
});

let currentUserId;
async function getCurrentUserId() {
  if (!currentUserId) {
    const { data: { session } } = await supabase.auth.getSession();
    currentUserId = session?.user?.id;
  }
  if (!currentUserId) throw new Error("Sign in to assign the ticket.");
  return currentUserId;
}

settingsForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  const submit = settingsForm.querySelector("button[type=submit]");
  submit.disabled = true;
  setStatus(settingsStatus, "Saving settings…");
  try {
    const form = new FormData(settingsForm);
    const settings = await supportFetch("/api/admin/support?resource=settings", {
      method: "PATCH",
      body: JSON.stringify({
        ai_enabled: settingsForm.elements.ai_enabled.checked,
        greeting: form.get("greeting"),
        whatsapp_enabled: settingsForm.elements.whatsapp_enabled.checked,
        whatsapp_number: form.get("whatsapp_number"),
        whatsapp_welcome_message: form.get("whatsapp_welcome_message"),
        default_contact: form.get("default_contact"),
        agent_status: form.get("agent_status"),
      }),
    });
    setStatus(settingsStatus, "Support settings saved.", "success");
    settingsForm.elements.whatsapp_enabled.checked = Boolean(settings.settings.whatsapp_enabled);
  } catch (error) {
    setStatus(settingsStatus, error.message, "error");
  } finally {
    submit.disabled = false;
  }
});

document.querySelector("[data-support-refresh]").addEventListener("click", loadTickets);
loadTickets();
loadSettings();
