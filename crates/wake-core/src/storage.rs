//! @file storage.rs
//!
//! @version 1.0.0
//! @author BleckWolf25
//! @license MIT
//!
//! @summary Background-thread SQLite WAL and Zstd checkpoint persistence store.
//!
//! @description
//! Persists scrubbed telemetry events, co-edit affinity counts, and Zstd-compressed buffer
//! checkpoints under the workspace SQLite database with rolling TTL and size-budget pruning.
//!
//! @since 12/12/2026
//! @updated 12/12/2026
// ---------- IMPORTS
use std::collections::{BTreeSet, HashMap, HashSet};
use std::fmt::Write as _;
use std::fs;
use std::io;
use std::path::{Path, PathBuf};
use std::sync::mpsc::{self, Sender};
use std::thread::{self, JoinHandle};

use rusqlite::{Connection, OptionalExtension, params};
use sha2::{Digest, Sha256};
use thiserror::Error;

use crate::sanitizer::scrub_secrets;
use crate::types::{
    CheckpointRecord, CheckpointTrigger, DecisionTrailSummary, EventKind, IngestEventInput,
    ResumeTrail, RubberDuckDiff,
};

// ---------- CONSTANTS
const CO_EDIT_WINDOW_MS: i64 = 600_000;
const TRAILING_CONTEXT_MS: i64 = 900_000;
const DAY_MS: i64 = 86_400_000;
const BYTES_PER_MIB: u64 = 1_048_576;

const SCHEMA_SQL: &str = concat!(
    "CREATE TABLE IF NOT EXISTS events(",
    "id INTEGER PRIMARY KEY AUTOINCREMENT,",
    "session_id TEXT NOT NULL,",
    "ts INTEGER NOT NULL,",
    "kind TEXT NOT NULL,",
    "file_path TEXT,",
    "symbol_name TEXT,",
    "line_start INTEGER,",
    "line_end INTEGER,",
    "ast_delta_score REAL DEFAULT 0.0,",
    "meta_json TEXT);",
    "CREATE INDEX IF NOT EXISTS idx_events_session_ts ON events(session_id,ts);",
    "CREATE INDEX IF NOT EXISTS idx_events_file ON events(file_path,ts);",
    "CREATE TABLE IF NOT EXISTS co_edits(",
    "file_a TEXT NOT NULL,",
    "file_b TEXT NOT NULL,",
    "co_edit_count INTEGER DEFAULT 1,",
    "last_seen_ts INTEGER NOT NULL,",
    "PRIMARY KEY(file_a,file_b));",
    "CREATE TABLE IF NOT EXISTS checkpoints(",
    "id INTEGER PRIMARY KEY AUTOINCREMENT,",
    "ts INTEGER NOT NULL,",
    "trigger_reason TEXT NOT NULL,",
    "file_path TEXT NOT NULL,",
    "content_blob BLOB NOT NULL);",
);

// ---------- TYPES
/// Errors returned by [`WorkspaceStore`] persistence and query operations.
#[derive(Debug, Error)]
pub enum StorageError {
    /// Creating the workspace directory or reading database metadata failed.
    #[error("failed to access storage at {path}: {source}")]
    Io {
        /// Filesystem path associated with the error.
        path: PathBuf,
        /// Underlying I/O failure.
        #[source]
        source: io::Error,
    },

