#!/usr/bin/env node
/**
 * LoomList 4b: identical scripted scrolls over the list arms, measured from the device.
 *
 *   node bench/loomlist-bench.js --device <serial> [--out /Volumes/Data/loomlist-4b] \
 *        [--scenarios feed,chat,grid,masonry] [--rounds 2] [--pkg com.loombenchapp.js|com.loombenchapp.on]
 *
 * One run = cold launch into a screen, wait for the list's first window (the app's `list_first_window` mark, launch
 * relative), reset `gfxinfo`, run the scenario's gestures, then read `dumpsys gfxinfo ... framestats`, `dumpsys
 * meminfo` and the logcat lines the bench build prints (`LLPROFILE` projection ms/item, `LoomListCheck` blank px x
 * frames / stale-frame counters on the check screens). Rounds alternate the arm order (A B A B bracketing heat).
 * Each run writes one JSONL line; the summary is printed and saved beside it.
 *
 * Metrics per run: first-window ms; frames, p50/p95/p99 frame ms, janky and slow-UI-thread counts (gfxinfo summary,
 * the whole run); the worst frame and UI-thread ms per frame (framestats, the last 120 frames); PSS/Java/native memory; battery temperature; for the Loom arm the projection ms/item; for
 * the check run the blank px x frames and stale counters. The chat arms without a dynamic initial index (FlatList) are
 * scrolled to the end after mount, so their first-window time is not a mount metric (marked in the output).
 */

'use strict';

const {execFileSync} = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');


function parseArgs(argv) {
  const out = {
    device: 'adb-095986941J001178-A8Nhjk._adb-tls-connect._tcp',
    out: '/Volumes/Data/loomlist-4b',
    scenarios: ['feed', 'chat', 'grid', 'masonry'],
    rounds: 2,
    // The bench variant: com.loombenchapp.js (JS on its own thread) or com.loombenchapp.on (JS on the main thread).
    pkg: 'com.loombenchapp.js',
  };
  for (let i = 2; i < argv.length; i++) {
    const key = argv[i];
    const value = () => argv[++i];
    if (key === '--device') out.device = value();
    else if (key === '--out') out.out = value();
    else if (key === '--scenarios') out.scenarios = value().split(',');
    else if (key === '--arms') out.arms = value().split(',');
    else if (key === '--rounds') out.rounds = Number(value());
    else if (key === '--pkg') out.pkg = value();
    else throw new Error('unknown argument ' + key);
  }
  return out;
}

const args = parseArgs(process.argv);
const PKG = args.pkg;
fs.mkdirSync(args.out, {recursive: true});

function adb(...cmd) {
  return execFileSync('adb', ['-s', args.device, ...cmd], {encoding: 'utf8', maxBuffer: 128 * 1024 * 1024});
}

function shell(cmd) {
  return execFileSync('adb', ['-s', args.device, 'shell', cmd], {encoding: 'utf8', maxBuffer: 128 * 1024 * 1024});
}

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const nowIso = () => new Date().toISOString();

// ---- Scenarios: routes per arm and the identical gesture scripts.

const SCENARIOS = {
  feed: {
    arms: ['loom', 'legend', 'flash', 'flat'],
    routes: {
      loom: 'loomlist-feed-loom',
      legend: 'loomlist-feed-legend',
      flash: 'loomlist-feed-flash',
      flat: 'loomlist-feed-flat',
    },
    check: {loom: 'loomlist-check-feed'},
    gestures: [
      ...Array.from({length: 8}, () => ['swipe', 360, 1400, 360, 300, 90]),
      ...Array.from({length: 8}, () => ['swipe', 360, 300, 360, 1400, 90]),
    ],
  },
  chat: {
    arms: ['loom', 'legend', 'flash', 'flat'],
    routes: {
      loom: 'loomlist-chat-loom',
      legend: 'loomlist-chat-legend',
      flash: 'loomlist-chat-flash',
      flat: 'loomlist-chat-flat',
    },
    check: {loom: 'loomlist-check-chat'},
    // From the end toward older messages (finger down), then back (finger up).
    gestures: [
      ...Array.from({length: 8}, () => ['swipe', 360, 400, 360, 1400, 90]),
      ...Array.from({length: 8}, () => ['swipe', 360, 1400, 360, 400, 90]),
    ],
  },
  grid: {
    arms: ['loom', 'flash'],
    routes: {loom: 'loomlist-grid-loom', flash: 'loomlist-grid-flash'},
    gestures: [
      ...Array.from({length: 8}, () => ['swipe', 360, 1400, 360, 300, 90]),
      ...Array.from({length: 8}, () => ['swipe', 360, 300, 360, 1400, 90]),
    ],
  },
  masonry: {
    arms: ['loom', 'flash'],
    routes: {loom: 'loomlist-masonry-loom', flash: 'loomlist-masonry-flash'},
    gestures: [
      ...Array.from({length: 8}, () => ['swipe', 360, 1400, 360, 300, 90]),
      ...Array.from({length: 8}, () => ['swipe', 360, 300, 360, 1400, 90]),
    ],
  },
};

