import React, {useState} from 'react';
import {FlatList, Pressable, StyleSheet, Text, View} from 'react-native';
import {createDrawerNavigator, type DrawerContentComponentProps} from '@react-navigation/drawer';
import {createBottomTabNavigator} from '@react-navigation/bottom-tabs';
import {createNativeStackNavigator} from '@react-navigation/native-stack';
import {DrawerActions} from '@react-navigation/native';
import Animated, {useAnimatedStyle, useSharedValue, withTiming} from 'react-native-reanimated';
import {PulseDot, Separator, Sub, Title} from '../components/common';
import {goToScreen, navigationRef, SCREEN_IDS} from './registry';
import {useSession} from '../store';
import {useTheme} from '../theme';
import {Home, HomeLegend, FeedDetail} from '../screens/feed';
import {Chats, ChatThread} from '../screens/chats';
import {Shop, ProductScreen} from '../screens/shop';
import {Search} from '../screens/search';
import {Notes, Editor, Reader} from '../screens/notes';
import {InlineViews} from '../screens/inline';
import {SignalsScreen} from '../screens/signals';
import {Sheets} from '../screens/sheets';
import {Dashboard, Calendar} from '../screens/dashboard';
import {Settings, Profile} from '../screens/settings';
import {CommitsScreen} from '../screens/commits';
import {SignalsCostScreen} from '../screens/signalsCost';
import {ReactiveScreen} from '../screens/reactive';
import {AnimatedCheckScreen} from '../screens/animatedCheck';
import {AnimLayoutScreen, AnimPaintScreen} from '../screens/animStress';
import {CommitHeavyScreen} from '../screens/commitHeavy';
import {AnimReanimatedScreen} from '../screens/animReanimated';
import {AnimLoomApiScreen, AnimTextScreen} from '../screens/animLoomApi';
import {InputFormatScreen, InputFormatSignalScreen, InputFormatMultilineScreen, InputFormatSignalMultilineScreen, InputUpperSingleScreen, InputUpperMultilineScreen, InputUpperStateSingleScreen, InputUpperStateMultilineScreen} from '../screens/inputFormat';
import {TrackCostScreen} from '../screens/trackcost';
import {LongList} from '../screens/longlist';
import {LLBenchChat, LLBenchFeed} from '../screens/llbench';
import {LLStateChat, LLStateFeed} from '../screens/llstate';
import {
  LoomList100K,
  LoomListCarousels,
  LoomListChat,
  LoomListCheckChat,
  LoomListGridFlash,
  LoomListMasonryFlash,
  LoomListChatFlash,
  LoomListChatFlat,
  LoomListChatLegend,
  LoomListCheckFeed,
  LoomListEmpty,
  LoomListFeed,
  LoomListFeedFlat,
  LoomListFeedFlash,
  LoomListFeedInitial,
  LoomListFeedLegend, LoomListFeedLoom, LoomListChatLoom, LoomListGridLoom, LoomListMasonryLoom,
  LoomListFeedMixed,
  LoomListGrid,
  LoomListMasonry,
  LoomListOne,
  LoomListReorder,
  LoomListSections,
  LoomListSelfTest,
  LoomListSnapItems,
  LoomListSnapInterval,
  LoomListSnapOffsets,
  LoomListInset,
  LoomListRefresh,
  LoomListKeyboard,
  LoomListKeyboardPersist,
} from '../screens/loomlist';
import {Media, Onboarding, OnboardingDetail, MapScreen, StressMount, StressTarget} from '../screens/media';

function HeaderLeft() {
  const {colors} = useTheme();
  return (
    <Pressable testID="menu" hitSlop={10} onPress={() => navigationRef.dispatch(DrawerActions.openDrawer())} style={{paddingRight: 12}}>
      <Text style={{color: colors.text, fontSize: 22}}>☰</Text>
    </Pressable>
  );
}

function HeaderRight() {
  const {colors, dark} = useTheme();
  const setTheme = useSession(s => s.setTheme);
  return (
    <View style={{flexDirection: 'row', alignItems: 'center', gap: 14}}>
      <PulseDot color={colors.accent} />
      <Pressable testID="theme-toggle" hitSlop={10} onPress={() => setTheme(dark ? 'light' : 'dark')}>
        <Text style={{fontSize: 20}}>{dark ? '☀️' : '🌙'}</Text>
      </Pressable>
    </View>
  );
}

const Stack = createNativeStackNavigator();
function useStackOptions() {
  const {colors} = useTheme();
  // The drawer button only on a stack's first screen: a screen pushed on top of it (from the
  // drawer, a list or a link) keeps the native back button, so the tab can always return to its root.
  // (`canGoBack()` would also count the tab and drawer history, so it is not used here.)
  return ({route, navigation}: {route: {key: string}; navigation: {getState: () => {routes: {key: string}[]}}}) => ({
    headerStyle: {backgroundColor: colors.card},
    headerTintColor: colors.text,
    headerLeft: navigation.getState().routes[0]?.key === route.key ? () => <HeaderLeft /> : undefined,
    headerRight: () => <HeaderRight />,
    contentStyle: {backgroundColor: colors.bg},
  });
}

