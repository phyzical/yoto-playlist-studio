import { createPixelator } from 'image-to-pixel';
import pixelArtIcons from 'virtual:pixelarticons';

const shapes = {
  star: [
    '.......11.......', '.......11.......', '......1111......', '......1111......',
    '..111111111111..', '...1111111111...', '....11111111....', '.....111111.....',
    '....11111111....', '....111..111....', '...111....111...', '...11......11...',
  ],
  moon: [
    '.......1111.....', '.....1111.......', '....1111........', '...1111.........',
    '...1111.........', '..11111.........', '..11111.........', '..111111........',
    '...111111.......', '...11111111.....', '....1111111111..', '......111111....',
  ],
  rocket: [
    '.......22.......', '......2222......', '.....211112.....', '.....111111.....',
    '.....113311.....', '.....113311.....', '....21111112....', '...2211111122...',
    '..222111111222..', '..22.111111.22..', '.....222222.....', '......4444......',
    '......4444......', '.......44.......',
  ],
  cat: [
    '..11........11..', '..111......111..', '..1211....1121..', '..111111111111..',
    '..111111111111..', '..113311113311..', '..113311113311..', '..111112211111..',
    '...1112222111...', '....11111111....', '.....111111.....', '....11111111....',
    '...1111111111...', '...1111111111...',
  ],
  tree: [
    '.......11.......', '......1111......', '.....111111.....', '....11111111....',
    '......1111......', '....11111111....', '...1111111111...', '..111111111111..',
    '....11111111....', '..111111111111..', '.11111111111111.', '.......22.......',
    '.......22.......', '......2222......',
  ],
  heart: [
    '...111....111...', '..11111..11111..', '.11111111111111.', '.11111111111111.',
    '.11111111111111.', '..111111111111..', '...1111111111...', '....11111111....',
    '.....111111.....', '......1111......', '.......11.......',
  ],
  music: [
    '......1111111...', '......1111111...', '......11...11...', '......11...11...',
    '......11...11...', '......11...11...', '......11...11...', '....1111.1111...',
    '...11111.1111...', '...1111..111....', '....11..........',
  ],
  book: [
    '.111111..111111.', '.12222111122221.', '.12222211222221.', '.12222211222221.',
    '.12112211221121.', '.12222211222221.', '.12112211221121.', '.12222211222221.',
    '.12222211222221.', '.11111111111111.', '......1111......',
  ],
  train: [
    '....2222........', '....2112..22....', '....2112..22....', '....22222222....',
    '....222222222...', '..111111111111..', '..111111111111..', '..111111111111..',
    '..111111111111..', '...33....33.....', '..3333..3333....', '...33....33.....',
    '.22222222222222.',
  ],
  fish: [
    '......111.......', '....1111111.....', '...111111111..1.', '..1111111131111.',
    '..1111111131111.', '...111111111..1.', '....1111111.....', '......111.......',
  ],
  dinosaur: [
    '........111111..', '.......1111311..', '.......1111111..', '.......11111....',
    '.1.....1111.....', '.11...1111111...', '.1111111111.....', '..111111111.....',
    '...11111111.....', '....111111......', '.....11.11......', '.....11.11......',
    '.....22.22......',
  ],
  sun: [
    '.......11.......', '...1...11...1...', '....1......1....', '......2222......',
    '....22222222....', '....22222222....', '.11.22222222.11.', '.11.22222222.11.',
    '....22222222....', '....22222222....', '......2222......', '....1......1....',
    '...1...11...1...', '.......11.......',
  ],
};

const rules = [
  ['cat', /\b(cat|cats|kitten|kitty|meow)\b/],
  ['dinosaur', /\b(dino|dinosaur|dinosaurs|roar|dragon)\b/],
  ['rocket', /\b(rocket|space|astronaut|planet|mars|alien)\b/],
  ['train', /\b(train|trains|railway|engine|choo|truck|car|bus)\b/],
  ['fish', /\b(fish|ocean|sea|whale|water|shark|swim)\b/],
  ['moon', /\b(moon|night|sleep|bedtime|dream|lullaby|lullabies)\b/],
  ['tree', /\b(tree|forest|woods|woodland|nature|jungle|garden)\b/],
  ['heart', /\b(love|heart|family|friend|friends|hug)\b/],
  ['sun', /\b(sun|sunshine|morning|day|summer|happy)\b/],
  ['book', /\b(book|story|stories|tale|tales|chapter|adventure)\b/],
  ['music', /\b(song|songs|music|dance|sing|rhyme|rhymes)\b/],
];

export const iconKinds = Object.keys(shapes);
const libraryNames = Object.keys(pixelArtIcons);
const librarySuggestions = libraryNames
  .filter((name) => name.length >= 3 && !/(?:-sharp|-solid)$/.test(name))
  .sort((a, b) => b.length - a.length || a.localeCompare(b));

export function iconChoices(query = '', hasArtwork = false) {
  const terms = query.toLowerCase().trim().replace(/[-_]+/g, ' ').split(/\s+/).filter(Boolean);
  const choices = [
    ...(hasArtwork ? [{ kind: 'artwork', label: 'Artwork' }] : []),
    ...iconKinds.map((kind) => ({ kind, label: `${kind} (template)` })),
    ...libraryNames.map((name) => ({ kind: `pixel:${name}`, label: `${name.replaceAll('-', ' ')} (pixelarticons)` })),
  ];
  return choices.filter(({ label }) => {
    const name = label.toLowerCase().replace(/ \((template|pixelarticons)\)$/, '');
    return terms.every((term) => name.includes(term));
  });
}

