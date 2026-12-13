import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getAccessToken } from '../api';
import { faithRecoveryApi, parseFaithRecovery } from '../faithRecoveryApi';
import { recoveryFixture } from './fixtures/faithRecovery';
vi.mock('../api', () => ({ getAccessToken: vi.fn() }));
vi.mock('../supabase/info', () => ({ projectId: 'test-project' }));
const response = (value: unknown, status = 200) => new Response(JSON.stringify(value), { status });
describe('make-up mission API', () => {
  beforeEach(() => {
    vi.mocked(getAccessToken).mockResolvedValue('token');
    vi.stubGlobal('fetch', vi.fn().mockImplementation(async () => response({ recovery: recoveryFixture() })));
  });
  afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); vi.useRealTimers(); });
  it('requires authentication and keeps the fixed currency values', async () => {
    expect(await faithRecoveryApi.get()).toEqual(recoveryFixture());
    expect(fetch).toHaveBeenCalledWith(expect.stringContaining('/faith-challenge/recovery'), expect.objectContaining({ headers: { Authorization: 'Bearer token', 'Content-Type': 'application/json' } }));
    vi.mocked(getAccessToken).mockResolvedValueOnce(null);
    await expect(faithRecoveryApi.get()).rejects.toMatchObject({ code: 'unauthorized' });
    expect(fetch).toHaveBeenCalledTimes(1);
  });
  it.each(['ETB', 'AED', 'USD'] as const)('accepts the fixed %s amount', currency => {
    const state = recoveryFixture();
    state.items[0].assignments.forEach(item => { item.currency = currency; item.amount = { ETB: 100, AED: 3, USD: 1 }[currency]; });
    expect(parseFaithRecovery(state)).toEqual(state);
  });
  it.each([
    (state: any) => { state.items[0].assignments[0].amount = 1000; },
    (state: any) => { state.items[0].assignments[0].points = 0; },
    (state: any) => { state.items[0].assignments[0].confirmed = true; },
    (state: any) => { state.items[0].assignments[0].task = 'unknown'; },
    (state: any) => { state.items[0].assignments[1].mine = true; },
    (state: any) => { state.items[0].recoveredAt = '2026-12-13T10:00:00Z'; },
    (state: any) => { state.items[0].challenge.partner.choice = 1; },
    (state: any) => { state.items.push(structuredClone(state.items[0])); },
    (state: any) => { state.preferences.paused = true; },
    (state: any) => { state.weeklyRemaining = 4; },
    (state: any) => { state.overdueCount = -1; },
    (state: any) => { state.preferencesSet = 'yes'; },
  ])('rejects inconsistent state', corrupt => {
    const state = recoveryFixture(); corrupt(state);
    expect(() => parseFaithRecovery(state)).toThrow('invalid_response');
  });
  it('posts one mutation and does not retry it automatically', async () => {
    await faithRecoveryApi.act('confirm', '2026-12-12');
    expect(fetch).toHaveBeenCalledExactlyOnceWith(expect.stringContaining('/recovery/confirm'), expect.objectContaining({ method: 'POST', body: JSON.stringify({ day: '2026-12-12' }) }));
    vi.mocked(fetch).mockResolvedValueOnce(response({ code: 'recovery_limit' }, 409));
    await expect(faithRecoveryApi.act('restore', '2026-12-12')).rejects.toMatchObject({ code: 'recovery_limit' });
    expect(fetch).toHaveBeenCalledTimes(2);
  });
  it('aborts with the caller and rejects malformed JSON', async () => {
    const controller = new AbortController(); controller.abort();
    vi.mocked(fetch).mockImplementationOnce(async (_url, options) => {
      expect(options?.signal?.aborted).toBe(true); throw new DOMException('Aborted', 'AbortError');
    });
    await expect(faithRecoveryApi.get(controller.signal)).rejects.toThrow('Aborted');
    vi.mocked(fetch).mockResolvedValueOnce(new Response('not-json'));
    await expect(faithRecoveryApi.get()).rejects.toMatchObject({ code: 'invalid_response' });
  });
});
