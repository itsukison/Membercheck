'use client';

import { useState } from 'react';
import { Check, Clock3, MapPin, Repeat, Trash2 } from 'lucide-react';
import { Dialog } from '@/components/dialog';
import { CalendarEvent, Interval, Person, Place, clock, dateKey, firstMinute, lastStart, midnight, shiftDate, swatch, timeRange } from '@/lib/calendar';
import { createSlots, editSlot, removeSlot } from '@/lib/schedule-data';

export type Draft = Interval & { original?: CalendarEvent; deleting?: boolean };

type Props = {
  draft: Draft;
  locations: Place[];
  user: Person;
  close: () => void;
  saved: (message: string, date: string) => void;
};

function times(from: number, to: number, value: number) {
  const minutes = new Set([value]);
  for (let m = from; m <= to; m += 30) minutes.add(m);
  return [...minutes].sort((a, b) => a - b).map(m => <option value={m} key={m}>{clock(m)}</option>);
}

export function Availability({ draft, user, locations, close, saved }: Props) {
  const { original } = draft;
  const owner = original?.member ?? user;
  const editable = owner.id === user.id && !original?.booking;
  const [date, setDate] = useState(draft.date);
  const [start, setStart] = useState(draft.start);
  const [end, setEnd] = useState(draft.end);
  const [selected, setSelected] = useState(() => (original?.locations ?? locations).map(l => l.id));
  const [repeat, setRepeat] = useState(false);
  const [deleting, setDeleting] = useState(draft.deleting);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (busy || !editable) return;
    if (!deleting && end <= start) return setError('Choose an end time after the start.');
    if (!deleting && !selected.length) return setError('Choose at least one location.');
    setError('');
    setBusy(true);
    try {
      if (original && deleting) {
        await removeSlot(original);
        saved('Availability deleted', original.date);
      } else if (original) {
        await editSlot(original, { date, start, end }, selected);
        saved('Availability updated', date);
      } else {
        const intervals = Array.from({ length: repeat ? 4 : 1 }, (_, i) => ({
          date: dateKey(shiftDate(new Date(date + 'T12:00:00'), 7 * i)), start, end,
        }));
        await createSlots(owner.id, intervals, selected);
        saved(repeat ? 'Added 4 weekly slots' : 'Availability added', date);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save availability.');
      setBusy(false);
    }
  }

  const title = deleting ? 'Delete availability?' : !editable ? 'Availability' : original ? 'Edit availability' : 'Add availability';
  const earliest = Math.min(firstMinute, Math.floor(draft.start / 30) * 30);
  return (
    <Dialog title={title} close={close} busy={busy} context={owner.name}
      icon={deleting ? Trash2 : Clock3} color={deleting ? 'var(--berry)' : swatch(owner.color)}>
      <form onSubmit={submit} className="space-y-5">
        {editable && !deleting ? <>
          <label className="block">Date
            <input type="date" required className="field" value={date} onChange={e => setDate(e.target.value)}/>
          </label>
          <div className="grid grid-cols-2 gap-3">
            <label>Start time
              <select className="field" value={start} onChange={e => {
                const next = Number(e.target.value);
                setStart(next);
                if (end <= next) setEnd(Math.min(midnight, next + 60));
              }}>{times(earliest, lastStart, start)}</select>
            </label>
            <label>End time
              <select className="field" value={end} onChange={e => setEnd(Number(e.target.value))}>
                {times(earliest + 30, midnight, end)}
              </select>
            </label>
          </div>
          <fieldset>
            <legend className="text-[13px] font-medium mb-2">Locations</legend>
            <div className="flex flex-wrap gap-2 max-h-40 overflow-auto p-1">
              {locations.map(l => {
                const checked = selected.includes(l.id);
                return <button key={l.id} type="button" aria-pressed={checked} className="btn location-choice"
                  onClick={() => setSelected(checked ? selected.filter(id => id !== l.id) : [...selected, l.id])}>
                  {checked ? <Check size={14}/> : <MapPin size={14}/>}{l.name}
                </button>;
              })}
            </div>
          </fieldset>
          {!original && <label className="flex items-center gap-2">
            <input type="checkbox" checked={repeat} onChange={e => setRepeat(e.target.checked)}/>
            <Repeat size={15}/> Repeat for the next 3 weeks
          </label>}
        </> : <div className="rounded-2xl p-4 bg-mist space-y-2">
          <strong>{new Date(draft.date + 'T12:00:00').toLocaleDateString('en-US', { dateStyle: 'medium' })} · {timeRange(draft)}</strong>
          <p>{original?.locations.map(l => l.name).join(', ')}</p>
        </div>}
        {error && <p role="alert" className="notice">{error}</p>}
        <footer className="flex gap-2 items-center justify-end">
          {original && editable && !deleting &&
            <button type="button" className="icon-button danger mr-auto" aria-label="Delete availability" disabled={busy}
              onClick={() => { setDeleting(true); setError(''); }}><Trash2 size={16}/></button>}
          <button className="btn" type="button" disabled={busy} onClick={close}>{editable ? 'Cancel' : 'Close'}</button>
          {editable && <button className={deleting ? 'btn danger' : 'btn primary'} disabled={busy} type="submit">
            {busy ? 'Saving…' : deleting ? 'Delete' : repeat ? 'Save 4 slots' : 'Save'}
          </button>}
        </footer>
      </form>
    </Dialog>
  );
}
