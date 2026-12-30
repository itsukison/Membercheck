import React, { useEffect, useRef } from 'react';
import { CalendarDays, List, X } from 'lucide-react';
import type { Block, CalendarEvent } from './calendar-layout';

type Member = { name: string; id: string; color: string };

const colors: Record<string, [string, string]> = {
  '#ff4d94': ['#ac175b', '#fce7f3'],
  '#3b82f6': ['#1d4ed8', '#eaf2ff'],
  '#10b981': ['#047857', '#e1f6ed'],
  '#f59e0b': ['#984509', '#fef3d6'],
  '#8b5cf6': ['#6d28d9', '#f0ebff'],
};
function palette(color: string) {
  const [ink, tint] = colors[color] ?? colors['#3b82f6'];
  return { '--accent': color, '--ink': ink, '--tint': tint } as React.CSSProperties;
}

const time = (m: number) =>
  String(Math.floor(m / 60)).padStart(2, '0') + ':' + String(m % 60).padStart(2, '0');
const range = ({ start, end }: { start: number; end: number }) => time(start) + '–' + time(end);
const status = (event: CalendarEvent) =>
  event.type === 'availability' ? 'Available' : event.status === 'confirmed' ? 'Booked' : 'Pending';

export function ScheduleBlock({
  block,
  member,
  firstMinute,
  canEdit,
  resizing,
  onResize,
  onContext,
  onDragStart,
  onOpen,
}: {
  block: Block;
  member: Member;
  firstMinute: number;
  canEdit: boolean;
  resizing: boolean;
  onResize: (startY: number) => void;
  onContext: (e: React.MouseEvent) => void;
  onDragStart: (e: React.DragEvent) => void;
  onOpen: () => void;
}) {
  const { event, column, columns, start, end } = block;
  const reserved = event.type === 'booking';
  const own = canEdit && !reserved;
  const locations = event.locationNames.filter(Boolean).join(', ');
  const split = !reserved && (start !== event.start || end !== event.end);
  const label = [
    member.name,
    status(event),
    range(block),
    event.reference,
    locations,
    split && 'Full shift ' + range(event),
    own && 'Drag to move the full shift',
  ]
    .filter(Boolean)
    .join(' · ');
  const height = end - start;
  return (
    <div
      className={`schedule-block ${reserved ? 'reserved' : ''}`}
      style={{
        ...palette(member.color),
        top: start - firstMinute,
        height: height > 2 ? height - 1 : height,
        left: `calc(${(100 * column) / columns}% + 1px)`,
        width: `calc(${100 / columns}% - 2px)`,
        cursor: own ? 'grab' : 'pointer',
      }}
    >
      <button
        type="button"
        title={label}
        aria-label={label}
        draggable={own && !resizing}
        onDragStart={onDragStart}
        onClick={onOpen}
        onContextMenu={own ? onContext : undefined}
        className="absolute inset-0 w-full h-full text-left cursor-[inherit]"
      >
        <span className="block-label">
          <span className="who">{member.name.split(' ')[0]}</span>
          <span className="state">{status(event)}</span>
          <span className="when">{range(block)}</span>
          {locations && (
            <span className="where">
              {event.locationNames.length > 1 ? event.locationNames.length + ' locations' : locations}
            </span>
          )}
        </span>
      </button>
      {own && end === event.end && height >= 16 && (
        <span
          className="absolute bottom-0 inset-x-0 h-1.5 cursor-ns-resize hover:bg-black/15"
          onMouseDown={(e) => {
            e.stopPropagation();
            e.preventDefault();
            onResize(e.clientY);
          }}
        />
      )}
    </div>
  );
}

export function DayHeading({ day, today, onOpen }: { day: Date; today: boolean; onOpen: () => void }) {
  return (
    <button
      className="day-heading"
      type="button"
      aria-current={today ? 'date' : undefined}
      aria-label={'View schedule for ' + day.toLocaleDateString('en-US', { dateStyle: 'full' })}
      onClick={onOpen}
    >
      {day.toLocaleDateString('en-US', { weekday: 'short' })}
      <strong>{day.getDate()}</strong>
      <List size={14} aria-hidden className="opacity-60" />
    </button>
  );
}

