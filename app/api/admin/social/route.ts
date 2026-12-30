import { getUserSupabase } from '@/lib/supabase-server';
import { analyticsAccess } from '@/lib/analytics-access';
import { canViewBookingFinances } from '@/lib/permissions';
import { manualTotals, accounts } from '@/lib/social';
import { socialDb } from '@/lib/social.server';
import { syncSocial } from '@/lib/social-sync.server';

export const maxDuration = 120;
const reject = (status = 400) =>
  Response.json({ error: 'Could not save. Check the inputs and post ID.' }, { status });
export async function POST(req: Request) {
  const token = req.headers.get('authorization');
  if (!token?.startsWith('Bearer ')) return reject(401);
  const caller = getUserSupabase(token);
  const {
    data: { user },
  } = await caller.auth.getUser();
  if (!user) return reject(401);
  const { data: member, error } = await caller
    .from('members')
    .select('id,role,status')
    .eq('id', user.id)
    .maybeSingle();
  if (
    error ||
    member?.id !== user.id ||
    analyticsAccess(member) !== 'owner' ||
    !(await canViewBookingFinances(caller))
  )
    return reject(403);
  try {
    const body = await req.json();
    const db = socialDb();
    if (body.action === 'sync') return Response.json({ status: await syncSocial() });
    if (body.action === 'create') {
      const bio = body.route === 'bio';
      if (!bio && body.route !== 'reel') return reject();
      const account = bio ? body.account : 'ig_main';
      const code = account + '_' + crypto.randomUUID().replaceAll('-', '').slice(0, 16);
      if (!Object.hasOwn(accounts, account) || typeof body.title !== 'string' || !body.title.trim())
        return reject();
      const post_id = bio ? null : body.post_id?.trim() || null;
      if (post_id && !/^[\w-]{1,100}$/.test(post_id)) return reject();
      const { error } = await db
        .from('social_sources')
        .insert({ code, route: body.route, account, title: body.title.trim(), post_id });
      return error ? reject() : Response.json({ code });
    }
    if (!/^[a-z][a-z0-9_]{1,63}$/.test(body.code)) return reject();
    const { data: source, error: readError } = await db
      .from('social_sources')
      .select('*')
      .eq('code', body.code)
      .single();
    if (readError || !source) return reject();
    if (body.action === 'totals') {
      const totals = manualTotals(source.code, body.values, body.observed);
      if (
        !totals.length ||
        source.route === 'bio' ||
        (source.route === 'dm' && totals.some((t) => t.metric === 'views')) ||
        (source.published_at && Date.parse(body.observed) < Date.parse(source.published_at))
      )
        return reject();
      const { error } = await db
        .from('social_totals')
        .upsert(totals, { onConflict: 'code,metric,observed_at' });
      if (error) return reject();
    } else if (body.action === 'edit') {
      const reel = source.route === 'reel';
      const title = body.title.trim();
      const format = reel ? body.format.trim() || null : null;
      const post_id = source.post_id || (reel ? body.post_id.trim() || null : null);
      if (!title || format?.length > 50 || (post_id && !/^[\w-]{1,100}$/.test(post_id))) return reject();
      const published_at =
        source.published_at || (reel && body.published ? new Date(body.published).toISOString() : null);
      if (published_at && Date.parse(published_at) > Date.now()) return reject();
      const verified_at =
        body.verified === true
          ? body.fromLaunch === true && published_at
            ? published_at
            : source.verified_at || new Date().toISOString()
          : null;
      const { error } = await db
        .from('social_sources')
        .update({ title, format, post_id, published_at, verified_at })
        .eq('code', source.code);
      if (error) return reject();
    } else return reject();
    return Response.json({ status: 'Saved' });
  } catch {
    return reject();
  }
}
