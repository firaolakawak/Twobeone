-- Voluntary, mutually approved recovery. Currency amounts are game rules,
-- never exchange rates or payment instructions. No payment provider is called.
set lock_timeout = '10s';
set statement_timeout = '120s';

create table public.faith_recovery_preferences (
  couple_key text not null references public.character_house_goals(couple_key) on delete cascade,
  user_id uuid not null references public.user_profiles(id) on delete cascade,
  categories text[] not null default '{}',
  currency text not null default 'ETB' check (currency in ('ETB', 'AED', 'USD')),
  paused boolean not null default true,
  eligible_from date not null,
  primary key (couple_key, user_id),
  check (categories <@ array['kindness','playful','exercise','cash']::text[])
);
create table public.faith_recovery_days (
  couple_key text not null references public.character_house_goals(couple_key) on delete cascade,
  challenge_day date not null,
  created_at timestamptz not null default now(),
  recovered_at timestamptz,
  cancelled_at timestamptz,
  primary key (couple_key, challenge_day),
  check (recovered_at is null or cancelled_at is null)
);
create table public.faith_recovery_assignments (
  couple_key text not null,
  challenge_day date not null,
  user_id uuid not null references public.user_profiles(id) on delete cascade,
  task text not null check (task in ('kindness_note','kindness_help','playful_dance','playful_game','exercise_walk','exercise_stretch','cash')),
  currency text not null check (currency in ('ETB','AED','USD')),
  points smallint not null default 100 check (points = 100),
  done_at timestamptz,
  confirmed_at timestamptz,
  confirmed_by uuid references public.user_profiles(id) on delete cascade,
  swaps smallint not null default 0 check (swaps between 0 and 1),
  primary key (couple_key, challenge_day, user_id),
  foreign key (couple_key, challenge_day) references public.faith_recovery_days on delete cascade,
  check ((confirmed_at is null and confirmed_by is null) or (done_at is not null and confirmed_at is not null and confirmed_by <> user_id))
);
alter table public.faith_recovery_preferences enable row level security;
alter table public.faith_recovery_days enable row level security;
alter table public.faith_recovery_assignments enable row level security;
revoke all on public.faith_recovery_preferences, public.faith_recovery_days, public.faith_recovery_assignments from public, anon, authenticated;
grant all on public.faith_recovery_preferences, public.faith_recovery_days, public.faith_recovery_assignments to service_role;

