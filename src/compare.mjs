import { compareName, fmtCount, fmtDuration, fmtPct, fmtPctOption } from './util.mjs';

export function compareProfiles(current, baseline, options = {}) {
  const tolerancePp = options.tolerancePp ?? 3;
  const minSharePct = options.minSharePct ?? 0.5;
  const maxTotalIncreasePct = options.maxTotalIncreasePct ?? 25;

  const index = (analysis) => {
    const map = new Map();
    for (const frame of analysis.frames) map.set(frame.name, frame);
    return map;
  };
  const currentFrames = index(current);
  const baselineFrames = index(baseline);
  const names = new Set([...currentFrames.keys(), ...baselineFrames.keys()]);

  const movers = [];
  for (const name of names) {
    const now = currentFrames.get(name);
    const before = baselineFrames.get(name);
    const currentPct = now ? now.sharePct : 0;
    const baselinePct = before ? before.sharePct : 0;
    movers.push({
      name,
      site: (now && now.site && now.site.label) || (before && before.site && before.site.label) || null,
      currentPct,
      baselinePct,
      deltaPp: currentPct - baselinePct,
      currentSelf: now ? now.self : 0,
      baselineSelf: before ? before.self : 0,
      kind: (now && now.kind) || (before && before.kind) || 'unknown',
    });
  }
  movers.sort((a, b) => b.deltaPp - a.deltaPp || compareName(a.name, b.name));

  const regressions = movers.filter(
    (mover) => mover.deltaPp > 0 && mover.deltaPp >= tolerancePp && mover.currentPct >= minSharePct,
  );
  const improvements = movers
    .filter((mover) => mover.deltaPp < 0 && mover.deltaPp <= -tolerancePp && mover.baselinePct >= minSharePct)
    .sort((a, b) => a.deltaPp - b.deltaPp);

  const baselineCritical = new Set(baseline.critical.map((frame) => frame.name));
  const newCritical = current.critical
    .filter((frame) => !baselineCritical.has(frame.name))
    .map((frame) => ({
      name: frame.name,
      site: frame.site ? frame.site.label : null,
      selfPct: frame.sharePct,
    }));

  const sameUnit = current.unit === baseline.unit;
  const totalDeltaPct = sameUnit && baseline.total > 0 ? ((current.total - baseline.total) / baseline.total) * 100 : null;
  const totalRegression = sameUnit && maxTotalIncreasePct > 0 && totalDeltaPct !== null && totalDeltaPct > maxTotalIncreasePct;

  return {
    ok: regressions.length === 0 && !totalRegression,
    criticalPct: current.criticalPct,
    tolerancePp,
    minSharePct,
    maxTotalIncreasePct,
    regressions,
    improvements,
    newCritical,
    movers,
    sameUnit,
    totalDeltaPct,
    totalRegression,
    current: {
      total: current.total,
      unit: current.unit,
      frameCount: current.frameCount,
      criticalTimePct: current.criticalTimePct,
      criticalFrames: current.critical.length,
      knuthFramePct: current.knuthFramePct,
    },
    baseline: {
      total: baseline.total,
      unit: baseline.unit,
      frameCount: baseline.frameCount,
      criticalTimePct: baseline.criticalTimePct,
      criticalFrames: baseline.critical.length,
      knuthFramePct: baseline.knuthFramePct,
    },
  };
}

