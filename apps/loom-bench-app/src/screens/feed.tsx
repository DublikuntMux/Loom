import React, {useCallback, useEffect, useMemo, useRef} from 'react';
import {FlatList, RefreshControl, StyleSheet, View} from 'react-native';
import {FlashList, type FlashListRef} from '@shopify/flash-list';
import {LegendList, type LegendListRef} from '@legendapp/list/react-native';
import {useInfiniteQuery, useQuery} from '@tanstack/react-query';
import {useHeaderHeight} from '@react-navigation/elements';
import {useNavigation, useRoute} from '@react-navigation/native';
import Markdown from 'react-native-markdown-display';
import {api, type Comment, type Page, type Post} from '../api';
import {PostCard} from '../components/PostCard';
import {Avatar, Body, ErrorScreen, ReadyMark, Screen, Sub, Title, useReadyAfter} from '../components/common';
import {emit} from '../bench/events';
import {registerController} from '../bench/bridge';
import {useTheme} from '../theme';
import {useSheets} from './sheets';

// The first viewport: with 12-pt cards and 512 px images, three cards fill a phone screen.
const READY_ROWS = 3;

function useFeed() {
  const q = useInfiniteQuery({
    queryKey: ['feed'],
    initialPageParam: '0',
    queryFn: ({pageParam}) => api<Page<Post>>(`/feed?limit=20&cursor=${pageParam}`),
    getNextPageParam: last => last.nextCursor,
  });
  const posts = useMemo(() => q.data?.pages.flatMap(p => p.items) ?? [], [q.data]);
  const pages = q.data?.pages.length ?? 0;
  useEffect(() => {
    if (pages) {
      emit(`page:${pages}`);
    }
  }, [pages]);
  return {q, posts};
}

// Fetches pages of 100 until `count` posts are loaded (the feed suite's jump to item 1,500).
async function loadTo(q: ReturnType<typeof useFeed>['q'], count: number) {
  for (let i = 0; i < 200; i++) {
    const loaded = (q.data?.pages.flatMap(p => p.items).length ?? 0);
    if (loaded >= count) {
      return;
    }
    const r = await q.fetchNextPage();
    if ((r.data?.pages.flatMap(p => p.items).length ?? 0) >= count) {
      return;
    }
  }
}

export function Home() {
  const {q, posts} = useFeed();
  const nav = useNavigation<any>();
  const headerHeight = useHeaderHeight();
  const {openPostSheet} = useSheets();
  const listRef = useRef<FlashListRef<Post>>(null);
  const hit = useReadyAfter('home', READY_ROWS * 2, posts.length >= READY_ROWS);

  useEffect(
    () =>
      registerController('feed', {
        scrollToIndex: async (index: number) => {
          await loadTo(q, index + 1);
          const t = Date.now();
          listRef.current?.scrollToIndex({index, animated: false});
          return Date.now() - t;
        },
        scrollToTop: () => listRef.current?.scrollToOffset({offset: 0, animated: false}),
        refresh: () => q.refetch(),
      }),
    [q],
  );

  const renderItem = useCallback(
    ({item, index}: {item: Post; index: number}) => (
      <PostCard
        post={item}
        animateIn={index >= 20}
        onOpen={p => nav.navigate('feed-detail', {postId: p.id})}
        onLongPress={p => openPostSheet(p)}
        onImageLoaded={index < READY_ROWS ? hit : undefined}
        onRowLayout={index < READY_ROWS ? hit : undefined}
      />
    ),
    [nav, openPostSheet, hit],
  );

  if (q.isError) {
    return <ErrorScreen message={String(q.error)} onRetry={() => q.refetch()} />;
  }
  return (
    <Screen>
      <FlashList
        ref={listRef}
        testID="feed-list"
        data={posts}
        renderItem={renderItem}
        keyExtractor={p => String(p.id)}
        getItemType={p => (p.video ? 'video' : p.images.length ? `img${Math.min(p.images.length, 2)}` : p.link ? 'link' : 'text')}
        onEndReached={() => q.hasNextPage && !q.isFetchingNextPage && q.fetchNextPage()}
        onEndReachedThreshold={1.5}
        contentContainerStyle={{paddingTop: 8}}
        contentInsetAdjustmentBehavior="automatic"
        refreshControl={<RefreshControl refreshing={q.isRefetching && !q.isFetchingNextPage} onRefresh={() => {
          q.refetch();
        }} progressViewOffset={headerHeight} />}
      />
      <ReadyMark id="home" />
    </Screen>
  );
}