    /// Opening, migrating, or querying the local `SQLite` database failed.
    #[error("SQLite operation failed: {0}")]
    Sqlite(#[from] rusqlite::Error),

    /// Compressing or decompressing a checkpoint snapshot failed.
    #[error("checkpoint compression failed: {0}")]
    Compression(#[source] io::Error),

    /// A stored integer column exceeded the expected target range.
    #[error("stored integer {value} is out of range")]
    IntegerOutOfRange {
        /// Integer value read from `SQLite`.
        value: i64,
    },
}

/// Checkpoint payload queued for asynchronous Zstd compression and insertion.
#[derive(Clone, Debug)]
pub struct CheckpointInput {
    /// Unix epoch timestamp in milliseconds.
    pub ts: f64,

    /// Trigger reason label (`TEST_PASS`, `PRE_THRASH`, or `MANUAL`).
    pub reason: String,

    /// Workspace-relative file path of the snapshot.
    pub file_path: String,

    /// Raw buffer content prior to secret scrubbing and compression.
    pub content: String,
}

/// Retention thresholds applied by storage pruning.
#[derive(Clone, Copy, Debug)]
pub struct PrunePolicy {
    /// Current Unix epoch timestamp in milliseconds.
    pub now_ts: f64,

    /// Maximum retention age in days.
    pub ttl_days: u32,

    /// Maximum database file size in mebibytes.
    pub max_mb: u32,
}

enum DbCmd {
    Batch(Vec<IngestEventInput>),
    Checkpoint(CheckpointInput),
    Prune(PrunePolicy),
    Sync(Sender<()>),
    Shutdown,
}

/// Asynchronous-writer / synchronous-reader `SQLite` store scoped to one workspace.
pub struct WorkspaceStore {
    db_path: PathBuf,
    sender: Sender<DbCmd>,
    worker: Option<JoinHandle<()>>,
}

// ---------- METHODS
impl WorkspaceStore {
    /// Opens or creates the workspace `SQLite` WAL database and spawns the writer thread.
    ///
    /// # Errors
    /// Returns [`StorageError::Io`] if the storage directory cannot be created, or
    /// [`StorageError::Sqlite`] if the database cannot be opened or initialized.
    pub fn open(workspace_uri: &str, storage_root: &str) -> Result<Self, StorageError> {
        let dir = PathBuf::from(storage_root).join("workspaces");
        fs::create_dir_all(&dir).map_err(|source| StorageError::Io {
            path: dir.clone(),
            source,
        })?;

        let db_path = dir.join(format!("{}.db", hash_uri(workspace_uri)));
        let conn = Connection::open(&db_path)?;
        configure(&conn)?;
        init_schema(&conn)?;
        drop(conn);

        let (sender, rx) = mpsc::channel::<DbCmd>();
        let worker_path = db_path.clone();
        let worker = thread::spawn(move || run_worker(&worker_path, &rx));

        Ok(Self {
            db_path,
            sender,
            worker: Some(worker),
        })
    }

    /// Queues a batch of telemetry events for background `SQLite` ingestion.
    pub fn enqueue_batch(&self, events: Vec<IngestEventInput>) {
        let _ = self.sender.send(DbCmd::Batch(events));
    }

    /// Queues a buffer snapshot for background secret scrubbing, Zstd compression, and storage.
    pub fn enqueue_checkpoint(&self, checkpoint: CheckpointInput) {
        let _ = self.sender.send(DbCmd::Checkpoint(checkpoint));
    }

    /// Queues a retention and size-budget pruning pass on the background worker thread.
    pub fn enqueue_prune(&self, policy: PrunePolicy) {
        let _ = self.sender.send(DbCmd::Prune(policy));
    }

    /// Returns up to `limit` recent checkpoints ordered chronologically for `Ghost-Scrub`.
    ///
    /// # Errors
    /// Returns [`StorageError`] if reading or decoding stored checkpoints fails.
    pub fn scrub_at(&self, limit: u32) -> Result<Vec<CheckpointRecord>, StorageError> {
        let conn = self.reader()?;
        let mut stmt = conn.prepare(concat!(
            "SELECT id,ts,trigger_reason,file_path,content_blob ",
            "FROM checkpoints ORDER BY ts DESC LIMIT ?1",
        ))?;

        let rows = stmt.query_map(params![i64::from(limit)], |row| {
            Ok((
                row.get::<_, i64>(0)?,
                row.get::<_, i64>(1)?,
                row.get::<_, String>(2)?,
                row.get::<_, String>(3)?,
                row.get::<_, Vec<u8>>(4)?,
            ))
        })?;

        let mut out = Vec::new();
        for item in rows {
            let (raw_id, raw_ts, trigger_reason, file_path, blob) = item?;
            let id = u32::try_from(raw_id)
                .map_err(|_| StorageError::IntegerOutOfRange { value: raw_id })?;
            let content = decode_checkpoint_blob(&blob);
            let summary_label = format!("{trigger_reason} ({file_path})");
            out.push(CheckpointRecord {
                id,
                ts: i64_to_ts(raw_ts),
                trigger_reason,
                file_path,
                content,
                summary_label,
            });
        }
        out.reverse();
        Ok(out)
    }

    /// Reconstructs the trailing context prior to `before_ts`.
    ///
    /// # Errors
    /// Returns [`StorageError::Sqlite`] if querying the local database fails.
    pub fn query_resume_trail(&self, before_ts: f64) -> Result<Option<ResumeTrail>, StorageError> {
        let conn = self.reader()?;
        let anchor_ts: i64 = conn.query_row(
            "SELECT COALESCE(MAX(ts),0) FROM events WHERE ts<=?1",
            params![ts_to_i64(before_ts)],
            |row| row.get(0),
        )?;
        if anchor_ts == 0 {
            return Ok(None);
        }

        let win_start = anchor_ts.saturating_sub(TRAILING_CONTEXT_MS);
        let last: Option<(String, Option<String>, i64, i64)> = conn
            .query_row(
                concat!(
                    "SELECT file_path,symbol_name,COALESCE(line_start,1),ts FROM events ",
                    "WHERE kind='EDIT' AND file_path IS NOT NULL AND ts>=?1 AND ts<=?2 ",
                    "ORDER BY ts DESC LIMIT 1",
                ),
                params![win_start, anchor_ts],
                |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?, row.get(3)?)),
            )
            .optional()?;

        let Some((file_path, symbol_name, line_start, ts)) = last else {
            return Ok(None);
        };

        let meta: Option<String> = conn
            .query_row(
                concat!(
                    "SELECT meta_json FROM events WHERE kind='CMD_END' AND ts>=?1 AND ts<=?2 ",
                    "AND meta_json IS NOT NULL ORDER BY ts DESC LIMIT 1",
                ),
                params![win_start, anchor_ts],
                |row| row.get(0),
            )
            .optional()?;

        let (failed_command, failed_output) = extract_failed_command(meta.as_deref());
        let safe_line = u32::try_from(line_start.max(1)).unwrap_or(1);

        Ok(Some(ResumeTrail {
            file_path,
            symbol_name,
            line_start: safe_line,
            failed_command,
            failed_output,
            clipboard_snippet: None,
            last_event_ts: i64_to_ts(ts),
        }))
    }

