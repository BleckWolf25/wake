/**
 * @file sqliteFallbackStore.ts
 *
 * @version 1.0.1
 * @author Wake Contributors
 * @license MIT
 *
 * @summary Local SQLite WAL persistence fallback powered by Node built-in node:sqlite.
 *
 * @description
 * Maintains the workspace black-box database under ~/.wake/workspaces/<sha256>.db in WAL mode
 * with secret scrubbing, compressed checkpoint blobs, co-edit affinity updates, and 7-day TTL.
 *
 * @since 12/12/2026
 * @updated 12/12/2026
 */
// ---------- IMPORTS
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { scrubSecrets } from '@/core/secretScrubber';
import type {
  CheckpointRecord,
  DecisionTrailSummary,
  IngestEventInput,
  ResumeTrail,
  RubberDuckDiff
} from '@/types/wake';

// ---------- CONSTANTS

const CO_EDIT_WINDOW_MS = 10 * 60 * 1000;
const TRAILING_CONTEXT_MS = 15 * 60 * 1000;
const DAY_MS = 86_400_000;
const GZIP_MAGIC_0 = 0x1f;
const GZIP_MAGIC_1 = 0x8b;

const SCHEMA_SQL = [
  'CREATE TABLE IF NOT EXISTS events (',
  'id INTEGER PRIMARY KEY AUTOINCREMENT, session_id TEXT NOT NULL, ts INTEGER NOT NULL,',
  'kind TEXT NOT NULL, file_path TEXT, symbol_name TEXT, line_start INTEGER, line_end INTEGER,',
  'ast_delta_score REAL DEFAULT 0.0, meta_json TEXT);',
  'CREATE INDEX IF NOT EXISTS idx_events_session_ts ON events(session_id, ts);',
  'CREATE INDEX IF NOT EXISTS idx_events_file ON events(file_path, ts);',
  'CREATE TABLE IF NOT EXISTS co_edits (',
  'file_a TEXT NOT NULL, file_b TEXT NOT NULL, co_edit_count INTEGER DEFAULT 1,',
  'last_seen_ts INTEGER NOT NULL, PRIMARY KEY (file_a, file_b));',
  'CREATE TABLE IF NOT EXISTS checkpoints (',
  'id INTEGER PRIMARY KEY AUTOINCREMENT, ts INTEGER NOT NULL, trigger_reason TEXT NOT NULL,',
  'file_path TEXT NOT NULL, content_blob BLOB NOT NULL);'
].join(' ');

// ---------- TYPES
interface SqliteStatementLike {
  run: (...params: Array<string | number | Uint8Array | null>) => unknown;
  get: (
    ...params: Array<string | number | Uint8Array | null>
  ) => Record<string, unknown> | undefined;
  all: (...params: Array<string | number | Uint8Array | null>) => Array<Record<string, unknown>>;
}

interface SqliteDatabaseLike {
  exec: (sql: string) => void;
  prepare: (sql: string) => SqliteStatementLike;
  close: () => void;
}

interface NodeSqliteModule {
  DatabaseSync: new (location: string) => SqliteDatabaseLike;
}

interface ZlibWithOptionalZstd {
  zstdCompressSync?: (buf: Uint8Array) => Buffer;
  zstdDecompressSync?: (buf: Uint8Array) => Buffer;
}

/**
 * Represents the persistence store contract implemented by SQLite and memory fallbacks.
 */
export interface WakeLocalStore {
  readonly mode: 'typescript-sqlite' | 'memory';
  readonly dbPath: string | null;
  ingestBatch: (events: IngestEventInput[]) => void;
  saveCheckpoint: (ts: number, triggerReason: string, filePath: string, content: string) => void;
  scrubAt: (limit: number) => CheckpointRecord[];
  queryResumeTrail: (beforeTs: number) => ResumeTrail | null;
  queryCoEditCount: (filePath: string) => number;
  queryRubberDuckDiff: (
    filePath: string,
    churnedLineStart: number,
    churnedLineEnd: number
  ) => RubberDuckDiff | null;
  synthesizeDecisionTrail: () => DecisionTrailSummary;
  pruneStorage: (nowTs: number, ttlDays: number, maxMb: number) => void;
  close: () => void;
}

