import { accessToken } from './auth.js';
import { iconPng } from './icons.js';
import { createYotoContent, LIMITS, validatePlaylist } from './playlist.js';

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
    const guidance = response.status === 401
      ? 'Reconnect to Yoto.'
      : response.status === 403 && rawDetail.includes('user:content:view')
        ? 'Reconnect to Yoto to grant content viewing access. Check that your developer app allows user:content:view and user:content:manage.'
        : 'Check developer permissions and try again.';
    throw new Error(`Yoto request failed (${response.status}). ${guidance}${detail ? ` Response: ${detail}` : ''}`);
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

export async function getMyPlaylist(cardId) {
  if (typeof cardId !== 'string' || !cardId) throw new Error('Choose a Yoto playlist to edit.');
  const data = await request(`/content/${encodeURIComponent(cardId)}`, { cache: 'no-store' });
  const card = data?.card;
  if (!validCard(card, cardId)) {
    throw new Error('Yoto returned an invalid playlist. It could not be loaded for editing.');
  }
  return card;
}

function validCard(card, cardId) {
  if (!card || card.cardId !== cardId || typeof card.title !== 'string' ||
      !card.content || !Array.isArray(card.content.chapters) || !card.content.chapters.length ||
      card.content.chapters.length > LIMITS.tracks ||
      card.content.chapters.some((chapter) => !chapter || typeof chapter.title !== 'string' ||
        !Array.isArray(chapter.tracks) || !chapter.tracks.length ||
        chapter.tracks.some((track) => !validMedia(track)))) {
    return false;
  }
  return true;
}

function sameCard(first, second) {
  const canonical = (value) => JSON.stringify(value, (_, item) => {
    if (!item || typeof item !== 'object' || Array.isArray(item)) return item;
    return Object.fromEntries(Object.keys(item).sort().map((key) => [key, item[key]]));
  });
  return canonical(first) === canonical(second);
}

function containsValues(actual, expected) {
  if (!expected || typeof expected !== 'object') return actual === expected;
  if (!actual || typeof actual !== 'object' || Array.isArray(actual) !== Array.isArray(expected)) return false;
  if (Array.isArray(expected)) {
    return actual.length === expected.length && expected.every((item, index) => containsValues(actual[index], item));
  }
  return Object.keys(expected).every((key) => Object.hasOwn(actual, key) && containsValues(actual[key], expected[key]));
}

