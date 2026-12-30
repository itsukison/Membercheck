import { createHash } from 'node:crypto';

const digest = (value: string) => createHash('sha256').update(value).digest('hex');

type CalendarEvent = {
  id?: string;
  etag?: string;
  status?: string;
  transparency?: string;
  extendedProperties?: { private?: { membercheckBusy?: string } };
  start?: { dateTime?: string; date?: string };
  end?: { dateTime?: string; date?: string };
};

const instant = (value?: string) => {
  if (!value || !/(Z|[+-]\d\d:\d\d)$/.test(value) || !Number.isFinite(Date.parse(value)))
    throw new Error('Invalid calendar timestamp');
  return new Date(value).toISOString();
};

// Read only timing and change identifiers. The calendar cannot establish
// whether an event is a reservation, who is hosting or how much was paid.
export async function readCalendar(calendar: string, token: string, now: number, request = fetch) {
  const midnight = Math.floor((now + 9 * 3600000) / 86400000) * 86400000 - 9 * 3600000;
  const from = new Date(midnight - 86400000).toISOString();
  const to = new Date(midnight + 90 * 86400000).toISOString();
  const url = new URL('https://www.googleapis.com/calendar/v3/calendars/' + encodeURIComponent(calendar) + '/events');
  url.search = new URLSearchParams({
    timeMin: from, timeMax: to, singleEvents: 'true', showDeleted: 'false',
    maxResults: '250', fields: 'nextPageToken,items(id,etag,status,start,end,transparency,extendedProperties/private)',
  }).toString();
  const events = [];
  const managed = [];
  const seen = new Set<string>();
  let skipped = 0;
  for (let page = 0; page < 10; page++) {
    const response = await request(url, {
      headers: { Authorization: 'Bearer ' + token }, cache: 'no-store',
      signal: AbortSignal.timeout(10000), redirect: 'error',
    });
    if (!response.ok) throw new Error('Calendar unavailable');
    const data = await response.json() as { items?: CalendarEvent[]; nextPageToken?: string };
    if (!Array.isArray(data.items)) throw new Error('Incomplete calendar page');
    for (const item of data.items) {
      if (item.status === 'cancelled') continue;
      const marker = item.extendedProperties?.private?.membercheckBusy;
      if (/^mcab1[0-9a-f]{32}$/.test(item.id ?? '') !== (marker !== undefined))
        throw new Error('Cannot verify managed block');
      if (marker !== undefined && (item.status !== 'confirmed' || item.start?.date || item.transparency === 'transparent'))
        throw new Error('Managed block changed outside Membercheck');
      if (item.start?.date || item.status === 'tentative') { skipped++; continue; }
      if (item.status !== 'confirmed' || !item.id || !item.etag || seen.has(item.id))
        throw new Error('Inconsistent calendar page');
      seen.add(item.id);
      const start = instant(item.start?.dateTime);
      const end = instant(item.end?.dateTime);
      if (end <= start) throw new Error('Invalid time range');
      if (start < from || start >= to) continue;
      if (marker !== undefined) {
        if (marker !== start + '/' + end) throw new Error('Managed block moved outside Membercheck');
        managed.push({ id: item.id, etag: item.etag, starts_at: start, ends_at: end });
        continue;
      }
      if (item.transparency === 'transparent') { skipped++; continue; }
      events.push({
        event_key: digest(calendar + '\n' + item.id), revision: digest(item.etag),
        starts_at: start, ends_at: end,
      });
    }
    if (!data.nextPageToken) return {
      skipped, managed,
      snapshot: { p_started: new Date(now).toISOString(), p_from: from, p_to: to, p_events: events },
    };
    url.searchParams.set('pageToken', data.nextPageToken);
  }
  throw new Error('Calendar exceeds pilot limit');
}
