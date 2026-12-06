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
    note: 'Rows are recycled and filled with the next item in native code. Scrolling runs no JavaScript.',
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
    note: 'Animates to the height the content needs, natively. No measuring, no animation library.',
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
    note: 'The UI thread computes the style every frame. Nothing runs in JavaScript while you scroll.',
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
    note: 'Drag, pinch and hover drive styles on the UI thread. No gesture library for the basics.',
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
    note: 'Shapes, gradients and glow drawn natively, then bent by a curl, ripple or swirl. The drag runs on the UI thread.',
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
    note: 'A second visit shows the last screen at once, then React takes it over.',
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
      <h1>The renderer React Native should have shipped with.</h1>
      <p class="lh-lede">
        A drop-in replacement for Fabric. Your app and its libraries run as they are, with less work
        in every commit. When you want more, opt into natively recycled lists, signals that update views
        without re-rendering, style transitions, and a native canvas with page curls and ripples.
      </p>
      <div class="lh-actions">
        <a class="lh-btn" :href="withBase('/guide/start/getting-started')">Get started</a>
        <a class="lh-btn lh-btn-line" href="https://github.com/streetwriters/Loom"><svg viewBox="0 0 16 16" width="17" height="17" aria-hidden="true"><path fill="currentColor" d="M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82.64-.18 1.32-.27 2-.27.68 0 1.36.09 2 .27 1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A8.013 8.013 0 0016 8c0-4.42-3.58-8-8-8z"/></svg>GitHub</a>
      </div>
      <button class="lh-install" @click="copy">
        <span class="lh-dollar">$</span><code>npm install react-native-loom</code>
        <span class="lh-copy">{{ copied ? 'Copied' : 'Copy' }}</span>
      </button>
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

    <section class="lh-frame">
      <p class="lh-kicker">One frame, two renderers</p>
      <h2>Less work between your tap and the pixels.</h2>
      <div class="lh-viz" aria-label="Illustration: Fabric creates each element with its own native call; Loom sends the whole commit in one.">
        <div class="lh-viz-head">
          <span class="lh-tap"><i :class="{on: t < 6}" />Tap</span>
          <span>Pixels on screen</span>
        </div>
        <div class="lh-axis">
          <div v-for="l in laid" :key="l.name" class="lh-row" :class="{loom: l.loom}">
            <span class="lh-row-name">{{ l.name }}</span>
            <div class="lh-track">
              <div
                v-for="st in l.steps"
                :key="st.name"
                class="lh-seg"
                :style="{left: st.from + '%', width: st.len + '%'}">
                <div class="lh-seg-fill" :style="{transform: `scaleX(${st.fill})`}" />
                <span class="lh-seg-name">{{ st.name }}</span>
                <div v-if="st.calls" class="lh-calls">
                  <b v-for="(on, i) in st.calls" :key="i" :class="{on}" />
                </div>
              </div>
              <span class="lh-done" :class="{on: l.done}" :style="{left: l.end + '%'}">
                <svg viewBox="0 0 16 16" width="12" height="12"><path d="M3 8.5l3 3 7-7" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" /></svg>
                {{ l.loom ? 'Drawn, time to spare' : 'Drawn' }}
              </span>
            </div>
          </div>
          <div class="lh-playhead" :style="{left: `calc(88px + (100% - 88px) * ${t / 100})`}" />
        </div>
        <div class="lh-legend">
          <span><b class="on" /> one native call</span>
          <span class="lh-legend-note">Illustration, not to scale</span>
        </div>
      </div>
      <p class="lh-frame-note">
        And for the hottest paths (a scrolling list, a bound value, a :pressed style, a scroll-driven
        header) JavaScript is skipped entirely. <a :href="withBase('/guide/rendering/js-renderer')">Why a new renderer ›</a>
      </p>
    </section>

    <section class="lh-pillars">
      <a class="lh-pillar" :href="withBase('/guide/rendering/js-renderer')">
        <span class="lh-num">01</span>
        <h3>Faster rendering</h3>
        <p>One native call per commit, folded static trees, and JavaScript on the main thread or its own.</p>
      </a>
      <a class="lh-pillar" :href="withBase('/guide/motion/style-transitions')">
        <span class="lh-num">02</span>
        <h3>Motion built in</h3>
        <p>Style transitions, view transitions, Animated on any view, styles driven by scroll, drag, pinch, hover and the keyboard, and a native canvas with paint and warp.</p>
      </a>
      <a class="lh-pillar" :href="withBase('/guide/layout/units-and-env')">
        <span class="lh-num">03</span>
        <h3>Styles that know the screen</h3>
        <p>vw, calc(), clamp(), env(), styles by available space, and synchronous text measurement.</p>
      </a>
      <a class="lh-pillar" :href="withBase('/guide/tools/performance-reporter')">
        <span class="lh-num">04</span>
        <h3>See every slow frame</h3>
        <p>A release-build reporter with frames by phase and JavaScript profiles you can open in DevTools.</p>
      </a>
    </section>

    <section class="lh-libs">
      <p class="lh-kicker">Drop-in</p>
      <h2>Verified with the libraries you already use.</h2>
      <div class="lh-chips">
        <span v-for="l in libs" :key="l">{{ l }}</span>
      </div>
      <a class="lh-link" :href="withBase('/guide/compatibility/libraries')">Versions and test screens ›</a>
    </section>

    <section class="lh-final">
      <div class="lh-grid lh-grid-up" aria-hidden="true" />
      <h2>Make it feel native.</h2>
      <p>Loom is open source under the MIT license. Read the code, file issues, and help shape it.</p>
      <div class="lh-actions">
        <a class="lh-btn" :href="withBase('/guide/start/getting-started')">Get started</a>
        <a class="lh-btn lh-btn-line" href="https://github.com/streetwriters/Loom"><svg viewBox="0 0 16 16" width="17" height="17" aria-hidden="true"><path fill="currentColor" d="M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82.64-.18 1.32-.27 2-.27.68 0 1.36.09 2 .27 1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A8.013 8.013 0 0016 8c0-4.42-3.58-8-8-8z"/></svg>Star on GitHub</a>
      </div>
    </section>
  </div>
</template>
