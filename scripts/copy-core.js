import { copyFile, mkdir } from 'node:fs/promises';

await mkdir('public/ffmpeg', { recursive: true });
for (const file of ['ffmpeg-core.js', 'ffmpeg-core.wasm']) {
  await copyFile(`node_modules/@ffmpeg/core/dist/esm/${file}`, `public/ffmpeg/${file}`);
}
await mkdir('public/licenses', { recursive: true });
await copyFile('node_modules/pixelarticons/LICENSE', 'public/licenses/pixelarticons.txt');
