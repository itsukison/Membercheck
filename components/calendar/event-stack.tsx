import { useEffect, useRef, useState, type CSSProperties, type PointerEvent } from 'react';
import { Layers, MoreHorizontal } from 'lucide-react';
import { CalendarEvent, clock, timeRange } from '@/lib/calendar';
import { describe, EventFace, eventStyle } from './events';

type Props = {
  events: CalendarEvent[];
  position: CSSProperties;
  busy: boolean;
  open: (event: CalendarEvent) => void;
};

// Offsets are fractions of one card. Small stacks interlock, larger ones form a ring.
function placement(i: number, count: number) {
  if (count === 2) return i ? [.22, .35, 9] : [-.22, -.35, -12];
  if (count === 3) return [[0, -.5, -22], [.28, .48, -8], [-.28, .48, 8]][i];
  const angle = i * 2 * Math.PI / count;
  const radius = .48 + (count - 4) * .09;
  return [Math.sin(angle) * radius, -Math.cos(angle) * radius * 1.84, -14 - 17 * Math.cos(angle) - 6 * Math.sin(angle)];
}

function anchor(button: HTMLElement, count: number, pointerY?: number) {
  const grid = button.closest('.grid-scroll')!;
  const bounds = grid.getBoundingClientRect();
  const header = grid.querySelector('.date-head')!.getBoundingClientRect();
  const rect = button.getBoundingClientRect();
  const width = Math.min(196, Math.max(148, rect.width));
  const height = Math.round(width * .5);
  const marginX = width * (count <= 3 ? .87 : 1.12 + (count - 4) * .09);
  // Include the spring overshoot while the top card clears the sticky header.
  const marginY = height * (count <= 3 ? 1.34 : 1.76 + (count - 4) * .16) + 12;
  const gutter = parseFloat(getComputedStyle(grid).getPropertyValue('--gutter'));
  const dock = parseFloat(getComputedStyle(grid.querySelector('.week-canvas')!).paddingBottom);
  const clamp = (n: number, min: number, max: number) => min > max ? (min + max) / 2 : Math.min(max, Math.max(min, n));
  // Long shifts can span more than a screen. Open near the pointer in the visible part.
  const y = rect.height > height * 2 && pointerY !== undefined ? pointerY : rect.top + rect.height / 2;
  const availableWidth = bounds.width - gutter - 16;
  const availableHeight = bounds.bottom - dock - header.bottom - 16;
  // On smaller screens and for very large groups the same buttons form a scrollable list.
  if (count > 8 || marginX * 2 > availableWidth || marginY * 2 > availableHeight) {
    const w = Math.min(240, availableWidth);
    const h = Math.min(availableHeight, 344, count * 78 + 8);
    return {
      list: true,
      style: {
        '--card-w': w + 'px', '--card-h': h + 'px',
        '--cx': clamp(rect.left + rect.width / 2, bounds.left + gutter + w/2 + 8, bounds.right - w/2 - 8) - rect.left + 'px',
        '--cy': clamp(y, header.bottom + h/2 + 8, bounds.bottom - dock - h/2 - 8) - rect.top + 'px',
      },
    };
  }
  return { list: false, style: {
    '--card-w': width + 'px', '--card-h': height + 'px',
    '--bridge-w': marginX * 1.5 + 'px', '--bridge-h': marginY * 1.5 + 'px',
    '--cx': clamp(rect.left + rect.width / 2, bounds.left + gutter + marginX, bounds.right - marginX) - rect.left + 'px',
    '--cy': clamp(y, header.bottom + marginY, bounds.bottom - dock - marginY) - rect.top + 'px',
  } };
}

export function EventStack({ events, position, busy, open }: Props) {
  const [center, setCenter] = useState<ReturnType<typeof anchor>>();
  const [front, setFront] = useState<number>();
  const unfoldingUntil = useRef(0);
  const first = events[0];
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const cards = center?.list ? events : events.slice(0, 8);
  const depth = Math.min(cards.length - 1, 3);
  const end = Math.max(...events.map(e => e.end));

  function collapse() {
    setCenter(undefined);
    setFront(undefined);
  }

  useEffect(() => {
    if (!center) return;
    function outside(e: Event) {
      if (!root.current?.contains(e.target as Node)) collapse();
    }
    function escape(e: KeyboardEvent) {
      if (e.key !== 'Escape') return;
      if (root.current?.contains(document.activeElement)) trigger.current?.focus({ preventScroll: true });
      collapse();
    }
    document.addEventListener('pointerdown', outside);
    document.addEventListener('keydown', escape);
    window.addEventListener('resize', collapse);
    return () => {
      document.removeEventListener('pointerdown', outside);
      document.removeEventListener('keydown', escape);
      window.removeEventListener('resize', collapse);
    };
  }, [center]);

  function enter(e: PointerEvent<HTMLDivElement>) {
    if (center || busy || e.pointerType === 'touch' || e.buttons) return;
    unfoldingUntil.current = e.timeStamp + 240;
    setCenter(anchor(e.currentTarget, events.length, e.clientY));
  }

  function explore(e: PointerEvent<HTMLDivElement>) {
    if (!center || center.list || e.timeStamp < unfoldingUntil.current) return;
    const index = (e.target as Element).closest<HTMLElement>('[data-layer]')?.dataset.layer;
    setFront(index === undefined ? undefined : Number(index));
  }

  return <div ref={root} className="event event-stack" data-open={!!center} data-list={center?.list}
    style={{ ...position, ...eventStyle(first), ...center?.style }}
    onPointerEnter={enter} onPointerMove={explore}
    onPointerLeave={e => {
      if (e.pointerType !== 'touch' && !e.currentTarget.querySelector(':focus-visible')) collapse();
    }}
    onBlur={e => { if (!e.currentTarget.contains(e.relatedTarget)) collapse(); }}>
    <button ref={trigger} type="button" className="face stack-summary" aria-expanded={!!center}
      disabled={busy} style={{ bottom: depth * 5 }}
      onClick={e => {
        if (center) collapse();
        else setCenter(anchor(root.current!, events.length, e.detail ? e.clientY : undefined));
      }}>
      <span className="face-head"><Layers size={16} fill="currentColor"/><MoreHorizontal size={15}/></span>
      <span className="short-time">{clock(first.start)}</span>
      <span className="face-time">{timeRange({ ...first, end })}</span>
      <strong>{events.length} {first.booking ? 'shoots' : 'slots'}</strong>
    </button>
    <div className="stack-cards">
      {cards.map((event, i) => {
        const [x, y, tilt] = center?.list ? [0, 0, 0] : placement(i, cards.length);
        return <button type="button" key={event.id} data-layer={i} data-front={front === i}
          className="stack-layer" aria-label={describe(event)} aria-hidden={!center}
          disabled={!center || busy}
          onFocus={() => setFront(i)}
          onClick={() => { collapse(); open(event); }}
          style={{
            ...eventStyle(event), '--x': x * 100 + '%', '--y': y * 100 + '%', '--tilt': tilt + 'deg',
            '--step': Math.min(i, depth), '--depth': depth, '--order': cards.length - i,
          } as CSSProperties}>
          <EventFace event={event}/>
        </button>;
      })}
    </div>
  </div>;
}
