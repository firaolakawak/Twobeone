/** Disposable PostgreSQL integration test. Pass a local PGlite dist/index.js; no live accounts. */
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
const { PGlite } = await import(pathToFileURL(process.argv[2]).href);
const db = new PGlite();
const ids = Array.from({ length: 12 }, (_, i) => `00000000-0000-4000-8000-${String(i + 1).padStart(12, '0')}`);
const [a,b,c,d,e,f,g,h,i,j,k,l] = ids;
let checks=0;
const check=async (name,work)=>{await work(); checks++; console.log(`PASS ${name}`);};
const clock=instant=>db.query("select set_config('test.faith_now',$1,false)",[`${instant}T12:00:00Z`]);
const rpc=async (name,user,action='get',payload={})=>(await db.query(`select public.${name}($1::uuid,$2,$3::jsonb) as value`,[user,action,JSON.stringify(payload)])).rows[0].value;
const recovery=(user,action='get',payload={})=>rpc('daily_faith_recovery',user,action,payload);
const daily=(user,action='today',payload={})=>rpc('daily_faith_challenge',user,action,payload);
const prefs=(user,categories=['kindness','playful','exercise'],currency='ETB',paused=false)=>recovery(user,'settings',{categories,currency,paused});
const profile=(user,partner)=>db.query('insert into public.user_profiles(id,kv_payload) values($1,$2) on conflict(id) do update set kv_payload=excluded.kv_payload',[user,JSON.stringify({partnerId:partner})]);
const answer=async user=>{const state=(await daily(user)).challenge; return daily(user,'submit',{day:state.day,missionId:state.missionId,choice:1,guess:2,kindnessDone:true});};
const finishMissed=async (one,two,day)=>{
  for(const user of [one,two]) {
    const item=(await recovery(user)).recovery.items.find(item=>item.day===day);
    await recovery(user,'submit',{day,missionId:item.challenge.missionId,choice:1,guess:2,kindnessDone:true});
  }
  for(const user of [one,two]) await recovery(user,'complete',{day});
};
const penalties=async (one,two,day)=>{
  const item=(await recovery(one)).recovery.items.find(item=>item.day===day);
  for(const assignment of item.assignments) {
    const assigned=assignment.mine?one:two; const partner=assignment.mine?two:one;
    assert.ok((await recovery(assigned,'done',{day})).recovery);
    assert.ok((await recovery(partner,'confirm',{day})).recovery);
  }
};
try {
  await db.exec(`create role anon; create role authenticated; create role service_role;
    create table public.user_profiles(id uuid primary key,kv_payload jsonb not null);
    create table public.app_records(domain text not null,source_key text not null,record_type text not null,owner_id text,couple_id text,payload jsonb not null,
      created_at timestamptz default now(),updated_at timestamptz default now(),primary key(domain,source_key)) partition by list(domain);
    create table public.app_notifications partition of public.app_records for values in ('notifications');`);
  for(const name of ['20260917220000_daily_faith_challenges','20260917230000_character_house_daily_progress','20260917233000_character_house_completion_and_design_updates','20260927120000_character_house_partner_completion_status','20260928120000_daily_faith_challenge_abu_dhabi_midnight','20261121104500_daily_faith_challenge_history','20261213120000_daily_faith_makeup_missions','20261213130000_faith_recovery_existing_overdue']) {
    await db.exec(await readFile(new URL(`../../../migrations/${name}.sql`,import.meta.url),'utf8'));
  }
  // Substitute only clocks in this disposable database.
  for(const signature of ['daily_faith_challenge_answers(uuid,text,jsonb)','character_house(uuid,text,jsonb)','daily_faith_recovery(uuid,text,jsonb)','daily_faith_challenge_history(uuid)']) {
    const definition=(await db.query('select pg_get_functiondef($1::regprocedure) as value',[`public.${signature}`])).rows[0].value;
    const changed=definition.replaceAll('clock_timestamp()',"current_setting('test.faith_now')::timestamptz");
    assert.notEqual(definition,changed); await db.exec(changed);
  }
  await clock('2026-12-01');
  for(let index=0;index<ids.length;index+=2) { await profile(ids[index],ids[index+1]); await profile(ids[index+1],ids[index]); }
  await check('migration compiles; private recovery tables and RPC reject direct client access',async()=>{
    const row=(await db.query(`select has_table_privilege('authenticated','public.faith_recovery_assignments','insert') as write,
      has_function_privilege('anon','public.daily_faith_recovery(uuid,text,jsonb)','execute') as anon,
      has_function_privilege('service_role','public.daily_faith_recovery(uuid,text,jsonb)','execute') as service`)).rows[0];
    assert.deepEqual(row,{write:false,anon:false,service:true});
    assert.equal((await recovery(a)).recovery.houseStarted,false);
    assert.equal((await prefs(a)).code,'house_not_started');
  });
  for(const user of [a,c,e,g,i,k]) await rpc('character_house',user,'start',{homeType:'house',bedrooms:2});
  await check('requires both opt-ins and never invents empty pre-consent days',async()=>{
    await prefs(a);
    await clock('2026-12-02');
    assert.equal((await recovery(a)).recovery.items.length,0);
    await prefs(b);
    assert.equal((await recovery(a)).recovery.items.length,0);
    await answer(a); // a is blocked by b: only b should receive a penalty.
    await clock('2026-12-03');
    const result=(await recovery(a)).recovery;
    assert.equal(result.active,true); assert.equal(result.items.length,1);
    assert.equal(result.items[0].day,'2026-12-02');
    assert.equal(result.items[0].assignments.length,1); assert.equal(result.items[0].assignments[0].mine,false);
    assert.equal(result.items[0].assignments[0].points,100);
    assert.equal(result.items[0].challenge.partner.choice,undefined);
    await prefs(a);
    const saved=(await db.query('select eligible_from::text as day from public.faith_recovery_preferences where user_id=$1',[a])).rows[0];
    assert.equal(saved.day,'2026-12-01'); // Retry consent without erasing the previous eligible days.
  });
  await check('only the assigned person marks done; only their partner confirms afterward',async()=>{
    assert.equal((await recovery(a,'done',{day:'2026-12-02'})).code,'recovery_forbidden');
    assert.equal((await recovery(a,'confirm',{day:'2026-12-02'})).code,'recovery_not_done');
    await recovery(b,'done',{day:'2026-12-02'});
    assert.equal((await recovery(b,'confirm',{day:'2026-12-02'})).code,'recovery_not_done');
    await recovery(a,'confirm',{day:'2026-12-02'});
    assert.equal((await daily(a)).challenge.house.completedDays,0);
  });
  await check('requires missed answers and both activities, then restores exactly one block',async()=>{
    const before=(await recovery(b)).recovery.items[0];
    assert.equal((await recovery(a,'complete',{day:before.day})).code,'waiting_for_partner');
    await recovery(b,'submit',{day:before.day,missionId:before.challenge.missionId,choice:2,guess:0,kindnessDone:true});
    const revealed=(await recovery(b)).recovery.items[0];
    assert.equal(revealed.challenge.partner.choice,1);
    await recovery(a,'complete',{day:before.day});
    assert.equal((await daily(a)).challenge.house.completedDays,0);
    const restored=(await recovery(b,'complete',{day:before.day})).recovery.items[0];
    assert.ok(restored.recoveredAt);
    assert.equal((await daily(a)).challenge.house.completedDays,1);
    for(let count=0;count<5;count++) await recovery(a,'restore',{day:before.day});
    assert.equal((await daily(a)).challenge.house.completedDays,1);
    const history=(await db.query('select public.daily_faith_challenge_history($1::uuid) as value',[a])).rows[0].value.history;
    assert.equal(history.find(item=>item.day===before.day).earnedBlock,true);
    assert.equal(history.find(item=>item.day===before.day).recovered,true);
  });
  await check('late original completions alone cannot mint house or history credit',async()=>{
    await clock('2026-12-01'); await prefs(c); await prefs(d); await clock('2026-12-02');
    await finishMissed(c,d,'2026-12-01');
    assert.equal((await daily(c)).challenge.house.completedDays,0);
    const history=(await db.query('select public.daily_faith_challenge_history($1::uuid) as value',[c])).rows[0].value.history;
    assert.equal(history.find(item=>item.day==='2026-12-01').bothCompleted,true);
    assert.equal(history.find(item=>item.day==='2026-12-01').earnedBlock,false);
    await penalties(c,d,'2026-12-01');
    assert.equal((await daily(c)).challenge.house.completedDays,1);
  });
  await check('both missing receive shared activity assignments; one permitted swap is durable',async()=>{
    await clock('2026-12-03');
    const item=(await recovery(c)).recovery.items.find(item=>item.day==='2026-12-02');
    assert.equal(item.assignments.length,2); assert.equal(item.assignments[0].task,item.assignments[1].task);
    const swapped=(await recovery(c,'swap',{day:item.day})).recovery.items.find(value=>value.day===item.day);
    assert.notEqual(swapped.assignments.find(value=>value.mine).task,item.assignments.find(value=>value.mine).task);
    assert.equal(swapped.assignments.find(value=>value.mine).swaps,1);
    assert.equal((await recovery(c,'swap',{day:item.day})).code,'recovery_no_swap');
  });
  await check('pausing stops completions, skip gives no credit, and resume excludes paused days',async()=>{
    await prefs(c,['kindness'],'ETB',true);
    assert.equal((await recovery(d,'done',{day:'2026-12-02'})).code,'recovery_paused');
    const skipped=(await recovery(c,'skip',{day:'2026-12-02'})).recovery.items.find(item=>item.day==='2026-12-02');
    assert.ok(skipped.cancelledAt); assert.equal(skipped.recoveredAt,null);
    await clock('2026-12-08'); await prefs(c,['kindness']);
    assert.equal((await recovery(c)).recovery.items.filter(item=>!item.recoveredAt&&!item.cancelledAt).length,0);
    assert.equal((await daily(c)).challenge.house.completedDays,1);
  });
  await check('cash requires both consents and matching currencies; values are fixed per assignment',async()=>{
    await clock('2026-12-01'); await prefs(e,['cash'],'AED'); await prefs(f,['cash'],'USD');
    await clock('2026-12-02'); assert.equal((await recovery(e)).recovery.active,false);
    await prefs(f,['cash'],'AED');
    await clock('2026-12-03');
    const item=(await recovery(e)).recovery.items[0];
    assert.equal(item.assignments[0].task,'cash'); assert.equal(item.assignments[0].amount,3);
    await prefs(f,['kindness','cash'],'USD'); await prefs(e,['kindness','cash'],'USD');
    assert.equal((await recovery(e,'done',{day:item.day})).code,'recovery_paused');
    assert.ok((await recovery(e,'swap',{day:item.day})).recovery);
    for(const [one,two,currency,amount] of [[g,h,'ETB',100],[i,j,'USD',1]]) {
      await prefs(one,['cash'],currency); await prefs(two,['cash'],currency);
      await clock('2026-12-04');
      assert.equal((await recovery(one)).recovery.items[0].assignments[0].amount,amount);
      await clock('2026-12-03');
    }
  });
  await check('three pending days cap; weekly cap preserves ready missions until next Dubai week',async()=>{
    await clock('2026-12-01'); await prefs(k,['kindness']); await prefs(l,['kindness']);
    await clock('2026-12-07');
    const items=(await recovery(k)).recovery.items;
    assert.equal(items.length,3); assert.equal(items.map(item=>item.day).sort()[0],'2026-12-01');
    for(const day of ['2026-12-01','2026-12-02','2026-12-03']) { await finishMissed(k,l,day); await penalties(k,l,day); }
    assert.equal((await daily(k)).challenge.house.completedDays,3);
    assert.equal((await recovery(k)).recovery.weeklyRemaining,0);
    await finishMissed(k,l,'2026-12-04'); await penalties(k,l,'2026-12-04');
    assert.equal((await recovery(k,'restore',{day:'2026-12-04'})).code,'recovery_limit');
    assert.equal((await daily(k)).challenge.house.completedDays,3);
    await clock('2026-12-14');
    const result=await recovery(k,'restore',{day:'2026-12-04'});
    assert.ok(result.recovery.items.find(item=>item.day==='2026-12-04').recoveredAt);
    assert.equal((await daily(k)).challenge.house.completedDays,4);
    assert.equal((await daily(k)).challenge.house.todayContributed,false);
  });
  await check('forged days, other couples, invalid choices and disconnected partners cannot recover',async()=>{
    assert.equal((await recovery(a,'restore',{day:'2020-01-01',points:0})).code,'recovery_not_found');
    assert.equal((await recovery(a,'restore',{day:'2026-12-14'})).code,'recovery_not_found');
    assert.equal((await recovery(a,'settings',{categories:['anything'],currency:'ETB',paused:false})).code,'invalid_submission');
    await profile(b,null); assert.equal((await recovery(a)).code,'partner_required');
    assert.equal((await recovery(b,'restore',{day:'2026-12-02'})).code,'partner_required');
  });
  await check('completed houses stop assignments and cannot exceed 365 through recovery',async()=>{
    await db.query('update public.character_house_goals set baseline_days=365 where couple_key=$1',[[e,f].sort().join(':')]);
    const result=(await recovery(e)).recovery;
    assert.equal(result.houseComplete,true); assert.equal(result.active,false);
    assert.equal((await recovery(e,'restore',{day:'2026-12-02'})).code,'recovery_house_complete');
    assert.equal((await daily(e)).challenge.house.completedDays,365);
  });
  await check('existing overdue answers older than thirty days recover after opt-in without touching notifications',async()=>{
    const one='00000000-0000-4000-8000-000000000013';
    const two='00000000-0000-4000-8000-000000000014';
    await profile(one,two); await profile(two,one);
    await clock('2026-09-30'); await answer(one); // Before house: never a recovery candidate.
    await clock('2026-10-01'); await rpc('character_house',one,'start',{homeType:'house',bedrooms:2});
    await clock('2026-10-02'); await answer(one);
    await clock('2026-10-03'); await answer(one); await answer(two);
    const day=(await daily(one)).challenge;
    await daily(one,'complete',{day:day.day,missionId:day.missionId});
    await clock('2026-10-04'); await answer(one); await answer(two);
    const finished=(await daily(one)).challenge;
    await daily(one,'complete',{day:finished.day,missionId:finished.missionId});
    await daily(two,'complete',{day:finished.day,missionId:finished.missionId});
    await clock('2026-12-14');
    const noticesBefore=(await db.query('select count(*)::integer count from public.app_notifications')).rows[0].count;
    const invitation=(await recovery(one)).recovery;
    assert.equal(invitation.overdueCount,2); assert.equal(invitation.items.length,0);
    await prefs(one,['kindness']);
    assert.equal((await recovery(one)).recovery.items.length,0);
    const opted=(await prefs(two,['kindness'])).recovery;
    assert.deepEqual(opted.items.map(item=>item.day),['2026-10-03','2026-10-02']);
    for(const item of opted.items) {
      assert.equal(item.assignments.length,1);
      assert.equal(item.assignments[0].mine,true); // two missed both days; one was blocked or completed.
    }
    assert.equal((await daily(one)).challenge.house.completedDays,1);
    await finishMissed(one,two,'2026-10-02'); await penalties(one,two,'2026-10-02');
    assert.equal((await daily(one)).challenge.house.completedDays,2);
    await recovery(one,'restore',{day:'2026-10-02'});
    assert.equal((await daily(one)).challenge.house.completedDays,2);
    await recovery(one,'skip',{day:'2026-10-03'});
    assert.equal((await recovery(one)).recovery.overdueCount,0);
    assert.equal((await recovery(one)).recovery.items.filter(item=>!item.recoveredAt&&!item.cancelledAt).length,0);
    assert.equal((await db.query('select count(*)::integer count from public.app_notifications')).rows[0].count,noticesBefore);
  });
  console.log(JSON.stringify({passed:checks,liveDatabaseAccess:false,engine:'PGlite (single connection)'}));
} finally {await db.close();}
