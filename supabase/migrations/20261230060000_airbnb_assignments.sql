begin;

-- Preserve the direct projection and PostgREST relationships. Role alone
-- is not proof of management access (the signup form accepts a role).
create or replace view public.staff_bookings with (security_barrier = true) as
select id, reference, client_name, client_email, client_phone, client_country,
       special_requests, retouch_notes, date, start_minutes, end_minutes,
       extra_duration_minutes, group_size, status, payment_confirmed, payment_status,
       assigned_member_id, plan_id, location_id,
       array(
         select addons.name
         from public.booking_addons
         join public.addons on addons.id = booking_addons.addon_id
         where booking_addons.booking_id = bookings.id
         order by addons.name
       ) as addon_names
from public.bookings
where exists (
  select 1 from public.members m
  where m.id = (select auth.uid()) and m.status = 'Active'
    and (m.id = bookings.assigned_member_id or
      (m.role = 'Leader' and m.id in ('aca9e175-ca9f-4b1f-a9e6-42759a013be3',
                                      'ebc39cab-b673-47d4-a869-b9813b3ff74a')))
) with local check option;

create schema airbnb_ops;
revoke all on schema airbnb_ops from public, anon, authenticated;
create table airbnb_ops.inbox (
  id uuid primary key default gen_random_uuid(),
  event_key text unique not null,
  revision text not null,
  starts_at timestamptz not null,
  ends_at timestamptz not null check (ends_at > starts_at),
  missing boolean not null default false,
  status text not null default 'review'
    check (status in ('review','pending_confirmation','confirmed','completed','declined','dismissed')),
  version int not null default 1,
  -- Last approved assignment, retained as a hold even during review.
  assigned_member_id uuid references public.members(id),
  date date, start_minutes int, end_minutes int,
  buffer_minutes int not null default 0 check (buffer_minutes between 0 and 120),
  location_id uuid references public.locations(id),
  guest_label text, package text, group_size int, meeting_point text
);
create index on airbnb_ops.inbox(assigned_member_id, date);
create table airbnb_ops.sync (
  singleton boolean primary key default true check(singleton),
  started_at timestamptz not null, synced_at timestamptz not null,
  window_start timestamptz not null, window_end timestamptz not null
);

-- One atomic full-window snapshot. An old or interrupted poll cannot
-- overwrite a newer one. Removed events are never cancellations by inference.
create function public.import_airbnb_calendar(p_started timestamptz, p_from timestamptz, p_to timestamptz, p_events jsonb)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if p_from >= p_to or jsonb_typeof(p_events) is distinct from 'array' then
    raise exception 'INVALID_SNAPSHOT';
  end if;
  insert into airbnb_ops.sync(started_at,synced_at,window_start,window_end) values(p_started,now(),p_from,p_to)
  on conflict(singleton) do update set started_at = excluded.started_at, synced_at = now(),
    window_start = excluded.window_start, window_end = excluded.window_end
    where airbnb_ops.sync.started_at < excluded.started_at;
  if not found then raise exception 'STALE_SNAPSHOT'; end if;

  insert into airbnb_ops.inbox as i(event_key,revision,starts_at,ends_at)
    select event_key,revision,starts_at,ends_at from jsonb_to_recordset(p_events)
      as e(event_key text,revision text,starts_at timestamptz,ends_at timestamptz)
  on conflict(event_key) do update set
    revision = excluded.revision, starts_at = excluded.starts_at, ends_at = excluded.ends_at,
    status = 'review', missing = false, version = i.version + 1
    where i.status <> 'completed' and (i.missing or i.revision <> excluded.revision
      or i.starts_at <> excluded.starts_at or i.ends_at <> excluded.ends_at);

  update airbnb_ops.inbox i set missing = true, status = case when i.status='dismissed' then 'dismissed' else 'review' end,
      version = version + 1
    where i.starts_at >= p_from and i.starts_at < p_to and not i.missing
      and i.status <> 'completed'
      and not exists (select from jsonb_array_elements(p_events) e where e->>'event_key' = i.event_key);
end;
$$;
revoke all on function public.import_airbnb_calendar from public, anon, authenticated;
grant execute on function public.import_airbnb_calendar to service_role;

