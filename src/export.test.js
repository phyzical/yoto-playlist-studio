import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate';
vi.mock('./icons.js', () => ({
  iconPng: vi.fn(async (title, kind, variant, artwork) => artwork || new Blob(['png'])),
  iconLabel: (kind) => { if (!['star', 'artwork'].includes(kind)) throw new Error('Unknown icon style.'); },
}));
vi.mock('./media.js', () => ({ audioDuration: vi.fn() }));
import { iconPng } from './icons.js';
import { audioDuration } from './media.js';
import { exportPlaylist, importPlaylist } from './export.js';
import { extractFiles } from './zip-worker.js';

let workers;
beforeEach(() => {
  workers = [];
  vi.mocked(audioDuration).mockReset().mockResolvedValue(2);
  vi.stubGlobal('Worker', class {
    constructor() { workers.push(this); }
    async postMessage({ file, paths, maxBytes, maxTotalBytes }) {
      try {
        if (file) this.bytes = new Uint8Array(await file.arrayBuffer());
        const files = extractFiles(this.bytes, paths, maxBytes, maxTotalBytes);
        this.onmessage({ data: { files } });
      } catch (error) {
        this.onmessage({ data: { error: error.message } });
      }
    }
    terminate = vi.fn();
  });
  vi.stubGlobal('Image', class {
    naturalWidth = 16;
    naturalHeight = 16;
    async decode() {}
  });
});
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); vi.useRealTimers(); });

it('exports an ordered archive with matching audio/icon paths and explicit manual-upload instructions', async () => {
  vi.useFakeTimers();
  let archive;
  const link = { click: vi.fn() };
  vi.stubGlobal('document', { createElement: vi.fn(() => link) });
  vi.spyOn(URL, 'createObjectURL').mockImplementation((blob) => { archive = blob; return 'blob:archive'; });
  vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});
  const tracks = ['Same', 'Same'].map((title, index) => ({
    title, audio: new Blob([`audio-${index}`]), duration: index + 1, kind: 'star', variant: 0,
  }));
  tracks[1].kind = 'artwork';
  tracks[1].artwork = new Blob(['artwork'], { type: 'image/png' });
  await exportPlaylist('My / mix', tracks);
  expect(link.download).toBe('My  mix.zip');
  expect(link.click).toHaveBeenCalledOnce();
  const files = unzipSync(new Uint8Array(await archive.arrayBuffer()));
  const manifest = JSON.parse(strFromU8(files['playlist.json']));
  expect(manifest).not.toHaveProperty('cover');
  expect(manifest.tracks.map(({ audio, icon }) => ({ audio, icon }))).toEqual([
    { audio: 'audio/001 - Same.mp3', icon: 'icons/001 - Same.png' },
    { audio: 'audio/002 - Same.mp3', icon: 'icons/002 - Same.png' },
  ]);
  expect(strFromU8(files['audio/001 - Same.mp3'])).toBe('audio-0');
  expect(strFromU8(files['icons/001 - Same.png'])).toBe('png');
  expect(strFromU8(files['icons/002 - Same.png'])).toBe('artwork');
  expect(strFromU8(files['playlist.m3u'])).toBe('#EXTM3U\n#EXTINF:1,Same\naudio/001 - Same.mp3\n#EXTINF:2,Same\naudio/002 - Same.mp3\n');
  expect(strFromU8(files['UPLOAD-INSTRUCTIONS.txt'])).toContain('NOT an importable Yoto playlist');
  await vi.runAllTimersAsync();
  expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:archive');
});

const png = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10, 1]);

