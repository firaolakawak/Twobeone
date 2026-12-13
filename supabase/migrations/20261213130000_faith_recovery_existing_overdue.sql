-- Include existing saved, unfinished challenges of any age, after mutual
-- make-up consent. Do not invent empty historical days or reopen credited days.
set lock_timeout = '10s';
set statement_timeout = '120s';
do $$
declare definition text; needle text;
begin
  definition := pg_get_functiondef('public.daily_faith_recovery(uuid,text,jsonb)'::regprocedure);
  needle := 'for v_day in select day::date from generate_series(v_start::timestamp,(v_today-1)::timestamp,interval ''1 day'') day order by day loop';
  if position(needle in definition)=0 then raise exception 'Unexpected recovery candidate definition'; end if;
  definition := replace(definition,needle,$replacement$
    for v_day in
      select candidate_day from (
        select day::date candidate_day
          from generate_series(v_start::timestamp,(v_today-1)::timestamp,interval '1 day') day
        union
        select challenge_day from public.daily_faith_challenges
          where couple_key=v_pair and challenge_day >= v_goal.started_challenge_day
            and challenge_day < v_today
            and (v_goal.baseline_last_day is null or challenge_day > v_goal.baseline_last_day)
          group by challenge_day
          having count(*) filter (where completed_at is not null) < 2
      ) candidates order by candidate_day
    loop
  $replacement$);
  needle := '''weeklyRemaining'',greatest(0,3-v_week_count),''items'',v_items';
  if position(needle in definition)=0 then raise exception 'Unexpected recovery response definition'; end if;
  definition := replace(definition,needle,$replacement$
    'preferencesSet',v_self.user_id is not null,
    'overdueCount',(select count(*) from (
      select challenge_day from public.daily_faith_challenges challenge
        where couple_key=v_pair and challenge_day >= v_goal.started_challenge_day
          and challenge_day < v_today
          and (v_goal.baseline_last_day is null or challenge_day > v_goal.baseline_last_day)
          and not exists(select 1 from public.faith_recovery_days recovery
            where recovery.couple_key=v_pair and recovery.challenge_day=challenge.challenge_day
              and (recovery.cancelled_at is not null or recovery.recovered_at is not null))
        group by challenge_day
        having count(*) filter (where completed_at is not null) < 2
    ) overdue),
    'weeklyRemaining',greatest(0,3-v_week_count),'items',v_items
  $replacement$);
  execute definition;
end;
$$;
