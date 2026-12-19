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

const png = Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAABAAAAAQCAYAAAAf8/9hAAAALElEQVR4AeyTsQ0AAAjCGv//WeUFHVhIYIShgQL6YxVs/q4UQBiEgR7k38EAAAD//16LopYAAAAGSURBVAMA7eIQERhjxOYAAAAASUVORK5CYII='), (char) => char.charCodeAt(0));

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

it('enforces the 520 MB limit at the ZIP entry boundary', () => {
  const entries = { cover: strToU8('c') };
  for (let i = 0; i < 5; i++) {
    entries[`a${i}`] = strToU8('a');
    entries[`i${i}`] = png;
  }
  const archive = zipSync(entries, { level: 0 });
  const view = new DataView(archive.buffer, archive.byteOffset, archive.byteLength);
  let coverOffset;
  for (let offset = 0; offset <= archive.length - 46; offset++) {
    if (view.getUint32(offset, true) !== 0x02014b50) continue;
    const nameLength = view.getUint16(offset + 28, true);
    const name = strFromU8(archive.subarray(offset + 46, offset + 46 + nameLength));
    if (/^a\d$/.test(name)) view.setUint32(offset + 24, 100_000_000, true);
    if (name === 'cover') {
      coverOffset = offset + 24;
      view.setUint32(coverOffset, 20_000_000 - 5 * png.length, true);
    }
  }
  expect(coverOffset).toBeDefined();
  expect(Object.keys(extractFiles(archive, Object.keys(entries), 100_000_000, 520_000_000))).toHaveLength(11);
  view.setUint32(coverOffset, 20_000_001 - 5 * png.length, true);
  expect(() => extractFiles(archive, Object.keys(entries), 100_000_000, 520_000_000)).toThrow('too large');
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

it.each([[17, 16], [16, 17], [65536, 16]])('rejects a %i×%i PNG before loading it', async (width, height) => {
  const image = png.slice();
  const header = new DataView(image.buffer, image.byteOffset, image.byteLength);
  header.setUint32(16, width);
  header.setUint32(20, height);
  const setSrc = vi.fn();
  const decode = vi.fn();
  vi.stubGlobal('Image', class {
    set src(value) { setSrc(value); }
    decode = decode;
  });
  const manifest = { version: 1, title: 'Mix', tracks: [{ title: 'Track', audio: 'a', icon: 'i', duration: 2 }] };
  const archive = new Blob([zipSync({ 'playlist.json': strToU8(JSON.stringify(manifest)), a: strToU8('audio'), i: image })]);
  await expect(importPlaylist(archive)).rejects.toThrow('invalid icon');
  expect(setSrc).not.toHaveBeenCalled();
  expect(decode).not.toHaveBeenCalled();
});

it('rejects truncated or malformed PNG headers before decoding', async () => {
  const manifest = { version: 1, title: 'Mix', tracks: [{ title: 'Track', audio: 'a', icon: 'i', duration: 2 }] };
  const invalidChunk = png.slice();
  invalidChunk[12] = 0;
  const invalidLength = png.slice();
  invalidLength[11] = 12;
  const decode = vi.fn();
  vi.stubGlobal('Image', class { decode = decode; });
  for (const icon of [png.slice(0, 24), invalidChunk, invalidLength]) {
    const archive = new Blob([zipSync({ 'playlist.json': strToU8(JSON.stringify(manifest)), a: strToU8('audio'), i: icon })]);
    await expect(importPlaylist(archive)).rejects.toThrow('invalid icon');
  }
  expect(decode).not.toHaveBeenCalled();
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

it('round trips a 25 MB cover when the backup is within the combined size limit', async () => {
  vi.useFakeTimers();
  let archive;
  vi.stubGlobal('document', { createElement: () => ({ click() {} }) });
  vi.spyOn(URL, 'createObjectURL').mockImplementation((blob) => { archive = blob; return 'blob:archive'; });
  vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});
  vi.mocked(iconPng).mockResolvedValueOnce(new Blob([png], { type: 'image/png' }));
  const cover = new Blob([png, new Uint8Array(25_000_000 - png.length)], { type: 'image/png' });
  await exportPlaylist('Mix', [{ title: 'Track', audio: new Blob(['audio']), duration: 2, kind: 'star', variant: 0 }], cover);
  const restored = await importPlaylist(archive);
  expect(restored.cover.size).toBe(25_000_000);
  expect(restored.tracks[0].title).toBe('Track');
  await vi.runAllTimersAsync();
});

it('rejects five 100 MB tracks with a 25 MB cover before attempting a download', async () => {
  const audio = new Blob(['audio']);
  const cover = new Blob(['cover'], { type: 'image/png' });
  Object.defineProperty(audio, 'size', { value: 100_000_000 });
  Object.defineProperty(cover, 'size', { value: 25_000_000 });
  const tracks = Array.from({ length: 5 }, (_, index) => ({ title: `Track ${index}`, audio, duration: 2, kind: 'star', variant: 0 }));
  const createUrl = vi.spyOn(URL, 'createObjectURL');
  await expect(exportPlaylist('Mix', tracks, cover)).rejects.toThrow('520 MB ZIP restore limit');
  expect(createUrl).not.toHaveBeenCalled();
});

it('accepts and restores a backup at the simulated 520 MB boundary', async () => {
  vi.useFakeTimers();
  let archive;
  vi.stubGlobal('document', { createElement: () => ({ click() {} }) });
  vi.spyOn(URL, 'createObjectURL').mockImplementation((blob) => { archive = blob; return 'blob:archive'; });
  vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});
  // Simulate large input sizes without allocating hundreds of megabytes.
  const audio = new Blob(['audio']);
  const cover = new Blob(['cover'], { type: 'image/png' });
  Object.defineProperty(audio, 'size', { value: 100_000_000 });
  Object.defineProperty(cover, 'size', { value: 20_000_000 - 5 * png.length });
  const tracks = Array.from({ length: 5 }, (_, index) => ({ title: `Track ${index}`, audio, duration: 2, kind: 'star', variant: 0 }));
  for (const track of tracks) vi.mocked(iconPng).mockResolvedValueOnce(new Blob([png], { type: 'image/png' }));
  await exportPlaylist('Mix', tracks, cover);
  const restored = await importPlaylist(archive);
  expect(restored.tracks).toHaveLength(5);
  expect(await restored.cover.text()).toBe('cover');
  await vi.runAllTimersAsync();
});

