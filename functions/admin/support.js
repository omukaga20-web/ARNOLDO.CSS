const { adminRequest, getSignedInUser, isAdministratorEmail } = require("../../lib/customer-account");
const { isSameOrigin, sendJson } = require("../../lib/http");
const { sendCustomerReplyNotification } = require("../../lib/support-email");

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const STATUSES = new Set(["open", "in_progress", "waiting_on_customer", "resolved", "closed"]);
const PRIORITIES = new Set(["low", "normal", "high", "urgent"]);
const DEFAULT_SETTINGS = {
  ai_enabled: true,
  greeting: "Hi there. How can we help with your shop today?",
  whatsapp_number: null,
  whatsapp_enabled: false,
  whatsapp_welcome_message: "Hello FAIDI STORES, I need assistance with your products, orders or services.",
  default_contact: null,
  agent_status: "offline",
};

function requestBody(req) {
  return typeof req.body === "string" ? JSON.parse(req.body || "{}") : req.body || {};
}

async function resolveSupportAccess(req) {
  const user = await getSignedInUser(req);
  if (!user || user.aal !== "aal2") return null;
  if (await isAdministratorEmail(user.email)) return { user, isSuperAdmin: true };
  const [staff] = await adminRequest(`admin_staff?user_id=eq.${encodeURIComponent(user.id)}&is_active=eq.true&role=eq.manager&select=user_id,role&limit=1`);
  return staff ? { user, isSuperAdmin: false } : null;
}

async function listSupportManagers() {
  const staff = await adminRequest("admin_staff?role=eq.manager&select=user_id,role,is_active,created_at,updated_at&order=created_at.asc");
  const ids = staff.map(({ user_id: userId }) => userId).filter((userId) => UUID.test(userId));
  const profiles = ids.length
    ? await adminRequest(`customer_profiles?user_id=in.(${ids.map(encodeURIComponent).join(",")})&select=user_id,email,full_name&limit=200`)
    : [];
  const profileById = new Map(profiles.map((profile) => [profile.user_id, profile]));
  const admins = await adminRequest("customer_admins?select=email,created_at&order=created_at.asc");
  const adminEmails = admins.map(({ email }) => String(email || "").trim().toLowerCase()).filter(Boolean);
  const adminProfiles = adminEmails.length
    ? await adminRequest(`customer_profiles?email=in.(${adminEmails.map(encodeURIComponent).join(",")})&select=user_id,email,full_name&limit=200`)
    : [];
  const profileByEmail = new Map(adminProfiles.map((profile) => [String(profile.email || "").trim().toLowerCase(), profile]));
  const superAdmins = adminEmails.map((email) => {
    const profile = profileByEmail.get(email);
    return {
      email,
      full_name: profile?.full_name || "",
      user_id: profile?.user_id || null,
      created_at: admins.find((admin) => String(admin.email || "").trim().toLowerCase() === email)?.created_at || null,
    };
  });
  const managers = staff.map((member) => {
    const profile = profileById.get(member.user_id);
    const email = String(profile?.email || "").trim().toLowerCase();
    return {
      user_id: member.user_id,
      email,
      full_name: profile?.full_name || "",
      is_active: member.is_active,
      is_super_admin: adminEmails.includes(email),
      created_at: member.created_at,
      updated_at: member.updated_at,
    };
  });
  return { superAdmins, managers };
}

async function updateSupportManager(access, body) {
  if (!access.isSuperAdmin) return { status: 403, error: "Only a Super Admin can assign or revoke support manager access." };
  const email = typeof body.email === "string" ? body.email.trim().toLowerCase() : "";
  if (!EMAIL.test(email) || email.length > 254) return { status: 400, error: "Enter a valid email address for an existing account." };
  if (typeof body.is_active !== "boolean") return { status: 400, error: "Choose whether support manager access should be active." };

  const [profile] = await adminRequest(`customer_profiles?email=eq.${encodeURIComponent(email)}&select=user_id,email&limit=1`);
  if (!profile?.user_id) return { status: 404, error: "No customer account was found with that email address." };
  const [existing] = await adminRequest(`admin_staff?user_id=eq.${encodeURIComponent(profile.user_id)}&select=user_id,role&limit=1`);

  if (body.is_active) {
    if (existing && existing.role !== "manager") {
      return { status: 409, error: "This account already has a different staff role. Change that role before granting support access." };
    }
    await adminRequest("admin_staff?on_conflict=user_id", {
      method: "POST",
      headers: { Prefer: "resolution=merge-duplicates,return=minimal" },
      body: JSON.stringify({
        user_id: profile.user_id,
        role: "manager",
        is_active: true,
        created_by: access.user.id,
        updated_at: new Date().toISOString(),
      }),
    });
  } else {
    if (!existing) return { status: 404, error: "This account is not a support manager." };
    await adminRequest(`admin_staff?user_id=eq.${encodeURIComponent(profile.user_id)}`, {
      method: "PATCH",
      headers: { Prefer: "return=minimal" },
      body: JSON.stringify({ is_active: false, updated_at: new Date().toISOString() }),
    });
  }

  return { status: 200, data: { ...(await listSupportManagers()), canManage: true } };
}

