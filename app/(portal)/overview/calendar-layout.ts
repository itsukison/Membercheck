export type CalendarEvent = {
  id: string;
  memberId: string;
  date: string;
  start: number;
  end: number;
  type: 'availability' | 'booking';
  locationIds: string[];
  locationNames: string[];
  reference?: string;
  status?: string;
};

type Interval = { start: number; end: number };
type Segment = Interval & { event: CalendarEvent };
export type Block = Segment & { column: number; columns: number };

const byTime = (a: Interval, b: Interval) => a.start - b.start || b.end - a.end;

// The grid uses half-open intervals. Keep the original shift as the edit target,
// even when only a few minutes of it are visible on either side of a booking.
function visibleSegments(group: CalendarEvent[]) {
  const bookings = group.filter((e) => e.type === 'booking');
  const segments: Segment[] = [];
  for (const event of group) {
    let start = event.start;
    if (event.type === 'availability') {
      for (const booking of bookings) {
        if (booking.start >= event.end) break;
        if (booking.memberId !== event.memberId || booking.end <= start) continue;
        if (booking.start > start) segments.push({ event, start, end: booking.start });
        start = Math.max(start, booking.end);
      }
    }
    if (start < event.end) segments.push({ event, start, end: event.end });
  }
  return segments.sort(byTime);
}

// Give each connected set its own width. Pack the visible pieces, reserving
// a continuing member's previous lane before assigning simultaneous arrivals.
function placeGroup(group: CalendarEvent[]): Block[] {
  const segments = visibleSegments(group);
  const lanes: Segment[] = [];
  const placed = [];
  for (let i = 0; i < segments.length;) {
    const start = segments[i].start;
    const arrivals = [];
    while (i < segments.length && segments[i].start === start) {
      const segment = segments[i++];
      const column = lanes.findIndex(
        (lane) => lane.end === start && lane.event.memberId === segment.event.memberId,
      );
      if (column === -1) arrivals.push(segment);
      else {
        lanes[column] = segment;
        placed.push({ ...segment, column });
      }
    }
    for (const segment of arrivals) {
      const free = lanes.findIndex((lane) => lane.end <= start);
      const column = free === -1 ? lanes.length : free;
      lanes[column] = segment;
      placed.push({ ...segment, column });
    }
  }
  return placed.map((block) => ({ ...block, columns: lanes.length }));
}

export function layoutDay(events: CalendarEvent[]): Block[] {
  const sorted = events
    .filter((e) => e.end > e.start)
    .sort((a, b) => byTime(a, b) || a.id.localeCompare(b.id));
  const blocks: Block[] = [];
  for (let i = 0; i < sorted.length;) {
    const first = i;
    let end = sorted[i++].end;
    while (i < sorted.length && sorted[i].start < end) {
      end = Math.max(end, sorted[i++].end);
    }
    blocks.push(...placeGroup(sorted.slice(first, i)));
  }
  return blocks;
}
