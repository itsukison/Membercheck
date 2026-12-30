// Run only against a disposable, empty, local fixture cluster on a private Unix socket.
// Pass its directory (containing a temporary pg install) as the only argument.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { realpathSync,statSync } from 'node:fs';
import { setup,website,owner,a,b,place,migration } from './fixtures/airbnb.mjs';
const host=realpathSync(process.argv[2]);
assert.match(host,/^\/(private\/)?tmp\/studio-lock\.[a-zA-Z0-9]+$/);
assert.equal(statSync(host).mode & 0o077,0);
const { Client } = createRequire(host+'/runner.cjs')('pg');
const connect=async database=>{
  const client=new Client({host,port:54473,user:'fixture',database,statement_timeout:5000});
  await client.connect();
  return client;
};
const root=await connect('postgres');
const name='race_'+Date.now();
await root.query('create database '+name);
const first=await connect(name), second=await connect(name), observer=await connect(name);
try {
  const roles=await first.query("select count(*) from pg_roles where rolname in ('anon','authenticated','service_role')");
  const db={exec:sql=>first.query(roles.rows[0].count==='3' ? sql.replace(
    'create role anon; create role authenticated; create role service_role;','') : sql)};
  await setup(db);
  for (const migrationName of ['20261230090000_airbnb_team.sql','20261230100000_airbnb_busy_preview.sql','20261230111500_airbnb_capacity.sql'])
    await db.exec(await migration(migrationName));
  await website(db);
  await db.exec(await migration('20261230130000_airbnb_automation.sql'));
  await db.exec(await migration('20261230131000_airbnb_worker_scope.sql'));
  await first.query(`set test.actor='${owner}';
    select import_airbnb_calendar(now(),'2099-01-01','2099-02-01','[]');
    select change_airbnb_rule('add','{"member":"${a}","location":"${place}","package":"Portrait","duration":60,"size":2,"buffer":15,"verified":true}');
    insert into availability_slots select '${a}',date '2099-01-02'+i,600,840 from generate_series(0,19) i;
    insert into availability_slot_locations select id,'${place}' from availability_slots;`);
  await second.query(`set test.actor='${owner}'`);
  const direct="insert into bookings(date,assigned_member_id,start_minutes,end_minutes,status) values($1,'"+a+"',650,715,'pending_payment')";
  const protect='select protect_airbnb_time($1,660,720)';
  for(let n=0;n<20;n++){
    const day='2099-01-'+String(n+2).padStart(2,'0');
    await first.query('begin');
    await first.query(n%2?direct:protect,[day]);
    const pending=second.query(n%2?protect:direct,[day]).then(()=>null,err=>err.message);
    // Observe real lock contention before letting the winner commit.
    for (let i=0;;i++) {
      const r=await observer.query('select $1::int=any(pg_blocking_pids($2)) as waiting',[first.processID,second.processID]);
      if(r.rows[0].waiting) break;
      assert.ok(i<100,'No blocked contender');
    }
    await first.query('commit');
    assert.equal(await pending,n%2?'NO_COMMON_PHOTOGRAPHER':'NO_AVAILABILITY');
  }
  // Repeat with the actual worker and a second person. If a direct
  // booking wins there is no longer a spare, so the worker must skip it.
  const tomorrow=(await first.query("select ((now() at time zone 'Asia/Tokyo')::date+1)::text d")).rows[0].d;
  await first.query(`
    select import_airbnb_calendar(clock_timestamp(),now()-interval '2 days',now()+interval '90 days','[]');
    select change_airbnb_rule('add','{"member":"${b}","location":"${place}","package":"Portrait","duration":60,"size":2,"buffer":15,"verified":true}');
    insert into availability_slots select id,'${tomorrow}',645,735 from members where role='Photographer';
    insert into availability_slot_locations select id,'${place}' from availability_slots where date='${tomorrow}';
    select airbnb_worker('${owner}','claim',jsonb_build_object('calendar',repeat('0',64)));`);
  const allocate=`select airbnb_worker('${owner}','allocate',jsonb_build_object('started',started_at,
    'policy','{"offers":[{"location":"${place}","package":"portrait","duration":60,"size":2}],"shared":true}'::jsonb))
    from airbnb_ops.sync`;
  for(let n=0;n<20;n++){
    await first.query('begin');
    if(n%2)await first.query(direct,[tomorrow]);else await first.query(allocate);
    const pending=(n%2?second.query(allocate):second.query(direct,[tomorrow])).then(()=>null,err=>err.message);
    for(let i=0;;i++){
      const r=await observer.query('select $1::int=any(pg_blocking_pids($2)) as waiting',[first.processID,second.processID]);
      if(r.rows[0].waiting)break;
      assert.ok(i<100,'Worker never contended with checkout');
    }
    await first.query('commit');
    assert.equal(await pending,n%2?null:'NO_AVAILABILITY');
    const counts=await observer.query('select (select count(*) from bookings where date=$1) sales,(select count(*) from airbnb_ops.capacity where date=$1) holds',[tomorrow]);
    assert.deepEqual(counts.rows[0],n%2?{sales:'1',holds:'0'}:{sales:'0',holds:'1'});
    await first.query('delete from bookings where date=$1',[tomorrow]);
    await first.query('delete from airbnb_ops.capacity where date=$1',[tomorrow]);
  }
  const result=await observer.query('select count(*) from bookings b join airbnb_ops.capacity h on h.date=b.date and h.member_id=b.assigned_member_id');
  assert.equal(result.rows[0].count,'0');
  console.log('20 owner and 20 automatic checkout / protection races passed, both lock orders, zero overlaps.');
} finally {
  await Promise.all([first.end(),second.end(),observer.end()]);
  await root.query('drop database '+name);
  await root.end();
}
