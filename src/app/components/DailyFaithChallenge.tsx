import { useEffect, useId, useRef, useState } from 'react';
import { ArrowRight, Check, Clock3, House, RefreshCw, Target } from 'lucide-react';
import { Card, CardContent } from './ui/card';
import { Button } from './ui/button';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from './ui/dialog';
import { BrandLoader, LoadingMark } from './BrandLoader';
import { FaithRecoveryPanel } from './FaithRecovery';
import { FaithRecoveryNotice } from './FaithRecoveryNotice';
import { DailyFaithChallengeHelp } from './DailyFaithChallengeHelp';
import { useFaithRecovery } from '../hooks/useFaithRecovery';
import { useDailyFaithChallenge } from '../hooks/useDailyFaithChallenge';
import { DAILY_FAITH_CHALLENGE_UPDATED } from '../hooks/useDailyFaithChallengeSync';
import { FAITH_QUEST_CHAPTERS, getFaithQuestMission } from '../data/faithQuest';
import { getFaithQuestVisuals } from '../data/faithQuestVisuals';
import { getDailyFaithEncouragement } from '../data/dailyFaithEncouragement';
import { faithQuestContentMessages } from '../locales/faithQuestContent';
import { faithQuestVisualMessages } from '../locales/faithQuestVisuals';
import { faithQuestUiMessages } from '../locales/faithQuestUi';
import { dailyFaithChallengeMessages } from '../locales/dailyFaithChallenge';
import { dailyFaithHouseMessages } from '../locales/dailyFaithHouse';
import { faithRecoveryMessages } from '../locales/faithRecovery';
import { useCurrentLanguage } from '../utils/languageStore';
import { formatUiDateTime } from '../utils/uiDateTime';
import { UI_LOCALES, useUiCopy } from '../utils/uiTranslation';
import { DAILY_FAITH_CHALLENGE_TIME_ZONE } from '../utils/dailyFaithChallengeTime';
import { dailyFaithChallengeApi, type DailyFaithChallengeHistoryItem, type DailyFaithChallengeState } from '../utils/dailyFaithChallengeApi';
import '../styles/faith-quest.css';
import '../styles/daily-faith-challenge.css';

const messages = { ...faithQuestContentMessages, ...faithQuestVisualMessages, ...faithQuestUiMessages, ...dailyFaithChallengeMessages, ...dailyFaithHouseMessages, ...faithRecoveryMessages };
const resetTimeOptions: Intl.DateTimeFormatOptions = {
  weekday: 'long', year: 'numeric', month: 'long', day: 'numeric',
  hour: 'numeric', minute: '2-digit', timeZoneName: 'short',
  timeZone: DAILY_FAITH_CHALLENGE_TIME_ZONE,
};

function ChallengeResetTime({ resetsAt, className = '' }: { resetsAt: string; className?: string }) {
  const tr = useUiCopy(messages);
  const language = useCurrentLanguage();
  const marker = '__TBO_CHALLENGE_RESET__';
  const copy = tr('Next challenge: {date} (Abu Dhabi time)', { date: marker });
  const markerIndex = copy.indexOf(marker);
  const before = markerIndex < 0 ? copy : copy.slice(0, markerIndex);
  const after = markerIndex < 0 ? '' : copy.slice(markerIndex + marker.length);
  const formatted = formatUiDateTime(new Date(resetsAt), UI_LOCALES[language], resetTimeOptions);

  return <p className={`daily-faith-reset-time tbo-caption ${className}`.trim()}>
    <Clock3 aria-hidden="true" />
    <span>{before}<time dateTime={resetsAt}>{formatted}</time>{after}</span>
  </p>;
}

interface DailyFaithChallengeProps {
  userId?: string;
  partnerId?: string;
  userName?: string;
  partnerName?: string;
  authenticated: boolean;
  moodReady: boolean;
  hasMood: boolean;
  openRequest?: number;
  onRequestConsumed?: () => void;
  onRequestMood: () => void;
  onConnect: () => void;
  onOpenHouse?: () => void;
}

