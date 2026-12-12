/**
 * @file bridge.ts
 *
 * @version 1.0.3
 * @author Wake Contributors
 * @license MIT
 *
 * @summary Batched FFI bridge with ring-buffer ingestion and native/WASM/SQLite fallback.
 *
 * @description
 * Buffers high-frequency editor events in memory, flushes batches every 250ms, and dispatches
 * computation and persistence across wake-core native bindings, WASM fallback, or node:sqlite.
 *
 * @since 12/12/2026
 * @updated 12/12/2026
 */
// ---------- IMPORTS
import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { computeAstDeltaHeuristic, createCognitiveEngine } from '@/core/heuristics';
import { createRingBuffer } from '@/core/ringBuffer';
import { scrubSecrets } from '@/core/secretScrubber';
import type { WakeLocalStore } from '@/core/sqliteFallbackStore';
import { openSqliteFallbackStore } from '@/core/sqliteFallbackStore';
import type {
  AstDeltaResult,
  BridgeBackendMode,
  BufferedTextEdit,
  CheckpointRecord,
  DecisionTrailSummary,
  HeuristicConfig,
  IngestEventInput,
  PulseSnapshot,
  ResumeTrail,
  RubberDuckDiff,
  WakeExtensionConfig
} from '@/types/wake';

// ---------- CONSTANTS
const NATIVE_DIR_NAME = 'native';
const DEFAULT_BATCH_FLUSH_MS = 250;

// ---------- TYPES
interface NativeIngestEventInput {
  sessionId: string;
  ts: number;
  kind: string;
  filePath?: string;
  symbolName?: string;
  lineStart?: number;
  lineEnd?: number;
  astDeltaScore: number;
  metaJson?: string;
}

interface NativePulseSnapshot {
  state: PulseSnapshot['state'];
  cadenceScore: number;
  entropyRatio: number;
  isFlowShieldActive: boolean;
  isThrashing: boolean;
  thrashReason?: string | null;
  thrashFilePath?: string | null;
  thrashLineStart?: number | null;
  thrashLineEnd?: number | null;
  bars: number[];
  lastActiveTs: number;
}

interface NativeResumeTrail {
  filePath: string;
  symbolName?: string | null;
  lineStart: number;
  failedCommand?: string | null;
  failedOutput?: string | null;
  clipboardSnippet?: string | null;
  lastEventTs: number;
}

interface NativeAstDeltaResult {
  astDeltaScore: number;
  symbolName?: string | null;
  lineStart?: number | null;
  lineEnd?: number | null;
}

interface NativeWakeBindings {
  initWorkspace: (workspaceUri: string, storageRoot: string, config: HeuristicConfig) => boolean;
  ingestBatch: (events: NativeIngestEventInput[]) => number;
  getPulse: (nowTs: number) => NativePulseSnapshot;
  scrubAt: (limit: number) => CheckpointRecord[];
  saveCheckpoint: (ts: number, triggerReason: string, filePath: string, content: string) => void;
  queryResumeTrail: (beforeTs: number) => NativeResumeTrail | null | undefined;
  queryCoEditCount: (filePath: string) => number;
  queryRubberDuckDiff: (
    filePath: string,
    churnedLineStart: number,
    churnedLineEnd: number
  ) => RubberDuckDiff | null | undefined;
  synthesizeDecisionTrail: () => DecisionTrailSummary;
  computeAstDelta: (
    filePath: string,
    prevText: string,
    nextText: string,
    cursorLine: number
  ) => NativeAstDeltaResult;
  scrubSecrets: (rawText: string) => string;
  pruneStorage: (nowTs: number) => void;
  shutdown: () => void;
}

interface WasmInstanceLike {
  exports: Record<string, unknown>;
}

interface WasmGlobalLike {
  instantiate: (bytes: Uint8Array) => Promise<{ instance: WasmInstanceLike }>;
}

/**
 * Represents the public runtime interface exposed by WakeBridge to extension listeners and UI.
 */
