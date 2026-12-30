import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';
import { calculateSocial, manualTotals, tokyoMonth } from '../lib/social.ts';
import { reconcile, summarize } from '../lib/reporting.ts';
import { pages, readReels, reels, requests } from '../lib/social-zernio.ts';

test('SQL migration, registration, user isolation, checkout freeze, expiry and permissions', async (t) => {
  const db = new PGlite();
  t.after(() => db.close());
  const sql = async (q, args = []) => (await db.query(q, args)).rows;
  await db.exec(
    'create role anon;create role authenticated;create role service_role bypassrls;create table bookings(id uuid primary key,tourist_id uuid,created_at timestamptz default now());grant select,insert on bookings to service_role;',
  );
  await db.exec(
    await readFile(
      new URL('../supabase/migrations/20261230070000_social_attribution.sql', import.meta.url),
      'utf8',
    ),
  );
  const [a, b, browser, other, x, y, z] = Array.from({ length: 7 }, () => crypto.randomUUID());
  const visit = (customer, code, client = browser) =>
    sql('select social_capture($1,$2,$3) ok', [client, customer, code]);
  const book = async (id, user) => sql('insert into bookings(id,tourist_id) values($1,$2)', [id, user]);
  const snapshot = (id, user, client = browser) =>
    sql('select social_checkout($1,$2,$3)', [id, user, client]);
  for (const role of ['anon', 'authenticated']) {
    await db.exec('set role ' + role);
    await assert.rejects(() => sql('select * from social_visits'), /permission denied/);
    await assert.rejects(() => visit(a, 'ig_main_bio'), /permission denied/);
    await assert.rejects(() => snapshot(x, a), /permission denied/);
    await assert.rejects(() => sql("update social_sources set title='x'"), /permission denied/);
    await db.exec('reset role');
  }
  await db.exec('set role service_role');
  assert.equal((await visit(null, 'invented'))[0].ok, false);
  await visit(null, 'ig_main_manychat');
  await visit(null, 'ig_main_manychat');
  await visit(a, null);
  assert.equal((await sql('select * from social_visits')).length, 1);
  await visit(a, 'ig_main_bio', other);
  await book(x, a);
  await snapshot(x, b);
  assert.equal((await sql('select * from social_checkouts')).length, 0);
  await snapshot(x, a, other);
  await visit(a, 'tt_main_bio');
  await snapshot(x, a);
  const list = () =>
    sql(
      'select c.booking_id,f.code first,l.code last from social_checkouts c left join social_visits f on c.first_visit=f.id left join social_visits l on c.last_visit=l.id',
    );
  assert.deepEqual(await list(), [{ booking_id: x, first: 'ig_main_manychat', last: 'ig_main_bio' }]);
  await book(y, b);
  await snapshot(y, b);
  assert.equal((await list()).find((r) => r.booking_id === y).first, null);
  await db.exec("update social_visits set visited_at=now()-interval '91 days';");
  await visit(a, 'ig_sub_bio');
  await book(z, a);
  await snapshot(z, a);
  assert.equal((await list()).find((r) => r.booking_id === z).first, 'ig_sub_bio');
  await db.exec('select social_expire()');
  assert.equal(
    (await sql('select * from social_visits where browser is null and customer is null')).length,
    3,
  );
  assert.equal((await list()).find((r) => r.booking_id === x).first, 'ig_main_manychat');
  const edge = crypto.randomUUID();
  await db.exec('begin');
  await visit(b, 'tt_sub_bio');
  await sql("update social_visits set visited_at=now()-interval '2160 hours' where customer=$1", [b]);
  await book(edge, b);
  await snapshot(edge, b);
  await db.exec('commit');
  assert.equal((await list()).find((r) => r.booking_id === edge).first, 'tt_sub_bio');
});

const day = '2026-12-28T14:00:00Z',
  later = '2026-12-31T15:00:00Z';
const source = {
  post_id: '123',
  code: 'daylight',
  route: 'reel',
  format: 'POV',
  published_at: day,
  verified_at: day,
};
const first = { code: source.code, cohort_key: 'A', visited_at: day };
const last = { code: 'bio', cohort_key: 'B', visited_at: later };
const sources = [source, { code: 'bio', route: 'bio' }];
const visits = [first, first, last];
const bookings = ['good', 'refund', 'partial', 'dispute', 'unknown', 'cancel', 'fee'].map((id) => ({
  id,
  tourist_id: 'a',
  date: '2027-02-12',
  stripe_charge_id: id,
  payment_status: 'paid',
  payment_confirmed: true,
  status: id === 'cancel' ? 'cancelled' : 'confirmed',
}));
const charges = bookings.map(({ id }) => ({
  id,
  created: Date.parse(later) / 1000,
  amount_captured: 24000,
  currency: 'usd',
  amount_refunded: id === 'refund' ? 24000 : id === 'partial' ? 1000 : 0,
  disputed: id === 'dispute',
  kind: id === 'fee' ? 'reschedule_fee' : 'booking',
}));
const ledger = reconcile(bookings, charges);
const snapshots = bookings
  .filter((b) => b.id !== 'unknown')
  .map((b) => ({ booking_id: b.id, first, last, started_at: later }));
