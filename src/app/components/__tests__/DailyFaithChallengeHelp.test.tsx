import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { DailyFaithChallengeHelp, dailyChallengeHelpBlocks } from '../DailyFaithChallengeHelp';
import { dailyFaithChallengeHelpMessages } from '../../locales/dailyFaithChallengeHelp';
import { setCurrentLanguage } from '../../utils/languageStore';

afterEach(() => { cleanup(); setCurrentLanguage('en'); });
describe('couple Daily challenge page help', () => {
  it('translates every README section and offers an explicitly English download', () => {
    setCurrentLanguage('en');
    render(<DailyFaithChallengeHelp />);
    fireEvent.click(screen.getByText('Daily challenge page help'));
    expect(screen.getByRole('heading', { name: 'Recover unfinished days' })).toBeVisible();
    const link=screen.getByRole('link',{name:'Download English README'});
    expect(link).toHaveAttribute('download','daily-challenge-README.md');
    for (const language of ['am','om'] as const) {
      act(()=>setCurrentLanguage(language));
      expect(document.querySelector('details')).toHaveAttribute('open');
      for (const block of dailyChallengeHelpBlocks) {
        const pair=(dailyFaithChallengeHelpMessages as Record<string,readonly string[]>)[block.text];
        expect(pair,block.text).toHaveLength(2);
        expect(screen.getByText(pair[language==='am'?0:1])).toBeVisible();
      }
      expect(screen.getByRole('link',{name:dailyFaithChallengeHelpMessages['Download English README'][language==='am'?0:1]})).toHaveAttribute('href',link.getAttribute('href'));
    }
  });
});
