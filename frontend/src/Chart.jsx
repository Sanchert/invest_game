import { useT } from './strings.js';
import { STARTUP_COLORS } from './ui.js';

export default function Chart({ turns, series, highlight }) {
  const t = useT();
  const W = 800;
  const H = 400;
  const pad = { left: 56, right: 150, top: 40, bottom: 56 };

  // Safe defaults: an empty chart or incomplete series should not cause the render to fail
  const safeTurns = Array.isArray(turns) ? turns : [];
  const safeSeries = (Array.isArray(series) ? series : [])
    .filter(Boolean)
    .map((s) => ({
      ...s,
      scores: Array.isArray(s.scores) ? s.scores : [],
    }))
    .filter((s) => s.scores.length > 0);

  if (!safeSeries.length) return null;

  const all = safeSeries.flatMap((s) => s.scores);
  const lo = Math.min(0, ...all);
  const hi = Math.max(1, ...all);
  const x = (i) => pad.left + (i / Math.max(1, safeTurns.length - 1)) * (W - pad.left - pad.right);
  const y = (v) => pad.top + (1 - (v - lo) / (hi - lo)) * (H - pad.top - pad.bottom);
  const ticks = [lo, lo + (hi - lo) / 2, hi].map(Math.round);

  // --- 1. Y-offsetting of labels for terminal command markers ---
  const labelY = {};
  let previous = -Infinity;
  [...safeSeries].sort((a, b) => y(a.scores.at(-1)) - y(b.scores.at(-1))).forEach((s) => {
    previous = Math.max(y(s.scores.at(-1)), previous + 18);
    labelY[s.team] = previous;
  });

  // --- 2. Offsetting value (data point) labels ---
  const valueLabels = [];
  safeSeries.forEach((s, sIdx) => {
    const color = STARTUP_COLORS[sIdx % STARTUP_COLORS.length];
    s.scores.forEach((v, i) => {
      valueLabels.push({ x: x(i), y: y(v), v, team: s.team, idx: i, color });
    });
  });
  valueLabels.sort((a, b) => a.x - b.x || a.y - b.y);

  const groups = [];
  valueLabels.forEach((lbl) => {
    const g = groups.find((gr) =>
      Math.abs(gr.x - lbl.x) < 20 &&
      Math.abs(gr.y - lbl.y) < 14 &&
      !gr.items.some((it) => it.team === lbl.team)
    );
    if (g) {
      g.items.push(lbl);
      g.x = g.items.reduce((s, it) => s + it.x, 0) / g.items.length;
      g.y = g.items.reduce((s, it) => s + it.y, 0) / g.items.length;
    } else {
      groups.push({ x: lbl.x, y: lbl.y, items: [lbl] });
    }
  });

  const placed = groups.map((g) => {
    const top = g.items.reduce((a, b) => (b.v > a.v ? b : a));
    const s = safeSeries.find((ser) => ser.team === top.team);
    const i = top.idx;
    const prevV = i > 0 ? s.scores[i - 1] : s.scores[i];
    const nextV = i < s.scores.length - 1 ? s.scores[i + 1] : s.scores[i];
    const leftDy = y(s.scores[i]) - y(prevV);
    const rightDy = y(nextV) - y(s.scores[i]);
    const isPeak = leftDy < -2 && rightDy > 2;
    const isValley = leftDy > 2 && rightDy < -2;

    const textLen = String(top.v).length;
    const shiftAmount = textLen / 2;

    let xOffset = 0;
    let anchor = 'middle';
    let yOffset = -12;

    if (isPeak) {
      xOffset = 0; anchor = 'middle'; yOffset = -12;
    } else if (isValley) {
      xOffset = 0; anchor = 'middle'; yOffset = 22;
    } else {
      const slope = (leftDy + rightDy) / 2;
      if (slope < -1) { xOffset = -shiftAmount; anchor = 'end'; }
      else if (slope > 1) { xOffset = shiftAmount; anchor = 'start'; }
      const absSlope = Math.abs(slope);
      yOffset = -6 - Math.min(15, absSlope * 8);
    }

    return {
      x: g.x + xOffset, y: g.y + yOffset,
      v: top.v, team: top.team, idx: top.idx, color: top.color, anchor,
    };
  });

  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="chart" role="img" aria-label={t('chartTitle')}>
      {ticks.map((v) => (
        <g key={v}>
          <line x1={pad.left} x2={W - pad.right} y1={y(v)} y2={y(v)} className="chart-grid" />
          <text x={pad.left - 8} y={y(v) + 4} textAnchor="end" className="chart-tick">{v}</text>
        </g>
      ))}
      {safeTurns.map((n, i) => (
        <text key={n} x={x(i)} y={H - 14} textAnchor="middle" className="chart-tick">{n}</text>
      ))}
      <text x={(pad.left + W - pad.right) / 2} y={H - 10} textAnchor="middle" className="chart-tick">
        {t('turnAxis')}
      </text>
      {safeSeries.map((s, idx) => {
        const color = STARTUP_COLORS[idx % STARTUP_COLORS.length];
        const strong = !highlight || s.team === highlight;
        const points = s.scores.map((v, i) => `${x(i)},${y(v)}`).join(' ');
        const last = s.scores.length - 1;
        return (
          <g key={s.team} opacity={strong ? 1 : 0.35}>
            <polyline points={points} fill="none" stroke={color}
              strokeWidth={strong && highlight ? 5 : 3.5} strokeLinejoin="round" strokeLinecap="round" />
            {s.scores.map((v, i) => (
              <circle key={i} cx={x(i)} cy={y(v)} r="3" fill={color} />
            ))}
            <circle cx={x(last)} cy={y(s.scores[last])} r="5.5" fill={color} />
            <text x={x(last) + 12} y={labelY[s.team] + 5} className="chart-label" fill={color}>
              {s.team.length > 14 ? `${s.team.slice(0, 13)}…` : s.team}
            </text>
          </g>
        );
      })}
      {placed.map((p) => (
        <g key={`${p.team}-${p.idx}`}>
          <text
            x={p.x} y={p.y} textAnchor={p.anchor}
            fontSize="18px" fontWeight="600" fill={p.color}
            stroke="var(--bg, #1a1a1a)" strokeWidth="3" paintOrder="stroke"
          >
            {p.v}
          </text>
        </g>
      ))}
    </svg>
  );
}
