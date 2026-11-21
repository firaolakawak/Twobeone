-- A bounded, privacy-safe view of the couple's recent shared challenges.
-- Historical partner choices are exposed only after both answers exist for
-- that day, matching the protection used by today's challenge response.
set lock_timeout = '10s';
set statement_timeout = '120s';

create function public.daily_faith_challenge_history(
  p_user_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_profile jsonb;
  v_partner jsonb;
  v_partner_id uuid;
  v_pair text;
  v_today date;
  v_history jsonb;
begin
  select kv_payload into v_profile from public.user_profiles where id = p_user_id;
  if not coalesce(v_profile->>'partnerId' ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$', false)
    or v_profile->>'partnerId' = p_user_id::text then
    return jsonb_build_object('code', 'partner_required');
  end if;

  v_partner_id := (v_profile->>'partnerId')::uuid;
  v_pair := least(p_user_id, v_partner_id)::text || ':' || greatest(p_user_id, v_partner_id)::text;
  perform pg_advisory_xact_lock(hashtextextended('daily-faith:' || v_pair, 0));
  perform 1 from public.user_profiles where id in (p_user_id, v_partner_id) order by id for share;
  select kv_payload into v_profile from public.user_profiles where id = p_user_id;
  select kv_payload into v_partner from public.user_profiles where id = v_partner_id;
  if v_profile->>'partnerId' is distinct from v_partner_id::text
    or v_partner->>'partnerId' is distinct from p_user_id::text then
    return jsonb_build_object('code', 'partner_required');
  end if;

  v_today := (clock_timestamp() at time zone 'Asia/Dubai')::date;

  select coalesce(jsonb_agg(day_item order by challenge_day desc), '[]'::jsonb)
    into v_history
  from (
    select days.challenge_day,
      jsonb_build_object(
        'day', days.challenge_day::date,
        'missionId', 'quest-' || lpad(
          ((((days.challenge_day::date - date '2026-09-17') % 30 + 30) % 30) + 1)::text,
          2, '0'
        ),
        'own', case when own.user_id is null then null else
          jsonb_build_object(
            'choice', own.choice,
            'guess', own.guess,
            'submittedAt', own.submitted_at,
            'completedAt', own.completed_at
          ) end,
        'partner', jsonb_build_object(
          'submitted', other.user_id is not null,
          'completed', other.completed_at is not null,
          'submittedAt', other.submitted_at,
          'choice', case when own.user_id is not null and other.user_id is not null then other.choice end,
          'guess', case when own.user_id is not null and other.user_id is not null then other.guess end
        ),
        'bothSubmitted', own.user_id is not null and other.user_id is not null,
        'bothCompleted', own.completed_at is not null and other.completed_at is not null,
        'earnedBlock', coalesce(
          goal.couple_key is not null
          and own.completed_at is not null
          and other.completed_at is not null
          and days.challenge_day::date >= goal.started_challenge_day
          and (goal.baseline_last_day is null or days.challenge_day::date > goal.baseline_last_day)
          and (
            select count(*)::integer
            from (
              select challenge_day
              from public.daily_faith_challenges eligible
              where eligible.couple_key = v_pair
                and eligible.completed_at is not null
                and eligible.challenge_day >= goal.started_challenge_day
                and eligible.challenge_day <= days.challenge_day::date
                and (goal.baseline_last_day is null or eligible.challenge_day > goal.baseline_last_day)
              group by challenge_day
              having count(distinct user_id) = 2
            ) completed_days
          ) <= greatest(0, 365 - goal.baseline_days),
          false
        )
      ) as day_item
    from generate_series(v_today - 29, v_today, interval '1 day') as days(challenge_day)
    left join public.daily_faith_challenges own
      on own.couple_key = v_pair
      and own.challenge_day = days.challenge_day::date
      and own.user_id = p_user_id
    left join public.daily_faith_challenges other
      on other.couple_key = v_pair
      and other.challenge_day = days.challenge_day::date
      and other.user_id = v_partner_id
    left join public.character_house_goals goal
      on goal.couple_key = v_pair
  ) recent;

  return jsonb_build_object('history', v_history);
end;
$$;

revoke all on function public.daily_faith_challenge_history(uuid) from public, anon, authenticated;
grant execute on function public.daily_faith_challenge_history(uuid) to service_role;
