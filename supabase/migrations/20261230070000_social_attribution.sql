-- Shared by photo and Membercheck. All access goes through trusted server routes.
begin;
create table public.social_sources (
  code text primary key check (code ~ '^[a-z][a-z0-9_]{1,63}$'),
  account text not null check (account in ('ig_main','ig_sub','tt_main','tt_sub')),
  route text not null check (route in ('bio','dm','reel')),
  title text not null check (length(title) between 1 and 120),
  format text,
  post_id text,
  published_at timestamptz,
  scheduled_at timestamptz,
  verified_at timestamptz,
  created_at timestamptz not null default now(),
  unique(account,post_id),
  check (route <> 'reel' or account='ig_main')
);
insert into public.social_sources(code,account,route,title) values
 ('ig_main_bio','ig_main','bio','Instagram bio'),
 ('ig_main_manychat','ig_main','dm','Shared Japan DM'),
 ('ig_sub_bio','ig_sub','bio','Instagram bio'),
 ('tt_main_bio','tt_main','bio','TikTok bio'),
 ('tt_sub_bio','tt_sub','bio','TikTok bio');

create table public.social_visits (
  id uuid primary key default gen_random_uuid(),
  code text not null references public.social_sources,
  visited_at timestamptz not null default now(),
  browser uuid,
  customer uuid,
  -- Monthly, source-specific anonymous reporting key, never sent to a browser.
  cohort_key uuid not null
);
create index social_visits_browser on public.social_visits(browser,visited_at) where browser is not null;
create index social_visits_customer on public.social_visits(customer,visited_at) where customer is not null;
create index social_visits_time on public.social_visits(visited_at);
create table public.social_checkouts (
  booking_id uuid primary key references public.bookings(id) on delete cascade,
  started_at timestamptz not null,
  first_visit uuid references public.social_visits,
  last_visit uuid references public.social_visits
);
create table public.social_totals (
  code text not null references public.social_sources,
  metric text not null check (metric in ('views','japan','opens','sends','clicks')),
  observed_at timestamptz not null,
  value integer not null check(value >= 0),
  origin text not null check(origin in ('manual','zernio')),
  primary key (code,metric,observed_at)
);
create table public.social_sync (
  provider text primary key,
  attempted_at timestamptz not null default now(),
  status text not null
);

alter table public.social_sources enable row level security;
alter table public.social_visits enable row level security;
alter table public.social_checkouts enable row level security;
alter table public.social_totals enable row level security;
alter table public.social_sync enable row level security;
revoke all on public.social_sources,public.social_visits,public.social_checkouts,public.social_totals,public.social_sync from public,anon,authenticated;
grant select,insert,update on public.social_sources,public.social_visits,public.social_checkouts,public.social_totals,public.social_sync to service_role;

create function public.social_expire() returns void language sql set search_path='' as $$
  update public.social_visits set browser=null,customer=null
    where visited_at < now()-interval '2160 hours' and (browser is not null or customer is not null);
$$;

create function public.social_capture(p_browser uuid,p_customer uuid,p_code text)
returns boolean language plpgsql set search_path='' as $$
declare
  prior public.social_visits;
  group_id uuid;
begin
  if p_browser is null then return false; end if;
  perform pg_advisory_xact_lock(hashtextextended(p_browser::text,0));
  if p_customer is not null then
    -- Claim anonymous visits only once. Bound visits never move between accounts.
    update public.social_visits set customer=p_customer
      where browser=p_browser and customer is null and visited_at>=now()-interval '2160 hours';
  end if;
  if p_code is null or not exists(select 1 from public.social_sources where code=p_code) then
    return false;
  end if;
  select * into prior from public.social_visits where browser=p_browser
    and customer is not distinct from p_customer order by visited_at desc,id desc limit 1;
  if prior.code=p_code and prior.visited_at>now()-interval '30 minutes' then return true; end if;
  select cohort_key into group_id from public.social_visits
    where code=p_code and visited_at>=date_trunc('month',now(),'Asia/Tokyo')
    and ((p_customer is not null and customer=p_customer) or
      (browser=p_browser and customer is not distinct from p_customer)) limit 1;
  insert into public.social_visits(code,browser,customer,cohort_key)
    values(p_code,p_browser,p_customer,coalesce(group_id,gen_random_uuid()));
  return true;
end;
$$;

-- A resumed payment uses the original booking time. Never overwrite a frozen pair.
create function public.social_checkout(p_booking uuid,p_customer uuid,p_browser uuid)
returns void language plpgsql set search_path='' as $$
declare at_time timestamptz;
begin
  select created_at into at_time from public.bookings where id=p_booking and tourist_id=p_customer;
  if at_time is null or exists(select 1 from public.social_checkouts where booking_id=p_booking) then return; end if;
  perform public.social_capture(p_browser,p_customer,null);
  insert into public.social_checkouts(booking_id,started_at,first_visit,last_visit)
  select p_booking,at_time,(array_agg(id order by visited_at,id))[1],
    (array_agg(id order by visited_at desc,id desc))[1]
    from public.social_visits where customer=p_customer
    and visited_at between at_time-interval '2160 hours' and at_time
  on conflict(booking_id) do nothing;
end;
$$;
revoke all on function public.social_capture(uuid,uuid,text),public.social_checkout(uuid,uuid,uuid),public.social_expire() from public,anon,authenticated;
grant execute on function public.social_capture(uuid,uuid,text),public.social_checkout(uuid,uuid,uuid),public.social_expire() to service_role;
commit;
