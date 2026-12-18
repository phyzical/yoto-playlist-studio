import { describe, expect, it } from 'vitest';
import { createYotoContent, LIMITS, orderFiles, safeName, trackName, validatePlaylist } from './playlist.js';
import { artworkToIcon, iconChoices, iconKinds, iconLabel, iconPixels, iconPng, iconSvg, suggestIcon, titleFromFilename } from './icons.js';
import { checkSource } from './media.js';

const prepared = (overrides = {}) => ({ title: 'Moon story', audio: { size: 1000 }, duration: 60, ...overrides });
const uploaded = (title = 'Moon story') => ({
  title, mediaId: 'icon-id',
  transcode: { transcodedSha256: 'audio-hash', transcodedInfo: { duration: 60, fileSize: 1000, channels: 2, format: 'mp3' } },
});

it.each([
  ['video.mp4', 500_000_001],
  ['video.mkv', 5_000_000_000],
  ['audio.mp3', 500_000_001],
])('accepts %s sources of %i bytes without an application size cap', (name, size) => {
  expect(() => checkSource({ name, size })).not.toThrow();
});

describe('file ordering', () => {
  const files = (...names) => names.map((name) => ({ name }));
  const names = (items) => items.map(({ name }) => name);

  it('orders a batch by the first filename number rather than alphabetically', () => {
    const input = files('10 - Apple.mp3', '2 - Zebra.mp3', '01 - Moon.mp3', '2 - Bear.mp3');
    expect(names(orderFiles(input))).toEqual(['01 - Moon.mp3', '2 - Zebra.mp3', '2 - Bear.mp3', '10 - Apple.mp3']);
    expect(names(input)).toEqual(['10 - Apple.mp3', '2 - Zebra.mp3', '01 - Moon.mp3', '2 - Bear.mp3']);
  });

  it('handles numbers after text and numbers larger than the safe integer range', () => {
    expect(names(orderFiles(files('Part 9007199254740993.mp3', 'Chapter 9007199254740992.mp3'))))
      .toEqual(['Chapter 9007199254740992.mp3', 'Part 9007199254740993.mp3']);
  });

  it('preserves selection order when any filename has no number, including digits only in extensions', () => {
    const input = files('Track 2.mp3', 'Untitled.mp4', 'Track 1.mp3');
    expect(names(orderFiles(input))).toEqual(names(input));
    const unnumbered = files('Zebra.mp3', 'Apple.mp3');
    expect(names(orderFiles(unnumbered))).toEqual(names(unnumbered));
  });
});

describe('Yoto limits', () => {
  it('accepts exact single-track and total boundaries', () => {
    const tracks = Array.from({ length: 5 }, () => prepared({ audio: { size: LIMITS.trackBytes }, duration: LIMITS.trackSeconds }));
    expect(() => validatePlaylist('Album', tracks)).not.toThrow();
    expect(() => validatePlaylist('Album', Array.from({ length: 100 }, () => prepared()))).not.toThrow();
  });
  it.each([
    ['title', '', [prepared()]],
    ['title length', 'A'.repeat(LIMITS.titleCharacters + 1), [prepared()]],
    ['empty playlist', 'Album', []],
    ['count', 'Album', Array.from({ length: 101 }, () => prepared())],
    ['unprepared', 'Album', [prepared({ audio: null })]],
    ['missing title', 'Album', [prepared({ title: ' ' })]],
    ['invalid duration', 'Album', [prepared({ duration: NaN })]],
    ['zero duration', 'Album', [prepared({ duration: 0 })]],
    ['track size', 'Album', [prepared({ audio: { size: LIMITS.trackBytes + 1 } })]],
    ['track length', 'Album', [prepared({ duration: LIMITS.trackSeconds + 0.1 })]],
    ['total size', 'Album', Array.from({ length: 6 }, () => prepared({ audio: { size: 90_000_000 } }))],
    ['total length', 'Album', Array.from({ length: 6 }, () => prepared({ duration: 3100 }))],
  ])('rejects %s violations', (_, title, tracks) => {
    expect(() => validatePlaylist(title, tracks)).toThrow();
  });
});

