import { supabase } from './supabase';
import type { CalendarEvent, Interval, Person, Place } from './calendar';

export async function readWeek(start: string, end: string, signal: AbortSignal) {
  const [team, places, slots, bookings] = await Promise.all([
    supabase.from('members').select('id, name, color').order('created_at').abortSignal(signal),
    supabase.from('locations').select('id, name').order('sort_order').abortSignal(signal),
    supabase.from('availability_slots')
      .select('id, member_id, date, start_minutes, end_minutes, availability_slot_locations(location_id)')
      .gte('date', start).lte('date', end).abortSignal(signal),
    supabase.from('staff_bookings')
      .select('id, reference, assigned_member_id, date, start_minutes, end_minutes, location_id, client_name, status')
      .gte('date', start).lte('date', end)
      .in('status', ['pending_confirmation', 'confirmed', 'pending_reschedule_confirmation']).abortSignal(signal),
  ]);
  const error = team.error || places.error || slots.error || bookings.error;
  if (error) throw new Error(error.message);
  const members: Person[] = team.data ?? [];
  const locations: Place[] = places.data ?? [];
  const people = new Map(members.map(m => [m.id, m]));
  const events: CalendarEvent[] = [];
  for (const row of slots.data ?? []) {
    const member = people.get(row.member_id);
    if (!member) continue;
    const ids = new Set(row.availability_slot_locations.map(link => link.location_id));
    events.push({
      id: row.id, member, date: row.date, start: row.start_minutes, end: row.end_minutes,
      locations: locations.filter(place => ids.has(place.id)),
    });
  }
  for (const row of bookings.data ?? []) {
    const member = people.get(row.assigned_member_id);
    if (!member) continue;
    events.push({
      id: row.id, member, date: row.date, start: row.start_minutes, end: row.end_minutes,
      locations: locations.filter(place => place.id === row.location_id),
      booking: { reference: row.reference, client: row.client_name, status: row.status },
    });
  }
  return { events, members, locations };
}

function fields(interval: Interval) {
  return { date: interval.date, start_minutes: interval.start, end_minutes: interval.end };
}

export async function changeTime(event: CalendarEvent, next: Interval) {
  const { error } = await supabase.from('availability_slots').update(fields(next))
    .eq('member_id', event.member.id).eq('id', event.id)
    .match(fields(event)).select('id').single();
  if (error) throw new Error(error.message);
}

export async function removeSlot(event: CalendarEvent) {
  const { error } = await supabase.from('availability_slots').delete()
    .eq('member_id', event.member.id).eq('id', event.id).match(fields(event)).select('id').single();
  if (error) throw new Error(error.message);
}

export async function createSlots(memberId: string, intervals: Interval[], placeIds: string[]) {
  // Batch repeats together. The slot FK cascades to its location links on cleanup.
  const { data, error } = await supabase.from('availability_slots')
    .insert(intervals.map(interval => ({ member_id: memberId, ...fields(interval) }))).select('id');
  if (error) throw new Error(error.message);
  const links = data.flatMap(row => placeIds.map(location_id => ({ availability_slot_id: row.id, location_id })));
  const result = await supabase.from('availability_slot_locations').insert(links);
  if (result.error) {
    const cleanup = await supabase.from('availability_slots').delete().eq('member_id', memberId).in('id', data.map(row => row.id));
    if (cleanup.error) throw new Error('Some slots may have been saved without locations. Check the calendar before retrying.');
    throw new Error(result.error.message);
  }
}

export async function editSlot(event: CalendarEvent, next: Interval, placeIds: string[]) {
  const previous = event.locations.map(location => location.id);
  const added = placeIds.filter(id => !previous.includes(id));
  const removed = previous.filter(id => !placeIds.includes(id));
  const links = () => supabase.from('availability_slot_locations');
  const unlink = (ids: string[]) => links().delete().eq('availability_slot_id', event.id).in('location_id', ids);
  await changeTime(event, next);
  let inserted = false;
  try {
    if (added.length) {
      const { error } = await links().insert(added.map(location_id => ({ availability_slot_id: event.id, location_id })));
      if (error) throw new Error(error.message);
      inserted = true;
    }
    if (removed.length) {
      const { error } = await unlink(removed);
      if (error) throw new Error(error.message);
    }
  } catch (error) {
    const cleanup = inserted && await unlink(added);
    await changeTime({ ...event, ...next }, event);
    if (cleanup && cleanup.error) throw new Error('Check the saved locations before retrying.');
    throw error;
  }
}
