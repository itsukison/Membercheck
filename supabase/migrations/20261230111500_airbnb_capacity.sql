begin;
-- Only the owner can set aside a slice of an existing shift. Do this BEFORE
-- opening Airbnb inventory. A lost sync, shift edit or cancellation cannot
-- reclaim the slice for checkout.
create view public.airbnb_capacity with (security_barrier=true) as
  select id,member_id,date,start_minutes,end_minutes,buffer_minutes,closing_at
  from airbnb_ops.capacity where released_at is null and (select public.can_view_booking_finances());
revoke all on public.airbnb_capacity from public,anon,authenticated;
grant select on public.airbnb_capacity to authenticated;

create function public.protect_airbnb_time(p_date date,p_start int,p_end int)
returns uuid language plpgsql security definer set search_path='' as $$
declare
  person uuid;
  pad int;
  result uuid;
begin
  if public.can_view_booking_finances() is not true then raise exception 'FORBIDDEN'; end if;
  perform 1 from airbnb_ops.sync for share;
  perform airbnb_ops.lock_inventory();
  perform airbnb_ops.require_snapshot(p_date);
  if p_date is null or p_start is null or p_end is null or p_start not between 540 and 1380
    or p_end>1440 or p_end<=p_start or p_start%15<>0 or p_end%15<>0
    or (p_date+make_interval(mins=>p_start)) at time zone 'Asia/Tokyo' <= clock_timestamp()
    or exists(select from airbnb_ops.capacity h where h.date=p_date and h.released_at is null
      and h.start_minutes<p_end and p_start<h.end_minutes)
    or exists(select from public.bookings b where b.status is distinct from 'cancelled' and
      ((b.assigned_member_id is null and b.date=p_date and coalesce(b.start_minutes,0)<p_end
        and p_start<coalesce(b.end_minutes,1440)) or (b.pending_reschedule_date=p_date
        and not exists(select from airbnb_ops.moves m where m.booking_id=b.id))))
    then raise exception 'NO_AVAILABILITY'; end if;
  perform 1 from public.availability_slots a join public.availability_slot_locations l on l.availability_slot_id=a.id
    join public.members m on m.id=a.member_id where a.date=p_date order by a.id for share of a,l,m;
  -- One person must cover every configured offer at its maximum party size.
  with offers as (
    select location_id,package,duration_minutes,max(max_guests) party from airbnb_ops.eligibility
    group by location_id,package,duration_minutes
  ), matches as (
    select distinct w.person,w.pad,w.place,w.offer,w.duration from airbnb_ops.windows(p_date,null) w
    join offers o on o.location_id=w.place and o.package=w.offer and o.duration_minutes=w.duration
    where w.guests>=o.party and w.s<=p_start and w.e>=p_end and w.duration<=p_end-p_start
  )
  select x.person,max(x.pad) into person,pad from matches x
  group by x.person having count(*)=(select count(*) from offers)
    and not exists(select from airbnb_ops.capacity h where h.member_id=x.person and h.date=p_date
      and h.released_at is null and h.start_minutes-h.buffer_minutes<p_end+max(x.pad)
      and p_start-max(x.pad)<h.end_minutes+h.buffer_minutes)
  order by (select count(*) from airbnb_ops.capacity h where h.member_id=x.person
    and h.date=p_date and h.released_at is null),x.person limit 1;
  if person is null then raise exception 'NO_COMMON_PHOTOGRAPHER'; end if;
  insert into airbnb_ops.capacity(member_id,date,start_minutes,end_minutes,buffer_minutes)
    values(person,p_date,p_start,p_end,pad) returning id into result;
  return result;
end;
$$;

-- Two steps. Closing immediately removes an opening from future exports.
-- Require a later import and explicit verification on Airbnb before release.
create function public.close_airbnb_time(p_id uuid,p_closed_and_empty boolean)
returns void language plpgsql security definer set search_path='' as $$
declare
  h airbnb_ops.capacity;
  pulled timestamptz;
begin
  if public.can_view_booking_finances() is not true then raise exception 'FORBIDDEN'; end if;
  select started_at into pulled from airbnb_ops.sync for share;
  perform airbnb_ops.lock_inventory();
  select * into h from airbnb_ops.capacity where id=p_id and released_at is null for update;
  if not found then raise exception 'STALE_CAPACITY'; end if;
  if p_closed_and_empty is false then
    update airbnb_ops.capacity set closing_at=coalesce(closing_at,clock_timestamp()) where id=p_id;
    return;
  end if;
  if p_closed_and_empty is not true or h.closing_at is null or pulled is null or pulled<=h.closing_at
    then raise exception 'VERIFY_CLOSURE'; end if;
  perform airbnb_ops.require_snapshot(h.date);
  if exists(select from airbnb_ops.inbox i where i.status not in ('dismissed','completed')
    and ((i.date=h.date and i.start_minutes<h.end_minutes and h.start_minutes<i.end_minutes)
      or (i.starts_at<(h.date+make_interval(mins=>h.end_minutes)) at time zone 'Asia/Tokyo'
         and i.ends_at>(h.date+make_interval(mins=>h.start_minutes)) at time zone 'Asia/Tokyo')))
    then raise exception 'REVIEW_RESERVATION'; end if;
  update airbnb_ops.capacity set released_at=clock_timestamp() where id=p_id;
end;
$$;
revoke all on function public.protect_airbnb_time, public.close_airbnb_time from public,anon,authenticated;
grant execute on function public.protect_airbnb_time, public.close_airbnb_time to authenticated;
notify pgrst,'reload schema';
commit;
