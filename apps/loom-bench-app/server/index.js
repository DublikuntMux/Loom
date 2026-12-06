#!/usr/bin/env node
'use strict';
// Local data server for the Loom real-world benchmark app. Plain `http` + `ws`, no framework.
//
//   node server/index.js [--port 8099] [--profile fast|wifi|3g|offline]
//
// Everything is deterministic (see data.js). Network profiles are applied per request; jitter comes
// from a seeded PRNG that /control/reset rewinds, so two runs see the same delays in the same order.
const http = require('http');
const fs = require('fs');
const path = require('path');
const { WebSocketServer } = require('ws');
const D = require('./data');
const { image } = require('./images');

const args = process.argv.slice(2);
const argv = name => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] : undefined;
};
const PORT = Number(argv('port') || process.env.PORT || 8099);

// ---- network profiles -------------------------------------------------------------------------
const PROFILES = {
  fast: { latency: 5, jitter: 0, bytesPerSec: Infinity },
  wifi: { latency: 40, jitter: 15, bytesPerSec: Infinity },
  '3g': { latency: 300, jitter: 100, bytesPerSec: 250 * 1024 },
  offline: { offline: true },
};
const state = {
  profile: argv('profile') || 'fast',
  jitter: D.rng('jitter'),
  likes: new Set(),
  sent: new Map(), // chatId -> messages sent by the client this run
  edits: new Map(),
  requests: 0,
  needs: [], // touch requests posted by the app (iOS XCUITest driver polls these)
  log: null, //  probe lines the app flushed at the end of a suite (iOS XCUITest runs)
};
function resetState() {
  state.jitter = D.rng('jitter');
  state.likes.clear();
  state.sent.clear();
  state.edits.clear();
  state.requests = 0;
  state.imageHits = 0;
  state.needs = [];
  state.log = null;
  for (const t of timers) clearInterval(t) || clearTimeout(t);
  timers.clear();
}
const timers = new Set();

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

// ---- helpers -----------------------------------------------------------------------------------
function json(value) {
  return { status: 200, type: 'application/json', body: Buffer.from(JSON.stringify(value)) };
}
const notFound = () => ({ status: 404, type: 'application/json', body: Buffer.from('{"error":"not found"}') });

function page(total, query, make, defaultLimit = 20) {
  const limit = Math.min(100, Number(query.get('limit') || defaultLimit));
  const start = query.get('cursor') ? Number(query.get('cursor')) : 0;
  const end = Math.min(total, start + limit);
  const items = [];
  for (let i = start; i < end; i++) items.push(make(i + 1));
  return { items, nextCursor: end < total ? String(end) : null, total };
}

function readBody(req) {
  return new Promise(resolve => {
    let data = '';
    req.on('data', c => (data += c));
    req.on('end', () => {
      try {
        resolve(data ? JSON.parse(data) : {});
      } catch {
        resolve({});
      }
    });
  });
}

const NO_STORE = { 'Cache-Control': 'no-store' };
const IMMUTABLE = { 'Cache-Control': 'public, max-age=31536000, immutable' };

