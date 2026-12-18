import { defineConfig } from 'vite';
import { readdir, readFile } from 'node:fs/promises';
import { resolve } from 'node:path';

export default defineConfig({
  optimizeDeps: { exclude: ['@ffmpeg/ffmpeg'] },
  plugins: [{
    name: 'pixelarticons',
    resolveId(id) {
      if (id === 'virtual:pixelarticons') return '\0virtual:pixelarticons';
    },
    async load(id) {
      if (id !== '\0virtual:pixelarticons') return;
      const directory = resolve(import.meta.dirname, 'node_modules/pixelarticons/svg');
      const files = (await readdir(directory)).filter((file) => file.endsWith('.svg')).sort();
      const icons = await Promise.all(files.map(async (file) =>
        [file.slice(0, -4), await readFile(resolve(directory, file), 'utf8')]));
      return `export default ${JSON.stringify(Object.fromEntries(icons))};`;
    },
  }],
});
