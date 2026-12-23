import { useMemo } from 'react';
import { useT } from './strings.js';
import { STARTUP_COLORS } from './ui.js';

export default function PriceChart({ startups, price_turns, highlight }) {
  const t = useT();
  const W = 800;
  const H = 400;
  const pad = { left: 56, right: 20, top: 20, bottom: 44 };

  const safeStartups = useMemo(
    () => (Array.isArray(startups) ? startups : []).map((s) => ({
      ...s,
      scores: Array.isArray(s?.scores) ? s.scores : [],
    })),
    [startups],
  );
  const safeTurns = useMemo(
    () => (Array.isArray(price_turns) ? price_turns : []).map((tt) => ({
      ...tt,
      prices: Array.isArray(tt?.prices) ? tt.prices : [],
    })),
    [price_turns],
  );

  const allPrices = useMemo(() => {
    const vals = [];
    for (const s of safeStartups) {
      for (const p of s.scores) {
        if (p != null) vals.push(p);
      }
    }
    return vals;
  }, [safeStartups]);

  const maxPrice = useMemo(() => Math.max(1, ...allPrices), [allPrices]);
  const minPrice = useMemo(() => Math.min(0, ...allPrices), [allPrices]);

  if (!safeStartups.length || !safeTurns.length) return null;

  const nTurns = safeTurns.length;
  const nStartups = safeStartups.length;
  const chartW = W - pad.left - pad.right;
  const chartH = H - pad.top - pad.bottom;
  const colWidth = chartW / nTurns;
  const barGap = Math.max(1, colWidth * 0.08);
  const barWidth = nStartups > 1
    ? (colWidth - barGap) / nStartups - barGap
    : (colWidth - barGap) * 0.7;
  const totalBarsWidth = barWidth * nStartups + barGap * (nStartups - 1);
  const offsetX = (colWidth - totalBarsWidth) / 2;

  const y = (v) => pad.top + (1 - (v - minPrice) / (maxPrice - minPrice)) * chartH;
  const barY = (v) => y(v);

  return (
    <div className="price-chart-wrapper">
      <div className="chart-legend">
        {safeStartups.map((s, si) => {
          const strong = !highlight || highlight === s.id;
          const color = STARTUP_COLORS[si % STARTUP_COLORS.length];
          return (
            <div key={s.id || si} className="legend-item" style={{ opacity: strong ? 1 : 0.25 }}>
              <span className="legend-color" style={{ backgroundColor: color }} />
              <span className="legend-name">{s.name}</span>
            </div>
          );
        })}
      </div>

      <svg viewBox={`0 0 ${W} ${H}`} className="price-chart" role="img"
        aria-label={t('priceChartTitle')}>
        {(() => {
          const nTicks = Math.min(6, Math.max(3, Math.ceil(nTurns / 2)));
          const step = Math.max(1, Math.ceil((maxPrice - minPrice) / nTicks / 10) * 10);
          const ticks = [];
          for (let v = Math.ceil(minPrice / step) * step; v <= maxPrice; v += step) {
            ticks.push(v);
          }
          return ticks.map((v) => (
            <g key={v}>
              <line x1={pad.left} x2={W - pad.right} y1={barY(v)} y2={barY(v)} className="chart-grid" />
              <text x={pad.left - 8} y={barY(v) + 5} textAnchor="end" className="chart-tick" fontSize="14">{v}</text>
            </g>
          ));
        })()}

        <text x={(pad.left + W - pad.right) / 2} y={H} textAnchor="middle"
          className="chart-tick">{t('turnAxis')}</text>

        {safeTurns.map((turn, ti) => {
          const cx = pad.left + ti * colWidth + colWidth / 2;
          return (
            <g key={ti}>
              <text x={cx} y={H - 10} textAnchor="middle" className="chart-tick" fontSize="14">{turn.turn}</text>
              {safeStartups.map((s, si) => {
                const price = turn.prices[si];
                if (price == null) return null;
                const strong = !highlight || highlight === s.id;
                const color = STARTUP_COLORS[si % STARTUP_COLORS.length];
                const bx = pad.left + ti * colWidth + offsetX + si * (barWidth + barGap);
                const by = barY(price);
                const bh = barY(minPrice) - by;
                return (
                  <g key={si} opacity={strong ? 1 : 0.25}>
                    <rect x={bx} y={by} width={barWidth} height={Math.max(0, bh)} fill={color} rx="2" />
                    {strong && bh > 18 && (
                      <text x={bx + barWidth / 2} y={by + 13} textAnchor="middle"
                        fill="#fff" fontSize="14" fontWeight="700"
                        style={{ textShadow: '0 1px 2px rgba(0,0,0,0.5)' }}>
                        {price}
                      </text>
                    )}
                  </g>
                );
              })}
            </g>
          );
        })}
      </svg>
    </div>
  );
}
