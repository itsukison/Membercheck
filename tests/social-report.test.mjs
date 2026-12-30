import test from 'node:test';
import assert from 'node:assert/strict';
import { groupSources, socialScope, totals } from '../app/(portal)/analytics/social-report.ts';

function source(code, account, format, visits, paid) {
  return {
    code,
    account,
    format,
    route: format ? 'reel' : 'bio',
    counts: { visits, checkouts: paid + 1, paid, net: paid * 5000, shoots: paid },
  };
}

const all = [
  source('profile', 'ig_main', null, 10, 1),
  source('reel_a', 'ig_main', 'Tokyo POV', 40, 2),
  source('reel_b', 'ig_main', 'Tokyo POV', 30, 1),
  source('travel', 'tt_sub', null, 125, 2),
  source('unknown', 'ig_main', null, 0, 8),
];

test('social results exclude unknown checkouts, payments, shoots and revenue and still reconcile', () => {
  const { rows, unknown } = socialScope(all, '', '', '');
  assert.deepEqual(totals(rows), { visits: 205, checkouts: 10, paid: 6, net: 30000, shoots: 6 });
  assert.deepEqual(totals([...rows, unknown]), totals(all));
  assert.equal(totals(socialScope([unknown], '', '', '').rows).paid, 0);
});

test('grouping preserves totals and ranks sources by the selected measure', () => {
  const { rows } = socialScope(all, '', '', '');
  for (const group of ['account', 'format', 'link']) {
    assert.deepEqual(totals(groupSources(rows, group, 'paid')), totals(rows));
  }
  assert.equal(groupSources(rows, 'account', 'paid')[0].key, 'ig_main');
  assert.equal(groupSources(rows, 'account', 'visits')[0].key, 'tt_sub');
  assert.equal(groupSources(rows, 'format', 'net')[0].counts.net, 15000);
});

test('filters show only matching options and never silently broaden a stale link selection', () => {
  const filtered = socialScope(all, 'ig_main', 'Tokyo POV', 'reel_b');
  assert.deepEqual(
    filtered.options.map((row) => row.code),
    ['reel_a', 'reel_b'],
  );
  assert.equal(totals(filtered.rows).visits, 30);
  assert.deepEqual(socialScope(all, 'tt_sub', '', '').formats, []);
  assert.equal(socialScope(all, 'ig_main', '', '').rows.length, 3);
  assert.deepEqual(socialScope(all, 'tt_sub', '', 'reel_a').rows, []);
  assert.deepEqual(socialScope([], '', '', '').rows, []);
});