// ---- routes ------------------------------------------------------------------------------------
async function route(req, url, body) {
  const p = url.pathname;
  const q = url.searchParams;
  let m;
  if (p === '/health') return json({ ok: true, profile: state.profile });
  if (p === '/me') return json(D.user(1));
  if (p === '/feed') return json(page(D.POST_COUNT, q, id => ({ ...D.post(id), liked: state.likes.has(id) })));
  if ((m = p.match(/^\/posts\/(\d+)$/))) return json({ ...D.post(+m[1]), liked: state.likes.has(+m[1]) });
  if ((m = p.match(/^\/posts\/(\d+)\/comments$/))) return json({ items: D.comments(+m[1]) });
  if (req.method === 'POST' && (m = p.match(/^\/posts\/(\d+)\/like$/))) {
    const id = +m[1];
    state.likes.has(id) ? state.likes.delete(id) : state.likes.add(id);
    return json({ liked: state.likes.has(id) });
  }
  if (p === '/chats') return json(page(D.CHAT_COUNT, q, D.chat, 40));
  if (req.method === 'POST' && (m = p.match(/^\/chats\/(\d+)\/messages$/))) {
    const chatId = +m[1];
    const list = state.sent.get(chatId) || [];
    const message = { id: `${chatId}:s${list.length}`, chatId, index: D.MESSAGES_PER_CHAT + list.length, mine: true, at: Date.now(), text: String(body.text || ''), attachment: null };
    list.push(message);
    state.sent.set(chatId, list);
    return json({ message });
  }
  if ((m = p.match(/^\/chats\/(\d+)\/messages$/))) {
    // Messages are numbered oldest to newest; `before` is an index, results come newest first.
    const chatId = +m[1];
    const limit = Math.min(100, Number(q.get('limit') || 30));
    const sent = state.sent.get(chatId) || [];
    const total = D.MESSAGES_PER_CHAT + sent.length;
    const before = q.has('before') ? Number(q.get('before')) : total;
    const items = [];
    for (let i = before - 1; i >= Math.max(0, before - limit); i--) {
      items.push(i < D.MESSAGES_PER_CHAT ? D.message(chatId, i) : sent[i - D.MESSAGES_PER_CHAT]);
    }
    return json({ items, nextBefore: before - limit > 0 ? before - limit : null, total });
  }
  if (p === '/products') {
    const cat = q.get('category');
    if (!cat) return json(page(D.PRODUCT_COUNT, q, D.product, 30));
    const all = [];
    for (let i = 1; i <= D.PRODUCT_COUNT; i++) if (D.product(i).category === cat) all.push(D.product(i));
    return json({ items: all.slice(0, 120), nextCursor: null, total: all.length });
  }
  if ((m = p.match(/^\/products\/(\d+)$/))) return json({ ...D.product(+m[1]), reviews: D.reviews(+m[1]) });
  if (p === '/search') {
    const term = (q.get('q') || '').toLowerCase();
    const items = [];
    if (term) for (let i = 1; i <= D.SEARCH_COUNT && items.length < 100; i++) {
      const it = D.searchItem(i);
      if (it.title.toLowerCase().includes(term)) items.push(it);
    }
    return json({ items, q: term });
  }
  if (p === '/search/all') return json(page(D.SEARCH_COUNT, q, D.searchItem, 500));
  if (p === '/notes') return json(page(D.NOTE_COUNT, q, id => ({ ...D.note(id), ...(state.edits.get(id) || {}) }), 200));
  if (req.method === 'PUT' && (m = p.match(/^\/notes\/(\d+)$/))) {
    state.edits.set(+m[1], { ...(state.edits.get(+m[1]) || {}), ...body });
    return json({ ok: true });
  }
  if (p === '/notifications') return json(page(400, q, D.notification, 30));
  if (p === '/document') return json(D.document());
  if (p === '/pins') return json({ items: D.pins() });
  if (p === '/calendar') return json({ items: D.calendar(Number(q.get('month') || 0)) });
  if (p === '/dashboard') return json(D.dashboard());
  if ((m = p.match(/^\/users\/(\d+)$/))) return json(D.user(+m[1]));
  if ((m = p.match(/^\/users\/(\d+)\/media$/))) return json(page(120, q, id => ({ id, url: `/img/um${m[1]}-${id}/`, ratio: [1, 0.75, 1.33, 0.56, 1.78][id % 5] }), 40));
  if (p === '/stats') {
    const hits = state.imageHits || 0;
    if (q.get('reset')) state.imageHits = 0;
    return json({ imageHits: hits });
  }
  if ((m = p.match(/^\/img\/([^/]+)\/(\d+)\.png$/))) {
    state.imageHits = (state.imageHits || 0) + 1;
    const size = Number(m[2]);
    return { status: 200, type: 'image/png', headers: IMMUTABLE, body: image(m[1], size, Number(q.get('r') || 1)) };
  }
  if (p === '/showcase/feed') return json(require('./showcase').feed(q.get('cursor'), Number(q.get('limit') || 20)));
  if ((m = p.match(/^\/showcase\/(photos|avatars)\/([^/]+)$/))) {
    const f = require('./showcase').file(m[1], m[2]);
    return f ? { status: 200, type: 'image/jpeg', headers: IMMUTABLE, file: f } : notFound();
  }
  if (p === '/video/sample.mp4') return { status: 200, type: 'video/mp4', headers: IMMUTABLE, file: path.join(__dirname, 'assets/sample.mp4') };
  return notFound();
}

