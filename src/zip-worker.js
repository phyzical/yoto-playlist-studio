import { unzipSync } from 'fflate';

export function extractFiles(bytes, paths, maxBytes, maxTotalBytes) {
  const wanted = new Set(paths);
  const seen = new Set();
  let total = 0;
  return unzipSync(bytes, { filter(entry) {
    if (!wanted.has(entry.name)) return false;
    if (seen.has(entry.name)) throw new Error('The ZIP contains duplicate files.');
    seen.add(entry.name);
    total += entry.originalSize;
    if (entry.originalSize > maxBytes || total > maxTotalBytes) {
      throw new Error('The ZIP contains files that are too large.');
    }
    return true;
  } });
}

if (typeof WorkerGlobalScope !== 'undefined' && self instanceof WorkerGlobalScope) {
  let bytes;
  self.onmessage = async ({ data: { file, paths, maxBytes, maxTotalBytes } }) => {
    try {
      if (file) bytes = new Uint8Array(await file.arrayBuffer());
      const files = extractFiles(bytes, paths, maxBytes, maxTotalBytes);
      self.postMessage({ files }, Object.values(files).map((entry) => entry.buffer));
    } catch (error) {
      self.postMessage({ error: error instanceof Error ? error.message : String(error) });
    }
  };
}
