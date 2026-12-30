import { test } from 'node:test';
import assert from 'node:assert/strict';
import { planBusy, applyBusy, previewTeam } from '../lib/airbnb-busy.server.ts';
import { readCalendar } from '../lib/airbnb-calendar.server.ts';

const now = Date.parse('2026-12-30T15:10Z');
const event = {
  id: 'sensitive-id', etag: 'private-tag', status: 'confirmed',
  summary: 'private title', location: 'private meeting point',
  start: { dateTime: '2027-01-02T19:30:00+09:00' }, end: { dateTime: '2027-01-02T20:00:00+09:00' },
};
const read = request => readCalendar('dedicated@example.org', 'token', now, request);
test('Tokyo window, all pages, stable identity and no raw calendar metadata', async () => {
  let page = 0;
  const { snapshot, skipped } = await read(async (url, init) => {
    assert.equal(url.hostname, 'www.googleapis.com');
    assert.equal(init.headers.Authorization, 'Bearer token');
    assert.equal(url.searchParams.get('fields'), 'nextPageToken,items(id,etag,status,start,end,transparency,extendedProperties/private)');
    if (!page++) return Response.json({ nextPageToken: 'two', items: [event] });
    assert.equal(url.searchParams.get('pageToken'), 'two');
    return Response.json({ items: [{ status:'cancelled' }, { start:{ date:'2027-01-01' } }, { status:'tentative' }] });
  });
  assert.equal(skipped, 2);
  assert.equal(snapshot.p_from, '2026-12-29T15:00:00.000Z');
  assert.equal(snapshot.p_events.length, 1);
  assert.equal(snapshot.p_events[0].starts_at, '2027-01-02T10:30:00.000Z');
  assert.doesNotMatch(JSON.stringify(snapshot), /private|sensitive|dedicated|token/);
  const again = await read(async () => Response.json({items:[event]}));
  assert.deepEqual(again.snapshot, snapshot);
});

test('failed pages, timezone ambiguity and duplicate IDs never return a partial snapshot', async () => {
  await assert.rejects(read(async url => url.searchParams.has('pageToken')
    ? new Response('', { status: 403 }) : Response.json({items:[event], nextPageToken:'more'})));
  for (const page of [{}, {items:[event,event]}, {items:[{...event,start:{dateTime:'2027-01-02T19:30'}}]}])
    await assert.rejects(read(async () => Response.json(page)));
});

const dedicated = 'fixture@group.calendar.google.com';
const shift = {starts_at:'2026-12-31T03:00:00+09:00',ends_at:'2026-12-31T03:30:00+09:00'};
const moved = {starts_at:'2026-12-31T04:00:00+09:00',ends_at:'2026-12-31T04:30:00+09:00'};
const poll = items => readCalendar(dedicated,'token',now,async()=>Response.json({items}));
const pilotTime = Date.parse('2026-12-30T05:00Z');
test('overlapping unavailable intervals produce one anonymous block, never a new assignment', async () => {
  const {snapshot} = await poll([]);
  const direct = [{...shift,name:'private',price:12345},shift];
  const plan = planBusy(snapshot,direct,[],pilotTime);
  assert.equal(plan.create.length,1);
  let item;
  await applyBusy(dedicated,'token',plan,async (url,init) => {
    assert.equal(init.method,'POST');
    assert.doesNotMatch(init.body,/12345,|name|price|attendees|location/);
    const data = JSON.parse(init.body);
    assert.equal(data.summary,'Busy');
    assert.equal(data.transparency,'opaque');
    assert.equal(data.visibility,'private');
    item = {...data,etag:'"v1"',status:'confirmed'};
    return Response.json({id:data.id});
  });
  const feed = await poll([item,event,{...event,id:'free',transparency:'transparent'}]);
  assert.equal(feed.skipped,1);
  assert.equal(feed.snapshot.p_events.length,1);
  assert.equal(feed.managed.length,1);
  assert.deepEqual(planBusy(snapshot,direct,feed.managed,pilotTime),{create:[],release:[],unchanged:1});
  const change = planBusy(snapshot,[moved],feed.managed,pilotTime);
  const calls = [];
  await assert.rejects(applyBusy(dedicated,'token',change,async (url,init)=>{
    calls.push(init.method);
    return new Response(null,{status:503});
  }),/not confirmed/);
  assert.deepEqual(calls,['POST']);
  calls.length=0;
  await assert.rejects(applyBusy(dedicated,'token',change,async (url,init)=>{
    calls.push(init.method);
    if(init.method==='POST') return Response.json({id:JSON.parse(init.body).id});
    assert.ok(url.includes('/'+item.id+'?'));
    assert.equal(init.headers['If-Match'],item.etag);
    return new Response(null,{status:412});
  }),/Release not confirmed/);
  assert.deepEqual(calls,['POST','DELETE']);
  const cleared = planBusy(snapshot,[],feed.managed,pilotTime);
  assert.equal(cleared.release.length,1);
  await applyBusy(dedicated,'token',cleared,async (url,init)=>{
    assert.equal(init.method,'DELETE');
    return new Response(null,{status:204});
  });
  await assert.rejects(poll([{...item,start:{dateTime:'2026-12-31T03:15:00+09:00'}}]),/moved/);
  await assert.rejects(poll([{...item,extendedProperties:undefined}]),/verify/);
  await assert.rejects(poll([{...item,id:'unrelated'}]),/verify/);
  await assert.rejects(applyBusy('primary','token',plan,async()=>assert.fail()),/Dedicated/);
  assert.throws(()=>planBusy(snapshot,[{...shift,ends_at:shift.starts_at}],[],pilotTime),/Invalid/);
});

