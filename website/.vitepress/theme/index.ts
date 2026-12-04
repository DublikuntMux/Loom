import DefaultTheme from 'vitepress/theme';
import type {Theme} from 'vitepress';
import LoomDiagram from './components/LoomDiagram.vue';
import FrameTimeline from './components/FrameTimeline.vue';
import LoomHome from './components/LoomHome.vue';
import PlatformTabs from './components/PlatformTabs.vue';
import './custom.css';

export default {
  extends: DefaultTheme,
  enhanceApp({app}) {
    app.component('LoomDiagram', LoomDiagram);
    app.component('FrameTimeline', FrameTimeline);
    app.component('LoomHome', LoomHome);
    app.component('PlatformTabs', PlatformTabs);
  },
} satisfies Theme;
