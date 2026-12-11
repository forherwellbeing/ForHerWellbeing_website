// Zoho CRM integration: pushes website inquiries and paid orders into Zoho CRM as Leads.
// If the ZOHO_* variables are not set, every function here quietly does nothing.

const DATA_CENTERS = {
  in: { accounts: 'https://accounts.zoho.in', api: 'https://www.zohoapis.in' },
  com: { accounts: 'https://accounts.zoho.com', api: 'https://www.zohoapis.com' },
  eu: { accounts: 'https://accounts.zoho.eu', api: 'https://www.zohoapis.eu' },
  au: { accounts: 'https://accounts.zoho.com.au', api: 'https://www.zohoapis.com.au' },
  jp: { accounts: 'https://accounts.zoho.jp', api: 'https://www.zohoapis.jp' },
};

const DC = DATA_CENTERS[(process.env.ZOHO_DC || 'in').toLowerCase()] || DATA_CENTERS.in;
const { ZOHO_CLIENT_ID, ZOHO_CLIENT_SECRET, ZOHO_REFRESH_TOKEN } = process.env;

const enabled = Boolean(ZOHO_CLIENT_ID && ZOHO_CLIENT_SECRET && ZOHO_REFRESH_TOKEN);
if (!enabled) {
  console.warn('[zoho] ZOHO_CLIENT_ID / ZOHO_CLIENT_SECRET / ZOHO_REFRESH_TOKEN not set. Zoho CRM sync is off.');
}

let cachedToken = null;
let cachedUntil = 0;

async function getAccessToken() {
  if (cachedToken && Date.now() < cachedUntil) return cachedToken;
  const body = new URLSearchParams({
    refresh_token: ZOHO_REFRESH_TOKEN,
    client_id: ZOHO_CLIENT_ID,
    client_secret: ZOHO_CLIENT_SECRET,
    grant_type: 'refresh_token',
  });
  const res = await fetch(`${DC.accounts}/oauth/v2/token`, { method: 'POST', body });
  const data = await res.json();
  if (!data.access_token) throw new Error('Zoho token refresh failed: ' + JSON.stringify(data));
  cachedToken = data.access_token;
  cachedUntil = Date.now() + ((data.expires_in || 3600) - 120) * 1000;
  return cachedToken;
}

function splitName(full) {
  const parts = String(full || '').trim().split(/\s+/);
  if (parts.length <= 1) return { First_Name: '', Last_Name: parts[0] || 'Website Visitor' };
  return { First_Name: parts.slice(0, -1).join(' '), Last_Name: parts[parts.length - 1] };
}

// Create the lead, or update it if one with the same email already exists.
// Match on email first, then phone, so a visitor who used the assistant (phone only) and later
// pays (email + phone) stays one lead in Zoho.
async function upsertLead(fields, dupFields = ['Email', 'Phone']) {
  const token = await getAccessToken();
  const res = await fetch(`${DC.api}/crm/v6/Leads/upsert`, {
    method: 'POST',
    headers: { Authorization: `Zoho-oauthtoken ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ data: [fields], duplicate_check_fields: dupFields }),
  });
  const data = await res.json();
  const row = data && data.data && data.data[0];
  if (!res.ok || !row || row.status !== 'success') {
    throw new Error('Zoho upsert failed: ' + JSON.stringify(data));
  }
  return row.details && row.details.id;
}

async function addNote(leadId, title, content) {
  const token = await getAccessToken();
  const res = await fetch(`${DC.api}/crm/v6/Leads/${leadId}/Notes`, {
    method: 'POST',
    headers: { Authorization: `Zoho-oauthtoken ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ data: [{ Note_Title: title, Note_Content: content }] }),
  });
  if (!res.ok) throw new Error('Zoho note failed: ' + (await res.text()));
}

