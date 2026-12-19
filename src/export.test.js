import { afterEach, expect, it, vi } from 'vitest';
import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate';
vi.mock('./icons.js', () => ({
  iconPng: vi.fn(async (title, kind, variant, artwork) => artwork || new Blob(['png'])),
  iconLabel: (kind) => { if (!['star', 'artwork'].includes(kind)) throw new Error('Unknown icon style.'); },
}));
import { iconPng } from './icons.js';
import { exportPlaylist, importPlaylist } from './export.js';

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
  expect(restored.title).toBe('My mix');
  expect(restored.tracks[0]).toMatchObject({ title: 'Chapter', duration: 12, kind: 'star', variant: 2, iconChosen: true });
  expect(await restored.tracks[0].audio.text()).toBe('audio');
  expect(new Uint8Array(await restored.tracks[0].artwork.arrayBuffer())).toEqual(png);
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
  manifest.tracks[0].duration = 0;
  await expect(importPlaylist(archive({ a: strToU8('audio'), i: png }))).rejects.toThrow('Prepare');
  manifest.version = 2;
  await expect(importPlaylist(archive({}))).rejects.toThrow('unsupported');
});