async function ensureUnchanged(card) {
  const latest = await getMyPlaylist(card.cardId);
  if (!sameCard(card, latest)) {
    throw new Error('This playlist changed in Yoto since it was loaded. Your edits have not been saved. Copy any unsaved changes, then reload the playlist before editing again.');
  }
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

async function uploadIcon(track) {
  const result = await request(`/media/displayIcons/user/me/upload?autoConvert=false&filename=${encodeURIComponent(track.title)}`, {
    method: 'POST',
    headers: { 'Content-Type': 'image/png' },
    body: await iconPng(track.title, track.kind, track.variant, track.artwork),
  });
  if (!result.displayIcon?.mediaId) throw new Error(`Yoto did not return an icon ID for "${track.title}".`);
  return result.displayIcon.mediaId;
}

function setChapterIcon(chapter, mediaId) {
  chapter.display = { ...chapter.display, icon16x16: `yoto:#${mediaId}` };
  for (const track of chapter.tracks) {
    track.display = { ...track.display, icon16x16: `yoto:#${mediaId}` };
  }
}

function setChapterTitle(chapter, title) {
  const previousTitle = chapter.title;
  chapter.title = title;
  for (const track of chapter.tracks) {
    if (track.title === previousTitle) track.title = title;
  }
}

function validMedia(track) {
  return track && Number.isFinite(track.duration) && track.duration > 0 &&
    Number.isFinite(track.fileSize) && track.fileSize > 0;
}

function mediaTotals(mediaTracks) {
  if (mediaTracks.some((track) => !validMedia(track))) {
    throw new Error('Yoto returned incomplete playlist media information. This playlist cannot be updated safely.');
  }
  let duration = 0;
  let fileSize = 0;
  for (const track of mediaTracks) {
    duration += track.duration;
    fileSize += track.fileSize;
  }
  if (mediaTracks.some((track) => track.duration > LIMITS.trackSeconds || track.fileSize > LIMITS.trackBytes) ||
      duration > LIMITS.seconds || fileSize > LIMITS.bytes) {
    throw new Error("This playlist exceeds Yoto's 100 MB / 60 minute track or 500 MB / 5 hour playlist limit.");
  }
  return { duration, fileSize };
}

function updateCardMedia(card, chapters) {
  const { duration, fileSize } = mediaTotals(chapters.flatMap((chapter) => chapter.tracks));
  card.metadata ??= {};
  card.metadata.media = {
    ...card.metadata.media,
    duration,
    fileSize,
    readableFileSize: Math.round(fileSize / 1_000_000 * 10) / 10,
  };
}

export async function updateMyPlaylist(card, title, entries, onProgress, cover, removeCover = false) {
  if (!card?.cardId) throw new Error('The Yoto playlist to update is missing its ID.');
  if (!title.trim()) throw new Error('Give your playlist a title.');
  if (title.trim().length > LIMITS.titleCharacters) {
    throw new Error(`Playlist titles must be ${LIMITS.titleCharacters} characters or fewer.`);
  }
  if (!entries.length) throw new Error('Keep at least one chapter in the playlist.');
  if (entries.length > LIMITS.tracks) throw new Error('Yoto playlists support up to 100 tracks.');
  if (entries.some((entry) => typeof entry.title !== 'string' || !entry.title.trim())) {
    throw new Error('Every chapter needs a title.');
  }
  const localTracks = entries.filter((entry) => !entry.remoteChapter);
  if (localTracks.length) validatePlaylist(title, localTracks);
  mediaTotals(entries.flatMap((entry) => entry.remoteChapter
    ? entry.remoteChapter.tracks
    : [{ duration: entry.duration, fileSize: entry.audio.size }]));
  accessToken();
  onProgress('Checking for changes in Yoto...', 0);
  await ensureUnchanged(card);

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
  const updatedIcons = new Map();
  for (const [index, track] of entries.entries()) {
    if (track.remoteChapter) {
      if (track.iconDirty) {
        onProgress(`Uploading icon ${index + 1}/${entries.length}`, index);
        updatedIcons.set(track, await uploadIcon(track));
      }
      continue;
    }
    onProgress(`Uploading ${index + 1}/${entries.length}: ${track.title}`, index);
    const transcode = await uploadAudio(track.audio);
    onProgress(`Uploading icon ${index + 1}/${entries.length}`, index);
    const mediaId = await uploadIcon(track);
    uploaded.push({ title: track.title, transcode, mediaId });
  }

  const newChapters = uploaded.length ? createYotoContent(title, uploaded).content.chapters : [];
  let newChapterIndex = 0;
  const usedKeys = new Set(card.content.chapters.map(({ key }) => key).filter((key) => typeof key === 'string'));
  let nextKey = 1;
  const chapters = entries.map((entry, index) => {
    const chapter = entry.remoteChapter
      ? structuredClone(entry.remoteChapter)
      : newChapters[newChapterIndex++];
    if (entry.remoteChapter) {
      setChapterTitle(chapter, entry.title.trim());
      if (updatedIcons.has(entry)) setChapterIcon(chapter, updatedIcons.get(entry));
    } else {
      while (usedKeys.has(String(nextKey).padStart(2, '0'))) nextKey++;
      chapter.key = String(nextKey++).padStart(2, '0');
      usedKeys.add(chapter.key);
    }
    chapter.overlayLabel = String(index + 1);
    for (const track of chapter.tracks) track.overlayLabel = String(index + 1);
    return chapter;
  });

  const updatedCard = structuredClone(card);
  updatedCard.title = title.trim();
  updatedCard.content.chapters = chapters;
  updateCardMedia(updatedCard, chapters);
  if (coverUrl) updatedCard.metadata.cover = { ...updatedCard.metadata.cover, imageL: coverUrl };
  else if (removeCover) delete updatedCard.metadata.cover;
  await ensureUnchanged(card);
  onProgress('Saving changes to your Yoto playlist...', entries.length);
  // Never automatically retry this update: a lost response leaves the result unknown.
  try {
    const result = await request('/content', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(updatedCard),
    });
    const savedCard = result?.card;
    const matchesChapters = validCard(savedCard, card.cardId) &&
      containsValues(savedCard, updatedCard) &&
      (!removeCover || !!coverUrl || !Object.hasOwn(savedCard.metadata ?? {}, 'cover')) &&
      savedCard.content.chapters.length === chapters.length &&
      savedCard.content.chapters.every((chapter, index) => chapter.key === chapters[index].key);
    return matchesChapters ? { card: savedCard } : { card: updatedCard, needsReload: true };
  } catch (error) {
    throw new Error(`Playlist update could not be confirmed. Check your Yoto library before retrying. ${error.message}`);
  }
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
    const mediaId = await uploadIcon(track);
    uploaded.push({ title: track.title, transcode, mediaId });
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
