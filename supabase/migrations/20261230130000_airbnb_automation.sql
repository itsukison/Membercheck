begin;

-- One dedicated calendar. Only the worker sees its fingerprint and the IDs of
-- our own anonymous blocks. Never store third-party event bodies here.
create table airbnb_ops.worker (
  singleton boolean primary key default true check(singleton),
  calendar text, run uuid, deadline timestamptz, last_attempt timestamptz,
  last_success timestamptz, state text, ledger jsonb not null default '[]',
  check(jsonb_typeof(ledger)='array' and jsonb_array_length(ledger)<=100)
);
insert into airbnb_ops.worker default values;

create view public.airbnb_automation_status with (security_barrier=true) as
  select last_attempt,last_success,state,
    last_attempt is not null and (last_success is null or last_success<now()-interval '15 minutes') as stale
  from airbnb_ops.worker where (select public.can_view_booking_finances());
revoke all on public.airbnb_automation_status from public,anon,authenticated;
grant select on public.airbnb_automation_status to authenticated;

-- Never release website protection while an outgoing request is in flight.
create function airbnb_ops.check_release() returns trigger language plpgsql set search_path='' as $$
begin
  if exists(select from airbnb_ops.worker where deadline>clock_timestamp() for share nowait)
    then raise exception 'SYNC_IN_PROGRESS'; end if;
  return new;
end;
$$;
create trigger block_concurrent_release before update of released_at on airbnb_ops.capacity
for each row when (new.released_at is not null) execute function airbnb_ops.check_release();

-- Match the approved offer list independently of edits to the roster.
create view airbnb_ops.offers as
  select location_id,package,duration_minutes,max(max_guests) as party
  from airbnb_ops.eligibility group by location_id,package,duration_minutes;

-- A single person must cover all offers, including travel. Compute all
-- candidates in one pass through the day's shifts, on the Airbnb grid.
create function airbnb_ops.candidates(d date, minutes int)
returns table(person uuid, at_minute int, pad int)
language sql stable set search_path='' as $$
  with available as materialized (
    select w.* from airbnb_ops.windows(d,null) w join airbnb_ops.offers o
      on (w.place,w.offer,w.duration)=(o.location_id,o.package,o.duration_minutes)
    where w.guests>=o.party and w.duration<=minutes
  )
  select w.person,t,max(w.pad) from available w
  cross join lateral generate_series(((w.s+14)/15)*15,least(1380,w.e-minutes),15) t
  group by w.person,t
  having count(distinct (w.place,w.offer,w.duration))=(select count(*) from airbnb_ops.offers)
    and not exists(select from public.bookings b where b.status is distinct from 'cancelled' and
      ((b.assigned_member_id is null and b.date=d and coalesce(b.start_minutes,0)<t+minutes+max(w.pad)
        and t-max(w.pad)<coalesce(b.end_minutes,1440))
      or (b.pending_reschedule_date=d and not exists(select from airbnb_ops.moves m where m.booking_id=b.id))))
$$;

-- Return only intervals backed by a particular active hold. Once a day has
-- been closed or released, do not automatically take it back from the website.
create function airbnb_ops.openings(started timestamptz, policy jsonb, allocate boolean)
returns jsonb language plpgsql set search_path='' as $$
declare
  today date := (started at time zone 'Asia/Tokyo')::date;
  d date;
  catalog jsonb;
  minutes int;
  shortest int;
  candidate record;
  result jsonb := '[]';
  needs_review boolean := false;
  minimum_people int := coalesce((policy->>'minimumPeople')::int,2);
