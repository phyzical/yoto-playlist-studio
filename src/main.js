import './style.css';
import { iconKinds, iconSvg, suggestIcon, titleFromFilename } from './icons.js';
import { checkSource, prepareAudio } from './media.js';
import { exportPlaylist } from './export.js';
import { LIMITS, orderFiles } from './playlist.js';
import { accessToken, beginLogin, disconnect, finishLogin, isConnected, redirectUri, restoreSession } from './auth.js';
import { publishPlaylist } from './yoto.js';

const tracks = [];
let busy = false;
let published = false;
const escape = (text) => String(text).replace(/[&<>"']/g, (char) =>
  ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);
const time = (seconds) => `${Math.floor(Math.round(seconds) / 60)}:${String(Math.round(seconds) % 60).padStart(2, '0')}`;

document.querySelector('#app').innerHTML = `
  <header class="topbar">
    <a class="brand" href="./" aria-label="Yoto Playlist Studio home"><span class="brand-icon" aria-hidden="true">▦</span> playlist studio<span class="brand-tag">for Yoto</span></a>
    <span class="local-badge"><span></span> Your files stay yours</span>
  </header>
  <main>
    <section class="intro">
      <div class="eyebrow">LITTLE FILES. BIG ADVENTURES.</div>
      <h1>Make their next<br><em>favourite playlist.</em></h1>
      <p>From videos and songs to a pocketful of stories.<br>Mix a playlist, add a little pixel magic, and send it to Yoto.</p>
      <div class="intro-tags"><span>01 &nbsp; Bring your files</span><span>02 &nbsp; Make it yours</span><span>03 &nbsp; Press play</span></div>
      <div class="hero-art" aria-hidden="true"><div class="orbit orbit-one"></div><div class="orbit orbit-two"></div><span class="little-star">✦</span><div class="player"><div class="knobs"><i></i><i></i></div><div class="player-face">${iconSvg('rocket', 'rocket', 0)}</div><div class="speaker">••••••<br>••••••<br>••••••</div></div><div class="art-label">a little imagination, on repeat.</div></div>
    </section>
    <div class="workspace">
      <section class="editor panel" aria-labelledby="playlist-heading">
        <div class="section-top"><div><div class="eyebrow">YOUR NEXT MIX</div><h2 id="playlist-heading">The playlist</h2></div><span id="track-count" class="pill">0 / 100 tracks</span></div>
        <label class="input-label" for="playlist-title">Playlist name</label>
        <input id="playlist-title" maxlength="160" value="My little adventures" placeholder="Give this adventure a name" />
        <label class="dropzone" id="dropzone" for="files"><span class="upload-mark" aria-hidden="true">↑</span><strong>Drop your audio &amp; video here</strong><span>or <u>choose files</u> to start your mix</span><small>MP3, MP4, MOV, WebM, WAV &amp; more · processed on your device</small></label>
        <input id="files" class="file-input" type="file" multiple accept=".mp3,.mp4,.m4v,.mov,.webm,.mkv,.avi,.m4a,.aac,.wav,.ogg,.flac" />
        <div class="list-heading"><span>TRACKS IN PLAY ORDER</span><span>16 × 16 PIXEL ICONS</span></div>
        <div id="tracks"></div>
        <div id="empty" class="empty-state"><span aria-hidden="true">${iconSvg('music', 'music', 0)}</span><strong>A good story starts with a first track.</strong><p>Add a few favourites. We'll take care of the pixels.</p></div>
        <div class="editor-footer"><span id="duration">0:00 total</span><span>One track = one chapter on your player</span></div>
      </section>
      <aside>
        <section class="panel finish-panel" aria-labelledby="finish-heading">
          <div class="eyebrow">READY WHEN YOU ARE</div><h2 id="finish-heading">From here to their ears.</h2>
          <p>Download your mix, or connect your account to create a playlist in your Yoto library.</p>
          <div class="stats"><div><strong id="ready-count">0</strong><span>tracks ready</span></div><div><strong id="size">0 MB</strong><span>of 500 MB</span></div></div>
          <button id="export" class="button primary" disabled>Download playlist ZIP <span aria-hidden="true">↓</span></button>
          <span class="button-note">MP3 files + matching PNG icons + playlist manifest</span>
          <div class="divider"><span>OR SEND IT STRAIGHT TO YOTO</span></div>
          <details id="account"><summary>Connect your Yoto account <span id="connection" class="connection">Not connected</span></summary>
            <div class="account-content"><p>Use your own <a href="https://yoto.dev/authentication/browser-auth/" target="_blank" rel="noreferrer">Yoto developer app</a>. Register this exact callback URL and its origin:</p><code id="callback"></code>
            <label class="input-label" for="client-id">Public client ID (not a secret)</label><input id="client-id" autocomplete="off" placeholder="Your Yoto client ID" />
            <p class="small">Connect before adding files. Sign-in redirects to Yoto and clears the local playlist. Sessions last until expiry or this tab closes.</p>
            <button id="connect" class="button secondary">Sign in with Yoto ↗</button><button id="disconnect" class="text-button" hidden>Disconnect</button></div>
          </details>
          <button id="publish" class="button secondary" disabled>Create Yoto playlist <span aria-hidden="true">↗</span></button>
          <label class="consent"><input id="consent" type="checkbox" /> I have permission to use this audio and agree to upload the tracks and icons to Yoto.</label>
          <a id="library" class="library-link" href="https://my.yotoplay.com/" target="_blank" rel="noreferrer" hidden>Open Yoto to find and link your playlist ↗</a>
        </section>
        <section class="privacy-note"><span class="privacy-mark" aria-hidden="true">✳</span><div><strong>A little more private.</strong><p>Conversion and pixel art happen in your browser. No media leaves your device unless you choose to publish to Yoto.</p></div></section>
        <section class="tips"><h3>Small pixels. Big personality.</h3><p>Try names like “Rocket adventure” or “Bedtime stories”. We match words to hand-drawn pixel templates, then pick a colour palette. No AI service or API key needed.</p><p>100 tracks · 60 minutes / 100 MB each<br>5 hours / 500 MB per playlist</p></section>
      </aside>
    </div>
    <div id="status" class="status" role="status" aria-live="polite">Ready for your first track. Files are held in memory; keep this tab open.</div>
    <div id="error" class="error" role="alert" hidden></div>
  </main>
  <footer><span>Made for little listeners &amp; the people who make their playlists.</span><span>Independent project. Not affiliated with Yoto.</span></footer>
`;

const $ = (selector) => document.querySelector(selector);
$('#callback').textContent = redirectUri();
$('#client-id').value = import.meta.env.VITE_YOTO_CLIENT_ID || '';

function status(message) { $('#status').textContent = message; }
function report(error) {
  console.error(error);
  $('#error').hidden = false;
  $('#error').textContent = error instanceof Error ? error.message : String(error);
}
function clearError() { $('#error').hidden = true; }
function invalidatePublished() {
  published = false;
  $('#library').hidden = true;
}

function updateControls() {
  const ready = tracks.length > 0 && tracks.every((track) => track.audio);
  $('#export').disabled = busy || !ready;
  $('#publish').disabled = busy || !ready || !isConnected() || !$('#consent').checked || published;
  $('#publish').firstChild.textContent = published ? 'Playlist created ' : 'Create Yoto playlist ';
  for (const selector of ['#connect', '#disconnect', '#playlist-title', '#client-id', '#files', '#consent']) {
    $(selector).disabled = busy;
  }
  $('#connection').textContent = isConnected() ? 'Connected' : 'Not connected';
  $('#disconnect').hidden = !isConnected();
  $('#track-count').textContent = `${tracks.length} / 100 tracks`;
  $('#ready-count').textContent = tracks.filter((track) => track.audio).length;
  $('#size').textContent = `${(tracks.reduce((sum, track) => sum + (track.audio?.size ?? 0), 0) / 1_000_000).toFixed(1)} MB`;
  $('#duration').textContent = `${time(tracks.reduce((sum, track) => sum + (track.duration ?? 0), 0))} total`;
  $('#empty').hidden = tracks.length > 0;
  $('#dropzone').classList.toggle('disabled', busy);
}

function renderTracks() {
  $('#tracks').innerHTML = tracks.map((track, index) => `
    <article class="track" data-id="${track.id}">
      <div class="track-position">${String(index + 1).padStart(2, '0')}</div>
      <div class="pixel-preview" aria-hidden="true">${iconSvg(track.title, track.kind, track.variant)}</div>
      <div class="track-info"><label class="sr-only" for="title-${track.id}">Track ${index + 1} title</label><input id="title-${track.id}" data-action="title" value="${escape(track.title)}" maxlength="160" ${busy ? 'disabled' : ''} /><span class="${track.error ? 'track-error' : ''}">${escape(track.error || (track.audio ? `${time(track.duration)} · MP3 · ${(track.audio.size / 1_000_000).toFixed(1)} MB` : track.progress))}</span>
      <div class="icon-options"><label class="sr-only" for="icon-${track.id}">Icon for track ${index + 1}</label><select id="icon-${track.id}" data-action="icon" ${busy ? 'disabled' : ''}>${iconKinds.map((kind) => `<option ${kind === track.kind ? 'selected' : ''}>${kind}</option>`).join('')}</select><button data-action="palette" class="text-button" ${busy ? 'disabled' : ''} aria-label="Change colour palette for track ${index + 1}">New colours</button></div>
      ${track.audio ? `<audio controls preload="none" src="${track.url}" aria-label="Preview track ${index + 1}"></audio>` : ''}</div>
      <div class="track-actions"><button data-action="up" aria-label="Move track ${index + 1} up" ${busy || index === 0 ? 'disabled' : ''}>↑</button><button data-action="down" aria-label="Move track ${index + 1} down" ${busy || index === tracks.length - 1 ? 'disabled' : ''}>↓</button><button data-action="remove" aria-label="Remove track ${index + 1}" ${busy ? 'disabled' : ''}>×</button></div>
    </article>
  `).join('');
  updateControls();
}

async function addFiles(files) {
  if (busy || !files.length) return;
  clearError();
  if (tracks.length + files.length > LIMITS.tracks) {
    report(new Error('Add fewer files: Yoto supports at most 100 tracks per playlist.'));
    return;
  }
  busy = true;
  invalidatePublished();
  renderTracks();
  try {
    for (const file of orderFiles(files)) {
      try { checkSource(file); } catch (error) { report(error); continue; }
      const title = titleFromFilename(file.name);
      const track = { id: crypto.randomUUID(), title, kind: suggestIcon(title), variant: 0, progress: 'Queued' };
      tracks.push(track);
      renderTracks();
      try {
        status(`Preparing ${file.name}. Keep this tab open.`);
        Object.assign(track, await prepareAudio(file, (message) => {
          track.progress = message;
          renderTracks();
          status(`${file.name}: ${message}`);
        }));
        track.url = URL.createObjectURL(track.audio);
      } catch (error) {
        track.error = error instanceof Error ? error.message : String(error);
        report(error);
      }
      renderTracks();
    }
    status('Files prepared. Review the titles, icons, and play order. Remove failed tracks before exporting.');
  } finally {
    busy = false;
    renderTracks();
  }
}

async function run(action) {
  if (busy) return;
  busy = true;
  clearError();
  renderTracks();
  try { await action(); } catch (error) { report(error); status('Action stopped. See the error above before retrying.'); }
  finally { busy = false; renderTracks(); }
}

$('#files').addEventListener('change', (event) => {
  const files = [...event.target.files];
  event.target.value = '';
  void addFiles(files).catch(report);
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
  if (action === 'remove') {
    if (track.url) URL.revokeObjectURL(track.url);
    tracks.splice(index, 1);
  } else if (action === 'palette') {
    track.variant++;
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
  if (action !== 'title' && action !== 'icon') return;
  const row = event.target.closest('[data-id]');
  const track = tracks.find((track) => track.id === row?.dataset.id);
  if (!track) return;
  if (action === 'title') {
    track.title = event.target.value.trim();
    track.kind = suggestIcon(track.title);
    event.target.value = track.title;
  }
  if (action === 'icon') track.kind = event.target.value;
  row.querySelector('.pixel-preview').innerHTML = iconSvg(track.title, track.kind, track.variant);
  row.querySelector('select').value = track.kind;
  invalidatePublished();
  updateControls();
});
$('#playlist-title').addEventListener('input', () => { invalidatePublished(); updateControls(); });
$('#consent').addEventListener('change', updateControls);
$('#export').addEventListener('click', () => void run(async () => {
  status('Packing your MP3 files and pixel icons...');
  await exportPlaylist($('#playlist-title').value, tracks);
  status('ZIP downloaded. Extract it and follow UPLOAD-INSTRUCTIONS.txt for manual Yoto upload.');
}));
$('#connect').addEventListener('click', () => void run(async () => {
  if (tracks.length && !window.confirm('Signing in redirects to Yoto and clears this playlist. Download a ZIP first if you need to keep it. Continue?')) return;
  await beginLogin($('#client-id').value);
}));
$('#disconnect').addEventListener('click', () => { disconnect(); updateControls(); status('Disconnected. The local playlist is unchanged.'); });
$('#publish').addEventListener('click', () => void run(async () => {
  if (published) throw new Error('This playlist was already created. Check your Yoto library.');
  accessToken();
  status('Uploading your tracks and icons to Yoto...');
  await publishPlaylist($('#playlist-title').value, tracks, status);
  published = true;
  $('#library').hidden = false;
  status('Playlist created in your Yoto library! Link it to a Make Your Own card in the Yoto app or with your player.');
}));
window.addEventListener('beforeunload', (event) => {
  if (tracks.length) { event.preventDefault(); event.returnValue = ''; }
});

try {
  restoreSession();
  await finishLogin();
  if (isConnected()) status('Connected to Yoto. Add your files to start a playlist.');
} catch (error) { report(error); }
renderTracks();
