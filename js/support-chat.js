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
const conversationStorageKey = "mysupermarket-support-conversation";
let conversationId = sessionStorage.getItem(conversationStorageKey) || "";
let busy = false;

function setStatus(message, isError = false) {
  status.textContent = message;
  status.dataset.state = isError ? "error" : "";
}

function addMessage(role, content) {
  const message = document.createElement("article");
  message.className = `support-message support-message-${role}`;
  message.setAttribute("aria-label", role === "assistant" ? "Support assistant" : "You");
  const label = document.createElement("strong");
  label.textContent = role === "assistant" ? "MySupermarket support" : "You";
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

escalateButton.addEventListener("click", async () => {
  if (!conversationId || busy) {
    setStatus("Send a message first so we can link your support request.", true);
    return;
  }
  busy = true;
  escalateButton.disabled = true;
  setStatus("Connecting you with support…");
  try {
    const response = await fetch("/api/support/escalate", {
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