function gestureScript(list) {
  const start = Date.now();
  for (const gesture of list) {
    const [kind, ...values] = gesture;
    if (kind === 'swipe') shell(`input swipe ${values.join(' ')}`);
    else if (kind === 'tap') shell(`input tap ${values.join(' ')}`);
    else throw new Error('unknown gesture ' + kind);
  }
  return (Date.now() - start) / 1000;
}

// ---- Reading the device.

function logcat() {
  try {
    return adb('logcat', '-d', '-v', 'time');
  } catch (error) {
    return '';
  }
}

async function launch(route) {
  shell(`am force-stop ${PKG}`);
  shell(`pm clear ${PKG}`);
  adb('logcat', '-c');
  const started = Date.now();
  shell(`am start -S -W -a android.intent.action.VIEW -d 'loombench://screen/${route}' -n ${PKG}/com.loombenchapp.MainActivity`);
  const startedMs = Date.now() - started;

  // The app marks `list_first_window` from its launch-relative clock; wait for it.
  let mark = null;
  const deadline = Date.now() + 20000;
  while (Date.now() < deadline) {
    const line = logcat().split('\n').reverse().find(text => text.includes('list_first_window id=' + route));
    if (line) {
      const match = line.match(/t=(\d+)/);
      if (match) {
        mark = Number(match[1]);
        break;
      }
    }
    await sleep(250);
  }
  await sleep(700);
  return {firstWindowMs: mark, startMs: startedMs};
}

function parseFrameStats(text) {
  const begin = text.indexOf('---PROFILEDATA---');
  if (begin < 0) return null;
  const rest = text.slice(begin + '---PROFILEDATA---'.length);
  const end = rest.indexOf('---PROFILEDATA---');
  const block = end >= 0 ? rest.slice(0, end) : rest;
  const lines = block.split('\n').map(line => line.trim()).filter(Boolean);
  // Columns by name: Android versions add columns (FrameTimelineVsyncId, InputEventId, ...), so positions move.
  const header = lines.find(line => line.startsWith('Flags,'));
  if (header == null) return null;
  const column = Object.fromEntries(header.split(',').map((name, index) => [name, index]));
  const [FLAGS, INTENDED, QUEUED, COMPLETED] = ['Flags', 'IntendedVsync', 'SyncQueued', 'FrameCompleted'].map(name => column[name]);
  if ([FLAGS, INTENDED, QUEUED, COMPLETED].some(index => index == null)) return null;
  const rows = [];
  for (const line of lines) {
    if (line === header) continue;
    const numbers = line.split(',').filter(cell => cell !== '').map(Number);
    if (numbers.length <= COMPLETED || numbers.some(value => !Number.isFinite(value))) continue;
    if (numbers[INTENDED] === 0 || numbers[COMPLETED] === 0) continue;
    rows.push({
      flags: numbers[FLAGS],
      frameMs: (numbers[COMPLETED] - numbers[INTENDED]) / 1e6,
      uiMs: (numbers[QUEUED] - numbers[INTENDED]) / 1e6,
    });
  }
  if (rows.length === 0) return null;
  const values = rows.map(row => row.frameMs).sort((a, b) => a - b);
  const pick = p => values[Math.min(values.length - 1, Math.floor((values.length - 1) * p))];
  const ui = rows.reduce((sum, row) => sum + row.uiMs, 0);
  return {
    frames: rows.length,
    p50: pick(0.5),
    p95: pick(0.95),
    max: values[values.length - 1],
    janky: rows.filter(row => row.flags !== 0).length,
    uiMs: ui,
  };
}

/**
 * The gfxinfo summary covers every frame since the reset (framestats keeps only the last 120): total frames, janky
 * frames (missed their deadline), the frame-time percentiles and the frames whose UI thread was slow.
 */
