import { useT } from './strings.js';
import { STARTUP_COLORS } from './ui.js';

/** Line chart of every team's total profit after each turn. Plain SVG, no library. */
export default function Chart({ turns, series, highlight }) {
  const t = useT();
  const W = 800;
  const H = 400;
  const pad = { left: 56, right: 150, top: 40, bottom: 56 };
  const all = series.flatMap((s) => s.scores);
  const lo = Math.min(0, ...all);
  const hi = Math.max(1, ...all);
  const x = (i) => pad.left + (i / Math.max(1, turns.length - 1)) * (W - pad.left - pad.right);
  const y = (v) => pad.top + (1 - (v - lo) / (hi - lo)) * (H - pad.top - pad.bottom);
  const ticks = [lo, lo + (hi - lo) / 2, hi].map(Math.round);

  // --- 1. Разведение подписей по Y для конечных меток команд ---
  const labelY = {};
  let previous = -Infinity;
  [...series].sort((a, b) => y(a.scores.at(-1)) - y(b.scores.at(-1))).forEach((s) => {
    previous = Math.max(y(s.scores.at(-1)), previous + 18);
    labelY[s.team] = previous;
  });

  // --- 2. Разведение подписей значений (точек) ---
  // Собираем все точки, сортируем по Y, раздвигаем с шагом 14px.
  const valueLabels = [];
  series.forEach((s, sIdx) => {
    const color = STARTUP_COLORS[sIdx % STARTUP_COLORS.length];
    s.scores.forEach((v, i) => {
      valueLabels.push({ x: x(i), y: y(v), v, team: s.team, idx: i, color });
    });
  });
  // Сортируем по X, затем по Y (исходные!)
  valueLabels.sort((a, b) => a.x - b.x || a.y - b.y);

  // Группируем: только если точки реально близко по Y (например, <14px) и по X (<20px)
  const groups = [];
  valueLabels.forEach((lbl) => {
    const g = groups.find((gr) =>
      Math.abs(gr.x - lbl.x) < 20 &&
      Math.abs(gr.y - lbl.y) < 14 &&
      !gr.items.some((it) => it.team === lbl.team) // не группируем точки одной команды
    );
    if (g) {
      g.items.push(lbl);
      // Пересчитываем среднюю позицию группы
      g.x = g.items.reduce((s, it) => s + it.x, 0) / g.items.length;
      g.y = g.items.reduce((s, it) => s + it.y, 0) / g.items.length;
    } else {
      groups.push({ x: lbl.x, y: lbl.y, items: [lbl] });
    }
  });

  const placed = groups.map((g) => {
    const top = g.items.reduce((a, b) => (b.v > a.v ? b : a));
    
    // 1. Находим серию и соседние точки для оценки наклона
    const s = series.find((ser) => ser.team === top.team);
    const i = top.idx;
    const prevV = i > 0 ? s.scores[i - 1] : s.scores[i];
    const nextV = i < s.scores.length - 1 ? s.scores[i + 1] : s.scores[i];
    
    // Шаг по X (в пикселях)
    const dx = x(1) - x(0) || 1; 
    // Наклон в пикселях (SVG: Y идет вниз, поэтому левая ветвь вверх -> dy < 0)
    const leftDy = y(s.scores[i]) - y(prevV);
    const rightDy = y(nextV) - y(s.scores[i]);
    
    // Нам важен общий тренд. Если обе стороны показывают рост (вверх), или обе падение.
    // Если это пик (^) - leftDy < 0, rightDy > 0.
    // Если это яма (v) - leftDy > 0, rightDy < 0.
    const isPeak = leftDy < -2 && rightDy > 2;
    const isValley = leftDy > 2 && rightDy < -2;

    // 2. Размер текста (для 18px шрифта)
    const textLen = String(top.v).length; // ~11px на символ для 18px
    const shiftAmount = textLen / 2; // половина текста + отступ

    let xOffset = 0;
    let anchor = 'middle';
    let yOffset = -12;

    if (isPeak) {
      // Пик: оставляем по центру, поднимаем выше
      xOffset = 0;
      anchor = 'middle';
      yOffset = -12;
    } else if (isValley) {
      // Яма: по центру, опускаем ниже
      xOffset = 0;
      anchor = 'middle';
      yOffset = 22;
    } else {
      // Монотонный участок (или одна из ветвей пика)
      // Определяем общее направление движения линии
      const slope = (leftDy + rightDy) / 2;
      
      if (slope < -1) {
        // Линия идет вверх (Y уменьшается) -> сдвигаем влево
        xOffset = -shiftAmount;
        anchor = 'end';
      } else if (slope > 1) {
        // Линия идет вниз (Y увеличивается) -> сдвигаем вправо
        xOffset = shiftAmount;
        anchor = 'start';
      }
      
      // Чем круче наклон, тем выше поднимаем текст, чтобы он не перекрывал линию
      const absSlope = Math.abs(slope);
      yOffset =  -6 - Math.min(15, absSlope * 8);
    }

    return {
      x: g.x + xOffset,
      y: g.y + yOffset,
      v: top.v,
      team: top.team,
      idx: top.idx,
      color: top.color,
      anchor
    };
  });
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="chart" role="img" aria-label={t('chartTitle')}>
      {/* Сетка */}
      {ticks.map((v) => (
        <g key={v}>
          <line x1={pad.left} x2={W - pad.right} y1={y(v)} y2={y(v)} className="chart-grid" />
          <text x={pad.left - 8} y={y(v) + 4} textAnchor="end" className="chart-tick">{v}</text>
        </g>
      ))}
      {/* Ось X */}
      {turns.map((n, i) => (
        <text key={n} x={x(i)} y={H - 14} textAnchor="middle" className="chart-tick">{n}</text>
      ))}
      <text x={(pad.left + W - pad.right) / 2} y={H - 10} textAnchor="middle" className="chart-tick">
        {t('turnAxis')}
      </text>
      {/* Линии и точки */}
      {series.map((s, idx) => {
        const color = STARTUP_COLORS[idx % STARTUP_COLORS.length];
        const strong = !highlight || s.team === highlight;
        const points = s.scores.map((v, i) => `${x(i)},${y(v)}`).join(' ');
        const last = s.scores.length - 1;
        return (
          <g key={s.team} opacity={strong ? 1 : 0.35}>
            <polyline points={points} fill="none" stroke={color}
              strokeWidth={strong && highlight ? 5 : 3.5} strokeLinejoin="round" strokeLinecap="round" />
            {s.scores.map((v, i) => (
              <g key={i}>
                <circle cx={x(i)} cy={y(v)} r="3" fill={color} />
              </g>
            ))}
            {/* Конечная точка + подпись команды */}
            <circle cx={x(last)} cy={y(s.scores[last])} r="5.5" fill={color} />
            <text x={x(last) + 12} y={labelY[s.team] + 5} className="chart-label" fill={color}>
              {s.team.length > 14 ? `${s.team.slice(0, 13)}…` : s.team}
            </text>
          </g>
        );
      })}

      {/* Подписи значений (разведённые) */}
      {placed.map((p) => (
        <g key={`${p.team}-${p.idx}`}>
         <text 
            x={p.x} 
            y={p.y} 
            textAnchor={p.anchor}
            fontSize="18px" 
            fontWeight="600" 
            fill={p.color}
            stroke="var(--bg, #1a1a1a)" 
            strokeWidth="3" 
            paintOrder="stroke"
          >
            {p.v}
          </text>
        </g>
      ))}
    </svg>
  );
}