<script setup lang="ts">
import {withBase} from 'vitepress';
import {computed, onBeforeUnmount, onMounted, ref} from 'vue';

const copied = ref(false);
function copy() {
  navigator.clipboard?.writeText('npm install react-native-loom');
  copied.value = true;
  setTimeout(() => (copied.value = false), 1500);
}

// Each tab: real API, and what native does with it.
const tabs = [
  {
    id: 'Lists',
    file: 'Feed.tsx',
    code: `<LoomList
  data={posts}
  keyExtractor={post => post.id}
  renderItem={({item}) => <PostRow post={item} />}
  reorderable
  onReorder={({fromIndex, toIndex}) => move(fromIndex, toIndex)}
/>`,
    note: 'Rows are recycled in native code. Scrolling runs no JavaScript.',
    href: '/guide/lists/',
  },
  {
    id: 'State',
    file: 'LikeButton.tsx',
    code: `function LikeButton({post}) {
  const likes = useLoomSignal(post.likes);
  return (
    <Pressable onPress={() => likes.value++}>
      <Text>{likes.value} likes</Text>
    </Pressable>
  );
}`,
    note: 'A tap updates the Text natively. LikeButton never renders again.',
    href: '/guide/state/',
  },
  {
    id: 'Motion',
    file: 'Accordion.tsx',
    code: `<View
  style={{
    height: open ? 'auto' : 0,
    overflow: 'hidden',
    transition: {duration: 300, easing: 'ease-out'},
  }}>
  {children}
</View>`,
    note: 'Animates to the height the content needs. No measuring.',
    href: '/guide/motion/style-transitions',
  },
  {
    id: 'Scroll',
    file: 'Header.tsx',
    code: `const scroll = useScrollSource();

<ScrollView onScroll={scroll}>{content}</ScrollView>
<View style={{
  opacity: scroll.y.interpolate([0, 200], [1, 0]),
  backgroundColor: scroll.y.interpolate([0, 200], ['#fff', '#1d9bf0']),
}} />`,
    note: 'The UI thread computes the style every frame.',
    href: '/guide/motion/native-values',
  },
  {
    id: 'Gestures',
    file: 'Card.tsx',
    code: `const pan = usePanSource({release: 'stay'});

<View
  onTouchStart={pan}
  style={{transform: [
    {translateX: pan.x},
    {translateY: pan.y},
    {rotate: pan.vx.interpolate([-2000, 2000], [-12, 12])},
  ]}}
/>`,
    note: 'Drag, pinch and hover drive styles on the UI thread.',
    href: '/guide/motion/native-values',
  },
  {
    id: 'Paint',
    file: 'PeelCard.tsx',
    code: `const pan = usePanSource({release: {snapX: [-W, 0]}});

<View
  onTouchStart={pan}
  paint={paint(() => [
    roundRect({x: 0, y: 0, w: W, h: H, radius: 16,
      fill: linear([0, 0], [W, H], ['#ff9f43', '#ee5a24'])}),
  ])}
  warp={warp.curl({fold: pan.x.add(W).clamp(0, W)})}
/>`,
    note: 'Shapes and gradients drawn natively, bent by a curl, ripple or swirl.',
    href: '/guide/motion/paint',
  },
  {
    id: 'Startup',
    file: 'ProfileScreen.tsx',
    code: `function ProfileScreen() {
  return (
    <LoomScreenSnapshot id="profile" style={{flex: 1}}>
      <Profile />
    </LoomScreenSnapshot>
  );
}`,
    note: 'A second visit shows the last screen at once, then React takes over.',
    href: '/guide/startup/screens',
  },
];
const active = ref(0);

const esc = (t: string) => t.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
/** A small JSX highlighter: strings, numbers, keywords, components, props and hooks. */
function highlight(code: string): string {
  const rule = /('[^']*'|"[^"]*")|(\b\d+(?:\.\d+)?\b)|\b(function|return|const|let)\b|(<\/?)([A-Z]\w*)|\b(use\w+|interpolate)\b|(\b[a-zA-Z]+)(?==)/g;
  let out = '';
  let last = 0;
  for (const m of code.matchAll(rule)) {
    out += esc(code.slice(last, m.index));
    const [all, str, num, kw, open, tag, hook, prop] = m;
    if (str) out += `<span class="s">${esc(str)}</span>`;
    else if (num) out += `<span class="n">${num}</span>`;
    else if (kw) out += `<span class="k">${kw}</span>`;
    else if (tag) out += `${esc(open)}<span class="t">${tag}</span>`;
    else if (hook) out += `<span class="f">${hook}</span>`;
    else if (prop) out += `<span class="p">${prop}</span>`;
    else out += esc(all);
    last = m.index + all.length;
  }
  return out + esc(code.slice(last));
}

