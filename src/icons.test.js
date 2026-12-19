import { afterEach, beforeEach, expect, it, vi } from 'vitest';

vi.mock('image-to-pixel', () => ({ createPixelator: vi.fn() }));
import { createPixelator } from 'image-to-pixel';
import { iconChoices, iconLabel, iconPng, setTrackArtwork } from './icons.js';

let pixelator;
let converted;
beforeEach(() => {
  converted = new Blob(['png'], { type: 'image/png' });
  pixelator = {
    process: vi.fn().mockResolvedValue({ width: 16, height: 16, toBlob: async () => converted }),
    destroy: vi.fn(),
  };
  createPixelator.mockResolvedValue(pixelator);
  vi.stubGlobal('Image', class { decode() { return Promise.resolve(); } });
  vi.spyOn(URL, 'createObjectURL').mockReturnValueOnce('blob:source').mockReturnValueOnce('blob:converted');
  vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});
});
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });

it('converts an uploaded photo and replaces the previous artwork only after success', async () => {
  const track = { kind: 'star', artwork: new Blob(['old']), artworkUrl: 'blob:old' };
  await setTrackArtwork(track, new Blob(['photo'], { type: 'image/jpeg' }));

  expect(pixelator.process).toHaveBeenCalledWith(expect.any(Image), expect.objectContaining({
    size: { width: 16, height: 16, resample: 'box' },
    frame: { aspect: '1:1' },
  }));
  expect(track).toMatchObject({ artwork: converted, artworkUrl: 'blob:converted', kind: 'artwork' });
  expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:source');
  expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:old');
  expect(pixelator.destroy).toHaveBeenCalledOnce();
  expect(iconLabel(track.kind)).toBe('Artwork');
  expect(iconChoices('artwork', true)).toContainEqual({ kind: 'artwork', label: 'Artwork' });
  expect(await iconPng('Song', track.kind, 0, track.artwork)).toBe(converted);
});

it('keeps the previous icon if the photo cannot be decoded', async () => {
  vi.stubGlobal('Image', class { decode() { return Promise.reject(new Error('bad image')); } });
  const track = { kind: 'artwork', artwork: new Blob(['old']), artworkUrl: 'blob:old' };
  const previous = { ...track };

  await expect(setTrackArtwork(track, new Blob(['invalid']))).rejects.toThrow('artwork image could not be decoded');
  expect(track).toEqual(previous);
  expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:source');
  expect(URL.revokeObjectURL).not.toHaveBeenCalledWith('blob:old');
});
