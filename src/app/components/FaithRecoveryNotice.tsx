import { useEffect, useRef, useState } from 'react';
import { Sparkles, X } from 'lucide-react';
import { Button } from './ui/button';
import { faithRecoveryMessages } from '../locales/faithRecovery';
import { useUiCopy } from '../utils/uiTranslation';
import type { FaithRecoveryState } from '../utils/faithRecoveryApi';
import '../styles/faith-recovery.css';

const competingSurface = '[role="dialog"]:not([data-state="closed"]), [role="alertdialog"]:not([data-state="closed"]), [role="menu"][data-state="open"], button.tbo-header-control[aria-expanded="true"], [data-sonner-toast][data-visible="true"]';

function noticeKind(state: FaithRecoveryState | null) {
  if (!state || !state.houseStarted || state.houseComplete) return null;
  if (!state.active) return state.preferencesSet !== true && state.preferences.categories.length === 0 && Number(state.overdueCount) > 0 ? 'overdue' : null;
  const pending = state.items.filter(item => !item.recoveredAt && !item.cancelledAt);
  if (pending.some(item => item.assignments.some(assignment => !assignment.mine && assignment.done && !assignment.confirmed))) return 'confirm';
  if (state.weeklyRemaining > 0 && pending.some(item => item.challenge.own?.completedAt && item.challenge.partner.completed && item.assignments.every(assignment => assignment.confirmed))) return 'restore';
  if (pending.some(item => !item.challenge.own?.completedAt || item.assignments.some(assignment => assignment.mine && !assignment.done))) return 'mission';
  return null;
}

export function FaithRecoveryNotice({ state, quiet, identity, onOpen }: {
  state: FaithRecoveryState | null; quiet: boolean; identity: string; onOpen: () => void;
}) {
  const tr = useUiCopy(faithRecoveryMessages);
  const kind = noticeKind(state);
  const key = state && kind ? `twobeone:faith-recovery:notice:${JSON.stringify([identity, state.day, kind])}` : null;
  const dismissed = useRef(new Set<string>());
  const [visibleKey, setVisibleKey] = useState<string | null>(null);
  const visible = quiet && key !== null && visibleKey === key;
  useEffect(() => {
    setVisibleKey(null);
    if (!quiet || !key || dismissed.current.has(key)) return;
    try { if (localStorage.getItem(key) === '1') return; } catch { /* In-memory dismissal still works. */ }
    let timer: ReturnType<typeof setTimeout> | undefined;
    let stopped = false;
    const consider = () => {
      clearTimeout(timer);
      let stored = false;
      try { stored = localStorage.getItem(key) === '1'; } catch { /* Storage is optional. */ }
      if (dismissed.current.has(key) || stored) { setVisibleKey(null); return; }
      if (document.visibilityState === 'hidden' || document.querySelector(competingSurface)) { setVisibleKey(null); return; }
      timer = setTimeout(() => {
        if (!stopped && !dismissed.current.has(key) && document.visibilityState !== 'hidden' && !document.querySelector(competingSurface)) setVisibleKey(key);
      }, 300);
    };
    const observer = new MutationObserver(consider);
    observer.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['role', 'data-state', 'data-visible', 'aria-expanded'] });
    document.addEventListener('visibilitychange', consider);
    window.addEventListener('storage', consider);
    consider();
    return () => { stopped = true; clearTimeout(timer); observer.disconnect(); document.removeEventListener('visibilitychange', consider); window.removeEventListener('storage', consider); };
  }, [key, quiet]);
  const dismiss = () => {
    if (!key) return;
    dismissed.current.add(key);
    try { localStorage.setItem(key, '1'); } catch { /* Do not require browser storage. */ }
    setVisibleKey(null);
  };
  if (!visible) return null;
  const title = kind === 'confirm' ? 'Your partner needs a confirmation' : kind === 'restore' ? 'A recovered block is ready' : 'You have unfinished challenges';
  return <aside className="faith-recovery-notice tbo-glass-raised" aria-label={tr('Make-up mission reminder')}>
    <div className="faith-recovery-notice-heading">
      <Sparkles aria-hidden="true" />
      <div role="status"><p className="tbo-card-title">{tr(title)}</p><p className="tbo-supporting">{tr('Continue your overdue challenges and earn missed blocks back together.')}</p></div>
      <Button variant="ghost" className="faith-recovery-notice-close" aria-label={tr('Dismiss make-up reminder')} onClick={dismiss}><X aria-hidden="true" /></Button>
    </div>
    <Button variant="glass" onClick={() => { dismiss(); onOpen(); }}>{tr('Open make-up missions')}</Button>
  </aside>;
}
