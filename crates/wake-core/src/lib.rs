//! @file lib.rs
//!
//! @version 1.0.0
//! @author BleckWolf25
//! @license MIT
//!
//! @summary Crate root and N-API / WASM FFI bindings for `wake-core`.
//!
//! @description
//! Exposes Tree-sitter AST delta analysis, deterministic cognitive heuristics, secret scrubbing,
//! and local SQLite WAL persistence across native N-API v9 and WASM targets.
//!
//! @since 12/12/2026
//! @updated 12/12/2026
// ---------- DENY
#![deny(rustdoc::broken_intra_doc_links)]
#![deny(unsafe_op_in_unsafe_fn)]
#![warn(missing_docs)]

// ---------- IMPORTS
#[cfg(not(target_arch = "wasm32"))]
use std::sync::{Mutex, OnceLock};

#[cfg(not(target_arch = "wasm32"))]
use napi::{Error as NapiError, bindgen_prelude::Result as NapiResult};
#[cfg(not(target_arch = "wasm32"))]
use napi_derive::napi;

/// Incremental `Tree-sitter` AST diffing and enclosing declaration lookup.
#[cfg_attr(target_arch = "wasm32", allow(dead_code))]
pub mod ast_diff;

/// Sliding-window cognitive state machine and Levenshtein command matcher.
#[cfg_attr(target_arch = "wasm32", allow(dead_code))]
pub mod heuristics;

/// In-memory secret scrubber executed prior to persistence.
#[cfg_attr(target_arch = "wasm32", allow(dead_code))]
pub mod sanitizer;

/// Background-thread `SQLite` WAL and Zstd checkpoint store.
#[cfg(not(target_arch = "wasm32"))]
pub mod storage;

/// Shared FFI DTOs and typed domain enums.
pub mod types;

#[cfg(target_arch = "wasm32")]
use crate::heuristics::levenshtein_distance;
#[cfg(not(target_arch = "wasm32"))]
use crate::{
    heuristics::CognitiveEngine,
    storage::{CheckpointInput, PrunePolicy, WorkspaceStore},
    types::{
        AstDeltaResult, CheckpointRecord, DecisionTrailSummary, HeuristicConfig, IngestEventInput,
        PulseSnapshot, ResumeTrail, RubberDuckDiff,
    },
};

// ---------- CONSTANTS
#[cfg(not(target_arch = "wasm32"))]
static RUNTIME: OnceLock<Mutex<CoreRuntime>> = OnceLock::new();

// ---------- TYPES
#[cfg(not(target_arch = "wasm32"))]
struct CoreRuntime {
    engine: CognitiveEngine,
    store: Option<WorkspaceStore>,
    config: HeuristicConfig,
}

// ---------- FUNCTIONS
#[cfg(not(target_arch = "wasm32"))]
fn runtime() -> &'static Mutex<CoreRuntime> {
    RUNTIME.get_or_init(|| {
        let config = HeuristicConfig::default();
        Mutex::new(CoreRuntime {
            engine: CognitiveEngine::new(config.clone()),
            store: None,
            config,
        })
    })
}

#[cfg(not(target_arch = "wasm32"))]
fn lock_err() -> NapiError {
    NapiError::from_reason("Failed to acquire runtime lock.")
}

/// Initializes the workspace `SQLite` store and updates engine thresholds.
///
/// # Errors
/// Returns an error if the runtime mutex is poisoned or the workspace store fails to open.
#[cfg(not(target_arch = "wasm32"))]
#[allow(clippy::needless_pass_by_value)] // N-API FFI receives owned JS strings.
#[napi]
pub fn init_workspace(
    workspace_uri: String,
    storage_root: String,
    config: HeuristicConfig,
) -> NapiResult<bool> {
    let mut guard = runtime().lock().map_err(|_| lock_err())?;
    let store = WorkspaceStore::open(&workspace_uri, &storage_root)
        .map_err(|err| NapiError::from_reason(err.to_string()))?;
    guard.engine.update_config(config.clone());
    guard.config = config;
    guard.store = Some(store);
    Ok(true)
}

/// Pushes a batch of telemetry events into the cognitive engine and background store.
///
/// # Errors
/// Returns an error if the runtime mutex is poisoned.
#[cfg(not(target_arch = "wasm32"))]
#[napi]
pub fn ingest_batch(events: Vec<IngestEventInput>) -> NapiResult<u32> {
    let mut guard = runtime().lock().map_err(|_| lock_err())?;
    let count = u32::try_from(events.len()).unwrap_or(u32::MAX);
    guard.engine.push_events(&events);
    if let Some(store) = guard.store.as_ref() {
        store.enqueue_batch(events);
    }
    Ok(count)
}

