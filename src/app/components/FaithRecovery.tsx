import { useEffect, useId, useRef, useState } from 'react';
import { Check, RefreshCw, Sparkles } from 'lucide-react';
import { Button } from './ui/button';
import { BrandLoader, LoadingMark } from './BrandLoader';
import { useFaithRecovery } from '../hooks/useFaithRecovery';
import { faithRecoveryApi, RECOVERY_CATEGORIES, RECOVERY_TASKS, type RecoveryDay, type RecoveryPreferences } from '../utils/faithRecoveryApi';
import { faithRecoveryMessages } from '../locales/faithRecovery';
import { faithQuestContentMessages } from '../locales/faithQuestContent';
import { faithQuestVisualMessages } from '../locales/faithQuestVisuals';
import { dailyFaithChallengeMessages } from '../locales/dailyFaithChallenge';
import { getFaithQuestMission } from '../data/faithQuest';
import { getFaithQuestVisuals } from '../data/faithQuestVisuals';
import { UI_LOCALES, useUiCopy } from '../utils/uiTranslation';
import { useCurrentLanguage } from '../utils/languageStore';
import { formatUiDateTime } from '../utils/uiDateTime';
import type { DailyFaithSubmission } from '../utils/dailyFaithChallengeApi';
import '../styles/faith-recovery.css';

const messages = { ...faithQuestContentMessages, ...faithQuestVisualMessages, ...dailyFaithChallengeMessages, ...faithRecoveryMessages };
const categoryLabels = {
  kindness: 'Kind gestures and small chores', playful: 'Playful activities',
  exercise: 'Gentle movement', cash: 'Optional date-fund contribution',
} as const;

export function FaithRecovery({ partnerName }: { partnerName: string }) {
  const game = useFaithRecovery();
  return <FaithRecoveryPanel partnerName={partnerName} game={game} />;
}

export function FaithRecoveryPanel({ partnerName, game, openRequest = 0 }: {
  partnerName: string; game: ReturnType<typeof useFaithRecovery>; openRequest?: number;
}) {
  const tr = useUiCopy(messages);
  const panel = useRef<HTMLDetailsElement>(null);
  useEffect(() => {
    if (!openRequest || !panel.current) return;
    panel.current.open = true;
    panel.current.querySelector<HTMLElement>('summary')?.focus();
    panel.current.scrollIntoView?.({ block: 'start' });
  }, [openRequest]);
  const state = game.state;
  const error = game.error === 'recovery_limit' ? 'Recovery limit reached. Your completed mission is saved; return next week.'
    : game.error === 'recovery_house_complete' ? 'Your house is complete. No more recovery blocks are needed.'
    : game.error === 'recovery_paused' ? 'Paused or waiting for shared choices. Both partners must enable an agreed mission type.'
    : game.error === 'recovery_no_swap' ? 'No swap is available. You can skip this recovery day.'
    : game.error === 'partner_required' || game.error === 'unauthorized' ? 'Connect with your partner to use make-up missions.'
    : 'Could not update make-up missions. Please refresh and try again.';
  return <details ref={panel} className="faith-recovery quest-help tbo-glass-inset">
    <summary tabIndex={0} className="tbo-label"><Sparkles aria-hidden="true" />{tr('Make-up missions')}</summary>
    <div className="faith-recovery-content">
      <p className="tbo-card-title">{tr('Earn missed blocks back together.')}</p>
      <p className="tbo-label">{tr('100 points = 100 ETB, 3 AED, or US$1.')}</p>
      <p className="tbo-caption">{tr('These are fixed game values. Cash is optional and confirmed manually; the app does not collect money.')}</p>
      {game.loading && !state && <BrandLoader />}
      {game.error && <div className="faith-recovery-error" role="alert"><p className="tbo-supporting">{tr(error)}</p><Button variant="glass" onClick={() => void game.refresh()} disabled={game.loading || game.saving}><RefreshCw aria-hidden="true" />{tr('Retry')}</Button></div>}
      {state && <>
        {!state.houseStarted ? <p className="tbo-supporting">{tr('Start your house to enable make-up missions.')}</p>
          : state.houseComplete ? <p className="tbo-supporting" role="status">{tr('Your house is complete. No more recovery blocks are needed.')}</p> : <>
          <RecoverySettings preferences={state.preferences} saving={game.saving} save={value => game.mutate(() => faithRecoveryApi.settings(value))} />
          <p className="tbo-supporting" role="status">{tr(state.active ? 'Missions are active. New misses can receive a make-up mission.' : 'Paused or waiting for shared choices. Both partners must enable an agreed mission type.')}</p>
          <p className="tbo-caption">{tr('Up to 3 pending days and 3 recovered blocks per week. Existing saved unfinished challenges can be recovered, including older days.')}</p>
          <p className="tbo-caption">{tr('Both partners must approve mission types before overdue challenges receive make-up missions.')}</p>
          <p className="tbo-label">{tr('{count} recoveries left this week', { count: state.weeklyRemaining })}</p>
          <p className="tbo-label">{tr('Your pending recovery points: {points}', { points: state.items.filter(item => !item.recoveredAt && !item.cancelledAt).flatMap(item => item.assignments).filter(item => item.mine && !item.confirmed).length * 100 })}</p>
          {!state.items.length && <p className="tbo-supporting">{tr('No make-up missions waiting.')}</p>}
          {state.items.map(item => <RecoveryDayCard key={item.day} item={item} partnerName={partnerName} active={state.active} saving={game.saving}
            weeklyRemaining={state.weeklyRemaining} sharedCategories={state.sharedCategories} currency={state.preferences.currency}
            act={action => game.mutate(() => faithRecoveryApi.act(action, item.day))}
            submit={value => game.mutate(() => faithRecoveryApi.submit(value))} />)}
        </>}
      </>}
    </div>
  </details>;
}

