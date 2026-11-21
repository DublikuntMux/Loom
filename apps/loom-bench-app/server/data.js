'use strict';
// Deterministic seed data. Every entity is a pure function of (kind, index), so the server holds no
// large tables and two runs (or two servers) always produce the same data in the same order.

const SEED = 20260721;

function hash(...parts) {
  let h = 2166136261 ^ SEED;
  for (const p of parts) {
    const s = String(p);
    for (let i = 0; i < s.length; i++) {
      h ^= s.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    h ^= 0x9e3779b9;
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

// mulberry32
function rng(...parts) {
  let a = hash(...parts);
  const next = () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  next.int = (lo, hi) => lo + Math.floor(next() * (hi - lo + 1));
  next.pick = arr => arr[Math.floor(next() * arr.length)];
  return next;
}

const LATIN = 'lorem ipsum dolor sit amet consectetur adipiscing elit sed do eiusmod tempor incididunt ut labore et dolore magna aliqua enim minim veniam quis nostrud exercitation ullamco laboris nisi aliquip ex ea commodo consequat duis aute irure in reprehenderit voluptate velit esse cillum fugiat nulla pariatur excepteur sint occaecat cupidatat non proident sunt culpa qui officia deserunt mollit anim id est laborum'.split(' ');
const ARABIC = 'هذا نص تجريبي لقياس أداء عرض النصوص من اليمين إلى اليسار في تطبيقات الهاتف المحمول الحديثة مع كلمات متنوعة وطويلة'.split(' ');
const HEBREW = 'זהו טקסט לדוגמה למדידת ביצועי תצוגה של טקסט מימין לשמאל באפליקציות מובייל מודרניות עם מילים שונות'.split(' ');
const CJK = '这是一个用于测量文字排版性能的示例文本 包含多种语言和脚本 日本語のテキストもここにあります 한국어 텍스트도 포함되어 있습니다'.split(' ');
const EMOJI = ['😀', '🔥', '🚀', '❤️', '👍🏽', '🎉', '🌍', '👩‍💻', '🏳️‍🌈', '✨'];
const FIRST = ['Ava', 'Noah', 'Mia', 'Liam', 'Zara', 'Omar', 'Yuki', 'Ines', 'Kofi', 'Lena', 'Ravi', 'Sofia', 'Hana', 'Ivan', 'Maya'];
const LAST = ['Khan', 'Silva', 'Tanaka', 'Novak', 'Okafor', 'Haddad', 'Berg', 'Rossi', 'Park', 'Singh', 'Costa', 'Weiss'];
const PRODUCT_NOUN = ['Backpack', 'Lamp', 'Headphones', 'Mug', 'Jacket', 'Sneakers', 'Notebook', 'Watch', 'Chair', 'Bottle', 'Speaker', 'Wallet', 'Camera', 'Desk', 'Kettle'];
const PRODUCT_ADJ = ['Compact', 'Classic', 'Ultra', 'Nordic', 'Urban', 'Vintage', 'Smart', 'Eco', 'Pro', 'Mini', 'Studio', 'Trail'];
const CATEGORIES = ['Home', 'Outdoor', 'Audio', 'Office', 'Fashion', 'Kitchen'];

function words(r, count) {
  const out = [];
  const script = r();
  for (let i = 0; i < count; i++) {
    const x = r();
    let pool = LATIN;
    if (script < 0.12 && x < 0.9) pool = ARABIC;
    else if (script < 0.18 && x < 0.9) pool = HEBREW;
    else if (script < 0.26 && x < 0.5) pool = CJK;
    let w = r.pick(pool);
    if (r() < 0.04) w += ' ' + r.pick(EMOJI);
    out.push(w);
  }
  return out.join(' ');
}

// Text of between min and max characters.
function text(r, min, max) {
  const target = r.int(min, max);
  let s = '';
  while (s.length < target) s += (s ? (r() < 0.12 ? '. ' : ' ') : '') + words(r, r.int(3, 12));
  return s.slice(0, target);
}

const USER_COUNT = 240;
function user(id) {
  const r = rng('user', id);
  const name = `${r.pick(FIRST)} ${r.pick(LAST)}`;
  return {
    id,
    name,
    handle: '@' + name.toLowerCase().replace(' ', '.') + id,
    avatar: `/img/avatar-${id}/128.png`,
    bio: text(r, 30, 160),
    followers: r.int(0, 90000),
    online: r() < 0.3,
  };
}

const POST_COUNT = 6000;
function post(id) {
  const r = rng('post', id);
  const kind = r();
  // Text length distribution: mostly short, a heavy tail up to 2,000 chars.
  const len = kind < 0.45 ? r.int(20, 140) : kind < 0.85 ? r.int(140, 500) : kind < 0.97 ? r.int(500, 1200) : r.int(1200, 2000);
  const imageCount = r() < 0.4 ? 0 : r.pick([1, 1, 1, 2, 3, 4]);
  const images = [];
  for (let i = 0; i < imageCount; i++) {
    const w = r.pick([4, 3, 1, 16]);
    const h = r.pick([3, 4, 1, 9]);
    images.push({ id: `p${id}i${i}`, ratio: w / h, url: `/img/p${id}i${i}/` });
  }
  const hasLink = r() < 0.22;
  return {
    id,
    author: user(r.int(1, USER_COUNT)),
    createdAt: 1_760_000_000_000 - id * 137_000,
    text: text(r, len, len),
    images,
    link: hasLink ? { url: `https://example.com/a/${id}`, title: text(r, 20, 60), description: text(r, 60, 160), image: `/img/l${id}/` } : null,
    video: !imageCount && r() < 0.12 ? { url: '/video/sample.mp4', poster: `/img/v${id}/` } : null,
    reactions: { like: r.int(0, 3000), love: r.int(0, 800), laugh: r.int(0, 400) },
    commentCount: r.int(0, 60),
    liked: false,
  };
}

// Comment tree for a post, nesting up to depth 8.
function comments(postId) {
  const r = rng('comments', postId);
  const out = [];
  let nextId = 1;
  const build = (depth, parent) => {
    const kids = depth >= 8 ? 0 : depth === 0 ? r.int(8, 14) : r() < 0.62 ? r.int(1, 3) : 0;
    for (let i = 0; i < kids; i++) {
      const id = nextId++;
      out.push({ id, parent, depth, author: user(r.int(1, USER_COUNT)), text: text(r, 20, depth === 0 ? 400 : 220), likes: r.int(0, 200) });
      build(depth + 1, id);
    }
  };
  build(0, 0);
  return out;
}

const CHAT_COUNT = 80;
function chat(id) {
  const r = rng('chat', id);
  const u = user(r.int(1, USER_COUNT));
  return {
    id,
    user: u,
    title: u.name,
    last: text(r, 10, 90),
    lastAt: 1_760_000_000_000 - id * 2_400_000,
    unread: r() < 0.4 ? r.int(1, 30) : 0,
    online: u.online,
    messageCount: 400,
  };
}

const MESSAGES_PER_CHAT = 400;
// Message `index` counts from the oldest (0) to the newest (MESSAGES_PER_CHAT - 1).
function message(chatId, index) {
  const r = rng('msg', chatId, index);
  const mine = r() < 0.45;
  const kind = r();
  return {
    id: `${chatId}:${index}`,
    chatId,
    index,
    mine,
    at: 1_760_000_000_000 - (MESSAGES_PER_CHAT - index) * 60_000,
    text: kind < 0.12 ? '' : text(r, 2, kind < 0.8 ? 80 : 400),
    attachment: kind < 0.12 ? { type: 'image', ratio: r.pick([1, 4 / 3, 3 / 4]), url: `/img/m${chatId}-${index}/` } : null,
  };
}

const PRODUCT_COUNT = 1200;
function product(id) {
  const r = rng('product', id);
  const variants = [];
  for (const [kind, values] of [['Color', ['Black', 'Sand', 'Navy', 'Moss', 'Rust']], ['Size', ['S', 'M', 'L', 'XL']]]) {
    variants.push({ kind, values: values.slice(0, r.int(2, values.length)) });
  }
  return {
    id,
    title: `${r.pick(PRODUCT_ADJ)} ${r.pick(PRODUCT_NOUN)} ${id}`,
    category: CATEGORIES[id % CATEGORIES.length],
    price: r.int(500, 40000) / 100,
    rating: r.int(30, 50) / 10,
    reviewCount: r.int(0, 900),
    image: `/img/pr${id}/`,
    gallery: Array.from({ length: r.int(3, 6) }, (_, i) => `/img/pr${id}g${i}/`),
    variants,
    description: text(r, 200, 900),
    specs: Array.from({ length: 6 }, (_, i) => ({ key: `Spec ${i + 1}`, value: text(r, 8, 40) })),
    shipping: text(r, 80, 300),
    returns: text(r, 80, 300),
  };
}

function reviews(productId) {
  const r = rng('reviews', productId);
  return Array.from({ length: 20 }, (_, i) => ({ id: i, author: user(r.int(1, USER_COUNT)), rating: r.int(1, 5), text: text(r, 30, 420) }));
}

const SEARCH_COUNT = 5000;
function searchItem(id) {
  const r = rng('search', id);
  const title = `${r.pick(PRODUCT_ADJ)} ${r.pick(PRODUCT_NOUN)} ${r.pick(LATIN)} ${id}`;
  return { id, title, subtitle: text(r, 20, 90), kind: r.pick(['product', 'post', 'person', 'note']) };
}

const NOTE_COUNT = 1500;
function note(id) {
  const r = rng('note', id);
  return {
    id,
    notebook: id % 3, // 0 notes, 1 notebooks, 2 tags: the three sidebar panes
    title: text(r, 8, 48),
    body: text(r, 80, 900),
    updatedAt: 1_760_000_000_000 - id * 600_000,
    pinned: r() < 0.05,
    tags: Array.from({ length: r.int(0, 3) }, () => r.pick(LATIN)),
  };
}

function notification(id) {
  const r = rng('notif', id);
  return { id, user: user(r.int(1, USER_COUNT)), kind: r.pick(['like', 'comment', 'follow', 'mention']), text: text(r, 20, 100), at: 1_760_000_000_000 - id * 900_000 };
}

// The reader/editor document: ~6,000 words in sections with headings, paragraphs and code blocks.
function document() {
  const r = rng('document');
  const sections = [];
  let markdown = '';
  for (let s = 0; s < 24; s++) {
    const heading = `${r.pick(PRODUCT_ADJ)} ${r.pick(LATIN)} ${r.pick(LATIN)} ${s + 1}`;
    sections.push({ id: s, heading });
    markdown += `\n## ${heading}\n\n`;
    const paragraphs = r.int(4, 6);
    for (let p = 0; p < paragraphs; p++) markdown += words(rng('doc', s, p), r.int(45, 70)) + '\n\n';
    if (s % 3 === 0) markdown += '```js\nfunction ' + r.pick(LATIN) + '(a, b) {\n  return a.map(x => x * ' + r.int(2, 9) + ').filter(Boolean);\n}\n```\n\n';
    if (s % 4 === 1) markdown += `![figure ${s}](/img/doc${s}/512.png)\n\n`;
  }
  return { title: 'A very long article about layout', words: markdown.split(/\s+/).length, markdown: '# A very long article about layout\n' + markdown, sections };
}

function pins() {
  const r = rng('pins');
  return Array.from({ length: 300 }, (_, i) => ({ id: i, title: `${r.pick(PRODUCT_NOUN)} ${i}`, lat: 37.7 + r() * 0.3, lng: -122.6 + r() * 0.5, subtitle: text(r, 10, 50) }));
}

function calendar(month) {
  const r = rng('calendar', month);
  const events = [];
  for (let d = 1; d <= 31; d++) {
    const n = r.int(0, 4);
    for (let i = 0; i < n; i++) events.push({ id: `${month}-${d}-${i}`, day: d, start: r.int(0, 22), length: r.int(1, 3), title: text(r, 6, 24), color: r.int(0, 5) });
  }
  return events;
}

function dashboard() {
  const r = rng('dashboard');
  return {
    series: Array.from({ length: 4 }, (_, s) => Array.from({ length: 60 }, (_, i) => 50 + 30 * Math.sin(i / (5 + s)) + r() * 15)),
    counters: ['Revenue', 'Visitors', 'Orders', 'Latency', 'Errors', 'Signups'].map((label, i) => ({ id: i, label, value: r.int(100, 90000) })),
  };
}

module.exports = {
  hash, rng, text, user, post, comments, chat, message, product, reviews, searchItem, note, notification, document, pins, calendar, dashboard,
  USER_COUNT, POST_COUNT, CHAT_COUNT, MESSAGES_PER_CHAT, PRODUCT_COUNT, SEARCH_COUNT, NOTE_COUNT, CATEGORIES,
};