export interface WakeBridge {
  readonly backendMode: BridgeBackendMode;
  initialize: (workspaceUri: string, storageRoot?: string) => Promise<void>;
  enqueueEvent: (event: IngestEventInput) => void;
  enqueueTextEdit: (sessionId: string, edit: BufferedTextEdit) => void;
  flush: () => void;
  getPulse: (nowTs?: number) => PulseSnapshot;
  scrubAt: (limit?: number) => CheckpointRecord[];
  saveCheckpoint: (ts: number, triggerReason: string, filePath: string, content: string) => void;
  queryResumeTrail: (beforeTs: number) => ResumeTrail | null;
  queryCoEditCount: (filePath: string) => number;
  queryRubberDuckDiff: (
    filePath: string,
    churnedLineStart: number,
    churnedLineEnd: number
  ) => RubberDuckDiff | null;
  synthesizeDecisionTrail: () => DecisionTrailSummary;
  pruneStorage: (nowTs?: number) => void;
  updateConfig: (nextConfig: WakeExtensionConfig) => void;
  dispose: () => void;
}

// ---------- HELPER FUNCTIONS
function toNativeHeuristicConfig(config: WakeExtensionConfig): HeuristicConfig {
  return {
    flowMinDurationMs: config.flowMinDurationMs,
    flowIdleReleaseMs: config.flowIdleReleaseMs,
    thrashWindowMs: config.thrashWindowMs,
    storageTtlDays: Math.max(1, Math.trunc(config.storageTtlDays)),
    storageMaxMb: Math.max(16, Math.trunc(config.storageMaxMb))
  };
}

function toNativeIngestEvent(ev: IngestEventInput): NativeIngestEventInput {
  return {
    sessionId: ev.sessionId,
    ts: ev.ts,
    kind: ev.kind,
    filePath: ev.filePath ?? undefined,
    symbolName: ev.symbolName ?? undefined,
    lineStart: ev.lineStart !== null ? Math.max(0, Math.trunc(ev.lineStart)) : undefined,
    lineEnd: ev.lineEnd !== null ? Math.max(0, Math.trunc(ev.lineEnd)) : undefined,
    astDeltaScore: ev.astDeltaScore,
    metaJson: ev.metaJson ?? undefined
  };
}

function normalizeAstDelta(raw: NativeAstDeltaResult): AstDeltaResult {
  return {
    astDeltaScore: raw.astDeltaScore,
    symbolName: raw.symbolName ?? null,
    lineStart: raw.lineStart ?? null,
    lineEnd: raw.lineEnd ?? null
  };
}

function normalizePulse(raw: NativePulseSnapshot): PulseSnapshot {
  return {
    state: raw.state,
    cadenceScore: raw.cadenceScore,
    entropyRatio: raw.entropyRatio,
    isFlowShieldActive: raw.isFlowShieldActive,
    isThrashing: raw.isThrashing,
    thrashReason: raw.thrashReason ?? null,
    thrashFilePath: raw.thrashFilePath ?? null,
    thrashLineStart: raw.thrashLineStart ?? null,
    thrashLineEnd: raw.thrashLineEnd ?? null,
    bars: raw.bars,
    lastActiveTs: raw.lastActiveTs
  };
}

function normalizeResumeTrail(raw: NativeResumeTrail | null | undefined): ResumeTrail | null {
  if (!raw) return null;
  return {
    filePath: raw.filePath,
    symbolName: raw.symbolName ?? null,
    lineStart: raw.lineStart,
    failedCommand: raw.failedCommand ?? null,
    failedOutput: raw.failedOutput ?? null,
    clipboardSnippet: raw.clipboardSnippet ?? null,
    lastEventTs: raw.lastEventTs
  };
}

function listNativeAddonCandidates(nativeDir: string): string[] {
  const candidates = [
    path.join(nativeDir, `wake-core.${process.platform}-${process.arch}-msvc.node`),
    path.join(nativeDir, `wake-core.${process.platform}-${process.arch}-gnu.node`),
    path.join(nativeDir, `wake-core.${process.platform}-${process.arch}-musl.node`),
    path.join(nativeDir, `wake-core.${process.platform}-${process.arch}.node`),
    path.join(nativeDir, 'wake-core.node'),
    path.join(nativeDir, 'index.node')
  ];
  if (!fs.existsSync(nativeDir)) return candidates;

  try {
    const entries = fs.readdirSync(nativeDir).filter((name) => name.endsWith('.node'));
    for (const entry of entries) {
      const full = path.join(nativeDir, entry);
      if (!candidates.includes(full)) candidates.push(full);
    }
  } catch {
    return candidates;
  }
  return candidates;
}