create view public.airbnb_review with (security_barrier = true) as
select i.id, i.version, i.starts_at, i.ends_at, i.missing, i.status, i.assigned_member_id,
       i.date, i.start_minutes, i.end_minutes, i.location_id, i.guest_label, i.package,
       i.group_size, i.meeting_point, i.buffer_minutes,
       i.assigned_member_id is not null and not exists(
         select from public.availability_slots a
         join public.availability_slot_locations l on l.availability_slot_id=a.id
         where a.member_id=i.assigned_member_id and a.date=i.date and l.location_id=i.location_id
           and a.start_minutes<=i.start_minutes-i.buffer_minutes and i.end_minutes+i.buffer_minutes<=a.end_minutes
       ) as shift_missing
from airbnb_ops.inbox i where (select public.can_view_booking_finances());

create view public.airbnb_sync_status with (security_barrier = true) as
select synced_at from airbnb_ops.sync where (select public.can_view_booking_finances());

-- Match the existing operational fields. Never expose Google identifiers,
-- event payloads, or a customer payment record.
create view public.airbnb_assignments with (security_barrier = true) as
select 'airbnb-' || i.id as id, 'Airbnb ' || upper(left(i.id::text,8)) as reference,
       i.guest_label as client_name, i.date, i.start_minutes, i.end_minutes, i.status,
       i.assigned_member_id, i.location_id, i.version, i.group_size, i.meeting_point as special_requests,
       jsonb_build_object('name',l.name) as location,
       jsonb_build_object('name',i.package,'duration_minutes',i.end_minutes-i.start_minutes) as plan,
       jsonb_build_object('name',m.name,'id',m.id) as assigned_member,
       'airbnb'::text as payment_status, 0 as extra_duration_minutes
from airbnb_ops.inbox i join public.members m on m.id=i.assigned_member_id
join public.locations l on l.id=i.location_id
where i.status in ('pending_confirmation','confirmed','completed')
  and ((select public.can_view_booking_finances()) or
       (m.id = (select auth.uid()) and m.status='Active' and m.role='Photographer'));

revoke all on public.airbnb_review, public.airbnb_sync_status, public.airbnb_assignments from public, anon, authenticated;
grant select on public.airbnb_review, public.airbnb_sync_status, public.airbnb_assignments to authenticated;

-- A short transaction lock shared by allocation, direct writes and routing.
-- Updating a single row also forces stale repeatable-read transactions to retry.
create table airbnb_ops.inventory_lock (singleton boolean primary key check(singleton), revision bigint not null);
insert into airbnb_ops.inventory_lock values(true,0);
create function airbnb_ops.lock_inventory() returns void language plpgsql set search_path='' as $$
begin
  update airbnb_ops.inventory_lock set revision=revision+1 where singleton;
  if not found then raise exception 'INVENTORY_UNAVAILABLE'; end if;
end;
$$;

create table airbnb_ops.capacity (
  id uuid primary key default gen_random_uuid(),
  member_id uuid not null references public.members(id),
  date date not null,
  start_minutes int not null,
  end_minutes int not null,
  buffer_minutes int not null check(buffer_minutes between 0 and 120),
  created_at timestamptz not null default clock_timestamp(),
  closing_at timestamptz, released_at timestamptz,
  check(start_minutes>=540 and start_minutes<end_minutes and end_minutes+buffer_minutes<=1440)
);
create index on airbnb_ops.capacity(date,member_id) where released_at is null;

-- A paid move can use a different person than the original shoot.
create table airbnb_ops.moves (
  booking_id uuid primary key references public.bookings(id) on delete cascade,
  member_id uuid not null references public.members(id),
  date date not null, start_minutes int not null,end_minutes int not null
);

create function airbnb_ops.direct_free(person uuid,d date,s int,e int,except_booking uuid)
returns boolean language sql stable set search_path='' as $$
  select not exists(select from airbnb_ops.capacity h where h.member_id=person and h.date=d
    and h.released_at is null and h.start_minutes-h.buffer_minutes<e and s<h.end_minutes+h.buffer_minutes)
  and not exists(select from airbnb_ops.inbox i where i.assigned_member_id=person and i.date=d
    and i.start_minutes-i.buffer_minutes<e and s<i.end_minutes+i.buffer_minutes)
  and not exists(select from airbnb_ops.moves m where m.member_id=person and m.date=d
    and m.booking_id is distinct from except_booking and m.start_minutes<e and s<m.end_minutes)
$$;

-- All direct writes recheck after obtaining the lock, even if the slot list
-- was cached or an older checkout client calls the original procedure.
create function airbnb_ops.guard_direct() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  person uuid := new.assigned_member_id;
  target uuid;
  finish int;
