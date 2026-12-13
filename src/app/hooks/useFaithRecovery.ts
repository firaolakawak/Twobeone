import { useCallback, useEffect, useRef, useState } from 'react';
import { faithRecoveryApi, type FaithRecoveryState } from '../utils/faithRecoveryApi';
import { DailyFaithChallengeError } from '../utils/dailyFaithChallengeApi';
import { announceDailyFaithChallengeUpdate } from './useDailyFaithChallengeSync';

export function useFaithRecovery(enabled = true) {
  const [state, setState] = useState<FaithRecoveryState | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const mounted = useRef(false);
  const sequence = useRef(0);
  const read = useRef<AbortController | null>(null);
  const busy = useRef(false);
  const refresh = useCallback(async () => {
    if (!enabled || !mounted.current || busy.current || document.visibilityState === 'hidden') return;
    read.current?.abort();
    const controller = new AbortController();
    read.current = controller;
    const current = ++sequence.current;
    setLoading(true);
    try {
      const result = await faithRecoveryApi.get(controller.signal);
      if (mounted.current && current === sequence.current) { setState(result); setError(null); }
    } catch (reason) {
      if (mounted.current && current === sequence.current && !controller.signal.aborted) {
        const code = reason instanceof DailyFaithChallengeError ? reason.code : 'unavailable';
        if (code === 'partner_required' || code === 'unauthorized') setState(null);
        setError(code);
      }
    } finally { if (mounted.current && current === sequence.current) setLoading(false); }
  }, [enabled]);
  useEffect(() => {
    mounted.current = true;
    busy.current = false;
    setState(null); setError(null); setLoading(enabled); setSaving(false);
    void refresh();
    const timer = window.setInterval(() => void refresh(), 30_000);
    const foreground = () => { if (document.visibilityState === 'visible') void refresh(); };
    window.addEventListener('focus', foreground);
    document.addEventListener('visibilitychange', foreground);
    return () => {
      mounted.current = false; sequence.current++; read.current?.abort(); clearInterval(timer);
      window.removeEventListener('focus', foreground); document.removeEventListener('visibilitychange', foreground);
    };
  }, [refresh]);
  const mutate = async (work: () => Promise<FaithRecoveryState>) => {
    if (!enabled || !mounted.current || busy.current) return false;
    busy.current = true; read.current?.abort();
    const current = ++sequence.current;
    setSaving(true); setLoading(false); setError(null);
    try {
      const result = await work();
      if (mounted.current && current === sequence.current) {
        setState(result); announceDailyFaithChallengeUpdate(); return true;
      }
    } catch (reason) {
      if (mounted.current && current === sequence.current) {
        const code = reason instanceof DailyFaithChallengeError ? reason.code : 'unavailable';
        if (code === 'partner_required' || code === 'unauthorized') setState(null);
        setError(code);
      }
    } finally { if (mounted.current && current === sequence.current) { busy.current = false; setSaving(false); } }
    return false;
  };
  return { state, error, loading, saving, refresh, mutate };
}
