/**
 * @file heuristics.ts
 *
 * @version 1.0.1
 * @author Wake Contributors
 * @license MIT
 *
 * @summary Deterministic cognitive state machine, Levenshtein matcher, and AST delta estimator.
 *
 * @description
 * Evaluates sliding-window typing cadence, behavioral entropy ratio, thrash loops, flow shield
 * engagement thresholds, and 12-bar seismograph amplitudes as a zero-dependency TypeScript engine.
 *
 * @since 12/12/2026
 * @updated 12/12/2026
 */
// ---------- IMPORTS
import type {
  AstDeltaResult,
  CognitiveState,
  HeuristicConfig,
  IngestEventInput,
  PulseSnapshot
} from '@/types/wake';

// ---------- CONSTANTS
const MAX_RECENT_EVENTS = 2048;
const MIN_INTERVAL_MS = 200;
const MAX_INTERVAL_MS = 4000;
const CADENCE_EMA_ALPHA = 0.25;
const UNDO_LINE_SPAN = 15;
const MIN_FILE_SWITCHES_FOR_THRASH = 8;
const MIN_UNDOS_FOR_THRASH = 4;
const MIN_FAILED_CMDS_FOR_THRASH = 4;
const MAX_CMD_LEVENSHTEIN = 6;
const BAR_COUNT = 12;

const DECLARATION_PATTERNS: RegExp[] = [
  /^(?:export\s+)?(?:async\s+)?function\s+([A-Za-z_$][A-Za-z0-9_$]*)/,
  /^(?:export\s+)?class\s+([A-Za-z_$][A-Za-z0-9_$]*)/,
  /^(?:export\s+)?const\s+([A-Za-z_$][A-Za-z0-9_$]*)\s*=/,
  /^(?:pub\s+)?(?:async\s+)?fn\s+([A-Za-z_][A-Za-z0-9_]*)/,
  /^(?:async\s+)?def\s+([A-Za-z_][A-Za-z0-9_]*)/
];

// ---------- TYPES
interface CommandMeta {
  command: string;
  exitCode: number;
}

interface ThrashDetection {
  reason: string;
  filePath: string | null;
  lineStart: number | null;
  lineEnd: number | null;
}

/**
 * Represents the stateful cognitive evaluator exposing push, evaluate, and config methods.
 */
export interface CognitiveEngine {
  pushEvents: (events: IngestEventInput[]) => void;
  evaluate: (nowTs: number) => PulseSnapshot;
  updateConfig: (nextConfig: HeuristicConfig) => void;
}

// ---------- HELPER FUNCTIONS
function parseCommandMeta(metaJson: string | null): CommandMeta | null {
  if (!metaJson) return null;
  try {
    const parsed = JSON.parse(metaJson) as { command?: unknown; exitCode?: unknown };
    if (typeof parsed.command !== 'string' || typeof parsed.exitCode !== 'number') return null;
    return { command: parsed.command.trim(), exitCode: parsed.exitCode };
  } catch {
    return null;
  }
}