it('round trips editable icon settings and saved artwork', async () => {
  vi.mocked(audioDuration).mockResolvedValue(12);
  let archive;
  vi.stubGlobal('document', { createElement: () => ({ click() {} }) });
  vi.spyOn(URL, 'createObjectURL').mockImplementation((blob) => { archive = blob; return 'blob:archive'; });
  vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});
  vi.mocked(iconPng).mockResolvedValueOnce(new Blob([png], { type: 'image/png' }));
  await exportPlaylist('My mix', [{
    title: 'Chapter', audio: new Blob(['audio']), duration: 12, kind: 'star', variant: 2,
    iconChosen: true, artwork: new Blob([png], { type: 'image/png' }),
  }]);
  const restored = await importPlaylist(archive);
  expect(workers[0].terminate).toHaveBeenCalledOnce();
  expect(restored.title).toBe('My mix');
  expect(restored.tracks[0]).toMatchObject({ title: 'Chapter', duration: 12, kind: 'star', variant: 2, iconChosen: true });
  expect(await restored.tracks[0].audio.text()).toBe('audio');
  expect(new Uint8Array(await restored.tracks[0].artwork.arrayBuffer())).toEqual(png);
});

it('rejects duplicate entries and size limits in the extraction worker', () => {
  const zip = zipSync({ a0: strToU8('aa'), a1: strToU8('bb') }, { level: 0 });
  expect(() => extractFiles(zip, ['a0'], 1, 100)).toThrow('too large');
  expect(() => extractFiles(zip, ['a0', 'a1'], 2, 3)).toThrow('too large');
  for (let i = 0; i < zip.length - 1; i++) {
    if (zip[i] === 97 && zip[i + 1] === 49) zip[i + 1] = 48;
  }
  expect(() => extractFiles(zip, ['a0'], 100, 100)).toThrow('duplicate');
});

it('terminates the extraction worker when it fails', async () => {
  await expect(importPlaylist(new Blob(['not a zip']))).rejects.toThrow('Could not read');
  expect(workers[0].terminate).toHaveBeenCalledOnce();
});

it('reports worker startup failures and releases the worker', async () => {
  const terminate = vi.fn();
  vi.stubGlobal('Worker', class {
    terminate = terminate;
    postMessage() { queueMicrotask(() => this.onerror({ message: 'Worker unavailable' })); }
  });
  await expect(importPlaylist(new Blob(['zip']))).rejects.toThrow('ZIP worker failed: Worker unavailable');
  expect(terminate).toHaveBeenCalledOnce();
});

it('restores older ZIPs using their exported icon as artwork', async () => {
  const manifest = { version: 1, title: 'Old mix', tracks: [{ title: 'Track', audio: 'audio/a.mp3', icon: 'icons/a.png', duration: 2 }] };
  const archive = new Blob([zipSync({ 'playlist.json': strToU8(JSON.stringify(manifest)), 'audio/a.mp3': strToU8('audio'), 'icons/a.png': png })]);
  const restored = await importPlaylist(archive);
  expect(restored.tracks[0]).toMatchObject({ kind: 'artwork', iconChosen: true, duration: 2 });
  expect(new Uint8Array(await restored.tracks[0].artwork.arrayBuffer())).toEqual(png);
});

it('rejects invalid archives and incomplete or invalid tracks', async () => {
  await expect(importPlaylist(new Blob(['not a zip']))).rejects.toThrow('Could not read');
  const manifest = { version: 1, title: 'Mix', tracks: [{ title: 'Track', audio: 'a', icon: 'i', duration: 2 }] };
  const archive = (files) => new Blob([zipSync({ 'playlist.json': strToU8(JSON.stringify(manifest)), ...files })]);
  await expect(importPlaylist(archive({ i: png }))).rejects.toThrow('missing audio');
  await expect(importPlaylist(archive({ a: strToU8('audio'), i: strToU8('bad') }))).rejects.toThrow('invalid icon');
  manifest.version = 2;
  await expect(importPlaylist(archive({}))).rejects.toThrow('unsupported');
});

it('rejects icons that cannot be decoded or are not 16×16', async () => {
  const manifest = { version: 1, title: 'Mix', tracks: [{ title: 'Track', audio: 'a', icon: 'i', duration: 2 }] };
  const archive = new Blob([zipSync({ 'playlist.json': strToU8(JSON.stringify(manifest)), a: strToU8('audio'), i: png })]);
  vi.stubGlobal('Image', class { async decode() { throw new Error('Bad PNG'); } });
  await expect(importPlaylist(archive)).rejects.toThrow('invalid icon');
  vi.stubGlobal('Image', class {
    naturalWidth = 32;
    naturalHeight = 16;
    async decode() {}
  });
  await expect(importPlaylist(archive)).rejects.toThrow('invalid icon');
});

