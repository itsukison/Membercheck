// Read-only Zernio v2 client. Keep raw comment bodies and authors out of storage.
type Media = { type: string };
type Leg = {
  accountId: string;
  platform: string;
  platformOptions?: { contentType?: string };
  status: string;
  customMedia?: Media[];
  customContent?: string;
  publishedAt?: string;
  scheduledFor?: string;
};
type Post = {
  id: string;
  title?: string;
  content?: string;
  mediaItems: Media[];
  platforms: Leg[];
  status: string;
  scheduledFor?: string;
};
type Reading = {
  accountId: string;
  platform: string;
  postId: string | null;
  platformPostId: string | null;
  isAd?: boolean;
  isOwner?: boolean;
  platformPostUrl?: string;
  post?: { mediaItems?: Media[]; content?: string };
  publishedAt: string;
  lastSyncedAt: string;
  syncStatus: string;
  metrics: { views?: number | null; comments?: number | null };
};
type Comment = {
  id: string;
  message: string;
  from: { isOwner?: boolean; username?: string };
  parentId?: string;
};
export type Imported = {
  id: string;
  title: string;
  scheduled: string | null;
  published: string | null;
  reading?: Reading;
};
export async function pages<T>(path: string, params: Record<string, string>, key: string): Promise<T[]> {
  const rows: T[] = [];
  let cursor = '';
  for (let i = 0; i < 50; i++) {
    const query = new URLSearchParams({ ...params, limit: '100', ...(cursor ? { cursor } : {}) });
    const res = await fetch('https://api.zernio.com/v2/' + path + '?' + query, {
      headers: { Authorization: 'Bearer ' + key },
      cache: 'no-store',
      redirect: 'error',
      signal: AbortSignal.timeout(8000),
    });
    if (!res.ok) throw new Error('Zernio request failed');
    const { data, pagination } = await res.json();
    if (!Array.isArray(data) || typeof pagination?.hasMore !== 'boolean') throw new Error('Incomplete page');
    rows.push(...data);
    if (!pagination.hasMore) return rows;
    if (!pagination.nextCursor || pagination.nextCursor === cursor) throw new Error('Missing cursor');
    cursor = pagination.nextCursor;
  }
  throw new Error('Paging limit reached');
}
export function reels(posts: Post[], readings: Reading[], account: string) {
  const items = new Map<string, Imported>();
  for (const p of posts) {
    const leg = p.platforms.find((l) => l.accountId === account && l.platform === 'instagram');
    if (
      !leg ||
      leg.platformOptions?.contentType === 'story' ||
      !(leg.status === 'published' || (p.status === 'scheduled' && leg.status === 'pending'))
    )
      continue;
    const media = leg.customMedia?.length ? leg.customMedia : p.mediaItems;
    if (media?.length !== 1 || media[0].type !== 'video') continue;
    items.set(p.id, {
      id: p.id,
      title:
        (p.title || leg.customContent || p.content || '').trim().split('\n')[0].slice(0, 100) ||
        'Reel ' + p.id,
      published: leg.publishedAt ?? null,
      scheduled: leg.scheduledFor ?? p.scheduledFor ?? null,
    });
  }
  for (const r of readings) {
    if (
      r.accountId !== account ||
      r.platform !== 'instagram' ||
      !r.publishedAt ||
      r.isAd === true ||
      r.isOwner === false
    )
      continue;
    const id = r.postId || r.platformPostId;
    if (!id) continue;
    const item = items.get(id);
    if (!item && !r.platformPostUrl?.includes('/reel/')) continue;
    items.set(id, {
      id,
      title: item?.title || r.post?.content?.slice(0, 100) || 'Reel ' + id,
      published: r.publishedAt,
      scheduled: item?.scheduled ?? null,
      reading: r,
    });
  }
  return [...items.values()];
}
export function requests(comments: Comment[]) {
  return new Set(
    comments
      .filter(
        (c) =>
          c.id &&
          !c.parentId &&
          !c.from.isOwner &&
          c.from.username?.toLowerCase().replace(/^@/, '') !== 'studio.on.snap' &&
          /\bjapan\b/i.test(c.message),
      )
      .map((c) => c.id),
  ).size;
}
export async function readReels(accountId: string, key: string) {
  const fromDate = new Date(Date.now() - 100 * 86400000).toISOString();
  const [posts, metrics] = await Promise.allSettled([
    // Publishing accepts a timestamp. Analytics accepts only the calendar date.
    pages<Post>('posts', { accountId, fromDate, include: 'platformOptions' }, key),
    pages<Reading>('metrics/posts', { accountId, fromDate: fromDate.slice(0, 10), include: 'post' }, key),
  ]);
  if (posts.status === 'rejected' && metrics.status === 'rejected') throw new Error('Sync failed');
  return {
    partial: posts.status === 'rejected' || metrics.status === 'rejected',
    items: reels(
      posts.status === 'fulfilled' ? posts.value : [],
      metrics.status === 'fulfilled' ? metrics.value : [],
      accountId,
    ),
  };
}
export async function readRequests(accountId: string, postId: string, key: string) {
  return requests(await pages<Comment>('comments', { accountId, postId }, key));
}