// ---- WebSocket streams -------------------------------------------------------------------------
const wss = new WebSocketServer({ noServer: true });
const sockets = new Set();
function broadcast(msg) {
  const s = JSON.stringify(msg);
  for (const ws of sockets) if (ws.readyState === 1) ws.send(s);
}
function startStream(ws, msg) {
  const targets = ws ? [ws] : [...sockets];
  if (msg.stream === 'chat') {
    // Incoming messages at `rate` per second: `count` messages, each preceded sometimes by typing.
    const { chatId = 1, rate = 10, count = 200 } = msg;
    let n = 0;
    const t = setInterval(() => {
      if (n >= count) {
        clearInterval(t);
        timers.delete(t);
        for (const w of targets) w.readyState === 1 && w.send(JSON.stringify({ type: 'chat.done', chatId }));
        return;
      }
      const index = D.MESSAGES_PER_CHAT + 1000 + n;
      const r = D.rng('live', chatId, n);
      const out = { type: 'chat.message', message: { id: `${chatId}:live${n}`, chatId, index, mine: false, at: Date.now(), text: D.text(r, 4, 120), attachment: null, live: true } };
      if (n % 7 === 0) for (const w of targets) w.readyState === 1 && w.send(JSON.stringify({ type: 'chat.typing', chatId, typing: true }));
      for (const w of targets) w.readyState === 1 && w.send(JSON.stringify(out));
      n++;
    }, 1000 / rate);
    timers.add(t);
  } else if (msg.stream === 'ticks') {
    // Dashboard counters: every `tickMs`, a new value for each counter; chart points every second.
    const tickMs = msg.tickMs || 100;
    let n = 0;
    const t = setInterval(() => {
      const r = D.rng('tick', n);
      const out = { type: 'tick', n, values: [0, 1, 2, 3, 4, 5].map(i => Math.round(1000 + r() * 90000 + i)), point: n % Math.round(1000 / tickMs) === 0 ? 20 + r() * 80 : null };
      for (const w of targets) w.readyState === 1 && w.send(JSON.stringify(out));
      n++;
    }, tickMs);
    timers.add(t);
  } else if (msg.stream === 'presence') {
    const t = setInterval(() => {
      const r = D.rng('presence', Date.now() >> 10);
      for (const w of targets) w.readyState === 1 && w.send(JSON.stringify({ type: 'presence', chatId: r.int(1, D.CHAT_COUNT), online: r() < 0.5 }));
    }, 500);
    timers.add(t);
  }
}
wss.on('connection', ws => {
  sockets.add(ws);
  ws.on('close', () => sockets.delete(ws));
  ws.on('message', raw => {
    let msg;
    try {
      msg = JSON.parse(raw);
    } catch {
      return;
    }
    if (msg.type === 'start') startStream(ws, msg);
    else if (msg.type === 'send') {
      const list = state.sent.get(msg.chatId) || [];
      const message = { id: `${msg.chatId}:s${list.length}`, chatId: msg.chatId, index: D.MESSAGES_PER_CHAT + list.length, mine: true, at: Date.now(), text: String(msg.text || ''), attachment: null };
      list.push(message);
      state.sent.set(msg.chatId, list);
      ws.send(JSON.stringify({ type: 'chat.ack', clientId: msg.clientId, message }));
    }
  });
  ws.send(JSON.stringify({ type: 'hello', profile: state.profile }));
});

