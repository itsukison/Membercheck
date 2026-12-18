export type Person = { id: string; name: string; color: string };
export type Place = { id: string; name: string };
export type Interval = { date: string; start: number; end: number };
export type CalendarEvent = Interval & {
  id: string;
  member: Person;
  locations: Place[];
  booking?: { reference: string; client: string; status: string };
};

export const palette: Record<string, string> = {
  '#ff4d94': 'var(--berry)',
  '#3b82f6': 'var(--blue)',
  '#10b981': 'var(--mint)',
  '#f59e0b': 'var(--peach)',
  '#8b5cf6': 'var(--lilac)',
};

export function swatch(color: string) {
  return palette[color?.toLowerCase()] ?? 'var(--blue)';
}

export function dateKey(date: Date) {
  return [date.getFullYear(), date.getMonth() + 1, date.getDate()].map(n => String(n).padStart(2, '0')).join('-');
}

export function shiftDate(date: Date, days: number) {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate() + days, 12);
}

export function weekOf(date: Date) {
  return Array.from({ length: 7 }, (_, i) => shiftDate(date, i - date.getDay()));
}

export function clock(minutes: number) {
  return [Math.floor(minutes / 60), minutes % 60].map(n => String(n).padStart(2, '0')).join(':');
}

export function timeRange(event: Interval) {
  return `${clock(event.start)}–${clock(event.end)}`;
}

export const firstMinute = 540;
export const lastStart = 1380;
export const midnight = 1440;
export const hourHeight = 108;

export function moveInterval(event: Interval, date: string, minutes: number, resize: boolean): Interval {
  if (resize) {
    const end = Math.min(midnight, Math.max(event.start + 30, event.end + minutes));
    return { date: event.date, start: event.start, end };
  }
  const duration = event.end - event.start;
  const start = Math.min(lastStart, midnight - duration, Math.max(0, event.start + minutes));
  return { date, start, end: start + duration };
}

type Block = { start: number; end: number; events: CalendarEvent[]; lane: number; width: number };

// Keep bookings visible beside availability. In a narrow week, overlapping
// events of the same kind share a stack. A day has room for individual lanes.
export function layoutDay(events: CalendarEvent[], compact: boolean) {
  const sorted = [...events].sort((a, b) => a.start - b.start || b.end - a.end || a.id.localeCompare(b.id));
  const blocks: Block[] = [];
  const tails = new Map<boolean, Block>();
  for (const event of sorted) {
    const kind = !!event.booking;
    const tail = tails.get(kind);
    if (compact && tail && event.start < tail.end) {
      tail.events.push(event);
      tail.end = Math.max(tail.end, event.end);
    } else {
      const block = { start: event.start, end: event.end, events: [event], lane: 0, width: 1 };
      tails.set(kind, block);
      blocks.push(block);
    }
  }

  // Reset lane widths at gaps so a single busy hour doesn't shrink the whole day.
  let cluster: Block[] = [];
  let ends: number[] = [];
  function finishCluster() {
    for (const block of cluster) block.width = ends.length;
    cluster = [];
    ends = [];
  }
  for (const block of blocks) {
    if (ends.every(end => end <= block.start)) finishCluster();
    const free = ends.findIndex(end => end <= block.start);
    block.lane = free === -1 ? ends.length : free;
    ends[block.lane] = block.end;
    cluster.push(block);
  }
  finishCluster();
  return blocks;
}
