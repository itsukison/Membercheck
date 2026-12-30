import { configured, socialDb } from './social.server';
import { readReels, readRequests } from './social-zernio';
import { allRows } from './reporting';
import type { Total, Source } from './social';

export async function syncSocial() {
  const db = socialDb();
  if ((await db.rpc('social_expire')).error) throw new Error('Retention job failed');
  if (!configured()) return 'Not connected';
  const account = process.env.ZERNIO_MAIN_INSTAGRAM_ID!;
  const key = process.env.ZERNIO_API_KEY!;
  let status = 'Sync failed. Check access and retry.';
  try {
    const { data: seed, error } = await db
      .from('social_sources')
      .select('created_at')
      .eq('code', 'ig_main_manychat')
      .single();
    if (error || !seed) throw new Error('Source registry unavailable');
    const { items, partial } = await readReels(account, key);
    const sources = await allRows<Source>((a, b) =>
      db.from('social_sources').select('*').eq('route', 'reel').order('code').range(a, b),
    );
    const existing = new Map(sources.map((s) => [s.post_id, s]));
    const totals: Total[] = [];
    const comments: { id: string; code: string }[] = [];
    let seen = 0;
    const added = [];
    const updates = [];
    const pilot = new Set(process.env.SOCIAL_PILOT_POSTS?.split(',').map(id => id.trim()).filter(Boolean));
    for (const item of items) {
      if (pilot.size && !pilot.has(item.id)) continue;
      const source = existing.get(item.id);
      // Do not flood the setup list with older posts whose clicks cannot be recovered.
      if (!source && item.published && Date.parse(item.published) < Date.parse(seed.created_at)) continue;
      seen++;
      const code = source?.code ?? 'ig_' + crypto.randomUUID().replaceAll('-', '').slice(0, 16);
      const dates = { published_at: item.published, scheduled_at: item.scheduled };
      if (!source)
        added.push({
          ...dates,
          code,
          title: item.title,
          route: 'reel',
          account: 'ig_main',
          post_id: item.id,
        });
      else if (
        (item.published && source.published_at !== item.published) ||
        (!source.published_at && source.scheduled_at !== item.scheduled)
      )
        updates.push({ code, ...dates });
      const r = item.reading;
      if (!r || r.syncStatus !== 'synced' || !r.lastSyncedAt) continue;
      const snapshot = { code, observed_at: r.lastSyncedAt, origin: 'zernio' as const };
      if (typeof r.metrics.views === 'number' && r.metrics.views >= 0)
        totals.push({ ...snapshot, metric: 'views', value: r.metrics.views });
      // Pilot comments may arrive before the next analytics refresh. Check them live.
      if (pilot.size || r.metrics.comments) comments.push({ id: item.id, code });
      else if (r.metrics.comments === 0) totals.push({ ...snapshot, metric: 'japan', value: 0 });
    }
    if (added.length && (await db.from('social_sources').insert(added)).error)
      throw new Error('Import failed');
    for (let i = 0; i < updates.length; i += 8) {
      await Promise.all(
        updates.slice(i, i + 8).map(async ({ code, ...dates }) => {
          if ((await db.from('social_sources').update(dates).eq('code', code)).error)
            throw new Error('Update failed');
        }),
      );
    }
    // Rotate through the oldest comment checks. A failed page never becomes a zero.
    const prior = await allRows<{ code: string; observed_at: string }>((a, b) =>
      db
        .from('social_totals')
        .select('code,observed_at')
        .eq('metric', 'japan')
        .order('observed_at')
        .order('code')
        .range(a, b),
    );
    const times = new Map(prior.map((p) => [p.code, Date.parse(p.observed_at)]));
    comments.sort((a, b) => (times.get(a.code) ?? 0) - (times.get(b.code) ?? 0));
    let failed = 0;
    for (let i = 0; i < Math.min(comments.length, 24); i += 4) {
      await Promise.all(
        comments.slice(i, i + 4).map(async ({ id, code }) => {
          try {
            const value = await readRequests(account, id, key);
            totals.push({
              code,
              observed_at: new Date().toISOString(),
              origin: 'zernio',
              metric: 'japan',
              value,
            });
          } catch {
            failed++;
          }
        }),
      );
      if (failed >= 4) break;
    }
    if (
      totals.length &&
      (
        await db
          .from('social_totals')
          .upsert(totals, { onConflict: 'code,metric,observed_at', ignoreDuplicates: true })
      ).error
    )
      throw new Error('Totals failed');
    status =
      (partial || failed || seen < pilot.size ? 'Partial sync · ' : 'Synced · ') +
      seen +
      ' Reels' +
      (failed ? ' · check comment access' : '');
  } catch {
    // Keep the previous snapshots. Do not expose API responses or account data.
  }
  if (
    (
      await db
        .from('social_sync')
        .upsert({ provider: 'zernio', attempted_at: new Date().toISOString(), status })
    ).error
  )
    throw new Error('Could not save sync state');
  return status;
}
