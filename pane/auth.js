// Sign-in for Prism Pane. Both providers use a full-page redirect back to
// this page (no popups, so browser popup blockers and cross-origin opener
// policies never get in the way). Nothing here talks to a Prism server:
// there isn't one.
//
// Google: OAuth implicit flow for browser apps. Google gives browser apps
//   one-hour tokens with no refresh token, so Gmail asks for a one-click
//   reconnect every hour.
// Microsoft: authorization code flow with PKCE for single-page apps. The
//   refresh token keeps Outlook signed in for about a day.
//
// Tokens live in sessionStorage, which the browser clears when the tab or
// app window closes.

export const GOOGLE_SCOPE = 'https://www.googleapis.com/auth/gmail.readonly';
export const GOOGLE_CAL_SCOPE = 'https://www.googleapis.com/auth/calendar.readonly';
const GOOGLE_SCOPES = `${GOOGLE_SCOPE} ${GOOGLE_CAL_SCOPE}`;
export const MS_SCOPE = 'openid offline_access https://graph.microsoft.com/User.Read https://graph.microsoft.com/Mail.Read https://graph.microsoft.com/Calendars.Read';

/** Did this sign-in include calendar access? (People can untick it.) */
export function hasCalendar(token) {
  if (!token) return false;
  if (!token.scopes) return true; // unknown: try, and let the API say no
  return /calendar\.readonly|Calendars\.Read/i.test(token.scopes);
}
const MS_AUTHORITY = 'https://login.microsoftonline.com/common/oauth2/v2.0';

/** The URL this page is served from, which is also the OAuth redirect URI. */
export function redirectUri() {
  return location.origin + location.pathname.replace(/index\.html$/, '');
}

function b64url(bytes) {
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function randomString(n = 32) {
  return b64url(crypto.getRandomValues(new Uint8Array(n)));
}

async function sha256(text) {
  return new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)));
}

function remember(state, data) {
  sessionStorage.setItem(`pp.auth.${state}`, JSON.stringify(data));
}

function recall(state) {
  const key = `pp.auth.${state}`;
  const raw = sessionStorage.getItem(key);
  sessionStorage.removeItem(key);
  return raw ? JSON.parse(raw) : null;
}

/** Send the browser to Google's sign-in. `loginHint` reconnects one account. */
export function startGoogle(clientId, { loginHint } = {}) {
  const state = randomString(16);
  remember(state, { provider: 'gmail', loginHint });
  const url = new URL('https://accounts.google.com/o/oauth2/v2/auth');
  url.search = new URLSearchParams({
    client_id: clientId,
    redirect_uri: redirectUri(),
    response_type: 'token',
    scope: GOOGLE_SCOPES,
    include_granted_scopes: 'true',
    state,
    ...(loginHint ? { login_hint: loginHint } : { prompt: 'select_account' }),
  }).toString();
  location.assign(url.toString());
}

/** Send the browser to Microsoft's sign-in. */
export async function startMicrosoft(clientId, { loginHint } = {}) {
  const state = randomString(16);
  const verifier = randomString(48);
  remember(state, { provider: 'outlook', loginHint, verifier });
  const url = new URL(`${MS_AUTHORITY}/authorize`);
  url.search = new URLSearchParams({
    client_id: clientId,
    redirect_uri: redirectUri(),
    response_type: 'code',
    response_mode: 'query',
    scope: MS_SCOPE,
    state,
    code_challenge: b64url(await sha256(verifier)),
    code_challenge_method: 'S256',
    ...(loginHint ? { login_hint: loginHint } : { prompt: 'select_account' }),
  }).toString();
  location.assign(url.toString());
}

async function msToken(clientId, body) {
  const res = await fetch(`${MS_AUTHORITY}/token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ client_id: clientId, scope: MS_SCOPE, ...body }),
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok || !json.access_token) {
    throw new Error(json.error_description?.split('\r\n')[0] || json.error || `Microsoft sign-in failed (${res.status})`);
  }
  return {
    access: json.access_token,
    refresh: json.refresh_token || body.refresh_token || null,
    expiresAt: Date.now() + Number(json.expires_in || 3600) * 1000,
    scopes: json.scope || '',
  };
}

/** Swap a Microsoft refresh token for a fresh access token. */
export function refreshMicrosoft(clientId, refreshToken) {
  return msToken(clientId, { grant_type: 'refresh_token', refresh_token: refreshToken });
}

/**
 * If this page load is the return trip from a sign-in, finish it and clean
 * the URL. Returns { provider, token, loginHint } or null.
 */
export async function handleRedirect(config) {
  const hash = new URLSearchParams(location.hash.slice(1));
  const query = new URLSearchParams(location.search);
  const params = hash.get('state') ? hash : query.get('state') ? query : null;
  if (!params) return null;
  history.replaceState(null, '', redirectUri());

  const pending = recall(params.get('state'));
  if (!pending) throw new Error('That sign-in link expired or was opened in another tab. Try again.');
  const error = params.get('error');
  if (error) {
    if (error === 'access_denied') throw new Error('Sign-in was cancelled.');
    throw new Error(params.get('error_description') || error);
  }

  if (pending.provider === 'gmail') {
    const granted = params.get('scope') || '';
    if (!granted.includes(GOOGLE_SCOPE)) {
      throw new Error('Google sign-in finished without Gmail access. Try again and tick the box that lets Prism Pane read your email.');
    }
    return {
      provider: 'gmail',
      loginHint: pending.loginHint,
      token: {
        access: params.get('access_token'),
        expiresAt: Date.now() + Number(params.get('expires_in') || 3600) * 1000,
        scopes: granted,
      },
    };
  }

  const token = await msToken(config.microsoftClientId, {
    grant_type: 'authorization_code',
    code: params.get('code'),
    redirect_uri: redirectUri(),
    code_verifier: pending.verifier,
  });
  return { provider: 'outlook', loginHint: pending.loginHint, token };
}

// ---------- token storage (session only) ----------

export function saveToken(accountId, token) {
  sessionStorage.setItem(`pp.token.${accountId}`, JSON.stringify(token));
}

export function loadToken(accountId) {
  try { return JSON.parse(sessionStorage.getItem(`pp.token.${accountId}`)); } catch { return null; }
}

export function dropToken(accountId) {
  sessionStorage.removeItem(`pp.token.${accountId}`);
}
