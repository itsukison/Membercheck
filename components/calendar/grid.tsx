'use client';

import { useEffect, useRef, useState } from 'react';
import { CalendarEvent, Interval, clock, dateKey, firstMinute, hourHeight, lastStart, layoutDay, midnight, moveInterval, timeRange } from '@/lib/calendar';
import { describe, EventFace, eventStyle } from './events';
import { EventStack } from './event-stack';

type Props = {
  days: Date[];
  events: CalendarEvent[];
  schedule: CalendarEvent[];
  now: Date;
  owner: string;
  busy: boolean;
  add: (interval: Interval) => void;
  select: (event: CalendarEvent, deleting?: boolean) => void;
  move: (event: CalendarEvent, interval: Interval) => void;
  focusDay: (day: Date) => void;
};

type Drag = {
  original: CalendarEvent;
  pointerId: number;
  originX: number;
  originY: number;
  clientX: number;
  clientY: number;
  resize: boolean;
};

type Preview = {
  original: CalendarEvent;
  next: Interval;
  resize: boolean;
  dx: number;
  dy: number;
};

const pixels = (minutes: number) => minutes * hourHeight / 60;

export function Grid({ days, schedule, events, now, owner, busy, select, move, add, focusDay }: Props) {
  const scroll = useRef<HTMLDivElement>(null);
  const body = useRef<HTMLDivElement>(null);
  const drag = useRef<Drag | null>(null);
  const suppressClick = useRef(false);
  const [preview, setPreview] = useState<Preview | null>(null);
  const frame = useRef<number | null>(null);
  const target = useRef<Interval | null>(null);
  const start = Math.min(firstMinute, ...schedule.map(e => Math.floor(e.start / 60) * 60));
  const hours = Array.from({ length: (midnight - start) / 60 }, (_, i) => start + i * 60);
  const current = now.getHours() * 60 + now.getMinutes();
  const today = days.findIndex(day => dateKey(day) === dateKey(now));
  const showTime = current >= start && today >= 0;
  const week = days.length > 1;
  // Keep time bounds and lane geometry stable while filtering. Only the visible
  // cards in each stack change, so the remaining shoots keep their positions.
  const visible = new Set(events);
  const columns = days.map(day => {
    const date = dateKey(day);
    return { date, blocks: layoutDay(schedule.filter(event => event.date === date), week) };
  });
  const lanes = Math.max(1, ...columns.flatMap(col => col.blocks.map(b => b.width)));

  function begin(e: React.PointerEvent<HTMLButtonElement>, event: CalendarEvent) {
    suppressClick.current = false;
    const handle = e.target as HTMLElement;
    const resize = !!handle.closest('[data-resize]');
    if (busy || e.button !== 0 || !e.isPrimary || (e.pointerType === 'touch' && !resize && !handle.closest('[data-move]'))) return;
    const rect = body.current!.getBoundingClientRect();
    e.currentTarget.setPointerCapture(e.pointerId);
    drag.current = {
      original: event, pointerId: e.pointerId, resize,
      originX: e.clientX - rect.left, originY: e.clientY - rect.top,
      clientX: e.clientX, clientY: e.clientY,
    };
  }

  function track() {
    const active = drag.current;
    if (!active || !body.current || !scroll.current) return;
    const { original, originX, originY, clientX, clientY, resize } = active;
    const rect = body.current.getBoundingClientRect();
    const dx = clientX - rect.left - originX;
    const dy = clientY - rect.top - originY;
    if (!target.current && Math.hypot(dx, dy) < 5) return;
    suppressClick.current = true;

    const index = Math.floor((clientX - rect.left) / rect.width * days.length);
    const date = columns[Math.max(0, Math.min(days.length - 1, index))].date;
    const minutes = Math.round(dy / pixels(30)) * 30;
    const next = moveInterval(original, date, resize ? minutes : Math.max(start - original.start, minutes), resize);
    target.current = next;
    setPreview({ original, next, resize, dx, dy });

    const pane = scroll.current;
    const bounds = pane.getBoundingClientRect();
    const top = bounds.top + (week ? 70 : 0);
    const step = (cursor: number, low: number, high: number) =>
      Math.max(-12, Math.min(12, (Math.max(0, cursor - high + 36) - Math.max(0, low + 36 - cursor)) / 3));
    const before = pane.scrollTop;
    const left = pane.scrollLeft;
    pane.scrollBy(resize ? 0 : step(clientX, bounds.left, bounds.right), step(clientY, top, bounds.bottom));
    if (before !== pane.scrollTop || left !== pane.scrollLeft) frame.current = requestAnimationFrame(track);
  }

  function update(e: React.PointerEvent<HTMLButtonElement>) {
    if (drag.current?.pointerId !== e.pointerId) return;
    drag.current.clientX = e.clientX;
    drag.current.clientY = e.clientY;
    if (frame.current !== null) cancelAnimationFrame(frame.current);
    track();
  }

  function cancel() {
    if (frame.current !== null) cancelAnimationFrame(frame.current);
    drag.current = null;
    target.current = null;
    setPreview(null);
  }

  useEffect(() => {
    function escape(e: KeyboardEvent) {
      if (e.key === 'Escape' && drag.current) cancel();
    }
    window.addEventListener('keydown', escape);
    window.addEventListener('blur', cancel);
    return () => {
      window.removeEventListener('keydown', escape);
      window.removeEventListener('blur', cancel);
      if (frame.current !== null) cancelAnimationFrame(frame.current);
    };
  }, []);

  function drop(e: React.PointerEvent<HTMLButtonElement>) {
    if (drag.current?.pointerId !== e.pointerId) return;
    const { original } = drag.current;
    const next = target.current;
    cancel();
    if (next && (next.date !== original.date || next.start !== original.start || next.end !== original.end)) move(original, next);
  }

  return <div ref={scroll} className="grid-scroll" data-dragging={!!preview}>
    <div className="week-canvas" style={{ minWidth: week ? 764 : 62 + lanes * 116 }}>
      <div className="date-head">
        <div className="axis-label" aria-hidden="true"/>
        {days.map(day => <button key={dateKey(day)} onClick={() => focusDay(day)}
          aria-label={day.toDateString()} aria-current={dateKey(day) === dateKey(now) ? 'date' : undefined}>
          {day.toLocaleDateString('en-US', { weekday: 'short' })}<span>{day.getDate()}</span>
        </button>)}
      </div>
      <div className="flex relative">
        <div className="axis">
          {hours.map(hour => <div key={hour} style={{ height: hourHeight }}>{clock(hour)}</div>)}
          {showTime && <span style={{ top: pixels(current - start) }}>{clock(current)}</span>}
        </div>
        <div ref={body} className="flex flex-1 relative">
          {columns.map(({ date, blocks }) => <div className="day-track" key={date} data-today={date === dateKey(now)}>
            {hours.flatMap(hour => [hour, hour + 30]).map(minute => (
              <button key={minute} className="time-cell" style={{ height: pixels(30) }}
                tabIndex={-1} disabled={busy || minute > lastStart} aria-label={`Add availability ${date} ${clock(minute)}`}
                onClick={() => add({ date, start: minute, end: Math.min(midnight, minute + 60) })}>
                <span>+ {clock(minute)}</span>
              </button>
            ))}
            {blocks.map(block => {
              const items = block.events.filter(item => visible.has(item));
              if (!items.length) return null;
              const event = items[0];
              const active = preview?.original.id === event.id ? preview : null;
              const top = Math.min(...items.map(item => item.start));
              const bottom = active?.resize ? active.next.end : Math.max(...items.map(item => item.end));
              const position = {
                top: pixels(top - start) + 2, height: pixels(bottom - top) - 4,
                transform: active && !active.resize ? `translate3d(${active.dx}px, ${active.dy}px, 0)` : undefined,
                left: `calc(${block.lane * 100 / block.width}% + 2px)`, width: `calc(${100 / block.width}% - 4px)`,
              };
              if (items.length > 1) return <EventStack key={event.id} events={items} position={position}
                busy={busy} open={select}/>;
              const own = !event.booking && event.member.id === owner;
              const label = describe(event);
              return <button type="button" key={event.id} className="event" data-own={own}
                title={active ? undefined : label}
                data-action={active ? active.resize ? 'resize' : 'move' : undefined} aria-label={label} style={{ ...eventStyle(event), ...position }}
                onClick={e => {
                  if (!busy && !(own && suppressClick.current && e.detail)) select(event);
                  suppressClick.current = false;
                }}
                onContextMenu={e => { if (own && !busy) { e.preventDefault(); select(event, true); } }}
                onPointerDown={own ? e => begin(e, event) : undefined}
                onPointerMove={own ? update : undefined}
                onPointerUp={own ? drop : undefined}
                onPointerCancel={own ? cancel : undefined}
                onLostPointerCapture={own ? cancel : undefined}>
                <EventFace event={active ? { ...event, ...active.next } : event}/>
                {own && <span className="move-grip" data-move/>}
                {own && <span className="resize" data-resize/>}
                {active?.resize && <span className="resize-time">{timeRange(active.next)}</span>}
              </button>;
            })}
            {preview && !preview.resize && preview.next.date === date && <div className="move-preview"
              style={{ ...eventStyle(preview.original), top: pixels(preview.next.start - start) + 2,
                height: pixels(preview.next.end - preview.next.start) - 4 }}/>}
          </div>)}
          {showTime && <div className="now-line" style={{
            top: pixels(current - start), '--elapsed': `${100 * (today + .5) / days.length}%`,
          } as React.CSSProperties}/>}
        </div>
      </div>
    </div>
  </div>;
}
