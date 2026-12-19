const extensions = new Set(['mp3', 'mp4', 'm4v', 'mov', 'webm', 'mkv', 'avi', 'm4a', 'm4b', 'aac', 'wav', 'ogg', 'flac']);
const serverCookie = 'studio_jellyfin_server';

export function savedJellyfinServer() {
  const cookie = document.cookie.split('; ').find((part) => part.startsWith(`${serverCookie}=`));
  if (!cookie) return '';
  try { return decodeURIComponent(cookie.slice(serverCookie.length + 1)); }
  catch (error) { throw new Error('The saved Jellyfin server address could not be read. Clear this site’s cookies and try again.', { cause: error }); }
}

export function saveJellyfinServer(server) {
  document.cookie = `${serverCookie}=${encodeURIComponent(server)}; Max-Age=31536000; Path=${import.meta.env.BASE_URL}; SameSite=Lax${location.protocol === 'https:' ? '; Secure' : ''}`;
  if (savedJellyfinServer() !== server) throw new Error('The browser did not save the Jellyfin server cookie.');
}

export function jellyfinFilename(item) {
  const name = typeof item.Name === 'string' && item.Name.trim() ? item.Name.trim() : 'Untitled track';
  const container = item.Container || item.MediaSources?.[0]?.Container || '';
  const extension = container.toLowerCase().split(',').find((part) => extensions.has(part.trim()))?.trim();
  if (!extension) throw new Error(`Jellyfin did not provide a supported format for "${name}".`);
  return name.toLowerCase().endsWith(`.${extension}`) ? name : `${name}.${extension}`;
}

export function isJellyfinMedia(item) {
  return ['Audio', 'Video'].includes(item.MediaType) ||
    ['Audio', 'AudioBook', 'Video', 'Movie', 'Episode', 'MusicVideo', 'Trailer'].includes(item.Type);
}

export function isVisibleJellyfinItem(item, search) {
  return item && typeof item.Id === 'string' && typeof item.Name === 'string' &&
    (search ? ['Series', 'Movie'].includes(item.Type) : item.IsFolder || item.Type === 'Series' || isJellyfinMedia(item));
}

export async function allSelectableJellyfinItems(client, { items, parentId, startIndex, total, search }) {
  const selectable = (item) => isVisibleJellyfinItem(item, search) &&
    !item.IsFolder && item.Type !== 'Series' && item.CanDownload !== false;
  const selected = items.filter(selectable);
  while (startIndex < total) {
    const result = await client.list(parentId, startIndex, search);
    if (!result.Items.length) throw new Error('Jellyfin returned an incomplete library page.');
    selected.push(...result.Items.filter(selectable));
    startIndex += result.Items.length;
    total = result.TotalRecordCount;
  }
  return selected;
}

export async function connectJellyfin(server, username, password) {
  let url;
  try { url = new URL(server.trim()); } catch { throw new Error('Enter a valid Jellyfin server URL.'); }
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.search || url.hash) {
    throw new Error('Use an HTTP(S) Jellyfin URL without credentials, a query, or a fragment.');
  }
  if (!username.trim() || !password) throw new Error('Enter your Jellyfin username and password.');
  const base = url.href.replace(/\/+$/, '');
  const authorization = `MediaBrowser Client="Yoto Playlist Studio", Device="Browser", DeviceId="${crypto.randomUUID()}", Version="1.0"`;

  async function request(path, options = {}, token, allowNotFound = false) {
    let response;
    try {
      response = await fetch(`${base}${path}`, {
        ...options,
        headers: { Authorization: `${authorization}${token ? `, Token="${encodeURIComponent(token)}"` : ''}`, ...options.headers },
        redirect: 'error',
        signal: AbortSignal.timeout(300000),
      });
    } catch (error) {
      throw new Error('Could not reach Jellyfin. Check the URL, HTTPS, browser network permissions and CORS.', { cause: error });
    }
    if (!response.ok && !(allowNotFound && response.status === 404)) {
      if (!token) throw new Error(`Jellyfin sign-in failed (${response.status}). Check your username, password and account access.`);
      throw new Error(`Jellyfin library request failed (${response.status}). Check your account permissions and that any reverse proxy forwards the Authorization header.`);
    }
    return response;
  }

  const response = await request('/Users/AuthenticateByName', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ Username: username.trim(), Pw: password }),
  });
  const auth = await response.json();
  if (typeof auth.AccessToken !== 'string' || !auth.AccessToken || typeof auth.User?.Id !== 'string' || !auth.User.Id) {
    throw new Error('Jellyfin returned an incomplete login response.');
  }
  const token = auth.AccessToken;
  const userId = auth.User.Id;
  return {
    async list(parentId, startIndex = 0, search = '') {
      const params = new URLSearchParams({
        userId, startIndex: String(startIndex), limit: '50', recursive: search ? 'true' : 'false',
        fields: 'MediaSources,CanDownload', sortBy: 'SortName', sortOrder: 'Ascending', enableTotalRecordCount: 'true',
      });
      if (search) {
        params.set('searchTerm', search);
        params.set('includeItemTypes', 'Series,Movie');
      } else if (parentId) params.set('parentId', parentId);
      const result = await (await request(`/Items?${params}`, {}, token)).json();
      if (!Array.isArray(result.Items) || !Number.isInteger(result.TotalRecordCount)) {
        throw new Error('Jellyfin returned an invalid library listing.');
      }
      return result;
    },
    async download(item) {
      const name = jellyfinFilename(item);
      const response = await request(`/Items/${encodeURIComponent(item.Id)}/Download`, {}, token);
      return new File([await response.blob()], name);
    },
    async artwork(item) {
      const candidates = [
        [item.Id, 'Primary', item.ImageTags?.Primary],
        [item.Id, 'Thumb', item.ImageTags?.Thumb],
        [item.AlbumId, 'Primary', item.AlbumPrimaryImageTag],
        [item.ParentPrimaryImageItemId, 'Primary', item.ParentPrimaryImageTag],
        [item.SeriesId, 'Primary', item.SeriesPrimaryImageTag],
      ];
      for (const [id, type, tag] of candidates) {
        if (typeof id !== 'string' || !id || typeof tag !== 'string' || !tag) continue;
        const params = new URLSearchParams({ tag, maxWidth: '512', maxHeight: '512' });
        const response = await request(`/Items/${encodeURIComponent(id)}/Images/${type}?${params}`, {}, token, true);
        if (response.status !== 404) return response.blob();
      }
      return null;
    },
  };
}
