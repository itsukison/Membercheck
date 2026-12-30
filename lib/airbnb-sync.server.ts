import { createHash, randomUUID } from 'node:crypto';
import { applyBusy, planBusy, type CalendarBlock } from './airbnb-busy.server';
import { readCalendar } from './airbnb-calendar.server';

const day = 86400000;
const jst = 9 * 3600000;
const iso = (ms: number) => new Date(ms).toISOString();
const dateOf = (ms: number) => iso(ms+jst).slice(0,10);
type Coverage = { open: [string,number,number][]; review: boolean };
type Feed = Awaited<ReturnType<typeof readCalendar>>;
type RPC = (name: string, args: Record<string,unknown>) => Promise<unknown>;
type Options = {
  calendar: string; rpc: RPC; authorize: () => Promise<string>;
  mode: 'import'|'blocked'|'sync'; policy?: string;
  request?: typeof fetch; now?: () => number;
};

// Same-day sales are closed. Keep an extra day blocked ahead of the rolling
// seven-day window. Never remove older blocks or edit unrelated events.
function buildPlan(first: number, coverage: Coverage, managed: CalendarBlock[]) {
  const busy = [];
  const openings = [...coverage.open];
  for (let offset=0;offset<=8;offset++) {
    const midnight = first+offset*day;
    const next = midnight+day;
    if (offset>0 && offset<8 && openings[0]?.[0]===dateOf(midnight)) {
      const [,start,end] = openings.shift()!;
      if (!Number.isInteger(start) || !Number.isInteger(end) || start<540 || start>1380 ||
          end<=start || end>1440 || start%15 || end%15) throw new Error('Invalid window');
      busy.push({starts_at:iso(midnight),ends_at:iso(midnight+start*60000)});
      if (end<1440) busy.push({starts_at:iso(midnight+end*60000),ends_at:iso(next)});
    } else busy.push({starts_at:iso(midnight),ends_at:iso(next)});
  }
  if (openings.length) throw new Error('Invalid horizon');
  return planBusy({p_from:iso(first),p_to:iso(first+9*day)},busy,managed,first);
}

function reconcile(ledger: CalendarBlock[], found: CalendarBlock[]) {
  // Never adopt a lookalike. An empty etag is an interrupted insert whose
  // random ID and exact interval were durably recorded before the request.
  const owned = new Map(ledger.map(entry=>[entry.id,entry]));
  for (const actual of found) {
    const entry = owned.get(actual.id);
    if (!entry || entry.starts_at!==actual.starts_at || entry.ends_at!==actual.ends_at ||
        (entry.etag && entry.etag!==actual.etag)) throw new Error('Unverified Google block');
  }
}

export async function runCalendarJob({calendar,rpc,authorize,mode,policy,request=fetch,now=Date.now}: Options) {
  const run = randomUUID();
  const worker = (action: string, data: Record<string,unknown>={}) =>
    rpc('airbnb_worker',{p_run:run,p_action:action,p_data:data});
  const previous = await worker('claim',{calendar:createHash('sha256').update(calendar).digest('hex')});
  try {
    const token = await authorize();
    const started = now();
    const first = Math.floor((started+jst)/day)*day-jst;
    const read = () => readCalendar(calendar,token,started,request);
    const scope = (feed: Feed) => feed.managed.filter(x =>
      Date.parse(x.starts_at)<first+9*day && Date.parse(x.ends_at)>first);
    const initial = await read();
    const snapshot = initial.snapshot;
    await rpc('import_airbnb_calendar',snapshot);
    const counts = {count:snapshot.p_events.length,skipped:initial.skipped};
    if (mode==='import') {
      await worker('imported');
      return {...counts,state:'imported'};
    }
    if (!Array.isArray(previous)) throw new Error('Invalid ledger');
    const current = scope(initial);
    reconcile(previous,current);
    const save = (blocks: CalendarBlock[]) => worker('save',{blocks});
    const closed = {open:[],review:mode==='sync'};
    // A skipped entry could be a changed reservation. Block first and ask
    // the owner to check it. A first run also seeds a fully closed horizon.
    let config;
    try { config = policy && JSON.parse(policy); } catch { config = null; }
    const seed = previous.length===0;
    const coverage = async (action: 'allocate'|'plan'): Promise<Coverage> => {
      if (mode==='blocked' || !config || initial.skipped || seed) return closed;
      const data = await worker(action,{started:snapshot.p_started,policy:config}) as Coverage;
      if (!Array.isArray(data?.open) || typeof data.review!=='boolean') throw new Error('Invalid forecast');
      return data;
    };
    const target = await coverage('allocate');
    const plan = buildPlan(first,target,current);
    // Split large changes across polls. No delete until every replacement
    // exists and the complete feed has been read back.
    const creates = plan.create.map(range=>({...range,id:'mcab1'+randomUUID().replaceAll('-',''),etag:''}));
    const intent = [...current,...creates];
    await save(intent);
    const verify = async () => {
      const fresh = await read();
      const observed = scope(fresh);
      reconcile(intent,observed);
      const events = (feed: Feed) => JSON.stringify([...feed.snapshot.p_events].sort((a,b)=>a.event_key.localeCompare(b.event_key)));
      if (initial.skipped!==fresh.skipped || events(initial)!==events(fresh)) {
        // Never issue another delete based on an outdated inbound snapshot.
        await rpc('import_airbnb_calendar',{...fresh.snapshot,p_started:iso(Math.max(started+1,now()))});
        throw new Error('Calendar changed');
      }
      if (buildPlan(first,target,observed).create.length) throw new Error('Missing replacement');
      return observed;
    };
    let observed = current;
    if (creates.length) {
      await applyBusy(calendar,token,{create:creates,release:[],unchanged:0},request);
      observed = await verify();
      await save(observed);
    }
    const obsolete = buildPlan(first,target,observed).release;
    const batch = obsolete.slice(0,20-creates.length);
    const check = async () => {
      const fresh = await coverage('plan');
      if (dateOf(now())!==dateOf(started) || JSON.stringify(fresh.open)!==JSON.stringify(target.open))
        throw new Error('Coverage changed');
    };
    for (const block of batch) {
      await check();
      // Renew the lease check even in the unconditional close-only mode.
      if (mode==='blocked' || !config || initial.skipped || seed) await save(observed);
      await applyBusy(calendar,token,{create:[],release:[block],unchanged:0},request);
    }
    if (batch.length) {
      observed = await verify();
      if (observed.some(b=>batch.some(r=>b.id===r.id))) throw new Error('Release not visible');
      await save(observed);
    }
    await check();
    const state = batch.length<obsolete.length || (!seed && target.review) ? 'review'
      : mode==='blocked' || seed ? 'blocked' : 'synced';
    await worker(state);
    return {...counts,state,created:creates.length,released:batch.length,open:target.open.length};
  } catch {
    await worker('failed').catch(()=>undefined);
    throw new Error('Airbnb sync needs review');
  }
}