async function getSettings() {
  const [settings] = await adminRequest("support_settings?id=eq.true&select=ai_enabled,greeting,whatsapp_number,whatsapp_enabled,whatsapp_welcome_message,default_contact,agent_status&limit=1");
  return { ...DEFAULT_SETTINGS, ...(settings || {}) };
}

async function updateSettings(body) {
  const patch = {};
  if (Object.hasOwn(body, "ai_enabled")) {
    if (typeof body.ai_enabled !== "boolean") throw new TypeError("AI availability must be enabled or disabled.");
    patch.ai_enabled = body.ai_enabled;
  }
  if (Object.hasOwn(body, "greeting")) {
    if (typeof body.greeting !== "string" || body.greeting.trim().length < 1 || body.greeting.trim().length > 240) throw new TypeError("The greeting must be 1–240 characters.");
    patch.greeting = body.greeting.trim();
  }
  if (Object.hasOwn(body, "whatsapp_number")) {
    const number = typeof body.whatsapp_number === "string" ? body.whatsapp_number.trim() : "";
    if (number && !/^254[17][0-9]{8}$/.test(number)) throw new TypeError("Enter a Kenyan mobile number in 2547XXXXXXXX or 2541XXXXXXXX format.");
    patch.whatsapp_number = number || null;
  }
  if (Object.hasOwn(body, "whatsapp_enabled")) {
    if (typeof body.whatsapp_enabled !== "boolean") throw new TypeError("WhatsApp availability must be enabled or disabled.");
    patch.whatsapp_enabled = body.whatsapp_enabled;
  }
  if (Object.hasOwn(body, "whatsapp_welcome_message")) {
    if (typeof body.whatsapp_welcome_message !== "string" || body.whatsapp_welcome_message.trim().length < 1 || body.whatsapp_welcome_message.trim().length > 500) throw new TypeError("The WhatsApp welcome message must be 1–500 characters.");
    patch.whatsapp_welcome_message = body.whatsapp_welcome_message.trim();
  }
  if (Object.hasOwn(body, "default_contact")) {
    const contact = typeof body.default_contact === "string" ? body.default_contact.trim() : "";
    if (contact.length > 254 || (contact && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(contact))) throw new TypeError("Enter a valid email address for support notifications.");
    patch.default_contact = contact || null;
  }
  if (Object.hasOwn(body, "agent_status")) {
    if (!new Set(["online", "offline", "busy"]).has(body.agent_status)) throw new TypeError("Choose a valid agent status.");
    patch.agent_status = body.agent_status;
  }
  if (!Object.keys(patch).length) throw new TypeError("Choose at least one support setting to update.");
  patch.updated_at = new Date().toISOString();
  await adminRequest("support_settings?id=eq.true", {
    method: "PATCH",
    headers: { Prefer: "return=minimal" },
    body: JSON.stringify(patch),
  });
  return getSettings();
}

