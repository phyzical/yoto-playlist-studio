# Yoto Playlist Studio

A self-hosted, browser-first studio for turning your audio and video into Make Your Own playlists for Yoto players.

## What it does

- Accepts bulk MP3 files or extracts audio from M4B, MP4, MOV, WebM, MKV, AVI and other common media using local FFmpeg WebAssembly.
- Connects directly to a Jellyfin server to browse and select audio and video from its libraries.
- Converts non-MP3 sources to 128 kbps, 44.1 kHz stereo MP3. Existing MP3s are kept unchanged.
- Lets you rename, preview, remove and reorder tracks. Each track becomes a separately selectable Yoto chapter.
- When every filename in an added batch contains a number, orders the batch by its first number; otherwise keeps the selection order. Existing tracks stay in their chosen order.
- Converts available Jellyfin artwork or an uploaded photo to a **16×16 pixel icon** locally. Other tracks use filename keywords to suggest a hand-drawn template or a [pixelarticons](https://github.com/halfmage/pixelarticons) icon; unfamiliar names get a star. Open a track's icon picker to upload a photo or choose another icon.
- Lets you optionally choose a JPEG or PNG playlist cover, separate from the pixel icons. The original image is included in ZIP exports; Yoto resizes it when publishing.
- Exports a ZIP containing numbered MP3s, matching transparent PNG icons, an optional cover, a Studio JSON manifest, an M3U playlist and manual-upload instructions.
- Restores Studio ZIP exports, including their cover, to continue editing or publish after signing in.
- Loads existing MYO playlists from your Yoto account so you can rename, reorder, remove or add chapters and save changes to the same playlist.
- Signs in through Yoto's documented Authorization Code + PKCE flow and uploads audio, icons, any cover and a new playlist directly to your library.
- Follows your browser's light or dark appearance preference.

No application backend, analytics, external fonts, CDN downloads or AI API keys. FFmpeg and its worker are served by your own host. Files stay in memory on your device until you explicitly publish to Yoto.

The [pixelarticons](https://github.com/halfmage/pixelarticons) library is MIT licensed; its license is included at `licenses/pixelarticons.txt` in the built site.

## Import from Jellyfin

Open **Or add audio & video from Jellyfin**, enter the server URL (including any reverse-proxy base path), username and password, and connect. Browse folders or search for show and movie titles across your libraries. Open a show to browse its seasons and episodes; select media across folders, search results or pages, then add it to the playlist. Files are downloaded and prepared one at a time in selection order; audio is extracted from videos. The Jellyfin account needs permission to download the selected media; supported source formats are the same as for local files. Disconnecting leaves prepared tracks in the playlist.

**Select all in this view** selects downloadable media across all pages of the current folder or search results, without selecting nested folders or shows. Existing selections from other views are kept; **Clear all selections** removes them. Yoto supports at most 100 tracks per playlist.

When available, the item's artwork (or its album, parent or series artwork) is centre-cropped and converted to a 16×16 icon in the browser. If no artwork is available, a matching icon is suggested instead. Artwork retrieval or conversion errors are shown without preventing the audio import. For any track, open its icon picker to upload a photo, which replaces any existing artwork and is converted the same way. You can switch between the converted artwork, templates and searchable pixelarticons for each track. Pixelarticons are single-colour 24×24 artwork resized to 16×16, so fine details may be lost.

The browser connects directly to your server, so it must be reachable from the device and allow this site's origin and authentication headers via CORS. Any reverse proxy must forward the `Authorization` header to Jellyfin. An HTTPS-hosted studio generally cannot connect to an HTTP Jellyfin server due to mixed-content restrictions; browsers may also restrict access to local-network servers. Use HTTPS for Jellyfin: HTTP sends your password and token unencrypted. After connecting, the server URL is saved in a cookie for one year; clear this site's cookies to remove it. Login credentials are not saved, and the access token stays in memory until disconnecting, reloading or closing the tab. Connecting to Yoto redirects away and clears the Jellyfin session and any in-memory playlist, so sign in to Yoto first if you intend to publish.

Jellyfin media is copied into the browser and, if you choose to publish, the prepared audio is uploaded to Yoto; playback does not stream from Jellyfin. As with local imports, conversion and ZIP export can require substantial device memory.

## Run locally

Requires Node.js 22.12+ (Node 24 recommended).

```sh
npm ci
npm run dev
```

Open the localhost URL printed by Vite. First conversion loads approximately 32 MB of locally hosted WebAssembly. A recent desktop Chrome/Edge or Firefox is recommended; large conversions can be slow or exceed browser memory, particularly on mobile.

```sh
npm test
npm run build
npm run preview
```

## Self-host

Serve the generated `dist/` folder with any static web server. The build copies FFmpeg core files from the installed package, so clients never need a third-party CDN. Serve JavaScript and `.wasm` with the correct MIME types. Use **HTTPS**, or localhost for development: workers and browser cryptography require a secure context. This uses the single-threaded FFmpeg core, so cross-origin isolation / SharedArrayBuffer headers are not required.

Run the published Docker image:

```sh
docker run --rm -p 8080:80 ghcr.io/phyzical/yoto-playlist-studio:latest
```

To prefill the Yoto client ID from `.env` (`VITE_YOTO_CLIENT_ID=your-public-client-id`), pass the file at container startup:

```sh
docker run --rm -p 8080:80 --env-file .env ghcr.io/phyzical/yoto-playlist-studio:latest
```

Alternatively, build and run the Docker image locally with Make:

```sh
make build
make run
```

The container listens on port 8080 by default; use `make run PORT=8081` to choose another host port. Before starting, `make run` stops any running container from the local `yoto-playlist-studio` image using the selected port. Containers from other images are left alone.

Or use Docker directly:

```sh
docker build -t yoto-playlist-studio .
docker run --rm -p 8080:80 yoto-playlist-studio
```

Visit `http://localhost:8080`. For remote access, put the container behind an HTTPS reverse proxy. The Docker image only serves static assets.

## Connect to Yoto

1. Obtain your own public browser-app client ID through the [Yoto developer programme](https://yoto.dev/). Do not use another application's ID or put a client secret in this app.
2. Register your hosting origin as an allowed web origin and the **exact callback URL displayed in the connection panel** (including its trailing slash). For Vite this is normally `http://localhost:5173/`; Docker is `http://localhost:8080/`.
3. Ensure your app is granted `user:content:manage` and `user:content:view`. The studio requests the view scope explicitly because Yoto may require it in the access token even though it is included in content management. Icon upload permissions are included. No player-control or family-library permissions are requested.
4. Enter the client ID in the connection panel and sign in. If you have already added tracks, download the offered ZIP before signing in, then restore it afterwards. Docker can prefill the ID from an env file at container startup; only the public client ID is exposed to the browser. For Vite, optionally copy `.env.example` to `.env.local` and set the variable before building; Vite environment variables are build-time only.
5. Add and prepare files, review the playlist, check the upload-permission box, then select **Save Yoto playlist**.
6. Open your Yoto library and link the finished playlist to a physical Make Your Own card using the Yoto app or player. The studio does not write to physical cards.

The save button explains what is still needed before saving. On narrow screens, a save bar remains at the bottom of the screen; **Save options** takes you to the account and permission controls.

When connected, the studio lists your existing MYO playlists and refreshes the list after creating or editing one. Select **Edit** to load a playlist, change its title, reorder or remove chapters, choose new icons, or add prepared tracks; **Save changes to Yoto** updates that playlist in place. Existing icons are shown as labeled placeholders and stay unchanged unless you select replacements. Existing audio stays in your Yoto account and is preserved when editing, but Yoto does not provide it to the studio as downloadable files, so an edited playlist cannot be exported as a complete ZIP backup. This shows user-owned MYO content, not purchased cards in your family library. If an existing session cannot open a playlist because it lacks `user:content:view`, disconnect and sign in again to grant the updated permissions.

Before saving an edited playlist, the studio checks for changes made elsewhere and stops if it finds any. Copy your unsaved changes before using **Reload** in the playlist list. This check is not atomic: avoid editing the same playlist elsewhere while a save is in progress, because changes made after the final check could still be overwritten.

Authentication uses a one-time state value and PKCE verifier. The access token is kept in this tab's session storage, never local storage. No refresh token is requested; reconnect when your session expires. Disconnect clears local tokens, not the Yoto login session. Signing in redirects away and discards any in-memory playlist.

Publishing sends audio and icons directly from your browser to Yoto and its signed storage endpoint. Your developer registration must allow browser API access from your hosting origin. API/network errors are shown in the UI. No unofficial proxy or credential-pasting workaround is included.

**Live Yoto sign-in/publishing requires your developer registration and account and is not verified by automated tests.** Tests cover the documented protocol with mocked API responses, not a real account.

## Limits and behaviour

- Enforces Yoto's [published MYO limits](https://support.yotoplay.com/en_gb/how-much-audio-fits-on-a-make-your-own-card-r1ssdFimfl): 140 characters per playlist title; 100 tracks; 100 MB / 60 minutes per prepared track; 500 MB / 5 hours total. MB is treated conservatively as decimal bytes.
- Source files have no application-imposed size cap. Yoto's size limits apply to the prepared audio, not the source videos. Conversion runs sequentially; actual processing capacity is limited by the browser, WebAssembly and available device memory.
- Keep the tab open. Reloading, navigating away or closing it discards all local tracks; download the ZIP to keep them and use **Restore a playlist ZIP** to continue later. Restore extracts ZIPs in a worker, checks audio metadata, and replaces the current playlist only after validation and confirmation. ZIP export and restore need additional memory. Browser navigation warnings cannot offer a download button, so save before leaving.
- ZIP backups support up to 520 MB of audio and images combined, including at most 100 MB per cover and 1 MB per icon or saved artwork image. These limits apply to both export and restore.
- A progress screen shows the current step and track count while media is prepared or uploaded to Yoto. The preparation count includes failed files; review any errors afterwards.
- The ZIP's JSON is a Studio manifest, **not an importable Yoto card**. The M3U is for other players. For manual Yoto upload, extract the ZIP, upload the numbered MP3s at [my.yotoplay.com](https://my.yotoplay.com/), then assign their PNG icons.
- Unsupported codecs, corrupt files and videos without audio produce visible errors. Remove failed tracks before exporting.
- Uploads are sequential and stop on error. Audio processing times out after about five minutes per track, plus individual request timeouts. Failed publishing can leave uploaded media in your Yoto account. Playlist creation is never automatically retried; if the final response is lost, check your Yoto library before retrying to avoid duplicates.
- Use only audio you have permission to convert and upload. No DRM removal or online video downloading is provided.

## API references

[Browser authentication](https://yoto.dev/authentication/browser-auth/) · [Scopes](https://yoto.dev/authentication/scopes/) · [Audio uploads and content creation](https://yoto.dev/myo/uploading-to-cards/) · [Custom icons](https://yoto.dev/icons/uploading-icons/) · [Playlist structure](https://yoto.dev/myo/how-playlists-work/)

## Support

If you find Yoto Playlist Studio useful, you can [buy me a coffee](https://www.buymeacoffee.com/phyzical).

## Next steps

- Persistent local projects.
- More pixel motifs and a small pixel editor.
- Resumable uploads and explicit cancellation for large batches.

This is a vibe-coded side project I built for my partner. It is independent of Yoto, not endorsed by them, and provided as-is without guarantees. Original project code and documentation are licensed under the [Yoto Playlist Studio No-Cost Redistribution License](LICENSE), a custom source-available license that prohibits charging specifically for copies of the project. It is not an OSI-approved open-source license. Third-party dependencies and assets retain their own licenses; review their distribution obligations before redistributing builds (the included FFmpeg core contains GPL components).

---

[Buy me a beer](https://buymeacoffee.com/phyzical)
