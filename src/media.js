import { FFmpeg } from '@ffmpeg/ffmpeg';

let engine;
let loading;
const MAX_SOURCE_BYTES = 500_000_000;
const supported = /\.(mp3|mp4|m4v|mov|webm|mkv|avi|m4a|aac|wav|ogg|flac)$/i;

export function checkSource(file) {
  if (!supported.test(file.name)) throw new Error(`"${file.name}" is not a supported audio or video file.`);
  if (file.size === 0) throw new Error(`"${file.name}" is empty.`);
  if (file.size > MAX_SOURCE_BYTES) throw new Error(`"${file.name}" is over the 500 MB browser-processing limit.`);
}

async function getEngine() {
  if (!loading) {
    engine = new FFmpeg();
    loading = engine.load({
      coreURL: new URL(`${import.meta.env.BASE_URL}ffmpeg/ffmpeg-core.js`, location.origin).href,
      wasmURL: new URL(`${import.meta.env.BASE_URL}ffmpeg/ffmpeg-core.wasm`, location.origin).href,
    }).catch((error) => {
      engine.terminate();
      engine = undefined;
      loading = undefined;
      throw new Error(`Could not load the local audio converter. ${error.message}`);
    });
  }
  await loading;
  return engine;
}

function audioDuration(blob) {
  return new Promise((resolve, reject) => {
    const audio = new Audio();
    const url = URL.createObjectURL(blob);
    const timer = setTimeout(() => finish(new Error('Reading audio duration timed out.')), 20000);
    const finish = (error) => {
      clearTimeout(timer);
      audio.onloadedmetadata = null;
      audio.onerror = null;
      audio.removeAttribute('src');
      audio.load();
      URL.revokeObjectURL(url);
      error ? reject(error) : resolve(audioLength);
    };
    let audioLength;
    audio.preload = 'metadata';
    audio.onloadedmetadata = () => {
      audioLength = audio.duration;
      finish(Number.isFinite(audioLength) && audioLength > 0 ? null : new Error('The audio duration could not be read.'));
    };
    audio.onerror = () => finish(new Error('The audio file is corrupt or unsupported by this browser.'));
    audio.src = url;
  });
}

// Called sequentially: the converter's virtual filesystem is shared across jobs.
export async function prepareAudio(file, onProgress) {
  checkSource(file);
  if (/\.mp3$/i.test(file.name)) {
    const audio = new Blob([file], { type: 'audio/mpeg' });
    return { audio, duration: await audioDuration(audio) };
  }
  onProgress('Loading local converter...');
  const ffmpeg = await getEngine();
  const input = `input.${file.name.split('.').pop().toLowerCase()}`;
  const progress = ({ progress }) => onProgress(`Converting locally: ${Math.min(99, Math.max(0, Math.round(progress * 100)))}%`);
  ffmpeg.on('progress', progress);
  try {
    await ffmpeg.writeFile(input, new Uint8Array(await file.arrayBuffer()));
    const result = await ffmpeg.exec(['-y', '-i', input, '-map', '0:a:0', '-vn', '-codec:a', 'libmp3lame', '-b:a', '128k', '-ar', '44100', '-ac', '2', 'output.mp3']);
    if (result !== 0) throw new Error('Conversion failed. Check that the file contains a supported audio track.');
    const bytes = await ffmpeg.readFile('output.mp3');
    if (!(bytes instanceof Uint8Array)) throw new Error('The converter returned invalid audio.');
    const audio = new Blob([bytes], { type: 'audio/mpeg' });
    return { audio, duration: await audioDuration(audio) };
  } finally {
    ffmpeg.off('progress', progress);
    try {
      const entries = await ffmpeg.listDir('/');
      for (const name of [input, 'output.mp3']) {
        if (entries.some((entry) => entry.name === name)) await ffmpeg.deleteFile(name);
      }
    } catch (error) {
      console.error('Converter cleanup failed; resetting worker.', error);
      ffmpeg.terminate();
      engine = undefined;
      loading = undefined;
    }
  }
}
