import { supabase } from "/js/supabase-client.js";

const dialog = document.querySelector("#support-dialog");
const openButton = document.querySelector("#support-open");
const closeButton = document.querySelector("#support-close");
const form = document.querySelector("#support-form");
const input = document.querySelector("#support-message");
const transcript = document.querySelector("#support-transcript");
const status = document.querySelector("#support-status");
const escalateButton = document.querySelector("#support-escalate");
const emailInput = document.querySelector("#support-email");
const escalationLink = document.querySelector("#support-escalation-link");
const ticketForm = document.querySelector("#support-ticket-form");
const trackForm = document.querySelector("#support-track-form");
const conversationStorageKey = "mysupermarket-support-conversation";
let conversationId = sessionStorage.getItem(conversationStorageKey) || "";
let busy = false;

function setStatus(message, isError = false) {
  status.textContent = message;
  status.dataset.state = isError ? "error" : "";
}

function setSupportMode(mode) {
  document.querySelectorAll("[data-support-view]").forEach((view) => {
    view.hidden = view.dataset.supportView !== mode;
  });
  document.querySelectorAll("[data-support-mode]").forEach((button) => {
    button.setAttribute("aria-pressed", String(button.dataset.supportMode === mode));
  });
  if (mode === "chat" && !transcript.dataset.loaded) {
    transcript.dataset.loaded = "true";
    openConversation();
  }
}

document.querySelectorAll("[data-support-mode]").forEach((button) => {
  button.addEventListener("click", () => {
    setSupportMode(button.dataset.supportMode);
    if (button.dataset.supportMode === "create") ticketForm.querySelector("input").focus();
    if (button.dataset.supportMode === "track") trackForm.querySelector("input").focus();
    if (button.dataset.supportMode === "chat") input.focus();
  });
});

function addMessage(role, content) {
  const message = document.createElement("article");
  message.className = `support-message support-message-${role}`;
  message.setAttribute("aria-label", role === "assistant" ? "Support assistant" : "You");
  const label = document.createElement("strong");
  label.textContent = role === "assistant" ? "FAIDI STORES support" : "You";
  const text = document.createElement("p");
  text.textContent = content;
  message.append(label, text);
  transcript.append(message);
  transcript.scrollTop = transcript.scrollHeight;
}

async function getAuthHeaders() {
  const { data: { session } } = await supabase.auth.getSession();
  return session?.access_token ? { Authorization: `Bearer ${session.access_token}` } : {};
}

async function openConversation() {
  if (conversationId) {
    try {
      const response = await fetch(`/api/support/chat?conversationId=${encodeURIComponent(conversationId)}`, {
        cache: "no-store",
        headers: await getAuthHeaders(),
      });
      if (response.ok) {
        const result = await response.json();
        result.messages.forEach(({ role, content }) => addMessage(role, content));
        return;
      }
    } catch {}
    sessionStorage.removeItem(conversationStorageKey);
    conversationId = "";
  }

  try {
    const response = await fetch("/api/support/chat", { cache: "no-store", headers: await getAuthHeaders() });
    const result = await response.json();
    addMessage("assistant", result.greeting || "Hi there. How can we help with your shop today?");
  } catch {
    addMessage("assistant", "Hi there. Ask us a question about your shop, delivery, or payments.");
  }
}

openButton.addEventListener("click", async () => {
  if (!dialog.open) {
    dialog.showModal();
    if (!transcript.dataset.loaded) {
      transcript.dataset.loaded = "true";
      await openConversation();
    }
    input.focus();
  }
});

closeButton.addEventListener("click", () => dialog.close());
dialog.addEventListener("click", (event) => {
  if (event.target === dialog) dialog.close();
});

