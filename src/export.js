import { zip, strToU8 } from 'fflate';
import { iconPng } from './icons.js';
import { safeName, trackName, validatePlaylist } from './playlist.js';

export async function exportPlaylist(title, tracks, cover) {
  validatePlaylist(title, tracks);
  const files = {};
  const manifest = { version: 1, title: title.trim(), tracks: [] };
  if (cover) {
    if (!(cover instanceof Blob) || !['image/jpeg', 'image/png'].includes(cover.type)) throw new Error('Choose a JPEG or PNG cover image.');
    manifest.cover = cover.type === 'image/png' ? 'cover.png' : 'cover.jpg';
    files[manifest.cover] = new Uint8Array(await cover.arrayBuffer());
  }
  for (const [index, track] of tracks.entries()) {
    const name = trackName(track, index);
    const audio = `audio/${name}.mp3`;
    const icon = `icons/${name}.png`;
    files[audio] = [new Uint8Array(await track.audio.arrayBuffer()), { level: 0 }];
    files[icon] = new Uint8Array(await (await iconPng(track.title, track.kind, track.variant, track.artwork)).arrayBuffer());
    manifest.tracks.push({ title: track.title, audio, icon, duration: track.duration });
  }
  files['playlist.json'] = strToU8(JSON.stringify(manifest, null, 2));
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

export function download(blob, name) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
}
