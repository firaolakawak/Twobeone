import type { FaithRecoveryState } from '../../faithRecoveryApi';
export const recoveryFixture = (): FaithRecoveryState => ({
  day: '2026-12-13', houseStarted: true, houseComplete: false, active: true,
  preferences: { categories: ['kindness', 'playful', 'exercise', 'cash'], currency: 'ETB', paused: false },
  partnerReady: true, sharedCategories: ['kindness', 'playful', 'exercise', 'cash'], weeklyRemaining: 3,
  items: [{ day: '2026-12-12', recoveredAt: null, cancelledAt: null,
    challenge: { day: '2026-12-12', missionId: 'quest-27', resetsAt: '2026-12-12T20:00:00Z',
      own: null, partner: { submitted: false, completed: false }, bothSubmitted: false },
    assignments: [
      { mine: true, task: 'cash', currency: 'ETB', points: 100, amount: 100, done: false, confirmed: false, swaps: 0 },
      { mine: false, task: 'cash', currency: 'ETB', points: 100, amount: 100, done: false, confirmed: false, swaps: 0 },
    ],
  }],
});
