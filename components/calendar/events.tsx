import { Camera, Clock3, MoreHorizontal } from 'lucide-react';
import { CalendarEvent, clock, swatch, timeRange } from '@/lib/calendar';

function eventName(event: CalendarEvent) {
  return event.booking?.client || event.member.name;
}

export function describe(event: CalendarEvent) {
  const { booking, member, locations } = event;
  const label = booking ? [booking.client, booking.reference, booking.status === 'confirmed' ? 'Confirmed' : 'Pending'] : ['Available'];
  return [...label, member.name, timeRange(event), ...locations.map(l => l.name)].join(' · ');
}

export function eventStyle(event: CalendarEvent) {
  return { '--swatch': swatch(event.member.color) } as React.CSSProperties;
}

export function EventFace({ event }: { event: CalendarEvent }) {
  const { booking } = event;
  const Icon = booking ? Camera : Clock3;
  const pending = booking && booking.status !== 'confirmed';
  return <span className={`swatch face ${booking ? 'shoot' : 'slot'}`}>
    <span className="face-head"><Icon size={16} fill="currentColor"/>{pending && <span>Pending</span>}<MoreHorizontal size={15}/></span>
    <span className="short-time">{clock(event.start)}</span>
    <span className="face-time">{timeRange(event)}</span>
    <strong>{eventName(event)}</strong>
  </span>;
}

type ListProps = { events: CalendarEvent[]; open: (event: CalendarEvent) => void };

export function EventList({ events, open }: ListProps) {
  return <div className="event-list">
    {events.map(event => <button key={event.id} className="event-card" style={eventStyle(event)}
      onClick={() => open(event)} title={describe(event)} aria-label={describe(event)}>
      <EventFace event={event}/>
    </button>)}
  </div>;
}
