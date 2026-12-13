import { getAccessToken } from './api';
import { projectId } from './supabase/info';
import { getFaithQuestMission } from '../data/faithQuest';
import { dailyCharacterHouseIsValid, type DailyCharacterHouse } from './characterHouseApi';
import { getDailyFaithChallengeResetTime, getLegacyUtcChallengeResetTime } from './dailyFaithChallengeTime';

export interface DailyFaithChallengeState {
  day: string;
  missionId: string;
  resetsAt: string;
  own: { choice: number; guess?: number | null; submittedAt: string; completedAt?: string | null } | null;
  partner: { submitted: boolean; choice?: number; guess?: number | null; submittedAt?: string; completed: boolean };
  bothSubmitted: boolean;
  house?: DailyCharacterHouse | null;
}
export interface DailyFaithSubmission {
  day: string;
  missionId: string;
  choice: number;
  guess?: number;
  kindnessDone?: boolean;
}
export interface DailyFaithChallengeHistoryItem {
  day: string;
  missionId: string;
  own: { choice: number; guess?: number | null; submittedAt: string; completedAt?: string | null } | null;
  partner: {
    submitted: boolean;
    choice?: number | null;
    guess?: number | null;
    submittedAt?: string | null;
    completed: boolean;
  };
  bothSubmitted: boolean;
  bothCompleted: boolean;
  earnedBlock: boolean;
  recovered?: boolean;
}
export class DailyFaithChallengeError extends Error {
  constructor(public code: string) { super(code); }
}
const choiceIsValid = (value: unknown) => Number.isInteger(value) && Number(value) >= 0 && Number(value) <= 2;
const isRecord = (value: unknown): value is Record<string, unknown> => value !== null && typeof value === 'object' && !Array.isArray(value);
const timestampIsValid = (value: unknown): value is string => typeof value === 'string' && Number.isFinite(Date.parse(value));
const dayIsValid = (value: unknown): value is string => typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value)
  && timestampIsValid(`${value}T00:00:00.000Z`) && new Date(`${value}T00:00:00.000Z`).toISOString().slice(0, 10) === value;
const resetTimestampIsValid = (value: unknown, day: string): value is string => typeof value === 'string'
  && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/i.test(value)
  && (
    Date.parse(value) === getDailyFaithChallengeResetTime(day)
    // Keep the compatibility client usable while it is released ahead of the
    // database migration. Remove this legacy UTC shape after PWA adoption.
    || Date.parse(value) === getLegacyUtcChallengeResetTime(day)
  );
const optionalGuessIsValid = (value: unknown) => value === undefined || value === null || choiceIsValid(value);

export function parseChallenge(value: unknown): DailyFaithChallengeState {
  if (!isRecord(value)) throw new DailyFaithChallengeError('invalid_response');
  const mission = typeof value.missionId === 'string' ? getFaithQuestMission(value.missionId) : undefined;
  const { own, partner, bothSubmitted } = value;
  if (!dayIsValid(value.day)
    || !mission || !resetTimestampIsValid(value.resetsAt, value.day) || !isRecord(partner)
    || typeof bothSubmitted !== 'boolean' || typeof partner.submitted !== 'boolean' || typeof partner.completed !== 'boolean'
    || (own !== null && (!isRecord(own) || !choiceIsValid(own.choice) || !timestampIsValid(own.submittedAt)
      || (own.completedAt !== undefined && own.completedAt !== null && !timestampIsValid(own.completedAt))
      || (mission.mode === 'heart' ? !choiceIsValid(own.guess) : !optionalGuessIsValid(own.guess))))
    || bothSubmitted !== (own !== null && partner.submitted)
    || (!bothSubmitted && (partner.choice !== undefined || partner.guess !== undefined))
    || (partner.completed && !bothSubmitted)
    || (isRecord(own) && own.completedAt != null && !bothSubmitted)
    || (partner.submittedAt !== undefined && !timestampIsValid(partner.submittedAt))
    || (bothSubmitted && (!choiceIsValid(partner.choice)
      || (mission.mode === 'heart' ? !choiceIsValid(partner.guess) : !optionalGuessIsValid(partner.guess))))
    || (value.house !== undefined && value.house !== null && (!dailyCharacterHouseIsValid(value.house)
      || (value.house.todayContributed && value.house.lastBlockDate !== value.day)
      || (value.house.currentUserCompletedToday !== undefined
        && value.house.currentUserCompletedToday !== (isRecord(own) && own.completedAt != null))
      || (value.house.partnerCompletedToday !== undefined
        && value.house.partnerCompletedToday !== (partner.completed === true))))) {
    throw new DailyFaithChallengeError('invalid_response');
  }
  return value as unknown as DailyFaithChallengeState;
}

