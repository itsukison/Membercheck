begin;

-- Standing eligibility only. Dates, times and locations come from Team Overview.
create table airbnb_ops.eligibility (
  id uuid primary key default gen_random_uuid(),
  member_id uuid not null references public.members(id),
  location_id uuid not null references public.locations(id),
  package text not null check (length(package) between 1 and 80),
  duration_minutes int not null check (duration_minutes between 1 and 360),
  max_guests int not null check (max_guests between 1 and 99),
  buffer_minutes int not null check (buffer_minutes between 0 and 120),
  unique (member_id,location_id,package,duration_minutes)
);
create table airbnb_ops.declines (
  event_id uuid references airbnb_ops.inbox(id),
  member_id uuid references public.members(id),
  primary key (event_id,member_id)
);
create function airbnb_ops.record_decline() returns trigger
language plpgsql set search_path = '' as $$
begin
  insert into airbnb_ops.declines values(new.id,new.assigned_member_id) on conflict do nothing;
  return new;
end;
$$;
create trigger declined_airbnb after update of status on airbnb_ops.inbox
for each row when (new.status='declined') execute function airbnb_ops.record_decline();

create view public.airbnb_team_rules with (security_barrier = true) as
select * from airbnb_ops.eligibility where (select public.can_view_booking_finances());
revoke all on public.airbnb_team_rules from public,anon,authenticated;
grant select on public.airbnb_team_rules to authenticated;

create function public.change_airbnb_rule(p_action text,p_input jsonb)
returns void language plpgsql security definer set search_path = '' as $$
declare
  person uuid;
begin
  if public.can_view_booking_finances() is not true then raise exception 'FORBIDDEN'; end if;
  perform airbnb_ops.lock_inventory();
  if p_action='remove' then
    delete from airbnb_ops.eligibility where id=(p_input->>'id')::uuid;
    if not found then raise exception 'STALE_RULE'; end if;
    -- Existing holds survive schedule edits and need separate owner review.
    return;
  end if;
  person := (p_input->>'member')::uuid;
  if p_action is distinct from 'add' or p_input->>'verified' is distinct from 'true'
    or not exists(select from public.members where id=person and role='Photographer' and status='Active')
    then raise exception 'INVALID_COVERAGE'; end if;
  insert into airbnb_ops.eligibility(member_id,location_id,package,duration_minutes,max_guests,buffer_minutes)
    values(person,(p_input->>'location')::uuid,lower(trim(p_input->>'package')),(p_input->>'duration')::int,
      (p_input->>'size')::int,(p_input->>'buffer')::int);
end;
$$;

-- Build free intervals per individual shift, never across people or locations.
-- First deduct the person's commitments, then reserve travel on both sides.
-- The listing also allows only one shoot at a time across the entire team.
create function airbnb_ops.windows(d date,excluded uuid)
returns table(person uuid,place uuid,offer text,duration int,guests int,pad int,s int,e int)
language sql stable set search_path = '' as $$
  with listing as (
    select coalesce(range_agg(r), '{}'::int4multirange) as busy from (
      select int4range(start_minutes,end_minutes) r from airbnb_ops.inbox
      where date=d and id is distinct from excluded
      union all
      select int4range(
        floor(extract(epoch from (starts_at at time zone 'Asia/Tokyo'-d::timestamp))/60)::int,
        ceil(extract(epoch from (ends_at at time zone 'Asia/Tokyo'-d::timestamp))/60)::int)
      from airbnb_ops.inbox where id is distinct from excluded and not missing
        and status not in ('dismissed','completed')
        and starts_at < ((d+1)::timestamp at time zone 'Asia/Tokyo')
        and ends_at > (d::timestamp at time zone 'Asia/Tokyo')
    ) occupied
  ), shifts as materialized (
    select a.member_id,l.location_id, int4multirange(int4range(a.start_minutes,a.end_minutes))
      - airbnb_ops.person_busy(a.member_id,d,excluded) as free
    from public.availability_slots a
    join public.availability_slot_locations l on l.availability_slot_id=a.id
    join public.members m on m.id=a.member_id
    where a.date=d and a.start_minutes>=0 and a.end_minutes<=1440 and a.start_minutes<a.end_minutes
      and m.role='Photographer' and m.status='Active'
      and not exists(select from airbnb_ops.declines x where x.event_id=excluded and x.member_id=a.member_id)
  ), padded as materialized (
    select c.*, lower(r)+c.buffer_minutes as lo,upper(r)-c.buffer_minutes as hi
    from shifts a join airbnb_ops.eligibility c using(member_id,location_id)
    cross join lateral unnest(a.free) r
    where upper(r)-lower(r)>=c.duration_minutes+2*c.buffer_minutes
  )
  select c.member_id,c.location_id,c.package,c.duration_minutes,c.max_guests,c.buffer_minutes,
    greatest(540,lower(w)),upper(w)
  from padded c cross join listing
  cross join lateral unnest(int4multirange(int4range(c.lo,c.hi))-listing.busy) w
  where greatest(540,lower(w))+c.duration_minutes<=upper(w) and lower(w)<=1380
$$;

create function airbnb_ops.require_snapshot(d date)
returns void language plpgsql stable set search_path = '' as $$
begin
  if not exists (select from airbnb_ops.sync where synced_at >= now()-interval '15 minutes'
      and window_start <= (d::timestamp at time zone 'Asia/Tokyo')
      and window_end >= ((d+1)::timestamp at time zone 'Asia/Tokyo'))
    then raise exception 'REFRESH_CALENDAR'; end if;
end;
$$;