    /// Returns the number of historical co-edit partners recorded for `file_path`.
    ///
    /// # Errors
    /// Returns [`StorageError`] if the query fails or the count exceeds `u32`.
    pub fn query_co_edit_count(&self, file_path: &str) -> Result<u32, StorageError> {
        let conn = self.reader()?;
        let count: i64 = conn.query_row(
            "SELECT COUNT(*) FROM co_edits WHERE file_a=?1 OR file_b=?1",
            params![file_path],
            |row| row.get(0),
        )?;
        u32::try_from(count).map_err(|_| StorageError::IntegerOutOfRange { value: count })
    }

    /// Returns the most recent green-build snapshot for `file_path`, if one exists.
    ///
    /// # Errors
    /// Returns [`StorageError::Sqlite`] if querying the checkpoints table fails.
    pub fn query_rubber_duck_diff(
        &self,
        file_path: &str,
        start: u32,
        end: u32,
    ) -> Result<Option<RubberDuckDiff>, StorageError> {
        let conn = self.reader()?;
        let row: Option<(i64, Vec<u8>)> = conn
            .query_row(
                concat!(
                    "SELECT ts,content_blob FROM checkpoints ",
                    "WHERE file_path=?1 AND trigger_reason=?2 ORDER BY ts DESC LIMIT 1",
                ),
                params![file_path, CheckpointTrigger::TestPass.as_str()],
                |rec| Ok((rec.get(0)?, rec.get(1)?)),
            )
            .optional()?;

        let Some((ts, blob)) = row else {
            return Ok(None);
        };

        Ok(Some(RubberDuckDiff {
            file_path: file_path.to_string(),
            green_ts: i64_to_ts(ts),
            green_content: decode_checkpoint_blob(&blob),
            churned_line_start: start,
            churned_line_end: end,
        }))
    }