async function request(path: string, body?: object, signal?: AbortSignal): Promise<DailyFaithChallengeState> {
  const token = await getAccessToken();
  if (!token) throw new DailyFaithChallengeError('unauthorized');
  const controller = new AbortController();
  const abort = () => controller.abort();
  signal?.addEventListener('abort', abort, { once: true });
  if (signal?.aborted) abort();
  const timeout = setTimeout(abort, 20_000);
  try {
    const response = await fetch(`https://${projectId}.supabase.co/functions/v1/make-server-6d579fee/faith-challenge/${path}`, {
      method: body ? 'POST' : 'GET',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      ...(body ? { body: JSON.stringify(body) } : {}), signal: controller.signal,
    });
    let result: unknown;
    try { result = await response.json(); }
    catch (reason) {
      if (controller.signal.aborted) throw reason;
      throw new DailyFaithChallengeError(response.ok ? 'invalid_response' : 'unavailable');
    }

    if (!response.ok) throw new DailyFaithChallengeError(isRecord(result) && typeof result.code === 'string' && result.code ? result.code : 'unavailable');
    return parseChallenge(isRecord(result) ? result.challenge : undefined);
  } finally {
    clearTimeout(timeout);
    signal?.removeEventListener('abort', abort);
  }
}

function parseHistory(value: unknown): DailyFaithChallengeHistoryItem[] {
  if (!Array.isArray(value) || value.length > 30) throw new DailyFaithChallengeError('invalid_response');
  return value.map((item) => {
    if (!isRecord(item) || !dayIsValid(item.day) || typeof item.missionId !== 'string') {
      throw new DailyFaithChallengeError('invalid_response');
    }
    const mission = getFaithQuestMission(item.missionId);
    const ownCompleted = isRecord(item.own) && item.own.completedAt != null;
    if (!mission || typeof item.bothSubmitted !== 'boolean'
      || typeof item.bothCompleted !== 'boolean' || typeof item.earnedBlock !== 'boolean'
      || !isRecord(item.partner) || typeof item.partner.submitted !== 'boolean'
      || typeof item.partner.completed !== 'boolean'
      || item.partner.submittedAt !== undefined && item.partner.submittedAt !== null && !timestampIsValid(item.partner.submittedAt)
      || item.own !== null && (!isRecord(item.own) || !choiceIsValid(item.own.choice)
        || !timestampIsValid(item.own.submittedAt)
        || item.own.completedAt !== undefined && item.own.completedAt !== null && !timestampIsValid(item.own.completedAt)
        || (mission.mode === 'heart' ? !choiceIsValid(item.own.guess) : !optionalGuessIsValid(item.own.guess)))
      || item.bothSubmitted !== (item.own !== null && item.partner.submitted)
      || (!item.bothSubmitted && (item.partner.choice != null || item.partner.guess != null || item.partner.completed || ownCompleted))
      || (item.bothSubmitted && (!choiceIsValid(item.partner.choice)
        || (mission.mode === 'heart' ? !choiceIsValid(item.partner.guess) : !optionalGuessIsValid(item.partner.guess))))
      || item.bothCompleted !== (ownCompleted && item.partner.completed)
      || item.bothCompleted && !item.bothSubmitted
      || item.earnedBlock && !item.bothCompleted
      || item.recovered !== undefined && (typeof item.recovered !== 'boolean' || item.recovered && !item.earnedBlock)) {
      throw new DailyFaithChallengeError('invalid_response');
    }
    return item as unknown as DailyFaithChallengeHistoryItem;
  });
}

async function requestHistory(signal?: AbortSignal): Promise<DailyFaithChallengeHistoryItem[]> {
  const token = await getAccessToken();
  if (!token) throw new DailyFaithChallengeError('unauthorized');
  const controller = new AbortController();
  const abort = () => controller.abort();
  signal?.addEventListener('abort', abort, { once: true });
  if (signal?.aborted) abort();
  const timeout = setTimeout(abort, 20_000);
  try {
    const response = await fetch(`https://${projectId}.supabase.co/functions/v1/make-server-6d579fee/faith-challenge/history`, {
      method: 'GET',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      signal: controller.signal,
    });
    let result: unknown;
    try { result = await response.json(); }
    catch (reason) {
      if (controller.signal.aborted) throw reason;
      throw new DailyFaithChallengeError(response.ok ? 'invalid_response' : 'unavailable');
    }
    if (!response.ok) throw new DailyFaithChallengeError(isRecord(result) && typeof result.code === 'string' ? result.code : 'unavailable');
    return parseHistory(isRecord(result) ? result.history : undefined);
  } finally {
    clearTimeout(timeout);
    signal?.removeEventListener('abort', abort);
  }
}

export const dailyFaithChallengeApi = {
  today: (signal?: AbortSignal) => request('today', undefined, signal),
  submit: (value: DailyFaithSubmission) => request('submit', value),
  complete: (value: Pick<DailyFaithSubmission, 'day' | 'missionId'>) => request('complete', value),
  history: (signal?: AbortSignal) => requestHistory(signal),
};
