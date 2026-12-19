import './style.css';
import { iconChoices, iconLabel, iconSvg, setTrackArtwork, suggestIcon, titleFromFilename } from './icons.js';
import { checkSource, prepareAudio } from './media.js';
import { exportPlaylist, importPlaylist } from './export.js';
import { LIMITS, orderFiles } from './playlist.js';
import { accessToken, beginLogin, disconnect, finishLogin, isConnected, redirectUri, restoreSession } from './auth.js';
import { readRuntimeClientId } from './runtime-config.js';
import { getMyPlaylist, listMyPlaylists, publishPlaylist, updateMyPlaylist } from './yoto.js';
import { allSelectableJellyfinItems, connectJellyfin, isVisibleJellyfinItem, savedJellyfinServer, saveJellyfinServer } from './jellyfin.js';

const tracks = [];
let cover;
let coverUrl;
let coverUrlIsLocal = false;
let coverDirty = false;
let removeRemoteCover = false;
let editingPlaylist;
let editingNeedsReload = false;
let busy = false;
let leavingPage = false;
let published = false;
let yotoPlaylists = null;
let yotoPlaylistsLoading = false;
let yotoPlaylistsError = '';
let loadingProgress = 0;
let loadingCompleted = 0;
let loadingProgressTimer;
let jellyfin;
let jellyfinPath = [];
let jellyfinItems = [];
let jellyfinOffset = 0;
let jellyfinTotal = 0;
let jellyfinSearch = '';
let jellyfinReturnSearch;
const jellyfinSelected = new Map();
const escape = (text) => String(text).replace(/[&<>"']/g, (char) =>
  ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);
const time = (seconds) => `${Math.floor(Math.round(seconds) / 60)}:${String(Math.round(seconds) % 60).padStart(2, '0')}`;

document.querySelector('#app').innerHTML = `
  <header class="topbar">
    <a class="brand" href="./" aria-label="Yoto Playlist Studio home"><span class="brand-icon" aria-hidden="true">▦</span> playlist studio<span class="brand-tag">for Yoto</span></a>
    <span class="local-badge"><span></span> Your files stay yours</span>
  </header>
  <main>
    <div id="error-top" class="error error-top" role="alert" hidden></div>
    <section class="intro">
      <div class="eyebrow">LITTLE FILES. BIG ADVENTURES.</div>
      <h1>Make their next<br><em>Yoto playlist.</em></h1>
      <p>Turn songs, stories and videos into a little adventure.<br>Publish straight to Yoto, or download a playlist ZIP for other players.</p>
      <div class="intro-tags"><span>01 &nbsp; Bring your files</span><span>02 &nbsp; Make it yours</span><span>03 &nbsp; Press play</span></div>
      <div class="hero-art" aria-hidden="true"><div class="orbit orbit-one"></div><div class="orbit orbit-two"></div><span class="little-star">✦</span><div class="player"><div class="knobs"><i></i><i></i></div><div class="player-face">${iconSvg('rocket', 'rocket', 0)}</div><div class="speaker">••••••<br>••••••<br>••••••</div></div><div class="art-label">a little imagination, on repeat.</div></div>
    </section>
    <div class="workspace">
      <section class="editor panel" aria-labelledby="playlist-heading">
        <div class="section-top"><div><div class="eyebrow">YOUR NEXT MIX</div><h2 id="playlist-heading">The playlist</h2></div><span id="track-count" class="pill">0 / 100 tracks</span></div>
        <div id="edit-banner" class="edit-banner" hidden><span>Editing a playlist from Yoto. Existing audio and icons stay as they are unless you change an icon.</span><button id="stop-editing" class="text-button" type="button">Start a new playlist</button></div>
        <label class="input-label" for="playlist-title">Playlist name</label>
        <input id="playlist-title" maxlength="140" value="My little adventures" placeholder="Give this adventure a name" />
        <div class="playlist-cover">
          <label class="input-label" for="playlist-cover">Playlist cover image (optional)</label>
          <div class="playlist-cover-content">
            <img id="cover-preview" alt="Playlist cover preview" hidden />
            <div><input id="playlist-cover" type="file" accept="image/jpeg,image/png" aria-describedby="cover-hint" />
            <p id="cover-hint">JPEG or PNG. This is the playlist cover, not a pixel icon.</p>
            <button id="remove-cover" class="text-button" type="button" hidden>Remove cover</button></div>
          </div>
        </div>
        <label class="dropzone" id="dropzone" for="files"><span class="upload-mark" aria-hidden="true">↑</span><strong>Drop your audio &amp; video here</strong><span>or <u>choose files</u> to start your mix</span><small>MP3, MP4, MOV, WebM, WAV &amp; more · processed on your device</small></label>
        <input id="files" class="file-input" type="file" multiple accept=".mp3,.mp4,.m4v,.mov,.webm,.mkv,.avi,.m4a,.m4b,.aac,.wav,.ogg,.flac" />
        <div class="restore-project"><label for="project-zip" class="text-button">Restore a playlist ZIP</label><input id="project-zip" type="file" accept=".zip,application/zip" /><small>Continue editing a ZIP downloaded from this studio.</small></div>
        <details class="jellyfin">
          <summary>Or add audio &amp; video from Jellyfin <span id="jellyfin-connection" class="connection">Not connected</span></summary>
          <fieldset id="jellyfin-controls">
            <form id="jellyfin-login" novalidate>
              <label class="input-label" for="jellyfin-server">Server URL</label>
              <input id="jellyfin-server" type="url" placeholder="https://jellyfin.example.com" autocomplete="url" />
              <label class="input-label" for="jellyfin-username">Username</label>
              <input id="jellyfin-username" autocomplete="username" />
              <label class="input-label" for="jellyfin-password">Password</label>
              <input id="jellyfin-password" type="password" autocomplete="current-password" />
              <p>Connect directly from this browser. Use HTTPS to protect your password; HTTP sends it unencrypted. Your server must allow this site's origin. The server address is saved in a cookie; credentials are not saved.</p>
              <button id="jellyfin-connect" class="button secondary" type="submit">Connect to Jellyfin</button>
            </form>
            <div id="jellyfin-browser" hidden>
              <form id="jellyfin-search-form">
                <label class="input-label" for="jellyfin-search">Search shows and movies across Jellyfin</label>
                <div class="jellyfin-search"><input id="jellyfin-search" type="search" placeholder="Search shows and movies" /><button class="button secondary" type="submit">Search</button></div>
              </form>
              <button id="jellyfin-clear-search" class="text-button" type="button" hidden>Clear search</button>
              <div class="jellyfin-toolbar"><strong id="jellyfin-location"></strong><button id="jellyfin-disconnect" class="text-button" type="button">Disconnect</button></div>
              <button id="jellyfin-back" class="text-button" type="button">← Back</button>
              <div id="jellyfin-items"></div>
              <button id="jellyfin-more" class="text-button" type="button">Load more</button>
              <div class="jellyfin-selection">
                <button id="jellyfin-select-all" class="text-button" type="button">Select all in this view</button>
                <button id="jellyfin-clear-selection" class="text-button" type="button">Clear all selections</button>
              </div>
              <button id="jellyfin-add" class="button secondary" type="button">Add selected media</button>
            </div>
          </fieldset>
        </details>
        <div class="list-heading"><span>TRACKS IN PLAY ORDER</span><span>16 × 16 PIXEL ICONS</span></div>
        <div id="tracks"></div>
        <div id="empty" class="empty-state"><span aria-hidden="true">${iconSvg('music', 'music', 0)}</span><strong>A good story starts with a first track.</strong><p>Add a few favourites. We'll take care of the pixels.</p></div>
        <div class="editor-footer"><span id="duration">0:00 total</span><span>One track = one chapter on your player</span></div>
      </section>
      <aside>
        <section class="panel finish-panel" aria-labelledby="finish-heading">
          <div class="eyebrow">READY WHEN YOU ARE</div><h2 id="finish-heading">From here to their ears.</h2>
          <p>Made for Yoto: save straight to your library, or download a ZIP with an M3U playlist for other audio players.</p>
          <div class="stats"><div><strong id="ready-count">0</strong><span>tracks ready</span></div><div><strong id="size">0 MB</strong><span>of 500 MB</span></div></div>
          <button id="publish" class="button primary" aria-describedby="save-hint" disabled>Save Yoto playlist <span aria-hidden="true">↗</span></button>
          <p id="save-hint" class="save-hint"></p>
          <label class="consent"><input id="consent" type="checkbox" /> I have permission to use this audio and artwork and agree to upload any new tracks, icons and cover to Yoto.</label>
          <details id="account"><summary>Connect your Yoto account <span id="connection" class="connection">Not connected</span></summary>
            <div class="account-content">
            <details class="developer-app-settings"><summary>Use your own Yoto developer app (optional)</summary>
              <div class="developer-app-content"><p>Register this exact callback URL and its origin in your <a href="https://yoto.dev/authentication/browser-auth/" target="_blank" rel="noreferrer">Yoto developer app</a>:</p><code id="callback"></code>
              <label class="input-label" for="client-id">Public client ID (not a secret)</label><input id="client-id" autocomplete="off" placeholder="Your Yoto client ID" /></div>
            </details>
            <p class="small">Sign-in redirects to Yoto and clears the local playlist. Download a ZIP first and restore it after signing in. Sessions last until expiry or this tab closes.</p>
            <button id="connect" class="button secondary">Sign in with Yoto ↗</button><button id="disconnect" class="text-button" hidden>Disconnect</button></div>
          </details>
          <section id="existing-playlists" class="existing-playlists" aria-labelledby="existing-playlists-title" hidden>
            <div class="existing-playlists-heading"><h3 id="existing-playlists-title">Your existing MYO playlists</h3><button id="refresh-playlists" class="text-button" type="button">Refresh</button></div>
            <p id="yoto-playlists-status" role="status" aria-live="polite"></p>
            <ul id="yoto-playlists"></ul>
          </section>
          <a id="library" class="library-link" href="https://my.yotoplay.com/" target="_blank" rel="noreferrer" hidden>Open Yoto to find and link your playlist ↗</a>
          <div class="divider"><span>OR DOWNLOAD A ZIP</span></div>
          <button id="export" class="button secondary" disabled>Download playlist ZIP <span aria-hidden="true">↓</span></button>
          <span id="export-note" class="button-note">MP3 files + matching PNG icons + optional cover + M3U playlist</span>
        </section>
        <section class="privacy-note"><span class="privacy-mark" aria-hidden="true">✳</span><div><strong>A little more private.</strong><p>Conversion and pixel art happen in your browser. No media leaves your device unless you choose to publish to Yoto.</p></div></section>
        <section class="tips"><h3>Small pixels. Big personality.</h3><p>Jellyfin artwork becomes pixel art when available. Upload a photo or search the icon library to choose your own. No AI service or API key needed.</p><p>100 tracks · 60 minutes / 100 MB each<br>5 hours / 500 MB per playlist</p></section>
      </aside>
    </div>
    <div id="status" class="status" role="status" aria-live="polite">Ready for your first track. Files are held in memory; keep this tab open.</div>
    <div id="error" class="error" aria-hidden="true" hidden></div>
  </main>
  <footer><span>Made for little listeners &amp; the people who make their playlists.</span><span>Independent project. Not affiliated with Yoto.</span><a class="support-link" href="https://www.buymeacoffee.com/phyzical" target="_blank" rel="noreferrer"><span aria-hidden="true">🍺</span> Buy me a beer ↗</a></footer>
  <div class="mobile-save">
    <button id="mobile-publish" class="button primary" type="button" aria-describedby="mobile-save-hint" disabled>Save Yoto playlist <span aria-hidden="true">↗</span></button>
    <div class="mobile-save-details"><span id="mobile-save-hint"></span><a href="#finish-heading">Save options</a></div>
  </div>
  <dialog id="icon-picker" class="icon-picker" aria-labelledby="icon-picker-title">
    <div class="icon-picker-heading"><h2 id="icon-picker-title">Choose an icon</h2><button id="icon-picker-close" class="text-button" type="button">Close</button></div>
    <label class="input-label" for="icon-photo">Upload a photo for this track</label>
    <input id="icon-photo" type="file" accept="image/*" />
    <p>Photos are centre-cropped and converted to 16 × 16 pixel art on your device.</p>
    <label class="input-label" for="icon-search">Search icons</label>
    <input id="icon-search" type="search" placeholder="Search by name" autocomplete="off" />
    <p id="icon-results-count" role="status" aria-live="polite"></p>
    <div id="icon-results" class="icon-results"></div>
  </dialog>
  <dialog id="loading" class="loading" aria-labelledby="loading-title" aria-describedby="loading-message">
    <div class="loading-spinner" aria-hidden="true"></div>
    <h2 id="loading-title"></h2>
    <div role="status" aria-live="polite">
      <p id="loading-message"></p>
      <progress id="loading-progress" aria-label="Approximate track progress"></progress>
      <p id="loading-count"></p>
    </div>
    <p class="loading-note">Progress is approximate; the count shows completed tracks. Keep this tab open while we work.</p>
  </dialog>
  <dialog id="leave-confirm" class="leave-confirm" aria-labelledby="leave-title">
    <h2 id="leave-title">Save your playlist first?</h2>
    <p id="leave-message">Signing in leaves this page and clears your playlist. Download a ZIP to restore it after signing in.</p>
    <form method="dialog">
      <button class="button primary" value="save">Download ZIP</button>
      <button id="leave-continue" class="button secondary" value="continue">Continue without saving</button>
      <button class="text-button" value="cancel">Cancel</button>
    </form>
  </dialog>
`;

const $ = (selector) => document.querySelector(selector);
$('#callback').textContent = redirectUri();
const buildClientId = import.meta.env.VITE_YOTO_CLIENT_ID || '';
let clientIdEdited = false;
$('#client-id').value = buildClientId;
$('#client-id').addEventListener('input', () => { clientIdEdited = true; });

function status(message) { $('#status').textContent = message; }
let loadingTotal = 0;
let loadingLabel = '';
function animateLoadingProgress() {
  if (!$('#loading').open) return;
  const ceiling = Math.min(loadingTotal, loadingCompleted + (loadingCompleted < loadingTotal ? 0.9 : 0));
  if (loadingProgress < ceiling) {
    loadingProgress = Math.min(ceiling, loadingProgress + 0.008 + Math.random() * 0.018);
    $('#loading-progress').value = loadingProgress;
  }
  loadingProgressTimer = setTimeout(animateLoadingProgress, 250 + Math.random() * 500);
}
function showLoading(title, total, label) {
  clearTimeout(loadingProgressTimer);
  loadingProgress = 0;
  loadingCompleted = 0;
  loadingTotal = total;
  loadingLabel = label;
  $('#loading-title').textContent = title;
  $('#loading-progress').max = total;
  updateLoading('Getting things ready...', 0);
  $('#loading').showModal();
  animateLoadingProgress();
}
function updateLoading(message, completed) {
  $('#loading-message').textContent = message;
  loadingCompleted = Math.max(loadingCompleted, Math.min(loadingTotal, completed));
  loadingProgress = Math.max(loadingProgress, loadingCompleted);
  $('#loading-progress').value = loadingProgress;
  $('#loading-count').textContent = `${loadingLabel} ${completed} / ${loadingTotal} tracks`;
  status(message);
}
function closeLoading() {
  clearTimeout(loadingProgressTimer);
  loadingProgressTimer = undefined;
  if ($('#loading').open) $('#loading').close();
}
$('#loading').addEventListener('cancel', (event) => event.preventDefault());
function report(error) {
  console.error(error);
  const message = error instanceof Error ? error.message : String(error);
  for (const alert of [$('#error-top'), $('#error')]) {
    alert.hidden = false;
    alert.textContent = message;
    alert.classList.remove('shake');
    void alert.offsetWidth;
    alert.classList.add('shake');
  }
}
function clearError() {
  for (const alert of [$('#error-top'), $('#error')]) {
    alert.hidden = true;
    alert.classList.remove('shake');
  }
}
void readRuntimeClientId().then((runtimeClientId) => {
  if (runtimeClientId && !clientIdEdited && $('#client-id').value === buildClientId) $('#client-id').value = runtimeClientId;
}).catch(report);
try { $('#jellyfin-server').value = savedJellyfinServer(); } catch (error) { report(error); }
function invalidatePublished() {
  published = false;
  $('#library').hidden = true;
}

function updateControls() {
  const ready = tracks.length > 0 && tracks.every((track) => track.audio || track.remoteChapter);
  const exportable = tracks.length > 0 && tracks.every((track) => track.audio);
  const connected = isConnected();
  const missing = [];
  if (!connected) missing.push('connect to Yoto');
  if (!ready) missing.push(tracks.length ? 'prepare or remove unfinished tracks' : 'add a track');
  if (!$('#consent').checked) missing.push('confirm upload permission');
  const saveHint = busy ? 'Please wait for the current action to finish.'
    : editingNeedsReload ? 'The saved playlist could not be verified. Reload it before saving again.'
    : published ? 'Saved to Yoto.'
      : missing.length ? `To save: ${missing.join(', ')}.` : 'Ready to save to Yoto.';
  const saveLabel = published
    ? editingPlaylist ? 'Changes saved ' : 'Playlist created '
    : editingPlaylist ? 'Save changes to Yoto ' : 'Save Yoto playlist ';
  $('#export').disabled = busy || !exportable;
  $('#export-note').textContent = editingPlaylist && !exportable
    ? 'Yoto-hosted audio cannot be downloaded into a ZIP backup.'
    : 'MP3 files + matching PNG icons + optional cover + M3U playlist';
  for (const selector of ['#publish', '#mobile-publish']) {
    $(selector).disabled = busy || missing.length > 0 || published || editingNeedsReload;
    $(selector).firstChild.textContent = saveLabel;
  }
  $('#save-hint').textContent = saveHint;
  $('#mobile-save-hint').textContent = saveHint;
  $('#existing-playlists').hidden = !connected;
  $('#refresh-playlists').disabled = busy || yotoPlaylistsLoading;
  for (const selector of ['#connect', '#disconnect', '#playlist-title', '#playlist-cover', '#remove-cover', '#client-id', '#files', '#project-zip', '#consent', '#stop-editing']) {
    $(selector).disabled = busy;
  }
  $('#edit-banner').hidden = !editingPlaylist;
  $('#yoto-playlists').querySelectorAll('button[data-card-id]').forEach((button) => { button.disabled = busy; });
  $('#jellyfin-controls').disabled = busy;
  $('#jellyfin-connection').textContent = jellyfin ? 'Connected' : 'Not connected';
  $('#jellyfin-login').hidden = !!jellyfin;
  $('#jellyfin-browser').hidden = !jellyfin;
  $('#jellyfin-add').disabled = !jellyfinSelected.size;
  $('#jellyfin-add').textContent = `Add selected media (${jellyfinSelected.size})`;
  $('#jellyfin-select-all').disabled = !jellyfinTotal;
  $('#jellyfin-clear-selection').disabled = !jellyfinSelected.size;
  $('#jellyfin-back').hidden = !!jellyfinSearch || !jellyfinPath.length;
  $('#jellyfin-back').textContent = jellyfinReturnSearch && jellyfinPath.length === 1 ? '← Back to search results' : '← Back';
  $('#jellyfin-clear-search').hidden = !jellyfinSearch;
  $('#jellyfin-more').hidden = jellyfinOffset >= jellyfinTotal;
  $('#connection').textContent = connected ? 'Connected' : 'Not connected';
  $('#disconnect').hidden = !connected;
  $('#track-count').textContent = `${tracks.length} / 100 tracks`;
  $('#ready-count').textContent = tracks.filter((track) => track.audio || track.remoteChapter).length;
  $('#size').textContent = `${(tracks.reduce((sum, track) => sum + (track.audio?.size ?? track.remoteChapter?.tracks?.reduce((bytes, item) => bytes + (item.fileSize || 0), 0) ?? 0), 0) / 1_000_000).toFixed(1)} MB`;
  $('#duration').textContent = `${time(tracks.reduce((sum, track) => sum + (track.duration ?? 0), 0))} total`;
  $('#empty').hidden = tracks.length > 0;
  $('#dropzone').classList.toggle('disabled', busy);
}

function trackPreview(track) {
  if (track.remoteChapter && !track.iconDirty) return '<span class="remote-icon-placeholder">Yoto icon</span>';
  return track.kind === 'artwork'
    ? `<img src="${escape(track.artworkUrl)}" alt="" />`
    : iconSvg(track.title, track.kind, track.variant);
}

let iconPickerTrackId;
function renderIconChoices(track) {
  const choices = iconChoices($('#icon-search').value, !!track.artwork);
  $('#icon-results-count').textContent = choices.length ? `${choices.length} icons` : 'No matching icons.';
  $('#icon-results').innerHTML = choices.map(({ kind, label }) => `
    <button type="button" class="icon-choice" data-kind="${escape(kind)}" aria-label="${escape(label)}" aria-pressed="${kind === track.kind && (!track.remoteChapter || !!track.iconDirty)}">
      <span class="icon-choice-preview">${kind === 'artwork' ? `<img src="${escape(track.artworkUrl)}" alt="" />` : iconSvg(track.title, kind, track.variant)}</span>
      <span>${escape(label)}</span>
    </button>`).join('');
}

function refreshTrackIcon(track, row) {
  row.querySelector('.pixel-preview').innerHTML = trackPreview(track);
  row.querySelector('[data-action="choose-icon"]').textContent = track.remoteChapter && !track.iconDirty ? 'Yoto icon (preserved)' : iconLabel(track.kind);
  row.querySelector('[data-action="palette"]').disabled = track.kind === 'artwork' || !!track.remoteChapter && !track.iconDirty;
}

function renderTracks() {
  $('#tracks').innerHTML = tracks.map((track, index) => `
    <article class="track" data-id="${track.id}">
      <div class="track-position">${String(index + 1).padStart(2, '0')}</div>
      <div class="pixel-preview" aria-hidden="true">${trackPreview(track)}</div>
      <div class="track-info"><label class="sr-only" for="title-${track.id}">Track ${index + 1} title</label><input id="title-${track.id}" data-action="title" value="${escape(track.title)}" maxlength="160" ${busy ? 'disabled' : ''} /><span class="${track.error ? 'track-error' : ''}">${escape(track.error || (track.audio ? `${time(track.duration)} · MP3 · ${(track.audio.size / 1_000_000).toFixed(1)} MB` : track.remoteChapter ? `${time(track.duration)} · Saved in Yoto` : track.progress))}</span>
      <div class="icon-options"><button data-action="choose-icon" class="icon-picker-button" ${busy ? 'disabled' : ''} aria-label="Choose icon for track ${index + 1}">${escape(track.remoteChapter && !track.iconDirty ? 'Yoto icon (preserved)' : iconLabel(track.kind))}</button><button data-action="palette" class="text-button" ${busy || track.kind === 'artwork' || track.remoteChapter && !track.iconDirty ? 'disabled' : ''} aria-label="Change colour palette for track ${index + 1}">New colours</button></div>
      ${track.audio ? `<audio controls preload="none" src="${track.url}" aria-label="Preview track ${index + 1}"></audio>` : ''}</div>
      <div class="track-actions"><button data-action="up" aria-label="Move track ${index + 1} up" ${busy || index === 0 ? 'disabled' : ''}>↑</button><button data-action="down" aria-label="Move track ${index + 1} down" ${busy || index === tracks.length - 1 ? 'disabled' : ''}>↓</button><button data-action="remove" aria-label="Remove track ${index + 1}" ${busy ? 'disabled' : ''}>×</button></div>
    </article>
  `).join('');
  updateControls();
}

function renderYotoPlaylists() {
  $('#yoto-playlists').innerHTML = (yotoPlaylists || [])
    .map(({ cardId, title }) => `<li><span>${escape(title)}</span><button class="text-button" type="button" data-card-id="${escape(cardId)}">${editingPlaylist?.cardId === cardId ? 'Reload' : 'Edit'}</button></li>`).join('');
  $('#yoto-playlists-status').textContent = yotoPlaylistsLoading
    ? 'Loading your playlists...'
    : yotoPlaylistsError
      ? `Could not load playlists: ${yotoPlaylistsError}`
      : yotoPlaylists === null
        ? 'Connect your Yoto account to see your playlists.'
        : yotoPlaylists.length
          ? `${yotoPlaylists.length} playlist${yotoPlaylists.length === 1 ? '' : 's'}`
          : 'No MYO playlists found.';
}

function clearEditorMedia() {
  for (const track of tracks) {
    if (track.url) URL.revokeObjectURL(track.url);
    if (track.artworkUrl) URL.revokeObjectURL(track.artworkUrl);
  }
  if (coverUrlIsLocal && coverUrl) URL.revokeObjectURL(coverUrl);
  tracks.splice(0);
  cover = undefined;
  coverUrl = undefined;
  coverUrlIsLocal = false;
  coverDirty = false;
  removeRemoteCover = false;
  editingNeedsReload = false;
  $('#cover-preview').removeAttribute('src');
  $('#cover-preview').hidden = true;
  $('#remove-cover').hidden = true;
}

async function loadPlaylistForEditing(cardId) {
  const card = await getMyPlaylist(cardId);
  if (tracks.length || cover || editingPlaylist) {
    if (!window.confirm(`Load "${card.title}" from Yoto? This replaces the contents currently in the editor.`)) return;
  }
  clearEditorMedia();
  editingPlaylist = card;
  editingNeedsReload = false;
  $('#playlist-title').value = card.title;
  for (const chapter of card.content.chapters) {
    const duration = Number.isFinite(chapter.duration) && chapter.duration > 0
      ? chapter.duration
      : chapter.tracks.reduce((total, track) => total + (Number.isFinite(track.duration) ? track.duration : 0), 0);
    tracks.push({
      id: crypto.randomUUID(),
      title: chapter.title,
      kind: suggestIcon(chapter.title),
      variant: 0,
      duration,
      progress: 'Saved in Yoto',
      remoteChapter: chapter,
    });
  }
  const imageUrl = card.metadata?.cover?.imageL;
  if (typeof imageUrl === 'string' && URL.canParse(imageUrl) && new URL(imageUrl).protocol === 'https:') {
    coverUrl = imageUrl;
    $('#cover-preview').src = coverUrl;
    $('#cover-preview').hidden = false;
    $('#remove-cover').hidden = false;
  }
  invalidatePublished();
  renderTracks();
  renderYotoPlaylists();
  status(`Loaded "${card.title}" from Yoto. Rename, reorder or remove chapters, or add tracks, then save your changes.`);
}

async function loadYotoPlaylists() {
  if (!isConnected() || yotoPlaylistsLoading) return;
  yotoPlaylistsLoading = true;
  yotoPlaylistsError = '';
  renderYotoPlaylists();
  updateControls();
  try {
    yotoPlaylists = await listMyPlaylists();
  } catch (error) {
    yotoPlaylistsError = error instanceof Error ? error.message : String(error);
    throw error;
  } finally {
    yotoPlaylistsLoading = false;
    renderYotoPlaylists();
    updateControls();
  }
}

async function addSources(sources) {
  if (busy || !sources.length) return;
  clearError();
  if (tracks.length + sources.length > LIMITS.tracks) {
    report(new Error('Add fewer files: Yoto supports at most 100 tracks per playlist.'));
    return;
  }
  busy = true;
  invalidatePublished();
  renderTracks();
  try {
    showLoading('Preparing your media', sources.length, 'Processed');
    for (const [index, source] of sources.entries()) {
      let file;
      try {
        updateLoading(`${source.reading || 'Reading'} ${source.name}...`, index);
        file = await source.load();
        checkSource(file);
      } catch (error) {
        report(error);
        updateLoading(`Could not read ${source.name}.`, index + 1);
        continue;
      }
      const title = titleFromFilename(file.name);
      const track = { id: crypto.randomUUID(), title, kind: suggestIcon(title), variant: 0, progress: 'Queued' };
      tracks.push(track);
      source.accepted?.();
      renderTracks();
      try {
        updateLoading(`Preparing ${file.name}...`, index);
        Object.assign(track, await prepareAudio(file, (message) => {
          track.progress = message;
          renderTracks();
          updateLoading(`${file.name}: ${message}`, index);
        }));
        track.url = URL.createObjectURL(track.audio);
        if (source.loadArtwork) {
          try {
            updateLoading(`Creating artwork for ${file.name}...`, index);
            const image = await source.loadArtwork();
            if (image) {
              await setTrackArtwork(track, image);
            }
          } catch (error) {
            report(new Error(`Could not create Jellyfin artwork for "${title}". The suggested icon was kept. ${error instanceof Error ? error.message : String(error)}`, { cause: error }));
          }
        }
      } catch (error) {
        track.error = error instanceof Error ? error.message : String(error);
        report(error);
      }
      renderTracks();
      updateLoading(`Processed ${file.name}.`, index + 1);
    }
    status('Finished processing files. Review the titles, icons, and play order; check any errors and remove failed tracks before exporting.');
  } finally {
    closeLoading();
    busy = false;
    renderTracks();
  }
}

function addFiles(files) {
  return addSources(orderFiles(files).map((file) => ({ name: file.name, load: async () => file })));
}

async function run(action) {
  if (busy) return;
  busy = true;
  clearError();
  renderTracks();
  try { await action(); } catch (error) { report(error); status('Action stopped. See the error above before retrying.'); }
  finally { busy = false; renderTracks(); }
}

function renderJellyfin() {
  $('#jellyfin-location').textContent = jellyfinSearch ? `Results for "${jellyfinSearch}"` : jellyfinPath.at(-1)?.name || 'Libraries';
  const visible = jellyfinItems.filter((item) => isVisibleJellyfinItem(item, jellyfinSearch));
  $('#jellyfin-items').innerHTML = visible.map((item) => item.IsFolder || item.Type === 'Series'
    ? `<button type="button" class="jellyfin-folder" data-folder="${escape(item.Id)}">${escape(item.Name)} <span aria-hidden="true">→</span></button>`
    : `<label class="jellyfin-item"><input type="checkbox" data-item="${escape(item.Id)}" ${jellyfinSelected.has(item.Id) ? 'checked' : ''} ${item.CanDownload === false ? 'disabled' : ''} /> <span>${escape(item.Name)}${item.CanDownload === false ? ' (download not permitted)' : ''}</span></label>`
  ).join('') || (jellyfinSearch ? '<p>No matching shows or movies on this page.</p>' : '<p>No audio, video or folders on this page.</p>');
  updateControls();
}

async function loadJellyfin(path, append = false, search = jellyfinSearch) {
  const offset = append ? jellyfinOffset : 0;
  const result = await jellyfin.list(path.at(-1)?.id, offset, search);
  if (!result.Items.length && offset < result.TotalRecordCount) throw new Error('Jellyfin returned an incomplete library page.');
  jellyfinPath = path;
  jellyfinSearch = search;
  jellyfinItems = append ? [...jellyfinItems, ...result.Items] : result.Items;
  jellyfinOffset = offset + result.Items.length;
  jellyfinTotal = result.TotalRecordCount;
  renderJellyfin();
}

$('#jellyfin-login').addEventListener('submit', (event) => {
  event.preventDefault();
  void run(async () => {
    const password = $('#jellyfin-password').value;
    try {
      const server = $('#jellyfin-server').value.trim();
      const connection = await connectJellyfin(server, $('#jellyfin-username').value, password);
      jellyfin = connection;
      try { await loadJellyfin([]); } catch (error) { jellyfin = undefined; throw error; }
      try { saveJellyfinServer(server); }
      catch (error) { report(new Error('Connected, but the Jellyfin server address could not be saved in a cookie.', { cause: error })); }
      status('Connected to Jellyfin. Browse your library and select audio or video to add.');
    } finally { $('#jellyfin-password').value = ''; }
  });
});
$('#jellyfin-disconnect').addEventListener('click', () => {
  jellyfin = undefined;
  jellyfinSelected.clear();
  jellyfinItems = [];
  jellyfinPath = [];
  jellyfinOffset = 0;
  jellyfinTotal = 0;
  jellyfinSearch = '';
  jellyfinReturnSearch = undefined;
  $('#jellyfin-search').value = '';
  renderJellyfin();
  status('Disconnected from Jellyfin. Your playlist is unchanged.');
});
$('#jellyfin-search-form').addEventListener('submit', (event) => {
  event.preventDefault();
  const search = $('#jellyfin-search').value.trim();
  void run(async () => {
    await loadJellyfin(jellyfinPath, false, search);
    jellyfinReturnSearch = undefined;
    $('#jellyfin-search').value = search;
    updateControls();
  });
});
$('#jellyfin-clear-search').addEventListener('click', () => void run(async () => {
  await loadJellyfin(jellyfinPath, false, '');
  $('#jellyfin-search').value = '';
}));
$('#jellyfin-back').addEventListener('click', () => void run(async () => {
  if (jellyfinReturnSearch && jellyfinPath.length === 1) {
    const previous = jellyfinReturnSearch;
    await loadJellyfin(previous.path, false, previous.search);
    jellyfinReturnSearch = undefined;
    $('#jellyfin-search').value = previous.search;
  } else {
    await loadJellyfin(jellyfinPath.slice(0, -1));
  }
}));
$('#jellyfin-more').addEventListener('click', () => void run(() => loadJellyfin(jellyfinPath, true)));
$('#jellyfin-items').addEventListener('click', (event) => {
  const button = event.target.closest('button[data-folder]');
  if (!button || busy) return;
  const item = jellyfinItems.find((entry) => entry.Id === button.dataset.folder);
  if (item) void run(async () => {
    const folder = { id: item.Id, name: item.Name };
    if (jellyfinSearch) {
      const previous = { path: jellyfinPath, search: jellyfinSearch };
      await loadJellyfin([folder], false, '');
      jellyfinReturnSearch = previous;
      $('#jellyfin-search').value = '';
      updateControls();
    } else {
      await loadJellyfin([...jellyfinPath, folder]);
    }
  });
});
$('#jellyfin-items').addEventListener('change', (event) => {
  const id = event.target.dataset.item;
  if (!id || busy) return;
  const item = jellyfinItems.find((entry) => entry.Id === id);
  if (!item) return;
  if (event.target.checked) jellyfinSelected.set(id, item);
  else jellyfinSelected.delete(id);
  updateControls();
});
$('#jellyfin-select-all').addEventListener('click', () => void run(async () => {
  status('Selecting downloadable media from all pages...');
  const items = await allSelectableJellyfinItems(jellyfin, {
    items: jellyfinItems, parentId: jellyfinPath.at(-1)?.id,
    startIndex: jellyfinOffset, total: jellyfinTotal, search: jellyfinSearch,
  });
  for (const item of items) jellyfinSelected.set(item.Id, item);
  renderJellyfin();
  status(items.length
    ? `Selected media from this view. ${jellyfinSelected.size} selected in total; Yoto supports at most 100 tracks.`
    : 'No downloadable media found in this view.');
}));
$('#jellyfin-clear-selection').addEventListener('click', () => {
  jellyfinSelected.clear();
  renderJellyfin();
  status('Cleared all Jellyfin selections.');
});
$('#jellyfin-add').addEventListener('click', () => {
  const sources = [...jellyfinSelected.values()].map((item) => ({
    name: item.Name,
    reading: 'Downloading',
    load: () => jellyfin.download(item),
    loadArtwork: () => jellyfin.artwork(item),
    accepted: () => { jellyfinSelected.delete(item.Id); renderJellyfin(); },
  }));
  void addSources(sources).then(renderJellyfin).catch(report);
});

$('#files').addEventListener('change', (event) => {
  const files = [...event.target.files];
  event.target.value = '';
  void addFiles(files).catch(report);
});
$('#project-zip').addEventListener('change', (event) => {
  const file = event.target.files[0];
  event.target.value = '';
  if (!file || busy) return;
  if ((tracks.length || cover || editingPlaylist) && !window.confirm('Restoring this ZIP will replace your current playlist and cover. Continue?')) return;
  void run(async () => {
    status('Restoring your playlist ZIP...');
    const restored = await importPlaylist(file);
    const restoredTracks = [];
    let restoredCoverUrl;
    try {
      for (const track of restored.tracks) {
        const restoredTrack = { ...track, id: crypto.randomUUID() };
        restoredTracks.push(restoredTrack);
        restoredTrack.url = URL.createObjectURL(track.audio);
        if (track.artwork) restoredTrack.artworkUrl = URL.createObjectURL(track.artwork);
      }
      if (restored.cover) restoredCoverUrl = URL.createObjectURL(restored.cover);
    } catch (error) {
      for (const track of restoredTracks) {
        if (track.url) URL.revokeObjectURL(track.url);
        if (track.artworkUrl) URL.revokeObjectURL(track.artworkUrl);
      }
      if (restoredCoverUrl) URL.revokeObjectURL(restoredCoverUrl);
      throw error;
    }
    clearEditorMedia();
    editingPlaylist = undefined;
    cover = restored.cover;
    coverUrl = restoredCoverUrl;
    coverUrlIsLocal = !!restoredCoverUrl;
    if (coverUrl) $('#cover-preview').src = coverUrl;
    else $('#cover-preview').removeAttribute('src');
    $('#cover-preview').hidden = !cover;
    $('#remove-cover').hidden = !cover;
    tracks.splice(0, tracks.length, ...restoredTracks);
    $('#playlist-title').value = restored.title;
    invalidatePublished();
    status('Playlist restored. Review it or continue editing.');
  });
});
for (const name of ['dragenter', 'dragover']) $('#dropzone').addEventListener(name, (event) => {
  event.preventDefault();
  if (!busy) $('#dropzone').classList.add('dragging');
});
for (const name of ['dragleave', 'drop']) $('#dropzone').addEventListener(name, (event) => {
  event.preventDefault();
  $('#dropzone').classList.remove('dragging');
});
$('#dropzone').addEventListener('drop', (event) => void addFiles([...event.dataTransfer.files]).catch(report));
$('#tracks').addEventListener('click', (event) => {
  const button = event.target.closest('button[data-action]');
  if (!button || busy) return;
  const index = tracks.findIndex((track) => track.id === button.closest('[data-id]').dataset.id);
  const track = tracks[index];
  if (!track) return;
  const action = button.dataset.action;
  if (action === 'choose-icon') {
    iconPickerTrackId = track.id;
    $('#icon-search').value = '';
    renderIconChoices(track);
    $('#icon-picker').showModal();
    $('#icon-search').focus();
    return;
  } else if (action === 'remove') {
    if (track.url) URL.revokeObjectURL(track.url);
    if (track.artworkUrl) URL.revokeObjectURL(track.artworkUrl);
    tracks.splice(index, 1);
  } else if (action === 'palette') {
    if (track.remoteChapter && !track.iconDirty) return;
    track.variant++;
    if (track.remoteChapter) track.iconDirty = true;
  } else {
    const target = action === 'up' ? index - 1 : index + 1;
    if (target < 0 || target >= tracks.length) return;
    [tracks[index], tracks[target]] = [tracks[target], tracks[index]];
  }
  invalidatePublished();
  renderTracks();
});
$('#tracks').addEventListener('change', (event) => {
  if (busy) return;
  const action = event.target.dataset.action;
  if (action !== 'title') return;
  const row = event.target.closest('[data-id]');
  const track = tracks.find((track) => track.id === row?.dataset.id);
  if (!track) return;
  if (action === 'title') {
    track.title = event.target.value.trim();
    if (!track.remoteChapter && track.kind !== 'artwork' && !track.iconChosen) track.kind = suggestIcon(track.title);
    event.target.value = track.title;
  }
  refreshTrackIcon(track, row);
  invalidatePublished();
  updateControls();
});
$('#icon-search').addEventListener('input', () => {
  const track = tracks.find((entry) => entry.id === iconPickerTrackId);
  if (track) renderIconChoices(track);
});
$('#icon-picker-close').addEventListener('click', () => $('#icon-picker').close());
$('#icon-photo').addEventListener('change', (event) => {
  const file = event.target.files[0];
  event.target.value = '';
  const track = tracks.find((entry) => entry.id === iconPickerTrackId);
  if (!file || !track || busy) return;
  $('#icon-picker').close();
  void run(async () => {
    status(`Creating artwork for "${track.title}"...`);
    try {
      await setTrackArtwork(track, file);
    } catch (error) {
      throw new Error(`Could not create artwork for "${track.title}". The previous icon was kept. ${error instanceof Error ? error.message : String(error)}`, { cause: error });
    }
    track.iconChosen = true;
    if (track.remoteChapter) track.iconDirty = true;
    invalidatePublished();
    status(`Photo converted to pixel art for "${track.title}".`);
  });
});
$('#icon-results').addEventListener('click', (event) => {
  const button = event.target.closest('button[data-kind]');
  const track = tracks.find((entry) => entry.id === iconPickerTrackId);
  if (!button || !track) return;
  track.kind = button.dataset.kind;
  track.iconChosen = true;
  if (track.remoteChapter) track.iconDirty = true;
  const row = [...$('#tracks').querySelectorAll('[data-id]')].find((entry) => entry.dataset.id === track.id);
  if (row) refreshTrackIcon(track, row);
  $('#icon-picker').close();
  invalidatePublished();
  updateControls();
});
$('#playlist-title').addEventListener('input', () => { invalidatePublished(); updateControls(); });
$('#playlist-cover').addEventListener('change', (event) => {
  const file = event.target.files[0];
  event.target.value = '';
  if (!file || busy) return;
  void run(async () => {
    if (!['image/jpeg', 'image/png'].includes(file.type)) throw new Error('Choose a JPEG or PNG cover image. The previous cover was kept.');
    const url = URL.createObjectURL(file);
    const image = new Image();
    image.src = url;
    try { await image.decode(); }
    catch (error) {
      URL.revokeObjectURL(url);
      throw new Error('The cover image could not be decoded. The previous cover was kept.', { cause: error });
    }
    if (coverUrlIsLocal && coverUrl) URL.revokeObjectURL(coverUrl);
    cover = file;
    coverUrl = url;
    coverUrlIsLocal = true;
    coverDirty = true;
    removeRemoteCover = false;
    $('#cover-preview').src = url;
    $('#cover-preview').hidden = false;
    $('#remove-cover').hidden = false;
    invalidatePublished();
    status('Playlist cover selected.');
  });
});
$('#remove-cover').addEventListener('click', () => {
  if (busy) return;
  if (coverUrlIsLocal && coverUrl) URL.revokeObjectURL(coverUrl);
  cover = undefined;
  coverUrl = undefined;
  coverUrlIsLocal = false;
  coverDirty = false;
  removeRemoteCover = !!editingPlaylist;
  $('#cover-preview').removeAttribute('src');
  $('#cover-preview').hidden = true;
  $('#remove-cover').hidden = true;
  invalidatePublished();
  clearError();
  updateControls();
  status('Playlist cover removed.');
});
$('#consent').addEventListener('change', updateControls);
$('#export').addEventListener('click', () => void run(async () => {
  status('Packing your MP3 files and pixel icons...');
  await exportPlaylist($('#playlist-title').value, tracks, cover);
  status('ZIP downloaded. Extract it and follow UPLOAD-INSTRUCTIONS.txt for manual Yoto upload.');
}));
async function confirmLeave(action) {
  if (tracks.length || cover || editingPlaylist) {
    const dialog = $('#leave-confirm');
    const canExport = !editingPlaylist && tracks.length > 0 && tracks.every((track) => track.audio);
    $('#leave-message').textContent = editingPlaylist
      ? `${action} clears your editor. Yoto-hosted audio cannot be included in a ZIP backup; save your changes to Yoto first.`
      : tracks.length
        ? `${action} clears your playlist and cover. Download a ZIP to restore them afterwards.`
        : `${action} clears your cover. Add a track before downloading a playlist ZIP.`;
    dialog.querySelector('[value="save"]').disabled = !canExport;
    $('#leave-continue').textContent = 'Continue without saving';
    let choice;
    do {
      choice = await new Promise((resolve) => {
        dialog.addEventListener('close', () => resolve(dialog.returnValue), { once: true });
        dialog.returnValue = 'cancel';
        dialog.showModal();
      });
      if (choice !== 'save') break;
      status('Packing your playlist...');
      await exportPlaylist($('#playlist-title').value, tracks, cover);
      $('#leave-message').textContent = 'ZIP download started. Once it is saved, continue and restore it afterwards.';
      $('#leave-continue').textContent = 'Continue';
      status('ZIP download started. Continue when it is saved.');
    } while (choice === 'save');
    if (choice !== 'continue') return false;
  }
  return true;
}
$('.brand').addEventListener('click', (event) => {
  if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || (!tracks.length && !cover)) return;
  event.preventDefault();
  void run(async () => {
    if (!await confirmLeave('Leaving this page')) return;
    leavingPage = true;
    try { location.assign($('.brand').href); }
    catch (error) { leavingPage = false; throw error; }
  });
});
$('#connect').addEventListener('click', () => void run(async () => {
  if (!await confirmLeave('Signing in')) return;
  leavingPage = true;
  try { await beginLogin($('#client-id').value); }
  catch (error) { leavingPage = false; throw error; }
}));
$('#disconnect').addEventListener('click', () => {
  disconnect();
  yotoPlaylists = null;
  yotoPlaylistsError = '';
  renderYotoPlaylists();
  updateControls();
  status('Disconnected. The local playlist is unchanged.');
});
$('#refresh-playlists').addEventListener('click', () => void run(loadYotoPlaylists));
$('#mobile-publish').addEventListener('click', () => $('#publish').click());
$('#yoto-playlists').addEventListener('click', (event) => {
  const button = event.target.closest('button[data-card-id]');
  if (!button || busy) return;
  void run(() => loadPlaylistForEditing(button.dataset.cardId));
});
$('#stop-editing').addEventListener('click', () => {
  if (busy) return;
  if (!window.confirm('Start a new playlist? This clears the current editor contents and any unsaved Yoto changes.')) return;
  clearEditorMedia();
  editingPlaylist = undefined;
  editingNeedsReload = false;
  $('#playlist-title').value = 'My little adventures';
  invalidatePublished();
  renderTracks();
  renderYotoPlaylists();
  status('Ready to create a new playlist.');
});
$('#publish').addEventListener('click', () => void run(async () => {
  if (published) throw new Error('This playlist was already created. Check your Yoto library.');
  accessToken();
  try {
    showLoading('Sending your playlist to Yoto', tracks.length, 'Uploaded');
    if (editingPlaylist) {
      const result = await updateMyPlaylist(editingPlaylist, $('#playlist-title').value, tracks, updateLoading, coverDirty ? cover : undefined, removeRemoteCover);
      editingPlaylist = result.card;
      editingNeedsReload = !!result.needsReload;
      tracks.forEach((track, index) => {
        if (!track.remoteChapter) track.iconChosen = true;
        track.remoteChapter = editingPlaylist.content.chapters[index];
        track.iconDirty = false;
      });
      coverDirty = false;
      removeRemoteCover = false;
    } else {
      await publishPlaylist($('#playlist-title').value, tracks, updateLoading, cover);
    }
  } finally {
    closeLoading();
  }
  published = true;
  $('#library').hidden = false;
  status(editingPlaylist
    ? editingNeedsReload
      ? 'Yoto accepted the save, but the returned playlist could not be verified. Reload it before saving again.'
      : 'Changes saved to your Yoto playlist!'
    : 'Playlist created in your Yoto library! Link it to a Make Your Own card in the Yoto app or with your player.');
  renderYotoPlaylists();
  try { await loadYotoPlaylists(); } catch (error) { report(error); }
}));
window.addEventListener('beforeunload', (event) => {
  if ((tracks.length || cover) && !leavingPage) { event.preventDefault(); event.returnValue = ''; }
});
window.addEventListener('pageshow', () => { leavingPage = false; });

try {
  restoreSession();
  await finishLogin();
  if (isConnected()) {
    status('Connected to Yoto. Add your files to start a playlist.');
    await loadYotoPlaylists();
  }
} catch (error) { report(error); }
renderTracks();
