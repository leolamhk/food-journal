// 影食記 — 輕量 SVG 圖表

function niceCeil(v) {
  if (!(v > 0)) return 100;
  const exp = Math.pow(10, Math.floor(Math.log10(v)));
  const f = v / exp;
  let nf;
  if (f <= 1) nf = 1;
  else if (f <= 2) nf = 2;
  else if (f <= 2.5) nf = 2.5;
  else if (f <= 5) nf = 5;
  else nf = 10;
  return nf * exp;
}

function fmtTick(v) {
  if (v >= 1000) return (Math.round(v / 100) / 10) + 'k';
  return String(Math.round(v));
}

/**
 * @param {object} opts
 * @param {number} opts.days  當月日數
 * @param {number[]} opts.values  長度 = days；index 0 = 1 號；冇記錄用 0
 * @param {number} [opts.goal]  每日熱量目標
 */
export function barChartSVG({ days, values, goal = 0, width = 340, height = 176 }) {
  const padL = 30;
  const padR = 6;
  const padT = 14;
  const padB = 20;
  const plotW = width - padL - padR;
  const plotH = height - padT - padB;
  const positive = values.filter((v) => Number.isFinite(v) && v > 0);
  const maxVal = Math.max(goal || 0, 1, ...positive);
  const niceMax = niceCeil(maxVal * 1.05);
  const y = (v) => padT + plotH - (v / niceMax) * plotH;
  const colW = plotW / days;
  const barW = Math.max(3, colW * 0.62);
  const parts = [];

  for (const t of [0, niceMax / 2, niceMax]) {
    const yy = y(t);
    parts.push(`<line class="grid" x1="${padL}" y1="${yy.toFixed(1)}" x2="${width - padR}" y2="${yy.toFixed(1)}"/>`);
    parts.push(`<text class="axis-text" x="${padL - 4}" y="${(yy + 3).toFixed(1)}" text-anchor="end">${fmtTick(t)}</text>`);
  }

  for (let d = 1; d <= days; d++) {
    const v = values[d - 1] || 0;
    const cx = padL + (d - 0.5) * colW;
    parts.push(`<rect x="${(padL + (d - 1) * colW).toFixed(2)}" y="${padT}" width="${colW.toFixed(2)}" height="${plotH}" fill="transparent" data-day="${d}" style="cursor:pointer"/>`);
    if (v > 0) {
      const top = y(v);
      const h = padT + plotH - top;
      const over = goal > 0 && v > goal;
      parts.push(`<rect class="bar${over ? ' over' : ''}" x="${(cx - barW / 2).toFixed(1)}" y="${top.toFixed(1)}" width="${barW.toFixed(1)}" height="${Math.max(1.5, h).toFixed(1)}" rx="2" pointer-events="none"/>`);
    }
  }

  if (goal > 0) {
    const gy = y(goal);
    parts.push(`<line class="goal" x1="${padL}" y1="${gy.toFixed(1)}" x2="${width - padR}" y2="${gy.toFixed(1)}"/>`);
    parts.push(`<text class="goal-text" x="${width - padR}" y="${(gy - 3).toFixed(1)}" text-anchor="end">目標</text>`);
  }

  for (let d = 1; d <= days; d++) {
    if (d === 1 || d % 5 === 0) {
      const cx = padL + (d - 0.5) * colW;
      parts.push(`<text class="axis-text" x="${cx.toFixed(1)}" y="${height - 5}" text-anchor="middle">${d}</text>`);
    }
  }

  return `<svg class="barsvg" viewBox="0 0 ${width} ${height}" role="img" aria-label="每日熱量棒形圖">${parts.join('')}</svg>`;
}
