const { getEmailConfig, sendResendEmail } = require("./auth-email");

function escapeHtml(value) {
  return String(value ?? "").replace(/[&<>\"']/g, (character) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;",
  })[character]);
}

function safeSubject(value) {
  return String(value ?? "").replace(/[\r\n\t]+/g, " ").trim().slice(0, 160);
}

function messageBlock(message) {
  return `<div style="white-space:pre-wrap;line-height:1.6">${escapeHtml(message)}</div>`;
}

async function sendNewTicketNotification({ to, ticketReference, subject, customerName, customerEmail, message }) {
  const recipient = to || getEmailConfig().supportEmail;
  const safeReference = safeSubject(ticketReference);
  return sendResendEmail({
    to: recipient,
    subject: `New support ticket ${safeReference}: ${safeSubject(subject)}`,
    html: `<h1>New support ticket</h1><p><strong>Ticket:</strong> ${escapeHtml(safeReference)}</p><p><strong>Subject:</strong> ${escapeHtml(subject)}</p><p><strong>Customer:</strong> ${escapeHtml(customerName)} (${escapeHtml(customerEmail)})</p><h2>Message</h2>${messageBlock(message)}`,
  });
}

async function sendCustomerReplyNotification({ to, ticketReference, subject, message }) {
  const safeReference = safeSubject(ticketReference);
  return sendResendEmail({
    to,
    subject: `A reply to your FAIDI STORES support ticket ${safeReference}`,
    html: `<h1>Our support team replied</h1><p>There is a new reply to ticket <strong>${escapeHtml(safeReference)}</strong> about “${escapeHtml(subject)}”.</p>${messageBlock(message)}<p>Reply to this email or contact support if you need more help.</p>`,
  });
}

module.exports = { sendCustomerReplyNotification, sendNewTicketNotification };
