import { NextRequest, NextResponse } from 'next/server';
import { getUserSupabase } from '@/lib/supabase-server';
import { canViewBookingFinances } from '@/lib/permissions';
import { readLedger } from '@/lib/payment-report.server';

export const runtime = 'nodejs';
export const maxDuration = 60;

const headers = { 'Cache-Control': 'private, no-store' };

export async function GET(req: NextRequest) {
  const auth = req.headers.get('authorization');
  const reject = (status: number) =>
    NextResponse.json({ error: 'Payment report unavailable.' }, { status, headers });
  if (!auth?.startsWith('Bearer ')) return reject(401);
  const db = getUserSupabase(auth);
  const { data, error } = await db.auth.getUser();
  if (error || !data.user) return reject(401);
  if (!(await canViewBookingFinances(db))) return reject(403);
  try {
    const ledger = await readLedger(db);
    return NextResponse.json(ledger, { headers });
  } catch {
    return reject(502);
  }
}