begin
  perform airbnb_ops.lock_inventory();
  if new.status='cancelled' or new.pending_reschedule_date is null then
    delete from airbnb_ops.moves where booking_id=new.id;
  end if;
  if new.status='cancelled' then return new; end if;
  if person is null and exists(select from airbnb_ops.capacity h where h.released_at is null
       and h.date in (new.date,new.pending_reschedule_date)
       and (h.date=new.pending_reschedule_date or (h.start_minutes-h.buffer_minutes<coalesce(new.end_minutes,1440)
           and coalesce(new.start_minutes,0)<h.end_minutes+h.buffer_minutes))) then
    raise exception 'NO_AVAILABILITY';
  end if;
  if not airbnb_ops.direct_free(person,new.date,coalesce(new.start_minutes,0),coalesce(new.end_minutes,1440),new.id)
    then raise exception 'NO_AVAILABILITY'; end if;
  -- If a paid move committed while checkout was waiting, its temporary
  -- hold is now a real booking. Recheck that row before accepting the cart.
  if (tg_op='INSERT' or (old.date,old.start_minutes,old.end_minutes,old.assigned_member_id)
       is distinct from (new.date,new.start_minutes,new.end_minutes,person))
    and exists(select from public.bookings b where b.id<>new.id and b.assigned_member_id=person
      and b.date=new.date and b.start_minutes<new.end_minutes and new.start_minutes<b.end_minutes
      and (b.status in ('pending_confirmation','confirmed','pending_reschedule_confirmation')
        or (b.status='pending_payment' and b.payment_expires_at>now())))
    then raise exception 'NO_AVAILABILITY'; end if;
  if new.pending_reschedule_date is null then return new; end if;

  if tg_op='UPDATE' and old.pending_reschedule_date is not null then
    if (old.pending_reschedule_date,old.pending_reschedule_start_minutes,old.reschedule_session_id)
        is distinct from (new.pending_reschedule_date,new.pending_reschedule_start_minutes,new.reschedule_session_id)
      then raise exception 'RESCHEDULE_IN_PROGRESS'; end if;
    return new;
  end if;
  if tg_op='INSERT' then raise exception 'NO_AVAILABILITY'; end if;
  select new.pending_reschedule_start_minutes+p.duration_minutes+coalesce(new.extra_duration_minutes,0)
    into finish from public.plans p where p.id=new.plan_id;
  if finish is null or new.pending_reschedule_start_minutes<0 or finish>1440
    or finish<=new.pending_reschedule_start_minutes or new.reschedule_session_id is null
    then raise exception 'NO_AVAILABILITY'; end if;
  select a.member_id into target from public.availability_slots a
    join public.availability_slot_locations l on l.availability_slot_id=a.id
    join public.members m on a.member_id=m.id
    where a.date=new.pending_reschedule_date and a.start_minutes<=new.pending_reschedule_start_minutes
      and a.end_minutes>=finish and l.location_id=new.location_id and m.status='Active'
      and airbnb_ops.direct_free(a.member_id,a.date,new.pending_reschedule_start_minutes,finish,new.id)
      and not exists(select from public.bookings b where b.id<>new.id and b.assigned_member_id=a.member_id
        and b.date=a.date and b.status is distinct from 'cancelled'
        and b.start_minutes<finish and b.end_minutes>new.pending_reschedule_start_minutes)
    order by (a.member_id=person) desc,a.member_id limit 1;
  if target is null then raise exception 'NO_AVAILABILITY'; end if;
  insert into airbnb_ops.moves values(new.id,target,new.pending_reschedule_date,new.pending_reschedule_start_minutes,finish);
  return new;
end;
$$;
create trigger check_airbnb_booking before insert or update of assigned_member_id,date,start_minutes,end_minutes,status,
  pending_reschedule_date,pending_reschedule_start_minutes,reschedule_session_id
on public.bookings for each row execute function airbnb_ops.guard_direct();

-- Include travel on existing holds. A pending move reserves both times.
-- Unknown bounds block the day instead of suggesting unverified free time.
create function airbnb_ops.person_busy(person uuid,d date,excluded uuid)
returns int4multirange language sql stable set search_path = '' as $$
  select coalesce(range_agg(case when s is null or e is null or s>=e then int4range(0,1440) else int4range(s,e) end), '{}'::int4multirange)
  from (
    select start_minutes, end_minutes from public.bookings
      where assigned_member_id=person and date=d and status is distinct from 'cancelled'
    union all
    select start_minutes,end_minutes from airbnb_ops.moves where member_id=person and date=d
    union all
    select pending_reschedule_start_minutes,pending_reschedule_start_minutes+(end_minutes-start_minutes)
      from public.bookings where assigned_member_id=person and pending_reschedule_date=d
        and status is distinct from 'cancelled' and not exists(select from airbnb_ops.moves h where h.booking_id=bookings.id)
    union all
    select start_minutes-buffer_minutes,end_minutes+buffer_minutes from airbnb_ops.inbox
      where assigned_member_id=person and date=d and id is distinct from excluded
  ) busy(s,e)
