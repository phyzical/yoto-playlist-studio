import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest';
import { accessToken, beginLogin, disconnect, finishLogin, restoreSession } from './auth.js';

let storage;
beforeEach(() => {
  storage = new Map();
  vi.stubGlobal('sessionStorage', {
    getItem: (key) => storage.get(key) ?? null,
    setItem: (key, value) => storage.set(key, value),
    removeItem: (key) => storage.delete(key),
  });
  vi.stubGlobal('location', { origin: 'https://studio.example', search: '', assign: vi.fn() });
  vi.stubGlobal('history', { replaceState: vi.fn() });
  vi.stubGlobal('fetch', vi.fn());
  disconnect();
});
afterEach(() => vi.unstubAllGlobals());

describe('Yoto PKCE', () => {
  it('requests MYO management and explicit content viewing with fresh state and a SHA-256 challenge', async () => {
    await beginLogin(' public-id ');
    const url = new URL(location.assign.mock.calls[0][0]);
    const pending = JSON.parse(storage.get('studio.oauth'));
    expect(url.origin).toBe('https://login.yotoplay.com');
    expect(url.searchParams.get('scope')).toBe('user:content:manage user:content:view');
    expect(url.searchParams.get('state')).toBe(pending.state);
    expect(url.searchParams.get('code_challenge_method')).toBe('S256');
    const digest = Buffer.from(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(pending.verifier))).toString('base64url');
    expect(url.searchParams.get('code_challenge')).toBe(digest);
    expect(url.searchParams.get('redirect_uri')).toBe('https://studio.example/');
  });
  it('rejects a mismatched callback state without exchanging the code', async () => {
    await beginLogin('public-id');
    location.search = '?code=code&state=wrong';
    await expect(finishLogin()).rejects.toThrow('invalid or expired');
    expect(fetch).not.toHaveBeenCalled();
    expect(storage.has('studio.oauth')).toBe(false);
  });
  it('exchanges the code with its verifier, restores the tab session, and clears it on disconnect', async () => {
    await beginLogin('public-id');
    const pending = JSON.parse(storage.get('studio.oauth'));
    location.search = `?code=auth-code&state=${pending.state}`;
    fetch.mockResolvedValue(new Response(JSON.stringify({ access_token: 'token', expires_in: 3600 })));
    await finishLogin();
    expect(fetch.mock.calls[0][1].body.get('code_verifier')).toBe(pending.verifier);
    expect(fetch.mock.calls[0][1].body.get('code')).toBe('auth-code');
    restoreSession();
    expect(accessToken()).toBe('token');
    disconnect();
    expect(storage.size).toBe(0);
    expect(() => accessToken()).toThrow('expired');
  });
  it('rejects expired authentication attempts', async () => {
    storage.set('studio.oauth', JSON.stringify({ state: 'old', created: Date.now() - 600001 }));
    location.search = '?code=code&state=old';
    await expect(finishLogin()).rejects.toThrow('expired');
  });
});