    /// Synthesizes surviving edits, abandoned hypotheses, and failures since the last `HEAD`.
    ///
    /// # Errors
    /// Returns [`StorageError::Sqlite`] if querying the events table fails.
    pub fn synthesize_decision_trail(&self) -> Result<DecisionTrailSummary, StorageError> {
        let conn = self.reader()?;
        let head_ts: i64 = conn.query_row(
            "SELECT COALESCE(MAX(ts),0) FROM events WHERE kind='GIT_HEAD'",
            [],
            |row| row.get(0),
        )?;

        let mut stmt = conn.prepare(concat!(
            "SELECT kind,file_path,symbol_name,meta_json FROM events ",
            "WHERE ts>=?1 ORDER BY ts ASC",
        ))?;
        let rows = stmt.query_map(params![head_ts], |row| {
            Ok((
                row.get::<_, String>(0)?,
                row.get::<_, Option<String>>(1)?,
                row.get::<_, Option<String>>(2)?,
                row.get::<_, Option<String>>(3)?,
            ))
        })?;

        summarize_decision_rows(rows)
    }

    fn sync_worker(&self) {
        let (tx, rx) = mpsc::channel();
        if self.sender.send(DbCmd::Sync(tx)).is_ok() {
            let _ = rx.recv();
        }
    }

    fn reader(&self) -> Result<Connection, StorageError> {
        // Wait for queued writes so immediate reads after save_checkpoint see fresh rows.
        self.sync_worker();
        let conn = Connection::open(&self.db_path)?;
        configure(&conn)?;
        Ok(conn)
    }
}

// ---------- TRAIT IMPLEMENTATIONS
impl Drop for WorkspaceStore {
    fn drop(&mut self) {
        let _ = self.sender.send(DbCmd::Shutdown);
        if let Some(handle) = self.worker.take() {
            let _ = handle.join();
        }
    }
}

// ---------- FUNCTIONS
fn configure(conn: &Connection) -> Result<(), rusqlite::Error> {
    conn.execute_batch(
        "PRAGMA journal_mode=WAL;PRAGMA synchronous=NORMAL;PRAGMA busy_timeout=3000;",
    )
}

fn init_schema(conn: &Connection) -> Result<(), rusqlite::Error> {
    conn.execute_batch(SCHEMA_SQL)
}

fn hash_uri(uri: &str) -> String {
    let digest = Sha256::digest(uri.as_bytes());
    let mut hex = String::with_capacity(64);
    for byte in digest {
        let _ = write!(hex, "{byte:02x}");
    }
    hex
}

#[allow(clippy::cast_possible_truncation)]
fn ts_to_i64(ts: f64) -> i64 {
    if !ts.is_finite() {
        return 0;
    }
    // Unix epoch milliseconds stay well inside f64's exact 53-bit integer range.
    ts.trunc()
        .clamp(-9_007_199_254_740_991.0, 9_007_199_254_740_991.0) as i64
}

#[allow(clippy::cast_precision_loss)]
fn i64_to_ts(ts: i64) -> f64 {
    // Millisecond epoch timestamps fit in f64 without precision loss for centuries.
    ts as f64
}

