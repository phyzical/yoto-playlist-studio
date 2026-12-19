const LOGIN = 'https://login.yotoplay.com';
const PENDING = 'studio.oauth';
const SESSION = 'studio.session';
let tokens;

function base64url(bytes) {
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function redirectUri() {
  return `${location.origin}${import.meta.env.BASE_URL}`;
}

export async function beginLogin(clientId) {
  if (!clientId.trim()) throw new Error('Enter your Yoto developer client ID first.');
  const verifier = base64url(crypto.getRandomValues(new Uint8Array(32)));
  const state = base64url(crypto.getRandomValues(new Uint8Array(32)));
  const challenge = base64url(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier))));
  sessionStorage.setItem(PENDING, JSON.stringify({ verifier, state, clientId: clientId.trim(), created: Date.now() }));
  const params = new URLSearchParams({
    audience: 'https://api.yotoplay.com', scope: 'user:content:manage user:content:view',
    response_type: 'code', client_id: clientId.trim(),
    code_challenge: challenge, code_challenge_method: 'S256',
    redirect_uri: redirectUri(), state,
  });
  location.assign(`${LOGIN}/authorize?${params}`);
}

export async function finishLogin() {
  const params = new URLSearchParams(location.search);
  if (!params.has('code') && !params.has('error')) return;
  const stored = sessionStorage.getItem(PENDING);
  sessionStorage.removeItem(PENDING);
  history.replaceState(null, '', redirectUri());
  const pending = stored ? JSON.parse(stored) : null;
  if (!pending || params.get('state') !== pending.state || Date.now() - pending.created > 600000) {
    throw new Error('The sign-in session is invalid or expired. Please connect again.');
  }
  if (params.has('error')) throw new Error('Yoto sign-in was declined or failed. Please try again.');
  const response = await fetch(`${LOGIN}/oauth/token`, {
    method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'authorization_code', client_id: pending.clientId,
      code_verifier: pending.verifier, code: params.get('code'), redirect_uri: redirectUri(),
    }),
    signal: AbortSignal.timeout(60000),
  });
  if (!response.ok) throw new Error(`Yoto sign-in failed (${response.status}). Check your client ID, allowed origin, and callback URL.`);
  const data = await response.json();
  if (typeof data.access_token !== 'string' || !Number.isFinite(data.expires_in) || data.expires_in <= 0) {
    throw new Error('Yoto returned an invalid sign-in response.');
  }
  tokens = { accessToken: data.access_token, expiresAt: Date.now() + data.expires_in * 1000 };
  sessionStorage.setItem(SESSION, JSON.stringify(tokens));
}

export function accessToken() {
  if (!tokens) {
    const saved = sessionStorage.getItem(SESSION);
    tokens = saved ? JSON.parse(saved) : null;
  }
  if (!tokens?.accessToken || tokens.expiresAt <= Date.now() + 30000) {
    throw new Error('Connect to Yoto again: your session is missing or has expired.');
  }
  return tokens.accessToken;
}

export function isConnected() {
  return Boolean(tokens?.accessToken && tokens.expiresAt > Date.now() + 30000);
}

export function restoreSession() {
  const saved = sessionStorage.getItem(SESSION);
  tokens = saved ? JSON.parse(saved) : null;
}

export function disconnect() {
  tokens = null;
  sessionStorage.removeItem(SESSION);
  sessionStorage.removeItem(PENDING);
}