/// Evaluates the cognitive state and seismograph amplitudes at `now_ts`.
///
/// # Errors
/// Returns an error if the runtime mutex is poisoned.
#[cfg(not(target_arch = "wasm32"))]
#[napi]
pub fn get_pulse(now_ts: f64) -> NapiResult<PulseSnapshot> {
    Ok(runtime()
        .lock()
        .map_err(|_| lock_err())?
        .engine
        .evaluate(now_ts))
}

/// Returns up to `limit` recent checkpoints ordered chronologically.
///
/// # Errors
/// Returns an error if the runtime mutex is poisoned or querying `SQLite` fails.
#[cfg(not(target_arch = "wasm32"))]
#[napi]
pub fn scrub_at(limit: u32) -> NapiResult<Vec<CheckpointRecord>> {
    let guard = runtime().lock().map_err(|_| lock_err())?;
    let Some(store) = guard.store.as_ref() else {
        return Ok(Vec::new());
    };
    store
        .scrub_at(limit)
        .map_err(|err| NapiError::from_reason(err.to_string()))
}

/// Queues a buffer snapshot checkpoint for scrubbing, compression, and persistence.
///
/// # Errors
/// Returns an error if the runtime mutex is poisoned.
#[cfg(not(target_arch = "wasm32"))]
#[napi]
pub fn save_checkpoint(
    ts: f64,
    trigger_reason: String,
    file_path: String,
    content: String,
) -> NapiResult<()> {
    let guard = runtime().lock().map_err(|_| lock_err())?;
    if let Some(store) = guard.store.as_ref() {
        store.enqueue_checkpoint(CheckpointInput {
            ts,
            reason: trigger_reason,
            file_path,
            content,
        });
    }
    Ok(())
}

/// Reconstructs the trailing context prior to `before_ts`.
///
/// # Errors
/// Returns an error if the runtime mutex is poisoned or querying `SQLite` fails.
#[cfg(not(target_arch = "wasm32"))]
#[napi]
pub fn query_resume_trail(before_ts: f64) -> NapiResult<Option<ResumeTrail>> {
    let guard = runtime().lock().map_err(|_| lock_err())?;
    let Some(store) = guard.store.as_ref() else {
        return Ok(None);
    };
    store
        .query_resume_trail(before_ts)
        .map_err(|err| NapiError::from_reason(err.to_string()))
}

/// Returns the number of historical co-edit partners recorded for `file_path`.
///
/// # Errors
/// Returns an error if the runtime mutex is poisoned or querying `SQLite` fails.
#[cfg(not(target_arch = "wasm32"))]
#[allow(clippy::needless_pass_by_value)] // N-API FFI receives owned JS strings.
#[napi]
pub fn query_co_edit_count(file_path: String) -> NapiResult<u32> {
    let guard = runtime().lock().map_err(|_| lock_err())?;
    let Some(store) = guard.store.as_ref() else {
        return Ok(0);
    };
    store
        .query_co_edit_count(&file_path)
        .map_err(|err| NapiError::from_reason(err.to_string()))
}

/// Returns the latest `TEST_PASS` snapshot for `file_path` alongside churn coordinates.
///
/// # Errors
/// Returns an error if the runtime mutex is poisoned or querying `SQLite` fails.
#[cfg(not(target_arch = "wasm32"))]
#[allow(clippy::needless_pass_by_value)] // N-API FFI receives owned JS strings.
#[napi]
pub fn query_rubber_duck_diff(
    file_path: String,
    churned_line_start: u32,
    churned_line_end: u32,
) -> NapiResult<Option<RubberDuckDiff>> {
    let guard = runtime().lock().map_err(|_| lock_err())?;
    let Some(store) = guard.store.as_ref() else {
        return Ok(None);
    };
    store
        .query_rubber_duck_diff(&file_path, churned_line_start, churned_line_end)
        .map_err(|err| NapiError::from_reason(err.to_string()))
}

