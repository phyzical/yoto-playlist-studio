import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
vi.mock('./auth.js', () => ({ accessToken: vi.fn(() => 'token') }));
vi.mock('./icons.js', () => ({ iconPng: vi.fn(async (title, kind, variant, artwork) => artwork || new Blob(['png'], { type: 'image/png' })) }));
import { getMyPlaylist, listMyPlaylists, publishPlaylist, updateMyPlaylist, uploadAudio } from './yoto.js';

const json = (body, status = 200) => new Response(JSON.stringify(body), { status });
const transcode = { transcodedSha256: 'hash', transcodedInfo: { duration: 30, fileSize: 500, channels: 2, format: 'mp3' } };
beforeEach(() => vi.stubGlobal('fetch', vi.fn()));
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

describe('Yoto publishing protocol', () => {
  it('lists the signed-in user’s MYO playlists', async () => {
    fetch.mockResolvedValueOnce(json({ cards: [{ cardId: 'abc12', title: 'Bedtime stories' }] }));

    await expect(listMyPlaylists()).resolves.toEqual([{ cardId: 'abc12', title: 'Bedtime stories' }]);
    expect(fetch).toHaveBeenCalledWith('https://api.yotoplay.com/content/mine', expect.objectContaining({
      headers: { Accept: 'application/json', Authorization: 'Bearer token' },
    }));
  });
  it('rejects an invalid MYO playlist listing', async () => {
    fetch.mockResolvedValueOnce(json({ cards: [{ title: 'No ID' }] }));

    await expect(listMyPlaylists()).rejects.toThrow('invalid playlist listing');
  });
  it('loads a complete playlist for editing and rejects incomplete card details', async () => {
    const card = {
      cardId: 'abc12', title: 'Bedtime stories',
      content: { chapters: [{ title: 'Chapter', tracks: [{ trackUrl: 'yoto:#audio', duration: 30, fileSize: 500 }] }] },
    };
    fetch.mockResolvedValueOnce(json({ card }));

    await expect(getMyPlaylist('abc12')).resolves.toEqual(card);
    expect(fetch).toHaveBeenCalledWith('https://api.yotoplay.com/content/abc12', expect.objectContaining({
      headers: { Accept: 'application/json', Authorization: 'Bearer token' },
    }));

    fetch.mockResolvedValueOnce(json({ card: { ...card, content: {} } }));
    await expect(getMyPlaylist('abc12')).rejects.toThrow('invalid playlist');
  });
  it.each([
    { duration: undefined, fileSize: 500 },
    { duration: 30, fileSize: undefined },
    { duration: 0, fileSize: 500 },
    { duration: 30, fileSize: 0 },
  ])('rejects a playlist with incomplete media metadata before loading it', async (media) => {
    fetch.mockResolvedValueOnce(json({
      card: { cardId: 'abc12', title: 'Mix', content: { chapters: [{ title: 'Chapter', tracks: [media] }] } },
    }));
    await expect(getMyPlaylist('abc12')).rejects.toThrow('invalid playlist');
  });
  it('includes Yoto error details in failed API requests', async () => {
    fetch.mockResolvedValueOnce(new Response('{"message":"title is too long"}', { status: 400 }));

    await expect(listMyPlaylists()).rejects.toThrow('Response: {"message":"title is too long"}');
  });
  it('explains how to resolve a missing content-view scope', async () => {
    fetch.mockResolvedValueOnce(json({
      error: { code: 'forbidden', message: "User does not have required scope(s): 'user:content:view', 'family:library:view'" },
    }, 403));

    await expect(getMyPlaylist('abc12')).rejects.toThrow('Reconnect to Yoto to grant content viewing access.');
  });
  it('uploads audio to signed storage without leaking the bearer token, then creates the card', async () => {
    fetch.mockResolvedValueOnce(json({ upload: { uploadUrl: 'https://storage.example/file', uploadId: 'upload' } }))
      .mockResolvedValueOnce(new Response(null))
      .mockResolvedValueOnce(json({ transcode }))
      .mockResolvedValueOnce(json({ displayIcon: { mediaId: 'icon' } }))
      .mockResolvedValueOnce(json({ cardId: 'card' }));
    const progress = vi.fn();
    const artwork = new Blob(['artwork'], { type: 'image/png' });
    await expect(publishPlaylist('Mix', [{
      title: 'Rocket', audio: new Blob(['mp3']), duration: 30, kind: 'artwork', variant: 0, artwork,
    }], progress)).resolves.toEqual({ cardId: 'card' });
    expect(progress.mock.calls).toEqual([
      ['Uploading 1/1: Rocket', 0],
      ['Uploading icon 1/1', 0],
      ['Creating your Yoto playlist...', 1],
    ]);
    expect(fetch.mock.calls[1][0]).toBe('https://storage.example/file');
    expect(fetch.mock.calls[1][1].headers).toEqual({ 'Content-Type': 'audio/mpeg' });
    const iconCall = fetch.mock.calls[3];
    expect(iconCall[1].body).toBe(artwork);
    expect(iconCall[1].headers['Content-Type']).toBe('image/png');
    const create = fetch.mock.calls[4];
    expect(create[0]).toBe('https://api.yotoplay.com/content');
    expect(JSON.parse(create[1].body).content.chapters[0].tracks[0].trackUrl).toBe('yoto:#hash');
    expect(JSON.parse(create[1].body).metadata).not.toHaveProperty('cover');
  });
  it('uploads the optional cover and attaches its media URL to the playlist', async () => {
    const cover = new Blob(['cover'], { type: 'image/jpeg' });
    fetch.mockResolvedValueOnce(json({ coverImage: { mediaUrl: 'https://media.example/cover' } }))
      .mockResolvedValueOnce(json({ upload: { uploadUrl: 'https://storage.example/file', uploadId: 'upload' } }))
      .mockResolvedValueOnce(new Response(null))
      .mockResolvedValueOnce(json({ transcode }))
      .mockResolvedValueOnce(json({ displayIcon: { mediaId: 'icon' } }))
      .mockResolvedValueOnce(json({ cardId: 'card' }));
    const progress = vi.fn();
    await publishPlaylist('Mix', [{ title: 'Track', audio: new Blob(['mp3']), duration: 30, kind: 'star', variant: 0 }], progress, cover);

    expect(fetch.mock.calls[0][0]).toBe('https://api.yotoplay.com/media/coverImage/user/me/upload?autoconvert=true&coverType=default');
    expect(fetch.mock.calls[0][1]).toMatchObject({ method: 'POST', headers: { Authorization: 'Bearer token', 'Content-Type': 'image/jpeg' }, body: cover });
    const content = JSON.parse(fetch.mock.calls[5][1].body);
    expect(content.metadata.cover).toEqual({ imageL: 'https://media.example/cover' });
    expect(content.metadata.media.duration).toBe(30);
    expect(progress.mock.calls[0]).toEqual(['Uploading playlist cover...', 0]);
  });
  it('updates an existing playlist in place while preserving its remote chapter data', async () => {
    const chapter = {
      key: '01', title: 'Original chapter', overlayLabel: '1',
      display: { icon16x16: 'yoto:#old-icon' },
      tracks: [{
        key: '01', title: 'Original chapter', trackUrl: 'yoto:#old-audio',
        duration: 30, fileSize: 500, format: 'mp3', type: 'audio',
        display: { icon16x16: 'yoto:#old-icon' },
      }],
      customField: { keep: true },
    };
    const card = {
      cardId: 'abc12', title: 'Old title', customField: 'preserve',
      content: { chapters: [chapter], playbackType: 'linear' },
      metadata: { media: { duration: 30, fileSize: 500, readableFileSize: 0.5 }, other: 'keep' },
    };
    fetch.mockResolvedValueOnce(json({ card }))
      .mockResolvedValueOnce(json({ upload: { uploadUrl: 'https://storage.example/file', uploadId: 'upload' } }))
      .mockResolvedValueOnce(new Response(null))
      .mockResolvedValueOnce(json({ transcode }))
      .mockResolvedValueOnce(json({ displayIcon: { mediaId: 'new-icon' } }))
      .mockResolvedValueOnce(json({ card }))
      .mockImplementationOnce(async (_, options) => json({ card: JSON.parse(options.body) }));
    const entries = [
      { title: 'Renamed chapter', remoteChapter: chapter },
      { title: 'New track', audio: new Blob(['mp3']), duration: 30, kind: 'star', variant: 0 },
    ];

    const result = await updateMyPlaylist(card, 'Updated mix', entries, vi.fn());
    const save = fetch.mock.calls[6];
    const body = JSON.parse(save[1].body);
    expect(save[0]).toBe('https://api.yotoplay.com/content');
    expect(body).toMatchObject({
      cardId: 'abc12', title: 'Updated mix', customField: 'preserve',
      content: { playbackType: 'linear' },
      metadata: { other: 'keep', media: { duration: 60, fileSize: 1000 } },
    });
    expect(body.content.chapters.map(({ key, title }) => ({ key, title }))).toEqual([
      { key: '01', title: 'Renamed chapter' }, { key: '02', title: 'New track' },
    ]);
    expect(body.content.chapters[0].customField).toEqual({ keep: true });
    expect(body.content.chapters[0].tracks[0].title).toBe('Renamed chapter');
    expect(card.content.chapters[0].title).toBe('Original chapter');
    expect(result.card.title).toBe('Updated mix');
  });
  it('saves edits to existing chapters without uploading their Yoto-hosted audio again', async () => {
    const chapter = {
      key: '01', title: 'Chapter',
      tracks: [{ key: '01', title: 'Chapter', trackUrl: 'yoto:#audio', duration: 30, fileSize: 500 }],
    };
    const card = { cardId: 'abc12', title: 'Mix', content: { chapters: [chapter] }, metadata: {} };
    fetch.mockResolvedValueOnce(json({ card }))
      .mockResolvedValueOnce(json({ card }))
      .mockImplementationOnce(async (_, options) => json({ card: JSON.parse(options.body) }));

    await updateMyPlaylist(card, 'Renamed mix', [{ title: 'Chapter', remoteChapter: chapter }], vi.fn());

    expect(fetch).toHaveBeenCalledTimes(3);
    expect(fetch.mock.calls[2][0]).toBe('https://api.yotoplay.com/content');
    expect(JSON.parse(fetch.mock.calls[2][1].body).title).toBe('Renamed mix');
  });
  it('rejects combined remote and local media exceeding the limit before uploading anything', async () => {
    const remoteChapter = {
      key: '01', title: 'Chapter',
      tracks: Array.from({ length: 4 }, () => ({ duration: 3600, fileSize: 100 })),
    };
    const card = { cardId: 'abc12', title: 'Mix', content: { chapters: [remoteChapter] } };
    const entries = [
      { title: 'Chapter', remoteChapter, iconDirty: true },
      ...Array.from({ length: 2 }, () => ({ title: 'New', duration: 3600, audio: new Blob(['mp3']) })),
    ];
    await expect(updateMyPlaylist(card, 'Mix', entries, vi.fn(), new Blob(['cover'], { type: 'image/png' })))
      .rejects.toThrow('5 hour');
    expect(fetch).not.toHaveBeenCalled();
  });
  it('checks final transcoded totals even when prepared media fits', async () => {
    const remoteChapter = {
      key: '01', title: 'Chapter',
      tracks: Array.from({ length: 5 }, (_, i) => ({ duration: i === 4 ? 3580 : 3600, fileSize: 100 })),
    };
    const card = { cardId: 'abc12', title: 'Mix', content: { chapters: [remoteChapter] } };
    fetch.mockResolvedValueOnce(json({ card }))
      .mockResolvedValueOnce(json({ upload: { uploadUrl: 'https://storage.example/file', uploadId: 'upload' } }))
      .mockResolvedValueOnce(new Response(null))
      .mockResolvedValueOnce(json({ transcode }))
      .mockResolvedValueOnce(json({ displayIcon: { mediaId: 'icon' } }));
    await expect(updateMyPlaylist(card, 'Mix', [
      { title: 'Chapter', remoteChapter },
      { title: 'New', duration: 20, audio: new Blob(['mp3']), kind: 'star', variant: 0 },
    ], vi.fn())).rejects.toThrow('5 hour');
    expect(fetch).toHaveBeenCalledTimes(5);
  });
  it('uploads a remote icon only when its replacement is dirty', async () => {
    const chapter = {
      key: '01', title: 'Chapter',
      tracks: [{ title: 'Chapter', duration: 30, fileSize: 500, display: { icon16x16: 'yoto:#old' } }],
      display: { icon16x16: 'yoto:#old' },
    };
    const card = { cardId: 'abc12', title: 'Mix', content: { chapters: [chapter] } };
    const entry = { title: 'Chapter', remoteChapter: chapter, iconChosen: true, iconDirty: true, kind: 'star', variant: 0 };
    fetch.mockResolvedValueOnce(json({ card }))
      .mockResolvedValueOnce(json({ displayIcon: { mediaId: 'new' } }))
      .mockResolvedValueOnce(json({ card }))
      .mockImplementationOnce(async (_, options) => json({ card: JSON.parse(options.body) }));
    const first = await updateMyPlaylist(card, 'Mix', [entry], vi.fn());
    expect(first.card.content.chapters[0].display.icon16x16).toBe('yoto:#new');
    fetch.mockClear();
    fetch.mockResolvedValueOnce(json({ card: first.card }))
      .mockResolvedValueOnce(json({ card: first.card }))
      .mockImplementationOnce(async (_, options) => json({ card: JSON.parse(options.body) }));
    await updateMyPlaylist(first.card, 'Renamed', [{
      ...entry, remoteChapter: first.card.content.chapters[0], iconDirty: false,
    }], vi.fn());
    expect(fetch).toHaveBeenCalledTimes(3);
    expect(JSON.parse(fetch.mock.calls[2][1].body).content.chapters[0].display.icon16x16).toBe('yoto:#new');
  });
  it('rejects remote metadata or chapter changes before uploading', async () => {
    const chapter = { key: '01', title: 'Chapter', tracks: [{ duration: 30, fileSize: 500 }] };
    const card = { cardId: 'abc12', title: 'Mix', content: { chapters: [chapter] }, metadata: { description: 'Original' } };
    for (const latest of [
      { ...card, metadata: { description: 'Changed elsewhere' } },
      { ...card, content: { chapters: [chapter, { ...chapter, key: '02' }] } },
    ]) {
      fetch.mockResolvedValueOnce(json({ card: latest }));
      await expect(updateMyPlaylist(card, 'My edits', [{ title: 'Chapter', remoteChapter: chapter, iconDirty: true }], vi.fn()))
        .rejects.toThrow('changed in Yoto');
    }
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(fetch.mock.calls.every(([url]) => url.endsWith('/content/abc12'))).toBe(true);
  });
  it('does not report a conflict when the same card fields arrive in a different order', async () => {
    const chapter = { key: '01', title: 'Chapter', tracks: [{ duration: 30, fileSize: 500 }] };
    const card = { cardId: 'abc12', title: 'Mix', content: { chapters: [chapter] }, metadata: { description: 'Story', language: 'en' } };
    const reordered = { metadata: { language: 'en', description: 'Story' }, content: card.content, title: 'Mix', cardId: 'abc12' };
    fetch.mockResolvedValueOnce(json({ card: reordered }))
      .mockResolvedValueOnce(json({ card: reordered }))
      .mockImplementationOnce(async (_, options) => json({ card: JSON.parse(options.body) }));
    await expect(updateMyPlaylist(card, 'Updated', [{ title: 'Chapter', remoteChapter: chapter }], vi.fn()))
      .resolves.toMatchObject({ card: { title: 'Updated' } });
  });
  it('checks again after uploading and refuses to overwrite a concurrent change', async () => {
    const chapter = { key: '01', title: 'Chapter', tracks: [{ duration: 30, fileSize: 500 }] };
    const card = { cardId: 'abc12', title: 'Mix', content: { chapters: [chapter] } };
    fetch.mockResolvedValueOnce(json({ card }))
      .mockResolvedValueOnce(json({ displayIcon: { mediaId: 'new' } }))
      .mockResolvedValueOnce(json({ card: { ...card, title: 'Changed elsewhere' } }));
    await expect(updateMyPlaylist(card, 'My edits', [{
      title: 'Chapter', remoteChapter: chapter, iconDirty: true, kind: 'star', variant: 0,
    }], vi.fn())).rejects.toThrow('changed in Yoto');
    expect(fetch).toHaveBeenCalledTimes(3);
    expect(fetch.mock.calls.some(([url]) => url.endsWith('/content'))).toBe(false);
  });
  it('requires a reload after a successful update without a complete returned card', async () => {
    const chapter = { key: '01', title: 'Chapter', tracks: [{ duration: 30, fileSize: 500 }] };
    const card = { cardId: 'abc12', title: 'Mix', content: { chapters: [chapter] } };
    fetch.mockResolvedValueOnce(json({ card }))
      .mockResolvedValueOnce(json({ card }))
      .mockResolvedValueOnce(json({}));
    await expect(updateMyPlaylist(card, 'New title', [{ title: 'Chapter', remoteChapter: chapter }], vi.fn()))
      .resolves.toMatchObject({ needsReload: true, card: { title: 'New title' } });
  });
  it('requires a reload when the returned card omits fields from the saved playlist', async () => {
    const chapter = { key: '01', title: 'Chapter', tracks: [{ duration: 30, fileSize: 500 }] };
    const card = { cardId: 'abc12', title: 'Mix', content: { chapters: [chapter] }, extra: 'preserve' };
    fetch.mockResolvedValueOnce(json({ card }))
      .mockResolvedValueOnce(json({ card }))
      .mockImplementationOnce(async (_, options) => {
        const saved = JSON.parse(options.body);
        delete saved.extra;
        return json({ card: saved });
      });
    await expect(updateMyPlaylist(card, 'New title', [{ title: 'Chapter', remoteChapter: chapter }], vi.fn()))
      .resolves.toMatchObject({ needsReload: true });
  });
  it.each([
    ['playlist title', (card) => { card.title = 'Old title'; }],
    ['chapter title', (card) => { card.content.chapters[0].title = 'Old chapter'; }],
    ['icon', (card) => { card.content.chapters[0].display.icon16x16 = 'yoto:#old-icon'; }],
    ['audio URL', (card) => { card.content.chapters[0].tracks[0].trackUrl = 'yoto:#old-audio'; }],
    ['nullable metadata', (card) => { card.metadata.description = 'Stale description'; }],
  ])('requires a reload when the returned %s is stale', async (_, changeResponse) => {
    const chapter = {
      key: '01', title: 'Chapter', display: { icon16x16: 'yoto:#icon' },
      tracks: [{ title: 'Chapter', duration: 30, fileSize: 500, trackUrl: 'yoto:#audio' }],
    };
    const card = { cardId: 'abc12', title: 'Mix', content: { chapters: [chapter] }, metadata: { description: null } };
    fetch.mockResolvedValueOnce(json({ card }))
      .mockResolvedValueOnce(json({ card }))
      .mockImplementationOnce(async (_, options) => {
        const saved = JSON.parse(options.body);
        changeResponse(saved);
        return json({ card: saved });
      });
    await expect(updateMyPlaylist(card, 'New title', [{ title: 'New chapter', remoteChapter: chapter }], vi.fn()))
      .resolves.toMatchObject({ needsReload: true });
  });
  it('accepts a matching returned card with additional server fields', async () => {
    const chapter = { key: '01', title: 'Chapter', tracks: [{ duration: 30, fileSize: 500 }] };
    const card = { cardId: 'abc12', title: 'Mix', content: { chapters: [chapter] }, metadata: { description: null } };
    fetch.mockResolvedValueOnce(json({ card }))
      .mockResolvedValueOnce(json({ card }))
      .mockImplementationOnce(async (_, options) => json({ card: { ...JSON.parse(options.body), serverField: 'extra' } }));
    await expect(updateMyPlaylist(card, 'New title', [{ title: 'Chapter', remoteChapter: chapter }], vi.fn()))
      .resolves.toEqual({ card: expect.objectContaining({ title: 'New title', serverField: 'extra' }) });
  });
  it('requires a reload when a removed cover remains in the returned card', async () => {
    const chapter = { key: '01', title: 'Chapter', tracks: [{ duration: 30, fileSize: 500 }] };
    const card = { cardId: 'abc12', title: 'Mix', content: { chapters: [chapter] }, metadata: { cover: { imageL: 'https://example.com/cover' } } };
    fetch.mockResolvedValueOnce(json({ card }))
      .mockResolvedValueOnce(json({ card }))
      .mockImplementationOnce(async (_, options) => {
        const saved = JSON.parse(options.body);
        saved.metadata.cover = card.metadata.cover;
        return json({ card: saved });
      });
    await expect(updateMyPlaylist(card, 'Mix', [{ title: 'Chapter', remoteChapter: chapter }], vi.fn(), undefined, true))
      .resolves.toMatchObject({ needsReload: true });
  });
  it('stops before uploading tracks if Yoto returns an invalid cover URL', async () => {
    fetch.mockResolvedValueOnce(json({ coverImage: { mediaUrl: 'http://insecure.example/cover' } }));
    const track = { title: 'Track', audio: new Blob(['mp3']), duration: 30, kind: 'star', variant: 0 };
    await expect(publishPlaylist('Mix', [track], vi.fn(), new Blob(['cover'], { type: 'image/png' }))).rejects.toThrow('valid cover image URL');
    expect(fetch).toHaveBeenCalledTimes(1);
  });
  it('waits for pending processing and reports authorization errors without creating a playlist', async () => {
    vi.useFakeTimers();
    fetch.mockResolvedValueOnce(json({ upload: { uploadUrl: 'https://storage.example/file', uploadId: 'upload' } }))
      .mockResolvedValueOnce(new Response(null))
      .mockResolvedValueOnce(new Response(null, { status: 202 }))
      .mockResolvedValueOnce(json({}, 401));
    const rejected = expect(uploadAudio(new Blob(['mp3']))).rejects.toThrow('Reconnect');
    await vi.advanceTimersByTimeAsync(2000);
    await rejected;
    expect(fetch).toHaveBeenCalledTimes(4);
  });
  it('counts only tracks with uploaded audio and icons when a later upload fails', async () => {
    fetch.mockResolvedValueOnce(json({ upload: { uploadUrl: 'https://storage.example/1', uploadId: '1' } }))
      .mockResolvedValueOnce(new Response(null))
      .mockResolvedValueOnce(json({ transcode }))
      .mockResolvedValueOnce(json({ displayIcon: { mediaId: 'icon' } }))
      .mockResolvedValueOnce(json({ upload: { uploadUrl: 'https://storage.example/2', uploadId: '2' } }))
      .mockResolvedValueOnce(new Response(null))
      .mockResolvedValueOnce(json({ transcode }))
      .mockResolvedValueOnce(json({}, 500));
    const progress = vi.fn();
    const track = { audio: new Blob(['mp3']), duration: 30, kind: 'star', variant: 0 };
    await expect(publishPlaylist('Mix', [{ ...track, title: 'First' }, { ...track, title: 'Second' }], progress)).rejects.toThrow('(500)');
    expect(progress.mock.calls).toEqual([
      ['Uploading 1/2: First', 0],
      ['Uploading icon 1/2', 0],
      ['Uploading 2/2: Second', 1],
      ['Uploading icon 2/2', 1],
    ]);
  });
  it('rejects an invalid upload response before sending any media', async () => {
    fetch.mockResolvedValueOnce(json({ upload: { uploadUrl: 'http://insecure.example', uploadId: 'x' } }));
    await expect(uploadAudio(new Blob(['mp3']))).rejects.toThrow('secure');
    expect(fetch).toHaveBeenCalledTimes(1);
  });
  it('stops polling with an explicit timeout', async () => {
    vi.useFakeTimers();
    fetch.mockResolvedValueOnce(json({ upload: { uploadUrl: 'https://storage.example/file', uploadId: 'x' } }))
      .mockResolvedValueOnce(new Response(null))
      .mockImplementation(async () => json({ transcode: {} }));
    const rejected = expect(uploadAudio(new Blob(['mp3']))).rejects.toThrow('timed out');
    await vi.advanceTimersByTimeAsync(300000);
    await rejected;
  });
});