// Frame illustration: widths are relative, on a 0..100 time axis.
type Step = {name: string; len: number; calls?: number};
const lanes: {name: string; loom?: boolean; steps: Step[]}[] = [
  {name: 'Fabric', steps: [
    {name: 'Render', len: 16}, {name: 'Diff', len: 10}, {name: 'Create', len: 26, calls: 14},
    {name: 'Layout', len: 16}, {name: 'Mount', len: 14},
  ]},
  {name: 'Loom', loom: true, steps: [
    {name: 'Render', len: 16}, {name: 'Commit', len: 10, calls: 1},
    {name: 'Layout', len: 16}, {name: 'Mount', len: 14},
  ]},
];
const RUN = 3600;
const HOLD = 1800;
const t = ref(100);
let raf = 0;
onMounted(() => {
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const start = performance.now();
  const tick = (now: number) => {
    const p = (now - start) % (RUN + HOLD);
    t.value = Math.min(100, (p / RUN) * 100);
    raf = requestAnimationFrame(tick);
  };
  raf = requestAnimationFrame(tick);
});
onBeforeUnmount(() => cancelAnimationFrame(raf));
const laid = computed(() =>
  lanes.map(l => {
    let at = 0;
    const steps = l.steps.map(st => {
      const from = at;
      at += st.len;
      const fill = Math.max(0, Math.min(1, (t.value - from) / st.len));
      const calls = st.calls ? Array.from({length: st.calls}, (_, i) => (i + 1) / st.calls! <= fill) : null;
      return {...st, from, fill, calls};
    });
    return {...l, steps, end: at, done: t.value >= at};
  }),
);

const stats = [
  {value: '34% faster', label: 'cold launch, average', sub: '1765 ms against 2678 ms across 20 screens', stock: 100, loom: 66},
  {value: '97% fewer', label: 'slow frames while scrolling a feed', sub: '1 against 35 frames over 32 ms in the fling test, Legend List on both', stock: 100, loom: 3},
  {value: '3× more frames', label: 'updating text with useState', sub: '15 against 5 frames a second with 240 of 1,200 text cells rewritten every frame', stock: 100, loom: 33},
];
const feats = [
  {title: "Animations that don't stall.", line: "300 circles bounce on the same phone, once with Reanimated and once with React Native's own Animated. Loom draws 4.5× the frames with Reanimated and about 10× with Animated, on far less CPU per frame, summed over all threads.", stat: '4.5× more frames with Reanimated', phones: [
    {label: 'Reanimated, stock', note: '6.6 fps · 213 ms CPU, all threads', video: '/hero/anim-reanimated-stock.mp4', poster: '/hero/anim-reanimated-stock-poster.png'},
    {label: 'Reanimated, Loom', note: '29.9 fps · 49 ms CPU, all threads', video: '/hero/anim-reanimated-loom.mp4', poster: '/hero/anim-reanimated-loom-poster.png', loom: true},
    {label: 'Animated, Loom', note: '60 fps · 27 ms CPU, all threads', video: '/hero/anim-animated-loom.mp4', poster: '/hero/anim-animated-loom-poster.png', loom: true},
  ], href: '/guide/motion/'},
  {title: 'Lists that never go blank.', line: 'FlatList and FlashList need JavaScript every frame while you scroll, and slow JavaScript shows up as blank rows. LoomList recycles rows and fills them with the next item in native code, so scrolling runs no JavaScript. Reordering is built in. In fast flings through a long feed, Legend List on stock leaves 60% of the list blank on average and LoomList leaves none, on 27% less CPU per frame, summed over all threads.', stat: '0% blank, against 60% on stock', phones: [
    {label: 'Legend List, stock', note: '55 fps · 33 ms CPU, all threads · 60% blank', video: '/hero/lists-legend-stock.mp4', poster: '/hero/lists-legend-stock-poster.png'},
    {label: 'Legend List, Loom', note: '57 fps · 29 ms CPU, all threads · 26% blank', video: '/hero/lists-legend-loom.mp4', poster: '/hero/lists-legend-loom-poster.png', loom: true},
    {label: 'LoomList', note: '55 fps · 24 ms CPU, all threads · 0% blank', video: '/hero/lists-loomlist.mp4', poster: '/hero/lists-loomlist-poster.png', loom: true},
  ], href: '/guide/lists/'},
];

