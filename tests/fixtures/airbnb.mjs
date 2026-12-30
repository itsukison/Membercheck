import { readFile } from 'node:fs/promises';
export const owner = 'aca9e175-ca9f-4b1f-a9e6-42759a013be3';
export const uuid = x => '00000000-0000-0000-0000-00000000000' + x;
export const a = uuid(1), b = uuid(2), other = uuid(3), place = uuid(4);
export const migration = name => readFile(new URL('../../supabase/migrations/' + name, import.meta.url),'utf8');

export async function setup(db) {
  const old = await migration('20261218071029_restrict_staff_booking_finances.sql');
  await db.exec(`
    create role anon; create role authenticated; create role service_role;
    create schema auth;
    create function auth.uid() returns uuid language sql stable as $$select current_setting('test.actor',true)::uuid$$;
    grant usage on schema auth to authenticated;
    create table members(id uuid primary key, role text, status text, name text);
    grant select on members to authenticated;
    insert into members values ('${owner}','Leader','Active','Owner'), ('${a}','Photographer','Active','A'),
      ('${b}','Photographer','Active','B'), ('${other}','Leader','Active','Other');
    create table locations(id uuid primary key,name text);
    insert into locations values ('${place}','Tokyo');
    create table availability_slots(member_id uuid,date date,start_minutes int,end_minutes int,id uuid primary key default gen_random_uuid());
    create table availability_slot_locations(availability_slot_id uuid references availability_slots(id) on delete cascade,location_id uuid references locations(id));
    create table plans(id uuid primary key, duration_minutes int);
    insert into plans values ('${uuid(6)}',60);
    create table bookings (id uuid primary key default gen_random_uuid(),reference text,client_name text,client_email text,
      client_phone text,client_country text,special_requests text,retouch_notes text,date date,start_minutes int,
      end_minutes int,extra_duration_minutes int,group_size int,status text,payment_confirmed boolean,payment_status text,payment_expires_at timestamptz,
      assigned_member_id uuid,plan_id uuid,location_id uuid,total_price int,
      pending_reschedule_date date,pending_reschedule_start_minutes int,reschedule_session_id text);
    create table booking_addons(booking_id uuid,addon_id uuid);
    create table addons(id uuid,name text);
    insert into bookings (reference,assigned_member_id,status) values ('first','${a}','confirmed'),('second','${b}','confirmed'),('third',null,'confirmed');
    ${old.slice(old.indexOf('create function public.can_view'),old.indexOf('-- A staff ID'))}
  `);
  await db.exec(await migration('20261230060000_airbnb_assignments.sql'));
}

// Exercise the observed parameter types, aliases and selection predicates.
// These minimal selectors deliberately omit unrelated production pricing.
export async function website(db) {
  const selectors = [
    ['get_available_slots','p_date date,p_location_id uuid,p_plan_duration_minutes integer','p_date','slot_start','slot_end'],
    ['get_reschedule_slots','p_booking_id uuid,p_date date','p_date','slot_start','slot_end'],
    ['create_pending_booking','uuid,uuid,p_date date,p_start_minutes int,int,int,text,uuid[],text,text,text,text,text,boolean','p_date','p_start_minutes','v_end_minutes'],
    ['apply_free_reschedule','p_booking_id uuid,p_new_date date,p_new_start_minutes int','p_new_date','p_new_start_minutes','v_end_minutes'],
    ['complete_paid_reschedule','p_session_id text','v_booking.pending_reschedule_date','v_booking.pending_reschedule_start_minutes','v_end_minutes'],
  ];
  for (const [fn,params,date,start,end] of selectors) {
    const paid = fn==='complete_paid_reschedule';
    await db.exec(`create function public.${fn}(${params}) returns uuid
      language plpgsql security definer set search_path=public as $$
      declare v_booking bookings; slot_start int:=660; slot_end int:=720; v_end_minutes int:=720; v_new_member uuid;
      begin
        ${paid ? 'select * into v_booking from bookings where reschedule_session_id=p_session_id for update;' : ''}
        select a.member_id into v_new_member from availability_slots a
          join availability_slot_locations asl on asl.availability_slot_id=a.id
          join members m on m.id=a.member_id
          where a.date=${date} and a.start_minutes<=${start} and a.end_minutes>=${end}
            AND m.status = 'Active'
            AND NOT EXISTS (
              select 1 from bookings b where b.assigned_member_id=a.member_id
                and b.date=${date} and b.start_minutes<${end} and b.end_minutes>${start}
            )
          order by a.member_id limit 1;
        ${paid ? `IF v_new_member IS NULL THEN return null; END IF;
          update bookings set date=pending_reschedule_date,start_minutes=pending_reschedule_start_minutes,
            end_minutes=v_end_minutes,assigned_member_id=v_new_member,pending_reschedule_date=null,
            pending_reschedule_start_minutes=null,reschedule_session_id=null where id=v_booking.id;` : ''}
        return v_new_member;
      end; $$;`);
  }
  await db.exec(await migration('20261230120000_airbnb_website.sql'));
}
