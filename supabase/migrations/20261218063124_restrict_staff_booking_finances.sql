begin;

-- The studio owner's verified Supabase Auth ID is stable across display name changes.
create function public.can_view_booking_finances()
returns boolean
language sql
stable
security invoker
set search_path = ''
as $$
  select exists (
    select 1
    from public.members
    where id = (select auth.uid())
      and id = 'aca9e175-ca9f-4b1f-a9e6-42759a013be3'::uuid
      and role = 'Leader'
      and status = 'Active'
  );
$$;
revoke execute on function public.can_view_booking_finances() from public, anon;
grant execute on function public.can_view_booking_finances() to authenticated;

-- Staff work from this projection. Its owner can read the base table, so the
-- caller's active membership is checked explicitly and the columns are allowlisted.
create view public.staff_bookings
with (security_barrier = true)
as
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
  select 1 from public.members
  where id = (select auth.uid()) and status = 'Active'
);

revoke all on public.staff_bookings from public, anon, authenticated;
grant select, update (status) on public.staff_bookings to authenticated;

-- A staff ID can also appear as tourist_id on historical bookings.
-- Only customer-only accounts get the own-booking exception.
alter policy bookings_read_own_or_staff on public.bookings
  to authenticated
  using (
    (select public.can_view_booking_finances())
    or (tourist_id = (select auth.uid()) and not (select public.is_member()))
  );

alter policy bookings_update_staff on public.bookings
  to authenticated
  using ((select public.can_view_booking_finances()))
  with check ((select public.can_view_booking_finances()));

alter policy booking_addons_read_own_or_staff on public.booking_addons
  to authenticated
  using (exists (
    select 1 from public.bookings
    where bookings.id = booking_addons.booking_id
      -- The bookings policy above also applies to this lookup.
  ));

alter policy members_read_events on public.user_events
  to authenticated
  using ((select public.can_view_booking_finances()));

-- These existing RPCs run with the owner's privileges. Enforce access in their bodies too.
CREATE OR REPLACE FUNCTION public.apply_booking_cancellation(p_booking_id uuid, p_refund_amount_cents integer, p_stripe_refund_id text)
 RETURNS bookings
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_caller uuid := auth.uid();
  v_is_staff boolean := false;
  v_booking bookings;
  v_new_refund_total int;
  v_total_cents int;
  v_new_payment_status text;
BEGIN
  v_is_staff := public.can_view_booking_finances();
  SELECT * INTO v_booking FROM bookings WHERE id = p_booking_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'BOOKING_NOT_FOUND'; END IF;
  IF (v_caller IS NULL OR v_booking.tourist_id IS DISTINCT FROM v_caller OR public.is_member())
     AND NOT v_is_staff
     AND (auth.jwt()->>'role') IS DISTINCT FROM 'service_role' THEN
    RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = '42501';
  END IF;
  IF v_booking.status NOT IN ('pending_confirmation', 'confirmed') THEN
    RAISE EXCEPTION 'BOOKING_NOT_CANCELLABLE';
  END IF;

  v_total_cents := v_booking.total_price * 100;
  v_new_refund_total := LEAST(COALESCE(v_booking.refund_amount_cents, 0) + COALESCE(p_refund_amount_cents, 0), v_total_cents);
  IF v_new_refund_total >= v_total_cents THEN
    v_new_payment_status := 'refunded';
  ELSIF v_new_refund_total > 0 THEN
    v_new_payment_status := 'partially_refunded';
  ELSE
    v_new_payment_status := v_booking.payment_status;
  END IF;

  UPDATE bookings SET
    status = 'cancelled',
    cancelled_at = now(),
    cancelled_reason = CASE WHEN v_is_staff AND v_booking.tourist_id <> v_caller THEN 'admin_cancelled' ELSE 'customer_cancelled' END,
    refund_amount_cents = v_new_refund_total,
    payment_status = v_new_payment_status,
    refunded_at = CASE WHEN p_stripe_refund_id IS NOT NULL THEN now() ELSE refunded_at END,
    stripe_refund_id = COALESCE(p_stripe_refund_id, stripe_refund_id)
  WHERE id = p_booking_id
  RETURNING * INTO v_booking;
  RETURN v_booking;
END;
$function$;

CREATE OR REPLACE FUNCTION public.apply_booking_cancellation(p_booking_id uuid, p_refund_amount_cents integer, p_stripe_refund_id text, p_captured_cents integer DEFAULT NULL::integer)
 RETURNS bookings
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_caller uuid := auth.uid();
  v_is_staff boolean := false;
  v_booking bookings;
  v_new_refund_total int;
  v_total_cents int;
  v_new_payment_status text;