const totals = [
  { code: source.code, metric: 'views', value: 22, observed_at: '2027-01-04T15:00:00Z' },
  { code: source.code, metric: 'views', value: 11, observed_at: '2027-01-04T14:00:00Z' },
];
const report = (month, model = 'first', l = ledger) =>
  calculateSocial(sources, visits, snapshots, totals, l, month, model);
test('Tokyo cohorts and first/last sales reconcile independently, without refunds or fees as bookings', () => {
  assert.equal(tokyoMonth(later), '2027-01');
  for (const model of ['first', 'last']) {
    const rows = report('2027-01', model);
    const existing = summarize(ledger, '2027-01');
    assert.equal(
      rows.reduce((n, r) => n + r.counts.paid, 0),
      existing.paid,
    );
    assert.equal(
      rows.reduce((n, r) => n + r.counts.net, 0),
      existing.captured - existing.refunded,
    );
    assert.equal(rows[2].counts.paid, 1);
    assert.equal(rows[0].counts.paid, model === 'first' ? 1 : 0);
    assert.equal(rows[1].counts.paid, model === 'last' ? 1 : 0);
  }
  const december = report('2026-12')[0];
  assert.equal(december.counts.visits, 2);
  assert.equal(december.counts.visitors, 1);
  assert.equal(december.counts.buyers, 1);
  assert.equal(december.counts.paid, 0);
  assert.equal(december.latest.views.value, 22);
  assert.equal(december.comparison[7].views, 11);
  assert.equal(december.comparison[7].conversions, 1);
  assert.equal(december.comparison[7].visits, 2);
  assert.equal(december.comparison[7].starts, 6);
  assert.equal(report('2026-12', 'last')[0].comparison[7].conversions, 0);
  assert.equal(report('2027-02')[0].counts.shoots, 1);
  assert.equal(report('2026-12', 'first', null)[0].counts.visits, 2);
  assert.equal(
    calculateSocial([{ ...source, verified_at: null }], [], [], totals, null, '2026-12', 'first')[0]
      .comparison[7],
    undefined,
  );
});
test('manual totals preserve zero, suppress missing, negative, fractional and future values', () => {
  const manual = (values) => manualTotals('daylight', values, day, Date.parse(later));
  assert.equal(manual({ views: '0', opens: '' })[0].value, 0);
  for (const x of ['-1', '1.1', '1e5', ' 3', false]) assert.deepEqual(manual({ views: x }), []);
  assert.deepEqual(manualTotals('daylight', { views: '3' }, later, Date.parse(day)), []);
});
test('Zernio joins scheduled and posted videos only on main Instagram, excluding stories and studio replies', () => {
  const p = {
    id: 'one',
    status: 'scheduled',
    platforms: [{ platform: 'instagram', accountId: 'main', status: 'pending' }],
    mediaItems: [{ type: 'video' }],
  };
  const posts = [
    p,
    { ...p, id: 'two', platforms: [{ ...p.platforms[0], platformOptions: { contentType: 'story' } }] },
  ];
  const reading = { accountId: 'main', platform: 'instagram', postId: 'one', publishedAt: day };
  assert.equal(reels(posts, [reading, { ...reading, accountId: 'other' }], 'main').length, 1);
  assert.equal(reels(posts, [reading], 'main')[0].published, day);
  const c = { id: '1', message: 'Japan! 🇯🇵', from: {} };
  assert.equal(
    requests([
      c,
      c,
      { ...c, id: '2', from: { isOwner: true } },
      { ...c, id: '3', from: { username: 'studio.on.snap' } },
      { ...c, id: '4', message: 'Japanese' },
      { ...c, id: '5', parentId: 'x' },
    ]),
    1,
  );
});
test('Zernio follows empty pages and rejects incomplete reads', async (t) => {
  let i = 0;
  t.mock.method(globalThis, 'fetch', async (url) => {
    i++;
    if (i === 1) return Response.json({ data: [], pagination: { hasMore: true, nextCursor: 'next' } });
    if (i === 2) {
      assert.equal(new URL(url).searchParams.get('cursor'), 'next');
      return Response.json({ data: [1], pagination: { hasMore: false } });
    }
    return new Response('', { status: 429 });
  });
  assert.deepEqual(await pages('posts', {}, 'sample'), [1]);
  await assert.rejects(() => pages('posts', {}, 'sample'));
});

test('Zernio publishing needs an instant while metrics needs a day for the same account', async (t) => {
  const calls = new Map();
  t.mock.method(globalThis, 'fetch', async (url) => {
    const { pathname, searchParams } = new URL(url);
    calls.set(pathname, searchParams);
    return Response.json({ data: [], pagination: { hasMore: false } });
  });
  assert.deepEqual(await readReels('main', 'sample'), { partial: false, items: [] });
  const publishing = calls.get('/v2/posts');
  const metrics = calls.get('/v2/metrics/posts');
  const instant = publishing.get('fromDate');
  assert.equal(new Date(instant).toISOString(), instant);
  assert.equal(metrics.get('fromDate'), instant.slice(0, 10));
  assert.equal(publishing.get('include'), 'platformOptions');
  assert.equal(publishing.get('accountId'), 'main');
  assert.equal(metrics.get('accountId'), 'main');
});
