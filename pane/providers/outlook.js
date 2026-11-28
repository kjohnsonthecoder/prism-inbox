// Outlook.com, Hotmail and Microsoft 365 mail through Microsoft Graph
// (delegated Mail.Read). Graph has no API that lists an Outlook.com
// account's aliases, so model.js infers them from recipients, seeded with
// the addresses this mailbox has sent from.

import { getJson, inlineCids } from './http.js';

const GRAPH = 'https://graph.microsoft.com/v1.0';
const FIELDS = 'id,subject,from,toRecipients,ccRecipients,receivedDateTime,isRead,bodyPreview,webLink';

const call = (token, url, headers) => getJson(url.startsWith('http') ? url : GRAPH + url, token, { label: 'Outlook', headers });

export async function profile(token) {
  const me = await call(token, '/me?$select=mail,userPrincipalName,otherMails');
  return { email: String(me.mail || me.userPrincipalName).toLowerCase(), other: me.otherMails || [] };
}

/** Addresses this mailbox has sent from (aliases show up here). */
export async function knownAddresses(token) {
  try {
    const r = await call(token, '/me/mailFolders/sentitems/messages?$top=50&$select=from');
    return [...new Set((r.value || []).map((m) => m.from?.emailAddress?.address?.toLowerCase()).filter(Boolean))];
  } catch { return []; }
}

const list = (recips) => (recips || []).map((r) => {
  const { name, address } = r.emailAddress || {};
  return name && name !== address ? `${name} <${address}>` : address;
}).filter(Boolean).join(', ');

function normalize(account, m) {
  const to = list(m.toRecipients);
  const cc = list(m.ccRecipients);
  const from = m.from?.emailAddress || {};
  return {
    key: `${account.id}|${m.id}`,
    id: m.id,
    account: account.id,
    provider: 'outlook',
    headers: { ...(to ? { To: to } : {}), ...(cc ? { Cc: cc } : {}) },
    fromName: from.name && from.name !== from.address ? from.name : '',
    fromAddress: (from.address || '').toLowerCase(),
    to,
    cc,
    subject: m.subject || '(no subject)',
    snippet: (m.bodyPreview || '').replace(/\s+/g, ' ').trim(),
    date: Date.parse(m.receivedDateTime) || 0,
    unread: !m.isRead,
    link: m.webLink,
  };
}

/** Newest `max` inbox messages. One Graph call per 100 messages. */
export async function loadInbox(account, token, max) {
  const out = new Map();
  let url = `/me/mailFolders/inbox/messages?$top=${Math.min(100, max)}&$select=${FIELDS}&$orderby=receivedDateTime desc`;
  while (url && out.size < max) {
    const page = await call(token, url);
    for (const m of page.value || []) if (out.size < max) out.set(m.id, normalize(account, m));
    url = page['@odata.nextLink'];
  }
  return out;
}

/** Full body for the reading pane, with inline images resolved. */
export async function loadBody(account, token, id) {
  const m = await call(token, `/me/messages/${encodeURIComponent(id)}?$select=body,hasAttachments`, {
    Prefer: 'outlook.body-content-type="html"',
  });
  const html = (m.body?.contentType || '').toLowerCase() === 'html';
  let body = m.body?.content || '';
  if (html && /cid:/i.test(body)) {
    try {
      const r = await call(token, `/me/messages/${encodeURIComponent(id)}/attachments?$filter=isInline eq true&$top=12`);
      const images = (r.value || [])
        .filter((a) => a.contentId && a.contentBytes && (a.size || 0) < 3_000_000)
        .map((a) => ({ cid: a.contentId.replace(/^<|>$/g, ''), type: a.contentType || 'image/png', base64: a.contentBytes }));
      body = inlineCids(body, images);
    } catch { /* images stay hidden */ }
  }
  return { html, body };
}


