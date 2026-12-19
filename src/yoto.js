import { accessToken } from './auth.js';
import { iconPng } from './icons.js';
import { createYotoContent, validatePlaylist } from './playlist.js';

const API = 'https://api.yotoplay.com';

async function request(path, options = {}, allowPending = false) {
  const response = await fetch(`${API}${path}`, {
    ...options,
    headers: { Accept: 'application/json', Authorization: `Bearer ${accessToken()}`, ...options.headers },
    signal: AbortSignal.timeout(60000),
  });
  if (!response.ok) {
    const rawDetail = (await response.text()).trim().replace(/\s+/g, ' ');
    const detail = rawDetail.length > 500 ? `${rawDetail.slice(0, 500)}...` : rawDetail;
    throw new Error(`Yoto request failed (${response.status}). ${response.status === 401 ? 'Reconnect to Yoto.' : 'Check developer permissions and try again.'}${detail ? ` Response: ${detail}` : ''}`);
  }
  if (allowPending && response.status === 202) return { pending: true };
  return response.json();
}

export async function listMyPlaylists() {
  const data = await request('/content/mine');
  if (!data || !Array.isArray(data.cards) || !data.cards.every((card) =>
    card && typeof card.cardId === 'string' && typeof card.title === 'string')) {
    throw new Error('Yoto returned an invalid playlist listing.');
  }
  return data.cards.map(({ cardId, title }) => ({ cardId, title }));
}

export async function uploadAudio(audio) {
  const data = await request('/media/transcode/audio/uploadUrl');
  const { uploadUrl, uploadId } = data.upload ?? {};
  if (typeof uploadUrl !== 'string' || !uploadId || new URL(uploadUrl).protocol !== 'https:') {
    throw new Error('Yoto did not return a valid secure audio upload URL.');
  }
  const response = await fetch(uploadUrl, {
    method: 'PUT', headers: { 'Content-Type': 'audio/mpeg' }, body: audio,
    signal: AbortSignal.timeout(300000),
  });
  if (!response.ok) throw new Error(`Audio upload failed (${response.status}).`);
  const deadline = Date.now() + 300000;
  while (Date.now() < deadline) {
    // Yoto can return 202 while processing. Authentication and server errors must not be hidden.
    const result = await request(`/media/upload/${encodeURIComponent(uploadId)}/transcoded?loudnorm=false`, {}, true);
    if (result.transcode?.transcodedSha256) return result.transcode;
    await new Promise((resolve) => setTimeout(resolve, 2000));
  }
  throw new Error('Yoto audio processing timed out after five minutes. No playlist was created.');
}

export async function publishPlaylist(title, tracks, onProgress, cover) {
  validatePlaylist(title, tracks);
  accessToken();
  let coverUrl;
  if (cover) {
    if (!(cover instanceof Blob) || !['image/jpeg', 'image/png'].includes(cover.type)) {
      throw new Error('Choose a JPEG or PNG cover image.');
    }
    onProgress('Uploading playlist cover...', 0);
    const result = await request('/media/coverImage/user/me/upload?autoconvert=true&coverType=default', {
      method: 'POST', headers: { 'Content-Type': cover.type }, body: cover,
    });
    coverUrl = result?.coverImage?.mediaUrl;
    if (typeof coverUrl !== 'string' || !URL.canParse(coverUrl) || new URL(coverUrl).protocol !== 'https:') {
      throw new Error('Yoto did not return a valid cover image URL.');
    }
  }
  const uploaded = [];
  for (const [index, track] of tracks.entries()) {
    onProgress(`Uploading ${index + 1}/${tracks.length}: ${track.title}`, index);
    const transcode = await uploadAudio(track.audio);
    onProgress(`Uploading icon ${index + 1}/${tracks.length}`, index);
    const result = await request(`/media/displayIcons/user/me/upload?autoConvert=false&filename=${encodeURIComponent(track.title)}`, {
      method: 'POST',
      headers: { 'Content-Type': 'image/png' },
      body: await iconPng(track.title, track.kind, track.variant, track.artwork),
    });
    if (!result.displayIcon?.mediaId) throw new Error(`Yoto did not return an icon ID for "${track.title}".`);
    uploaded.push({ title: track.title, transcode, mediaId: result.displayIcon.mediaId });
  }
  const content = createYotoContent(title, uploaded, coverUrl);
  onProgress('Creating your Yoto playlist...', tracks.length);
  // Never automatically retry this non-idempotent request: it could create duplicate playlists.
  try {
    return await request('/content', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(content),
    });
  } catch (error) {
    throw new Error(`Playlist creation could not be confirmed. Check your Yoto library before retrying to avoid duplicates. ${error.message}`);
  }
}