test('shared busy preview intersects packages and cannot combine partial shifts', () => {
  const started = new Date(now).toISOString();
  const days = Array.from({length:7},(_,i)=>({
    date: '2027-01-0'+(1+i),
    offers: [
      {duration:60, spans:[[600,720],[720,840]]},
      {duration:30, spans:[[615,825]]},
    ],
  }));
  for (const day of days) for (const offer of day.offers) offer.protected=offer.spans;
  const otherDay = { ...shift, id:'outside',etag:'tag' };
  const identical = {id:'current',etag:'tag',starts_at:'2027-01-01T00:00:00+09:00',ends_at:'2027-01-01T10:15:00+09:00'};
  const plan = previewTeam(days,[otherDay,identical],started);
  assert.deepEqual(plan.schedule[0].open,[[615,720],[735,825]]);
  assert.deepEqual([plan.create,plan.unchanged,plan.release],[20,1,0]);
  days[0].offers[0].protected=days[0].offers[0].spans=[[600,780],[720,840]];
  assert.deepEqual(previewTeam(days,[],started).schedule[0].open,[[615,825]]);
  days[0].offers[1].protected=days[0].offers[1].spans=[];
  assert.deepEqual(previewTeam(days,[],started).schedule[0].open,[]);
  assert.throws(()=>previewTeam([],[],started),/Incomplete/);
  assert.throws(()=>previewTeam(days.slice(1),[],started),/Incomplete/);
  assert.throws(()=>previewTeam(days.reverse(),[],started),/Incomplete/);
});

test('each proposed opening has uninterrupted coverage for every possible start and offer',()=>{
  const started = new Date(now).toISOString();
  let seed=42;
  const random = n => (seed=(seed*16807)%2147483647)%n;
  for (let run=0;run<60;run++) {
    const days = Array.from({length:7},(_,i)=>({
      date:'2027-01-0'+(1+i),
      offers:[30,60,90].map(duration=>({duration,spans:Array.from({length:5},()=>{
        const s=540+random(780);
        return [s, Math.min(1440,s+duration+random(280))];
      })})),
    }));
    for (const day of days) for (const offer of day.offers) offer.protected=offer.spans;
    const {schedule} = previewTeam(days,[],started);
    schedule.forEach(({open},i)=>{
      let last=-1;
      for (const [from,to] of open) {
        assert.ok(from>last && to<=1440);
        last=to;
        for(const {duration,spans} of days[i].offers) {
          assert.ok(to-from>=duration);
          for(let t=from;t+duration<=to;t++)
            assert.ok(spans.some(([s,e])=>s<=t && t+duration<=e));
        }
      }
    });
  }
});
