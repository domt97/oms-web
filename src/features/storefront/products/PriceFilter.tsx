import { formatMoney } from '../../../domain/money';
import type { PriceScale } from '../../../domain/productFilter';

interface Range {
  min?: number;
  max?: number;
}

export function PriceFilter({ scale, value, onMove, onReset }: { scale: PriceScale; value: Range; onMove: (r: Range) => void; onReset: () => void }) {
  const { top, step, bars, currency } = scale;
  const lo = Math.min(value.min ?? 0, top);
  const hi = Math.min(value.max ?? top, top);
  // An end of the scale is no limit: a dearer product loaded later still shows.
  const set = (min: number, max: number) => onMove({ min: min > 0 ? min : undefined, max: max < top ? max : undefined });
  const slider = { type: 'range', min: 0, max: top, step } as const;
  const tallest = Math.max(...bars);

  return (
    <section className="card card-body">
      <div className="row between">
        <h2>Price</h2>
        {(value.min !== undefined || value.max !== undefined) && (
          <button type="button" className="sf-reset" onClick={onReset}>
            Reset
          </button>
        )}
      </div>
      <div className="sf-bars" aria-hidden>
        {bars.map((n, i) => (
          <span
            key={i}
            className={((i + 1) * top) / bars.length > lo && (i * top) / bars.length <= hi ? 'in' : undefined}
            style={{ height: n === 0 ? 3 : `${12 + (88 * n) / tallest}%` }}
          />
        ))}
      </div>
      <div className="sf-range">
        <span className="track" />
        <span className="track in" style={{ left: `${(lo / top) * 100}%`, right: `${100 - (hi / top) * 100}%` }} />
        {/* On top when both thumbs meet at the right end: only this one can still move away. */}
        <input {...slider} aria-label="Lowest price" aria-valuetext={formatMoney(lo, currency)} value={lo} style={{ zIndex: lo > top / 2 ? 2 : 1 }} onChange={(e) => set(Math.min(Number(e.target.value), hi), hi)} />
        <input {...slider} aria-label="Highest price" aria-valuetext={formatMoney(hi, currency)} value={hi} style={{ zIndex: 1 }} onChange={(e) => set(lo, Math.max(Number(e.target.value), lo))} />
      </div>
      <div className="row between sf-range-ends">
        <span>{formatMoney(lo, currency)}</span>
        <span>{formatMoney(hi, currency)}</span>
      </div>
    </section>
  );
}
