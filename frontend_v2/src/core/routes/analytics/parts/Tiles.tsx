import { Stat, SummaryTiles, type Trend } from '@wargasipil/san-ui-kit';
import { type Compared, change, type Totals } from '../model/figures';
import type { Basis } from '../model/filters';
import { money, number, shortMoney } from '../model/format';
import { useWords } from '../words';
import { dayCount, type Range } from '../model/period';

export type TileKey = 'sales' | 'cost' | 'profit' | 'perDay' | 'refunds' | 'service';
const all: readonly TileKey[] = ['sales', 'cost', 'profit', 'perDay', 'refunds', 'service'];

export interface TilesProps {
  // compared is unset while it loads (the tiles show their skeleton).
  compared: Compared | undefined;
  period: Range;
  // short writes the money short and leaves out the comparison line (phones).
  short?: boolean;
  // only lists the tiles to show (default all five).
  only?: readonly TileKey[];
  // basis says which numbers the filters on cannot narrow ("—").
  basis?: Basis;
}

// Tiles are the numbers of the period (sold, cost of goods, profit, average
// per day, refunds), each with its change against the period of the same
// length before it ("▲ 9% vs 14 hari sebelumnya"). Rising costs and refunds
// read red. Refunds are booked on the refund's day; with a product filter
// they cannot be narrowed and show "—".
export function Tiles({ compared, period, short = false, only = all, basis }: TilesProps) {
  const i18n = useWords();
  const { t, lang } = i18n;
  const n = dayCount(period);
  const vs = n === 1 ? t('ana.vsDay') : t('ana.vs', { n: number(n, lang) });
  const tile = (key: TileKey) => {
    const size = short ? 'sm' : 'md';
    if (!compared) return <Stat key={key} label={t(`ana.tile.${key}`)} loading size={size} data-testid={`tile-${key}`} />;
    if (key === 'refunds' && basis && !basis.refunds) {
      return <Stat key={key} label={t('ana.tile.refunds')} value="—" help={short ? undefined : t('ana.notNarrowed')} size={size} data-testid={`tile-${key}`} />;
    }
    const { now, before } = compared;
    const pct = change(now[key], before ? before[key as keyof Totals] : null);
    const trend: Trend = pct === null || pct === 0 ? 'flat' : pct > 0 ? 'up' : 'down';
    const help =
      key === 'refunds' ? t('ana.refundCount', { n: number(now.refundCount, lang) }) : pct === null ? t('ana.noBefore') : vs;
    return (
      <Stat
        key={key}
        label={t(`ana.tile.${key}`)}
        value={short ? shortMoney(i18n, now[key]) : money(now[key], lang)}
        delta={pct === null ? undefined : `${Math.abs(pct)}%`}
        trend={trend}
        goodWhen={key === 'cost' || key === 'refunds' ? 'down' : 'up'}
        help={short ? undefined : help}
        size={size}
        data-testid={`tile-${key}`}
      />
    );
  };
  // Pendapatan servis (a restaurant's service charge) shows only when the
  // period or the one before holds some: no other shop ever charges one.
  const shown = only.filter((k) => k !== 'service' || (!!compared && (compared.now.service > 0 || (compared.before?.service ?? 0) > 0)));
  return <SummaryTiles.Root>{shown.map(tile)}</SummaryTiles.Root>;
}
