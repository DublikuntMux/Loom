import {defineConfig} from 'vitepress';
import {sourceLinks} from './sourceLinks.mts';

// Served from https://streetwriters.github.io/<repository>/ on GitHub Pages (docs.yml sets the base from the repository name); `/` for local dev and preview.
const base = process.env.LOOM_DOCS_BASE ?? '/';

export default defineConfig({
  base,
  title: 'Loom',
  description: 'A faster renderer for React Native: instant updates, unchanged libraries, and JavaScript on the thread you choose.',
  cleanUrls: true,
  markdown: {config: md => sourceLinks(md)},
  lastUpdated: true,
  head: [
    ['link', {rel: 'preconnect', href: 'https://fonts.googleapis.com'}],
    ['link', {rel: 'preconnect', href: 'https://fonts.gstatic.com', crossorigin: ''}],
    ['link', {rel: 'stylesheet', href: 'https://fonts.googleapis.com/css2?family=Geist:wght@400..900&family=Geist+Mono:wght@400..700&display=swap'}],
    ['link', {rel: 'icon', type: 'image/png', href: `${base}favicon.png`}],
    ['meta', {property: 'og:image', content: `${base}social-preview.png`}],
    ['meta', {name: 'theme-color', content: '#61DAFB'}],
  ],
  themeConfig: {
    logo: '/logo.svg',
    siteTitle: 'Loom',
    nav: [
      {text: 'Docs', link: '/guide/start/what-is-loom'},
      {text: 'API Reference', link: '/reference/configuration'},
      {text: 'Architecture', link: '/architecture/overview'},
      {text: 'Benchmarks', link: '/benchmarks'},
    ],
    socialLinks: [{icon: 'github', link: 'https://github.com/streetwriters/Loom'}],
    sidebar: {
      '/guide/': [
        {
          text: 'Start',
          items: [
            {text: 'What is Loom?', link: '/guide/start/what-is-loom'},
            {text: 'What Loom can do', link: '/guide/start/capabilities'},
            {text: 'Getting started', link: '/guide/start/getting-started'},
            {text: 'Choosing a mode', link: '/guide/start/modes'},
          ],
        },
        {
          text: 'Faster rendering',
          items: [
            {text: 'The Loom JS renderer', link: '/guide/rendering/js-renderer'},
            {text: 'Turning it on', link: '/guide/rendering/setup'},
            {text: 'What stays the same', link: '/guide/rendering/what-stays-the-same'},
            {text: 'Folding', link: '/guide/rendering/folding'},
            {text: 'Differences from Fabric', link: '/guide/rendering/differences'},
            {text: 'Instant updates', link: '/guide/rendering/instant-updates'},
            {text: 'Large updates', link: '/guide/rendering/large-updates'},
            {text: 'Asynchronous text', link: '/guide/rendering/async-text'},
          ],
        },
        {
          text: 'State',
          items: [
            {text: 'Why Loom state', link: '/guide/state/'},
            {text: 'Your first signal', link: '/guide/state/first-signal'},
            {text: 'Reading values', link: '/guide/state/reading'},
            {text: 'Derived values and effects', link: '/guide/state/derived'},
            {text: 'Stores', link: '/guide/state/stores'},
            {text: 'Components with Loom state', link: '/guide/state/components'},
            {text: 'Patterns', link: '/guide/state/patterns'},
            {text: 'Native updates', link: '/guide/state/native'},
            {text: 'The compiler', link: '/guide/state/compiler'},
            {text: 'Debugging', link: '/guide/state/debugging'},
            {text: 'TypeScript', link: '/guide/state/typescript'},
            {text: 'Migrating a screen', link: '/guide/state/migrating'},
          ],
        },
        {
          text: 'Lists',
          items: [
            {text: 'Why LoomList', link: '/guide/lists/'},
            {text: 'Getting started', link: '/guide/lists/basics'},
            {text: 'Rows and state', link: '/guide/lists/rows'},
            {text: 'Layouts', link: '/guide/lists/layouts'},
            {text: 'Scrolling', link: '/guide/lists/scrolling'},
            {text: 'Reordering', link: '/guide/lists/reorder'},
            {text: 'Coming from FlatList', link: '/guide/lists/from-flatlist'},
          ],
        },
        {
          text: 'Animation and motion',
          items: [
            {text: 'Animating style changes', link: '/guide/motion/style-transitions'},
            {text: 'View transitions', link: '/guide/motion/view-transitions'},
            {text: 'LayoutAnimation', link: '/guide/motion/layout-animation'},
            {text: 'Scroll, gesture, pointer and keyboard values', link: '/guide/motion/native-values'},
            {text: 'Interaction states', link: '/guide/motion/interaction-states'},
            {text: 'Animated', link: '/guide/motion/animated'},
            {text: 'Reanimated', link: '/guide/motion/reanimated'},
          ],
        },
        {
          text: 'Paint and warp',
          items: [
            {text: 'Drawing with paint', link: '/guide/motion/paint'},
            {text: 'Shapes and text', link: '/guide/motion/paint-shapes'},
            {text: 'Colors, gradients and shadows', link: '/guide/motion/paint-style'},
            {text: 'Making paint move', link: '/guide/motion/paint-interaction'},
            {text: '3D effects', link: '/guide/motion/paint-3d'},
            {text: 'SVG', link: '/guide/motion/paint-svg'},
            {text: 'Paint: good to know', link: '/guide/motion/paint-more'},
            {text: 'Warping views', link: '/guide/motion/warp'},
          ],
        },
        {
          text: 'Layout and styling',
          items: [
            {text: 'Styles by available space', link: '/guide/layout/available-space'},
            {text: 'Viewport units, calc() and env()', link: '/guide/layout/units-and-env'},
            {text: 'Measuring text', link: '/guide/layout/measure-text'},
          ],
        },
        {
          text: 'Startup',
          items: [
            {text: 'First-screen snapshots', link: '/guide/startup/'},
            {text: 'Setup', link: '/guide/startup/setup'},
            {text: 'LoomShell', link: '/guide/startup/loomshell'},
            {text: 'Bundled snapshots', link: '/guide/startup/bundled'},
            {text: 'Splash screens', link: '/guide/startup/splash'},
            {text: 'Screens that open at once', link: '/guide/startup/screens'},
            {text: 'Misses and mismatches', link: '/guide/startup/misses'},
            {text: 'Privacy and the lifecycle API', link: '/guide/startup/privacy'},
            {text: 'Debugging', link: '/guide/startup/debugging'},
          ],
        },
        {
          text: 'Performance tools',
          items: [
            {text: 'Performance reporter', link: '/guide/tools/performance-reporter'},
            {text: 'Finding main-thread jank', link: '/guide/tools/jank-reporter'},
          ],
        },
        {
          text: 'Compatibility',
          items: [
            {text: 'Supported libraries', link: '/guide/compatibility/libraries'},
          ],
        },
        {
          text: 'For library authors',
          items: [
            {text: 'Supporting Loom in your library', link: '/guide/libraries/'},
            {text: 'Wrapping View and Text', link: '/guide/libraries/wrapping-view-text'},
            {text: 'How Loom differs from Fabric', link: '/guide/libraries/how-loom-works'},
            {text: 'Detect Loom and build', link: '/guide/libraries/setup'},
            {text: 'Reading and writing nodes', link: '/guide/libraries/nodes'},
            {text: 'Typed props', link: '/guide/libraries/typed-props'},
            {text: 'Animating from C++', link: '/guide/libraries/animating'},
            {text: 'Native values', link: '/guide/libraries/native-values'},
            {text: 'Adding props and style keys', link: '/guide/libraries/extending'},
            {text: 'Threads', link: '/guide/libraries/threads'},
            {text: 'What keeps working', link: '/guide/libraries/fallback'},
            {text: 'Testing and versioning', link: '/guide/libraries/testing'},
          ],
        },
      ],
      '/reference/': [
        {
          text: 'Build and setup',
          items: [
            {text: 'Configuration', link: '/reference/configuration'},
            {text: 'Babel and Metro', link: '/reference/build-tools'},
            {text: 'CLI', link: '/reference/cli'},
            {text: 'Expo plugin', link: '/reference/expo-plugin'},
          ],
        },
        {
          text: 'Runtime API',
          items: [
            {text: 'Settings and build info', link: '/reference/settings'},
            {text: 'State', link: '/reference/state'},
            {text: 'LoomList', link: '/reference/loomlist'},
            {text: 'Motion', link: '/reference/motion'},
            {text: 'Native values', link: '/reference/native-values'},
            {text: 'Layout and text', link: '/reference/layout'},
            {text: 'Startup', link: '/reference/startup'},
            {text: 'Performance and devtools', link: '/reference/tools'},
          ],
        },
      ],
      '/architecture/': [
        {
          text: 'Architecture',
          items: [
            {text: 'Overview', link: '/architecture/overview'},
            {text: 'Overrides model', link: '/architecture/overrides'},
            {text: 'Upgrading React Native', link: '/architecture/upgrading'},
            {text: 'Implementing a platform', link: '/architecture/platforms'},
          ],
        },
        {
          text: 'Features',
          items: [
            {text: 'JS renderer', link: '/architecture/js-renderer'},
            {text: 'JS events', link: '/architecture/js-events'},
            {text: 'Building a renderer', link: '/architecture/renderers'},
            {text: 'Snapshots', link: '/architecture/snapshots'},
            {text: 'Signals', link: '/architecture/signals'},
            {text: 'LoomList', link: '/architecture/lists'},
            {text: 'Native sources', link: '/architecture/native-sources'},
            {text: 'Paint and warp', link: '/architecture/paint'},
            {text: 'Transitions', link: '/architecture/transitions'},
            {text: 'State and conditional styles', link: '/architecture/styles'},
            {text: 'Text', link: '/architecture/text'},
            {text: 'Frame monitoring', link: '/architecture/performance'},
          ],
        },
      ],
    },
    search: {provider: 'local'},
    footer: {
      message: 'Released under the MIT License.',
      copyright: 'Loom is not affiliated with Meta. React Native is a trademark of Meta Platforms, Inc.',
    },
  },
});