// ---- control -----------------------------------------------------------------------------------
function control(p, body) {
  if (p === '/control/reset') {
    resetState();
    if (body.profile && PROFILES[body.profile]) state.profile = body.profile;
    return json({ ok: true, profile: state.profile });
  }
  if (p === '/control/profile') {
    if (!PROFILES[body.profile]) return { status: 400, type: 'application/json', body: Buffer.from('{"error":"unknown profile"}') };
    state.profile = body.profile;
    return json({ ok: true, profile: state.profile });
  }
  if (p === '/control/state') return json({ profile: state.profile, requests: state.requests, sockets: sockets.size, seed: 20260721 });
  if (p === '/control/need') {
    state.needs.push(body);
    return json({ ok: true });
  }
  if (p === '/control/log') {
    state.log = body.lines || [];
    return json({ ok: true });
  }
  if (p === '/control/log/get') return json({ done: state.log !== null, lines: state.log || [] });
  if (p === '/control/ack') {
    broadcast({ type: 'ack', id: body.id });
    return json({ ok: true });
  }
  if (p === '/control/event') {
    // {type:'stream', stream:'chat'|'ticks'|'presence', atMs, ...params}: start it for every socket.
    const t = setTimeout(() => {
      timers.delete(t);
      startStream(null, { ...body, stream: body.stream });
    }, body.atMs || 0);
    timers.add(t);
    return json({ ok: true });
  }
  return notFound();
}

// ---- http --------------------------------------------------------------------------------------
async function send(res, out, profile) {
  const headers = { 'Content-Type': out.type, 'X-Bench-Profile': state.profile, ...(out.headers || NO_STORE) };
  let body = out.body;
  if (out.file) body = fs.readFileSync(out.file);
  headers['Content-Length'] = body.length;
  res.writeHead(out.status, headers);
  if (!profile || !Number.isFinite(profile.bytesPerSec)) return res.end(body);
  // Bandwidth limit: write in 10 ms slices.
  const slice = Math.max(1, Math.floor(profile.bytesPerSec / 100));
  for (let off = 0; off < body.length; off += slice) {
    res.write(body.subarray(off, off + slice));
    await sleep(10);
  }
  res.end();
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x');
  if (url.pathname === '/control/needs') {
    // Long-poll: needs with id > after, waiting up to 20 s for one.
    const after = Number(url.searchParams.get('after') || 0);
    for (let i = 0; i < 200; i++) {
      const fresh = state.needs.filter(n => n.id > after);
      if (fresh.length || state.log !== null) return send(res, json({ needs: fresh, done: state.log !== null }));
      await sleep(100);
    }
    return send(res, json({ needs: [], done: false }));
  }
  if (url.pathname.startsWith('/control/')) {
    const body = await readBody(req);
    return send(res, control(url.pathname, body));
  }
  if (url.pathname === '/health') return send(res, json({ ok: true, profile: state.profile, port: PORT }));
  state.requests++;
  const profile = PROFILES[state.profile];
  if (profile.offline) {
    req.socket.destroy();
    return;
  }
  const body = req.method === 'GET' ? {} : await readBody(req);
  const delay = profile.latency + (profile.jitter ? (state.jitter() * 2 - 1) * profile.jitter : 0);
  await sleep(Math.max(0, delay));
  try {
    let out = await route(req, url, body);
    if (!out) out = notFound();
    await send(res, out, profile);
  } catch (e) {
    res.writeHead(500);
    res.end(String(e && e.stack));
  }
});
server.on('upgrade', (req, socket, head) => {
  if (state.profile === 'offline') return socket.destroy();
  wss.handleUpgrade(req, socket, head, ws => wss.emit('connection', ws, req));
});
server.listen(PORT, '::', () => console.log(`loom-bench server listening on :${PORT} profile=${state.profile}`));