// ---------- HELPER FUNCTIONS
function loadNodeSqlite(anchorPath: string): NodeSqliteModule | null {
  try {
    const runtimeRequire = createRequire(anchorPath);
    const loaded = runtimeRequire('node:sqlite') as Partial<NodeSqliteModule>;
    return typeof loaded.DatabaseSync === 'function' ? (loaded as NodeSqliteModule) : null;
  } catch {
    return null;
  }
}

function compressSnapshot(content: string): Uint8Array {
  const scrubbed = Buffer.from(scrubSecrets(content), 'utf8');
  const optZlib = zlib as unknown as ZlibWithOptionalZstd;
  if (typeof optZlib.zstdCompressSync === 'function') {
    return new Uint8Array(optZlib.zstdCompressSync(scrubbed));
  }
  return new Uint8Array(zlib.gzipSync(scrubbed));
}

function decompressSnapshot(blob: Uint8Array): string {
  if (blob.length === 0) return '';
  if (blob[0] === GZIP_MAGIC_0 && blob[1] === GZIP_MAGIC_1) {
    return zlib.gunzipSync(blob).toString('utf8');
  }
  const optZlib = zlib as unknown as ZlibWithOptionalZstd;
  if (typeof optZlib.zstdDecompressSync === 'function') {
    try {
      return optZlib.zstdDecompressSync(blob).toString('utf8');
    } catch {
      return Buffer.from(blob).toString('utf8');
    }
  }
  return Buffer.from(blob).toString('utf8');
}

function parseFailedCmd(
  metaJson: string | null
): { command: string; stderr: string | null } | null {
  if (!metaJson) return null;
  try {
    const parsed = JSON.parse(metaJson) as {
      command?: unknown;
      exitCode?: unknown;
      stderr?: unknown;
    };
    if (typeof parsed.exitCode === 'number' && parsed.exitCode !== 0) {
      if (typeof parsed.command === 'string') {
        return {
          command: parsed.command,
          stderr: typeof parsed.stderr === 'string' ? parsed.stderr : null
        };
      }
    }
    return null;
  } catch {
    return null;
  }
}

function buildDecisionSummary(rows: IngestEventInput[]): DecisionTrailSummary {
  const headIdx = rows.map((r) => r.kind).lastIndexOf('GIT_HEAD');
  const slice = headIdx >= 0 ? rows.slice(headIdx) : rows;
  const survivingFiles = new Set<string>();
  const survivingSymbols = new Set<string>();
  const undoCounts = new Map<string, number>();
  const failedCommands: string[] = [];
  const seenCmds = new Set<string>();

  for (const ev of slice) {
    if (ev.kind === 'EDIT') {
      if (ev.filePath) survivingFiles.add(ev.filePath);
      if (ev.symbolName) survivingSymbols.add(ev.symbolName);
    } else if (ev.kind === 'UNDO' && ev.filePath) {
      undoCounts.set(ev.filePath, (undoCounts.get(ev.filePath) ?? 0) + 1);
    } else if (ev.kind === 'CMD_END') {
      const failed = parseFailedCmd(ev.metaJson);
      if (failed && !seenCmds.has(failed.command)) {
        seenCmds.add(failed.command);
        failedCommands.push(`\`${failed.command}\` (exit non-zero)`);
      }
    }
  }

  const abandonedHypotheses = [...undoCounts.entries()]
    .filter(([, count]) => count >= 2)
    .map(([fp, count]) => `Reverted ${count} edit iterations in \`${fp}\``);

  return {
    survivingFiles: [...survivingFiles].sort(),
    survivingSymbols: [...survivingSymbols].sort(),
    abandonedHypotheses,
    failedCommands
  };
}