export function HomeLegend() {
  const {q, posts} = useFeed();
  const nav = useNavigation<any>();
  const {openPostSheet} = useSheets();
  const listRef = useRef<LegendListRef>(null);
  const hit = useReadyAfter('home-legend', READY_ROWS * 2, posts.length >= READY_ROWS);
  useEffect(
    () =>
      registerController('feed-legend', {
        scrollToIndex: async (index: number) => {
          await loadTo(q, index + 1);
          listRef.current?.scrollToIndex({index, animated: false});
        },
        scrollToTop: () => listRef.current?.scrollToOffset({offset: 0, animated: false}),
      }),
    [q],
  );
  if (q.isError) {
    return <ErrorScreen message={String(q.error)} onRetry={() => q.refetch()} />;
  }
  return (
    <Screen>
      <LegendList
        ref={listRef}
        testID="feed-list"
        data={posts}
        estimatedItemSize={260}
        recycleItems
        keyExtractor={p => String(p.id)}
        renderItem={({item, index}) => (
          <PostCard
            post={item}
            onOpen={p => nav.navigate('feed-detail', {postId: p.id})}
            onLongPress={p => openPostSheet(p)}
            onImageLoaded={index < READY_ROWS ? hit : undefined}
            onRowLayout={index < READY_ROWS ? hit : undefined}
          />
        )}
        onEndReached={() => q.hasNextPage && !q.isFetchingNextPage && q.fetchNextPage()}
        onEndReachedThreshold={1.5}
        contentContainerStyle={{paddingTop: 8}}
      />
      <ReadyMark id="home-legend" />
    </Screen>
  );
}

function CommentRow({c, onLayout}: {c: Comment; onLayout?: () => void}) {
  const {colors} = useTheme();
  return (
    <View onLayout={onLayout} style={[styles.comment, {marginLeft: c.depth * 14, borderLeftColor: colors.border}]}>
      <View style={styles.commentHead}>
        <Avatar url={c.author.avatar} size={24} />
        <Title style={{fontSize: 13, marginLeft: 6}}>{c.author.name}</Title>
      </View>
      <Body>{c.text}</Body>
      <Sub>{c.likes} likes</Sub>
    </View>
  );
}

export function FeedDetail() {
  const route = useRoute<any>();
  const postId: number = route.params?.postId ?? 7;
  const post = useQuery({queryKey: ['post', postId], queryFn: () => api<Post>(`/posts/${postId}`)});
  const comments = useQuery({queryKey: ['comments', postId], queryFn: () => api<{items: Comment[]}>(`/posts/${postId}/comments`)});
  const {colors} = useTheme();
  const hit = useReadyAfter('feed-detail', 12, !!post.data && !!comments.data);
  if (post.isError || comments.isError) {
    return <ErrorScreen message={String(post.error ?? comments.error)} />;
  }
  const items = comments.data?.items ?? [];
  return (
    <Screen>
      <FlatList
        testID="comments-list"
        data={items}
        keyExtractor={c => String(c.id)}
        initialNumToRender={20}
        ListHeaderComponent={
          post.data ? (
            <View style={{padding: 12}} onLayout={hit}>
              <View style={styles.commentHead}>
                <Avatar url={post.data.author.avatar} size={44} />
                <View style={{marginLeft: 10}}>
                  <Title>{post.data.author.name}</Title>
                  <Sub>{post.data.author.handle}</Sub>
                </View>
              </View>
              <Markdown style={{body: {color: colors.text, fontSize: 16, lineHeight: 23}}}>
                {`**${post.data.author.name}** wrote:\n\n${post.data.text}\n\n> ${post.data.commentCount} comments`}
              </Markdown>
            </View>
          ) : undefined
        }
        renderItem={({item, index}) => <CommentRow c={item} onLayout={index < 11 ? hit : undefined} />}
      />
      <ReadyMark id="feed-detail" />
    </Screen>
  );
}

const styles = StyleSheet.create({
  comment: {paddingVertical: 8, paddingHorizontal: 12, borderLeftWidth: 2, marginVertical: 2},
  commentHead: {flexDirection: 'row', alignItems: 'center', marginBottom: 4},
});