function tryLoadNativeBindings(extensionPath: string): NativeWakeBindings | null {
  const nativeDir = path.join(extensionPath, NATIVE_DIR_NAME);
  const candidates = listNativeAddonCandidates(nativeDir);
  const runtimeRequire = createRequire(path.join(extensionPath, 'package.json'));

  for (const candidate of candidates) {
    if (!fs.existsSync(candidate)) continue;
    try {
      const mod = runtimeRequire(candidate) as Partial<NativeWakeBindings>;
      if (typeof mod.initWorkspace === 'function' && typeof mod.ingestBatch === 'function') {
        return mod as NativeWakeBindings;
      }
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : 'Unknown native addon error.';
      console.warn(`[wake:bridge] Native addon load failed at ${candidate}: ${message}`);
    }
  }
  return null;
}

async function tryLoadWasmExports(extensionPath: string): Promise<WasmInstanceLike | null> {
  const wasmPath = path.join(extensionPath, NATIVE_DIR_NAME, 'wake_core.wasm');
  if (!fs.existsSync(wasmPath)) return null;

  const wasmRuntime = (globalThis as { WebAssembly?: WasmGlobalLike }).WebAssembly;
  if (!wasmRuntime) return null;

  try {
    const bytes = new Uint8Array(fs.readFileSync(wasmPath));
    const compiled = await wasmRuntime.instantiate(bytes);
    return compiled.instance;
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : 'Unknown WASM load error.';
    console.warn(`[wake:bridge] WASM fallback load failed: ${message}`);
    return null;
  }
}