const TITLES: Record<string, string> = {
  home: 'Feed',
  'home-legend': 'Feed (Legend)',
  'feed-detail': 'Post',
  'chat-thread': 'Chat',
  'stress-mount': 'Stress',
  'stress-target': '3,000 views',
  'onboarding-detail': 'Done',
  inline: 'Inline views',
};

function makeStack(screens: [string, React.ComponentType<any>][]) {
  return function StackNav() {
    const options = useStackOptions();
    return (
      <Stack.Navigator screenOptions={options}>
        {screens.map(([name, component]) => (
          <Stack.Screen key={name} name={name} component={component} options={{title: TITLES[name] ?? name[0].toUpperCase() + name.slice(1)}} />
        ))}
      </Stack.Navigator>
    );
  };
}

const FeedStack = makeStack([['home', Home], ['home-legend', HomeLegend], ['feed-detail', FeedDetail], ['search', Search], ['dashboard', Dashboard], ['media', Media]]);
const ChatsStack = makeStack([['chats', Chats], ['chat-thread', ChatThread]]);
const ShopStack = makeStack([['shop', Shop], ['product', ProductScreen]]);
const NotesStack = makeStack([['notes', Notes], ['editor', Editor], ['reader', Reader], ['sheets', Sheets], ['inline', InlineViews], ['signals', SignalsScreen]]);
const ProfileStack = makeStack([
  ['profile', Profile],
  ['settings', Settings],
  ['calendar', Calendar],
  ['onboarding', Onboarding],
  ['onboarding-detail', OnboardingDetail],
  ['map', MapScreen],
  ['stress-mount', StressMount],
  ['commits', CommitsScreen],
  ['signals-cost', SignalsCostScreen],
  ['reactive', ReactiveScreen],
  ['animated', AnimatedCheckScreen],
  ['anim-paint', AnimPaintScreen],
  ['anim-layout', AnimLayoutScreen],
  ['commit-heavy', CommitHeavyScreen],
  ['anim-reanimated', AnimReanimatedScreen],
  ['anim-loom-api', AnimLoomApiScreen],
  ['anim-text', AnimTextScreen],
  ['input-format', InputFormatScreen],
  ['input-format-signal', InputFormatSignalScreen],
  ['input-format-multiline', InputFormatMultilineScreen],
  ['input-format-signal-multiline', InputFormatSignalMultilineScreen],
  ['input-upper', InputUpperSingleScreen],
  ['input-upper-multiline', InputUpperMultilineScreen],
  ['input-upper-state', InputUpperStateSingleScreen],
  ['input-upper-state-multiline', InputUpperStateMultilineScreen],
  ['trackcost', TrackCostScreen],
  ['ll-feed', LLBenchFeed],
  ['ll-chat', LLBenchChat],
  ['ll-state-feed', LLStateFeed],
  ['ll-state-chat', LLStateChat],
  ['longlist', LongList],
  ['longlist-center', LongList],
  ['loomlist-chat', LoomListChat],
  ['loomlist-feed', LoomListFeed],
  ['loomlist-feed-mixed', LoomListFeedMixed],
  ['loomlist-feed-at', LoomListFeedInitial],
  ['loomlist-grid', LoomListGrid],
  ['loomlist-masonry', LoomListMasonry],
  ['loomlist-sections', LoomListSections],
  ['loomlist-reorder', LoomListReorder],
  ['loomlist-carousels', LoomListCarousels],
  ['loomlist-empty', LoomListEmpty],
  ['loomlist-one', LoomListOne],
  ['loomlist-100k', LoomList100K],
  ['loomlist-selftest', LoomListSelfTest],
  ['loomlist-snap-items', LoomListSnapItems],
  ['loomlist-snap-interval', LoomListSnapInterval],
  ['loomlist-snap-offsets', LoomListSnapOffsets],
  ['loomlist-inset', LoomListInset],
  ['loomlist-refresh', LoomListRefresh],
  ['loomlist-keyboard', LoomListKeyboard],
  ['loomlist-keyboard-persist', LoomListKeyboardPersist],
  ['loomlist-feed-loom', LoomListFeedLoom],
  ['loomlist-grid-loom', LoomListGridLoom],
  ['loomlist-masonry-loom', LoomListMasonryLoom],
  ['loomlist-chat-loom', LoomListChatLoom],
  ['loomlist-feed-legend', LoomListFeedLegend],
  ['loomlist-feed-flash', LoomListFeedFlash],
  ['loomlist-feed-flat', LoomListFeedFlat],
  ['loomlist-check-feed', LoomListCheckFeed],
  ['loomlist-check-chat', LoomListCheckChat],
  ['loomlist-chat-legend', LoomListChatLegend],
  ['loomlist-chat-flash', LoomListChatFlash],
  ['loomlist-chat-flat', LoomListChatFlat],
  ['loomlist-grid-flash', LoomListGridFlash],
  ['loomlist-masonry-flash', LoomListMasonryFlash],
  ['stress-target', StressTarget],
]);

