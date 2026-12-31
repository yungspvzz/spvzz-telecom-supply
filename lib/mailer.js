// Gmail sending through Google OAuth (gmail.send scope only).
// Env: GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET, GOOGLE_REDIRECT_URI (optional), APP_URL (optional)
import { getSetting, setSetting, now } from './db.js';

export function gmailConfig() {
  const clientId = process.env.GOOGLE_CLIENT_ID || '';
  const clientSecret = process.env.GOOGLE_CLIENT_SECRET || '';
  return {
    clientId,
    clientSecret,
    configured: Boolean(clientId && clientSecret),
    redirectUri: process.env.GOOGLE_REDIRECT_URI || '',
  };
}

function requestBaseUrl(req) {
  // Behind a proxy (Render, Replit), prefer the forwarded protocol and host.
  const proto = String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim() || req.protocol || 'http';
  const host = String(req.headers['x-forwarded-host'] || '').split(',')[0].trim() || req.get('host');
  return `${proto}://${host}`;
}

export function redirectUriFor(req) {
  const cfg = gmailConfig();
  if (cfg.redirectUri) return cfg.redirectUri;
  const base = process.env.APP_URL || requestBaseUrl(req);
  return base.replace(/\/$/, '') + '/auth/google/callback';
}

function tokens() {
  try { return JSON.parse(getSetting('gmail_tokens') || 'null'); } catch { return null; }
}

export function gmailStatus(req) {
  const cfg = gmailConfig();
  const t = tokens();
  return {
    configured: cfg.configured,
    connected: Boolean(t && t.refresh_token),
    email: getSetting('gmail_email') || '',
    connected_at: getSetting('gmail_connected_at') || '',
    last_error: getSetting('gmail_last_error') || '',
    redirect_uri: redirectUriFor(req),
  };
}

export function buildAuthUrl(req, state) {
  const cfg = gmailConfig();
  const params = new URLSearchParams({
    client_id: cfg.clientId,
    redirect_uri: redirectUriFor(req),
    response_type: 'code',
    scope: 'openid email https://www.googleapis.com/auth/gmail.send',
    access_type: 'offline',
    prompt: 'consent',
    include_granted_scopes: 'true',
    state,
  });
  return 'https://accounts.google.com/o/oauth2/v2/auth?' + params.toString();
}

export async function handleOAuthCallback(req, code) {
  const cfg = gmailConfig();
  const body = new URLSearchParams({
    code,
    client_id: cfg.clientId,
    client_secret: cfg.clientSecret,
    redirect_uri: redirectUriFor(req),
    grant_type: 'authorization_code',
  });
  const res = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body,
  });
  const data = await res.json();
  if (!res.ok || !data.refresh_token) {
    throw new Error(data.error_description || data.error || 'Google did not return a refresh token. Remove the app access in your Google account and try again.');
  }
  let email = '';
  try {
    const info = await fetch('https://www.googleapis.com/oauth2/v3/userinfo', { headers: { Authorization: `Bearer ${data.access_token}` } });
    const ui = await info.json();
    email = ui.email || '';
  } catch { /* email is optional */ }
  const stored = {
    refresh_token: data.refresh_token,
    access_token: data.access_token,
    expiry: Date.now() + (Number(data.expires_in || 3600) - 120) * 1000,
    scope: data.scope || '',
  };
  setSetting('gmail_tokens', JSON.stringify(stored));
  setSetting('gmail_email', email);
  setSetting('gmail_connected_at', now());
  setSetting('gmail_last_error', '');
  return email;
}

export function disconnectGmail() {
  setSetting('gmail_tokens', '');
  setSetting('gmail_email', '');
  setSetting('gmail_connected_at', '');
  setSetting('gmail_last_error', '');
}

async function accessToken() {
  const cfg = gmailConfig();
  const t = tokens();
  if (!t || !t.refresh_token) throw new Error('Gmail is not connected. Connect it in Settings first.');
  if (t.access_token && t.expiry && t.expiry > Date.now()) return t.access_token;
  const res = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      client_id: cfg.clientId,
      client_secret: cfg.clientSecret,
      refresh_token: t.refresh_token,
      grant_type: 'refresh_token',
    }),
  });
  const data = await res.json();
  if (!res.ok) {
    setSetting('gmail_last_error', data.error_description || data.error || 'Token refresh failed');
    throw new Error('Gmail sign-in expired or was revoked. Reconnect Gmail in Settings. (' + (data.error || res.status) + ')');
  }
  t.access_token = data.access_token;
  t.expiry = Date.now() + (Number(data.expires_in || 3600) - 120) * 1000;
  setSetting('gmail_tokens', JSON.stringify(t));
  return t.access_token;
}

const clean = (s) => String(s || '').replace(/[\r\n]+/g, ' ').trim();
function encodeHeader(s) {
  const v = clean(s);
  if (/^[\x20-\x7E]*$/.test(v)) return v;
  return '=?UTF-8?B?' + Buffer.from(v, 'utf8').toString('base64') + '?=';
}

export async function sendViaGmail({ to, subject, body, replyTo, fromName }) {
  if (!to || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(to)) throw new Error('This message has no valid recipient email address.');
  const token = await accessToken();
  const sender = getSetting('gmail_email') || 'me';
  const from = fromName ? `${encodeHeader(fromName)} <${sender}>` : sender;
  const lines = [
    `From: ${from}`,
    `To: ${clean(to)}`,
    replyTo ? `Reply-To: ${clean(replyTo)}` : null,
    `Subject: ${encodeHeader(subject)}`,
    'MIME-Version: 1.0',
    'Content-Type: text/plain; charset="UTF-8"',
    'Content-Transfer-Encoding: 8bit',
    '',
    String(body || '').replace(/\r?\n/g, '\r\n'),
  ].filter((l) => l !== null);
  const raw = Buffer.from(lines.join('\r\n'), 'utf8').toString('base64url');
  const res = await fetch('https://gmail.googleapis.com/gmail/v1/users/me/messages/send', {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ raw }),
  });
  const data = await res.json();
  if (!res.ok) {
    const msg = data.error && data.error.message ? data.error.message : 'Gmail send failed';
    setSetting('gmail_last_error', msg);
    throw new Error('Gmail: ' + msg);
  }
  setSetting('gmail_last_error', '');
  return { id: data.id || '', threadId: data.threadId || '' };
}