export function DailyFaithChallenge(props: DailyFaithChallengeProps) {
  return <DailyChallengeCard key={JSON.stringify([props.userId, props.partnerId])} {...props} />;
}

function DailyChallengeCard({ userId, partnerId, userName, partnerName, authenticated, moodReady, hasMood, openRequest = 0, onRequestConsumed, onRequestMood, onConnect, onOpenHouse }: DailyFaithChallengeProps) {
  const tr = useUiCopy(messages);
  const enabled = Boolean(userId && partnerId && authenticated);
  const syncKey = enabled ? [userId, partnerId].sort().join(':') : null;
  const game = useDailyFaithChallenge(enabled, syncKey);
  const recovery = useFaithRecovery(enabled);
  const [recoveryOpenRequest, setRecoveryOpenRequest] = useState(0);
  const [open, setOpen] = useState(false);
  const [requested, setRequested] = useState(false);
  const [notificationRefreshing, setNotificationRefreshing] = useState(false);
  const [history, setHistory] = useState<DailyFaithChallengeHistoryItem[]>([]);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [historyError, setHistoryError] = useState(false);
  const [historyVersion, setHistoryVersion] = useState(0);
  const seen = useRef(new Set<string>());
  const lastRequest = useRef(0);
  const notificationSequence = useRef(0);
  const moodRequested = useRef(false);
  const launchRef = useRef<HTMLButtonElement>(null);
  const descriptionId = useId();
  const storageKey = game.challenge ? `twobeone:daily-faith:shown:${JSON.stringify([userId, partnerId])}:${game.challenge.day}` : null;
  const alreadyShown = (key: string) => {
    if (seen.current.has(key)) return true;
    try { return localStorage.getItem(key) === '1'; } catch { return false; }
  };
  const remember = (key: string) => {
    seen.current.add(key);
    try { localStorage.setItem(key, '1'); } catch { /* The current visit still remembers dismissal. */ }
  };

  useEffect(() => {
    // A manually opened loading dialog may receive its day after it is visible.
    if (open && storageKey) remember(storageKey);
  }, [open, storageKey]);

  useEffect(() => {
    const refreshHistory = () => setHistoryVersion(value => value + 1);
    window.addEventListener(DAILY_FAITH_CHALLENGE_UPDATED, refreshHistory);
    return () => window.removeEventListener(DAILY_FAITH_CHALLENGE_UPDATED, refreshHistory);
  }, []);

  useEffect(() => {
    if (!open || !enabled) return;
    const controller = new AbortController();
    setHistoryLoading(true);
    setHistoryError(false);
    void dailyFaithChallengeApi.history(controller.signal)
      .then(value => {
        if (!controller.signal.aborted) setHistory(value);
      })
      .catch(reason => {
        if (!controller.signal.aborted && reason !== undefined) setHistoryError(true);
      })
      .finally(() => {
        if (!controller.signal.aborted) setHistoryLoading(false);
      });
    return () => controller.abort();
  }, [open, enabled, historyVersion, game.challenge?.day, game.challenge?.own?.submittedAt, game.challenge?.own?.completedAt, game.challenge?.partner.submittedAt, game.challenge?.partner.completed, game.challenge?.house?.completedDays]);

  useEffect(() => {
    if (!openRequest) { lastRequest.current = 0; return; }
    if (lastRequest.current === openRequest || !enabled) return;
    lastRequest.current = openRequest;
    moodRequested.current = false;
    // A notification means the partner state may have changed since the last
    // poll. The open effect waits for this refresh before showing the card.
    const request = ++notificationSequence.current;
    setNotificationRefreshing(true);
    void game.refresh().finally(() => {
      if (notificationSequence.current === request) setNotificationRefreshing(false);
    });
    setRequested(true);
    onRequestConsumed?.();
  }, [openRequest, enabled, game.refresh, onRequestConsumed]);

  useEffect(() => {
    if (!requested || hasMood) { moodRequested.current = false; return; }
    if (moodReady && !moodRequested.current) {
      moodRequested.current = true;
      onRequestMood();
    }
  }, [requested, moodReady, hasMood, onRequestMood]);

  useEffect(() => {
    if (!enabled || !moodReady || !hasMood || notificationRefreshing || open) return;
    const automatic = Boolean(storageKey && game.challenge && !game.challenge.own && !alreadyShown(storageKey));
    if (!requested && !automatic) return;
    // Mood saves update the dashboard before its dialog has finished closing.
    // Wait for all existing dialogs so two modal focus traps never compete.
    let stopped = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const consider = () => {
      if (stopped || document.visibilityState === 'hidden') return;
      if (document.querySelector('[role="dialog"]:not([data-state="closed"]), [role="alertdialog"]:not([data-state="closed"])')) return;
      clearTimeout(timer);
      timer = setTimeout(() => {
        if (stopped || document.visibilityState === 'hidden') return;
        if (document.querySelector('[role="dialog"]:not([data-state="closed"]), [role="alertdialog"]:not([data-state="closed"])')) return;
        if (!requested && storageKey && alreadyShown(storageKey)) return;
        if (storageKey) remember(storageKey);
        setRequested(false);
        setOpen(true);
      }, 250);
    };
    const observer = new MutationObserver(consider);
    observer.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['data-state', 'role'] });
    document.addEventListener('visibilitychange', consider);
    consider();
    return () => { stopped = true; clearTimeout(timer); observer.disconnect(); document.removeEventListener('visibilitychange', consider); };
  }, [enabled, moodReady, hasMood, notificationRefreshing, open, requested, storageKey, game.challenge?.own]);

  const launch = () => {
    if (!enabled) { onConnect(); return; }
    setRequested(true);
    void game.refresh();
    if (moodReady && !hasMood) { moodRequested.current = true; onRequestMood(); }
  };
  const errorCopy = game.error === 'partner_required' ? 'Connect with your partner to play your daily challenge.'
    : game.error === 'day_changed' || game.error === 'mission_changed' ? 'A new challenge is ready. Open today’s card.'
    : game.error === 'save' ? 'Could not save your choice. Please try again.'
    : game.error === 'complete' ? 'Could not complete this challenge. Please try again.'
    : 'Could not load today’s challenge. Please try again.';
  const partnerLabel = partnerName?.trim() || tr('Partner');
  const cardStatus = game.challenge?.own?.completedAt && game.challenge.partner.completed ? 'Today’s challenge complete'
    : game.challenge?.own?.completedAt ? 'Your activity is complete. Waiting for {name}.'
    : game.challenge?.bothSubmitted ? 'Both answers are saved. Open to continue.'
    : game.challenge?.own ? 'Your answer is saved. Waiting for {name}.'
    : game.challenge?.partner.submitted ? '{name} answered. It’s your turn.' : 'One small challenge. Together.';

  return <>
    <Card className="tbo-glass dashboard-quest-card overflow-hidden">
      <CardContent className="dashboard-quest-content p-5">
        <span className="dashboard-quest-icon tbo-glass-orb grid h-14 w-14 shrink-0 place-items-center rounded-2xl"><Target aria-hidden="true" className="h-7 w-7" /></span>
        <div className="dashboard-quest-heading min-w-0"><p className="tbo-eyebrow text-[var(--glass-accent)]">{tr('Daily challenge')}</p><h3 className="tbo-card-title mt-1">{tr('Together in Faith')}</h3></div>
        <div className="dashboard-quest-description">
          <p className="tbo-supporting text-muted-foreground">{tr(enabled ? cardStatus : 'Connect with your partner to play your daily challenge.', { name: partnerLabel })}</p>
          {game.challenge && <ChallengeResetTime resetsAt={game.challenge.resetsAt} className="dashboard-quest-reset" />}
        </div>
        <Button ref={launchRef} variant="ghost" className="tbo-action dashboard-quest-action" onClick={launch}><span>{tr('Open today’s challenge')}</span><ArrowRight aria-hidden="true" /></Button>
        {requested && !hasMood && <p className="daily-faith-mood-hint tbo-caption" role="status">{tr('Save your mood, then your challenge will open.')}</p>}
      </CardContent>
    </Card>
    <FaithRecoveryNotice state={recovery.state} identity={JSON.stringify([userId, partnerId])}
      quiet={enabled && moodReady && hasMood && !open && !requested && !notificationRefreshing
        && Boolean(game.challenge) && !(storageKey && !game.challenge?.own && !alreadyShown(storageKey))}
      onOpen={() => { setRecoveryOpenRequest(value => value + 1); launch(); }} />
    {open && <Dialog open onOpenChange={next => { if (!next && !game.saving && !recovery.saving) setOpen(false); }}>
      <DialogContent className="quest-dialog daily-faith-dialog" aria-describedby={descriptionId} showCloseButton={!game.saving && !recovery.saving}
        onEscapeKeyDown={event => { if (game.saving || recovery.saving) event.preventDefault(); }}
        onInteractOutside={event => { if (game.saving || recovery.saving) event.preventDefault(); }}
        onCloseAutoFocus={event => { event.preventDefault(); launchRef.current?.focus(); }}>
        {game.challenge ? <DailyChallengePlayer key={game.challenge.day} game={{ ...game, saving: game.saving || recovery.saving }} descriptionId={descriptionId} userName={userName || tr('You')} partnerName={partnerName || tr('Partner')} history={history} historyLoading={historyLoading} historyError={historyError} onRetryHistory={() => {
          setHistoryLoading(true);
          setHistoryError(false);
          void dailyFaithChallengeApi.history().then(setHistory).catch(() => setHistoryError(true)).finally(() => setHistoryLoading(false));
        }} onClose={() => { if (!game.saving && !recovery.saving) setOpen(false); }} onOpenHouse={onOpenHouse ? () => { if (!game.saving && !recovery.saving) { setOpen(false); onOpenHouse(); } } : undefined} />
          : <><DialogHeader><DialogTitle>{tr('Daily challenge')}</DialogTitle><DialogDescription id={descriptionId}>{tr('One small challenge. Together.')}</DialogDescription></DialogHeader>
            {game.error ? <div className="quest-player-body"><p role="alert" className="tbo-supporting">{tr(errorCopy)}</p><Button onClick={() => void game.refresh()} disabled={game.loading}>{game.loading && <LoadingMark />}{tr('Retry')}</Button></div> : <BrandLoader />}</>}
        <FaithRecoveryPanel partnerName={partnerLabel} game={{ ...recovery, saving: recovery.saving || game.saving }} openRequest={recoveryOpenRequest} />
        <DailyFaithChallengeHelp />
      </DialogContent>
    </Dialog>}
  </>;
}