-- A preview of covered starts for one specific offer. Never creates calendar blocks.
create function public.airbnb_team_starts(p_date date,p_location uuid,p_package text,p_duration int,p_size int)
returns table(start_minutes int,photographers bigint)
language plpgsql stable security definer set search_path = '' as $$
begin
  if public.can_view_booking_finances() is not true then raise exception 'FORBIDDEN'; end if;
  perform airbnb_ops.require_snapshot(p_date);
  if p_duration not between 1 and 360 or p_size not between 1 and 99 then raise exception 'INVALID_COVERAGE'; end if;
  return query select n,count(distinct w.person) from airbnb_ops.windows(p_date,null) w
    join generate_series(540,1380,15) n on w.s<=n and n+p_duration<=w.e
    where w.place=p_location and w.offer=lower(trim(p_package)) and w.duration=p_duration
      and p_size<=w.guests and (p_date+make_interval(mins=>n)) at time zone 'Asia/Tokyo' > now()
    group by n order by n;
end;
$$;

-- Retire the pilot's direct assignment RPC so a client cannot skip the roster.
revoke all on function public.review_airbnb_event from public,anon,authenticated;
alter function public.review_airbnb_event(uuid,int,text,jsonb) set schema airbnb_ops;
create function public.dismiss_airbnb_event(p_id uuid,p_version int)
returns void language sql security definer set search_path = '' as $$
  select airbnb_ops.review_airbnb_event(p_id,p_version,'dismiss',null)
$$;
revoke all on function public.dismiss_airbnb_event from public,anon,authenticated;
grant execute on function public.dismiss_airbnb_event to authenticated;

-- Only after the owner verifies the exact reservation and whether a person was promised.
-- Lock the imported version, then recheck hours, workload and conflicts in this transaction.
create function public.route_airbnb_event(p_id uuid,p_version int,p_details jsonb)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  i airbnb_ops.inbox;
  d date;
  begin_at int;
  finish_at int;
  named uuid;
  chosen uuid;
  gap int;
begin
  if public.can_view_booking_finances() is not true then raise exception 'FORBIDDEN'; end if;
  if p_details->>'verified' is distinct from 'true' then raise exception 'INVALID_ASSIGNMENT'; end if;
  if p_details->>'choice'='named' then
    named := nullif(p_details->>'member','')::uuid;
    if named is null then raise exception 'INVALID_ASSIGNMENT'; end if;
  elsif p_details->>'choice' is distinct from 'team' or nullif(p_details->>'member','') is not null
    then raise exception 'INVALID_ASSIGNMENT';
  end if;
  perform 1 from airbnb_ops.sync where synced_at >= clock_timestamp()-interval '15 minutes' for share;
  if not found then raise exception 'REFRESH_CALENDAR'; end if;
  select * into i from airbnb_ops.inbox where id=p_id and version=p_version and not missing
    and (status in ('review','declined','dismissed') or (named is not null and status in ('confirmed','pending_confirmation'))) for update;
  if not found then raise exception 'STALE_EVENT'; end if;
  d := (i.starts_at at time zone 'Asia/Tokyo')::date;
  begin_at := extract(epoch from ((i.starts_at at time zone 'Asia/Tokyo')-d::timestamp))/60;
  finish_at := extract(epoch from ((i.ends_at at time zone 'Asia/Tokyo')-d::timestamp))/60;
  perform airbnb_ops.require_snapshot(d);
  perform pg_advisory_xact_lock(hashtext('airbnb:listing'),d-date '2000-01-01');
  perform airbnb_ops.lock_inventory();
  -- Hold the original shift and its location through assignment. Later edits
  -- change future capacity but never release an existing reservation.
  perform 1 from airbnb_ops.eligibility c join public.members m on m.id=c.member_id
    join public.availability_slots a on a.member_id=m.id and a.date=d
    join public.availability_slot_locations l on l.availability_slot_id=a.id and l.location_id=c.location_id
    order by m.id,c.id,a.id for share of c,m,a,l;
  with eligible as (
    select distinct w.person,w.pad from airbnb_ops.windows(d,p_id) w
    where w.place=(p_details->>'location')::uuid and w.offer=lower(trim(p_details->>'package'))
      and w.duration=finish_at-begin_at and (p_details->>'size')::int between 1 and w.guests
      and w.s<=begin_at and finish_at<=w.e and (named is null or named=w.person)
  )
  select c.person,c.pad into chosen,gap from eligible c
    left join airbnb_ops.inbox j on j.assigned_member_id=c.person and j.id<>p_id and j.date between d-6 and d
    group by c.person,c.pad
    order by exists(select from airbnb_ops.capacity h where h.member_id=c.person and h.date=d
      and h.released_at is null and h.start_minutes<=begin_at and h.end_minutes>=finish_at) desc,
      coalesce(sum(j.end_minutes-j.start_minutes) filter(where j.date=d),0),
      coalesce(sum(j.end_minutes-j.start_minutes),0),c.person limit 1;
  if not found then raise exception 'NO_ELIGIBLE_PHOTOGRAPHER'; end if;
  perform airbnb_ops.review_airbnb_event(p_id,p_version,'assign',
    p_details || jsonb_build_object('member',chosen,'buffer',gap));
  return chosen;
end;
$$;

revoke all on function public.change_airbnb_rule, public.airbnb_team_starts, public.route_airbnb_event from public,anon,authenticated;
grant execute on function public.change_airbnb_rule, public.airbnb_team_starts, public.route_airbnb_event to authenticated;
notify pgrst,'reload schema';
commit;