module.exports = async function adminSupport(req, res) {
  res.setHeader("Cache-Control", "no-store");
  if (!["GET", "PATCH"].includes(req.method)) {
    res.setHeader("Allow", "GET, PATCH");
    return sendJson(res, 405, { error: "Method not allowed." });
  }
  if (req.method === "PATCH" && !isSameOrigin(req)) return sendJson(res, 403, { error: "Request origin could not be verified." });

  try {
    const access = await resolveSupportAccess(req);
    if (!access) return sendJson(res, 403, { error: "Active support manager access is required." });
    const resource = String(req.query?.resource || "tickets");

    if (resource === "managers") {
      if (req.method === "GET") return sendJson(res, 200, { ...(await listSupportManagers()), canManage: access.isSuperAdmin });
      let body;
      try { body = requestBody(req); } catch { return sendJson(res, 400, { error: "Enter valid support manager details." }); }
      const result = await updateSupportManager(access, body);
      if (result.error) return sendJson(res, result.status, { error: result.error });
      return sendJson(res, result.status, result.data);
    }

    if (resource === "settings") {
      if (req.method === "GET") return sendJson(res, 200, { settings: await getSettings() });
      let body;
      try { body = requestBody(req); } catch { return sendJson(res, 400, { error: "Enter valid support settings." }); }
      try { return sendJson(res, 200, { settings: await updateSettings(body) }); }
      catch (error) {
        if (error instanceof TypeError) return sendJson(res, 400, { error: error.message });
        throw error;
      }
    }

    if (resource !== "tickets") return sendJson(res, 404, { error: "Support resource not found." });
    if (req.method === "GET") {
      const tickets = await adminRequest("support_conversations?or=(ticket_subject.not.is.null,escalated.eq.true)&select=id,ticket_reference,ticket_subject,contact_name,contact_email,contact_phone,category,priority,ticket_status,channel,escalated,assigned_to,created_at,updated_at&order=updated_at.desc&limit=100");
      if (!tickets.length) return sendJson(res, 200, { tickets: [] });
      const ids = tickets.map(({ id }) => id).filter((id) => UUID.test(id));
      const messages = ids.length
        ? await adminRequest(`support_messages?conversation_id=in.(${ids.map(encodeURIComponent).join(",")})&select=id,conversation_id,role,content,created_at,is_read&order=created_at.asc&limit=1000`)
        : [];
      const byConversation = new Map();
      for (const message of messages) {
        const list = byConversation.get(message.conversation_id) || [];
        list.push(message);
        byConversation.set(message.conversation_id, list);
      }
      return sendJson(res, 200, { tickets: tickets.map((ticket) => ({ ...ticket, messages: byConversation.get(ticket.id) || [] })) });
    }

    let body;
    try { body = requestBody(req); } catch { return sendJson(res, 400, { error: "Enter valid ticket details." }); }
    const id = typeof body.id === "string" ? body.id : "";
    if (!UUID.test(id)) return sendJson(res, 400, { error: "Choose a valid ticket." });
    if (body.action === "reply") {
      const content = typeof body.message === "string" ? body.message.trim() : "";
      if (!content || content.length > 1600) return sendJson(res, 400, { error: "Reply must be between 1 and 1600 characters." });
    const [ticket] = await adminRequest(`support_conversations?id=eq.${encodeURIComponent(id)}&select=id,ticket_reference,ticket_subject,contact_email&limit=1`);
    if (!ticket) return sendJson(res, 404, { error: "Ticket not found." });
    await adminRequest("support_messages", {
      method: "POST",
      headers: { Prefer: "return=minimal" },
      body: JSON.stringify({ conversation_id: id, role: "assistant", content, is_read: true }),
    });
    await adminRequest(`support_conversations?id=eq.${encodeURIComponent(id)}`, {
      method: "PATCH",
      headers: { Prefer: "return=minimal" },
      body: JSON.stringify({ updated_at: new Date().toISOString() }),
    });
    let customerNotified = false;
    if (ticket.contact_email) {
      try {
        await sendCustomerReplyNotification({
          to: ticket.contact_email,
          ticketReference: ticket.ticket_reference,
          subject: ticket.ticket_subject || "Support request",
          message: content,
        });
        customerNotified = true;
      } catch (error) {
        console.error("[support-email] customer_reply_notification_failed", { category: error?.message || "unknown_error" });
      }
    }
    return sendJson(res, 201, { replied: true, customerNotified });

    }
    const patch = { updated_at: new Date().toISOString() };
    if (Object.hasOwn(body, "ticket_status")) {
      if (!STATUSES.has(body.ticket_status)) return sendJson(res, 400, { error: "Choose a valid ticket status." });
      patch.ticket_status = body.ticket_status;
    }
    if (Object.hasOwn(body, "priority")) {
      if (!PRIORITIES.has(body.priority)) return sendJson(res, 400, { error: "Choose a valid priority." });
      patch.priority = body.priority;
    }
    if (Object.hasOwn(body, "assigned_to")) {
      if (body.assigned_to !== null && body.assigned_to !== access.user.id) return sendJson(res, 400, { error: "Tickets may only be assigned to you or left unassigned." });
      patch.assigned_to = body.assigned_to;
    }
    if (Object.keys(patch).length === 1) return sendJson(res, 400, { error: "Choose a ticket field to update." });
    const updated = await adminRequest(`support_conversations?id=eq.${encodeURIComponent(id)}&select=id,ticket_reference,ticket_status,priority,assigned_to,updated_at`, {
      method: "PATCH",
      headers: { Prefer: "return=representation" },
      body: JSON.stringify(patch),
    });
    if (!updated?.length) return sendJson(res, 404, { error: "Ticket not found." });
    return sendJson(res, 200, { ticket: updated[0] });
  } catch (error) {
    console.error("[admin-support] request_failed", { category: error?.message || "unknown_error" });
    return sendJson(res, 503, { error: "Support administration is temporarily unavailable." });
  }
};
