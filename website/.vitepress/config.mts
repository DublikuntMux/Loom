import {defineConfig} from 'vitepress';
import {sourceLinks} from './sourceLinks.mts';

// Served from https://ammarahm-ed.github.io/<repository>/ on GitHub Pages (docs.yml sets the base from the repository name); `/` for local dev and preview.
const base = process.env.LOOM_DOCS_BASE ?? '/';

export default defineConfig({
  base,
  title: 'Loom',
  description: 'A faster renderer for React Native: instant updates, unchanged libraries, and JavaScript on the thread you choose.',
  cleanUrls: true,
  markdown: {config: md => sourceLinks(md)},
  lastUpdated: true,
  head: [
    ['link', {rel: 'icon', type: 'image/png', href: `${base}favicon.png`}],
    ['meta', {property: 'og:image', content: `${base}social-preview.png`}],
    ['meta', {name: 'theme-color', content: '#61DAFB'}],
  ],
  themeConfig: {
    logo: '/logo.svg',
    siteTitle: 'Loom',
    nav: [
      {text: 'Guide', link: '/guide/what-is-loom'},
      {text: 'Reference', link: '/reference/configuration'},
      {text: 'Architecture', link: '/architecture/overview'},
      {text: 'Benchmarks', link: '/benchmarks'},
    ],
    sidebar: {
      '/guide/': [
        {
          text: 'Introduction',
          items: [
            {text: 'What is Loom?', link: '/guide/what-is-loom'},
            {text: 'Getting started', link: '/guide/getting-started'},
            {text: 'Installing in a bare app', link: '/guide/installation'},
            {text: 'Choosing a mode', link: '/guide/modes'},
          ],
        },
        {
          text: 'Loom JS renderer',
          collapsed: false,
          items: [
            {text: 'Why a new JS renderer', link: '/guide/js-renderer/'},
            {text: 'Turning it on', link: '/guide/js-renderer/setup'},
            {text: 'What stays the same', link: '/guide/js-renderer/same'},
            {text: 'Folding', link: '/guide/js-renderer/folding'},
            {text: 'Differences from Fabric', link: '/guide/js-renderer/differences'},
          ],
        },
        {
          text: 'Loom state',
          collapsed: false,
          items: [
            {text: 'Why Loom state', link: '/guide/signals/'},
            {text: 'Your first signal', link: '/guide/signals/first-signal'},
            {text: 'Reading values', link: '/guide/signals/reading'},
            {text: 'Derived values and effects', link: '/guide/signals/derived'},
            {text: 'Stores', link: '/guide/signals/stores'},
            {text: 'Components with Loom state', link: '/guide/signals/components'},
            {text: 'Patterns', link: '/guide/signals/patterns'},
            {text: 'Native updates', link: '/guide/signals/native'},
            {text: 'The compiler', link: '/guide/signals/compiler'},
            {text: 'Debugging', link: '/guide/signals/debugging'},
            {text: 'TypeScript', link: '/guide/signals/typescript'},
            {text: 'Migrating a screen', link: '/guide/signals/migrating'},
          ],
        },
        {
          text: 'LoomList',
          collapsed: false,
          items: [
            {text: 'Why LoomList', link: '/guide/loomlist/'},
            {text: 'Getting started', link: '/guide/loomlist/basics'},
            {text: 'Rows and state', link: '/guide/loomlist/rows'},
            {text: 'Layouts', link: '/guide/loomlist/layouts'},
            {text: 'Scrolling', link: '/guide/loomlist/scrolling'},
            {text: 'Reordering', link: '/guide/loomlist/reorder'},
            {text: 'Coming from FlatList', link: '/guide/loomlist/migrating'},
          ],
        },
        {
          text: 'First-screen snapshots',
          collapsed: false,
          items: [
            {text: 'Overview', link: '/guide/snapshots/'},
            {text: 'Setup', link: '/guide/snapshots/setup'},
            {text: 'LoomShell', link: '/guide/snapshots/loomshell'},
            {text: 'Bundled snapshots', link: '/guide/snapshots/bundled'},
            {text: 'Misses and mismatches', link: '/guide/snapshots/misses'},
            {text: 'Privacy and the lifecycle API', link: '/guide/snapshots/privacy'},
            {text: 'Splash screens', link: '/guide/snapshots/splash'},
            {text: 'Screens that open at once', link: '/guide/snapshots/screens'},
            {text: 'Debugging', link: '/guide/snapshots/debugging'},
          ],
        },
        {
          text: 'More guides',
          items: [
            {text: 'Instant updates', link: '/guide/instant-updates'},
            {text: 'Large updates and transitions', link: '/guide/transitions'},
            {text: 'Asynchronous text', link: '/guide/async-text'},
            {text: 'Performance reporter', link: '/guide/performance-reporter'},
            {text: 'Finding main-thread jank', link: '/guide/jank-reporter'},
            {text: 'Supported libraries', link: '/guide/compatibility'},
            {text: 'Animating style changes', link: '/guide/transition-style'},
            {text: 'Styles by available space', link: '/guide/layout-styles'},
            {text: 'Interaction states', link: '/guide/interaction-states'},
            {text: 'Scroll, pan and keyboard values', link: '/guide/native-sources'},
            {text: 'Viewport units, calc() and env()', link: '/guide/style-math'},
            {text: 'View transitions', link: '/guide/view-transitions'},
            {text: 'Measuring text', link: '/guide/measure-text'},
            {text: 'Animated', link: '/guide/animated'},
            {text: 'Reanimated', link: '/guide/reanimated'},
            {text: 'Supporting Loom in your library', link: '/guide/supporting-loom'},
            {text: 'Implementing a platform', link: '/guide/platforms'},
            {text: 'Upgrading React Native', link: '/guide/upgrading'},
            {text: 'Alpha limitations', link: '/guide/limitations'},
          ],
        },
      ],
      '/reference/': [
        {
          text: 'Reference',
          items: [
            {text: 'Configuration', link: '/reference/configuration'},
            {text: 'API reference', link: '/reference/api'},
            {text: 'CLI', link: '/reference/cli'},
            {text: 'Expo plugin options', link: '/reference/expo-plugin'},
          ],
        },
      ],
      '/architecture/': [
        {
          text: 'Architecture',
          items: [
            {text: 'Overview', link: '/architecture/overview'},
            {text: 'Overrides model', link: '/architecture/overrides'},
            {text: 'Maintaining Loom', link: '/architecture/maintaining'},
          ],
        },
        {
          text: 'Features',
          items: [
            {text: 'JS renderer', link: '/architecture/js-renderer'},
            {text: 'JS events', link: '/architecture/js-events'},
            {text: 'Snapshots', link: '/architecture/snapshots'},
            {text: 'Signals', link: '/architecture/signals'},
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