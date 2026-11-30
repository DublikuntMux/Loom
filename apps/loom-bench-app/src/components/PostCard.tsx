import React, {memo, useCallback} from 'react';
import {Pressable, StyleSheet, Text, View} from 'react-native';
import {GestureDetector, useLongPressGesture} from 'react-native-gesture-handler';
import Animated, {FadeIn, useAnimatedStyle, useSharedValue, withSequence, withSpring} from 'react-native-reanimated';
import LinearGradient from 'react-native-linear-gradient';
import {api, type Post} from '../api';
import {useTheme} from '../theme';
import {Avatar, Body, RemoteImage, Sub, Title, formatCount, timeAgo} from './common';
import {useApp} from '../store';

// Image grid: one wide image, a 2x1, or a 2x2 mosaic, at sizes a feed would request.
function ImageGrid({post, onLoaded}: {post: Post; onLoaded?: () => void}) {
  const imgs = post.images;
  if (imgs.length === 0) {
    return null;
  }
  if (imgs.length === 1) {
    return <RemoteImage url={imgs[0].url} size={512} ratio={imgs[0].ratio} style={[styles.single, {aspectRatio: imgs[0].ratio}]} onLoaded={onLoaded} />;
  }
  return (
    <View style={styles.grid}>
      {imgs.map((im, i) => (
        <RemoteImage key={im.id} url={im.url} size={256} ratio={1} style={styles.cell} onLoaded={i === 0 ? onLoaded : undefined} />
      ))}
    </View>
  );
}

export const PostCard = memo(function PostCard({
  post,
  onOpen,
  onLongPress,
  onImageLoaded,
  onRowLayout,
  animateIn,
}: {
  post: Post;
  onOpen?: (p: Post) => void;
  onLongPress?: (p: Post, y: number) => void;
  onImageLoaded?: () => void;
  onRowLayout?: () => void;
  animateIn?: boolean;
}) {
  const {colors} = useTheme();
  const [liked, setLiked] = React.useState(post.liked);
  const [likes, setLikes] = React.useState(post.reactions.like);
  const scale = useSharedValue(1);
  const heart = useAnimatedStyle(() => ({transform: [{scale: scale.value}]}));
  const toast = useApp(s => s.toast);
  const rootRef = React.useRef<any>(null);

  const like = useCallback(() => {
    setLiked(l => !l);
    setLikes(n => n + (liked ? -1 : 1));
    scale.value = withSequence(withSpring(1.4, {duration: 120}), withSpring(1, {duration: 180}));
    api(`/posts/${post.id}/like`, {method: 'POST'}).catch(() => toast('Like failed'));
  }, [liked, post.id, scale, toast]);

  // Long press opens the sheet; the card is measured to anchor it, as real apps position popups.
  const lp = useLongPressGesture({
    minDuration: 450,
    runOnJS: true,
    onActivate: () => {
      rootRef.current?.measureInWindow((_x: number, y: number) => onLongPress?.(post, y));
    },
  });

  const Wrapper: any = animateIn ? Animated.View : View;
  return (
    <GestureDetector gesture={lp}>
      <Wrapper ref={rootRef} entering={animateIn ? FadeIn.duration(200) : undefined} style={[styles.card, {backgroundColor: colors.card, borderColor: colors.border}]} testID={`post-${post.id}`} onLayout={onRowLayout}>
        <Pressable onPress={() => onOpen?.(post)}>
          <View style={styles.header}>
            <Avatar url={post.author.avatar} size={40} onLoaded={onImageLoaded} />
            <View style={styles.headerText}>
              <Title>{post.author.name}</Title>
              <Sub>
                {post.author.handle} · {timeAgo(post.createdAt)}
              </Sub>
            </View>
          </View>
          <Body lines={post.text.length > 600 ? 12 : undefined} style={styles.text}>
            {post.text}
          </Body>
          <ImageGrid post={post} />
          {post.link ? (
            <View style={[styles.link, {borderColor: colors.border}]}>
              <RemoteImage url={post.link.image} size={256} ratio={1.9} style={styles.linkImage} />
              <View style={styles.linkText}>
                <Title style={{fontSize: 14}}>{post.link.title}</Title>
                <Sub lines={2}>{post.link.description}</Sub>
                <Sub>example.com</Sub>
              </View>
            </View>
          ) : null}
          {post.video ? (
            <View style={styles.video}>
              <RemoteImage url={post.video.poster} size={512} ratio={1.78} style={StyleSheet.absoluteFill as any} />
              <LinearGradient colors={['transparent', '#000a']} style={StyleSheet.absoluteFill} />
              <Text style={styles.play}>▶</Text>
            </View>
          ) : null}
        </Pressable>
        <View style={styles.reactions}>
          <Pressable onPress={like} style={styles.reaction} testID={`like-${post.id}`}>
            <Animated.Text style={[styles.emoji, heart]}>{liked ? '❤️' : '🤍'}</Animated.Text>
            <Sub>{formatCount(likes)}</Sub>
          </Pressable>
          <View style={styles.reaction}>
            <Text style={styles.emoji}>💬</Text>
            <Sub>{post.commentCount}</Sub>
          </View>
          <View style={styles.reaction}>
            <Text style={styles.emoji}>😂</Text>
            <Sub>{formatCount(post.reactions.laugh)}</Sub>
          </View>
        </View>
      </Wrapper>
    </GestureDetector>
  );
});

const styles = StyleSheet.create({
  card: {padding: 12, marginHorizontal: 12, marginVertical: 6, borderRadius: 12, borderWidth: StyleSheet.hairlineWidth},
  header: {flexDirection: 'row', alignItems: 'center', marginBottom: 8},
  headerText: {marginLeft: 10, flex: 1},
  text: {marginBottom: 8},
  single: {width: '100%', borderRadius: 10, overflow: 'hidden', marginBottom: 8},
  grid: {flexDirection: 'row', flexWrap: 'wrap', gap: 4, marginBottom: 8},
  cell: {width: '49%', aspectRatio: 1, borderRadius: 8, overflow: 'hidden'},
  link: {flexDirection: 'row', borderWidth: StyleSheet.hairlineWidth, borderRadius: 10, overflow: 'hidden', marginBottom: 8},
  linkImage: {width: 96, height: 96},
  linkText: {flex: 1, padding: 8, gap: 2},
  video: {height: 190, borderRadius: 10, overflow: 'hidden', alignItems: 'center', justifyContent: 'center', marginBottom: 8},
  play: {color: '#fff', fontSize: 34},
  reactions: {flexDirection: 'row', gap: 24, paddingTop: 4},
  reaction: {flexDirection: 'row', alignItems: 'center', gap: 6},
  emoji: {fontSize: 18},
});