-- Late original answers cannot grant a block until the make-up is confirmed.
-- Both canonical house progress and history apply the same credit gate.
do $$
declare definition text; needle text;
begin
  definition := pg_get_functiondef('public.character_house_state(text,date)'::regprocedure);
  needle := 'where couple_key = p_pair and completed_at is not null';
  if position(needle in definition) = 0 then raise exception 'Unexpected house state definition'; end if;
  definition := replace(definition, needle, needle || '
    and not exists (select 1 from public.faith_recovery_days recovery
      where recovery.couple_key = p_pair and recovery.challenge_day = daily_faith_challenges.challenge_day
        and recovery.recovered_at is null)');
  execute definition;

  definition := pg_get_functiondef('public.daily_faith_challenge_history(uuid)'::regprocedure);
  needle := 'and own.completed_at is not null';
  if position(needle in definition) = 0 then raise exception 'Unexpected history credit definition'; end if;
  definition := replace(definition, needle, needle || '
          and not exists (select 1 from public.faith_recovery_days recovery
            where recovery.couple_key = v_pair and recovery.challenge_day = days.challenge_day::date
              and recovery.recovered_at is null)');
  needle := 'and eligible.completed_at is not null';
  if position(needle in definition) = 0 then raise exception 'Unexpected history count definition'; end if;
  definition := replace(definition, needle, needle || '
                and not exists (select 1 from public.faith_recovery_days recovery
                  where recovery.couple_key = v_pair and recovery.challenge_day = eligible.challenge_day
                    and recovery.recovered_at is null)');
  needle := '''earnedBlock'', coalesce(';
  if position(needle in definition) = 0 then raise exception 'Unexpected history result definition'; end if;
  definition := replace(definition, needle, '''recovered'', exists (select 1 from public.faith_recovery_days recovery
          where recovery.couple_key = v_pair and recovery.challenge_day = days.challenge_day::date and recovery.recovered_at is not null),
        ' || needle);
  execute definition;
end;
$$;

create function public.daily_faith_recovery(p_user_id uuid, p_action text default 'get', p_payload jsonb default '{}')
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_profile jsonb; v_partner jsonb; v_partner_id uuid; v_pair text;
  v_now timestamptz; v_today date; v_day date; v_start date; v_week date;
  v_goal public.character_house_goals%rowtype;
  v_self public.faith_recovery_preferences%rowtype;
  v_other public.faith_recovery_preferences%rowtype;
  v_recovery public.faith_recovery_days%rowtype;
  v_assignment public.faith_recovery_assignments%rowtype;
  v_own public.daily_faith_challenges%rowtype;
  v_answer public.daily_faith_challenges%rowtype;
  v_categories text[] := '{}'; v_tasks text[] := '{}'; v_swap_tasks text[];
  v_task text; v_user uuid; v_mission text; v_mode integer;
  v_pending integer; v_week_count integer; v_completed integer; v_total integer;
  v_choices integer; v_items jsonb; v_active boolean := false;
begin
  if p_action is null or p_action not in ('get','settings','submit','complete','done','confirm','swap','skip','restore')
    or p_payload is null or jsonb_typeof(p_payload) <> 'object' then
    return jsonb_build_object('code','invalid_submission');
  end if;
  select kv_payload into v_profile from public.user_profiles where id = p_user_id;
  if not coalesce(v_profile->>'partnerId' ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$', false)
    or v_profile->>'partnerId' = p_user_id::text then return jsonb_build_object('code','partner_required'); end if;
  v_partner_id := (v_profile->>'partnerId')::uuid;
  v_pair := least(p_user_id,v_partner_id)::text || ':' || greatest(p_user_id,v_partner_id)::text;
  perform pg_advisory_xact_lock(hashtextextended('daily-faith:' || v_pair,0));
  perform 1 from public.user_profiles where id in (p_user_id,v_partner_id) order by id for share;
  select kv_payload into v_profile from public.user_profiles where id = p_user_id;
  select kv_payload into v_partner from public.user_profiles where id = v_partner_id;
  if v_profile->>'partnerId' is distinct from v_partner_id::text or v_partner->>'partnerId' is distinct from p_user_id::text then
    return jsonb_build_object('code','partner_required');
  end if;
  v_now := clock_timestamp();
  v_today := (v_now at time zone 'Asia/Dubai')::date;
  v_week := date_trunc('week',v_today::timestamp)::date;
  select * into v_goal from public.character_house_goals where couple_key = v_pair;
  if p_action <> 'get' and v_goal.couple_key is null then return jsonb_build_object('code','house_not_started'); end if;

  if p_action = 'settings' then
    if jsonb_typeof(p_payload->'categories') is distinct from 'array'
      or jsonb_array_length(p_payload->'categories') > 4
      or not coalesce(p_payload->>'currency' in ('ETB','AED','USD'),false)
      or jsonb_typeof(p_payload->'paused') is distinct from 'boolean' then
      return jsonb_build_object('code','invalid_submission');
    end if;
    select coalesce(array_agg(distinct value order by value),'{}') into v_categories from jsonb_array_elements_text(p_payload->'categories');
    if not (v_categories <@ array['kindness','playful','exercise','cash']::text[]) then return jsonb_build_object('code','invalid_submission'); end if;
    -- Consent starts today. Resuming never creates a debt for paused days.
    insert into public.faith_recovery_preferences(couple_key,user_id,categories,currency,paused,eligible_from)
      values(v_pair,p_user_id,v_categories,p_payload->>'currency',(p_payload->>'paused')::boolean,v_today)
      on conflict(couple_key,user_id) do update set categories=excluded.categories,currency=excluded.currency,
        paused=excluded.paused,eligible_from=case
          when (faith_recovery_preferences.paused and not excluded.paused)
            or faith_recovery_preferences.categories is distinct from excluded.categories
            or faith_recovery_preferences.currency <> excluded.currency then excluded.eligible_from
          else faith_recovery_preferences.eligible_from end;
  end if;
  select * into v_self from public.faith_recovery_preferences where couple_key=v_pair and user_id=p_user_id;
  select * into v_other from public.faith_recovery_preferences where couple_key=v_pair and user_id=v_partner_id;
  select coalesce(array_agg(category order by category),'{}') into v_categories
    from unnest(coalesce(v_self.categories,'{}')) category
    where category=any(coalesce(v_other.categories,'{}')) and (category <> 'cash' or v_self.currency=v_other.currency);
  v_active := v_goal.couple_key is not null and coalesce(not v_self.paused and not v_other.paused,false) and cardinality(v_categories)>0;
  select coalesce(array_agg(task order by task),'{}') into v_tasks from unnest(array[
    'kindness_note','kindness_help','playful_dance','playful_game','exercise_walk','exercise_stretch','cash'
  ]) task where split_part(task,'_',1)=any(v_categories);
  v_start := greatest(v_goal.started_challenge_day,v_goal.baseline_last_day + 1,v_self.eligible_from,v_other.eligible_from,v_today-7);
  select count(*) into v_pending from public.faith_recovery_days where couple_key=v_pair and recovered_at is null and cancelled_at is null;
  select count(*) into v_week_count from public.faith_recovery_days where couple_key=v_pair
    and (recovered_at at time zone 'Asia/Dubai')::date >= v_week;
  v_completed := (public.character_house_state(v_pair,v_today)->'progress'->>'completedDays')::integer;

  -- Materialize up to three missed days when the couple next opens the app.
  -- Never invent penalties for pre-consent dates or past a completed house.
  if v_active and v_completed < 365 then
    for v_day in select day::date from generate_series(v_start::timestamp,(v_today-1)::timestamp,interval '1 day') day order by day loop
      exit when v_pending >= 3;
      if exists(select 1 from public.faith_recovery_days where couple_key=v_pair and challenge_day=v_day) then continue; end if;
      select count(*) into v_choices from public.daily_faith_challenges where couple_key=v_pair and challenge_day=v_day;
      select count(*) into v_total from public.daily_faith_challenges where couple_key=v_pair and challenge_day=v_day and completed_at is not null;
      if v_total=2 then continue; end if;
      insert into public.faith_recovery_days(couple_key,challenge_day,created_at) values(v_pair,v_day,v_now);
      -- A partner who submitted but was blocked waiting for the other answer
      -- is not assigned a penalty for an activity they could not yet complete.
      v_task := v_tasks[1+floor(random()*cardinality(v_tasks))::integer];
      foreach v_user in array array[p_user_id,v_partner_id] loop
        if not exists(select 1 from public.daily_faith_challenges where couple_key=v_pair and challenge_day=v_day and user_id=v_user)
          or (v_choices=2 and not exists(select 1 from public.daily_faith_challenges where couple_key=v_pair and challenge_day=v_day and user_id=v_user and completed_at is not null)) then
          insert into public.faith_recovery_assignments(couple_key,challenge_day,user_id,task,currency)
            values(v_pair,v_day,v_user,v_task,coalesce(v_self.currency,'ETB'));
        end if;
      end loop;
      v_pending := v_pending+1;
    end loop;
  end if;

  if p_action not in ('get','settings') then
    v_day := public.character_house_legacy_day(p_payload->>'day');
    select * into v_recovery from public.faith_recovery_days where couple_key=v_pair and challenge_day=v_day;
    if v_day is null or v_day >= v_today or v_recovery.couple_key is null then return jsonb_build_object('code','recovery_not_found'); end if;
    -- Terminal retries return the same state and cannot grant a second block.
    if v_recovery.recovered_at is null and v_recovery.cancelled_at is null then
      if p_action='skip' then
        update public.faith_recovery_days set cancelled_at=v_now where couple_key=v_pair and challenge_day=v_day;
      else
        if v_completed >= 365 then return jsonb_build_object('code','recovery_house_complete'); end if;
        if not v_active then return jsonb_build_object('code','recovery_paused'); end if;
        v_mission := 'quest-' || lpad(((((v_day-date '2026-09-17')%30+30)%30)+1)::text,2,'0');
        v_mode := (((v_day-date '2026-09-17')%30+30)%30)%3;
        select * into v_own from public.daily_faith_challenges where couple_key=v_pair and challenge_day=v_day and user_id=p_user_id;
        select * into v_answer from public.daily_faith_challenges where couple_key=v_pair and challenge_day=v_day and user_id=v_partner_id;
        if p_action='submit' then
          if p_payload->>'missionId' is distinct from v_mission
            or not coalesce(p_payload->'choice' in ('0'::jsonb,'1'::jsonb,'2'::jsonb),false)
            or (v_mode=0 and not coalesce(p_payload->'guess' in ('0'::jsonb,'1'::jsonb,'2'::jsonb),false))
            or (v_mode=2 and p_payload->'kindnessDone' is distinct from 'true'::jsonb) then return jsonb_build_object('code','invalid_submission'); end if;
          insert into public.daily_faith_challenges(couple_key,challenge_day,user_id,partner_id,mission_id,choice,guess,kindness_done,submitted_at)
            values(v_pair,v_day,p_user_id,v_partner_id,v_mission,(p_payload->>'choice')::smallint,
              case when v_mode=0 then (p_payload->>'guess')::smallint end,v_mode=2,v_now)
            on conflict(couple_key,challenge_day,user_id) do nothing;
        elsif p_action='complete' then
          if v_own.user_id is null or v_answer.user_id is null then return jsonb_build_object('code','waiting_for_partner'); end if;
          update public.daily_faith_challenges set completed_at=coalesce(completed_at,v_now)
            where couple_key=v_pair and challenge_day=v_day and user_id=p_user_id;
        elsif p_action in ('done','swap') then
          select * into v_assignment from public.faith_recovery_assignments where couple_key=v_pair and challenge_day=v_day and user_id=p_user_id;
          if v_assignment.user_id is null then return jsonb_build_object('code','recovery_forbidden'); end if;
          if p_action='done' then
            if not (split_part(v_assignment.task,'_',1)=any(v_categories))
              or (v_assignment.task='cash' and (v_assignment.currency<>v_self.currency or v_assignment.currency<>v_other.currency)) then
              return jsonb_build_object('code','recovery_paused');
            end if;
            update public.faith_recovery_assignments set done_at=coalesce(done_at,v_now)
              where couple_key=v_pair and challenge_day=v_day and user_id=p_user_id;
          elsif v_assignment.done_at is null and v_assignment.swaps=0 then
            select array_agg(task) into v_swap_tasks from unnest(v_tasks) task where task <> 'cash' and task <> v_assignment.task;
            if coalesce(cardinality(v_swap_tasks),0)=0 then return jsonb_build_object('code','recovery_no_swap'); end if;
            update public.faith_recovery_assignments set task=v_swap_tasks[1+floor(random()*cardinality(v_swap_tasks))::integer],swaps=1
              where couple_key=v_pair and challenge_day=v_day and user_id=p_user_id;
          else return jsonb_build_object('code','recovery_no_swap'); end if;
        elsif p_action='confirm' then
          -- Target is always the other partner, never a caller-selected user.
          select * into v_assignment from public.faith_recovery_assignments where couple_key=v_pair and challenge_day=v_day and user_id=v_partner_id;
          if not (split_part(v_assignment.task,'_',1)=any(v_categories))
            or (v_assignment.task='cash' and (v_assignment.currency<>v_self.currency or v_assignment.currency<>v_other.currency)) then
            return jsonb_build_object('code','recovery_paused');
          end if;
          update public.faith_recovery_assignments set confirmed_at=coalesce(confirmed_at,v_now),confirmed_by=p_user_id
            where couple_key=v_pair and challenge_day=v_day and user_id=v_partner_id and done_at is not null;
          if not found then return jsonb_build_object('code','recovery_not_done'); end if;
        end if;
        select count(*) into v_total from public.daily_faith_challenges where couple_key=v_pair and challenge_day=v_day and completed_at is not null;
        if v_total=2 and not exists(select 1 from public.faith_recovery_assignments where couple_key=v_pair and challenge_day=v_day and confirmed_at is null) then
          if v_week_count < 3 and v_completed < 365 then
            update public.faith_recovery_days set recovered_at=v_now where couple_key=v_pair and challenge_day=v_day;
            v_week_count := v_week_count+1;
          elsif p_action='restore' then return jsonb_build_object('code','recovery_limit'); end if;
        elsif p_action='restore' then return jsonb_build_object('code','recovery_incomplete'); end if;
      end if;
    end if;
  end if;

  select coalesce(jsonb_agg(item order by challenge_day desc),'[]') into v_items from (
    select r.challenge_day,jsonb_build_object(
      'day',r.challenge_day,'recoveredAt',r.recovered_at,'cancelledAt',r.cancelled_at,
      'challenge',jsonb_build_object(
        'day',r.challenge_day,
        'missionId','quest-' || lpad(((((r.challenge_day-date '2026-09-17')%30+30)%30)+1)::text,2,'0'),
        'resetsAt',(r.challenge_day+1)::timestamp at time zone 'Asia/Dubai',
        'own',case when own.user_id is null then null else jsonb_build_object('choice',own.choice,'guess',own.guess,'submittedAt',own.submitted_at,'completedAt',own.completed_at) end,
        'partner',jsonb_build_object('submitted',other.user_id is not null,'completed',other.completed_at is not null)
          || case when own.user_id is not null and other.user_id is not null then jsonb_build_object('choice',other.choice,'guess',other.guess) else '{}'::jsonb end,
        'bothSubmitted',own.user_id is not null and other.user_id is not null
      ),
      'assignments',(select jsonb_agg(jsonb_build_object(
        'mine',a.user_id=p_user_id,'task',a.task,'currency',a.currency,'points',a.points,
        'amount',case a.currency when 'ETB' then 100 when 'AED' then 3 else 1 end,
        'done',a.done_at is not null,'confirmed',a.confirmed_at is not null,'swaps',a.swaps
      ) order by a.user_id) from public.faith_recovery_assignments a where a.couple_key=v_pair and a.challenge_day=r.challenge_day)
    ) item from public.faith_recovery_days r
    left join public.daily_faith_challenges own on own.couple_key=v_pair and own.challenge_day=r.challenge_day and own.user_id=p_user_id
    left join public.daily_faith_challenges other on other.couple_key=v_pair and other.challenge_day=r.challenge_day and other.user_id=v_partner_id
    where r.couple_key=v_pair
    order by (r.recovered_at is null and r.cancelled_at is null) desc,r.challenge_day desc limit 10
  ) visible;
  v_completed := (public.character_house_state(v_pair,v_today)->'progress'->>'completedDays')::integer;
  return jsonb_build_object('recovery',jsonb_build_object(
    'day',v_today,'houseStarted',v_goal.couple_key is not null,'houseComplete',v_completed>=365,'active',v_active and v_completed<365,
    'preferences',jsonb_build_object('categories',coalesce(v_self.categories,'{}'),'currency',coalesce(v_self.currency,'ETB'),'paused',coalesce(v_self.paused,true)),
    'partnerReady',coalesce(not v_other.paused,false),'sharedCategories',v_categories,
    'weeklyRemaining',greatest(0,3-v_week_count),'items',v_items
  ));
end;
$$;
revoke all on function public.daily_faith_recovery(uuid,text,jsonb) from public, anon, authenticated;
grant execute on function public.daily_faith_recovery(uuid,text,jsonb) to service_role;