function RecoverySettings({ preferences, saving, save }: {
  preferences: RecoveryPreferences; saving: boolean; save: (value: RecoveryPreferences) => Promise<boolean>;
}) {
  const tr = useUiCopy(messages);
  const [draft, setDraft] = useState(preferences);
  // Polling must preserve unsaved choices; the form's own successful save
  // installs its submitted values. A newly mounted account gets a new form.
  const [dirty, setDirty] = useState(false);
  useEffect(() => { if (!dirty) setDraft(preferences); }, [preferences, dirty]);
  return <details className="faith-recovery-settings">
    <summary className="tbo-action">{tr('Choose mission types')}</summary>
    <form className="faith-recovery-content" onSubmit={async event => {
      event.preventDefault();
      if (await save(draft)) setDirty(false);
    }}>
      <fieldset disabled={saving} className="faith-recovery-choices"><legend className="sr-only">{tr('Choose mission types')}</legend>
        {RECOVERY_CATEGORIES.map(category => <label className="tbo-supporting" key={category}><input type="checkbox" checked={draft.categories.includes(category)} onChange={event => {
          setDirty(true); setDraft({ ...draft, categories: event.target.checked ? [...draft.categories, category] : draft.categories.filter(item => item !== category) });
        }} /><span>{tr(categoryLabels[category])}</span></label>)}
        <label className="tbo-label"><span>{tr('Cash currency')}</span><select className="tbo-field" value={draft.currency} onChange={event => {
          setDirty(true); setDraft({ ...draft, currency: event.target.value as RecoveryPreferences['currency'] });
        }}><option value="ETB">100 ETB</option><option value="AED">3 AED</option><option value="USD">US$1</option></select></label>
        <label className="tbo-supporting"><input type="checkbox" checked={!draft.paused} onChange={event => {
          setDirty(true); setDraft({ ...draft, paused: !event.target.checked });
        }} /><span>{tr('Enable make-up missions')}</span></label>
      </fieldset>
      <p className="tbo-caption">{tr('Only types you both approve are assigned. Cash also requires the same currency.')}</p>
      <Button type="submit" disabled={saving || !draft.paused && !draft.categories.length}>{saving && <LoadingMark />}{tr('Save my choices')}</Button>
    </form>
  </details>;
}

