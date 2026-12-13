import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FaithRecoveryNotice } from '../FaithRecoveryNotice';
import { recoveryFixture } from '../../utils/__tests__/fixtures/faithRecovery';
import { setCurrentLanguage } from '../../utils/languageStore';
import { faithRecoveryMessages } from '../../locales/faithRecovery';
const tick = () => act(async () => { await vi.advanceTimersByTimeAsync(350); });
describe('quiet make-up notices', () => {
  beforeEach(() => { vi.useFakeTimers(); localStorage.clear(); setCurrentLanguage('en'); vi.spyOn(document,'visibilityState','get').mockReturnValue('visible'); });
  afterEach(() => { cleanup(); document.querySelectorAll('[data-test-blocker]').forEach(node=>node.remove()); vi.useRealTimers(); vi.restoreAllMocks(); setCurrentLanguage('en'); });
  it.each([
    '<div role="dialog"></div>',
    '<div role="alertdialog"></div>',
    '<button class="tbo-header-control" aria-expanded="true">Notifications</button>',
    '<div data-sonner-toast data-visible="true"></div>',
  ])('waits for an existing surface without moving focus: %s', async markup => {
    const blocker=document.createElement('div'); blocker.dataset.testBlocker='1'; blocker.innerHTML=markup; document.body.append(blocker);
    const view=render(<><input aria-label="Journal draft" /><FaithRecoveryNotice identity="a:b" quiet state={recoveryFixture()} onOpen={vi.fn()} /></>);
    const input=screen.getByRole('textbox'); input.focus();
    await tick(); expect(screen.queryByRole('complementary')).not.toBeInTheDocument(); expect(input).toHaveFocus();
    await act(async()=>{blocker.remove();}); await tick();
    expect(screen.getByRole('complementary',{name:'Make-up mission reminder'})).toBeVisible(); expect(input).toHaveFocus();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument(); view.unmount();
  });
  it('yields immediately to a new toast and returns after it closes', async()=>{
    render(<FaithRecoveryNotice identity="a:b" quiet state={recoveryFixture()} onOpen={vi.fn()} />); await tick();
    const blocker=document.createElement('div'); blocker.dataset.testBlocker='1'; blocker.setAttribute('data-sonner-toast',''); blocker.setAttribute('data-visible','true');
    await act(async()=>{document.body.append(blocker);});
    expect(screen.queryByRole('complementary')).not.toBeInTheDocument();
    await act(async()=>{blocker.remove();}); await tick(); expect(screen.getByRole('complementary')).toBeVisible();
  });
  it('remembers dismissal through DOM updates and remounts for this account, day and notice type', async()=>{
    const props={identity:'a:b',quiet:true,state:recoveryFixture(),onOpen:vi.fn()};
    const view=render(<FaithRecoveryNotice {...props} />); await tick();
    fireEvent.click(screen.getByRole('button',{name:'Dismiss make-up reminder'}));
    await act(async()=>{document.body.setAttribute('data-state','updated');}); await tick();
    expect(screen.queryByRole('complementary')).not.toBeInTheDocument();
    view.unmount(); render(<FaithRecoveryNotice {...props} />); await tick();
    expect(screen.queryByRole('complementary')).not.toBeInTheDocument();
  });
  it('offers initial overdue setup, respects pause, and prioritizes a partner confirmation', async()=>{
    const state=recoveryFixture(); state.active=false; state.preferences={categories:[],currency:'ETB',paused:true}; state.items=[]; state.overdueCount=2;
    const props={identity:'a:b',quiet:true,onOpen:vi.fn()}; const view=render(<FaithRecoveryNotice {...props} state={state} />); await tick();
    expect(screen.getByText('You have unfinished challenges')).toBeVisible();
    const paused=recoveryFixture(); paused.preferences.paused=true; paused.active=false;
    view.rerender(<FaithRecoveryNotice {...props} state={paused} />); await tick(); expect(screen.queryByRole('complementary')).not.toBeInTheDocument();
    const confirm=recoveryFixture(); confirm.items[0].assignments[1].done=true;
    view.rerender(<FaithRecoveryNotice {...props} state={confirm} />); await tick(); expect(screen.getByText('Your partner needs a confirmation')).toBeVisible();
  });
  it('respects an explicit pause even when no mission types were selected',async()=>{
    const state=recoveryFixture(); state.active=false; state.preferencesSet=true; state.preferences={categories:[],currency:'ETB',paused:true}; state.overdueCount=2;
    render(<FaithRecoveryNotice identity="a:b" quiet state={state} onOpen={vi.fn()} />); await tick();
    expect(screen.queryByRole('complementary')).not.toBeInTheDocument();
  });
  it('opens only on user action and updates the visible notice language', async()=>{
    const onOpen=vi.fn(); render(<FaithRecoveryNotice identity="a:b" quiet state={recoveryFixture()} onOpen={onOpen} />); await tick(); expect(onOpen).not.toHaveBeenCalled();
    await act(async()=>setCurrentLanguage('am')); expect(screen.getByText(faithRecoveryMessages['You have unfinished challenges'][0])).toBeVisible();
    await act(async()=>setCurrentLanguage('om')); fireEvent.click(screen.getByRole('button',{name:faithRecoveryMessages['Open make-up missions'][1]})); expect(onOpen).toHaveBeenCalledOnce();
    expect(screen.queryByRole('complementary')).not.toBeInTheDocument();
  });
  it('does not show when mood or daily challenge flows have priority or the page is hidden', async()=>{
    const state=recoveryFixture(); const view=render(<FaithRecoveryNotice identity="a:b" quiet={false} state={state} onOpen={vi.fn()} />); await tick(); expect(screen.queryByRole('complementary')).not.toBeInTheDocument();
    vi.spyOn(document,'visibilityState','get').mockReturnValue('hidden');
    view.rerender(<FaithRecoveryNotice identity="a:b" quiet state={state} onOpen={vi.fn()} />); await tick(); expect(screen.queryByRole('complementary')).not.toBeInTheDocument();
  });
});