export function formatDiff(diff, options = {}) {
  const color = options.color === true;
  const paint = (code, text) => (color ? `\x1b[${code}m${text}\x1b[0m` : text);
  const bold = (text) => paint('1', text);
  const dim = (text) => paint('2', text);
  const green = (text) => paint('32', text);
  const red = (text) => paint('31', text);

  const lines = [];
  const pad = (text, width) => String(text).padEnd(width);
  const padStart = (text, width) => String(text).padStart(width);

  lines.push(`${bold('knuth-eye check')}${dim(`  -  the critical ${fmtPctOption(diff.criticalPct)}% now vs a baseline`)}`);
  lines.push('');
  const timeLabel = (analysis) => (analysis.unit === 'ms' ? fmtDuration(analysis.total, 'ms') : `${fmtCount(analysis.total)} samples`);
  const criticalSummary = (analysis) => {
    const count = analysis.criticalFrames;
    return `critical ${fmtCount(count)} frame${count === 1 ? '' : 's'} carr${count === 1 ? 'ies' : 'y'} ${fmtPct(analysis.criticalTimePct)}`;
  };
  lines.push(
    `${dim(pad('current', 9))}${padStart(timeLabel(diff.current), 12)}  ${fmtCount(diff.current.frameCount)} code frames  -  ${criticalSummary(diff.current)}`,
  );
  lines.push(
    `${dim(pad('baseline', 9))}${padStart(timeLabel(diff.baseline), 12)}  ${fmtCount(diff.baseline.frameCount)} code frames  -  ${criticalSummary(diff.baseline)}`,
  );
  lines.push('');

  const moverRow = (mover) => {
    const delta = `${mover.deltaPp >= 0 ? '+' : ''}${mover.deltaPp.toFixed(2)}pp`;
    const share = `${fmtPct(mover.currentPct)} <- ${fmtPct(mover.baselinePct)}`;
    const name = mover.name.length > 30 ? `${mover.name.slice(0, 27)}...` : mover.name;
    const site = mover.site ? (mover.site.length > 30 ? `${mover.site.slice(0, 27)}...` : mover.site) : '-';
    return `${padStart(delta, 9)}  ${padStart(share, 19)}  ${pad(name, 30)}  ${site}`;
  };

  if (diff.regressions.length) {
    lines.push(bold(red(`REGRESSIONS  share gained ${diff.tolerancePp.toFixed(2)}pp or more, now at least ${diff.minSharePct.toFixed(2)}%`)));
    lines.push('');
    for (const mover of diff.regressions.slice(0, 15)) lines.push(`  ${moverRow(mover)}`);
    if (diff.regressions.length > 15) lines.push(dim(`  ... ${diff.regressions.length - 15} more in --json`));
    lines.push('');
  }

  if (diff.improvements.length) {
    lines.push(bold(green(`IMPROVEMENTS  share dropped by ${diff.tolerancePp.toFixed(2)}pp or more`)));
    lines.push('');
    for (const mover of diff.improvements.slice(0, 10)) lines.push(`  ${moverRow(mover)}`);
    if (diff.improvements.length > 10) lines.push(dim(`  ... ${diff.improvements.length - 10} more in --json`));
    lines.push('');
  }

  if (diff.newCritical.length) {
    lines.push(bold(`NEW IN THE CRITICAL ${fmtPctOption(diff.criticalPct)}%  frames that were not critical in the baseline`));
    lines.push('');
    for (const frame of diff.newCritical.slice(0, 10)) {
      lines.push(`  ${fmtPct(frame.selfPct)}  ${frame.name}${frame.site ? dim(`  ${frame.site}`) : ''}`);
    }
    if (diff.newCritical.length > 10) lines.push(dim(`  ... ${diff.newCritical.length - 10} more in --json`));
    lines.push('');
  }

  if (!diff.regressions.length && !diff.improvements.length) {
    lines.push(dim(`no frame moved by ${diff.tolerancePp.toFixed(2)}pp or more`));
    lines.push('');
  }

  if (diff.totalDeltaPct === null) {
    lines.push(`${dim('total')}     cannot compare totals: the two profiles use different units (${diff.current.unit} vs ${diff.baseline.unit})`);
  } else {
    const sign = diff.totalDeltaPct >= 0 ? '+' : '';
    const label = `${sign}${diff.totalDeltaPct.toFixed(2)}% code time (${timeLabel(diff.current)} vs ${timeLabel(diff.baseline)})`;
    lines.push(`${dim('total')}     ${diff.totalRegression ? red(label) : label}${diff.maxTotalIncreasePct > 0 ? dim(`  (limit +${diff.maxTotalIncreasePct}%`) + (diff.totalRegression ? red(' - over') : dim(' - ok')) + dim(')') : ''}`);
  }

  lines.push('');
  if (diff.ok) {
    const totalPart = diff.maxTotalIncreasePct > 0 ? `, and total code time is within +${diff.maxTotalIncreasePct}%` : '';
    lines.push(bold(green(`PASS  no frame gained ${diff.tolerancePp.toFixed(2)}pp or more${totalPart}`)));
  } else {
    const reasons = [];
    if (diff.regressions.length) reasons.push(`${diff.regressions.length} frame${diff.regressions.length === 1 ? '' : 's'} got hotter`);
    if (diff.totalRegression) reasons.push(`total code time grew by ${diff.totalDeltaPct.toFixed(1)}%`);
    lines.push(bold(red(`FAIL  ${reasons.join(' and ')}`)));
    lines.push(dim('  compare the regression rows above; re-run with --json to feed a dashboard'));
  }
  return lines.join('\n');
}