// Tags mark where a woman is in her journey (they only ever add up), so CRM workflows and email
// sequences can start from them. A failed tag never blocks the lead itself.
async function addTags(leadId, names) {
  try {
    const token = await getAccessToken();
    const res = await fetch(`${DC.api}/crm/v6/Leads/actions/add_tags`, {
      method: 'POST',
      headers: { Authorization: `Zoho-oauthtoken ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ tags: names.filter(Boolean).map((name) => ({ name })), ids: [leadId] }),
    });
    if (!res.ok) console.warn('[zoho] add_tags:', res.status, (await res.text()).slice(0, 200));
  } catch (e) {
    console.warn('[zoho] add_tags failed:', e.message);
  }
}

// Called after a contact form submission is saved.
async function syncInquiry(inquiry) {
  if (!enabled) return;
  const leadId = await upsertLead({
    ...splitName(inquiry.name),
    Email: inquiry.email,
    Phone: inquiry.phone,
    Lead_Source: 'Website',
    Description: `Interest: ${inquiry.interest}\n\n${inquiry.message || '(no message)'}\n\nSubmitted: ${inquiry.submittedAt}`,
  });
  if (leadId) {
    await addNote(leadId, `Website inquiry: ${inquiry.interest}`, inquiry.message || '(no message)');
    await addTags(leadId, ['fhw-contact']);
  }
}

// Called once when Razorpay confirms an order is paid.
async function syncPaidOrder(order, paymentId) {
  if (!enabled) return;
  const amount = (order.amount / 100).toLocaleString('en-IN');
  const leadId = await upsertLead({
    ...splitName(order.name),
    Email: order.email,
    Phone: order.phone,
    Lead_Source: 'Website',
  });
  if (leadId) {
    await addNote(
      leadId,
      `PAID: ${order.planName} (INR ${amount})`,
      [
        `Plan: ${order.planName}`,
        `Amount: INR ${amount}`,
        `Razorpay payment ID: ${paymentId}`,
        `Paid at: ${order.paidAt}`,
      ].join('\n')
    );
    await addTags(leadId, ['fhw-paid', `fhw-paid-${order.planId}`, order.lang === 'te' ? 'fhw-telugu' : 'fhw-english']);
  }
}

// Called after the site's "Ask us" assistant intake (no email, so match on phone).
async function syncIntake(it) {
  if (!enabled) return;
  const leadId = await upsertLead({
    ...splitName(it.name),
    Phone: it.phone,
    City: it.city || undefined,
    Lead_Source: 'Website assistant',
    Description: `Concern: ${it.concern}\nAge: ${it.ageBand}\nLanguage: ${it.language}\nPage: ${it.page}\nUTM: ${it.utm || '-'}\nSubmitted: ${it.submittedAt}`,
  }, ['Phone']);
  if (leadId) {
    await addNote(leadId, 'Website assistant intake', `${it.concern} | ${it.language} | ${it.page}`);
    await addTags(leadId, ['fhw-ask', /telugu/i.test(it.language || '') ? 'fhw-telugu' : 'fhw-english']);
  }
}

// Called after the health check-in form (match on phone). The answers go into the lead's Description and a Note.
async function syncCheckin(rec) {
  if (!enabled) return;
  const skip = new Set(['id', 'studyId', 'name', 'phone', 'email', 'city', 'consentCare', 'page', 'utm', 'policy']);
  const lines = Object.entries(rec).filter(([k, v]) => !skip.has(k) && v !== '' && v != null && !(Array.isArray(v) && !v.length))
    .map(([k, v]) => `${k}: ${Array.isArray(v) ? v.join(', ') : v}`);
  const leadId = await upsertLead({
    ...splitName(rec.name),
    Phone: rec.phone,
    ...(rec.email ? { Email: rec.email } : {}),
    City: rec.city || undefined,
    Country: rec.country || undefined,
    Lead_Source: 'Website check-in',
    Description: `Concerns: ${(rec.concerns || []).join(', ') || '-'}\nAge: ${rec.ageBand}\nLanguage: ${rec.language || '-'}\nResearch consent: ${rec.consentResearch ? 'yes' : 'no'}\nPage: ${rec.page || '-'}\nUTM: ${rec.utm || '-'}`,
  }, ['Phone']);
  if (leadId) {
    await addNote(leadId, 'Health check-in answers', lines.join('\n'));
    await addTags(leadId, ['fhw-checkin', /telugu/i.test(rec.language || '') ? 'fhw-telugu' : 'fhw-english']);
  }
}

// Called once when someone starts the checkout and does not pay: the lead gets a note, so the follow-up shows in the CRM.
async function syncAbandonedCheckout(order) {
  if (!enabled) return;
  const leadId = await upsertLead({ ...splitName(order.name), Email: order.email, Phone: order.phone, Lead_Source: 'Website' });
  if (leadId) await addNote(leadId, `Started booking, did not pay: ${order.planName}`, `Started: ${order.createdAt}\nAmount: INR ${(order.amount / 100).toLocaleString('en-IN')}\nLanguage: ${order.lang === 'te' ? 'Telugu' : 'English'}\nPage: ${order.page || '-'}`);
  if (leadId) await addTags(leadId, ['fhw-unfinished-booking']);
}

module.exports = { syncInquiry, syncPaidOrder, syncIntake, enabled, syncCheckin, syncAbandonedCheckout };