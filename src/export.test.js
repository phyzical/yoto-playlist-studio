import { afterEach, expect, it, vi } from 'vitest';
import { strFromU8, unzipSync } from 'fflate';
vi.mock('./icons.js', () => ({ iconPng: vi.fn(async (title, kind, variant, artwork) => artwork || new Blob(['png'])) }));
import { exportPlaylist } from './export.js';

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

it.each([['image/jpeg', 'cover.jpg'], ['image/png', 'cover.png']])('includes the original %s cover and manual-upload instructions in the archive', async (type, name) => {
  vi.useFakeTimers();
  let archive;
  vi.stubGlobal('document', { createElement: vi.fn(() => ({ click: vi.fn() })) });
  vi.spyOn(URL, 'createObjectURL').mockImplementation((blob) => { archive = blob; return 'blob:archive'; });
  vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});
  const tracks = [{ title: 'Track', audio: new Blob(['audio']), duration: 1, kind: 'star', variant: 0 }];

  await exportPlaylist('Mix', tracks, new Blob(['cover'], { type }));
  const files = unzipSync(new Uint8Array(await archive.arrayBuffer()));
  expect(JSON.parse(strFromU8(files['playlist.json'])).cover).toBe(name);
  expect(strFromU8(files[name])).toBe('cover');
  expect(strFromU8(files['UPLOAD-INSTRUCTIONS.txt'])).toContain('Upload the cover image');
  await vi.runAllTimersAsync();
});