function createMemoryStore(): WakeLocalStore {
  const events: IngestEventInput[] = [];
  const checkpoints: CheckpointRecord[] = [];
  const coEdits = new Set<string>();
  let nextId = 1;

  return {
    mode: 'memory',
    dbPath: null,
    ingestBatch(batch) {
      for (const ev of batch) {
        events.push({ ...ev, metaJson: ev.metaJson ? scrubSecrets(ev.metaJson) : null });
        if (ev.kind === 'EDIT' && ev.filePath) {
          const cutoff = ev.ts - CO_EDIT_WINDOW_MS;
          for (const p of events) {
            if (p.kind === 'EDIT' && p.filePath && p.filePath !== ev.filePath && p.ts >= cutoff) {
              coEdits.add(
                ev.filePath < p.filePath
                  ? `${ev.filePath}::${p.filePath}`
                  : `${p.filePath}::${ev.filePath}`
              );
            }
          }
        }
      }
    },
    saveCheckpoint(ts, triggerReason, filePath, content) {
      checkpoints.push({
        id: nextId,
        ts,
        triggerReason,
        filePath,
        content: scrubSecrets(content),
        summaryLabel: `${triggerReason} (${filePath})`
      });
      nextId += 1;
    },
    scrubAt: (limit) => checkpoints.slice(-Math.max(1, limit)),
    queryResumeTrail(beforeTs) {
      const anchor = [...events].reverse().find((e) => e.ts <= beforeTs);
      if (!anchor) return null;
      const winStart = anchor.ts - TRAILING_CONTEXT_MS;
      const last = [...events]
        .reverse()
        .find((e) => e.kind === 'EDIT' && e.filePath && e.ts >= winStart && e.ts <= anchor.ts);
      if (!last?.filePath) return null;
      const cmd = [...events]
        .reverse()
        .find((e) => e.kind === 'CMD_END' && e.ts >= winStart && e.ts <= anchor.ts);
      const failed = parseFailedCmd(cmd?.metaJson ?? null);
      return {
        filePath: last.filePath,
        symbolName: last.symbolName,
        lineStart: Math.max(1, last.lineStart ?? 1),
        failedCommand: failed?.command ?? null,
        failedOutput: failed?.stderr ?? null,
        clipboardSnippet: null,
        lastEventTs: last.ts
      };
    },
    queryCoEditCount: (fp) => [...coEdits].filter((pair) => pair.split('::').includes(fp)).length,
    queryRubberDuckDiff(filePath, churnedLineStart, churnedLineEnd) {
      const green = [...checkpoints]
        .reverse()
        .find((cp) => cp.filePath === filePath && cp.triggerReason === 'TEST_PASS');
      if (!green) return null;
      return {
        filePath,
        greenTs: green.ts,
        greenContent: green.content,
        churnedLineStart,
        churnedLineEnd
      };
    },
    synthesizeDecisionTrail: () => buildDecisionSummary(events),
    pruneStorage(nowTs, ttlDays) {
      const cutoff = nowTs - ttlDays * DAY_MS;
      while (events.length > 0 && (events[0]?.ts ?? 0) < cutoff) events.shift();
      while (checkpoints.length > 0 && (checkpoints[0]?.ts ?? 0) < cutoff) checkpoints.shift();
    },
    close: () => {}
  };
}

