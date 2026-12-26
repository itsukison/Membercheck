// Supabase Auth IDs, never display names or user-editable profile fields.
const shion = 'aca9e175-ca9f-4b1f-a9e6-42759a013be3';
const itsuki = 'ebc39cab-b673-47d4-a869-b9813b3ff74a';

type Staff = { id: string; role: string; status: string };

export function analyticsAccess(member?: Staff | null) {
  if (member?.status !== 'Active' || member.role !== 'Leader') return null;
  if (member.id === shion) return 'owner';
  if (member.id === itsuki) return 'summary';
  return null;
}
