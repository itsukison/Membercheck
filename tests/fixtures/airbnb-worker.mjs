import { readFileSync } from 'node:fs';
import ts from 'typescript';
import assert from 'node:assert/strict';
import * as crypto from 'node:crypto';
import * as busy from '../../lib/airbnb-busy.server.ts';
import * as reader from '../../lib/airbnb-calendar.server.ts';
import { owner, a, b, place, setup, migration, website } from './airbnb.mjs';

// Run the real handler with synthetic credentials. Fail on any unknown
// dependency or request instead of reaching an external service.
export function load(path, modules, env={}, fetch=()=>assert.fail('Network access')) {
  const source=readFileSync(new URL('../../'+path+'.ts',import.meta.url),'utf8');
  const js=ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
  const result={};
  new Function('require','exports','process','fetch','console',js)(id=>{
    if(id==='next/server')return {NextResponse:Response};
    if(id==='node:crypto')return crypto;
    assert.ok(Object.hasOwn(modules,id),id);
    return modules[id];
  },result,{env},fetch,{error(){},warn(){}});
  return result;
}

export async function fixture(db) {
  await setup(db);
  for(const file of ['20261230090000_airbnb_team','20261230100000_airbnb_busy_preview','20261230111500_airbnb_capacity'])
    await db.exec(await migration(file+'.sql'));
  await website(db);
  await db.exec(await migration('20261230130000_airbnb_automation.sql'));
  await db.exec(await migration('20261230131000_airbnb_worker_scope.sql'));
  const sql=async (text,args=[])=>(await db.query(text,args)).rows;
  const actor=id=>db.exec("reset role;set role authenticated;set test.actor='"+id+"'");
  const admin=()=>db.exec('reset role');
  const day=n=>new Date(Date.now()+9*3600000+n*86400000).toISOString().slice(0,10);
  const date=day(1);
  const rule={location:place,package:'portrait',duration:60,size:2};
  await actor(owner);
  for(const member of [a,b]) await sql("select change_airbnb_rule('add',$1)",[JSON.stringify({...rule,member,buffer:15,verified:true})]);
  await admin();
  await db.exec(`insert into availability_slots(member_id,date,start_minutes,end_minutes)
    values ('${a}','${date}',645,900),('${b}','${date}',645,900),('${a}','${day(2)}',645,900);
    insert into availability_slot_locations select id,'${place}' from availability_slots;`);
  const calendar='isolated@group.calendar.google.com';
  const events=new Map(), calls=[], errors=[];
  const jobToken=crypto.randomBytes(48).toString("hex");
  const env={
    AIRBNB_IMPORT_SECRET_SHA256:crypto.createHash('sha256').update(jobToken).digest('hex'), AIRBNB_CALENDAR_ID:calendar,AIRBNB_WRITER_CALENDAR_ID:calendar,
    AIRBNB_CALENDAR_READER:'reader',AIRBNB_CALENDAR_PRIVATE_KEY:'fake',AIRBNB_CALENDAR_WRITER:'writer',
    AIRBNB_WRITER_PRIVATE_KEY:'fake',SUPABASE_SERVICE_ROLE_KEY:'fake', AIRBNB_EXPORT_MODE:'sync',
    AIRBNB_SHARED_POLICY:JSON.stringify({shared:true,offers:[rule]}),
  };
  const control={};
  const google=async(url,opts)=>{
    const u=new URL(url);
    assert.equal(u.origin,'https://www.googleapis.com');
    assert.ok(u.pathname.startsWith('/calendar/v3/calendars/'+encodeURIComponent(calendar)+'/events'));
    const method=opts.method??'GET';
    if(method==='GET')control.lastRead=opts.headers.Authorization;
    calls.push(method);
    if(method==='GET'){
      await control.beforeRead?.();
      return Response.json({items:[...events.values()]});
    }
    assert.equal(opts.headers.Authorization,'Bearer writer');
    if(method==='POST'){
      const body=JSON.parse(opts.body);
      assert.ok(!events.has(body.id));
      assert.equal(body.summary,'Busy');
      assert.equal(body.visibility,'private');
      assert.doesNotMatch(opts.body,/portrait|guest|member_id|@|phone/i);
      events.set(body.id,{...body,etag:'"gen1"',status:'confirmed'});
      await control.afterInsert?.();
      return Response.json({id:body.id});
    }
    assert.equal(method,'DELETE');
    const id=u.pathname.split('/').pop();
    assert.match(id,/^mcab1/);
    assert.equal(opts.headers['If-Match'],events.get(id).etag);
    if(control.conflict) return new Response(null,{status:412});
    events.delete(id);
    return new Response(null,{status:204});
  };
  const client={rpc:async(name,args)=>{
    try {
      await db.exec('reset role;set role service_role');
      const data=name==='airbnb_worker'
        ? await sql('select airbnb_worker($1,$2,$3) as value',[args.p_run,args.p_action,JSON.stringify(args.p_data)])
        : name==='import_airbnb_calendar'
        ? await sql('select import_airbnb_calendar($1,$2,$3,$4) as value',[args.p_started,args.p_from,args.p_to,JSON.stringify(args.p_events)])
        : await sql('select airbnb_busy_preview($1) as value',[args.p_started]);
      return {data:data[0].value};
    } catch(error) { errors.push(error.message);return {error}; }
    finally {await admin();}
  }};
  const job=load('lib/airbnb-sync.server',{'./airbnb-busy.server':busy,'./airbnb-calendar.server':reader},env,google);
  const {POST}=load('app/api/admin/airbnb/sync/route',{
    '@/lib/airbnb-busy.server':busy,'@/lib/airbnb-calendar.server':{readCalendar:(...args)=>reader.readCalendar(...args,google)},'@/lib/airbnb-sync.server':job,
    '@supabase/supabase-js':{createClient:()=>client},
    'google-auth-library':{JWT:class{constructor(config){this.config=config;} async getAccessToken(){
      control.tokenCalls=(control.tokenCalls??0)+1;
      if(control.authErrors?.length)throw control.authErrors.shift();
      const readOnly=this.config.scopes[0].endsWith('readonly');
      if(this.config.email==='reader')assert.ok(readOnly);
      return {token:this.config.email+(readOnly?'-readonly':'')};
    }}},
    '@/lib/supabase-server':{getUserSupabase:header=>({header,auth:{getUser:async()=>({data:{user:{}}})}})},
    '@/lib/permissions':{canViewBookingFinances:caller=>caller.header==='Bearer owner'},
  },env,google);
  const tick=async (status=200,token=jobToken)=>{
    const response=await POST(new Request('http://localhost/api/admin/airbnb/sync',{method:'POST',
      headers:token?{Authorization:'Bearer '+token}:{}}));
    assert.equal(response.status,status,errors.join(', '));
    return response.json();
  };
  const blocked=(d,minute)=>[...events.values()].some(e=>e.id.startsWith('mcab1') &&
    Date.parse(e.start.dateTime)<=Date.parse(d+'T00:00+09:00')+minute*60000 &&
    Date.parse(e.end.dateTime)>Date.parse(d+'T00:00+09:00')+minute*60000);
  return {sql,actor,admin,day,date,events,calls,env,tick,control,blocked,rule,errors};
}