function stripCommentsAndWhitespace(source: string): string[] {
  const lines = source.replace(/\/\*[\s\S]*?\*\//g, ' ').split(/\r?\n/);
  const tokens: string[] = [];
  for (const line of lines) {
    const trimmed = line
      .replace(/\/\/.*$/, '')
      .replace(/#.*$/, '')
      .trim();
    if (!trimmed) continue;
    for (const part of trimmed.split(/\s+/)) {
      if (part) tokens.push(part);
    }
  }
  return tokens;
}

function detectThrashLoop(events: IngestEventInput[]): ThrashDetection | null {
  const focusFiles: string[] = [];
  const astByFile = new Map<string, number>();
  const undosByFile = new Map<string, number[]>();
  const cmdResults: CommandMeta[] = [];

  for (const ev of events) {
    if (ev.kind === 'FOCUS' && ev.filePath) {
      if (focusFiles[focusFiles.length - 1] !== ev.filePath) focusFiles.push(ev.filePath);
    } else if (ev.kind === 'EDIT' && ev.filePath) {
      astByFile.set(ev.filePath, (astByFile.get(ev.filePath) ?? 0) + ev.astDeltaScore);
    } else if (ev.kind === 'UNDO' && ev.filePath && ev.lineStart !== null) {
      const list = undosByFile.get(ev.filePath) ?? [];
      list.push(ev.lineStart);
      undosByFile.set(ev.filePath, list);
    } else if (ev.kind === 'CMD_END') {
      const cmd = parseCommandMeta(ev.metaJson);
      if (cmd) cmdResults.push(cmd);
    }
  }

  // ---------- FILE BOUNCE CHECK
  if (focusFiles.length > MIN_FILE_SWITCHES_FOR_THRASH) {
    const tail = focusFiles.slice(-(MIN_FILE_SWITCHES_FOR_THRASH + 1));
    const uniqueFiles = new Set(tail);
    if (uniqueFiles.size >= 2 && uniqueFiles.size <= 3) {
      let netAst = 0;
      for (const fp of uniqueFiles) netAst += astByFile.get(fp) ?? 0;
      if (netAst <= 0.001) {
        return {
          reason: 'Repeated file switching with zero net AST structural change',
          filePath: tail[tail.length - 1] ?? null,
          lineStart: 1,
          lineEnd: 1
        };
      }
    }
  }

  // ---------- UNDO OSCILLATION CHECK
  for (const [filePath, lines] of undosByFile.entries()) {
    if (lines.length < MIN_UNDOS_FOR_THRASH) continue;
    const sorted = [...lines].sort((a, b) => a - b);
    for (let i = 0; i <= sorted.length - MIN_UNDOS_FOR_THRASH; i += 1) {
      const startLine = sorted[i];
      const endLine = sorted[i + MIN_UNDOS_FOR_THRASH - 1];
      if (
        startLine !== undefined &&
        endLine !== undefined &&
        endLine - startLine <= UNDO_LINE_SPAN
      ) {
        return {
          reason: 'Undo/redo oscillation detected inside a tight line span',
          filePath,
          lineStart: startLine,
          lineEnd: endLine
        };
      }
    }
  }

  // ---------- FAILED COMMAND STREAK
  const streak: CommandMeta[] = [];
  for (let i = cmdResults.length - 1; i >= 0; i -= 1) {
    const cmd = cmdResults[i];
    if (!cmd || cmd.exitCode === 0) break;
    const anchor = streak[0];
    if (!anchor || computeLevenshteinDistance(anchor.command, cmd.command) < MAX_CMD_LEVENSHTEIN) {
      streak.push(cmd);
    } else {
      break;
    }
  }

  if (streak.length >= MIN_FAILED_CMDS_FOR_THRASH) {
    const lastEdit = [...events].reverse().find((ev) => ev.kind === 'EDIT');
    return {
      reason: 'Consecutive failing runs of near-identical terminal commands',
      filePath: lastEdit?.filePath ?? null,
      lineStart: lastEdit?.lineStart ?? 1,
      lineEnd: lastEdit?.lineEnd ?? 1
    };
  }

  return null;
}

function clampInt(value: number, minVal: number, maxVal: number): number {
  return Math.max(minVal, Math.min(maxVal, Math.round(value)));
}

// ---------- PUBLIC METHODS
export function computeLevenshteinDistance(a: string, b: string): number {
  if (a.length === 0) return b.length;
  if (b.length === 0) return a.length;

  const prev: number[] = Array.from({ length: b.length + 1 }, (_, idx) => idx);
  const curr: number[] = Array.from({ length: b.length + 1 }, () => 0);

  for (let i = 0; i < a.length; i += 1) {
    curr[0] = i + 1;
    const chA = a[i];
    for (let j = 0; j < b.length; j += 1) {
      const cost = chA === b[j] ? 0 : 1;
      curr[j + 1] = Math.min((prev[j + 1] ?? 0) + 1, (curr[j] ?? 0) + 1, (prev[j] ?? 0) + cost);
    }
    for (let k = 0; k < prev.length; k += 1) prev[k] = curr[k] ?? 0;
  }

  return prev[b.length] ?? 0;
}

export function detectEnclosingSymbolHeuristic(
  sourceText: string,
  cursorLine: number
): { symbolName: string | null; lineStart: number | null; lineEnd: number | null } {
  const lines = sourceText.split(/\r?\n/);
  const maxIndex = Math.min(Math.max(0, cursorLine - 1), Math.max(0, lines.length - 1));

  for (let i = maxIndex; i >= 0; i -= 1) {
    const trimmed = (lines[i] ?? '').trim();
    for (const pattern of DECLARATION_PATTERNS) {
      const match = pattern.exec(trimmed);
      if (match?.[1]) {
        return { symbolName: match[1], lineStart: i + 1, lineEnd: Math.max(i + 1, cursorLine) };
      }
    }
  }

  return { symbolName: null, lineStart: null, lineEnd: null };
}

export function computeAstDeltaHeuristic(
  prevText: string,
  nextText: string,
  cursorLine: number
): AstDeltaResult {
  const prevTokens = stripCommentsAndWhitespace(prevText);
  const nextTokens = stripCommentsAndWhitespace(nextText);
  const symbol = detectEnclosingSymbolHeuristic(nextText, cursorLine);

  const isSame =
    prevTokens.length === nextTokens.length &&
    prevTokens.every((tok, idx) => tok === nextTokens[idx]);
  if (isSame) return { astDeltaScore: 0, ...symbol };

  const maxLen = Math.max(prevTokens.length, nextTokens.length, 1);
  let mismatchCount = Math.abs(prevTokens.length - nextTokens.length);
  const sharedLen = Math.min(prevTokens.length, nextTokens.length);
  for (let i = 0; i < sharedLen; i += 1) {
    if (prevTokens[i] !== nextTokens[i]) mismatchCount += 1;
  }

  return {
    astDeltaScore:
      Math.round(Math.min(10, Math.max(0.1, (mismatchCount / maxLen) * 10)) * 1000) / 1000,
    ...symbol
  };
}

export function createCognitiveEngine(initialConfig: HeuristicConfig): CognitiveEngine {
  let config = { ...initialConfig };
  const recentEvents: IngestEventInput[] = [];
  let cadenceEma = 0;
  let lastEditTs: number | null = null;
  let lastActiveTs = 0;
  let flowStartedTs: number | null = null;
  const bars: number[] = Array.from({ length: BAR_COUNT }, () => 1);

  function pushEvents(events: IngestEventInput[]): void {
    for (const event of events) {
      if (event.ts > lastActiveTs) lastActiveTs = event.ts;
      if (event.kind === 'EDIT') {
        if (lastEditTs !== null) {
          const dt = event.ts - lastEditTs;
          if (dt >= MIN_INTERVAL_MS && dt <= MAX_INTERVAL_MS) {
            const instant = 1 - (dt - MIN_INTERVAL_MS) / (MAX_INTERVAL_MS - MIN_INTERVAL_MS);
            cadenceEma = CADENCE_EMA_ALPHA * instant + (1 - CADENCE_EMA_ALPHA) * cadenceEma;
          }
        }
        lastEditTs = event.ts;
      } else if (event.kind === 'CMD_END') {
        const cmd = parseCommandMeta(event.metaJson);
        if (cmd && cmd.exitCode !== 0) flowStartedTs = null;
      }
      if (recentEvents.length >= MAX_RECENT_EVENTS) recentEvents.shift();
      recentEvents.push(event);
    }
  }

  function evaluate(nowTs: number): PulseSnapshot {
    const retentionFloor = nowTs - config.thrashWindowMs * 2;
    while (recentEvents.length > 0 && (recentEvents[0]?.ts ?? 0) < retentionFloor) {
      recentEvents.shift();
    }

    const windowEvents = recentEvents.filter((ev) => ev.ts >= nowTs - config.thrashWindowMs);
    const idleMs = lastActiveTs > 0 ? Math.max(0, nowTs - lastActiveTs) : Number.MAX_SAFE_INTEGER;
    let fileSwitches = 0;
    let undoOps = 0;
    let astDeltaSum = 0;
    let prevFocusFile: string | null = null;

    for (const ev of windowEvents) {
      if (ev.kind === 'FOCUS' && ev.filePath) {
        if (prevFocusFile !== null && prevFocusFile !== ev.filePath) fileSwitches += 1;
        prevFocusFile = ev.filePath;
      } else if (ev.kind === 'UNDO') {
        undoOps += 1;
      } else if (ev.kind === 'EDIT') {
        astDeltaSum += Math.max(0, ev.astDeltaScore);
      }
    }

    const entropyRatio = (fileSwitches + undoOps) / Math.max(1, astDeltaSum);
    const decayedCadence = idleMs > config.flowIdleReleaseMs ? 0 : cadenceEma;
    const thrash = detectThrashLoop(windowEvents);
    const isThrashing = thrash !== null;

    let state: CognitiveState = 'EXPLORING';
    if (isThrashing) {
      flowStartedTs = null;
      state = 'THRASH';
    } else if (idleMs > config.flowIdleReleaseMs) {
      flowStartedTs = null;
      state = 'IDLE';
    } else if (decayedCadence >= 0.45 && entropyRatio < 0.45) {
      if (flowStartedTs === null) flowStartedTs = nowTs;
      state = 'FLOW';
    } else {
      flowStartedTs = null;
      state = windowEvents.length === 0 ? 'IDLE' : 'EXPLORING';
    }

    const isFlowShieldActive =
      state === 'FLOW' &&
      flowStartedTs !== null &&
      nowTs - flowStartedTs >= config.flowMinDurationMs;

    let nextBar = 1;
    if (state === 'EXPLORING') nextBar = clampInt(decayedCadence * 4, 1, 5);
    else if (state === 'FLOW') nextBar = clampInt(decayedCadence * 7 + 2, 3, 9);
    else if (state === 'THRASH') nextBar = clampInt(entropyRatio * 3 + 6, 6, 10);

    bars.shift();
    bars.push(nextBar);

    return {
      state,
      cadenceScore: Math.round(decayedCadence * 100) / 100,
      entropyRatio: Math.round(entropyRatio * 100) / 100,
      isFlowShieldActive,
      isThrashing,
      thrashReason: thrash?.reason ?? null,
      thrashFilePath: thrash?.filePath ?? null,
      thrashLineStart: thrash?.lineStart ?? null,
      thrashLineEnd: thrash?.lineEnd ?? null,
      bars: [...bars],
      lastActiveTs
    };
  }

  return {
    pushEvents,
    evaluate,
    updateConfig: (nextConfig) => {
      config = { ...nextConfig };
    }
  };
}
