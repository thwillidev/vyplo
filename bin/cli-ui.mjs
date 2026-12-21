/**
 * Vyplo CLI UI - OpenClaw-Inspired Emerald & Vylolo Terminal Design System
 *
 * Pure Node.js ESM built-ins only (zero runtime npm dependencies).
 * Respects NO_COLOR, TERM=dumb, and non-TTY stdout (zero stray ANSI or \r in pipes/CI/tests).
 * Zero emojis and zero em-dashes: crisp Unicode box-drawing, block letters, and Vylolo Axolotl art.
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DEFAULT_PKG_ROOT = path.resolve(__dirname, '..');

let _cachedVersion = null;

/**
 * Returns true when ANSI truecolor output is allowed.
 * Strictly honors NO_COLOR and TERM=dumb.
 */
export function isColorEnabled() {
  if (process.env.NO_COLOR !== undefined && process.env.NO_COLOR !== '') return false;
  if (process.env.TERM === 'dumb') return false;
  if (process.env.FORCE_COLOR !== undefined && process.env.FORCE_COLOR !== '0' && process.env.FORCE_COLOR !== '') {
    return true;
  }
  return Boolean(process.stdout.isTTY);
}

/**
 * Returns true ONLY when stdout is a live interactive terminal supporting \r redraws.
 * Never activates animated spinners in pipes, tests, CI logs, NO_COLOR, or TERM=dumb.
 */
export function isInteractiveTTY() {
  if (process.env.NO_COLOR !== undefined && process.env.NO_COLOR !== '') return false;
  if (process.env.TERM === 'dumb') return false;
  return Boolean(process.stdout.isTTY);
}

const ANSI_CODES = {
  reset: '\x1b[0m',
  bold: '\x1b[1m',
  dim: '\x1b[2m',
  emerald: '\x1b[38;2;16;185;129m',
  mint: '\x1b[38;2;52;211;153m',
  mintLight: '\x1b[38;2;110;231;183m',
  deepEmerald: '\x1b[38;2;5;150;105m',
  amber: '\x1b[38;2;245;158;11m',
  red: '\x1b[38;2;239;68;68m',
  slate: '\x1b[38;2;100;116;139m',
  muted: '\x1b[38;2;148;163;184m',
};

function wrap(code, str) {
  const text = String(str ?? '');
  if (!isColorEnabled() || !text) return text;
  return `${code}${text}${ANSI_CODES.reset}`;
}

export const ansi = new Proxy(ANSI_CODES, {
  get(target, prop) {
    if (typeof prop === 'string' && Object.prototype.hasOwnProperty.call(target, prop)) {
      return isColorEnabled() ? target[prop] : '';
    }
    return '';
  },
});

export const c = {
  emerald: (s) => wrap(ANSI_CODES.emerald, s),
  mint: (s) => wrap(ANSI_CODES.mint, s),
  mintLight: (s) => wrap(ANSI_CODES.mintLight, s),
  deepEmerald: (s) => wrap(ANSI_CODES.deepEmerald, s),
  amber: (s) => wrap(ANSI_CODES.amber, s),
  red: (s) => wrap(ANSI_CODES.red, s),
  slate: (s) => wrap(ANSI_CODES.slate, s),
  muted: (s) => wrap(ANSI_CODES.muted, s),
  bold: (s) => wrap(ANSI_CODES.bold, s),
  dim: (s) => wrap(ANSI_CODES.dim, s),
  title: (s) => wrap(`${ANSI_CODES.bold}${ANSI_CODES.emerald}`, s),
  accent: (s) => wrap(`${ANSI_CODES.bold}${ANSI_CODES.mint}`, s),
};

