-- Production only. Requires pg_cron, http in extensions, and Vault.
-- Keep the bearer out of SQL history, job text, and shared request queues.
do $setup$
begin
  if not exists(select from vault.decrypted_secrets
    where name='membercheck_airbnb_job' and length(decrypted_secret)>=32)
    then raise exception 'MISSING_JOB_SECRET'; end if;
  perform cron.schedule('membercheck-airbnb','*/5 * * * *',$job$
    do $sync$
    declare code int; body text;
    begin
      perform set_config('search_path','pg_catalog,extensions',true);
      perform set_config('http.curlopt_timeout_ms','120000',true);
      select r.status,r.content into code,body
      from vault.decrypted_secrets v
      cross join lateral extensions.http((
        'POST','https://membercheck.vercel.app/api/admin/airbnb/sync',
        array[extensions.http_header('Authorization','Bearer '||v.decrypted_secret)],
        'application/json','{}'
      )::extensions.http_request) r
      where v.name='membercheck_airbnb_job' and length(v.decrypted_secret)>=32;
      if code is distinct from 200 then raise exception 'SYNC_HTTP_FAILURE %',code; end if;
      if coalesce(body::jsonb->>'state','') not in ('imported','blocked','synced','review')
        then raise exception 'INVALID_SYNC_RESPONSE'; end if;
    end $sync$;
  $job$);
end;
$setup$;
-- Stop with select cron.unschedule('membercheck-airbnb');
