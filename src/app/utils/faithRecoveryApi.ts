import { getAccessToken } from './api';
import { projectId } from './supabase/info';
import { DailyFaithChallengeError, parseChallenge, type DailyFaithChallengeState, type DailyFaithSubmission } from './dailyFaithChallengeApi';

export const RECOVERY_CATEGORIES = ['kindness', 'playful', 'exercise', 'cash'] as const;
export type RecoveryCategory = typeof RECOVERY_CATEGORIES[number];
export type RecoveryCurrency = 'ETB' | 'AED' | 'USD';
export const RECOVERY_AMOUNTS = { ETB: 100, AED: 3, USD: 1 } as const;
export const RECOVERY_TASKS = {
  kindness_note: 'Write your partner a thoughtful appreciation note.',
  kindness_help: 'Take care of a small chore your partner chooses.',
  playful_dance: 'Share a favourite song and a playful dance.',
  playful_game: 'Plan a short game to enjoy together.',
  exercise_walk: 'Enjoy a gentle ten-minute walk, at your own pace.',
  exercise_stretch: 'Try five minutes of comfortable stretching.',
  cash: 'Add {amount} {currency} to your shared date fund.',
} as const;
export interface RecoveryPreferences { categories: RecoveryCategory[]; currency: RecoveryCurrency; paused: boolean }
export interface RecoveryAssignment {
  mine: boolean; task: keyof typeof RECOVERY_TASKS; currency: RecoveryCurrency; points: 100;
  amount: number; done: boolean; confirmed: boolean; swaps: 0 | 1;
}
export interface RecoveryDay {
  day: string; recoveredAt: string | null; cancelledAt: string | null;
  challenge: DailyFaithChallengeState; assignments: RecoveryAssignment[];
}
export interface FaithRecoveryState {
  day: string; houseStarted: boolean; houseComplete: boolean; active: boolean; preferences: RecoveryPreferences;
  partnerReady: boolean; sharedCategories: RecoveryCategory[]; weeklyRemaining: number; items: RecoveryDay[];
  overdueCount?: number;
  preferencesSet?: boolean;
}
export type RecoveryAction = 'complete' | 'done' | 'confirm' | 'swap' | 'skip' | 'restore';
const record = (value: unknown): value is Record<string, unknown> => value !== null && typeof value === 'object' && !Array.isArray(value);
const day = (value: unknown): value is string => typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value)
  && Number.isFinite(Date.parse(`${value}T00:00:00Z`)) && new Date(`${value}T00:00:00Z`).toISOString().slice(0, 10) === value;
const timestamp = (value: unknown) => value === null || typeof value === 'string' && Number.isFinite(Date.parse(value));
const categories = (value: unknown): value is RecoveryCategory[] => Array.isArray(value) && value.length <= 4
  && new Set(value).size === value.length && value.every(item => RECOVERY_CATEGORIES.includes(item));
const currency = (value: unknown): value is RecoveryCurrency => typeof value === 'string' && Object.hasOwn(RECOVERY_AMOUNTS, value);
const invalid = () => { throw new DailyFaithChallengeError('invalid_response'); };

export function parseFaithRecovery(value: unknown): FaithRecoveryState {
  if (!record(value) || !day(value.day) || typeof value.houseStarted !== 'boolean' || typeof value.houseComplete !== 'boolean' || typeof value.active !== 'boolean'
    || typeof value.partnerReady !== 'boolean' || !record(value.preferences)
    || !categories(value.preferences.categories) || !currency(value.preferences.currency) || typeof value.preferences.paused !== 'boolean'
    || !categories(value.sharedCategories) || !Number.isInteger(value.weeklyRemaining) || Number(value.weeklyRemaining) < 0 || Number(value.weeklyRemaining) > 3
    || !Array.isArray(value.items) || value.items.length > 10) return invalid();
  if (value.overdueCount !== undefined && (!Number.isSafeInteger(value.overdueCount) || Number(value.overdueCount) < 0)) return invalid();
  if (value.preferencesSet !== undefined && typeof value.preferencesSet !== 'boolean') return invalid();
  const dates = new Set<string>();
  for (const item of value.items) {
    if (!record(item) || !day(item.day) || item.day >= value.day || dates.has(item.day)
      || !timestamp(item.recoveredAt) || !timestamp(item.cancelledAt) || item.recoveredAt !== null && item.cancelledAt !== null
      || !Array.isArray(item.assignments) || item.assignments.length < 1 || item.assignments.length > 2) return invalid();
    dates.add(item.day);
    const challenge = parseChallenge(item.challenge);
    if (challenge.day !== item.day || item.recoveredAt !== null && (!challenge.own?.completedAt || !challenge.partner.completed)) return invalid();
    const owners = new Set<boolean>();
    for (const assignment of item.assignments) {
      if (!record(assignment) || typeof assignment.mine !== 'boolean' || owners.has(assignment.mine)
        || typeof assignment.task !== 'string' || !Object.hasOwn(RECOVERY_TASKS, assignment.task)
        || !currency(assignment.currency) || assignment.points !== 100 || assignment.amount !== RECOVERY_AMOUNTS[assignment.currency]
        || typeof assignment.done !== 'boolean' || typeof assignment.confirmed !== 'boolean' || assignment.confirmed && !assignment.done
        || assignment.swaps !== 0 && assignment.swaps !== 1 || item.recoveredAt !== null && !assignment.confirmed) return invalid();
      owners.add(assignment.mine);
    }
  }
  if (value.houseComplete && !value.houseStarted || value.active && (!value.houseStarted || value.houseComplete || value.preferences.paused || !value.partnerReady || !value.sharedCategories.length)) return invalid();
  return value as unknown as FaithRecoveryState;
}

async function request(action: string, body?: object, signal?: AbortSignal): Promise<FaithRecoveryState> {
  const token = await getAccessToken();
  if (!token) throw new DailyFaithChallengeError('unauthorized');
  const controller = new AbortController();
  const abort = () => controller.abort();
  signal?.addEventListener('abort', abort, { once: true });
  if (signal?.aborted) abort();
  const timeout = setTimeout(abort, 20_000);
  try {
    const response = await fetch(`https://${projectId}.supabase.co/functions/v1/make-server-6d579fee/faith-challenge/recovery${action === 'get' ? '' : `/${action}`}`, {
      method: body ? 'POST' : 'GET', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      ...(body ? { body: JSON.stringify(body) } : {}), signal: controller.signal,
    });
    let result: unknown;
    try { result = await response.json(); } catch { throw new DailyFaithChallengeError(response.ok ? 'invalid_response' : 'unavailable'); }
    if (!response.ok) throw new DailyFaithChallengeError(record(result) && typeof result.code === 'string' ? result.code : 'unavailable');
    return parseFaithRecovery(record(result) ? result.recovery : undefined);
  } finally { clearTimeout(timeout); signal?.removeEventListener('abort', abort); }
}
export const faithRecoveryApi = {
  get: (signal?: AbortSignal) => request('get', undefined, signal),
  settings: (preferences: RecoveryPreferences) => request('settings', preferences),
  submit: (value: DailyFaithSubmission) => request('submit', value),
  act: (action: RecoveryAction, day: string) => request(action, { day }),
};
