begin;

-- Keep production auth, policies, pricing, payment verification and grants
-- intact. Insert the same exclusion into the five inspected member selectors.
-- Abort the entire migration if their expected selection shape has changed.
do $migration$
declare
  item record;
  fn regprocedure;
  definition text;
  anchor text := $re$and\s+m\.status\s*=\s*'Active'\s+and\s+not\s+exists\s*\($re$;
  predicate text;
begin
  if exists(select from public.bookings where pending_reschedule_date is not null
            and status is distinct from 'cancelled') then raise exception 'DRAIN_PENDING_MOVES'; end if;
  for item in select * from (values
    ('get_available_slots(date,uuid,integer)','p_date','slot_start','slot_end','null'),
    ('get_reschedule_slots(uuid,date)','p_date','slot_start','slot_end','p_booking_id'),
    ('create_pending_booking(uuid,uuid,date,integer,integer,integer,text,uuid[],text,text,text,text,text,boolean)',
       'p_date','p_start_minutes','v_end_minutes','null'),
    ('apply_free_reschedule(uuid,date,integer)','p_new_date','p_new_start_minutes','v_end_minutes','p_booking_id'),
    ('complete_paid_reschedule(text)','v_booking.pending_reschedule_date','v_booking.pending_reschedule_start_minutes',
       'v_end_minutes','v_booking.id')
  ) f(signature,day_col,begin_col,end_col,ignore_id) loop
    fn:=('public.'||item.signature)::regprocedure;
    select pg_get_functiondef(p.oid) into definition from pg_proc p
      where p.oid=fn and p.prosecdef and p.proowner=(select relowner from pg_class where oid='airbnb_ops.capacity'::regclass);
    if definition is null or definition ilike '%airbnb_ops.%'
      or (select count(*) from regexp_matches(definition,anchor,'gi'))<>1
      or definition !~* 'from\s+availability_slots\s+a\s+join\s+availability_slot_locations'
      or definition !~* 'b\.assigned_member_id\s*=\s*a\.member_id'
      then raise exception 'REVIEW_FUNCTION %',item.signature; end if;
    predicate:=format('and airbnb_ops.direct_free(a.member_id,%s,%s,%s,%s) ',
      item.day_col,item.begin_col,item.end_col,item.ignore_id);
    -- The paid webhook must consume the reserved person, not roll the dice again.
    if item.signature='complete_paid_reschedule(text)' then
      predicate:=predicate||'and exists(select from airbnb_ops.moves hold where hold.booking_id=v_booking.id
        and hold.member_id=a.member_id and hold.date=v_booking.pending_reschedule_date
        and hold.start_minutes=v_booking.pending_reschedule_start_minutes and hold.end_minutes=v_end_minutes) ';
      -- Do not silently clear a paid intent if its shift was removed.
      if definition !~* 'if\s+v_new_member\s+is\s+null\s+then' then raise exception 'REVIEW_PAID_MOVE'; end if;
      definition:=regexp_replace(definition,'if\s+v_new_member\s+is\s+null\s+then',
        $replace$\& raise exception 'PAID_MOVE_REVIEW_REQUIRED';$replace$,'i');
    end if;
    execute regexp_replace(definition,anchor,predicate||$match$\&$match$,'i');
  end loop;
end;
$migration$;
notify pgrst,'reload schema';
commit;