form.addEventListener("submit", async (event) => {
  event.preventDefault();
  if (busy) return;
  const message = input.value.trim();
  if (!message) return;

  busy = true;
  input.value = "";
  addMessage("user", message);
  setStatus("Sending your message…");
  form.querySelector("button[type=submit]").disabled = true;
  try {
    const response = await fetch("/api/support/chat", {
      method: "POST",
      headers: { "Content-Type": "application/json", ...await getAuthHeaders() },
      body: JSON.stringify({ conversationId: conversationId || null, message }),
    });
    const result = await response.json();
    if (result.conversationId) {
      conversationId = result.conversationId;
      sessionStorage.setItem(conversationStorageKey, conversationId);
    }
    if (!response.ok) throw new Error(result.error || "We couldn’t send that message.");
    addMessage("assistant", result.answer);
    setStatus("");
  } catch (error) {
    setStatus(error.message || "The support assistant is temporarily unavailable.", true);
  } finally {
    busy = false;
    form.querySelector("button[type=submit]").disabled = false;
    input.focus();
  }
});

ticketForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  if (busy) return;
  busy = true;
  const submitButton = ticketForm.querySelector("button[type=submit]");
  submitButton.disabled = true;
  setStatus("Submitting your ticket…");
  const formData = new FormData(ticketForm);
  try {
    const response = await fetch("/api/support/chat", {
      method: "POST",
      headers: { "Content-Type": "application/json", ...await getAuthHeaders() },
      body: JSON.stringify({
        action: "create_ticket",
        contactName: formData.get("contactName"),
        email: formData.get("email"),
        category: formData.get("category"),
        subject: formData.get("subject"),
        message: formData.get("message"),
      }),
    });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || "We couldn’t submit your ticket.");
    conversationId = result.ticket.id;
    sessionStorage.setItem(conversationStorageKey, conversationId);
    transcript.replaceChildren();
    addMessage("assistant", `Your support ticket has been submitted. Reference: ${result.ticket.ticket_reference}. Keep this reference to track updates.`);
    setStatus(`Ticket ${result.ticket.ticket_reference} · Open`);
    ticketForm.reset();
    setSupportMode("chat");
  } catch (error) {
    setStatus(error.message || "We couldn’t submit your ticket.", true);
  } finally {
    busy = false;
    submitButton.disabled = false;
  }
});

trackForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  if (busy) return;
  busy = true;
  const submitButton = trackForm.querySelector("button[type=submit]");
  submitButton.disabled = true;
  setStatus("Looking up your ticket…");
  const reference = trackForm.elements.ticketReference.value.trim().toUpperCase();
  try {
    const response = await fetch(`/api/support/chat?ticketReference=${encodeURIComponent(reference)}`, {
      cache: "no-store",
      headers: await getAuthHeaders(),
    });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || "We couldn’t find that ticket.");
    transcript.replaceChildren();
    addMessage("assistant", `Ticket ${result.ticket.ticket_reference}: ${result.ticket.ticket_subject} · ${result.ticket.ticket_status}.`);
    result.messages.forEach(({ role, content }) => addMessage(role, content));
    setStatus(`Category: ${result.ticket.category} · Priority: ${result.ticket.priority}`);
    setSupportMode("chat");
  } catch (error) {
    setStatus(error.message || "We couldn’t find that ticket.", true);
  } finally {
    busy = false;
    submitButton.disabled = false;
  }
});

escalateButton.addEventListener("click", async () => {
  if (!conversationId || busy) {
    setStatus("Send a message first so we can link your support request.", true);
    return;
  }
  busy = true;
  escalateButton.disabled = true;
  setStatus("Connecting you with support…");
  try {
    const response = await fetch("/api/support/chat", {
      method: "POST",
      headers: { "Content-Type": "application/json", ...await getAuthHeaders() },
      body: JSON.stringify({ action: "escalate", conversationId, email: emailInput.value.trim() }),
    });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || "We couldn’t save your request.");
    setStatus(result.message);
    if (result.whatsappUrl) {
      escalationLink.href = result.whatsappUrl;
      escalationLink.dataset.visible = "true";
      escalationLink.focus();
    } else {
      escalationLink.removeAttribute("href");
      escalationLink.dataset.visible = "false";
    }
  } catch (error) {
    setStatus(error.message || "We couldn’t connect you with support.", true);
  } finally {
    busy = false;
    escalateButton.disabled = false;
  }
});
