
import { ChartColumnIcon, Table2Icon } from 'lucide-react';
import { useWords } from '../words';
import type { Mode } from '../model/view';
import { Segmented } from './Segmented';

// ModeSwitch is Chart / Table.
export function ModeSwitch({ mode, onMode }: { mode: Mode; onMode(m: Mode): void }) {
  const { t } = useWords();
  return (
    <Segmented
      label={t('ana.mode')}
      value={mode}
      items={[
        { value: 'chart', label: t('ana.mode.chart'), icon: <ChartColumnIcon /> },
        { value: 'table', label: t('ana.mode.table'), icon: <Table2Icon /> },
      ]}
      onChange={onMode}
      data-testid="mode"
    />
  );
}