fn run_worker(worker_path: &Path, rx: &mpsc::Receiver<DbCmd>) {
    let Ok(mut conn) = Connection::open(worker_path) else {
        return;
    };
    if configure(&conn).is_err() {
        return;
    }

    while let Ok(cmd) = rx.recv() {
        match cmd {
            DbCmd::Batch(evs) => {
                let _ = write_batch(&mut conn, &evs);
            }
            DbCmd::Checkpoint(checkpoint) => {
                let _ = write_checkpoint(&conn, &checkpoint);
            }
            DbCmd::Prune(policy) => {
                let _ = prune(&conn, worker_path, policy);
            }
            DbCmd::Sync(ack) => {
                let _ = ack.send(());
            }
            DbCmd::Shutdown => break,
        }
    }
}

fn write_batch(conn: &mut Connection, events: &[IngestEventInput]) -> Result<(), StorageError> {
    if events.is_empty() {
        return Ok(());
    }

    let tx = conn.transaction()?;
    let mut last_edit: Option<(String, i64)> = None;
    for ev in events {
        let meta = ev.meta_json.as_deref().map(scrub_secrets);
        let ts = ts_to_i64(ev.ts);
        tx.execute(
            concat!(
                "INSERT INTO events(session_id,ts,kind,file_path,symbol_name,",
                "line_start,line_end,ast_delta_score,meta_json) ",
                "VALUES(?1,?2,?3,?4,?5,?6,?7,?8,?9)",
            ),
            params![
                ev.session_id,
                ts,
                ev.kind,
                ev.file_path,
                ev.symbol_name,
                ev.line_start.map(i64::from),
                ev.line_end.map(i64::from),
                ev.ast_delta_score,
                meta
            ],
        )?;
        if let Some(fp) = ev
            .file_path
            .as_ref()
            .filter(|_| ev.kind == EventKind::Edit.as_str())
        {
            last_edit = Some((fp.clone(), ts));
        }
    }

    if let Some((fp, ts)) = last_edit {
        update_co_edits(&tx, &fp, ts)?;
    }
    tx.commit()?;
    Ok(())
}

fn update_co_edits(conn: &Connection, fp: &str, ts: i64) -> Result<(), StorageError> {
    let mut stmt = conn.prepare(concat!(
        "SELECT DISTINCT file_path FROM events WHERE kind='EDIT' ",
        "AND file_path IS NOT NULL AND file_path!=?1 AND ts>=?2 LIMIT 32",
    ))?;
    let rows = stmt.query_map(params![fp, ts.saturating_sub(CO_EDIT_WINDOW_MS)], |row| {
        row.get::<_, String>(0)
    })?;

    for other_res in rows {
        let other = other_res?;
        let (first, second) = if fp < other.as_str() {
            (fp, other.as_str())
        } else {
            (other.as_str(), fp)
        };
        conn.execute(
            concat!(
                "INSERT INTO co_edits(file_a,file_b,co_edit_count,last_seen_ts) ",
                "VALUES(?1,?2,1,?3) ON CONFLICT(file_a,file_b) DO UPDATE SET ",
                "co_edit_count=co_edit_count+1,last_seen_ts=excluded.last_seen_ts",
            ),
            params![first, second, ts],
        )?;
    }

    Ok(())
}

fn write_checkpoint(conn: &Connection, checkpoint: &CheckpointInput) -> Result<(), StorageError> {
    let scrubbed = scrub_secrets(&checkpoint.content);
    let blob =
        zstd::stream::encode_all(scrubbed.as_bytes(), 3).map_err(StorageError::Compression)?;
    conn.execute(
        "INSERT INTO checkpoints(ts,trigger_reason,file_path,content_blob) VALUES(?1,?2,?3,?4)",
        params![
            ts_to_i64(checkpoint.ts),
            checkpoint.reason,
            checkpoint.file_path,
            blob
        ],
    )?;
    Ok(())
}

fn decode_checkpoint_blob(blob: &[u8]) -> String {
    zstd::stream::decode_all(blob)
        .ok()
        .and_then(|bytes| String::from_utf8(bytes).ok())
        .unwrap_or_default()
}