BEGIN
  v_is_staff := public.can_view_booking_finances();
  SELECT * INTO v_booking FROM bookings WHERE id = p_booking_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'BOOKING_NOT_FOUND'; END IF;
  IF (v_caller IS NULL OR v_booking.tourist_id IS DISTINCT FROM v_caller OR public.is_member())
     AND NOT v_is_staff
     AND (auth.jwt()->>'role') IS DISTINCT FROM 'service_role' THEN
    RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = '42501';
  END IF;
  IF v_booking.status NOT IN ('pending_confirmation', 'confirmed') THEN
    RAISE EXCEPTION 'BOOKING_NOT_CANCELLABLE';
  END IF;

  -- Use actual Stripe captured amount if provided; fall back to total_price.
  -- Needed for bookings where a coupon reduced the charge below total_price.
  v_total_cents := COALESCE(p_captured_cents, v_booking.total_price * 100);
  v_new_refund_total := LEAST(COALESCE(v_booking.refund_amount_cents, 0) + COALESCE(p_refund_amount_cents, 0), v_total_cents);
  IF v_new_refund_total >= v_total_cents THEN
    v_new_payment_status := 'refunded';
  ELSIF v_new_refund_total > 0 THEN
    v_new_payment_status := 'partially_refunded';
  ELSE
    v_new_payment_status := v_booking.payment_status;
  END IF;

  UPDATE bookings SET
    status = 'cancelled',
    cancelled_at = now(),
    cancelled_reason = CASE WHEN v_is_staff AND v_booking.tourist_id <> v_caller THEN 'admin_cancelled' ELSE 'customer_cancelled' END,
    refund_amount_cents = v_new_refund_total,
    payment_status = v_new_payment_status,
    refunded_at = CASE WHEN p_stripe_refund_id IS NOT NULL THEN now() ELSE refunded_at END,
    stripe_refund_id = COALESCE(p_stripe_refund_id, stripe_refund_id)
  WHERE id = p_booking_id
  RETURNING * INTO v_booking;
  RETURN v_booking;
END;
$function$;

CREATE OR REPLACE FUNCTION public.get_analytics_users()
 RETURNS TABLE(user_id uuid, email text, name text, signed_up_at timestamp with time zone, last_seen_at timestamp with time zone, total_bookings bigint, paid_bookings bigint, latest_booking_status text, max_step_reached integer, has_payment_attempt boolean)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'auth'
AS $function$
BEGIN
  IF NOT public.can_view_booking_finances() THEN
    RAISE EXCEPTION 'Not authorized' USING ERRCODE = '42501';
  END IF;

  RETURN QUERY
  SELECT
    au.id AS user_id,
    au.email::text,
    COALESCE(au.raw_user_meta_data->>'name', '') AS name,
    au.created_at AS signed_up_at,
    au.last_sign_in_at AS last_seen_at,
    COUNT(DISTINCT b.id) AS total_bookings,
    COUNT(DISTINCT CASE WHEN b.payment_confirmed = true THEN b.id END) AS paid_bookings,
    (ARRAY_REMOVE(ARRAY_AGG(DISTINCT b.status ORDER BY b.status), NULL))[
      ARRAY_LENGTH(ARRAY_REMOVE(ARRAY_AGG(DISTINCT b.status ORDER BY b.status), NULL), 1)
    ] AS latest_booking_status,
    MAX((ue.properties->>'step')::integer) AS max_step_reached,
    BOOL_OR(b.stripe_checkout_session_id IS NOT NULL) AS has_payment_attempt
  FROM auth.users au
  LEFT JOIN public.bookings b ON b.tourist_id = au.id
  LEFT JOIN public.user_events ue
    ON ue.tourist_id = au.id AND ue.event_type = 'booking_step_entered'
  WHERE NOT EXISTS (SELECT 1 FROM public.members m WHERE m.id = au.id)
  GROUP BY au.id, au.email, au.raw_user_meta_data, au.created_at, au.last_sign_in_at
  ORDER BY au.created_at DESC;
END;
$function$;

CREATE OR REPLACE FUNCTION public.get_booking_policy(p_booking_id uuid)
 RETURNS TABLE(booking_id uuid, shoot_start_tokyo timestamp with time zone, hours_until_shoot numeric, cancel_refund_percent integer, cancel_refund_amount_cents integer, can_cancel boolean, reschedule_fee_percent integer, reschedule_fee_amount_cents integer, can_reschedule_free boolean, can_reschedule_paid boolean, total_price_cents integer)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_caller      uuid := auth.uid();
  v_is_staff    boolean := false;
  v_booking     bookings;
  v_shoot       timestamptz;
  v_hours       numeric;
  v_total_cents int;
  v_cancel_pct  int;
  v_resched_pct int;
  v_net_paid    int;