it('rejects corrupt audio even when the manifest contains a valid duration', async () => {
  const manifest = { version: 1, title: 'Mix', tracks: [{ title: 'Broken', audio: 'a', icon: 'i', duration: 2 }] };
  const archive = new Blob([zipSync({ 'playlist.json': strToU8(JSON.stringify(manifest)), a: strToU8('corrupt'), i: png })]);
  vi.mocked(audioDuration).mockRejectedValue(new Error('The audio file is corrupt or unsupported by this browser.'));
  await expect(importPlaylist(archive)).rejects.toThrow('Could not read the audio for "Broken"');
});

it('uses audio metadata rather than manifest durations and enforces duration limits', async () => {
  const manifest = { version: 1, title: 'Mix', tracks: [{ title: 'Track', audio: 'a', icon: 'i', duration: 2 }] };
  const archive = new Blob([zipSync({ 'playlist.json': strToU8(JSON.stringify(manifest)), a: strToU8('audio'), i: png })]);
  vi.mocked(audioDuration).mockResolvedValue(42);
  expect((await importPlaylist(archive)).tracks[0].duration).toBe(42);
  vi.mocked(audioDuration).mockResolvedValue(3601);
  await expect(importPlaylist(archive)).rejects.toThrow('60 minute track limit');
});

it('enforces the total duration limit using audio metadata', async () => {
  const tracks = Array.from({ length: 6 }, (_, index) => ({
    title: `Track ${index}`, audio: `a${index}`, icon: `i${index}`, duration: 1,
  }));
  const files = { 'playlist.json': strToU8(JSON.stringify({ version: 1, title: 'Mix', tracks })) };
  for (const track of tracks) {
    files[track.audio] = strToU8('audio');
    files[track.icon] = png;
  }
  vi.mocked(audioDuration).mockResolvedValue(3001);
  await expect(importPlaylist(new Blob([zipSync(files)]))).rejects.toThrow('5 hour limit');
});

it.each([['image/jpeg', 'cover.jpg'], ['image/png', 'cover.png']])('exports and restores the original %s cover', async (type, name) => {
  vi.useFakeTimers();
  let archive;
  vi.stubGlobal('document', { createElement: vi.fn(() => ({ click: vi.fn() })) });
  vi.spyOn(URL, 'createObjectURL').mockImplementation((blob) => { archive = blob; return 'blob:archive'; });
  vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});
  const tracks = [{ title: 'Track', audio: new Blob(['audio']), duration: 1, kind: 'star', variant: 0 }];
  vi.mocked(iconPng).mockResolvedValueOnce(new Blob([png], { type: 'image/png' }));

  await exportPlaylist('Mix', tracks, new Blob(['cover'], { type }));
  const files = unzipSync(new Uint8Array(await archive.arrayBuffer()));
  expect(JSON.parse(strFromU8(files['playlist.json'])).cover).toBe(name);
  expect(strFromU8(files[name])).toBe('cover');
  expect(strFromU8(files['UPLOAD-INSTRUCTIONS.txt'])).toContain('Upload the cover image');
  const restored = await importPlaylist(archive);
  expect(restored.cover.type).toBe(type);
  expect(await restored.cover.text()).toBe('cover');
  await vi.runAllTimersAsync();
});

it('rejects missing and unreadable cover images', async () => {
  const manifest = { version: 1, title: 'Mix', cover: 'cover.png', tracks: [{ title: 'Track', audio: 'a', icon: 'i', duration: 2 }] };
  const files = { 'playlist.json': strToU8(JSON.stringify(manifest)), a: strToU8('audio'), i: png };
  await expect(importPlaylist(new Blob([zipSync(files)]))).rejects.toThrow('missing its cover');
  vi.stubGlobal('Image', class { async decode() { throw new Error('Bad image'); } });
  await expect(importPlaylist(new Blob([zipSync({ ...files, 'cover.png': strToU8('bad') })]))).rejects.toThrow('invalid cover');
});
