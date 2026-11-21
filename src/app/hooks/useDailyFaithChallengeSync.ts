import { useCallback, useEffect, useRef } from 'react';
import { createClient } from '../utils/supabase/client';

const UPDATE_EVENT = 'daily-faith-challenge';
export const DAILY_FAITH_CHALLENGE_UPDATED = 'twobeone:daily-faith-challenge-updated';

export function announceDailyFaithChallengeUpdate() {
  window.dispatchEvent(new Event(DAILY_FAITH_CHALLENGE_UPDATED));
}

export function useDailyFaithChallengeSync(syncKey: string | null, onUpdate: () => void) {
  const onUpdateRef = useRef(onUpdate);
  const channelRef = useRef<ReturnType<ReturnType<typeof createClient>['channel']> | null>(null);

  useEffect(() => { onUpdateRef.current = onUpdate; }, [onUpdate]);

  useEffect(() => {
    const refresh = () => onUpdateRef.current();
    window.addEventListener(DAILY_FAITH_CHALLENGE_UPDATED, refresh);

    if (!syncKey || import.meta.env.MODE === 'test') {
      return () => window.removeEventListener(DAILY_FAITH_CHALLENGE_UPDATED, refresh);
    }

    const client = createClient();
    const channel = client.channel(`daily-faith:${syncKey}`, {
      config: { broadcast: { self: false } },
    });
    channelRef.current = channel;
    channel
      .on('broadcast', { event: UPDATE_EVENT }, refresh)
      .subscribe();

    return () => {
      window.removeEventListener(DAILY_FAITH_CHALLENGE_UPDATED, refresh);
      channelRef.current = null;
      void client.removeChannel(channel);
    };
  }, [syncKey]);

  return useCallback(() => {
    if (!syncKey || import.meta.env.MODE === 'test') return;
    const channel = channelRef.current;
    if (!channel) return;
    void channel.send({
      type: 'broadcast',
      event: UPDATE_EVENT,
      payload: {},
    });
  }, [syncKey]);
}
