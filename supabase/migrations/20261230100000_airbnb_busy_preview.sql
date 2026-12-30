begin;
-- Preview the next seven full Tokyo days. No identities, guest details or
-- package names leave the database. Keep empty offers in the comparison.
create function public.airbnb_busy_preview(p_started timestamptz)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  first_day date := (p_started at time zone 'Asia/Tokyo')::date + 1;
  result jsonb;
begin
  if not exists(select from airbnb_ops.sync where started_at=p_started)
    then raise exception 'STALE_SNAPSHOT'; end if;
  perform airbnb_ops.require_snapshot(first_day);
  perform airbnb_ops.require_snapshot(first_day+6);
  with offers as (
    select location_id,package,duration_minutes,max(max_guests) as party
    from airbnb_ops.eligibility group by location_id,package,duration_minutes
  ), days as (
    select first_day+n as d from generate_series(0,6) n
  ), available as materialized (
    select d,w.* from days cross join lateral airbnb_ops.windows(d,null) w
  ), per_offer as (
    select days.d, o.location_id,o.package,o.duration_minutes,
      coalesce(jsonb_agg(distinct jsonb_build_array(a.s,a.e)) filter(where a.s is not null),'[]') as spans,
      coalesce(jsonb_agg(distinct jsonb_build_array(greatest(a.s,h.start_minutes),least(a.e,h.end_minutes)))
        filter(where h.id is not null and least(a.e,h.end_minutes)-greatest(a.s,h.start_minutes)>=o.duration_minutes),'[]') as protected
    from days cross join offers o left join available a on a.d=days.d and a.place=o.location_id
      and a.offer=o.package and a.duration=o.duration_minutes and a.guests>=o.party
    left join airbnb_ops.capacity h on h.member_id=a.person and h.date=days.d
      and h.released_at is null and h.closing_at is null and h.buffer_minutes>=a.pad
    group by days.d,o.location_id,o.package,o.duration_minutes
  ), per_day as (
    select d,jsonb_agg(jsonb_build_object('duration',duration_minutes,'spans',spans,'protected',protected)) offers
      from per_offer group by d
  )
  select coalesce(jsonb_agg(jsonb_build_object('date',d,'offers',offers) order by d),'[]')
    into result from per_day;
  return result;
end;
$$;
revoke all on function public.airbnb_busy_preview from public,anon,authenticated;
grant execute on function public.airbnb_busy_preview to service_role;
notify pgrst,'reload schema';
commit;
