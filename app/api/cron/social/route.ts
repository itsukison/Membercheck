import { syncSocial } from '@/lib/social-sync.server';

export const maxDuration = 120;
export const dynamic = 'force-dynamic';
export async function GET(req: Request) {
  if (!process.env.CRON_SECRET || req.headers.get('authorization') !== 'Bearer ' + process.env.CRON_SECRET)
    return new Response(null, { status: 401 });
  const status = await syncSocial();
  return Response.json({ status }, { status: status.startsWith('Sync failed') ? 502 : 200 });
}