export function iconLabel(kind) {
  if (kind === 'artwork') return 'Artwork';
  if (Object.hasOwn(shapes, kind)) return `${kind} (template)`;
  if (kind.startsWith('pixel:') && Object.hasOwn(pixelArtIcons, kind.slice(6))) {
    return `${kind.slice(6).replaceAll('-', ' ')} (pixelarticons)`;
  }
  throw new Error('Unknown icon style.');
}

export function titleFromFilename(filename) {
  return filename.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ').replace(/\s+/g, ' ').trim() || 'Untitled track';
}

export function suggestIcon(title) {
  const words = title.toLowerCase().replace(/[_-]/g, ' ');
  const template = rules.find(([, pattern]) => pattern.test(words))?.[0];
  if (template) return template;
  const normalized = ` ${words.replace(/[^a-z0-9]+/g, ' ').trim()} `;
  const name = librarySuggestions.find((entry) => normalized.includes(` ${entry.replaceAll('-', ' ')} `));
  return name ? `pixel:${name}` : 'star';
}

function iconColors(title, variant) {
  let hash = 0;
  for (const char of title) hash = ((hash * 31) + char.codePointAt(0)) >>> 0;
  const palettes = [
    ['#f5ba49', '#f07857', '#233846', '#ffe2a0'],
    ['#7bc6ad', '#f5ba49', '#233846', '#f07857'],
    ['#a99bd4', '#f6bc71', '#233846', '#f07857'],
    ['#79b9db', '#f19aac', '#233846', '#f5ba49'],
  ];
  return palettes[(hash + variant) % palettes.length];
}

export function iconPixels(title, kind = suggestIcon(title), variant = 0) {
  if (!Object.hasOwn(shapes, kind)) throw new Error('Unknown icon style.');
  const colors = iconColors(title, variant);
  const rows = shapes[kind];
  const offset = Math.floor((16 - rows.length) / 2);
  return rows.flatMap((row, y) => [...row].flatMap((pixel, x) =>
    pixel === '.' ? [] : [{ x, y: y + offset, color: colors[Number(pixel) - 1] }]));
}

export function iconSvg(title, kind, variant) {
  if (kind.startsWith('pixel:')) {
    const name = kind.slice(6);
    if (!Object.hasOwn(pixelArtIcons, name)) throw new Error('Unknown icon style.');
    return pixelArtIcons[name].replace('<svg ', `<svg style="color:${iconColors(title, variant)[0]}" shape-rendering="crispEdges" `);
  }
  const rects = iconPixels(title, kind, variant)
    .map(({ x, y, color }) => `<rect x="${x}" y="${y}" width="1" height="1" fill="${color}"/>`).join('');
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16" shape-rendering="crispEdges">${rects}</svg>`;
}

export async function artworkToIcon(source) {
  let image = source;
  let url;
  if (source instanceof Blob) {
    url = URL.createObjectURL(source);
    image = new Image();
    image.src = url;
    try { await image.decode(); }
    catch (error) {
      URL.revokeObjectURL(url);
      throw new Error('The artwork image could not be decoded.', { cause: error });
    }
  }
  let pixelator;
  try {
    pixelator = await createPixelator({ backend: 'cpu', maxSourceSize: 512 });
    const result = await pixelator.process(image, {
      size: { width: 16, height: 16, resample: 'box' },
      frame: { aspect: '1:1' },
      palette: { source: 'extract', count: 16 },
      dither: { method: 'none' },
    });
    if (result.width !== 16 || result.height !== 16) throw new Error('Artwork conversion did not produce a 16×16 icon.');
    return await result.toBlob();
  } finally {
    pixelator?.destroy();
    if (url) URL.revokeObjectURL(url);
  }
}

export async function setTrackArtwork(track, source) {
  const artwork = await artworkToIcon(source);
  const artworkUrl = URL.createObjectURL(artwork);
  if (track.artworkUrl) URL.revokeObjectURL(track.artworkUrl);
  Object.assign(track, { artwork, artworkUrl, kind: 'artwork' });
}

export async function iconPng(title, kind, variant, artwork) {
  if (kind === 'artwork') {
    if (!(artwork instanceof Blob) || artwork.type !== 'image/png') throw new Error('The artwork icon is missing.');
    return artwork;
  }
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 16;
  const context = canvas.getContext('2d');
  if (!context) throw new Error('Your browser cannot create pixel icons.');
  if (kind.startsWith('pixel:')) {
    const svg = iconSvg(title, kind, variant);
    const url = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml' }));
    try {
      const image = new Image();
      image.src = url;
      await image.decode();
      const original = document.createElement('canvas');
      original.width = original.height = 24;
      const originalContext = original.getContext('2d');
      if (!originalContext) throw new Error('Your browser cannot create pixel icons.');
      originalContext.drawImage(image, 0, 0, 24, 24);
      context.imageSmoothingEnabled = false;
      context.drawImage(original, 0, 0, 16, 16);
    } finally {
      URL.revokeObjectURL(url);
    }
  } else {
    for (const { x, y, color } of iconPixels(title, kind, variant)) {
      context.fillStyle = color;
      context.fillRect(x, y, 1, 1);
    }
  }
  return new Promise((resolve, reject) => canvas.toBlob(
    (blob) => blob ? resolve(blob) : reject(new Error('Could not encode the icon as PNG.')),
    'image/png',
  ));
}
