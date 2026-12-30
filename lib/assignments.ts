import { supabase } from './supabase';

export type Assignment = {
  id: string;
  reference: string;
  client_name: string;
  date: string;
  start_minutes: number;
  end_minutes: number;
  status: string;
  version?: number;
};

export const isAirbnb = (id: string) => id.startsWith('airbnb-');

export function chronological(a: Assignment, b: Assignment) {
  return a.date.localeCompare(b.date) || a.start_minutes - b.start_minutes || a.id.localeCompare(b.id);
}

export async function respond(booking: Assignment, status: 'confirmed' | 'cancelled' | 'completed') {
  if (isAirbnb(booking.id)) {
    const { error } = await supabase.rpc('respond_airbnb_assignment', {
      p_id: booking.id.slice('airbnb-'.length), p_version: booking.version,
      p_status: status === 'cancelled' ? 'declined' : status,
    });
    return error ? 'Assignment changed or unavailable. Refresh and check with the studio.' : null;
  }
  const { error } = await supabase.from('staff_bookings').update({ status })
    .eq('id', booking.id).eq('status', booking.status).select('id').single();
  return error ? 'Could not update this booking. Refresh and try again.' : null;
}