/// Synthesizes surviving changes, abandoned hypotheses, and failures since `HEAD`.
///
/// # Errors
/// Returns an error if the runtime mutex is poisoned or querying `SQLite` fails.
#[cfg(not(target_arch = "wasm32"))]
#[napi]
pub fn synthesize_decision_trail() -> NapiResult<DecisionTrailSummary> {
    let guard = runtime().lock().map_err(|_| lock_err())?;
    let Some(store) = guard.store.as_ref() else {
        return Ok(DecisionTrailSummary::default());
    };
    store
        .synthesize_decision_trail()
        .map_err(|err| NapiError::from_reason(err.to_string()))
}

/// Computes normalized structural AST delta and enclosing declaration metadata.
#[cfg(not(target_arch = "wasm32"))]
#[allow(clippy::needless_pass_by_value)] // N-API FFI receives owned JS strings.
#[must_use]
#[napi]
pub fn compute_ast_delta(
    file_path: String,
    prev_text: String,
    next_text: String,
    cursor_line: u32,
) -> AstDeltaResult {
    ast_diff::compute_ast_delta(&file_path, &prev_text, &next_text, cursor_line)
}

/// Redacts secrets from `raw_text` before storage.
#[cfg(not(target_arch = "wasm32"))]
#[allow(clippy::needless_pass_by_value)] // N-API FFI receives owned JS strings.
#[must_use]
#[napi]
pub fn scrub_secrets(raw_text: String) -> String {
    sanitizer::scrub_secrets(&raw_text)
}

/// Queues storage pruning against the configured TTL and size ceiling.
///
/// # Errors
/// Returns an error if the runtime mutex is poisoned.
#[cfg(not(target_arch = "wasm32"))]
#[napi]
pub fn prune_storage(now_ts: f64) -> NapiResult<()> {
    let guard = runtime().lock().map_err(|_| lock_err())?;
    if let Some(store) = guard.store.as_ref() {
        store.enqueue_prune(PrunePolicy {
            now_ts,
            ttl_days: guard.config.storage_ttl_days,
            max_mb: guard.config.storage_max_mb,
        });
    }
    Ok(())
}

/// Flushes and closes the active workspace store.
///
/// # Errors
/// Returns an error if the runtime mutex is poisoned.
#[cfg(not(target_arch = "wasm32"))]
#[napi]
pub fn shutdown() -> NapiResult<()> {
    runtime().lock().map_err(|_| lock_err())?.store = None;
    Ok(())
}

/// Computes the Levenshtein edit distance across the WASM C-ABI boundary.
///
/// # Safety
/// The caller must ensure that whenever `left_len > 0`, `left_ptr` is non-null and valid for
/// `left_len` readable bytes in WASM linear memory, and similarly for `right_ptr` and `right_len`.
#[cfg(target_arch = "wasm32")]
#[must_use]
#[unsafe(no_mangle)]
pub unsafe extern "C" fn wake_wasm_levenshtein(
    left_ptr: *const u8,
    left_len: usize,
    right_ptr: *const u8,
    right_len: usize,
) -> u32 {
    let left_bytes = if left_len == 0 || left_ptr.is_null() {
        &[]
    } else {
        // SAFETY: Caller guarantees `left_ptr` is valid for `left_len` bytes.
        unsafe { std::slice::from_raw_parts(left_ptr, left_len) }
    };
    let right_bytes = if right_len == 0 || right_ptr.is_null() {
        &[]
    } else {
        // SAFETY: Caller guarantees `right_ptr` is valid for `right_len` bytes.
        unsafe { std::slice::from_raw_parts(right_ptr, right_len) }
    };

    let left = std::str::from_utf8(left_bytes).unwrap_or("");
    let right = std::str::from_utf8(right_bytes).unwrap_or("");
    u32::try_from(levenshtein_distance(left, right)).unwrap_or(u32::MAX)
}

// ---------- TESTS
#[cfg(all(test, not(target_arch = "wasm32")))]
mod tests {
    use super::*;

    // HAPPY PATH
    #[test]
    fn exposes_scrubbing_and_ast_delta_entrypoints() {
        let scrubbed = scrub_secrets("Bearer supersecrettoken123".to_string());
        let delta = compute_ast_delta(
            "src/a.rs".to_string(),
            "fn a() {}".to_string(),
            "fn a() { let x = 1; }".to_string(),
            1,
        );

        assert_eq!(scrubbed, "Bearer [REDACTED_BEARER]");
        assert!(delta.ast_delta_score > 0.0, "body edit should score > 0");
    }
}
