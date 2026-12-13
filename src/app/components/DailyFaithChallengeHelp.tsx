import { BookOpen, Download } from 'lucide-react';
import readme from '../../../docs/daily-challenge/README.md?raw';
import readmeUrl from '../../../docs/daily-challenge/README.md?url';
import { Button } from './ui/button';
import { dailyFaithChallengeHelpMessages } from '../locales/dailyFaithChallengeHelp';
import { useUiCopy } from '../utils/uiTranslation';

// This couple-facing README is the English source for both the screen and download.
export const dailyChallengeHelpBlocks = readme.trim().split(/\r?\n\s*\r?\n/).map(block => ({
  heading: block.startsWith('#'),
  text: block.replace(/^#{1,2}\s+/, '').replace(/\r?\n/g, ' '),
}));

export function DailyFaithChallengeHelp() {
  const tr = useUiCopy(dailyFaithChallengeHelpMessages);
  return <details className="daily-faith-help quest-help tbo-glass-inset">
    <summary className="tbo-label"><BookOpen aria-hidden="true" />{tr(dailyChallengeHelpBlocks[0].text)}</summary>
    <div className="daily-faith-help-content">
      {dailyChallengeHelpBlocks.slice(1).map(block => block.heading
        ? <h3 key={block.text} className="tbo-card-title">{tr(block.text)}</h3>
        : <p key={block.text} className="tbo-supporting">{tr(block.text)}</p>)}
      <Button asChild variant="glass"><a href={readmeUrl} download="daily-challenge-README.md"><Download aria-hidden="true" />{tr('Download English README')}</a></Button>
    </div>
  </details>;
}