function RecoveryDayCard({ item, partnerName, active, saving, weeklyRemaining, sharedCategories, currency, act, submit }: {
  item: RecoveryDay; partnerName: string; active: boolean; saving: boolean; weeklyRemaining: number;
  sharedCategories: RecoveryPreferences['categories'];
  currency: RecoveryPreferences['currency'];
  act: (action: Parameters<typeof faithRecoveryApi.act>[0]) => Promise<boolean>;
  submit: (value: DailyFaithSubmission) => Promise<boolean>;
}) {
  const tr = useUiCopy(messages);
  const language = useCurrentLanguage();
  const [skip, setSkip] = useState(false);
  const terminal = Boolean(item.recoveredAt || item.cancelledAt);
  const ready = Boolean(item.challenge.own?.completedAt && item.challenge.partner.completed && item.assignments.every(assignment => assignment.confirmed));
  const formatted = formatUiDateTime(new Date(`${item.day}T12:00:00+04:00`), UI_LOCALES[language], { year: 'numeric', month: 'short', day: 'numeric', timeZone: 'Asia/Dubai' });
  return <details className="faith-recovery-day tbo-glass-inset">
    <summary className="tbo-label"><span role={terminal ? 'status' : undefined}>{tr(item.recoveredAt ? 'Recovered block' : item.cancelledAt ? 'Skipped — no block' : 'Recover {date}', { date: formatted })}</span>{terminal && <time className="tbo-caption" dateTime={item.day}>{formatted}</time>}</summary>
    {!terminal && <div className="faith-recovery-content">
      <p className="tbo-supporting">{tr('Finish the missed challenge and have every make-up mission confirmed to restore one block.')}</p>
      <MissedChallenge key={item.day} item={item} partnerName={partnerName} disabled={!active || saving} submit={submit} complete={() => act('complete')} />
      {item.assignments.map(assignment => {
        const approved = sharedCategories.includes(assignment.task.split('_')[0] as RecoveryPreferences['categories'][number])
          && (assignment.task !== 'cash' || assignment.currency === currency);
        return <section className="faith-recovery-assignment tbo-glass-inset" key={String(assignment.mine)}>
          <h4 className="tbo-label">{tr(assignment.mine ? 'Your make-up mission · 100 points' : '{name}’s make-up mission · 100 points', { name: partnerName })}</h4>
          <p className="tbo-supporting">{tr(RECOVERY_TASKS[assignment.task], { amount: assignment.amount, currency: assignment.currency })}</p>
          {assignment.confirmed ? <p className="tbo-label"><Check aria-hidden="true" />{tr('Mission confirmed')}</p>
            : assignment.mine ? <>
              {assignment.done ? <p className="tbo-supporting">{tr('Waiting for partner confirmation')}</p>
                : <div className="faith-recovery-actions"><Button disabled={saving || !active || !approved} onClick={() => void act('done')}>{saving && <LoadingMark />}{tr('Mark mission done')}</Button>
                  {assignment.swaps === 0 && <Button variant="glass" disabled={saving || !active} onClick={() => void act('swap')}>{tr('Swap mission')}</Button>}</div>}
            </> : <Button disabled={saving || !active || !approved || !assignment.done} onClick={() => void act('confirm')}>{saving && <LoadingMark />}{tr('Confirm partner’s mission')}</Button>}
        </section>;
      })}
      {ready && <><Button disabled={saving || !active || weeklyRemaining === 0} onClick={() => void act('restore')}>{saving && <LoadingMark />}{tr('Recover block')}</Button>
        {weeklyRemaining === 0 && <p className="tbo-supporting">{tr('Recovery limit reached. Your completed mission is saved; return next week.')}</p>}</>}
      <p className="tbo-caption">{tr('One swap per person. You can pause or skip without losing earned blocks.')}</p>
      {skip ? <div className="faith-recovery-content"><p className="tbo-supporting">{tr('Skip this day without restoring its block?')}</p><div className="faith-recovery-actions"><Button disabled={saving} onClick={() => void act('skip')}>{tr('Skip this recovery day')}</Button><Button variant="ghost" disabled={saving} onClick={() => setSkip(false)}>{tr('Keep this mission')}</Button></div></div>
        : <Button variant="ghost" disabled={saving} onClick={() => setSkip(true)}>{tr('Skip this recovery day')}</Button>}
    </div>}
  </details>;
}