function parseFrameSummary(text) {
  const number = pattern => {
    const match = text.match(pattern);
    return match ? Number(match[1]) : null;
  };
  const frames = number(/Total frames rendered:\s+(\d+)/);
  if (frames == null) return null;
  return {
    frames,
    janky: number(/Janky frames:\s+(\d+)/),
    p50: number(/50th percentile:\s+(\d+)ms/),
    p95: number(/95th percentile:\s+(\d+)ms/),
    p99: number(/99th percentile:\s+(\d+)ms/),
    slowUi: number(/Number Slow UI thread:\s+(\d+)/),
  };
}

function parseMemory(text) {
  const total = text.match(/TOTAL PSS:\s+(\d+)/);
  const java = text.match(/Java Heap:\s+(\d+)/);
  const nativeHeap = text.match(/Native Heap:\s+(\d+)/);
  return {
    pssKb: total ? Number(total[1]) : null,
    javaKb: java ? Number(java[1]) : null,
    nativeKb: nativeHeap ? Number(nativeHeap[1]) : null,
  };
}

function parseCheck(text) {
  const line = text.split('\n').reverse().find(entry => entry.includes('LoomListCheck') && entry.includes('frames='));
  if (!line) return null;
  const number = key => {
    const match = line.match(new RegExp(key + '=(-?\\d+)'));
    return match ? Number(match[1]) : null;
  };
  return {
    frames: number('frames'),
    posMismatch: number('posMismatch'),
    staleContent: number('staleContent'),
    blankPxFrames: number('blankPxFrames'),
  };
}

function parseProfile(text) {
  const line = text.split('\n').reverse().find(entry => entry.includes('LLPROFILE'));
  if (!line) return null;
  const match = line.match(/LLPROFILE (\{.*\})/);
  if (!match) return null;
  try {
    return JSON.parse(match[1]);
  } catch (error) {
    return null;
  }
}

function batteryTemperature() {
  const text = shell('dumpsys battery');
  const match = text.match(/temperature:\s+(\d+)/);
  return match ? Number(match[1]) / 10 : null;
}

// ---- One run.

async function runOnce(scenarioName, arm, route, gestures) {
  const scenario = SCENARIOS[scenarioName];
  const launchInfo = await launch(route);
  if (launchInfo.firstWindowMs == null) {
    return {ts: nowIso(), scenario: scenarioName, arm, route, valid: false, reason: 'no first-window mark'};
  }
  shell(`dumpsys gfxinfo ${PKG} reset`);
  const gestureSeconds = gestureScript(gestures);
  await sleep(350);
  const summary = parseFrameSummary(shell(`dumpsys gfxinfo ${PKG}`));
  const frames = parseFrameStats(shell(`dumpsys gfxinfo ${PKG} framestats`));
  const memory = parseMemory(shell(`dumpsys meminfo ${PKG}`));
  const logs = logcat();
  const profile = parseProfile(logs);
  return {
    ts: nowIso(),
    scenario: scenarioName,
    arm,
    route,
    valid: summary != null && frames != null,
    firstWindowMs: launchInfo.firstWindowMs,
    startMs: launchInfo.startMs,
    gestureSeconds,
    temperatureC: batteryTemperature(),
    // Whole run (gfxinfo summary): frame counts and percentiles.
    frames: summary ? summary.frames : null,
    frameP50Ms: summary ? summary.p50 : null,
    frameP95Ms: summary ? summary.p95 : null,
    frameP99Ms: summary ? summary.p99 : null,
    janky: summary ? summary.janky : null,
    slowUi: summary ? summary.slowUi : null,
    // The last 120 frames (framestats): the worst frame and the mean UI-thread time per frame.
    frameMaxMs: frames ? round(frames.max) : null,
    uiMsPerFrame: frames ? round(frames.uiMs / frames.frames) : null,
    memory,
    projection: profile
      ? {items: profile.items, ms: profile.ms, chunks: profile.chunks, msPerItem: profile.items ? profile.ms / profile.items : null}
      : null,
    note: scenarioName === 'chat' && arm === 'flat' ? 'first-window mark follows a post-mount scrollToEnd' : undefined,
  };
}

function round(value) {
  return Math.round(value * 100) / 100;
}