function DailyChallengePlayer({ game, userName, partnerName, descriptionId, history, historyLoading, historyError, onRetryHistory, onClose, onOpenHouse }: {
  game: ReturnType<typeof useDailyFaithChallenge> & { challenge: DailyFaithChallengeState | null };
  userName: string; partnerName: string; descriptionId: string;
  history: DailyFaithChallengeHistoryItem[];
  historyLoading: boolean;
  historyError: boolean;
  onRetryHistory: () => void;
  onClose: () => void;
  onOpenHouse?: () => void;
}) {
  const tr = useUiCopy(messages);
  const state = game.challenge!;
  const mission = getFaithQuestMission(state.missionId)!;
  const chapter = FAITH_QUEST_CHAPTERS.find(value => value.id === mission.chapterId)!;
  const visual = getFaithQuestVisuals(state.missionId)!;
  const encouragement = getDailyFaithEncouragement(state.missionId);
  const [choice, setChoice] = useState<number | null>(null);
  const [guess, setGuess] = useState<number | null>(null);
  const [acknowledged, setAcknowledged] = useState(false);
  const titleRef = useRef<HTMLHeadingElement>(null);
  const choiceId = useId();
  const completed = Boolean(state.own?.completedAt);
  const coupleCompleted = completed && state.partner.completed;
  const waiting = Boolean(state.own && !state.bothSubmitted);
  const revealed = Boolean(state.bothSubmitted && !completed);
  const choosing = !state.own;
  const title = coupleCompleted ? tr('Today’s challenge complete') : completed ? tr('Your activity is complete') : waiting ? tr('Waiting for {name}', { name: partnerName })
    : revealed ? tr('Your choices are revealed') : tr(visual.prompt);
  const sendChoice = async () => {
    if (choice === null || (mission.mode === 'heart' && guess === null)) return;
    await game.submit({ day: state.day, missionId: state.missionId, choice,
      ...(mission.mode === 'heart' ? { guess: guess! } : {}), ...(mission.mode === 'kindness' ? { kindnessDone: true } : {}) });
  };
  const confirm = () => {
    if (choice === null || (mission.mode === 'heart' && guess === null)
      || (mission.mode === 'kindness' && !acknowledged)) return;
    void sendChoice();
  };
  const error = game.error === 'day_changed' || game.error === 'mission_changed' ? 'A new challenge is ready. Open today’s card.'
    : game.error === 'partner_required' ? 'Connect with your partner to play your daily challenge.'
    : game.errorOperation === 'load' ? 'Could not load today’s challenge. Please try again.'
    : game.errorOperation === 'complete' ? 'Could not complete this challenge. Please try again.' : 'Could not save your choice. Please try again.';

  return <>
    <DialogHeader className="quest-player-header">
      <div className="quest-player-eyebrow"><span className="quest-mission-number tbo-caption"><Target aria-hidden="true" />{tr('Daily challenge')}</span></div>
      {choosing && <p className="daily-faith-purpose tbo-label"><span aria-hidden="true">{chapter.emoji}</span> {tr('Practise {virtue}', { virtue: tr(chapter.virtue) })}</p>}
      {choosing && <blockquote className="daily-faith-encouragement tbo-supporting"><span aria-hidden="true">{encouragement.emoji}</span><span><span className="sr-only">{tr('Today’s encouragement')}: </span>{tr(encouragement.text)}</span></blockquote>}
      <span className="quest-scene-emoji" aria-hidden="true">{completed ? '🏆' : waiting ? '💌' : revealed ? '💞' : visual.emoji}</span>
      <DialogTitle className="tbo-section-title" ref={titleRef} tabIndex={-1}>{title}</DialogTitle>
      <DialogDescription id={descriptionId} className={waiting || completed ? '' : 'sr-only'}>{tr(coupleCompleted ? 'Come back tomorrow for a new challenge.' : completed ? 'Your completion is saved. We’re waiting for {name}.' : waiting ? 'Your choice is saved. We’ll reveal your cards when you’ve both played.' : 'Your choice is private until you both finish.', { name: partnerName })}</DialogDescription>
    </DialogHeader>
    <DailyChallengeProgress state={state} partnerName={partnerName} />
    {game.error && <div role="alert" className="daily-faith-error tbo-supporting"><p>{tr(error)}</p><Button variant="ghost" disabled={game.saving || game.loading} onClick={() => void game.refresh()}><RefreshCw aria-hidden="true" />{tr('Refresh')}</Button></div>}
    {choosing && <div className="quest-player-body">
      <fieldset className="quest-options" disabled={game.saving}><legend className="tbo-label">{tr('Your choice')}</legend>{visual.choices.map((option, index) => <label className={`quest-option ${choice === index ? 'is-selected' : ''}`} key={index} title={tr(mission.options[index])}>
        <input type="radio" name="daily-choice" checked={choice === index} aria-labelledby={`${choiceId}-${index}`} aria-describedby={`${choiceId}-${index}-full`} onChange={() => setChoice(index)} />
        <span className="quest-option-emoji" aria-hidden="true">{option.emoji}</span><span className="tbo-label" id={`${choiceId}-${index}`}>{tr(option.label)}</span><span id={`${choiceId}-${index}-full`} className="sr-only">{tr(mission.options[index])}</span>{choice === index && <Check className="quest-option-check" aria-hidden="true" />}
      </label>)}</fieldset>
      {mission.mode === 'heart' && <fieldset className="quest-options" disabled={game.saving}><legend className="tbo-label">{tr('What would {name} choose?', { name: partnerName })}</legend>{visual.choices.map((option, index) => <label className={`quest-option ${guess === index ? 'is-selected' : ''}`} key={index} title={tr(mission.options[index])}>
        <input type="radio" name="daily-guess" checked={guess === index} onChange={() => setGuess(index)} />
        <span className="quest-option-emoji" aria-hidden="true">{option.emoji}</span><span className="tbo-label">{tr(option.label)}</span>{guess === index && <Check className="quest-option-check" aria-hidden="true" />}
      </label>)}</fieldset>}
      {mission.mode === 'kindness' && <label className="quest-confirm tbo-supporting"><input type="checkbox" checked={acknowledged} disabled={game.saving} onChange={event => setAcknowledged(event.target.checked)} />{tr('I’ll try this kindness today.')}</label>}
      <Button className="quest-wide-button" onClick={confirm} disabled={choice === null || (mission.mode === 'heart' && guess === null) || (mission.mode === 'kindness' && !acknowledged) || game.saving}>{game.saving ? <LoadingMark /> : <Check aria-hidden="true" />}{tr('Save and notify partner')}</Button>
      {state.house && state.house.completedDays < state.house.totalDays && <p className="daily-faith-day-note tbo-caption"><span aria-hidden="true">🧱 </span>{tr('Complete together to add one house block.')}</p>}
    </div>}
    {waiting && <div className="quest-player-body"><Button variant="glass" className="quest-wide-button" onClick={() => void game.refresh()} disabled={game.loading}>{game.loading ? <LoadingMark /> : <RefreshCw aria-hidden="true" />}{tr('Refresh')}</Button><Button variant="ghost" onClick={onClose}>{tr('Close')}</Button></div>}
    {revealed && <div className="quest-player-body"><div className="quest-reveal-cards">{[state.own!, state.partner].map((answer, index) => <div className={`quest-reveal-card quest-reveal-${index}`} key={index}><span className="tbo-caption">{index === 0 ? userName : partnerName}</span><span className="quest-option-emoji" aria-hidden="true">{visual.choices[answer.choice!].emoji}</span><strong className="tbo-card-title" title={tr(mission.options[answer.choice!])}>{tr(visual.choices[answer.choice!].label)}</strong>{mission.mode === 'heart' && <p className="tbo-caption text-muted-foreground">{tr(index === 0 ? 'Your guess: {answer}' : '{name}’s guess: {answer}', { name: partnerName, answer: tr(visual.choices[answer.guess!]?.label || '') })}</p>}{mission.followUps && <details className="quest-scenario-followup quest-help"><summary className="tbo-caption">💬 {tr('Try saying')}</summary><p className="tbo-supporting">{tr(mission.followUps[answer.choice!])}</p></details>}</div>)}</div><div className="tbo-glass-inset daily-faith-shared-action"><h3 className="tbo-card-title">{tr('Try this together')}</h3><p className="tbo-supporting">{tr(mission.mode === 'kindness' ? 'Tell each other what the surprise meant to you.' : mission.action)}</p><details className="quest-reflection quest-help"><summary className="tbo-label">💬 {tr('Reflect together')}</summary><p className="tbo-supporting">{tr(mission.reflection)}</p><span className="tbo-caption">{tr(mission.scripture)}</span></details></div><Button className="quest-wide-button" disabled={game.saving} onClick={() => void game.complete({ day: state.day, missionId: state.missionId })}>{game.saving && <LoadingMark />}{tr('Done — we tried it')}</Button></div>}
    {completed && <div className="quest-player-body">
      <div className="daily-faith-result tbo-glass-inset" role="status">
        <p className="tbo-label"><span aria-hidden="true">{chapter.emoji} </span>{tr('Practised: {virtue}', { virtue: tr(chapter.virtue) })}</p>
        {state.house ? <>
          <p className="tbo-card-title"><span aria-hidden="true">{state.house.completedDays >= state.house.totalDays ? '🏡' : '🧱'} </span>{tr(state.house.completedDays >= state.house.totalDays ? 'Your house is complete' : !state.partner.completed ? 'Waiting for your partner to complete the activity.' : state.house.todayContributed ? '+1 shared block' : 'Your shared progress is saved.')}</p>
          <p className="tbo-caption">{tr('{count} / {total} blocks', { count: state.house.completedDays, total: state.house.totalDays })}</p>
        </> : <p className="tbo-supporting">{tr(state.house === null ? 'Start your house to turn daily challenges into building progress.' : 'House progress is unavailable. Open your house to check.')}</p>}
      </div>
      <details className="quest-reflection quest-help tbo-glass-inset"><summary className="tbo-label">🌱 {tr('Carry it into tomorrow')}</summary><p className="tbo-supporting">{tr(chapter.description)}</p></details>
      {onOpenHouse && <Button className="quest-wide-button" onClick={onOpenHouse}><House aria-hidden="true" />{tr(state.house === null ? 'Start our house' : 'View our house')}</Button>}
      <Button variant="ghost" className="quest-wide-button" onClick={onClose}>{tr('Close')}</Button>
    </div>}
    <DailyChallengeHistory
      currentDay={state.day}
      items={history}
      loading={historyLoading}
      error={historyError}
      userName={userName}
      partnerName={partnerName}
      onRetry={onRetryHistory}
    />
  </>;
}

