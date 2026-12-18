import { afterEach, describe, expect, it, vi } from 'vitest';
import { readRuntimeClientId } from './runtime-config.js';

describe('runtime configuration', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('loads and trims the runtime Yoto client ID', async () => {
    const fetch = vi.fn().mockResolvedValue({ ok: true, text: async () => 'public-client-id\n' });
    vi.stubGlobal('fetch', fetch);

    await expect(readRuntimeClientId()).resolves.toBe('public-client-id');
    expect(fetch).toHaveBeenCalledWith(`${import.meta.env.BASE_URL}runtime-client-id.txt`, { cache: 'no-store' });
  });

  it('reports an unsuccessful runtime configuration response', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: false, status: 500 }));

    await expect(readRuntimeClientId()).rejects.toThrow('Could not load runtime configuration (500).');
  });
});