fn prune(conn: &Connection, db_path: &Path, policy: PrunePolicy) -> Result<(), StorageError> {
    let retention_ms = i64::from(policy.ttl_days).saturating_mul(DAY_MS);
    let cutoff = ts_to_i64(policy.now_ts).saturating_sub(retention_ms);
    conn.execute("DELETE FROM events WHERE ts<?1", params![cutoff])?;
    conn.execute("DELETE FROM checkpoints WHERE ts<?1", params![cutoff])?;
    conn.execute(
        "DELETE FROM co_edits WHERE last_seen_ts<?1",
        params![cutoff],
    )?;

    let max_bytes = u64::from(policy.max_mb).saturating_mul(BYTES_PER_MIB);
    if fs::metadata(db_path).is_ok_and(|meta| meta.len() > max_bytes) {
        conn.execute_batch(concat!(
            "DELETE FROM events WHERE id IN (SELECT id FROM events ORDER BY ts ASC LIMIT 2000);",
            "DELETE FROM checkpoints WHERE id IN ",
            "(SELECT id FROM checkpoints ORDER BY ts ASC LIMIT 50);",
            "VACUUM;",
        ))?;
    }

    Ok(())
}

fn extract_failed_command(meta: Option<&str>) -> (Option<String>, Option<String>) {
    let Some(raw) = meta else {
        return (None, None);
    };
    let Ok(val) = serde_json::from_str::<serde_json::Value>(raw) else {
        return (None, None);
    };
    if val
        .get("exitCode")
        .and_then(serde_json::Value::as_i64)
        .unwrap_or(0)
        == 0
    {
        return (None, None);
    }

    let command = val
        .get("command")
        .and_then(serde_json::Value::as_str)
        .map(str::to_string);
    let stderr = val
        .get("stderr")
        .and_then(serde_json::Value::as_str)
        .map(str::to_string);
    (command, stderr)
}

type DecisionRow = (String, Option<String>, Option<String>, Option<String>);

fn summarize_decision_rows<I>(rows: I) -> Result<DecisionTrailSummary, StorageError>
where
    I: Iterator<Item = Result<DecisionRow, rusqlite::Error>>,
{
    let mut files = BTreeSet::new();
    let mut symbols = BTreeSet::new();
    let mut undos = HashMap::<String, usize>::new();
    let mut cmds = Vec::new();
    let mut seen_cmds = HashSet::new();

    for row in rows {
        let (kind_raw, fp, sym, meta) = row?;
        let Ok(kind) = EventKind::parse(&kind_raw) else {
            continue;
        };
        match kind {
            EventKind::Edit => {
                if let Some(file) = fp {
                    files.insert(file);
                }
                if let Some(symbol) = sym {
                    symbols.insert(symbol);
                }
            }
            EventKind::Undo => {
                if let Some(file) = fp {
                    *undos.entry(file).or_insert(0) += 1;
                }
            }
            EventKind::CmdEnd => record_failed_cmd(meta.as_deref(), &mut seen_cmds, &mut cmds),
            EventKind::Focus | EventKind::GitHead => {}
        }
    }

    let abandoned = undos
        .into_iter()
        .filter(|(_, count)| *count >= 2)
        .map(|(file, count)| format!("Reverted {count} edit iterations in `{file}`"))
        .collect();

    Ok(DecisionTrailSummary {
        surviving_files: files.into_iter().collect(),
        surviving_symbols: symbols.into_iter().collect(),
        abandoned_hypotheses: abandoned,
        failed_commands: cmds,
    })
}

fn record_failed_cmd(meta: Option<&str>, seen: &mut HashSet<String>, cmds: &mut Vec<String>) {
    let Some(raw) = meta else {
        return;
    };
    let Ok(val) = serde_json::from_str::<serde_json::Value>(raw) else {
        return;
    };
    let code = val
        .get("exitCode")
        .and_then(serde_json::Value::as_i64)
        .unwrap_or(0);
    if code == 0 {
        return;
    }
    if let Some(cmd) = val
        .get("command")
        .and_then(serde_json::Value::as_str)
        .filter(|&c| seen.insert(c.to_string()))
    {
        cmds.push(format!("`{cmd}` (exit {code})"));
    }
}