const Tab = createBottomTabNavigator();
function Tabs() {
  const {colors} = useTheme();
  const icon = (e: string) => () => <Text style={{fontSize: 20}}>{e}</Text>;
  return (
    <Tab.Navigator screenOptions={{headerShown: false, tabBarStyle: {backgroundColor: colors.card}, tabBarActiveTintColor: colors.primary, lazy: true}}>
      <Tab.Screen name="FeedTab" component={FeedStack} options={{title: 'Feed', tabBarIcon: icon('🏠'), tabBarButtonTestID: 'tab-feed'}} />
      <Tab.Screen name="ChatsTab" component={ChatsStack} options={{title: 'Chats', tabBarIcon: icon('💬'), tabBarButtonTestID: 'tab-chats'}} />
      <Tab.Screen name="ShopTab" component={ShopStack} options={{title: 'Shop', tabBarIcon: icon('🛍️'), tabBarButtonTestID: 'tab-shop'}} />
      <Tab.Screen name="NotesTab" component={NotesStack} options={{title: 'Notes', tabBarIcon: icon('📝'), tabBarButtonTestID: 'tab-notes'}} />
      <Tab.Screen name="ProfileTab" component={ProfileStack} options={{title: 'Profile', tabBarIcon: icon('👤'), tabBarButtonTestID: 'tab-profile'}} />
    </Tab.Navigator>
  );
}

// ---- the sidebar: three panes, the hidden ones `display: none` (the Notesnook sidebar pattern) -----

const PANES = ['Screens', 'Notebooks', 'Tags'];
const NOTEBOOKS = Array.from({length: 120}, (_, i) => ({id: String(i), title: `Notebook ${i + 1}`}));
const TAGS = Array.from({length: 150}, (_, i) => ({id: String(i), title: `#tag-${i + 1}`}));

function Sidebar({navigation}: DrawerContentComponentProps) {
  const {colors} = useTheme();
  const [pane, setPane] = useState(0);
  const [width, setWidth] = useState(0);
  const x = useSharedValue(0);
  const bar = useAnimatedStyle(() => ({transform: [{translateX: (x.value * width) / PANES.length}]}));
  const select = (i: number) => {
    setPane(i);
    x.value = withTiming(i, {duration: 160});
  };
  const row = ({item}: {item: {id: string; title: string}}) => (
    <View style={styles.sideRow}>
      <Text style={{color: colors.text}}>{item.title}</Text>
    </View>
  );
  return (
    <View style={{flex: 1, backgroundColor: colors.card, paddingTop: 48}}>
      <Title style={{padding: 16, fontSize: 22}}>Loom Bench</Title>
      <View style={styles.sideTabs} onLayout={e => setWidth(e.nativeEvent.layout.width)}>
        {PANES.map((p, i) => (
          <Pressable key={p} testID={`side-tab-${i}`} onPress={() => select(i)} style={styles.sideTab}>
            <Text style={{color: pane === i ? colors.primary : colors.sub, fontWeight: '600'}}>{p}</Text>
          </Pressable>
        ))}
        <Animated.View style={[styles.sideIndicator, {width: width / PANES.length, backgroundColor: colors.primary}, bar]} />
      </View>
      <View style={[{flex: 1}, pane !== 0 && {display: 'none'}]}>
        <FlatList
          data={SCREEN_IDS}
          keyExtractor={id => id}
          ItemSeparatorComponent={Separator}
          renderItem={({item}) => (
            <Pressable
              testID={`drawer-link-${item}`}
              style={styles.sideRow}
              onPress={() => {
                goToScreen(item);
                navigation.closeDrawer();
              }}>
              <Text style={{color: colors.text, fontSize: 16}}>{item}</Text>
            </Pressable>
          )}
        />
      </View>
      <View style={[{flex: 1}, pane !== 1 && {display: 'none'}]}>
        <FlatList data={NOTEBOOKS} keyExtractor={n => n.id} renderItem={row} />
      </View>
      <View style={[{flex: 1}, pane !== 2 && {display: 'none'}]}>
        <FlatList data={TAGS} keyExtractor={n => n.id} renderItem={row} ListFooterComponent={<Sub style={{padding: 12}}>{TAGS.length} tags</Sub>} />
      </View>
    </View>
  );
}

const Drawer = createDrawerNavigator();
export function RootNavigator() {
  return (
    <Drawer.Navigator drawerContent={p => <Sidebar {...p} />} screenOptions={{headerShown: false, drawerType: 'front', swipeEdgeWidth: 40}}>
      <Drawer.Screen name="Tabs" component={Tabs} />
    </Drawer.Navigator>
  );
}

const styles = StyleSheet.create({
  sideTabs: {flexDirection: 'row'},
  sideTab: {flex: 1, alignItems: 'center', paddingVertical: 10},
  sideIndicator: {position: 'absolute', bottom: 0, height: 2},
  sideRow: {paddingHorizontal: 16, paddingVertical: 12},
});