const ANSI_STRIP_RE = /\x1b\[[0-9;]*m/g;

export function stripAnsi(str) {
  return String(str ?? '').replace(ANSI_STRIP_RE, '');
}

export function visibleLength(str) {
  return Array.from(stripAnsi(str)).length;
}

export function getCliVersion(pkgRoot = DEFAULT_PKG_ROOT) {
  if (_cachedVersion && pkgRoot === DEFAULT_PKG_ROOT) return _cachedVersion;
  try {
    const raw = fs.readFileSync(path.join(pkgRoot, 'package.json'), 'utf8');
    const pkg = JSON.parse(raw);
    const ver = String(pkg.version || '0.0.0').trim();
    if (pkgRoot === DEFAULT_PKG_ROOT) _cachedVersion = ver;
    return ver;
  } catch {
    return '0.0.0';
  }
}

// ============================================================================
// Vylolo Axolotl Mini Badges & Animation Frames (Zero Emojis)
// ============================================================================

export const VYLOLO_IDLE = '=(◕‿◕)=';
export const VYLOLO_HAPPY = '=(^‿^)=';
export const VYLOLO_SAD = '=(•_•)=';
export const VYLOLO_MINI_FRAMES = [
  '~(◕‿◕)~',
  '=(◕‿◕)=',
  '~(•‿•)~',
  '=(^‿^)=',
];

function styleMiniVylolo(face = VYLOLO_IDLE) {
  const s = String(face || VYLOLO_IDLE);
  if (!isColorEnabled() || s.length < 5) return s;
  const leftGill = s.slice(0, 1);
  const rightGill = s.slice(-1);
  const head = s.slice(1, -1);
  return `${ANSI_CODES.mint}${leftGill}${ANSI_CODES.reset}${ANSI_CODES.bold}${head}${ANSI_CODES.reset}${ANSI_CODES.mint}${rightGill}${ANSI_CODES.reset}`;
}

// ============================================================================
// Big Iconic VYPLO + Vylolo Axolotl Banner (<= 74 columns)
// ============================================================================

const VYPLO_WORDMARK_ROWS = [
  '██   ██  ██   ██  ██████   ██       █████ ',
  '██   ██   ██ ██   ██   ██  ██      ██   ██',
  '██   ██    ███    ██████   ██      ██   ██',
  ' ██ ██     ███    ██       ██      ██   ██',
  '  ███      ███    ██       ██████   █████ ',
];

const VYPLO_ROW_COLORS = [
  ANSI_CODES.mintLight,
  ANSI_CODES.mint,
  ANSI_CODES.emerald,
  ANSI_CODES.emerald,
  ANSI_CODES.deepEmerald,
];

function styleVyloloArtRow(rowIdx) {
  const g1 = ANSI_CODES.mint;
  const g2 = ANSI_CODES.emerald;
  const hd = ANSI_CODES.bold;
  const sm = ANSI_CODES.mint;
  const r = ANSI_CODES.reset;

  if (!isColorEnabled()) {
    switch (rowIdx) {
      case 0: return '     ╭───────╮     ';
      case 1: return ' ╲══╭╯       ╰╮══╱ ';
      case 2: return '════(  ● ‿ ●  )════';
      case 3: return ' ╱══╰╮       ╭╯══╲ ';
      default: return '     ╰─┬───┬─╯     ';
    }
  }

  switch (rowIdx) {
    case 0:
      return `     ${hd}╭───────╮${r}     `;
    case 1:
      return ` ${g1}╲══${r}${hd}╭╯       ╰╮${r}${g1}══╱${r} `;
    case 2:
      return `${g2}════${r}${hd}(  ● ${r}${sm}‿${r}${hd} ●  )${r}${g2}════${r}`;
    case 3:
      return ` ${g1}╱══${r}${hd}╰╮       ╭╯${r}${g1}══╲${r} `;
    default:
      return `     ${hd}╰─┬───┬─╯${r}     `;
  }
}

/**
 * Renders the iconic Emerald block-letter VYPLO banner beside Vylolo the Axolotl.
 * Strictly <= 74 columns wide, zero emojis, zero em-dashes.
 */
export function renderBanner(version = getCliVersion(), subtitle = '') {
  const ver = String(version || getCliVersion()).replace(/^v/i, '');
  const tag = String(subtitle || '0 deps · <5ms edge boot · Total frontend freedom').trim();

  const statusLine = `  ${styleMiniVylolo(VYLOLO_IDLE)}  ${c.title(`Vyplo v${ver}`)} ${c.slate('·')} ${c.muted(tag)}`;

  const artLines = VYPLO_WORDMARK_ROWS.map((wordRow, idx) => {
    const coloredWord = wrap(`${ANSI_CODES.bold}${VYPLO_ROW_COLORS[idx]}`, wordRow);
    const coloredMascot = styleVyloloArtRow(idx);
    return `  ${coloredWord}   ${coloredMascot}`;
  });

  return ['', statusLine, '', ...artLines, ''].join('\n');
}

export function printBanner(version = getCliVersion(), subtitle = '') {
  console.log(renderBanner(version, subtitle));
}

// ============================================================================
// OpenClaw-Style Vertical Rail & Framed Cards
// ============================================================================

const RAIL_BAR = () => c.slate('│');
const RAIL_TOP = () => c.slate('┌');
const RAIL_TEE = () => c.slate('├');
const RAIL_END = () => c.slate('└');

export function intro(title, meta = '') {
  const suffix = meta ? `  ${c.dim(meta)}` : '';
  console.log(`${RAIL_TOP()}  ${c.title(`◆ ${title}`)}${suffix}`);
}

export function step(title, meta = '') {
  const suffix = meta ? `  ${c.dim(meta)}` : '';
  console.log(RAIL_BAR());
  console.log(`${c.accent('◇')}  ${c.bold(title)}${suffix}`);
}

export function rail(line = '') {
  if (!line) {
    console.log(RAIL_BAR());
    return;
  }
  console.log(`${RAIL_BAR()}  ${line}`);
}

export function ok(msg) {
  console.log(`${RAIL_BAR()}  ${c.emerald('✓')} ${msg}`);
}

export function warn(msg) {
  console.log(`${RAIL_BAR()}  ${c.amber('!')} ${msg}`);
}

export function err(msg) {
  console.log(`${RAIL_BAR()}  ${c.red('×')} ${msg}`);
}

export function info(msg) {
  console.log(`${RAIL_BAR()}  ${c.mint('·')} ${msg}`);
}

export function promptLabel(label, defaultHint = '') {
  const hint = defaultHint ? ` ${c.mint(`(${defaultHint})`)}` : '';
  return `${RAIL_BAR()}  ${c.dim(label)}${hint}: `;
}

/**
 * Renders a sleek Slate-bordered note card on the OpenClaw vertical rail.
 * Never truncates or splits lines so paths/URLs and automated assertions stay 100% intact.
 */
export function noteBox(title, lines = [], { onRail = true, minWidth = 60 } = {}) {
  const safeTitle = String(title || '').trim();
  const safeLines = (Array.isArray(lines) ? lines : [lines]).map((l) => String(l ?? ''));

  const titleVisibleLen = visibleLength(safeTitle);
  let contentMax = Math.max(minWidth - 4, titleVisibleLen + 4);
  for (const line of safeLines) {
    const len = visibleLength(line);
    if (len > contentMax) contentMax = len;
  }

  const innerWidth = contentMax + 2; // 1 space padding left & right inside box
  const topDashCount = Math.max(2, innerWidth - titleVisibleLen - 3);
  const topBorder = safeTitle
    ? `${c.slate('┌─')} ${c.accent(safeTitle)} ${c.slate(`${'─'.repeat(topDashCount)}┐`)}`
    : c.slate(`┌${'─'.repeat(innerWidth)}┐`);
  const bottomBorder = c.slate(`└${'─'.repeat(innerWidth)}┘`);

  const topPrefix = onRail ? `${RAIL_TEE()}  ` : '  ';
  const bodyPrefix = onRail ? `${RAIL_BAR()}  ` : '  ';

  if (onRail) console.log(RAIL_BAR());
  console.log(`${topPrefix}${topBorder}`);

  for (const line of safeLines) {
    const pad = Math.max(0, contentMax - visibleLength(line));
    console.log(`${bodyPrefix}${c.slate('│')} ${line}${' '.repeat(pad)} ${c.slate('│')}`);
  }

  console.log(`${bodyPrefix}${bottomBorder}`);
}

export function outro(msg) {
  console.log(RAIL_BAR());
  console.log(`${RAIL_END()}  ${c.title(`◆ ${msg}`)}  ${styleMiniVylolo(VYLOLO_HAPPY)}`);
  console.log('');
}

export function outroWarn(msg) {
  console.log(RAIL_BAR());
  console.log(`${RAIL_END()}  ${c.amber(`! ${msg}`)}  ${styleMiniVylolo(VYLOLO_IDLE)}`);
  console.log('');
}

export function outroFail(msg) {
  console.log(RAIL_BAR());
  console.log(`${RAIL_END()}  ${c.red(`× ${msg}`)}  ${styleMiniVylolo(VYLOLO_SAD)}`);
  console.log('');
}

// ============================================================================
// Progress Bar & Interactive Vylolo TTY Spinner
// ============================================================================

/**
 * Renders an Emerald block progress bar paired with an expressive mini Vylolo face.
 * Example: ~(◕‿◕)~  [████████████░░░░] 75%  Auditing URLs
 */
export function renderProgressBar(current, total, label = '', { width = 16, frameIndex = null } = {}) {
  const safeTotal = Math.max(1, Number(total) || 1);
  const clamped = Math.max(0, Math.min(safeTotal, Number(current) || 0));
  const pct = Math.round((clamped / safeTotal) * 100);
  const filled = Math.round((clamped / safeTotal) * width);
  const empty = Math.max(0, width - filled);

  const bar = `${c.slate('[')}${c.emerald('█'.repeat(filled))}${c.slate('░'.repeat(empty))}${c.slate(']')}`;
  const pctStr = c.mint(`${String(pct).padStart(3, ' ')}%`);

  let face = VYLOLO_IDLE;
  if (pct >= 100) {
    face = VYLOLO_HAPPY;
  } else {
    const idx = frameIndex !== null ? Math.abs(Number(frameIndex)) : clamped;
    face = idx % 2 === 0 ? '~(◕‿◕)~' : '=(◕‿◕)=';
  }

  const suffix = label ? `  ${c.dim(label)}` : '';
  return `${styleMiniVylolo(face)}  ${bar} ${pctStr}${suffix}`;
}

/**
 * Creates a safe live TTY spinner with animated Vylolo faces and optional progress bar.
 * Automatically degrades cleanly on non-TTY / NO_COLOR / TERM=dumb (zero timers, zero \r).
 * Timer is always unref()'d so it can never hang Node.js process exit.
 */
export function createSpinner(initialLabel = 'Working...', { onRail = true } = {}) {
  let label = String(initialLabel || 'Working...');
  let pct = null;
  let frame = 0;
  let timer = null;
  let active = false;
  const tty = isInteractiveTTY();

  function renderFrame() {
    if (!tty || !active) return;
    const prefix = onRail ? `${RAIL_BAR()}  ` : '  ';
    let body;
    if (pct !== null) {
      body = renderProgressBar(pct, 100, label, { width: 14, frameIndex: frame });
    } else {
      const face = styleMiniVylolo(VYLOLO_MINI_FRAMES[frame % VYLOLO_MINI_FRAMES.length]);
      body = `${face}  ${c.muted(label)}`;
    }
    const maxCols = Math.max(40, (process.stdout.columns || 80) - 2);
    const plainPrefix = stripAnsi(prefix);
    const plainBody = stripAnsi(body);
    const totalCols = Array.from(plainPrefix).length + Array.from(plainBody).length;
    const output =
      totalCols > maxCols
        ? `${prefix}${c.muted(Array.from(plainBody).slice(0, Math.max(8, maxCols - Array.from(plainPrefix).length - 1)).join(''))}...`
        : `${prefix}${body}`;
    process.stdout.write(`\r\x1b[2K${output}`);
  }

  function clearLine() {
    if (tty) {
      process.stdout.write('\r\x1b[2K');
    }
  }

  function start() {
    if (!tty || active) return api;
    active = true;
    renderFrame();
    timer = setInterval(() => {
      frame += 1;
      renderFrame();
    }, 140);
    if (typeof timer.unref === 'function') timer.unref();
    return api;
  }

  function stop() {
    if (timer) {
      clearInterval(timer);
      timer = null;
    }
    if (active) {
      active = false;
      clearLine();
    }
    return api;
  }

  const api = {
    start,
    stop,
    update(newLabel) {
      if (newLabel !== undefined) label = String(newLabel);
      if (active) renderFrame();
      return api;
    },
    setProgress(percent, extraLabel) {
      const n = Number(percent);
      pct = Number.isFinite(n) ? Math.max(0, Math.min(100, Math.round(n))) : null;
      if (extraLabel !== undefined) label = String(extraLabel);
      if (active) renderFrame();
      return api;
    },
    succeed(msg) {
      stop();
      const text = msg !== undefined ? String(msg) : label;
      if (onRail) ok(text);
      else console.log(`  ${c.emerald('✓')} ${text}`);
      return api;
    },
    warn(msg) {
      stop();
      const text = msg !== undefined ? String(msg) : label;
      if (onRail) warn(text);
      else console.log(`  ${c.amber('!')} ${text}`);
      return api;
    },
    fail(msg) {
      stop();
      const text = msg !== undefined ? String(msg) : label;
      if (onRail) err(text);
      else console.log(`  ${c.red('×')} ${text}`);
      return api;
    },
  };

  return start();
}

/**
 * Multi-stage progress reporter styled on the Vyplo rail with Vylolo progress bar.
 * Compatible with runWordPressSqlImportInDir({ onProgress(stage, done, total, extra) }).
 */
export function createRailProgressReporter() {
  const tty = isInteractiveTTY();
  let lastWriteMs = 0;
  let lastStage = '';
  let frame = 0;
  let wroteLine = false;

  const stageWeight = {
    parse: [0, 15],
    media: [15, 50],
    content: [50, 90],
    relations: [90, 100],
  };

  function labelFor(stage, done, total, extra) {
    if (stage === 'parse') return `Parsing SQL dump${extra ? ` (${extra})` : ''}...`;
    if (stage === 'media') return `Importing media ${done}/${total}`;
    if (stage === 'content') return `Importing posts & pages ${done}/${total}`;
    if (stage === 'relations') return 'Linking categories, tags & menus...';
    return `${stage} ${done}/${total}`;
  }

  return {
    update(stage, done, total, extra) {
      if (!tty) return;
      const now = Date.now();
      const isFinal = total > 0 && done >= total;
      if (stage === lastStage && !isFinal && now - lastWriteMs < 100) return;
      lastWriteMs = now;
      lastStage = stage;
      frame += 1;

      const [startPct, endPct] = stageWeight[stage] || [0, 100];
      const frac = total > 0 ? Math.max(0, Math.min(1, done / total)) : 0.5;
      const pct = Math.round(startPct + (endPct - startPct) * frac);
      const line = `${RAIL_BAR()}  ${renderProgressBar(pct, 100, labelFor(stage, done, total, extra), { width: 16, frameIndex: frame })}`;
      process.stdout.write(`\r\x1b[2K${line}`);
      wroteLine = true;
    },
    done() {
      if (tty && wroteLine) {
        process.stdout.write('\r\x1b[2K');
        wroteLine = false;
      }
    },
  };
}