// ---------- PUBLIC METHODS
export function createWakeBridge(
  extensionPath: string,
  initialConfig: WakeExtensionConfig
): WakeBridge {
  let config = { ...initialConfig };
  let native: NativeWakeBindings | null = null;
  let fallbackStore: WakeLocalStore | null = null;
  let backendMode: BridgeBackendMode = 'memory';
  const fallbackEngine = createCognitiveEngine(config);
  const eventBuffer = createRingBuffer<IngestEventInput>(config.ringBufferCapacity);
  const editBuffer = createRingBuffer<BufferedTextEdit>(config.ringBufferCapacity);
  let activeSessionId = 'default';
  let flushTimer: ReturnType<typeof setInterval> | null = null;

  function flush(): void {
    const pendingEdits = editBuffer.drain();
    const pendingEvents = eventBuffer.drain();
    if (pendingEdits.length === 0 && pendingEvents.length === 0) return;

    const convertedEdits: IngestEventInput[] = pendingEdits.map((edit) => {
      const lineNum = Math.max(1, Math.trunc(edit.lineStart));
      const delta = native
        ? normalizeAstDelta(
            native.computeAstDelta(edit.filePath, edit.previousText, edit.currentText, lineNum)
          )
        : computeAstDeltaHeuristic(edit.previousText, edit.currentText, lineNum);

      return {
        sessionId: activeSessionId,
        ts: edit.ts,
        kind: edit.isUndoOrRedo ? 'UNDO' : 'EDIT',
        filePath: edit.filePath,
        symbolName: delta.symbolName,
        lineStart: delta.lineStart ?? edit.lineStart,
        lineEnd: delta.lineEnd ?? edit.lineEnd,
        astDeltaScore: edit.isUndoOrRedo ? 0 : delta.astDeltaScore,
        metaJson: null
      };
    });

    const batch = [...pendingEvents, ...convertedEdits].map((ev) => ({
      ...ev,
      metaJson: ev.metaJson
        ? native
          ? native.scrubSecrets(ev.metaJson)
          : scrubSecrets(ev.metaJson)
        : null
    }));

    if (native) {
      try {
        native.ingestBatch(batch.map(toNativeIngestEvent));
      } catch (error: unknown) {
        const message = error instanceof Error ? error.message : 'Native batch ingest failed.';
        console.error(`[wake:bridge] ${message}`);
      }
      return;
    }
    fallbackEngine.pushEvents(batch);
    fallbackStore?.ingestBatch(batch);
  }

  async function initialize(workspaceUri: string, storageRoot?: string): Promise<void> {
    const resolvedRoot = storageRoot ?? path.join(os.homedir(), '.wake');
    const nativeCandidate = tryLoadNativeBindings(extensionPath);

    if (nativeCandidate) {
      try {
        nativeCandidate.initWorkspace(workspaceUri, resolvedRoot, toNativeHeuristicConfig(config));
        native = nativeCandidate;
        backendMode = 'native';
        console.info('[wake:bridge] Initialized Rust napi-rs native core.');
      } catch (error: unknown) {
        const message = error instanceof Error ? error.message : 'Native init failed.';
        console.warn(`[wake:bridge] Falling back after native init failure: ${message}`);
      }
    }

    if (!native) {
      const wasmInstance = await tryLoadWasmExports(extensionPath);
      const anchorPath = path.join(extensionPath, 'package.json');
      fallbackStore = openSqliteFallbackStore(workspaceUri, {
        storageRoot: resolvedRoot,
        requireAnchorPath: fs.existsSync(anchorPath) ? anchorPath : undefined
      });
      backendMode = wasmInstance ? 'wasm' : fallbackStore.mode;
      console.info(`[wake:bridge] Initialized fallback backend (${backendMode}).`);
    }

    if (!flushTimer) {
      flushTimer = setInterval(flush, Math.max(50, config.batchFlushMs || DEFAULT_BATCH_FLUSH_MS));
    }
  }

  return {
    get backendMode() {
      return backendMode;
    },
    initialize,
    enqueueEvent(event) {
      activeSessionId = event.sessionId;
      eventBuffer.push(event);
    },
    enqueueTextEdit(sessionId, edit) {
      activeSessionId = sessionId;
      editBuffer.push(edit);
    },
    flush,
    getPulse(nowTs = Date.now()) {
      flush();
      return native ? normalizePulse(native.getPulse(nowTs)) : fallbackEngine.evaluate(nowTs);
    },
    scrubAt(limit = 64) {
      flush();
      const safeLimit = Math.max(1, Math.trunc(limit));
      return native ? native.scrubAt(safeLimit) : (fallbackStore?.scrubAt(safeLimit) ?? []);
    },
    saveCheckpoint(ts, triggerReason, filePath, content) {
      if (native) native.saveCheckpoint(ts, triggerReason, filePath, content);
      else fallbackStore?.saveCheckpoint(ts, triggerReason, filePath, content);
    },
    queryResumeTrail(beforeTs) {
      flush();
      return native
        ? normalizeResumeTrail(native.queryResumeTrail(beforeTs))
        : (fallbackStore?.queryResumeTrail(beforeTs) ?? null);
    },
    queryCoEditCount: (filePath) =>
      native ? native.queryCoEditCount(filePath) : (fallbackStore?.queryCoEditCount(filePath) ?? 0),
    queryRubberDuckDiff: (filePath, start, end) =>
      native
        ? (native.queryRubberDuckDiff(
            filePath,
            Math.max(0, Math.trunc(start)),
            Math.max(0, Math.trunc(end))
          ) ?? null)
        : (fallbackStore?.queryRubberDuckDiff(filePath, start, end) ?? null),
    synthesizeDecisionTrail() {
      flush();
      return native
        ? native.synthesizeDecisionTrail()
        : (fallbackStore?.synthesizeDecisionTrail() ?? {
            survivingFiles: [],
            survivingSymbols: [],
            abandonedHypotheses: [],
            failedCommands: []
          });
    },
    pruneStorage(nowTs = Date.now()) {
      if (native) native.pruneStorage(nowTs);
      else fallbackStore?.pruneStorage(nowTs, config.storageTtlDays, config.storageMaxMb);
    },
    updateConfig(nextConfig) {
      config = { ...nextConfig };
      fallbackEngine.updateConfig(config);
    },
    dispose() {
      if (flushTimer) {
        clearInterval(flushTimer);
        flushTimer = null;
      }
      flush();
      if (native) {
        native.shutdown();
        native = null;
      }
      fallbackStore?.close();
      fallbackStore = null;
    }
  };
}
