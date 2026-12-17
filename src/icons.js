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

export function titleFromFilename(filename) {
  return filename.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ').replace(/\s+/g, ' ').trim() || 'Untitled track';
}

export function suggestIcon(title) {
  const words = title.toLowerCase().replace(/[_-]/g, ' ');
  return rules.find(([, pattern]) => pattern.test(words))?.[0] ?? 'star';
}

export function iconPixels(title, kind = suggestIcon(title), variant = 0) {
  if (!Object.hasOwn(shapes, kind)) throw new Error('Unknown icon style.');
  let hash = 0;
  for (const char of title) hash = ((hash * 31) + char.codePointAt(0)) >>> 0;
  const palettes = [
    ['#f5ba49', '#f07857', '#233846', '#ffe2a0'],
    ['#7bc6ad', '#f5ba49', '#233846', '#f07857'],
    ['#a99bd4', '#f6bc71', '#233846', '#f07857'],
    ['#79b9db', '#f19aac', '#233846', '#f5ba49'],
  ];
  const colors = palettes[(hash + variant) % palettes.length];
  const rows = shapes[kind];
  const offset = Math.floor((16 - rows.length) / 2);
  return rows.flatMap((row, y) => [...row].flatMap((pixel, x) =>
    pixel === '.' ? [] : [{ x, y: y + offset, color: colors[Number(pixel) - 1] }]));
}

export function iconSvg(title, kind, variant) {
  const rects = iconPixels(title, kind, variant)
    .map(({ x, y, color }) => `<rect x="${x}" y="${y}" width="1" height="1" fill="${color}"/>`).join('');
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16" shape-rendering="crispEdges">${rects}</svg>`;
}

export async function iconPng(title, kind, variant) {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 16;
  const context = canvas.getContext('2d');
  if (!context) throw new Error('Your browser cannot create pixel icons.');
  for (const { x, y, color } of iconPixels(title, kind, variant)) {
    context.fillStyle = color;
    context.fillRect(x, y, 1, 1);
  }
  return new Promise((resolve, reject) => canvas.toBlob(
    (blob) => blob ? resolve(blob) : reject(new Error('Could not encode the icon as PNG.')),
    'image/png',
  ));
}