function DailyChallengeHistory({ currentDay, items, loading, error, userName, partnerName, onRetry }: {
  currentDay: string;
  items: DailyFaithChallengeHistoryItem[];
  loading: boolean;
  error: boolean;
  userName: string;
  partnerName: string;
  onRetry: () => void;
}) {
  const tr = useUiCopy(messages);
  const language = useCurrentLanguage();
  const dateOptions: Intl.DateTimeFormatOptions = {
    month: 'short',
    day: 'numeric',
    weekday: 'short',
    timeZone: DAILY_FAITH_CHALLENGE_TIME_ZONE,
  };

  return <details className="daily-faith-history quest-help tbo-glass-inset">
    <summary className="tbo-label">📖 {tr('Our 30-day faith journey')}</summary>
    <div className="daily-faith-history-content">
      {loading && <BrandLoader label={tr('Loading your journey…')} />}
      {!loading && error && <div role="alert"><p className="tbo-supporting">{tr('Could not load your challenge history. Please try again.')}</p><Button variant="glass" onClick={onRetry}><RefreshCw aria-hidden="true" />{tr('Retry')}</Button></div>}
      {!loading && !error && <ol className="daily-faith-history-list">
        {items.map(item => {
          const mission = getFaithQuestMission(item.missionId)!;
          const chapter = FAITH_QUEST_CHAPTERS.find(value => value.id === mission.chapterId)!;
          const visual = getFaithQuestVisuals(item.missionId)!;
          const status = item.earnedBlock ? item.recovered ? 'Recovered block' : 'Shared block added' : item.bothCompleted ? 'Completed together'
            : item.day === currentDay && (item.bothSubmitted || item.own || item.partner.submitted) ? 'In progress' : 'Not completed';
          return <li key={item.day}>
            <div className="daily-faith-history-heading">
              <time className="tbo-caption" dateTime={item.day}>{formatUiDateTime(new Date(`${item.day}T12:00:00+04:00`), UI_LOCALES[language], dateOptions)}</time>
              <span className={`daily-faith-history-status tbo-caption ${item.earnedBlock ? 'is-earned' : ''}`}>{tr(status)}</span>
            </div>
            <div className="daily-faith-history-title"><span aria-hidden="true">{chapter.emoji}</span><div><h4 className="tbo-card-title">{tr(mission.title)}</h4><p className="tbo-caption">{tr('Practised: {virtue}', { virtue: tr(chapter.virtue) })}</p></div></div>
            <details className="daily-faith-history-answers">
              <summary className="tbo-action">{tr('View answers')}</summary>
              <dl>
                <div><dt className="tbo-label">{userName}</dt><dd className="tbo-supporting">{item.own ? tr(visual.choices[item.own.choice].label) : tr('Not answered yet')}</dd></div>
                <div><dt className="tbo-label">{partnerName}</dt><dd className="tbo-supporting">{item.bothSubmitted && item.partner.choice != null ? tr(visual.choices[item.partner.choice].label) : tr('Private until both answers are saved')}</dd></div>
              </dl>
            </details>
          </li>;
        })}
      </ol>}
    </div>
  </details>;
}

