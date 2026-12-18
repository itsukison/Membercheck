'use client';

import { useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { ChevronDown, ChevronLeft, ChevronRight, Plus, Search, SlidersHorizontal } from 'lucide-react';
import { useAuth } from '@/lib/AuthContext';
import { useIsMobile } from '@/hooks/use-mobile';
import { CalendarEvent, Interval, dateKey, firstMinute, shiftDate, swatch, weekOf } from '@/lib/calendar';
import { changeTime, readWeek } from '@/lib/schedule-data';
import { Availability, Draft } from '@/components/calendar/availability';
import { describe, EventList } from '@/components/calendar/events';
import { Grid } from '@/components/calendar/grid';
import './calendar.css';

type View = 'Week' | 'Day' | 'Agenda';
type Schedule = Awaited<ReturnType<typeof readWeek>>;
type Result = { start: string; revision: number; data?: Schedule; error?: string };

export default function Overview() {
  const { member } = useAuth();
  const router = useRouter();
  const mobile = useIsMobile();
  const [now, setNow] = useState(() => new Date());
  const [focus, setFocus] = useState(now);
  const [choice, setChoice] = useState<View>();
  const [revision, setRevision] = useState(0);
  const [result, setResult] = useState<Result>();
  const [selected, setSelected] = useState<string[] | null>(null);
  const [kind, setKind] = useState('All');
  const [query, setQuery] = useState('');
  const [searchOpen, setSearchOpen] = useState(false);
  const [filters, setFilters] = useState(false);
  const searchRef = useRef<HTMLDivElement>(null);
  const [draft, setDraft] = useState<Draft>();
  const [pendingMove, setPendingMove] = useState<CalendarEvent>();
  const [notice, setNotice] = useState('');
  const [failure, setFailure] = useState('');
  const filterRef = useRef<HTMLDivElement>(null);

  const view = choice ?? (mobile ? 'Day' : 'Week');
  const week = weekOf(focus);
  const start = dateKey(week[0]);
  const end = dateKey(week[6]);
  const days = view === 'Day' ? [focus] : week;
  const data = result?.start === start ? result.data : undefined;
  const loading = result?.start !== start || result?.revision !== revision;
  const busy = loading || !!pendingMove;

  useEffect(() => {
    const controller = new AbortController();
    readWeek(start, end, controller.signal).then(data => {
      if (!controller.signal.aborted) setResult({ start, revision, data });
    }).catch(error => {
      if (!controller.signal.aborted) setResult({ start, revision, error: error.message });
    });
    return () => controller.abort();
  }, [start, end, revision]);

  useEffect(() => {
    const timer = setInterval(() => setNow(new Date()), 30000);
    function dismiss(e: PointerEvent) {
      if (!searchRef.current?.contains(e.target as Node)) setSearchOpen(false);
      if (!filterRef.current?.contains(e.target as Node)) setFilters(false);
    }
    document.addEventListener('pointerdown', dismiss);
    return () => {
      clearInterval(timer);
      document.removeEventListener('pointerdown', dismiss);
    };
  }, []);

  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => setNotice(''), 3000);
    return () => clearTimeout(timer);
  }, [notice]);

  if (!member) return null;
  const members = data?.members ?? [];
  const filterActive = selected !== null || kind !== 'All';
  const schedule = (data?.events ?? [])
    .map(event => event.id === pendingMove?.id ? pendingMove : event)
    .filter(event => view !== 'Day' || event.date === dateKey(focus));
  const events = schedule.filter(event => {
    if (selected && !selected.includes(event.member.id)) return false;
    if (kind !== 'All' && !!event.booking !== (kind === 'Bookings')) return false;
    return describe(event).toLowerCase().includes(query.trim().toLowerCase());
  }).sort((a,b) => a.start - b.start);
  const step = view === 'Day' ? 1 : 7;
  const month = (date: Date) => date.toLocaleDateString('en-US', { month: 'short' });
  const last = days[days.length - 1];
  const range = days[0].getMonth() === last.getMonth()
    ? last.toLocaleDateString('en-US', { month: 'long', year: 'numeric' })
    : `${month(days[0])}${days[0].getFullYear() === last.getFullYear() ? '' : ' ' + days[0].getFullYear()} – ${month(last)} ${last.getFullYear()}`;

  function showDay(day: Date) {
    setFocus(day);
    setChoice('Day');
  }

  function select(event: CalendarEvent, deleting = false) {
    if (event.booking) router.push(`/bookings/${event.id}`);
    else setDraft({ ...event, original: event, deleting });
  }

  function refresh() {
    setFailure('');
    setRevision(r => r + 1);
  }

  function saved(message: string, date: string) {
    setDraft(undefined);
    setFocus(new Date(date + 'T12:00:00'));
    setNotice(message);
    refresh();
  }

  async function move(event: CalendarEvent, next: Interval) {
    if (busy || event.booking || event.member.id !== member?.id) return;
    const moved = { ...event, ...next };
    setPendingMove(moved);
    try {
      await changeTime(event, next);
      setResult(previous => {
        if (!previous?.data || previous.start !== start) return previous;
        const events = previous.data.events.map(item => item.id === moved.id ? moved : item);
        return { ...previous, data: { ...previous.data, events } };
      });
      setNotice('Availability updated');
      refresh();
    } catch (error) {
      setFailure(error instanceof Error ? error.message : 'Could not update availability.');
    } finally {
      setPendingMove(undefined);
    }
  }

  return <>
    <header className="calendar-tools" onKeyDown={e => {
      if (e.key === 'Escape') {
        setFilters(false);
        setSearchOpen(false);
      }
    }}>
      <div className="date-tools">
        <button className="btn" onClick={() => setFocus(new Date())}>Today</button>
        <div className="arrows">
          <button aria-label="Previous" onClick={() => setFocus(shiftDate(focus, -step))}><ChevronLeft size={17}/></button>
          <button aria-label="Next" onClick={() => setFocus(shiftDate(focus, step))}><ChevronRight size={17}/></button>
        </div>
        <h1>
          <label>
            {range}<ChevronDown size={15}/>
            <input type="date" aria-label="Jump to date" value={dateKey(focus)}
              onClick={e => e.currentTarget.showPicker?.()}
              onChange={e => { if (e.target.value) setFocus(new Date(e.target.value + 'T12:00:00')); }}/>
          </label>
        </h1>
      </div>
      <div className="segmented">
        {(['Day', 'Week', 'Agenda'] as const).map(option =>
          <button key={option} aria-pressed={option === view} onClick={() => setChoice(option)}>{option}</button>)}
      </div>
      <div className="calendar-actions">
        <div className="relative" ref={searchRef}>
          <button className="icon-button" aria-label="Search calendar" data-active={!!query.trim()}
            aria-expanded={searchOpen} onClick={() => { setSearchOpen(!searchOpen); setFilters(false); }}>
            <Search size={18}/>
          </button>
          {searchOpen && <div className="popover calendar-search">
            <input autoFocus type="search" placeholder="Name, reference or location" aria-label="Search events"
              value={query} onChange={e => setQuery(e.target.value)}/>
            <div className="filter-footer">
              <span role="status">{events.length} results</span>
              <button onClick={() => { setQuery(''); setSearchOpen(false); }}>Clear search</button>
            </div>
          </div>}
        </div>
        <div className="relative" ref={filterRef}>
          <button className="icon-button" data-active={filterActive} aria-label="Filter calendar"
            aria-expanded={filters} onClick={() => { setFilters(!filters); setSearchOpen(false); }}>
            <SlidersHorizontal size={17}/>
          </button>
          {filters && <div className="popover filters">
            <div className="segmented">
              {['All', 'Bookings', 'Availability'].map(option => <button key={option} aria-pressed={kind === option} onClick={() => setKind(option)}>{option}</button>)}
            </div>
            <div className="flex justify-between my-3 px-1">
              <button onClick={() => setSelected(null)}>Everyone</button>
              <button onClick={() => setSelected([member.id])}>Only me</button>
            </div>
            <div className="filter-members">{members.map(m => <label key={m.id}>
              <span style={{ background: swatch(m.color) }}/>{m.name}
              <input type="checkbox" checked={!selected || selected.includes(m.id)} onChange={e => {
                const ids = selected ?? members.map(person => person.id);
                const next = e.target.checked ? [...ids, m.id] : ids.filter(id => id !== m.id);
                setSelected(next.length === members.length ? null : next);
              }}/>
            </label>)}</div>
            <div className="filter-footer">
              <span role="status">{events.length} results</span>
              <button disabled={!filterActive} onClick={() => { setKind('All'); setSelected(null); }}>Reset</button>
              <button className="btn primary" onClick={() => setFilters(false)}>Done</button>
            </div>
          </div>}
        </div>
        <button className="icon-button primary" title="Add availability" aria-label="Add availability" disabled={busy || !data}
          onClick={() => setDraft({ date: dateKey(focus), start: firstMinute, end: firstMinute + 60 })}><Plus size={21}/></button>
      </div>
    </header>
    {view === 'Day' && <div className="week-strip">
      {week.map(day => <button key={dateKey(day)} aria-pressed={dateKey(day) === dateKey(focus)} onClick={() => showDay(day)}>
        {day.toLocaleDateString('en-US', { weekday: 'short' })}<strong>{day.getDate()}</strong>
      </button>)}
    </div>}
    {(failure || (!loading && result?.error)) && <div role="alert" className="notice flex justify-between">{failure || result?.error}<button onClick={refresh}>Reload</button></div>}
    {busy && <div role="status" className="calendar-message">{pendingMove ? 'Saving…' : 'Loading calendar…'}</div>}
    {!busy && notice && <div role="status" className="calendar-message">{notice}</div>}
    {data && (view === 'Agenda' ? <section className="agenda" key={start}>
      {!events.length && <p className="muted text-center py-16">No matching events this week.</p>}
      {days.map(day => {
        const items = events.filter(e => e.date === dateKey(day));
        if (!items.length) return null;
        return <article key={dateKey(day)}>
          <h2><button onClick={() => showDay(day)}>{day.toLocaleDateString('en-US', { weekday: 'long', month: 'short', day: 'numeric' })}</button></h2>
          <EventList events={items} open={select}/>
        </article>;
      })}
    </section> : <Grid days={days} schedule={schedule} events={events} now={now} owner={member.id} busy={busy}
      add={setDraft} select={select} move={move} focusDay={showDay}/>)}
    {draft && data && <Availability draft={draft} user={member} locations={data.locations} close={() => setDraft(undefined)} saved={saved}/>}
  </>;
}