it('rejects backup covers and icons larger than the restore limits', async () => {
  const cover = new Blob(['cover'], { type: 'image/png' });
  Object.defineProperty(cover, 'size', { value: 100_000_001 });
  const tracks = [{ title: 'Track', audio: new Blob(['audio']), duration: 2, kind: 'star', variant: 0 }];
  await expect(exportPlaylist('Mix', tracks, cover)).rejects.toThrow('100 MB or smaller');
  const icon = new Blob(['icon'], { type: 'image/png' });
  Object.defineProperty(icon, 'size', { value: 1_000_001 });
  vi.mocked(iconPng).mockResolvedValueOnce(icon);
  await expect(exportPlaylist('Mix', tracks)).rejects.toThrow('1 MB or smaller');
  tracks[0].artwork = icon;
  vi.mocked(iconPng).mockResolvedValueOnce(new Blob([png], { type: 'image/png' }));
  await expect(exportPlaylist('Mix', tracks)).rejects.toThrow('1 MB or smaller');
});

it('rejects missing and unreadable cover images', async () => {
  const manifest = { version: 1, title: 'Mix', cover: 'cover.png', tracks: [{ title: 'Track', audio: 'a', icon: 'i', duration: 2 }] };
  const files = { 'playlist.json': strToU8(JSON.stringify(manifest)), a: strToU8('audio'), i: png };
  await expect(importPlaylist(new Blob([zipSync(files)]))).rejects.toThrow('missing its cover');
  vi.stubGlobal('Image', class { async decode() { throw new Error('Bad image'); } });
  await expect(importPlaylist(new Blob([zipSync({ ...files, 'cover.png': strToU8('bad') })]))).rejects.toThrow('invalid cover');
});