export function ScheduleDetails({
  day,
  events,
  blocks,
  members,
  bookingId,
  onClose,
  onShift,
  currentId,
}: {
  day: Date;
  events: CalendarEvent[];
  blocks: Block[];
  members: Member[];
  bookingId?: string;
  onClose: () => void;
  onShift: (event: CalendarEvent) => void;
  currentId?: string;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const node = dialog.current!;
    node.showModal();
    return () => node.close();
  }, []);
  const sorted = [...events].sort((a, b) => a.start - b.start);
  const bookings = sorted.filter((e) => e.type === 'booking' && (!bookingId || e.id === bookingId));
  const shifts = sorted.filter(
    (e) =>
      e.type === 'availability' &&
      (!bookingId || bookings.some((b) => b.memberId === e.memberId && b.start < e.end && b.end > e.start)),
  );
  return (
    <dialog
      ref={dialog}
      onCancel={onClose}
      aria-labelledby="schedule-title"
      className="m-auto w-[min(28rem,92vw)] max-h-[85dvh] rounded-xl bg-white p-5 text-neutral-900 shadow-lg backdrop:bg-black/30"
    >
      <div className="flex items-center justify-between gap-3">
        <h2 id="schedule-title" className="text-lg font-semibold">
          {day.toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric' })}
        </h2>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close schedule"
          className="p-2 rounded hover:bg-neutral-100"
        >
          <X size={18} />
        </button>
      </div>
      {bookings.length + shifts.length === 0 && <p className="mt-4 text-sm">No events to show.</p>}
      {[bookings, shifts].map(
        (rows, i) =>
          rows.length > 0 && (
            <section key={i} className="mt-4">
              <h3 className="text-xs font-semibold text-neutral-600 mb-2">
                {i === 0 ? (bookingId ? 'Booking' : 'Bookings') : 'Full shifts'}
              </h3>
              <div className="space-y-2">
                {rows.map((event) => {
                  const member = members.find((m) => m.id === event.memberId);
                  if (!member) return null;
                  const open = blocks.filter((block) => block.event.id === event.id);
                  const content = (
                    <>
                      <span className="flex flex-wrap justify-between gap-x-2 font-semibold">
                        <span>{member.name}</span>
                        <span className="tabular-nums">{range(event)}</span>
                      </span>
                      {event.type === 'booking' && (
                        <span className="flex items-center gap-1.5 mt-1">
                          <CalendarDays className="shrink-0" size={14} />
                          {event.status === 'pending_reschedule_confirmation'
                            ? 'Reschedule pending'
                            : status(event)}{' '}
                          · {event.reference}
                        </span>
                      )}
                      {event.type === 'availability' && (
                        <span className="block mt-1">
                          {open.length ? 'Open ' + open.map(range).join(', ') : 'Fully reserved'}
                        </span>
                      )}
                      <span className="block mt-1">{event.locationNames.filter(Boolean).join(', ')}</span>
                    </>
                  );
                  const className =
                    'block w-full text-left bg-[var(--tint)] text-[var(--ink)] rounded-lg p-3 text-sm [overflow-wrap:anywhere]';
                  return event.type === 'booking' ? (
                    <div key={event.id} style={palette(member.color)} className={className}>
                      {content}
                    </div>
                  ) : (
                    <button
                      key={event.id}
                      type="button"
                      style={palette(member.color)}
                      className={className + ' hover:brightness-95'}
                      onClick={() => onShift(event)}
                    >
                      {content}
                      <span className="block mt-2 font-medium underline">
                        {currentId === member.id ? 'Edit' : 'View'} shift
                      </span>
                    </button>
                  );
                })}
              </div>
            </section>
          ),
      )}
    </dialog>
  );
}