function DailyChallengeProgress({ state, partnerName }: {
  state: DailyFaithChallengeState;
  partnerName: string;
}) {
  const tr = useUiCopy(messages);
  const titleId = useId();
  const ownCompleted = Boolean(state.own?.completedAt);
  const rows = [
    { label: tr('Your answer'), done: Boolean(state.own), status: state.own ? 'Submitted' : 'Not started' },
    { label: tr('{name}’s answer', { name: partnerName }), done: state.partner.submitted, status: state.partner.submitted ? 'Submitted' : 'Waiting' },
    { label: tr('Your activity'), done: ownCompleted, status: ownCompleted ? 'Completed' : state.bothSubmitted ? 'In progress' : 'Not started' },
    { label: tr('{name}’s activity', { name: partnerName }), done: state.partner.completed, status: state.partner.completed ? 'Completed' : 'Waiting' },
  ];
  const nextStep = !state.own
    ? state.partner.submitted ? 'Next step: Submit your answer to reveal both cards.' : 'Next step: Choose and save your answer.'
    : !state.partner.submitted ? 'Next step: Wait for {name} to submit an answer.'
    : !ownCompleted
      ? 'Next step: Try the shared activity, then mark it complete.'
      : !state.partner.completed ? 'Next step: Wait for {name} to complete the shared activity.'
        : 'Next step: Your shared activity is complete.';

  return <section className="daily-faith-progress tbo-glass-inset" aria-labelledby={titleId}>
    <h3 className="tbo-label" id={titleId}>{tr('Today’s progress')}</h3>
    <ul className="daily-faith-progress-list">
      {rows.map(row => {
        const rowState = row.done ? 'complete' : row.status === 'In progress' ? 'active' : 'waiting';
        return <li key={row.label} data-state={rowState}>
          <span className="daily-faith-progress-icon" aria-hidden="true">{row.done ? <Check /> : <Clock3 />}</span>
          <span className="tbo-label">{row.label}</span>
          <span className="tbo-caption">{tr(row.status)}</span>
        </li>;
      })}
    </ul>
    <p className="daily-faith-next-step tbo-supporting" role="status">{tr(nextStep, { name: partnerName })}</p>
    <ChallengeResetTime resetsAt={state.resetsAt} />
  </section>;
}
