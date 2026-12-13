// Dependency injection keeps authorization and transport behavior testable
// without starting the Edge Function or contacting a live Supabase project.
interface ChallengeDependencies {
  getUserFromToken: (authorization: string | null) => Promise<string | null>;
  rpc: (name: string, args: Record<string, unknown>) => Promise<{ data: any; error: any }>;
  sendPush: (notification: any) => Promise<unknown>;
}

const errors: Record<string, { status: number; message: string }> = {
  partner_required: { status: 409, message: 'Connect with your partner to play the daily challenge.' },
  day_changed: { status: 409, message: 'A new daily challenge is ready. Please refresh.' },
  mission_changed: { status: 409, message: 'Please open today’s challenge and try again.' },
  waiting_for_partner: { status: 409, message: 'Both partners need to submit before completing this challenge.' },
  invalid_submission: { status: 400, message: 'Please finish your choices and try again.' },
  house_not_started: { status: 409, message: 'Start your house before using make-up missions.' },
  recovery_not_found: { status: 409, message: 'This make-up mission is unavailable. Please refresh.' },
  recovery_paused: { status: 409, message: 'Both partners need to approve these mission types and resume.' },
  recovery_forbidden: { status: 403, message: 'Only the assigned partner can finish this mission.' },
  recovery_not_done: { status: 409, message: 'Your partner must mark the mission done first.' },
  recovery_no_swap: { status: 409, message: 'No swap is available. You can skip this recovery day.' },
  recovery_limit: { status: 409, message: 'The recovery limit is reached. Please try next week.' },
  recovery_incomplete: { status: 409, message: 'Finish the missed challenge and confirm the make-up missions first.' },
  recovery_house_complete: { status: 409, message: 'Your house is complete. No more recovery blocks are needed.' },
};

export function registerFaithChallengeRoutes(app: any, dependencies: ChallengeDependencies) {
  for (const action of ['get', 'settings', 'submit', 'complete', 'done', 'confirm', 'swap', 'skip', 'restore'] as const) {
    app[action === 'get' ? 'get' : 'post'](`/make-server-6d579fee/faith-challenge/recovery${action === 'get' ? '' : `/${action}`}`, async (c: any) => {
      c.header('Cache-Control', 'no-store');
      try {
        const userId = await dependencies.getUserFromToken(c.req.header('Authorization') ?? null);
        if (!userId) return c.json({ code: 'unauthorized' }, 401);
        let payload: Record<string, unknown> = {};
        if (action !== 'get') {
          try { payload = await c.req.json(); } catch { return c.json({ code: 'invalid_submission' }, 400); }
          if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return c.json({ code: 'invalid_submission' }, 400);
          if (action === 'settings') {
            if (!Array.isArray(payload.categories) || payload.categories.length > 4
              || !payload.categories.every(value => ['kindness', 'playful', 'exercise', 'cash'].includes(value))
              || !['ETB', 'AED', 'USD'].includes(String(payload.currency)) || typeof payload.paused !== 'boolean') {
              return c.json({ code: 'invalid_submission' }, 400);
            }
            payload = { categories: payload.categories, currency: payload.currency, paused: payload.paused };
          } else {
            if (typeof payload.day !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(payload.day)
              || action === 'submit' && (typeof payload.missionId !== 'string' || !/^quest-(0[1-9]|[12][0-9]|30)$/.test(payload.missionId)
                || !Number.isInteger(payload.choice) || Number(payload.choice) < 0 || Number(payload.choice) > 2
                || payload.guess !== undefined && (!Number.isInteger(payload.guess) || Number(payload.guess) < 0 || Number(payload.guess) > 2))) {
              return c.json({ code: 'invalid_submission' }, 400);
            }
            payload = { day: payload.day, ...(action === 'submit' ? {
              missionId: payload.missionId, choice: payload.choice, guess: payload.guess, kindnessDone: payload.kindnessDone === true,
            } : {}) };
          }
        }
        const { data, error } = await dependencies.rpc('daily_faith_recovery', { p_user_id: userId, p_action: action, p_payload: payload });
        if (error || !data) throw error || new Error('Empty recovery');
        if (data.code) return c.json({ code: data.code }, errors[data.code]?.status ?? 503);
        if (!data.recovery) throw new Error('Missing recovery');
        return c.json({ recovery: data.recovery });
      } catch {
        return c.json({ code: 'unavailable' }, 503);
      }
    });
  }
  for (const action of ['today', 'history', 'submit', 'complete'] as const) {
    app[action === 'today' || action === 'history' ? 'get' : 'post'](`/make-server-6d579fee/faith-challenge/${action}`, async (c: any) => {
      c.header('Cache-Control', 'no-store');
      try {
        const userId = await dependencies.getUserFromToken(c.req.header('Authorization') ?? null);
        if (!userId) return c.json({ error: 'Unauthorized', code: 'unauthorized' }, 401);

        let payload: Record<string, unknown> = {};
        if (action === 'submit' || action === 'complete') {
          try { payload = await c.req.json(); } catch {
            return c.json({ error: errors.invalid_submission.message, code: 'invalid_submission' }, 400);
          }
          if (!payload || typeof payload !== 'object' || Array.isArray(payload)
            || typeof payload.day !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(payload.day)
            || typeof payload.missionId !== 'string' || !/^quest-(0[1-9]|[12][0-9]|30)$/.test(payload.missionId)
            || (action === 'submit' && (!Number.isInteger(payload.choice) || Number(payload.choice) < 0 || Number(payload.choice) > 2
              || (payload.guess !== undefined && (!Number.isInteger(payload.guess) || Number(payload.guess) < 0 || Number(payload.guess) > 2))))) {
            return c.json({ error: errors.invalid_submission.message, code: 'invalid_submission' }, 400);
          }
          // Never pass caller-controlled identity or notification contents to storage.
          payload = {
            day: payload.day, missionId: payload.missionId,
            ...(action === 'submit' ? { choice: payload.choice, guess: payload.guess, kindnessDone: payload.kindnessDone === true } : {}),
          };
        }

        const { data, error } = action === 'history'
          ? await dependencies.rpc('daily_faith_challenge_history', { p_user_id: userId })
          : await dependencies.rpc('daily_faith_challenge', {
              p_user_id: userId, p_action: action, p_payload: payload,
            });
        if (error || !data) throw error || new Error('Empty daily challenge response');
        if (data.code) {
          const issue = errors[data.code];
          if (!issue) throw new Error('Unknown daily challenge response');
          return c.json({ error: issue.message, code: data.code }, issue.status);
        }
        if (action === 'history') {
          if (!Array.isArray(data.history)) throw new Error('Missing daily challenge history');
          return c.json({ history: data.history });
        }
        if (!data.challenge) throw new Error('Missing daily challenge');
        // The transaction returns a notice only for the first saved submission.
        // Push failure must not undo the answer or its durable in-app notification.
        if (data.notification) {
          await dependencies.sendPush(data.notification).catch(() => {
            console.warn('[Daily Faith Challenge] Push unavailable; in-app notification saved.');
          });
        }
        return c.json({ challenge: data.challenge });
      } catch {
        console.warn('[Daily Faith Challenge] Request unavailable.');
        return c.json({ error: 'Today’s challenge is temporarily unavailable. Please try again.', code: 'unavailable' }, 503);
      }
    });
  }
}