const libs = [
  'Reanimated', 'Gesture Handler', 'React Navigation', 'react-native-screens', 'FlashList', 'LegendList',
  'Skia', 'Bottom Sheet', 'Keyboard Controller', 'Unistyles', 'Lottie', 'Vision Camera', 'Maps', 'Video', 'SVG', 'WebView',
];
</script>

<template>
  <div class="lh">
    <section class="lh-hero">
      <div class="lh-grid" aria-hidden="true" />
      <a class="lh-badge" href="https://github.com/streetwriters/Loom">Open source · MIT · Alpha <span>›</span></a>
      <h1>A faster renderer for React Native.</h1>
      <p class="lh-lede">
        Loom is a drop-in replacement for Fabric. Install it, rebuild, and your app does less work
        per commit. No rewrites, and your libraries keep working.
      </p>
      <div class="lh-actions">
        <a class="lh-btn" :href="withBase('/guide/start/getting-started')">Get started</a>
        <a class="lh-btn lh-btn-line" href="https://github.com/streetwriters/Loom"><svg viewBox="0 0 16 16" width="17" height="17" aria-hidden="true"><path fill="currentColor" d="M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82.64-.18 1.32-.27 2-.27.68 0 1.36.09 2 .27 1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A8.013 8.013 0 0016 8c0-4.42-3.58-8-8-8z"/></svg>GitHub</a>
      </div>
      <button class="lh-install" @click="copy">
        <span class="lh-dollar">$</span><code>npm install react-native-loom</code>
        <span class="lh-copy">{{ copied ? 'Copied' : 'Copy' }}</span>
      </button>

      <div class="lh-stage">
        <div class="lh-stage-text">
          <div v-for="st in stats" :key="st.label" class="lh-stat">
            <div class="lh-stat-top"><b>{{ st.value }}</b><span>{{ st.label }}</span></div>
            <div v-if="st.stock" class="lh-bars" aria-hidden="true">
              <div class="lh-bar-row"><em>Stock</em><i :style="{width: st.stock + '%'}" /></div>
              <div class="lh-bar-row loom"><em>Loom</em><i :style="{width: st.loom + '%'}" /></div>
            </div>
            <small>{{ st.sub }}</small>
          </div>
          <p class="lh-source">Infinix X6516, release builds, median of 3 runs per case (5 for the text test). Launch is measured to the first committed frame. The phones show the feed screen (2245 ms against 1415 ms); the launch stat is the average over 20 screens. Loom runs JavaScript on its own thread, without snapshots. <a :href="withBase('/benchmarks')">Full results ›</a></p>
        </div>
        <div class="lh-phones">
          <figure class="lh-phone">
            <div class="lh-screen">
              <video :src="withBase('/hero/feed-stock.mp4')" :poster="withBase('/hero/feed-stock-poster.png')" autoplay loop muted playsinline />
            </div>
            <figcaption>Stock React Native <i>2245 ms</i></figcaption>
          </figure>
          <figure class="lh-phone lh-phone-loom">
            <div class="lh-screen">
              <video :src="withBase('/hero/feed-loom.mp4')" :poster="withBase('/hero/feed-loom-poster.png')" autoplay loop muted playsinline />
            </div>
            <figcaption>Loom <i>1415 ms</i></figcaption>
          </figure>
        </div>
      </div>
    </section>
    <section class="lh-feats">
      <div class="lh-feat wide">
        <div class="lh-feat-text">
          <h2>Loom vs Fabric</h2>
          <p>Fabric clones the changed nodes, diffs the old tree against the new one, and makes one native call for each view it creates. Loom updates the nodes in place and sends one batch of view operations per commit.</p>
          <a :href="withBase('/guide/start/what-is-loom')">What Loom replaces ›</a>
        </div>
        <div class="lh-feat-vis">
        <div class="lh-viz" aria-label="Illustration: Fabric creates each element with its own native call; Loom sends the whole commit in one.">
          <div class="lh-viz-head">
            <span class="lh-tap"><i :class="{on: t < 6}" />Tap</span>
            <span class="lh-viz-end">Pixels on screen</span>
          </div>
          <div class="lh-axis" :style="{'--t': t}">
            <div v-for="l in laid" :key="l.name" class="lh-row" :class="{loom: l.loom}">
              <span class="lh-row-name">{{ l.name }}</span>
              <div class="lh-track">
                <div
                  v-for="st in l.steps"
                  :key="st.name"
                  class="lh-seg"
                  :style="{'--from': st.from, '--len': st.len}">
                  <div class="lh-seg-fill" :style="{'--fill': st.fill}" />
                  <span class="lh-seg-name">{{ st.name }}</span>
                  <div v-if="st.calls" class="lh-calls">
                    <b v-for="(on, i) in st.calls" :key="i" :class="{on}" />
                  </div>
                </div>
                <span class="lh-done" :class="{on: l.done}" :style="{'--end': l.end}">
                  <svg viewBox="0 0 16 16" width="12" height="12"><path d="M3 8.5l3 3 7-7" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" /></svg>
                  Drawn
                </span>
              </div>
            </div>
            <div class="lh-playhead" />
          </div>
          <div class="lh-legend">
            <span><b /> Fabric: one native call per view</span>
          <span><b class="on" /> Loom: one native call per commit</span>
            <span class="lh-legend-note">Illustration, not to scale</span>
          </div>
        </div>
        </div>
      </div>
      <div class="lh-feat">
        <div class="lh-feat-text">
          <h2>Choose your JS thread.</h2>
          <p>Run JavaScript on a background thread of its own, or on the main (UI) thread. On the main thread, a tap is handled and drawn in the next frame, and slow JavaScript drops a frame but never shows stale content. In the background, the main thread keeps drawing, and slow JavaScript shows up as late content, such as blank list rows.</p>
          <code class="lh-feat-code">loom.js=background   # default<br>loom.js=main</code>
          <a :href="withBase('/guide/start/modes')">Choosing a mode ›</a>
        </div>
        <div class="lh-feat-vis">
          <div class="lh-modes" aria-label="Illustration: a 30 ms JavaScript task on the main thread delays a frame; in background mode frames draw on time with older content.">
            <div class="lh-mode">
              <p class="lh-mode-name">Main thread</p>
              <div class="lh-lane"><em>Main</em><div class="lh-strip"><span class="draw">Draw</span><span class="js" style="flex: 3">JavaScript, 30 ms</span><span class="draw">Draw</span></div></div>
              <p class="lh-mode-note">Late frame. Touches wait, then the content is current.</p>
            </div>
            <div class="lh-mode loom">
              <p class="lh-mode-name">Background thread</p>
              <div class="lh-lane"><em>JS</em><div class="lh-strip"><span class="idle" style="flex: 1" /><span class="js" style="flex: 3">JavaScript, 30 ms</span><span class="idle" style="flex: 1" /></div></div>
              <div class="lh-lane"><em>Main</em><div class="lh-strip"><span class="draw">Draw</span><span class="draw">Draw</span><span class="draw">Draw</span><span class="draw">Draw</span><span class="draw">Draw</span></div></div>
              <p class="lh-mode-note">Late content. Frames draw on time, and the content catches up.</p>
            </div>
          </div>
        </div>
      </div>
      <div v-for="(f, i) in feats" :key="f.title" class="lh-feat" :class="{flip: i % 2 === 0}">
        <div class="lh-feat-text">
          <h2>{{ f.title }}</h2>
          <p>{{ f.line }}</p>
          <b class="lh-feat-stat">{{ f.stat }}</b>
          <a :href="withBase(f.href)">Read more ›</a>
        </div>
        <div class="lh-feat-vis">
          <div class="lh-compare">
            <template v-if="f.phones">
              <figure v-for="p in f.phones" :key="p.label" :class="{loom: p.loom}">
                <video class="lh-ph-tall lh-vid" :src="withBase(p.video)" :poster="withBase(p.poster)" autoplay loop muted playsinline />
                <figcaption>{{ p.label }} <i>{{ p.note }}</i></figcaption>
              </figure>
            </template>
            <template v-else>
              <figure>
                <video v-if="f.stockVideo" class="lh-ph-tall lh-vid" :src="withBase(f.stockVideo)" autoplay loop muted playsinline />
                <div v-else class="lh-ph lh-ph-tall"><span>VIDEO</span><small>{{ f.idea }}</small></div>
                <figcaption>Stock React Native <i>{{ f.stock }}</i></figcaption>
              </figure>
              <figure class="loom">
                <video v-if="f.loomVideo" class="lh-ph-tall lh-vid" :src="withBase(f.loomVideo)" autoplay loop muted playsinline />
                <div v-else class="lh-ph lh-ph-tall"><span>VIDEO</span><small>{{ f.idea }}</small></div>
                <figcaption>Loom <i>{{ f.loom }}</i></figcaption>
              </figure>
            </template>
          </div>
        </div>
      </div>
    </section>
    <section class="lh-drop">
      <h2>No code changes.</h2>
      <p class="lh-sub">Loom replaces the node tree, layout and mounting between React's commit and the native views. React, Hermes, Yoga and your libraries stay as they are.</p>
      <ol class="lh-steps3">
        <li><span>1</span><h3>Install</h3><code>npx expo install react-native-loom</code><p>Or <code>npx react-native-loom setup</code> in a bare app.</p></li>
        <li><span>2</span><h3>Rebuild</h3><code>npx expo run:android</code><p>About five minutes.</p></li>
        <li><span>3</span><h3>Run your app</h3><code>npm start</code><p>Same screens, same libraries.</p></li>
      </ol>
      <p class="lh-undo">Switch Loom off and the build is stock React Native again.</p>
    </section>
    <section class="lh-libs">
      <h2>Library support.</h2>
      <p class="lh-sub">Each library below has a tested version and a test screen in the docs.</p>
      <div class="lh-chips">
        <span v-for="l in libs" :key="l">{{ l }}</span>
      </div>
      <a class="lh-link" :href="withBase('/guide/compatibility/libraries')">Versions and test screens ›</a>
    </section>
    <section class="lh-more">
      <h2>What else Loom adds.</h2>
      <p class="lh-sub">Because Loom owns the renderer, lists, state, motion and a native canvas can work with it directly. Each one is off until you turn it on, and none are needed for the speed above.</p>
    </section>
    <section class="lh-demo">
      <div class="lh-tabs" role="tablist">
        <button
          v-for="(t, i) in tabs"
          :key="t.id"
          role="tab"
          :aria-selected="active === i"
          :class="{on: active === i}"
          @click="active = i">
          {{ t.id }}
        </button>
      </div>
      <div class="lh-window">
        <div class="lh-bar"><i /><i /><i /><span>{{ tabs[active].file }}</span></div>
        <pre><code v-html="highlight(tabs[active].code)" /></pre>
        <div class="lh-note">
          <p>{{ tabs[active].note }}</p>
          <a :href="withBase(tabs[active].href)">Read the guide ›</a>
        </div>
      </div>
    </section>
    <section class="lh-final">
      <div class="lh-grid lh-grid-up" aria-hidden="true" />
      <h2>Try it.</h2>
      <p>Setup takes about five minutes. Switch Loom off to go back to stock. MIT licensed.</p>
      <div class="lh-actions">
        <a class="lh-btn" :href="withBase('/guide/start/getting-started')">Get started</a>
        <a class="lh-btn lh-btn-line" href="https://github.com/streetwriters/Loom"><svg viewBox="0 0 16 16" width="17" height="17" aria-hidden="true"><path fill="currentColor" d="M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82.64-.18 1.32-.27 2-.27.68 0 1.36.09 2 .27 1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A8.013 8.013 0 0016 8c0-4.42-3.58-8-8-8z"/></svg>Star on GitHub</a>
      </div>
    </section>
  </div>
</template>