// ---------- PUBLIC METHODS
export function openSqliteFallbackStore(
  workspaceUri: string,
  options: { storageRoot?: string; requireAnchorPath?: string } = {}
): WakeLocalStore {
  const anchorPath = options.requireAnchorPath ?? path.join(process.cwd(), 'package.json');
  const sqliteModule = loadNodeSqlite(anchorPath);
  if (!sqliteModule) return createMemoryStore();

  const storageRoot = options.storageRoot ?? path.join(os.homedir(), '.wake');
  const workspaceDir = path.join(storageRoot, 'workspaces');
  fs.mkdirSync(workspaceDir, { recursive: true });

  const hash = createHash('sha256').update(workspaceUri).digest('hex');
  const dbPath = path.join(workspaceDir, `${hash}.db`);
  const db = new sqliteModule.DatabaseSync(dbPath);
  db.exec('PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL; PRAGMA busy_timeout = 3000;');
  db.exec(SCHEMA_SQL);

  const insertEvent = db.prepare(
    'INSERT INTO events (session_id, ts, kind, file_path, symbol_name, line_start, ' +
      'line_end, ast_delta_score, meta_json) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)'
  );
  const insertCheckpoint = db.prepare(
    'INSERT INTO checkpoints (ts, trigger_reason, file_path, content_blob) VALUES (?, ?, ?, ?)'
  );

  return {
    mode: 'typescript-sqlite',
    dbPath,
    ingestBatch(batch) {
      if (batch.length === 0) return;
      db.exec('BEGIN IMMEDIATE;');
      try {
        let lastFile: string | null = null;
        let lastTs = 0;
        for (const ev of batch) {
          insertEvent.run(
            ev.sessionId,
            Math.trunc(ev.ts),
            ev.kind,
            ev.filePath,
            ev.symbolName,
            ev.lineStart,
            ev.lineEnd,
            ev.astDeltaScore,
            ev.metaJson ? scrubSecrets(ev.metaJson) : null
          );
          if (ev.kind === 'EDIT' && ev.filePath) {
            lastFile = ev.filePath;
            lastTs = Math.trunc(ev.ts);
          }
        }
        if (lastFile) {
          const rows = db
            .prepare(
              "SELECT DISTINCT file_path FROM events WHERE kind = 'EDIT' AND " +
                'file_path IS NOT NULL AND file_path != ? AND ts >= ? LIMIT 32'
            )
            .all(lastFile, lastTs - CO_EDIT_WINDOW_MS);
          const upsert = db.prepare(
            'INSERT INTO co_edits (file_a, file_b, co_edit_count, last_seen_ts) ' +
              'VALUES (?, ?, 1, ?) ON CONFLICT(file_a, file_b) DO UPDATE SET ' +
              'co_edit_count = co_edit_count + 1, last_seen_ts = excluded.last_seen_ts'
          );
          for (const row of rows) {
            const other = typeof row.file_path === 'string' ? row.file_path : null;
            if (!other) continue;
            const fileA = lastFile < other ? lastFile : other;
            const fileB = lastFile < other ? other : lastFile;
            upsert.run(fileA, fileB, lastTs);
          }
        }
        db.exec('COMMIT;');
      } catch (error: unknown) {
        db.exec('ROLLBACK;');
        throw error;
      }
    },
    saveCheckpoint(ts, triggerReason, filePath, content) {
      insertCheckpoint.run(Math.trunc(ts), triggerReason, filePath, compressSnapshot(content));
    },
    scrubAt(limit) {
      const rows = db
        .prepare(
          'SELECT id, ts, trigger_reason, file_path, content_blob ' +
            'FROM checkpoints ORDER BY ts DESC LIMIT ?'
        )
        .all(Math.max(1, Math.trunc(limit)));
      return rows
        .map((row) => {
          const triggerReason = String(row.trigger_reason ?? 'MANUAL');
          const filePath = String(row.file_path ?? '');
          const blob = row.content_blob instanceof Uint8Array ? row.content_blob : new Uint8Array();
          return {
            id: Number(row.id ?? 0),
            ts: Number(row.ts ?? 0),
            triggerReason,
            filePath,
            content: decompressSnapshot(blob),
            summaryLabel: `${triggerReason} (${filePath})`
          };
        })
        .reverse();
    },
    queryResumeTrail(beforeTs) {
      const anchorRow = db
        .prepare('SELECT COALESCE(MAX(ts), 0) AS anchor_ts FROM events WHERE ts <= ?')
        .get(Math.trunc(beforeTs));
      const anchorTs = Number(anchorRow?.anchor_ts ?? 0);
      if (anchorTs === 0) return null;
      const winStart = anchorTs - TRAILING_CONTEXT_MS;
      const row = db
        .prepare(
          'SELECT file_path, symbol_name, COALESCE(line_start, 1) AS line_start, ts FROM events ' +
            "WHERE kind = 'EDIT' AND file_path IS NOT NULL AND ts >= ? AND ts <= ? " +
            'ORDER BY ts DESC LIMIT 1'
        )
        .get(winStart, anchorTs);
      if (!row || typeof row.file_path !== 'string') return null;
      const lastTs = Number(row.ts ?? anchorTs);
      const cmdRow = db
        .prepare(
          "SELECT meta_json FROM events WHERE kind = 'CMD_END' AND ts >= ? AND ts <= ? " +
            'AND meta_json IS NOT NULL ORDER BY ts DESC LIMIT 1'
        )
        .get(winStart, anchorTs);
      const rawMeta = typeof cmdRow?.meta_json === 'string' ? cmdRow.meta_json : null;
      const failed = parseFailedCmd(rawMeta);
      return {
        filePath: row.file_path,
        symbolName: typeof row.symbol_name === 'string' ? row.symbol_name : null,
        lineStart: Math.max(1, Number(row.line_start ?? 1)),
        failedCommand: failed?.command ?? null,
        failedOutput: failed?.stderr ?? null,
        clipboardSnippet: null,
        lastEventTs: lastTs
      };
    },
    queryCoEditCount(filePath) {
      const row = db
        .prepare('SELECT COUNT(*) AS cnt FROM co_edits WHERE file_a = ? OR file_b = ?')
        .get(filePath, filePath);
      return Number(row?.cnt ?? 0);
    },
    queryRubberDuckDiff(filePath, churnedLineStart, churnedLineEnd) {
      const row = db
        .prepare(
          'SELECT ts, content_blob FROM checkpoints WHERE file_path = ? ' +
            "AND trigger_reason = 'TEST_PASS' ORDER BY ts DESC LIMIT 1"
        )
        .get(filePath);
      if (!row) return null;
      const blob = row.content_blob instanceof Uint8Array ? row.content_blob : new Uint8Array();
      return {
        filePath,
        greenTs: Number(row.ts ?? 0),
        greenContent: decompressSnapshot(blob),
        churnedLineStart,
        churnedLineEnd
      };
    },
    synthesizeDecisionTrail() {
      const headRow = db
        .prepare("SELECT COALESCE(MAX(ts), 0) AS head_ts FROM events WHERE kind = 'GIT_HEAD'")
        .get();
      const headTs = Number(headRow?.head_ts ?? 0);
      const rows = db
        .prepare(
          'SELECT session_id, ts, kind, file_path, symbol_name, line_start, ' +
            'line_end, ast_delta_score, meta_json FROM events WHERE ts >= ? ORDER BY ts ASC'
        )
        .all(headTs)
        .map((r) => ({
          sessionId: String(r.session_id ?? ''),
          ts: Number(r.ts ?? 0),
          kind: String(r.kind ?? 'EDIT') as IngestEventInput['kind'],
          filePath: typeof r.file_path === 'string' ? r.file_path : null,
          symbolName: typeof r.symbol_name === 'string' ? r.symbol_name : null,
          lineStart: typeof r.line_start === 'number' ? r.line_start : null,
          lineEnd: typeof r.line_end === 'number' ? r.line_end : null,
          astDeltaScore: Number(r.ast_delta_score ?? 0),
          metaJson: typeof r.meta_json === 'string' ? r.meta_json : null
        }));
      return buildDecisionSummary(rows);
    },
    pruneStorage(nowTs, ttlDays, maxMb) {
      const cutoff = Math.trunc(nowTs) - ttlDays * DAY_MS;
      db.prepare('DELETE FROM events WHERE ts < ?').run(cutoff);
      db.prepare('DELETE FROM checkpoints WHERE ts < ?').run(cutoff);
      db.prepare('DELETE FROM co_edits WHERE last_seen_ts < ?').run(cutoff);
      if (fs.existsSync(dbPath) && fs.statSync(dbPath).size > maxMb * 1024 * 1024) {
        db.exec(
          'DELETE FROM events WHERE id IN (SELECT id FROM events ORDER BY ts ASC LIMIT 2000);'
        );
        db.exec(
          'DELETE FROM checkpoints WHERE id IN ' +
            '(SELECT id FROM checkpoints ORDER BY ts ASC LIMIT 50);'
        );
        db.exec('VACUUM;');
      }
    },
    close: () => db.close()
  };
}