BEGIN
  v_is_staff := public.can_view_booking_finances();
  SELECT * INTO v_booking FROM bookings WHERE id = p_booking_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'BOOKING_NOT_FOUND'; END IF;
  IF (v_caller IS NULL OR v_booking.tourist_id IS DISTINCT FROM v_caller OR public.is_member())
     AND NOT v_is_staff
     AND (auth.jwt()->>'role') IS DISTINCT FROM 'service_role' THEN
    RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = '42501';
  END IF;

  v_shoot := (v_booking.date::text || ' ' ||
    lpad((v_booking.start_minutes/60)::text, 2, '0') || ':' ||
    lpad((v_booking.start_minutes%60)::text, 2, '0') || ':00')::timestamp AT TIME ZONE 'Asia/Seoul';
  v_hours       := EXTRACT(EPOCH FROM (v_shoot - now())) / 3600.0;
  v_total_cents := v_booking.total_price * 100;
  v_net_paid    := GREATEST(0, v_total_cents - COALESCE(v_booking.refund_amount_cents, 0));

  IF v_hours >= 48 THEN v_cancel_pct := 100;
  ELSIF v_hours >= 24 THEN v_cancel_pct := 50;
  ELSE v_cancel_pct := 0;
  END IF;

  IF v_hours >= 48 THEN v_resched_pct := 0;
  ELSIF v_hours >= 24 THEN v_resched_pct := 50;
  ELSE v_resched_pct := -1;
  END IF;

  RETURN QUERY SELECT
    v_booking.id,
    v_shoot,
    v_hours,
    v_cancel_pct,
    LEAST(v_net_paid, (v_total_cents * v_cancel_pct) / 100),
    (v_booking.status IN ('pending_confirmation','confirmed','pending_reschedule_confirmation')
      AND v_booking.payment_status = 'paid'),
    v_resched_pct,
    CASE WHEN v_resched_pct > 0 THEN (v_total_cents * v_resched_pct) / 100 ELSE 0 END,
    (v_resched_pct = 0 AND v_booking.status IN ('pending_confirmation','confirmed','pending_reschedule_confirmation')),
    (v_resched_pct = 50 AND v_booking.status IN ('pending_confirmation','confirmed','pending_reschedule_confirmation')),
    v_total_cents;
END;
$function$;

CREATE OR REPLACE FUNCTION public.get_recent_events(p_limit integer DEFAULT 30)
 RETURNS TABLE(id uuid, tourist_id uuid, email text, name text, event_type text, properties jsonb, created_at timestamp with time zone)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'auth'
AS $function$
BEGIN
  IF NOT public.can_view_booking_finances() THEN
    RAISE EXCEPTION 'Not authorized' USING ERRCODE = '42501';
  END IF;

  RETURN QUERY
  SELECT
    ue.id,
    ue.tourist_id,
    au.email::text,
    COALESCE(au.raw_user_meta_data->>'name', au.email) AS name,
    ue.event_type,
    ue.properties,
    ue.created_at
  FROM public.user_events ue
  JOIN auth.users au ON au.id = ue.tourist_id
  ORDER BY ue.created_at DESC
  LIMIT p_limit;
END;
$function$;

CREATE OR REPLACE FUNCTION public.get_step_funnel()
 RETURNS TABLE(step integer, step_name text, unique_users bigint)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  IF NOT public.can_view_booking_finances() THEN
    RAISE EXCEPTION 'Not authorized' USING ERRCODE = '42501';
  END IF;

  RETURN QUERY
  SELECT
    (ue.properties->>'step')::integer AS step,
    MAX(ue.properties->>'step_name') AS step_name,
    COUNT(DISTINCT ue.tourist_id) AS unique_users
  FROM public.user_events ue
  WHERE ue.event_type = 'booking_step_entered'
  GROUP BY (ue.properties->>'step')::integer
  ORDER BY (ue.properties->>'step')::integer;
END;
$function$;

-- The shared customer app also returns the booking from its write RPCs.
-- Mask the response for staff who are also customers, without altering the
-- saved row or duplicating the pricing and scheduling logic in this migration.
do $migration$
declare
  rpc record;
  definition text;
  masked_return constant text := $mask$
  IF public.is_member() AND NOT public.can_view_booking_finances() THEN
    v_booking.total_price := NULL;
    v_booking.refund_amount_cents := NULL;
  END IF;
  RETURN v_booking;$mask$;
begin
  for rpc in
    select oid, proname, prosrc from pg_proc
    where pronamespace = 'public'::regnamespace and prorettype = 'public.bookings'::regtype
      and proname in ('create_pending_booking', 'cancel_pending_payment',
                      'resume_pending_payment', 'apply_free_reschedule')
      and prosecdef and pg_get_userbyid(proowner) = 'postgres'
  loop
    if regexp_count(rpc.prosrc, '\mreturn\M', 1, 'i') <> 1
       or rpc.prosrc !~* '\mreturn v_booking;' then
      raise exception 'Review the return value of % before migrating', rpc.proname;
    end if;
    definition := pg_get_functiondef(rpc.oid);
    execute regexp_replace(definition, '\mreturn v_booking;', masked_return, 'i');
  end loop;
end;
$migration$;

revoke execute on function public.get_analytics_users(), public.get_step_funnel(),
  public.get_recent_events(integer), public.get_booking_policy(uuid),
  public.apply_booking_cancellation(uuid, integer, text),
  public.apply_booking_cancellation(uuid, integer, text, integer) from public, anon;
grant execute on function public.get_analytics_users(), public.get_step_funnel(),
  public.get_recent_events(integer), public.get_booking_policy(uuid),
  public.apply_booking_cancellation(uuid, integer, text),
  public.apply_booking_cancellation(uuid, integer, text, integer) to authenticated, service_role;

notify pgrst, 'reload schema';
commit;