describe('Yoto content', () => {
  it('makes one ordered chapter per file with matching icon and transcoded references', () => {
    const result = createYotoContent(' My Mix ', [uploaded('Second file first'), uploaded('First file second')]);
    expect(result.title).toBe('My Mix');
    expect(result.content.chapters.map(({ key, title }) => ({ key, title }))).toEqual([
      { key: '01', title: 'Second file first' }, { key: '02', title: 'First file second' },
    ]);
    expect(result.content.chapters[0].tracks).toEqual([{
      key: '01', title: 'Second file first', overlayLabel: '1',
      display: { icon16x16: 'yoto:#icon-id' }, trackUrl: 'yoto:#audio-hash',
      duration: 60, fileSize: 1000, channels: 'stereo', format: 'mp3', type: 'audio',
    }]);
    expect(result.metadata.media).toMatchObject({ duration: 120, fileSize: 2000 });
  });
  it('rejects incomplete or oversized transcoded media rather than publishing an invalid card', () => {
    const track = uploaded();
    delete track.transcode.transcodedInfo;
    expect(() => createYotoContent('Album', [track])).toThrow('duration, file size, format');
    const large = uploaded();
    large.transcode.transcodedInfo.duration = 3601;
    expect(() => createYotoContent('Album', [large])).toThrow('60 minute');
  });
  it('uses Yoto’s returned format and omits optional unknown channel metadata', () => {
    const track = uploaded();
    track.transcode.transcodedInfo.format = 'ogg';
    delete track.transcode.transcodedInfo.channels;

    const content = createYotoContent('Album', [track]);
    expect(content.content.chapters[0].tracks[0].format).toBe('ogg');
    expect(content.content.chapters[0].tracks[0]).not.toHaveProperty('channels');
  });
  it.each([1, 'mono'])('normalizes %s channel metadata', (channels) => {
    const track = uploaded();
    track.transcode.transcodedInfo.channels = channels;
    expect(createYotoContent('Album', [track]).content.chapters[0].tracks[0].channels).toBe('mono');
  });
});

describe('filename-based artwork and exports', () => {
  it('converts rectangular artwork into a 16×16 PNG and uses it as the selected icon', async () => {
    const pixels = new Uint8ClampedArray(32 * 24 * 4);
    for (let i = 0; i < pixels.length; i += 4) {
      pixels[i] = (i / 4) % 32 < 16 ? 255 : 0;
      pixels[i + 2] = 100;
      pixels[i + 3] = 255;
    }
    const icon = await artworkToIcon({ width: 32, height: 24, data: pixels });
    const bytes = new Uint8Array(await icon.arrayBuffer());
    const png = new DataView(bytes.buffer);
    expect(icon.type).toBe('image/png');
    expect([...bytes.slice(0, 8)]).toEqual([137, 80, 78, 71, 13, 10, 26, 10]);
    expect([png.getUint32(16), png.getUint32(20)]).toEqual([16, 16]);
    expect(await iconPng('Story', 'artwork', 0, icon)).toBe(icon);
    await expect(iconPng('Story', 'artwork', 0)).rejects.toThrow('artwork icon is missing');
  });
  it('cleans file extensions and separators without stripping ordering', () => {
    expect(titleFromFilename('01_Bedtime-stories.MP4')).toBe('01 Bedtime stories');
    expect(suggestIcon(titleFromFilename('01_Bedtime-stories.MP4'))).toBe('moon');
    expect(suggestIcon('Rocket adventure')).toBe('rocket');
    expect(suggestIcon('Unfamiliar name')).toBe('star');
  });
  it('suggests a library icon when no template matches and searches all available icon sources', () => {
    expect(suggestIcon('Coffee time')).toBe('pixel:coffee');
    expect(iconLabel('pixel:coffee')).toBe('coffee (pixelarticons)');
    expect(iconChoices('COFFEE').map(({ kind }) => kind)).toContain('pixel:coffee');
    expect(iconChoices('art').map(({ kind }) => kind)).not.toContain('pixel:coffee');
    expect(iconChoices('alarm clock').map(({ kind }) => kind)).toContain('pixel:alarm-clock');
    expect(iconChoices('jellyfin', true).map(({ kind }) => kind)).toEqual(['artwork']);
    expect(iconChoices('jellyfin', false)).toEqual([]);
    expect(iconChoices('not-a-real-icon-name')).toEqual([]);
    expect(iconSvg('Coffee', 'pixel:coffee', 0)).toContain('<path');
    expect(iconSvg('Coffee', 'pixel:coffee', 0)).not.toBe(iconSvg('Coffee', 'pixel:coffee', 1));
    expect(() => iconSvg('Coffee', 'pixel:missing', 0)).toThrow('Unknown icon');
  });
  it('keeps every motif inside 16x16 and makes palette changes deterministic', () => {
    for (const kind of iconKinds) {
      const pixels = iconPixels('Example', kind);
      expect(pixels.length).toBeGreaterThan(0);
      expect(pixels.every(({ x, y }) => x >= 0 && x < 16 && y >= 0 && y < 16)).toBe(true);
      expect(iconPixels('Example', kind)).toEqual(pixels);
      expect(iconPixels('Example', kind, 1)).not.toEqual(pixels);
    }
    expect(iconSvg('<script>alert(1)</script>', 'rocket', 0)).not.toContain('<script>');
  });
  it('uses safe, unique numbered paths even for duplicate and path-like names', () => {
    expect(safeName('../../danger<>:*?')).not.toMatch(/[<>:/\\*?]/);
    const track = { title: 'Same' };
    expect(trackName(track, 0)).toBe('001 - Same');
    expect(trackName(track, 1)).toBe('002 - Same');
    expect(safeName('...')).toBe('playlist');
  });
});
