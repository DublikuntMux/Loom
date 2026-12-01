import {createNavigationContainerRef} from '@react-navigation/native';
import {arm, mark} from '../bench/probe';

// Every screen has a stable id (also its route name), lives in one tab's stack, and can be the
// first thing the app shows (`loombench://screen/<id>`).
export type TabName = 'FeedTab' | 'ChatsTab' | 'ShopTab' | 'NotesTab' | 'ProfileTab';

export const SCREEN_TAB: Record<string, TabName> = {
  home: 'FeedTab',
  'home-legend': 'FeedTab',
  'feed-detail': 'FeedTab',
  search: 'FeedTab',
  dashboard: 'FeedTab',
  media: 'FeedTab',
  chats: 'ChatsTab',
  'chat-thread': 'ChatsTab',
  shop: 'ShopTab',
  product: 'ShopTab',
  notes: 'NotesTab',
  editor: 'NotesTab',
  reader: 'NotesTab',
  sheets: 'NotesTab',
  inline: 'NotesTab',
  signals: 'NotesTab',
  profile: 'ProfileTab',
  settings: 'ProfileTab',
  calendar: 'ProfileTab',
  onboarding: 'ProfileTab',
  map: 'ProfileTab',
  'stress-mount': 'ProfileTab',
  commits: 'ProfileTab',
  'signals-cost': 'ProfileTab',
  reactive: 'ProfileTab',
  animated: 'ProfileTab',
  'anim-paint': 'ProfileTab',
  'anim-layout': 'ProfileTab',
  'commit-heavy': 'ProfileTab',
  'anim-reanimated': 'ProfileTab',
  'anim-loom-api': 'ProfileTab',
  'anim-text': 'ProfileTab',
  'input-format': 'ProfileTab',
  'input-format-signal': 'ProfileTab',
  'input-format-multiline': 'ProfileTab',
  'input-format-signal-multiline': 'ProfileTab',
  'input-upper': 'ProfileTab',
  'input-upper-multiline': 'ProfileTab',
  'input-upper-state': 'ProfileTab',
  'input-upper-state-multiline': 'ProfileTab',
  trackcost: 'ProfileTab',
  longlist: 'ProfileTab',
  'longlist-center': 'ProfileTab',
  'll-feed': 'ProfileTab',
  'll-chat': 'ProfileTab',
  'll-state-feed': 'ProfileTab',
  'll-state-chat': 'ProfileTab',
  'loomlist-chat': 'ProfileTab',
  'loomlist-feed': 'ProfileTab',
  'loomlist-feed-mixed': 'ProfileTab',
  'loomlist-feed-at': 'ProfileTab',
  'loomlist-grid': 'ProfileTab',
  'loomlist-masonry': 'ProfileTab',
  'loomlist-sections': 'ProfileTab',
  'loomlist-reorder': 'ProfileTab',
  'loomlist-carousels': 'ProfileTab',
  'loomlist-empty': 'ProfileTab',
  'loomlist-one': 'ProfileTab',
  'loomlist-100k': 'ProfileTab',
  'loomlist-selftest': 'ProfileTab',
  'loomlist-snap-items': 'ProfileTab',
  'loomlist-snap-interval': 'ProfileTab',
  'loomlist-snap-offsets': 'ProfileTab',
  'loomlist-inset': 'ProfileTab',
  'loomlist-refresh': 'ProfileTab',
  'loomlist-keyboard': 'ProfileTab',
  'loomlist-keyboard-persist': 'ProfileTab',
  'loomlist-feed-loom': 'ProfileTab',
  'loomlist-grid-loom': 'ProfileTab',
  'loomlist-masonry-loom': 'ProfileTab',
  'loomlist-chat-loom': 'ProfileTab',
  'loomlist-feed-legend': 'ProfileTab',
  'loomlist-feed-flash': 'ProfileTab',
  'loomlist-feed-flat': 'ProfileTab',
  'loomlist-check-feed': 'ProfileTab',
  'loomlist-check-chat': 'ProfileTab',
  'loomlist-chat-legend': 'ProfileTab',
  'loomlist-chat-flash': 'ProfileTab',
  'loomlist-chat-flat': 'ProfileTab',
  'loomlist-grid-flash': 'ProfileTab',
  'loomlist-masonry-flash': 'ProfileTab',
};

export const SCREEN_IDS = Object.keys(SCREEN_TAB);

/** The first screen of each tab's stack. */
export const TAB_ROOT: Record<TabName, string> = {
  FeedTab: 'home',
  ChatsTab: 'chats',
  ShopTab: 'shop',
  NotesTab: 'notes',
  ProfileTab: 'profile',
};

// Screens that need a route param to render (the id of the thing they show).
export const DEFAULT_PARAMS: Record<string, object> = {
  'feed-detail': {postId: 7},
  'chat-thread': {chatId: 3},
  product: {productId: 11},
};

export const navigationRef = createNavigationContainerRef<any>();

/** The navigation state with `id` as the initial route of its stack, inside its real parents. */
export function initialStateFor(id: string) {
  const tab = SCREEN_TAB[id] ?? 'FeedTab';
  const screenId = SCREEN_TAB[id] ? id : 'home';
  return {
    routes: [
      {
        name: 'Tabs',
        state: {
          index: 0,
          routes: [{name: tab, state: {index: 0, routes: [{name: screenId, params: DEFAULT_PARAMS[screenId]}]}}],
        },
      },
    ],
  };
}

/** Warm navigation to a screen: arms the probe, marks the start, then navigates. */
export function goToScreen(id: string, params?: object) {
  const tab = SCREEN_TAB[id];
  if (!tab || !navigationRef.isReady()) {
    return false;
  }
  arm(id);
  mark('nav_start', id);
  // `initial: false`: a tab opened for the first time keeps its own root screen under `id`, so
  // the stack can always go back to it (otherwise `id` becomes the stack's only screen).
  const isRoot = TAB_ROOT[tab] === id;
  navigationRef.navigate('Tabs', {
    screen: tab,
    params: {screen: id, params: params ?? DEFAULT_PARAMS[id], ...(isRoot ? {} : {initial: false})},
  });
  return true;
}