async function runCheck(scenarioName, route) {
  const scenario = SCENARIOS[scenarioName];
  const launchInfo = await launch(route);
  if (launchInfo.firstWindowMs == null) {
    return {ts: nowIso(), scenario: scenarioName, arm: 'loom-check', route, valid: false, reason: 'no first-window mark'};
  }
  const gestureSeconds = gestureScript(scenario.gestures);
  const check = parseCheck(logcat());
  return {
    ts: nowIso(),
    scenario: scenarioName,
    arm: 'loom-check',
    route,
    valid: check != null,
    firstWindowMs: launchInfo.firstWindowMs,
    gestureSeconds,
    check,
    temperatureC: batteryTemperature(),
  };
}

// ---- Main.

function armOrder(arms, round) {
  return round % 2 === 0 ? arms : arms.slice().reverse();
}

function summarize(rows) {
  const groups = new Map();
  for (const row of rows) {
    if (!row.valid || row.frames == null) continue;
    const key = row.scenario + '/' + row.arm;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(row);
  }
  const lines = [
    '| scenario/arm | runs | first window ms | frames | p50 ms | p95 ms | p99 ms | janky | slow UI | UI ms/frame | PSS KB |',
    '| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |',
  ];
  for (const [key, group] of groups) {
    const avg = (pick, select = row => row[pick]) => round(group.reduce((sum, row) => sum + (select(row) ?? 0), 0) / group.length);
    const firstWindow = group.filter(row => !row.note).map(row => row.firstWindowMs);
    lines.push(
      `| ${key} | ${String(group.length)} | ${firstWindow.length ? round(firstWindow.reduce((a, b) => a + b, 0) / firstWindow.length) : '-'} | ${avg('frames')} | ${avg('frameP50Ms')} | ${avg('frameP95Ms')} | ${avg('frameP99Ms')} | ${avg('janky')} | ${avg('slowUi')} | ${avg('uiMsPerFrame')} | ${avg('memory.pssKb', row => row.memory.pssKb)} |`,
    );
  }
  for (const row of rows) {
    if (row.check) {
      lines.push(
        `| ${row.scenario}/loom-check | 1 | ${row.firstWindowMs} | ${row.check.frames} | - | - | - | - | pos ${row.check.posMismatch} / stale ${row.check.staleContent} | blank ${row.check.blankPxFrames} px·frames | - |`,
      );
    }
  }
  return lines.join('\n');
}

(async () => {
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const jsonl = path.join(args.out, `loomlist-4b-${PKG.split(".").pop()}-${stamp}.jsonl`);
  const results = [];
  for (const scenarioName of args.scenarios) {
    const scenario = SCENARIOS[scenarioName];
    if (!scenario) throw new Error('unknown scenario ' + scenarioName);
    for (let round = 0; round < args.rounds; round++) {
      for (const arm of armOrder(scenario.arms.filter(arm => !args.arms || args.arms.includes(arm)), round)) {
        const row = await runOnce(scenarioName, arm, scenario.routes[arm], scenario.gestures);
        results.push(row);
        fs.appendFileSync(jsonl, JSON.stringify(row) + '\n');
        console.log(`${row.valid ? 'ok ' : 'BAD'} ${scenarioName}/${arm} first=${row.firstWindowMs ?? '-'} frames=${row.frames ?? '-'} p95=${row.frameP95Ms ?? '-'} janky=${row.janky ?? '-'} ui/frame=${row.uiMsPerFrame ?? '-'}`);
      }
    }
    if (scenario.check) {
      for (const route of Object.values(scenario.check)) {
        const row = await runCheck(scenarioName, route);
        results.push(row);
        fs.appendFileSync(jsonl, JSON.stringify(row) + '\n');
        console.log(`${row.valid ? 'ok ' : 'BAD'} ${scenarioName}/loom-check frames=${row.check?.frames ?? '-'} blank=${row.check?.blankPxFrames ?? '-'} pos=${row.check?.posMismatch ?? '-'} stale=${row.check?.staleContent ?? '-'}`);
      }
    }
  }
  const table = summarize(results);
  const markdown = path.join(args.out, `loomlist-4b-${PKG.split(".").pop()}-${stamp}.md`);
  fs.writeFileSync(markdown, `# LoomList 4b ${PKG} ${stamp}\n\n${table}\n`);
  console.log('\n' + table + '\n\nSaved ' + jsonl + ' and ' + markdown);
})().catch(error => {
  console.error(error);
  process.exit(1);
});
