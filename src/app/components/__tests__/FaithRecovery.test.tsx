import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FaithRecovery } from '../FaithRecovery';
import { faithRecoveryApi } from '../../utils/faithRecoveryApi';
import { recoveryFixture } from '../../utils/__tests__/fixtures/faithRecovery';
import { setCurrentLanguage } from '../../utils/languageStore';
import { faithRecoveryMessages } from '../../locales/faithRecovery';
vi.mock('../../utils/faithRecoveryApi', async original => ({
  ...await original<typeof import('../../utils/faithRecoveryApi')>(),
  faithRecoveryApi: { get: vi.fn(), settings: vi.fn(), submit: vi.fn(), act: vi.fn() },
}));
let state = recoveryFixture();
const open = async () => {
  render(<FaithRecovery partnerName="Keti" />);
  fireEvent.click(screen.getByText('Make-up missions'));
  await screen.findByText(`${state.weeklyRemaining} recoveries left this week`);
  const day = document.querySelector<HTMLDetailsElement>('.faith-recovery-day')!;
  fireEvent.click(day.querySelector('summary')!);
  return day;
};
describe('make-up missions', () => {
  beforeEach(() => {
    vi.clearAllMocks(); state = recoveryFixture(); setCurrentLanguage('en');
    vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('visible');
    vi.mocked(faithRecoveryApi.get).mockImplementation(async () => structuredClone(state));
    vi.mocked(faithRecoveryApi.settings).mockImplementation(async preferences => ({ ...structuredClone(state), preferences }));
    vi.mocked(faithRecoveryApi.act).mockImplementation(async () => structuredClone(state));
    vi.mocked(faithRecoveryApi.submit).mockImplementation(async () => structuredClone(state));
  });
  afterEach(() => { cleanup(); vi.restoreAllMocks(); setCurrentLanguage('en'); });
  it('shows fixed values, own action and partner confirmation without self-confirming', async () => {
    await open();
    expect(screen.getByText('100 points = 100 ETB, 3 AED, or US$1.')).toBeVisible();
    expect(screen.getByText('Your make-up mission · 100 points')).toBeVisible();
    expect(screen.getAllByText('Add 100 ETB to your shared date fund.')).toHaveLength(2);
    expect(screen.getByRole('button', { name: 'Confirm partner’s mission' })).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: 'Mark mission done' }));
    await waitFor(() => expect(faithRecoveryApi.act).toHaveBeenCalledWith('done', '2026-12-12'));
  });
  it('submits a missed kindness only after an actual action acknowledgement', async () => {
    await open();
    fireEvent.click(screen.getAllByRole('radio')[1]);
    expect(screen.getByRole('button', { name: 'Save missed answer' })).toBeDisabled();
    fireEvent.click(screen.getByRole('checkbox', { name: 'I tried this kindness.' }));
    fireEvent.click(screen.getByRole('button', { name: 'Save missed answer' }));
    await waitFor(() => expect(faithRecoveryApi.submit).toHaveBeenCalledExactlyOnceWith({ day: '2026-12-12', missionId: 'quest-27', choice: 1, kindnessDone: true }));
  });
  it('preserves edited consent and selected currency through a mounted language switch', async () => {
    await open();
    fireEvent.click(screen.getByText('Choose mission types', { selector: 'summary' }));
    fireEvent.change(screen.getByRole('combobox'), { target: { value: 'AED' } });
    fireEvent.click(screen.getByRole('checkbox', { name: 'Gentle movement' }));
    await act(async () => setCurrentLanguage('am'));
    expect(screen.getByRole('combobox')).toHaveValue('AED');
    expect(screen.getByText(faithRecoveryMessages['Make-up missions'][0])).toBeVisible();
    expect(screen.getByRole('checkbox', { name: faithRecoveryMessages['Gentle movement'][0] })).not.toBeChecked();
    await act(async () => setCurrentLanguage('om'));
    fireEvent.click(screen.getByRole('button', { name: faithRecoveryMessages['Save my choices'][1] }));
    await waitFor(() => expect(faithRecoveryApi.settings).toHaveBeenCalledWith({ categories: ['kindness', 'playful', 'cash'], currency: 'AED', paused: false }));
  });
  it('confirms only a partner who has marked their assigned mission done', async () => {
    state.items[0].assignments[1].done = true;
    await open();
    fireEvent.click(screen.getByRole('button', { name: 'Confirm partner’s mission' }));
    await waitFor(() => expect(faithRecoveryApi.act).toHaveBeenCalledWith('confirm', '2026-12-12'));
  });
  it('requires explicit skip confirmation and keeps earned blocks separate', async () => {
    await open();
    fireEvent.click(screen.getByRole('button', { name: 'Skip this recovery day' }));
    expect(faithRecoveryApi.act).not.toHaveBeenCalled();
    expect(screen.getByText('Skip this day without restoring its block?')).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: 'Skip this recovery day' }));
    await waitFor(() => expect(faithRecoveryApi.act).toHaveBeenCalledWith('skip', '2026-12-12'));
  });
  it('retains finished work at the weekly limit without claiming a recovered block', async () => {
    state.weeklyRemaining = 0;
    state.items[0].challenge = { ...state.items[0].challenge,
      own: { choice: 0, submittedAt: '2026-12-13T10:00:00Z', completedAt: '2026-12-13T11:00:00Z' },
      partner: { submitted: true, choice: 1, completed: true }, bothSubmitted: true,
    };
    state.items[0].assignments.forEach(assignment => { assignment.done = true; assignment.confirmed = true; });
    await open();
    expect(screen.getByRole('button', { name: 'Recover block' })).toBeDisabled();
    expect(screen.getByText('Recovery limit reached. Your completed mission is saved; return next week.')).toBeVisible();
    expect(screen.queryByText('Recovered block')).not.toBeInTheDocument();
  });
  it('shows restored blocks and skipped days as terminal records', async () => {
    state.items[0].recoveredAt = '2026-12-13T12:00:00Z';
    render(<FaithRecovery partnerName="Keti" />);
    fireEvent.click(screen.getByText('Make-up missions'));
    await screen.findByText('Recovered block');
    expect(screen.queryByRole('button', { name: 'Mark mission done' })).not.toBeInTheDocument();
  });
  it('shows a retry on failure while preserving selected answers', async () => {
    vi.mocked(faithRecoveryApi.submit).mockRejectedValueOnce(new Error('offline'));
    await open();
    fireEvent.click(screen.getAllByRole('radio')[0]);
    fireEvent.click(screen.getByRole('checkbox', { name: 'I tried this kindness.' }));
    fireEvent.click(screen.getByRole('button', { name: 'Save missed answer' }));
    const alert = await screen.findByRole('alert');
    expect(within(alert).getByText('Could not update make-up missions. Please refresh and try again.')).toBeVisible();
    expect(screen.getAllByRole('radio')[0]).toBeChecked();
    expect(screen.getByRole('button', { name: 'Save missed answer' })).toBeEnabled();
  });
  it('ends recovery obligations after the house reaches its goal', async () => {
    state.houseComplete = true; state.active = false;
    render(<FaithRecovery partnerName="Keti" />);
    fireEvent.click(screen.getByText('Make-up missions'));
    await screen.findByText('Your house is complete. No more recovery blocks are needed.');
    expect(screen.queryByRole('button', { name: 'Mark mission done' })).not.toBeInTheDocument();
  });
});
