export const LIMITS = { tracks: 100, titleCharacters: 140, trackBytes: 100_000_000, bytes: 500_000_000, trackSeconds: 3600, seconds: 18000 };

export function orderFiles(files) {
  const numbered = files.map((file) => {
    const number = file.name.replace(/\.[^/.]+$/, '').match(/\d+/)?.[0];
    return { file, number: number === undefined ? null : BigInt(number) };
  });
  if (numbered.some(({ number }) => number === null)) return [...files];
  return numbered.sort((a, b) => a.number < b.number ? -1 : a.number > b.number ? 1 : 0)
    .map(({ file }) => file);
}

export function validatePlaylist(title, tracks) {
  if (!title.trim()) throw new Error('Give your playlist a title.');
  if (title.trim().length > LIMITS.titleCharacters) throw new Error(`Playlist titles must be ${LIMITS.titleCharacters} characters or fewer.`);
  if (!tracks.length) throw new Error('Add at least one track.');
  if (tracks.length > LIMITS.tracks) throw new Error('Yoto playlists support up to 100 tracks.');
  let bytes = 0;
  let seconds = 0;
  for (const track of tracks) {
    if (!track.title.trim()) throw new Error('Every track needs a title.');
    if (!track.audio || !Number.isFinite(track.duration) || track.duration <= 0) {
      throw new Error(`Prepare "${track.title}" before continuing.`);
    }
    if (track.audio.size > LIMITS.trackBytes || track.duration > LIMITS.trackSeconds) {
      throw new Error(`"${track.title}" exceeds Yoto's 100 MB / 60 minute track limit.`);
    }
    bytes += track.audio.size;
    seconds += track.duration;
  }
  if (bytes > LIMITS.bytes || seconds > LIMITS.seconds) {
    throw new Error("This playlist exceeds Yoto's 500 MB / 5 hour limit.");
  }
}

export function safeName(title) {
  return title.normalize('NFKC').replace(/[<>:"/\\|?*\u0000-\u001f]/g, '')
    .replace(/^\.+|[. ]+$/g, '').trim().slice(0, 100) || 'playlist';
}

export function trackName(track, index) {
  return `${String(index + 1).padStart(3, '0')} - ${safeName(track.title)}`;
}

export function createYotoContent(title, uploaded, coverUrl) {
  if (!title.trim() || !uploaded.length) throw new Error('A title and uploaded tracks are required.');
  let duration = 0;
  let fileSize = 0;
  const chapters = uploaded.map((track, index) => {
    const info = track.transcode?.transcodedInfo;
    const invalid = [];
    if (!track.title.trim()) invalid.push('title');
    if (!track.transcode?.transcodedSha256) invalid.push('transcoded audio hash');
    if (!track.mediaId) invalid.push('icon ID');
    if (!Number.isFinite(info?.duration) || info.duration <= 0) invalid.push('duration');
    if (!Number.isFinite(info?.fileSize) || info.fileSize <= 0) invalid.push('file size');
    if (typeof info?.format !== 'string') invalid.push('format');
    if (invalid.length) {
      throw new Error(`Yoto returned incomplete audio metadata for "${track.title}": ${invalid.join(', ')}.`);
    }
    const channels = info.channels === 1 || info.channels === 'mono'
      ? 'mono'
      : info.channels === 2 || info.channels === 'stereo' ? 'stereo' : undefined;
    const key = String(index + 1).padStart(2, '0');
    const display = { icon16x16: `yoto:#${track.mediaId}` };
    duration += info.duration;
    fileSize += info.fileSize;
    return {
      key, title: track.title, overlayLabel: String(index + 1), display,
      tracks: [{
        key: '01', title: track.title, overlayLabel: String(index + 1), display,
        trackUrl: `yoto:#${track.transcode.transcodedSha256}`,
        duration: info.duration, fileSize: info.fileSize,
        ...(channels ? { channels } : {}),
        format: info.format, type: 'audio',
      }],
    };
  });
  validatePlaylist(title, uploaded.map((track) => ({
    title: track.title,
    duration: track.transcode.transcodedInfo.duration,
    audio: { size: track.transcode.transcodedInfo.fileSize },
  })));
  return {
    title: title.trim(), content: { chapters },
    metadata: {
      media: { duration, fileSize, readableFileSize: Math.round(fileSize / 1_000_000 * 10) / 10 },
      ...(coverUrl ? { cover: { imageL: coverUrl } } : {}),
    },
  };
}
