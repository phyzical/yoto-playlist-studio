import { File } from 'node:buffer';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { allSelectableJellyfinItems, connectJellyfin, isJellyfinMedia, jellyfinFilename, savedJellyfinServer, saveJellyfinServer } from './jellyfin.js';
import { checkSource } from './media.js';

const json = (body, status = 200) => new Response(JSON.stringify(body), { status });
const login = () => json({ AccessToken: 'secret-token', User: { Id: 'user-id' } });

beforeEach(() => {
  vi.stubGlobal('fetch', vi.fn());
  vi.stubGlobal('File', File);
});
afterEach(() => vi.unstubAllGlobals());

describe('Jellyfin import', () => {
  it('stores and restores only the server URL in a persistent secure cookie', () => {
    vi.stubGlobal('document', { cookie: '' });
    vi.stubGlobal('location', { protocol: 'https:' });
    saveJellyfinServer('https://example.test/jellyfin path/');
    expect(savedJellyfinServer()).toBe('https://example.test/jellyfin path/');
    expect(document.cookie).toContain('Max-Age=31536000');
    expect(document.cookie).toContain('SameSite=Lax; Secure');
  });

  it('reports blocked or malformed server cookies', () => {
    vi.stubGlobal('document', { get cookie() { return ''; }, set cookie(value) {} });
    vi.stubGlobal('location', { protocol: 'http:' });
    expect(() => saveJellyfinServer('http://example.test')).toThrow('did not save');
    vi.stubGlobal('document', { cookie: 'studio_jellyfin_server=%invalid' });
    expect(() => savedJellyfinServer()).toThrow('could not be read');
  });

  it('authenticates, lists a folder page and downloads a selected source using the server base path', async () => {
    fetch.mockResolvedValueOnce(login())
      .mockResolvedValueOnce(json({ Items: [{ Id: 'track', Name: 'Story', Type: 'Audio', Container: 'mp3' }], TotalRecordCount: 51 }))
      .mockResolvedValueOnce(new Response('audio'));
    const client = await connectJellyfin('https://example.test/jellyfin/', 'alice', 'password');
    const page = await client.list('folder', 50);
    const file = await client.download(page.Items[0]);
    expect(file.name).toBe('Story.mp3');
    expect(await file.text()).toBe('audio');
    expect(fetch.mock.calls[0][0]).toBe('https://example.test/jellyfin/Users/AuthenticateByName');
    expect(JSON.parse(fetch.mock.calls[0][1].body)).toEqual({ Username: 'alice', Pw: 'password' });
    const listing = new URL(fetch.mock.calls[1][0]);
    expect(listing.pathname).toBe('/jellyfin/Items');
    expect(listing.searchParams.get('parentId')).toBe('folder');
    expect(listing.searchParams.get('startIndex')).toBe('50');
    expect(fetch.mock.calls[0][1].headers.Authorization).not.toContain('Token=');
    expect(fetch.mock.calls[1][1].headers.Authorization).toContain('Token="secret-token"');
    expect(fetch.mock.calls[1][1].headers['X-Emby-Token']).toBeUndefined();
    expect(fetch.mock.calls[2][0]).toBe('https://example.test/jellyfin/Items/track/Download');
    expect(fetch.mock.calls[2][1].headers.Authorization).toContain('Token="secret-token"');
    expect(fetch.mock.calls[2][1].redirect).toBe('error');
  });

  it('rejects invalid URLs and incomplete or failed authentication', async () => {
    await expect(connectJellyfin('https://user:pass@example.test', 'alice', 'pw')).rejects.toThrow('without credentials');
    expect(fetch).not.toHaveBeenCalled();
    fetch.mockResolvedValueOnce(json({}, 401)).mockResolvedValueOnce(json({ AccessToken: 'token' }));
    await expect(connectJellyfin('https://example.test', 'alice', 'pw')).rejects.toThrow('(401)');
    await expect(connectJellyfin('https://example.test', 'alice', 'pw')).rejects.toThrow('incomplete login');
  });

  it('surfaces invalid listings, download errors and unsupported formats', async () => {
    fetch.mockResolvedValueOnce(login()).mockResolvedValueOnce(json({ Items: [] }))
      .mockResolvedValueOnce(json({}, 403));
    const client = await connectJellyfin('https://example.test', 'alice', 'pw');
    await expect(client.list()).rejects.toThrow('invalid library listing');
    await expect(client.download({ Id: 'x', Name: 'Song', Container: 'mp3' })).rejects.toThrow('(403)');
    await expect(client.download({ Id: 'x', Name: 'Song', Container: 'unknown' })).rejects.toThrow('supported format');
    expect(fetch).toHaveBeenCalledTimes(3);
  });

  it('fetches item artwork with authentication and falls back to album artwork on 404', async () => {
    fetch.mockResolvedValueOnce(login()).mockResolvedValueOnce(new Response(null, { status: 404 }))
      .mockResolvedValueOnce(new Response('album image', { headers: { 'Content-Type': 'image/jpeg' } }));
    const client = await connectJellyfin('https://example.test/jellyfin', 'alice', 'pw');
    const image = await client.artwork({
      Id: 'track', ImageTags: { Primary: 'track-tag' },
      AlbumId: 'album', AlbumPrimaryImageTag: 'album-tag',
      SeriesId: 'series', SeriesPrimaryImageTag: 'series-tag',
    });
    expect(await image.text()).toBe('album image');
    const first = new URL(fetch.mock.calls[1][0]);
    expect(first.pathname).toBe('/jellyfin/Items/track/Images/Primary');
    expect(first.searchParams.get('tag')).toBe('track-tag');
    expect(first.searchParams.get('maxWidth')).toBe('512');
    expect(fetch.mock.calls[1][1].headers.Authorization).toContain('Token="secret-token"');
    expect(new URL(fetch.mock.calls[2][0]).pathname).toBe('/jellyfin/Items/album/Images/Primary');
  });

  it('uses series artwork when an episode has no image', async () => {
    fetch.mockResolvedValueOnce(login()).mockResolvedValueOnce(new Response('series image'));
    const client = await connectJellyfin('https://example.test', 'alice', 'pw');
    const image = await client.artwork({ Id: 'episode', SeriesId: 'show', SeriesPrimaryImageTag: 'show-tag' });
    expect(await image.text()).toBe('series image');
    expect(new URL(fetch.mock.calls[1][0]).pathname).toBe('/Items/show/Images/Primary');
  });

  it('returns no artwork when absent but reports server failures', async () => {
    fetch.mockResolvedValueOnce(login()).mockResolvedValueOnce(new Response(null, { status: 404 }))
      .mockResolvedValueOnce(new Response(null, { status: 403 }));
    const client = await connectJellyfin('https://example.test', 'alice', 'pw');
    await expect(client.artwork({ Id: 'no-image' })).resolves.toBeNull();
    await expect(client.artwork({ Id: 'missing', ImageTags: { Primary: 'tag' } })).resolves.toBeNull();
    await expect(client.artwork({ Id: 'denied', ImageTags: { Primary: 'tag' } })).rejects.toThrow('(403)');
  });

  it('distinguishes a library authorization failure from a failed login', async () => {
    fetch.mockResolvedValueOnce(login()).mockResolvedValueOnce(json({}, 401));
    const client = await connectJellyfin('https://example.test', 'alice', 'pw');
    await expect(client.list()).rejects.toThrow('library request failed (401)');
  });

  it('searches show and movie titles across libraries and keeps the query for later pages', async () => {
    fetch.mockResolvedValueOnce(login()).mockImplementation(async () => json({ Items: [], TotalRecordCount: 0 }));
    const client = await connectJellyfin('https://example.test', 'alice', 'pw');
    await client.list('folder', 50, 'space & stars');
    const search = new URL(fetch.mock.calls[1][0]).searchParams;
    expect(search.get('searchTerm')).toBe('space & stars');
    expect(search.get('recursive')).toBe('true');
    expect(search.get('includeItemTypes')).toBe('Series,Movie');
    expect(search.has('mediaTypes')).toBe(false);
    expect(search.get('startIndex')).toBe('50');
    expect(search.has('parentId')).toBe(false);
    await client.list('folder');
    const browsing = new URL(fetch.mock.calls[2][0]).searchParams;
    expect(browsing.get('recursive')).toBe('false');
    expect(browsing.get('parentId')).toBe('folder');
    expect(browsing.has('searchTerm')).toBe(false);
  });

  it('recognizes audio, movies, episodes and other video media without including photos', () => {
    expect(isJellyfinMedia({ Type: 'AudioBook' })).toBe(true);
    expect(isJellyfinMedia({ Type: 'Movie' })).toBe(true);
    expect(isJellyfinMedia({ Type: 'Episode', MediaType: 'Video' })).toBe(true);
    expect(isJellyfinMedia({ Type: 'Other', MediaType: 'Video' })).toBe(true);
    expect(isJellyfinMedia({ Type: 'Photo', MediaType: 'Photo' })).toBe(false);
  });

  it('collects selectable media across all remaining pages without selecting folders or restricted items', async () => {
    const client = { list: vi.fn()
      .mockResolvedValueOnce({ Items: [{ Id: 'episode', Name: 'Episode', Type: 'Episode' }, { Id: 'denied', Name: 'Denied', Type: 'Movie', CanDownload: false }], TotalRecordCount: 5 })
      .mockResolvedValueOnce({ Items: [{ Id: 'song', Name: 'Song', Type: 'Audio' }], TotalRecordCount: 5 }) };
    const selected = await allSelectableJellyfinItems(client, {
      items: [{ Id: 'season', Name: 'Season', IsFolder: true }, { Id: 'movie', Name: 'Movie', Type: 'Movie' }],
      parentId: 'folder', startIndex: 2, total: 5, search: '',
    });
    expect(selected.map((item) => item.Id)).toEqual(['movie', 'episode', 'song']);
    expect(client.list.mock.calls).toEqual([['folder', 2, ''], ['folder', 4, '']]);
  });

  it('limits bulk search selection to movies and fails explicitly on incomplete pages', async () => {
    const client = { list: vi.fn().mockResolvedValue({ Items: [], TotalRecordCount: 3 }) };
    const options = {
      items: [{ Id: 'show', Name: 'Show', Type: 'Series' }, { Id: 'movie', Name: 'Movie', Type: 'Movie' }],
      parentId: undefined, startIndex: 2, total: 3, search: 'story',
    };
    await expect(allSelectableJellyfinItems(client, options)).rejects.toThrow('incomplete library page');
    expect(options.items).toHaveLength(2);
    options.total = 2;
    expect((await allSelectableJellyfinItems(client, options)).map((item) => item.Id)).toEqual(['movie']);
  });

  it('uses the media source container without duplicating existing extensions', () => {
    expect(jellyfinFilename({ Name: 'Song.FLAC', MediaSources: [{ Container: 'flac' }] })).toBe('Song.FLAC');
    expect(jellyfinFilename({ Name: 'Story', Container: 'mov,mp4,m4a' })).toBe('Story.mov');
    const name = jellyfinFilename({ Name: 'Story', Container: 'm4b' });
    expect(() => checkSource(new File(['audio'], name))).not.toThrow();
    expect(() => checkSource(new File(['video'], jellyfinFilename({ Name: 'Movie', Container: 'mkv' })))).not.toThrow();
  });
});
