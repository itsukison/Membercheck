import { createHash, timingSafeEqual } from 'node:crypto';
import { NextRequest, NextResponse } from 'next/server';
import { JWT } from 'google-auth-library';
import { createClient } from '@supabase/supabase-js';
import { getUserSupabase } from '@/lib/supabase-server';
import { canViewBookingFinances } from '@/lib/permissions';
import { readCalendar } from '@/lib/airbnb-calendar.server';
import { previewTeam } from '@/lib/airbnb-busy.server';
import { runCalendarJob } from '@/lib/airbnb-sync.server';

export const maxDuration = 120;
export const runtime = 'nodejs';

export async function POST(req: NextRequest) {
  const fail = (error: string, status: number) => NextResponse.json({ error }, { status });
  const header = req.headers.get('authorization');
  if (!header?.startsWith('Bearer ')) return fail('Sign in to continue.', 401);
  // Optional scheduled job. The caller cannot choose the calendar, pass
  // events or retrieve guest data. No scheduled job is installed by this app.
  // Only the scheduler stores the random token. Vercel receives a digest.
  const verifier = process.env.AIRBNB_IMPORT_SECRET_SHA256 ?? '';
  const token = header.slice(7);
  const authorizedJob = /^[0-9a-f]{64}$/.test(verifier) && token.length >= 32
    && timingSafeEqual(Buffer.from(verifier, 'hex'), createHash('sha256').update(token).digest());
  // Don't pass a rotated scheduler credential to the user auth endpoint.
  if (!authorizedJob && /^[0-9a-f]{96}$/.test(token)) return fail('Invalid job token.', 403);
  if (!authorizedJob) {
    const caller = getUserSupabase(header);
    const { data, error } = await caller.auth.getUser();
    if (error || !data.user || !(await canViewBookingFinances(caller))) return fail('Owner access required.', 403);
  }

  const calendar = process.env.AIRBNB_CALENDAR_ID;
  const mode = (authorizedJob && process.env.AIRBNB_EXPORT_MODE) || 'import';
  if (!['import','blocked','sync'].includes(mode)) return fail('Invalid calendar mode.',503);
  const writing = mode !== 'import';
  // Google hides private Busy metadata from calendar viewers. Once a
  // writer is configured, even imports need that identity to see markers.
  // The manual path still requests a read-only token.
  const useWriter = writing || Boolean(process.env.AIRBNB_CALENDAR_WRITER ||
    process.env.AIRBNB_WRITER_PRIVATE_KEY || process.env.AIRBNB_WRITER_CALENDAR_ID);
  const email = useWriter ? process.env.AIRBNB_CALENDAR_WRITER : process.env.AIRBNB_CALENDAR_READER;
  const key = useWriter ? process.env.AIRBNB_WRITER_PRIVATE_KEY : process.env.AIRBNB_CALENDAR_PRIVATE_KEY;
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!calendar?.endsWith('@group.calendar.google.com') || !email || !key || !serviceKey ||
      (useWriter && (calendar!==process.env.AIRBNB_WRITER_CALENDAR_ID || email===process.env.AIRBNB_CALENDAR_READER)))
    return fail('Check dedicated calendar credentials.', 503);

  try {
    const authorize = async () => {
      // Retry one interrupted token exchange. Never replay a calendar write.
      const getToken = async () => {
        const client = new JWT({
          email, key: key.replace(/\\n/g, '\n'),
          transporterOptions: { timeout: 10000, signal: AbortSignal.timeout(15000) },
          scopes: ['https://www.googleapis.com/auth/calendar.events' + (writing ? '' : '.readonly')],
        });
        const { token } = await client.getAccessToken();
        if (!token) throw new Error('No Google access token');
        return token;
      };
      try {
        return await getToken();
      } catch (err) {
        const failure = err as {response?: {status?: number}; code?: string};
        if (!(err instanceof Error) || failure.response?.status ||
            !(/timeout|timed out|aborted/i.test(err.message) ||
              ['ETIMEDOUT','ECONNRESET','EAI_AGAIN'].includes(failure.code ?? ''))) throw err;
        return getToken();
      }
    };
    const db = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, serviceKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    if (authorizedJob) {
      const result = await runCalendarJob({
        calendar,authorize,mode:mode as 'import'|'blocked'|'sync',policy:process.env.AIRBNB_SHARED_POLICY,
        rpc: async (name,args) => {
          const {data,error} = await db.rpc(name,args);
          if (error) throw new Error('Sync unavailable');
          return data;
        },
      });
      return NextResponse.json(result);
    }
    const { snapshot, skipped, managed } = await readCalendar(calendar, await authorize(), Date.now());
    const result = await db.rpc('import_airbnb_calendar', snapshot);
    if (result.error) throw new Error();
    let preview;
    try {
      const { data, error } = await db.rpc('airbnb_busy_preview', { p_started: snapshot.p_started });
      if (error || !Array.isArray(data)) throw new Error();
      preview = data.length ? previewTeam(data, managed, snapshot.p_started) : { unconfigured: true };
    } catch {
      preview = { unavailable: true };
    }
    return NextResponse.json({ count: snapshot.p_events.length, skipped, preview });
  } catch {
    return fail('Could not verify a complete sync. Refresh and check Airbnb before assigning.', 502);
  }
}
