import type { SupabaseClient } from '@supabase/supabase-js';

export async function canViewBookingFinances(client: SupabaseClient): Promise<boolean> {
  const { data, error } = await client.rpc('can_view_booking_finances');
  return !error && data === true;
}