begin
  perform 1 from airbnb_ops.sync where started_at=started for share;
  if not found or today<>(clock_timestamp() at time zone 'Asia/Tokyo')::date
      or started<clock_timestamp()-interval '4 minutes' or started>clock_timestamp()+interval '30 seconds'
    then raise exception 'STALE_SNAPSHOT'; end if;
  perform airbnb_ops.require_snapshot(today+8);
  perform airbnb_ops.lock_inventory();
  select jsonb_agg(jsonb_build_object('location',location_id,'package',package,
      'duration',duration_minutes,'size',party)),((max(duration_minutes)+14)/15)*15,min(duration_minutes)
    into catalog,minutes,shortest from airbnb_ops.offers;
  if catalog is null or jsonb_typeof(policy->'offers') is distinct from 'array'
      or (catalog @> (policy->'offers') and catalog <@ (policy->'offers')) is not true
      or minimum_people not in (1,2)
      or 2*shortest+greatest(0,coalesce((policy->>'gapMinutes')::int,0))<=minutes
      or policy->>'shared' is distinct from 'true' then
    return jsonb_build_object('open',result,'review',true);
  end if;
  for d in select today+i from generate_series(1,7) i loop
    -- Unseen changes, moves and lost calendar entries need human review.
    if exists(select from airbnb_ops.inbox i where i.status not in ('completed','dismissed')
      and (i.date=d or (i.starts_at<((d+1)::timestamp at time zone 'Asia/Tokyo')
        and i.ends_at>(d::timestamp at time zone 'Asia/Tokyo')))) then
      continue;
    end if;
    if allocate and not exists(select from airbnb_ops.capacity h where h.date=d) then
      perform 1 from public.availability_slots a join public.availability_slot_locations l on l.availability_slot_id=a.id
        join public.members m on m.id=a.member_id where a.date=d order by a.id for share of a,l,m;
      select * into candidate from (
        select c.*,count(*) over(partition by c.at_minute) as staff
        from airbnb_ops.candidates(d,minutes) c
      ) choices where staff>=minimum_people
      order by staff desc,at_minute,
        (select count(*) from airbnb_ops.capacity h where h.member_id=choices.person
          and h.date between d-6 and d and h.released_at is null),person limit 1;
      if found then
        insert into airbnb_ops.capacity(member_id,date,start_minutes,end_minutes,buffer_minutes)
          values(candidate.person,d,candidate.at_minute,candidate.at_minute+minutes,candidate.pad);
      end if;
    end if;
    if exists(select from airbnb_ops.capacity h where h.date=d and h.released_at is null and h.closing_at is null) then
      select h.start_minutes,h.end_minutes into candidate from airbnb_ops.capacity h
        join airbnb_ops.candidates(d,minutes) c on c.person=h.member_id and c.at_minute=h.start_minutes
          and c.pad<=h.buffer_minutes
        where h.date=d and h.released_at is null and h.closing_at is null and h.end_minutes-h.start_minutes=minutes
        and (select count(*) from airbnb_ops.capacity x where x.date=d and x.released_at is null)=1;
      if found then
        result:=result||jsonb_build_array(jsonb_build_array(d,candidate.start_minutes,candidate.end_minutes));
      else needs_review:=true; end if;
    end if;
  end loop;
  return jsonb_build_object('open',result,'review',needs_review);
end;
$$;

-- Short RPC transactions only. No network I/O inside a database transaction.
-- A crashed process loses its lease. Its replacement reconciles the saved
-- intent against Google before issuing any further deletes.
create function public.airbnb_worker(p_run uuid,p_action text,p_data jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  w airbnb_ops.worker;
  stamp timestamptz := clock_timestamp();
begin
  if p_run is null then raise exception 'INVALID_RUN'; end if;
  if p_action='claim' then
    if coalesce(p_data->>'calendar','') !~ '^[a-f0-9]{64}$' then raise exception 'INVALID_CALENDAR'; end if;
    update airbnb_ops.worker set run=p_run,deadline=stamp+interval '3 minutes',
      last_attempt=stamp,state='running',calendar=p_data->>'calendar'
      where (calendar is null or calendar=p_data->>'calendar') and (deadline is null or deadline<=stamp)
      returning * into w;
    if not found then raise exception 'BUSY_OR_WRONG_CALENDAR'; end if;
    return w.ledger;
  end if;
  select * into w from airbnb_ops.worker where run=p_run and deadline>stamp for update;
  if not found then raise exception 'LEASE_LOST'; end if;
  if p_action in ('failed','review','synced','imported','blocked') then
    update airbnb_ops.worker set run=null,deadline=null,state=p_action,
      last_success=case when p_action='failed' then last_success else stamp end;
  elsif w.deadline<stamp+interval '30 seconds' then raise exception 'LEASE_EXPIRING';
  elsif p_action='save' then
    update airbnb_ops.worker set ledger=p_data->'blocks';
  elsif p_action in ('plan','allocate') then
    return airbnb_ops.openings((p_data->>'started')::timestamptz,p_data->'policy',p_action='allocate');
  else raise exception 'INVALID_ACTION'; end if;
  return 'true';
end;
$$;
revoke all on function public.airbnb_worker from public,anon,authenticated;
grant execute on function public.airbnb_worker to service_role;
notify pgrst,'reload schema';
commit;
