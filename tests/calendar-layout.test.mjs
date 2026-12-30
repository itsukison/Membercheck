import assert from 'node:assert/strict';
import test from 'node:test';
import { layoutDay } from '../app/(portal)/overview/calendar-layout.ts';

const shift = (id, memberId, start, end) =>
  Object.freeze({
    id,
    memberId,
    start,
    end,
    type: 'availability',
    date: '2026-12-30',
    locationIds: [],
    locationNames: [],
  });
const booking = (...args) => Object.freeze({ ...shift(...args), type: 'booking' });
const intervals = (blocks, id) => blocks.filter((b) => b.event.id === id).map((b) => [b.start, b.end]);

test('simultaneous evening reservations leave each member in their own lane', () => {
  const a = shift('a', 'one', 1080, 1350);
  const b = shift('b', 'two', 1170, 1320);
  const blocks = layoutDay([b, booking('x', 'one', 1140, 1220), a, booking('y', 'two', 1170, 1220)]);
  assert.deepEqual(intervals(blocks, 'a'), [
    [1080, 1140],
    [1220, 1350],
  ]);
  assert.deepEqual(intervals(blocks, 'b'), [[1220, 1320]]);
  for (const block of blocks) {
    assert.equal(block.columns, 2);
    assert.equal(block.column, block.event.memberId === 'one' ? 0 : 1);
    if (block.event.type === 'availability') assert.equal(block.event, block.event.id === 'a' ? a : b);
  }
});

test('standalone bookings, including Airbnb, never borrow another member’s lane', () => {
  const events = [
    shift('a', 'one', 540, 900),
    booking('airbnb-b', 'two', 590, 700),
    booking('c', 'three', 600, 650),
  ];
  const blocks = layoutDay(events);
  assert.equal(new Set(blocks.map((b) => b.column)).size, 3);
  assert.deepEqual(intervals(blocks, 'a'), [[540, 900]]);
  assert.deepEqual(
    layoutDay([events[1]]).map((b) => b.columns),
    [1],
  );
});

test('back-to-back bookings can completely cover a shift and leave no fake opening', () => {
  const blocks = layoutDay([
    shift('a', 'one', 600, 720),
    booking('b', 'one', 600, 660),
    booking('c', 'one', 660, 720),
  ]);
  assert.deepEqual(
    blocks.map((b) => [b.event.id, b.column, b.columns]),
    [
      ['b', 0, 1],
      ['c', 0, 1],
    ],
  );
});

test('partial overlaps and a booking spanning adjacent shifts only remove reserved minutes', () => {
  const blocks = layoutDay([
    shift('a', 'one', 600, 720),
    shift('b', 'one', 720, 900),
    booking('x', 'one', 590, 650),
    booking('y', 'one', 700, 780),
    booking('z', 'one', 800, 950),
  ]);
  assert.deepEqual(intervals(blocks, 'a'), [[650, 700]]);
  assert.deepEqual(intervals(blocks, 'b'), [[780, 800]]);
  assert.equal(blocks.filter((b) => b.event.type === 'booking').length, 3);
  assert.ok(blocks.every((b) => b.columns === 1));
});

test('nested and conflicting bookings stay visible and their union is subtracted once', () => {
  const blocks = layoutDay([
    shift('a', 'one', 540, 900),
    booking('x', 'one', 600, 780),
    booking('y', 'one', 600, 620),
    booking('z', 'one', 710, 790),
  ]);
  assert.deepEqual(intervals(blocks, 'a'), [
    [540, 600],
    [790, 900],
  ]);
  assert.deepEqual(
    blocks.filter((b) => b.event.type === 'booking').map((b) => b.column),
    [0, 1, 1],
  );
});

test('a morning cluster does not compress a later shift, even with touching endpoints', () => {
  const blocks = layoutDay([
    shift('a', 'one', 540, 600),
    shift('b', 'two', 570, 630),
    shift('c', 'three', 600, 660),
    shift('d', 'one', 660, 720),
    shift('e', 'two', 1080, 1440),
  ]);
  assert.deepEqual(
    blocks.map((b) => b.columns),
    [2, 2, 2, 1, 1],
  );
});

test('short gaps, exact midnight and zero-length records preserve the time scale', () => {
  const blocks = layoutDay([
    shift('a', 'one', 1320, 1440),
    booking('x', 'one', 1321, 1410),
    booking('y', 'one', 1411, 1440),
    booking('bad', 'one', 1400, 1400),
  ]);
  assert.deepEqual(intervals(blocks, 'a'), [
    [1320, 1321],
    [1410, 1411],
  ]);
  assert.deepEqual(intervals(blocks, 'bad'), []);
  assert.deepEqual(layoutDay([]), []);
});

test('dense days are deterministic, collision-free and preserve every visible interval', () => {
  let seed = 42;
  const rand = (n) => (seed = (seed * 16807) % 2147483647) % n;
  for (let i = 0; i < 100; i++) {
    const events = Array.from({ length: 20 }, (_, id) => {
      const start = 540 + rand(780);
      return (rand(2) ? shift : booking)(String(id), String(rand(5)), start, start + 1 + rand(120));
    });
    const blocks = layoutDay(events);
    assert.deepEqual(blocks, layoutDay([...events].reverse()));
    for (const [i, block] of blocks.entries()) {
      assert.ok(block.start < block.end && block.column >= 0 && block.column < block.columns);
      for (const other of blocks.slice(i + 1)) {
        if (other.start >= block.end) break;
        assert.equal(other.columns, block.columns);
        assert.notEqual(other.column, block.column);
      }
    }
    const boundaries = new Set(events.flatMap((e) => [e.start, e.end]));
    for (const minute of boundaries) {
      const active = (e) => e.start <= minute && minute < e.end;
      const raw = events.filter(active);
      const expected = raw.filter(
        (e) => e.type === 'booking' || !raw.some((b) => b.type === 'booking' && b.memberId === e.memberId),
      );
      assert.deepEqual(
        blocks
          .filter(active)
          .map((b) => b.event.id)
          .sort(),
        expected.map((e) => e.id).sort(),
      );
    }
  }
});