$$;

create function public.review_airbnb_event(p_id uuid, p_version int, p_action text, p_details jsonb default null)
returns void language plpgsql security definer set search_path = '' as $$
declare
  i airbnb_ops.inbox;
  person uuid;
  place uuid;
  d date;
  s int;
  e int;
  gap int;
begin
  if public.can_view_booking_finances() is not true then raise exception 'FORBIDDEN'; end if;
  select * into i from airbnb_ops.inbox where id=p_id and version=p_version and status <> 'completed' for update;
  if not found then raise exception 'STALE_EVENT'; end if;
  if p_action='dismiss' then
    update airbnb_ops.inbox set status='dismissed',assigned_member_id=null,date=null,start_minutes=null,
      end_minutes=null,buffer_minutes=0,location_id=null,guest_label=null,package=null,group_size=null,meeting_point=null,
      version=version+1 where id=p_id;
    return;
  end if;
  if p_action is distinct from 'assign' or i.missing or p_details->>'verified' is distinct from 'true'
     or coalesce(length(trim(p_details->>'guest')),0) not between 1 and 60
     or coalesce(length(trim(p_details->>'package')),0) not between 1 and 80
     or coalesce(length(trim(p_details->>'meeting')),0) not between 1 and 200
     or coalesce((p_details->>'size')::int,0) not between 1 and 99 then
    raise exception 'INVALID_ASSIGNMENT';
  end if;
  person := (p_details->>'member')::uuid;
  place := (p_details->>'location')::uuid;
  if not exists (select from public.members where id=person and status='Active' and role='Photographer')
    or not exists (select from public.locations where id=place) then raise exception 'INVALID_ASSIGNMENT'; end if;
  d := (i.starts_at at time zone 'Asia/Tokyo')::date;
  s := extract(epoch from ((i.starts_at at time zone 'Asia/Tokyo') - d::timestamp)) / 60;
  e := extract(epoch from ((i.ends_at at time zone 'Asia/Tokyo') - d::timestamp)) / 60;
  gap := coalesce((p_details->>'buffer')::int,0);
  if gap not between 0 and 120 or e+gap > 1440 or s < 540 or s > 1380 or e > 1440 or e <= s or i.starts_at <= now()
    or date_trunc('minute',i.starts_at) <> i.starts_at or date_trunc('minute',i.ends_at) <> i.ends_at
    then raise exception 'INVALID_TIME'; end if;
  -- One simultaneous booking on this listing, even with multiple photographers.
  perform pg_advisory_xact_lock(hashtext('airbnb:listing'),d - date '2000-01-01');
  perform airbnb_ops.lock_inventory();
  if exists (select from airbnb_ops.inbox where date=d and id<>p_id
             and start_minutes < e and s < end_minutes)
    or airbnb_ops.person_busy(person,d,p_id) && int4range(s-gap,e+gap) then raise exception 'NO_AVAILABILITY'; end if;
  update airbnb_ops.inbox set status='pending_confirmation',version=version+1,
    assigned_member_id=person, buffer_minutes=gap, date=d,start_minutes=s,end_minutes=e,location_id=place,
    guest_label=trim(p_details->>'guest'), package=trim(p_details->>'package'),
    group_size=(p_details->>'size')::int, meeting_point=trim(p_details->>'meeting') where id=p_id;
end;
$$;

create function public.respond_airbnb_assignment(p_id uuid,p_version int,p_status text)
returns void language plpgsql security definer set search_path = '' as $$
begin
  update airbnb_ops.inbox i set status=p_status, version=version+1
    where i.id=p_id and i.version=p_version and i.assigned_member_id=auth.uid()
    and exists(select from public.members where id=auth.uid() and status='Active' and role='Photographer')
    and ((i.status='pending_confirmation' and p_status in ('confirmed','declined'))
      or (i.status='confirmed' and p_status='completed' and i.ends_at <= now()));
  if not found then raise exception 'ASSIGNMENT_UNAVAILABLE'; end if;
end;
$$;
revoke all on function public.respond_airbnb_assignment, public.review_airbnb_event from public, anon, authenticated;
grant execute on function public.respond_airbnb_assignment, public.review_airbnb_event to authenticated;

notify pgrst,'reload schema';
commit;
