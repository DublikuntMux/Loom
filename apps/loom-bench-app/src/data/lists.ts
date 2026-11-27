// Deterministic data for the LoomList bench screens (4a: behaviour, not numbers). One shared data set per scenario so
// LoomList and the Legend List / FlashList / FlatList arms render exactly the same rows.

export type Message = {id: string; title: string; body: string; author: string; hue: number};
export type Post = {id: string; title: string; body: string; hue: number; height: number; kind: number};
export type Section = {key: string; title: string; data: Post[]};
export type Card = {id: string; title: string; hue: number};
export type Carousel = {id: string; title: string; cards: Card[]};

const WORDS = ['hello', 'world', 'loom', 'list', 'row', 'scroll', 'native', 'react', 'bench', 'edge', 'frame', 'pool'];
const AUTHORS = ['Ana', 'Bo', 'Cy', 'Dee', 'Eli', 'Fay', 'Gus', 'Hana', 'Ivo'];

/** A small deterministic PRNG, so every build and every launch shows the same rows. */
function lcg(seed: number) {
  let state = seed >>> 0;
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 4294967296;
  };
}

function sentence(random: () => number, words: number) {
  let out = '';
  for (let i = 0; i < words; i++) {
    out += (i === 0 ? '' : ' ') + WORDS[Math.floor(random() * WORDS.length)];
  }
  return out;
}

export function makeMessages(count: number, startId = 0, seed = 7): Message[] {
  const random = lcg(seed);
  const out: Message[] = [];
  for (let i = 0; i < count; i++) {
    const id = startId + i;
    const lines = id % 5 === 0 ? 3 : id % 3 === 0 ? 2 : 1;
    out.push({
      id: 'm' + String(id),
      title: `${AUTHORS[id % AUTHORS.length]} · message ${id}`,
      body: Array.from({length: lines}, () => sentence(random, 4 + Math.floor(random() * 6))).join('\n'),
      author: AUTHORS[id % AUTHORS.length],
      hue: (id * 47) % 360,
    });
  }
  return out;
}

export function makePosts(count: number, seed = 11): Post[] {
  const random = lcg(seed);
  const out: Post[] = [];
  for (let i = 0; i < count; i++) {
    const height = 56 + Math.floor(random() * 5) * 28; // 56..168, mixed row heights
    out.push({
      id: 'p' + String(i),
      title: `Post ${i}`,
      body: sentence(random, 4 + Math.floor(random() * 8)),
      hue: (i * 31) % 360,
      height,
      // Every ninth row is a hook component on the feed: it must render as a React cell next to native rows.
      kind: i % 9 === 0 ? 2 : 0,
    });
  }
  return out;
}

export function makeSections(sectionCount = 6, rowsPerSection = 40): Section[] {
  return Array.from({length: sectionCount}, (_, s) => ({
    key: 'section-' + String(s),
    title: `Day ${s + 1}`,
    data: makePosts(rowsPerSection, 100 + s).map(post => ({...post, id: `s${s}-${post.id}`})),
  }));
}

export function makeCarousels(count = 60, cards = 20): Carousel[] {
  return Array.from({length: count}, (_, r) => ({
    id: 'carousel-' + String(r),
    title: `Row ${r}`,
    cards: Array.from({length: cards}, (_, c) => ({id: `c${r}-${c}`, title: `Card ${c}`, hue: (r * 13 + c * 29) % 360})),
  }));
}
