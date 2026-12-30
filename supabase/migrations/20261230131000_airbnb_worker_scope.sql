begin;
-- PostgREST requires an explicit WHERE even for the single worker row.
-- Scope both writes to the lease already locked by this call.
do $patch$
declare
  src text := pg_get_functiondef('public.airbnb_worker(uuid,text,jsonb)'::regprocedure);
begin
  if position('else stamp end;' in src)=0 or position('ledger=p_data->''blocks'';' in src)=0
    then raise exception 'CHECK_WORKER_VERSION'; end if;
  src:=replace(src,'else stamp end;','else stamp end where singleton and run=p_run;');
  src:=replace(src,'ledger=p_data->''blocks'';','ledger=p_data->''blocks'' where singleton and run=p_run;');
  execute src;
end $patch$;
notify pgrst,'reload schema';
commit;
