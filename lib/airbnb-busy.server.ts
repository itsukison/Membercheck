import { randomUUID } from 'node:crypto';

// Outbound comparison uses times only. No customer or staff data goes to Google.
type Range = { starts_at: string; ends_at: string };
export type CalendarBlock = Range & { id: string; etag: string };
type Window = { p_from: string; p_to: string };
export type BusyPlan = { create: (Range & { id?: string })[]; release: CalendarBlock[]; unchanged: number };

function normalize(input: Range, window: Window) {
  const start = Date.parse(input.starts_at);
  const end = Date.parse(input.ends_at);
  if (!(start >= Date.parse(window.p_from) && start < end && end <= Date.parse(window.p_to))
    || start % 60000 || end % 60000 || end - start > 86400000)
    throw new Error('Invalid busy interval');
  return { starts_at: new Date(start).toISOString(), ends_at: new Date(end).toISOString() };
}

export function planBusy(window: Window, busy: Range[], managed: CalendarBlock[], now: number): BusyPlan {
  const intervals = busy.map(r => normalize(r, window)).sort((a,b) => a.starts_at.localeCompare(b.starts_at));
  const needed: Range[] = [];
  for (const interval of intervals) {
    if (Date.parse(interval.ends_at) <= now) continue;
    const last = needed.at(-1);
    if (last && interval.starts_at < last.ends_at) {
      if (last.ends_at < interval.ends_at) last.ends_at = interval.ends_at;
    } else needed.push(interval);
  }

  const unmatched = new Map<string,CalendarBlock>();
  const key = (r: Range) => r.starts_at + '/' + r.ends_at;
  for (const block of managed) {
    const range = normalize(block,window);
    if (Date.parse(range.ends_at) <= now) continue;
    if (unmatched.has(key(range))) throw new Error('Duplicate managed block');
    unmatched.set(key(range), block);
  }
  const create = needed.filter(range => !unmatched.delete(key(range)));
  return { create, release: [...unmatched.values()], unchanged: needed.length - create.length };
}

type Span = [number, number];
type Offer = { duration: number; spans: Span[]; protected?: Span[] };
type Day = { date: string; offers: Offer[] };

// Join coverage only if a whole shoot fits in the overlap. Otherwise a
// reservation could straddle two shifts with nobody able to finish it.
function continuous({ duration, spans }: Offer): Span[] {
  if (!Number.isInteger(duration) || duration < 1 || duration > 360 || !Array.isArray(spans))
    throw new Error('Invalid offer');
  const result: Span[] = [];
  for (const [start,end] of [...spans].sort((a,b) => a[0]-b[0])) {
    if (!Number.isInteger(start) || !Number.isInteger(end) || start < 540 || end > 1440 || end-start < duration)
      throw new Error('Invalid coverage');
    const last = result.at(-1);
    if (last && start + duration <= last[1]) last[1] = Math.max(last[1],end);
    else result.push([start,end]);
  }
  return result;
}

// One shared calendar cannot target a package. Conservatively keep only
// intervals covered for every configured offer at its largest party size.
function commonHours(offers: Offer[]): Span[] {
  const hours = offers.map(continuous);
  const longest = Math.max(...offers.map(o => o.duration));
  const latestEnd = Math.min(1440,1380 + Math.min(...offers.map(o => o.duration)));
  const open: Span[] = [];
  for (let at = 540; at <= 1380; at += 15) {
    const end = Math.min(latestEnd, ...hours.map(spans =>
      spans.reduce((best,[s,e]) => s <= at ? Math.max(best,e) : best,0)));
    const until = Math.floor(end/15)*15;
    if (until-at < longest) continue;
    open.push([at,until]);
    // Leave at least one busy grid cell between non-interchangeable shifts.
    at = until;
  }
  return open;
}

export function previewTeam(days: Day[], managed: CalendarBlock[], started: string) {
  if (!Array.isArray(days) || days.length !== 7) throw new Error('Incomplete team preview');
  const dayMs = 86400000;
  const first = Math.floor((Date.parse(started)+9*3600000)/dayMs)*dayMs - 9*3600000 + dayMs;
  const limit = first + 7*dayMs;
  const busy: Range[] = [];
  const schedule = days.map(({date,offers},index) => {
    const midnight = first + index*dayMs;
    if (date !== new Date(midnight+9*3600000).toISOString().slice(0,10) ||
        !Array.isArray(offers) || !offers.length || offers.length !== days[0].offers.length)
      throw new Error('Incomplete forecast');
    const instant = (minute: number) => new Date(midnight+minute*60000).toISOString();
    const potential = commonHours(offers);
    // Only database-backed reservations can remove a Busy block. Missing
    // protection data is never interpreted as permission to open inventory.
    if (offers.some(o => !Array.isArray(o.protected))) throw new Error('Missing protection data');
    const open = commonHours(offers.map(o => ({duration:o.duration, spans:o.protected!})));
    let cursor = 0;
    for (const [start,end] of open) {
      busy.push({ starts_at: instant(cursor), ends_at: instant(start) });
      cursor = end;
    }
    if (cursor < 1440) busy.push({ starts_at: instant(cursor), ends_at: instant(1440) });
    return { date, potential, open };
  });
  // Never compare (or suggest releasing) blocks outside these seven days.
  const scoped = managed.filter(b => Date.parse(b.starts_at)<limit && Date.parse(b.ends_at)>first);
  const window = { p_from:new Date(first).toISOString(), p_to:new Date(limit).toISOString() };
  const plan = planBusy(window,busy,scoped,first);
  return { schedule, create:plan.create.length, release:plan.release.length, unchanged:plan.unchanged };
}

// The scheduler journals generated IDs before sending the requests.
export async function applyBusy(calendar: string, token: string, plan: BusyPlan, request: typeof fetch) {
  if (!calendar.endsWith('@group.calendar.google.com') || !token) throw new Error('Dedicated calendar required');
  if (plan.create.length + plan.release.length > 20) throw new Error('Review large change');
  const url = 'https://www.googleapis.com/calendar/v3/calendars/' + encodeURIComponent(calendar) + '/events';
  const options = { redirect: 'error' as const, cache: 'no-store' as const };
  const headers = { Authorization: 'Bearer ' + token };
  // Protect the new interval before attempting any releases. On an error,
  // reread both sources instead of replaying an old batch.
  for (const range of plan.create) {
    const id = range.id ?? 'mcab1' + randomUUID().replaceAll('-', '');
    if (!/^mcab1[0-9a-f]{32}$/.test(id)) throw new Error('Invalid block ID');
    const response = await request(url + '?sendUpdates=none&fields=id', {
      ...options, method: 'POST', headers: { ...headers, 'Content-Type': 'application/json' },
      signal: AbortSignal.timeout(10000),
      body: JSON.stringify({
        id,
        summary: 'Busy', visibility: 'private', transparency: 'opaque',
        start: { dateTime: range.starts_at }, end: { dateTime: range.ends_at },
        reminders: { useDefault: false },
        extendedProperties: { private: { membercheckBusy: range.starts_at + '/' + range.ends_at } },
      }),
    });
    if (!response.ok || (await response.json()).id !== id) throw new Error('Block not confirmed');
  }
  for (const block of plan.release) {
    if (!/^mcab1[0-9a-f]{32}$/.test(block.id) || !block.etag) throw new Error('Invalid managed block');
    const response = await request(url + '/' + block.id + '?sendUpdates=none', {
      ...options, method: 'DELETE', headers: { ...headers, 'If-Match': block.etag },
      signal: AbortSignal.timeout(10000),
    });
    if (!response.ok) throw new Error('Release not confirmed');
  }
}
