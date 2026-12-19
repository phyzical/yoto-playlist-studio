import { zip, strFromU8, strToU8 } from 'fflate';
import { iconLabel, iconPng } from './icons.js';
import { audioDuration } from './media.js';
import { LIMITS, safeName, trackName, validatePlaylist } from './playlist.js';

const BACKUP_ICON_BYTES = 1_000_000;
const BACKUP_TOTAL_BYTES = LIMITS.bytes + 20_000_000;

export async function exportPlaylist(title, tracks, cover) {
  validatePlaylist(title, tracks);
  const files = {};
  const assets = [];
  const manifest = { version: 1, title: title.trim(), tracks: [] };
  let totalBytes = tracks.reduce((total, track) => total + track.audio.size, 0);
  const addArtwork = (blob, limit) => {
    if (blob.size > limit) throw new Error(`Backup images must be ${limit / 1_000_000} MB or smaller.`);
    totalBytes += blob.size;
    if (totalBytes > BACKUP_TOTAL_BYTES) throw new Error('Backup audio and images exceed the 520 MB ZIP restore limit.');
  };
  if (cover) {
    if (!(cover instanceof Blob) || !['image/jpeg', 'image/png'].includes(cover.type)) throw new Error('Choose a JPEG or PNG cover image.');
    addArtwork(cover, LIMITS.trackBytes);
    manifest.cover = cover.type === 'image/png' ? 'cover.png' : 'cover.jpg';
    assets.push([manifest.cover, cover, false]);
  }
  for (const [index, track] of tracks.entries()) {
    const name = trackName(track, index);
    const audio = `audio/${name}.mp3`;
    const icon = `icons/${name}.png`;
    const iconBlob = await iconPng(track.title, track.kind, track.variant, track.artwork);
    addArtwork(iconBlob, BACKUP_ICON_BYTES);
    assets.push([audio, track.audio, true], [icon, iconBlob, false]);
    const artwork = track.artwork && track.kind !== 'artwork' ? `artwork/${name}.png` : undefined;
    if (artwork) {
      addArtwork(track.artwork, BACKUP_ICON_BYTES);
      assets.push([artwork, track.artwork, false]);
    }
    manifest.tracks.push({
      title: track.title, audio, icon, duration: track.duration,
      kind: track.kind, variant: track.variant, iconChosen: !!track.iconChosen, ...(artwork ? { artwork } : {}),
    });
  }
  const manifestBytes = strToU8(JSON.stringify(manifest, null, 2));
  if (manifestBytes.length > 1_000_000) throw new Error('The playlist manifest exceeds the 1 MB ZIP restore limit.');
  for (const [path, blob, stored] of assets) {
    const bytes = new Uint8Array(await blob.arrayBuffer());
    files[path] = stored ? [bytes, { level: 0 }] : bytes;
  }
  files['playlist.json'] = manifestBytes;
  files['playlist.m3u'] = strToU8(`#EXTM3U\n${manifest.tracks.map((track) =>
    `#EXTINF:${Math.round(track.duration)},${track.title.replace(/[\r\n]/g, ' ')}\n${track.audio}`).join('\n')}\n`);
  files['UPLOAD-INSTRUCTIONS.txt'] = strToU8(
    'Open https://my.yotoplay.com/ and create a Make Your Own playlist.\n' +
    'Upload the numbered MP3 files in the audio folder in order, then assign each matching PNG from icons.\n' +
    (cover ? 'Upload the cover image in this ZIP as the playlist cover.\n' : '') +
    'Link the finished playlist to a Make Your Own card using the Yoto app or player.\n' +
    'playlist.json is a Studio manifest, NOT an importable Yoto playlist. M3U is for other audio players.\n',
  );
  const bytes = await new Promise((resolve, reject) => zip(files, { level: 1 }, (error, data) =>
    error ? reject(error) : resolve(data)));
  download(new Blob([bytes], { type: 'application/zip' }), `${safeName(title)}.zip`);
}

async function extractPlaylistFiles(file) {
  const worker = new Worker(new URL('./zip-worker.js', import.meta.url), { type: 'module' });
  const readFiles = (paths, maxBytes, archive) => new Promise((resolve, reject) => {
    worker.onmessage = ({ data }) => data.error ? reject(new Error(data.error)) : resolve(data.files);
    worker.onerror = (event) => reject(new Error(`ZIP worker failed: ${event.message}`));
    worker.onmessageerror = () => reject(new Error('Could not read the ZIP worker response.'));
    worker.postMessage({ file: archive, paths: [...paths], maxBytes, maxTotalBytes: BACKUP_TOTAL_BYTES });
  });
  try {
    return await collectPlaylistFiles(file, readFiles);
  } finally {
    worker.terminate();
  }
}

async function collectPlaylistFiles(file, readFiles) {
  let manifest;
  try {
    const files = await readFiles(['playlist.json'], 1_000_000, file);
    if (!files['playlist.json']) throw new Error('Missing playlist.json.');
    manifest = JSON.parse(strFromU8(files['playlist.json']));
  } catch (error) {
    throw new Error(`Could not read the Studio playlist manifest from this ZIP: ${error instanceof Error ? error.message : String(error)}`, { cause: error });
  }
  if (!manifest || manifest.version !== 1 || typeof manifest.title !== 'string' ||
      !Array.isArray(manifest.tracks) || !manifest.tracks.length || manifest.tracks.length > LIMITS.tracks) {
    throw new Error('This ZIP has an invalid or unsupported Studio playlist manifest.');
  }
  const paths = new Set();
  if (manifest.cover !== undefined) {
    if (manifest.cover !== 'cover.png' && manifest.cover !== 'cover.jpg') {
      throw new Error('This ZIP has an invalid cover image path.');
    }
    paths.add(manifest.cover);
  }
  for (const track of manifest.tracks) {
    if (!track || typeof track.title !== 'string' || typeof track.audio !== 'string' ||
        typeof track.icon !== 'string' || (track.artwork !== undefined && typeof track.artwork !== 'string') ||
        (track.kind !== undefined && typeof track.kind !== 'string') ||
        (track.variant !== undefined && (!Number.isSafeInteger(track.variant) || track.variant < 0)) ||
        (track.iconChosen !== undefined && typeof track.iconChosen !== 'boolean')) {
      throw new Error('This ZIP has invalid track information.');
    }
    for (const path of [track.audio, track.icon, ...(track.artwork ? [track.artwork] : [])]) {
      if (paths.has(path)) throw new Error('This ZIP references the same file more than once.');
      paths.add(path);
    }
    if (track.kind !== undefined) iconLabel(track.kind);
  }
  const files = await readFiles(paths, LIMITS.trackBytes);
  return { manifest, files };
}

export async function importPlaylist(file) {
  const { manifest, files } = await extractPlaylistFiles(file);
  let cover;
  if (manifest.cover) {
    const data = files[manifest.cover];
    if (!data?.length) throw new Error('The ZIP is missing its cover image.');
    cover = new Blob([data], { type: manifest.cover === 'cover.png' ? 'image/png' : 'image/jpeg' });
    const url = URL.createObjectURL(cover);
    try {
      const image = new Image();
      image.src = url;
      await image.decode();
    } catch (error) {
      throw new Error('The ZIP contains an invalid cover image.', { cause: error });
    } finally {
      URL.revokeObjectURL(url);
    }
  }
  const png = async (path) => {
    const data = files[path];
    if (!data || data.length > BACKUP_ICON_BYTES || data.length < 33 ||
        ![137, 80, 78, 71, 13, 10, 26, 10].every((byte, index) => data[index] === byte)) {
      throw new Error(`The ZIP contains a missing or invalid icon: ${path}`);
    }
    const header = new DataView(data.buffer, data.byteOffset, data.byteLength);
    if (header.getUint32(8) !== 13 || header.getUint32(12) !== 0x49484452 ||
        header.getUint32(16) !== 16 || header.getUint32(20) !== 16) {
      throw new Error(`The ZIP contains a missing or invalid icon: ${path}`);
    }
    const blob = new Blob([data], { type: 'image/png' });
    const url = URL.createObjectURL(blob);
    try {
      const image = new Image();
      image.src = url;
      await image.decode();
      if (image.naturalWidth !== 16 || image.naturalHeight !== 16) {
        throw new Error('Icons must be 16×16 pixels.');
      }
    } catch (error) {
      throw new Error(`The ZIP contains a missing or invalid icon: ${path}`, { cause: error });
    } finally {
      URL.revokeObjectURL(url);
    }
    return blob;
  };
  const tracks = [];
  for (const track of manifest.tracks) {
    const audioBytes = files[track.audio];
    if (!audioBytes?.length) throw new Error(`The ZIP is missing audio for "${track.title}".`);
    const icon = await png(track.icon);
    const kind = track.kind ?? 'artwork';
    const artwork = track.artwork ? await png(track.artwork) : kind === 'artwork' ? icon : undefined;
    const audio = new Blob([audioBytes], { type: 'audio/mpeg' });
    let duration;
    try {
      duration = await audioDuration(audio);
    } catch (error) {
      throw new Error(`Could not read the audio for "${track.title}": ${error instanceof Error ? error.message : String(error)}`, { cause: error });
    }
    tracks.push({
      title: track.title, audio, duration, kind, variant: track.variant ?? 0,
      iconChosen: track.iconChosen ?? true, ...(artwork ? { artwork } : {}),
    });
  }
  validatePlaylist(manifest.title, tracks);
  return { title: manifest.title, tracks, ...(cover ? { cover } : {}) };
}

export function download(blob, name) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
}