function MissedChallenge({ item, partnerName, disabled, submit, complete }: {
  item: RecoveryDay; partnerName: string; disabled: boolean;
  submit: (value: DailyFaithSubmission) => Promise<boolean>; complete: () => Promise<boolean>;
}) {
  const tr = useUiCopy(messages);
  const state = item.challenge;
  const mission = getFaithQuestMission(state.missionId)!;
  const visual = getFaithQuestVisuals(state.missionId)!;
  const [choice, setChoice] = useState<number | null>(null);
  const [guess, setGuess] = useState<number | null>(null);
  const [kindness, setKindness] = useState(false);
  const id = useId();
  return <section className="faith-recovery-original">
    <h4 className="tbo-card-title">{tr('Finish the missed challenge')}</h4>
    <p className="tbo-supporting">{tr(visual.prompt)}</p>
    {!state.own ? <form className="faith-recovery-content" onSubmit={event => {
      event.preventDefault();
      if (choice === null || mission.mode === 'heart' && guess === null || mission.mode === 'kindness' && !kindness) return;
      void submit({ day: state.day, missionId: state.missionId, choice, ...(mission.mode === 'heart' ? { guess: guess! } : {}), ...(mission.mode === 'kindness' ? { kindnessDone: kindness } : {}) });
    }}>
      {(mission.mode === 'heart' ? ['choice', 'guess'] : ['choice']).map(field => <fieldset className="faith-recovery-choices" disabled={disabled} key={field}>
        <legend className="tbo-label">{tr(field === 'choice' ? 'Your choice' : 'What would {name} choose?', { name: partnerName })}</legend>
        {visual.choices.map((option, index) => <label className="tbo-supporting" key={index}><input type="radio" name={`${id}-${field}`} checked={(field === 'choice' ? choice : guess) === index} onChange={() => field === 'choice' ? setChoice(index) : setGuess(index)} /><span><span aria-hidden="true">{option.emoji}</span> {tr(option.label)}</span></label>)}
      </fieldset>)}
      {mission.mode === 'kindness' && <label className="tbo-supporting"><input type="checkbox" checked={kindness} disabled={disabled} onChange={event => setKindness(event.target.checked)} /><span>{tr('I tried this kindness.')}</span></label>}
      <Button type="submit" disabled={disabled || choice === null || mission.mode === 'heart' && guess === null || mission.mode === 'kindness' && !kindness}>{tr('Save missed answer')}</Button>
    </form> : !state.bothSubmitted ? <p className="tbo-supporting" role="status">{tr('Your answer is saved. Waiting for {name}.', { name: partnerName })}</p> : <div className="faith-recovery-content">
      <p className="tbo-supporting">{tr('Your answer')}: {tr(visual.choices[state.own.choice].label)}</p>
      <p className="tbo-supporting">{tr('{name}’s answer', { name: partnerName })}: {tr(visual.choices[state.partner.choice!].label)}</p>
      <p className="tbo-supporting">{tr(mission.action)}</p>
      {state.own.completedAt ? <p className="tbo-label">{tr('Your activity is complete')}</p>
        : <Button disabled={disabled} onClick={() => void complete()}>{tr('Done — we tried it')}</Button>}
    </div>}
  </section>;
}
