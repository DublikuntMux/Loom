import {dehydrate, hydrate, QueryClient, type Query} from '@tanstack/react-query';
import {storage} from './store';
import {SERVER} from './config';
import {launchConfig, mark} from './bench/probe';

export class ServerUnreachable extends Error {}

export async function api<T>(path: string, init?: RequestInit): Promise<T> {
  let res: Response;
  try {
    res = await fetch(SERVER + path, {
      ...init,
      headers: {'Content-Type': 'application/json', ...(init?.headers ?? {})},
    });
  } catch (e) {
    throw new ServerUnreachable(`cannot reach ${SERVER}: ${String(e)}`);
  }
  if (!res.ok) {
    throw new Error(`${path}: ${res.status}`);
  }
  const text = await res.text();
  mark('response', path.split('?')[0]);
  return JSON.parse(text) as T;
}

export const queryClient = new QueryClient({
  defaultOptions: {queries: {staleTime: 60_000, retry: 1}},
});

// Local-first, as in a real app: every successful query is persisted to MMKV, and the next launch
// hydrates the cache before the first render, so the first viewport draws from local data while
// the server refreshes it behind. `tti-net` launches (nocache) clear it to put the network on the path.
const CACHE_PREFIX = 'rq:';
function loadPersistedQueries() {
  for (const key of storage.getAllKeys()) {
    if (!key.startsWith(CACHE_PREFIX)) continue;
    if (launchConfig.nocache) {
      storage.remove(key);
      continue;
    }
    try {
      hydrate(queryClient, JSON.parse(storage.getString(key) ?? 'null'));
    } catch {}
  }
}
loadPersistedQueries();
const pending = new Map<string, Query>();
let flushTimer: ReturnType<typeof setTimeout> | null = null;
queryClient.getQueryCache().subscribe(event => {
  if (event.type !== 'updated' || event.action.type !== 'success') return;
  pending.set(event.query.queryHash, event.query as Query);
  flushTimer ??= setTimeout(() => {
    flushTimer = null;
    for (const [hash, query] of pending) {
      try {
        storage.set(CACHE_PREFIX + hash, JSON.stringify(dehydrate(queryClient, {shouldDehydrateQuery: q => q === query})));
      } catch {}
    }
    pending.clear();
  }, 250);
});

export type Page<T> = {items: T[]; nextCursor: string | null; total: number};

export type Author = {id: number; name: string; handle: string; avatar: string; bio: string; followers: number; online: boolean};
export type Post = {
  id: number;
  author: Author;
  createdAt: number;
  text: string;
  images: {id: string; ratio: number; url: string}[];
  link: {url: string; title: string; description: string; image: string} | null;
  video: {url: string; poster: string} | null;
  reactions: {like: number; love: number; laugh: number};
  commentCount: number;
  liked: boolean;
};
export type Comment = {id: number; parent: number; depth: number; author: Author; text: string; likes: number};
export type Chat = {id: number; user: Author; title: string; last: string; lastAt: number; unread: number; online: boolean};
export type Message = {
  id: string;
  chatId: number;
  index: number;
  mine: boolean;
  at: number;
  text: string;
  attachment: {type: 'image'; ratio: number; url: string} | null;
  live?: boolean;
};
export type Product = {
  id: number;
  title: string;
  category: string;
  price: number;
  rating: number;
  reviewCount: number;
  image: string;
  gallery: string[];
  variants: {kind: string; values: string[]}[];
  description: string;
  specs: {key: string; value: string}[];
  shipping: string;
  returns: string;
  reviews?: {id: number; author: Author; rating: number; text: string}[];
};
export type Note = {id: number; notebook: number; title: string; body: string; updatedAt: number; pinned: boolean; tags: string[]};
export type SearchItem = {id: number; title: string; subtitle: string; kind: string};