// ---------- TESTS
#[cfg(test)]
mod tests {
    use std::sync::atomic::{AtomicU64, Ordering};

    use super::*;

    static TEMP_SEQ: AtomicU64 = AtomicU64::new(0);

    struct TempDir {
        path: PathBuf,
    }

    impl TempDir {
        fn new() -> Self {
            let seq = TEMP_SEQ.fetch_add(1, Ordering::Relaxed);
            let path =
                std::env::temp_dir().join(format!("wake-core-test-{}-{seq}", std::process::id()));
            fs::create_dir_all(&path).expect("create temp test directory");
            Self { path }
        }

        fn as_str(&self) -> &str {
            self.path
                .to_str()
                .expect("temp directory path is valid UTF-8")
        }
    }

    impl Drop for TempDir {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.path);
        }
    }

    // HAPPY PATH
    #[test]
    fn persists_scrubbed_events_co_edits_and_checkpoints() {
        let dir = TempDir::new();
        let store = WorkspaceStore::open("file:///workspace/wake-demo", dir.as_str())
            .expect("open workspace store");
        let base_ts = 1_700_000_000_000.0;

        store.enqueue_batch(vec![
            IngestEventInput {
                session_id: "sess-1".to_string(),
                ts: base_ts,
                kind: "EDIT".to_string(),
                file_path: Some("src/lexer.ts".to_string()),
                symbol_name: Some("parseToken".to_string()),
                line_start: Some(142),
                line_end: Some(145),
                ast_delta_score: 1.5,
                meta_json: None,
            },
            IngestEventInput {
                session_id: "sess-1".to_string(),
                ts: base_ts + 5_000.0,
                kind: "EDIT".to_string(),
                file_path: Some("src/parser.ts".to_string()),
                symbol_name: Some("parseStmt".to_string()),
                line_start: Some(30),
                line_end: Some(34),
                ast_delta_score: 2.0,
                meta_json: None,
            },
            IngestEventInput {
                session_id: "sess-1".to_string(),
                ts: base_ts + 6_000.0,
                kind: "CMD_END".to_string(),
                file_path: None,
                symbol_name: None,
                line_start: None,
                line_end: None,
                ast_delta_score: 0.0,
                meta_json: Some(
                    r#"{"command":"npm test","exitCode":1,"stderr":"Bearer abcdefgh1234567890"}"#
                        .to_string(),
                ),
            },
        ]);
        store.enqueue_checkpoint(CheckpointInput {
            ts: base_ts + 10_000.0,
            reason: "TEST_PASS".to_string(),
            file_path: "src/lexer.ts".to_string(),
            content: "export const ok = 1;".to_string(),
        });

        let resume = store
            .query_resume_trail(base_ts + 1_800_000.0)
            .expect("query resume trail")
            .expect("resume trail should exist");
        let co_edits = store
            .query_co_edit_count("src/parser.ts")
            .expect("query co-edits");
        let checkpoints = store.scrub_at(10).expect("query checkpoints");
        let duck = store
            .query_rubber_duck_diff("src/lexer.ts", 140, 145)
            .expect("query rubber duck diff")
            .expect("green checkpoint should exist");

        assert_eq!(resume.file_path, "src/parser.ts");
        assert_eq!(resume.failed_command.as_deref(), Some("npm test"));
        assert!(
            resume
                .failed_output
                .as_deref()
                .is_some_and(|out| out.contains("[REDACTED_BEARER]"))
        );
        assert_eq!(co_edits, 1);
        assert_eq!(checkpoints.len(), 1);
        assert_eq!(duck.green_content, "export const ok = 1;");
    }
}
