//! @file types.rs
//!
//! @version 1.0.0
//! @author BleckWolf25
//! @license MIT
//!
//! @summary Shared FFI DTOs and domain enums for Wake telemetry, heuristics, and storage.
//!
//! @since 12/12/2026
//! @updated 12/12/2026
// ---------- IMPORTS
use std::fmt;

use serde::{Deserialize, Serialize};
use thiserror::Error;

// ---------- TYPES
/// Errors returned when parsing an unrecognized telemetry event kind string.
#[derive(Clone, Debug, Eq, Error, PartialEq)]
#[error("unsupported event kind: {raw}")]
pub struct ParseEventKindError {
    /// Raw event kind string received from an external caller or database row.
    pub raw: String,
}

/// Category of causal telemetry event recorded in local storage.
#[derive(Clone, Copy, Debug, Deserialize, Eq, Hash, Ord, PartialEq, PartialOrd, Serialize)]
pub enum EventKind {
    /// Buffer edit with structural AST delta score.
    #[serde(rename = "EDIT")]
    Edit,

    /// Active editor focus change.
    #[serde(rename = "FOCUS")]
    Focus,

    /// Terminal shell command completion with exit code.
    #[serde(rename = "CMD_END")]
    CmdEnd,

    /// Undo or redo buffer operation.
    #[serde(rename = "UNDO")]
    Undo,

    /// Git `HEAD` movement marker.
    #[serde(rename = "GIT_HEAD")]
    GitHead,
}

/// Deterministic cognitive state classified by the sliding-window engine.
#[derive(
    Clone, Copy, Debug, Default, Deserialize, Eq, Hash, Ord, PartialEq, PartialOrd, Serialize,
)]
pub enum CognitiveState {
    /// No recent editor or navigation activity.
    #[default]
    #[serde(rename = "IDLE")]
    Idle,

    /// Passive file navigation or low-cadence exploration.
    #[serde(rename = "EXPLORING")]
    Exploring,

    /// Sustained edit cadence with low behavioral entropy.
    #[serde(rename = "FLOW")]
    Flow,

    /// High-entropy file bouncing, undo oscillation, or failing command streak.
    #[serde(rename = "THRASH")]
    Thrash,
}

/// Reason a buffer snapshot checkpoint was captured.
#[derive(Clone, Debug, Deserialize, Eq, Hash, Ord, PartialEq, PartialOrd, Serialize)]
pub enum CheckpointTrigger {
    /// Captured automatically when a test command exits with code zero.
    TestPass,

    /// Captured immediately prior to a thrash fork recovery.
    PreThrash,

    /// Captured manually by user action.
    Manual,

    /// Unrecognized trigger label preserved from external data.
    Other(String),
}

/// Single causal event pushed across the FFI boundary into the engine and store.
#[cfg_attr(not(target_arch = "wasm32"), napi_derive::napi(object))]
#[derive(Clone, Debug, Deserialize, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct IngestEventInput {
    /// Unique identifier of the active editor session.
    pub session_id: String,

    /// Unix epoch timestamp in milliseconds.
    pub ts: f64,

    /// Event category (`EDIT`, `FOCUS`, `CMD_END`, `UNDO`, or `GIT_HEAD`).
    pub kind: String,

    /// Workspace-relative path of the associated file, if any.
    pub file_path: Option<String>,

    /// Enclosing declaration symbol name, if resolved.
    pub symbol_name: Option<String>,

    /// One-based start line of the edit or cursor location.
    pub line_start: Option<u32>,

    /// One-based end line of the edit or cursor location.
    pub line_end: Option<u32>,

    /// Normalized structural AST change weight.
    pub ast_delta_score: f64,

    /// Serialized, secret-scrubbed command or diagnostic metadata.
    pub meta_json: Option<String>,
}

/// Cognitive pulse evaluation emitted every 2 seconds for the status-bar cockpit.
#[cfg_attr(not(target_arch = "wasm32"), napi_derive::napi(object))]
#[derive(Clone, Debug, Deserialize, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PulseSnapshot {
    /// Active cognitive state (`IDLE`, `EXPLORING`, `FLOW`, or `THRASH`).
    pub state: String,

    /// Exponential moving average of active keystroke cadence.
    pub cadence_score: f64,

    /// Ratio of switches and undos to structural AST progress.
    pub entropy_ratio: f64,

    /// Whether Adaptive Flow Shield chrome collapse should be active.
    pub is_flow_shield_active: bool,

    /// Whether a thrash loop was detected in the rolling window.
    pub is_thrashing: bool,

    /// Human-readable description of the active thrash trigger, if any.
    pub thrash_reason: Option<String>,

    /// Workspace-relative file path associated with the thrash trigger.
    pub thrash_file_path: Option<String>,

    /// One-based start line of the churned span.
    pub thrash_line_start: Option<u32>,

    /// One-based end line of the churned span.
    pub thrash_line_end: Option<u32>,

    /// Twelve-bar oscilloscope amplitude history (`1..=10`).
    pub bars: Vec<u32>,

    /// Timestamp of the most recent recorded event in milliseconds.
    pub last_active_ts: f64,
}

/// Decompressed historical buffer checkpoint for `Ghost-Scrub` playback.
#[cfg_attr(not(target_arch = "wasm32"), napi_derive::napi(object))]
#[derive(Clone, Debug, Deserialize, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CheckpointRecord {
    /// Monotonic checkpoint row identifier.
    pub id: u32,

    /// Unix epoch timestamp in milliseconds when the snapshot was stored.
    pub ts: f64,

    /// Trigger reason label (`TEST_PASS`, `PRE_THRASH`, or `MANUAL`).
    pub trigger_reason: String,

    /// Workspace-relative file path of the captured buffer.
    pub file_path: String,

    /// Decompressed, secret-scrubbed file contents.
    pub content: String,

    /// Short display label combining trigger reason and file path.
    pub summary_label: String,
}

/// Reconstructed pre-idle working trail shown by Black-Box Resume.
#[cfg_attr(not(target_arch = "wasm32"), napi_derive::napi(object))]
#[derive(Clone, Debug, Deserialize, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ResumeTrail {
    /// Workspace-relative path of the last edited file.
    pub file_path: String,

    /// Enclosing symbol name of the last edit, if resolved.
    pub symbol_name: Option<String>,

    /// One-based start line of the last edit.
    pub line_start: u32,

    /// Last failing terminal command observed in the trailing window.
    pub failed_command: Option<String>,

    /// Scrubbed standard error output from the failing command, if recorded.
    pub failed_output: Option<String>,

    /// Recent clipboard snippet, if captured.
    pub clipboard_snippet: Option<String>,

    /// Timestamp of the last edit event in milliseconds.
    pub last_event_ts: f64,
}

/// Green-build snapshot and churn coordinates for a Rubber-Duck Gutter Diff.
#[cfg_attr(not(target_arch = "wasm32"), napi_derive::napi(object))]
#[derive(Clone, Debug, Deserialize, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RubberDuckDiff {
    /// Workspace-relative file path under comparison.
    pub file_path: String,

    /// Timestamp of the last `TEST_PASS` checkpoint in milliseconds.
    pub green_ts: f64,

    /// Decompressed buffer contents from the last green build.
    pub green_content: String,

    /// One-based start line of the churned span.
    pub churned_line_start: u32,

    /// One-based end line of the churned span.
    pub churned_line_end: u32,
}

/// Synthesized session changes and abandoned hypotheses since the last `HEAD` commit.
#[cfg_attr(not(target_arch = "wasm32"), napi_derive::napi(object))]
#[derive(Clone, Debug, Default, Deserialize, Eq, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DecisionTrailSummary {
    /// Sorted list of edited files surviving since `HEAD`.
    pub surviving_files: Vec<String>,

    /// Sorted list of touched declaration symbols since `HEAD`.
    pub surviving_symbols: Vec<String>,

    /// Files with repeated undo iterations suggesting rejected approaches.
    pub abandoned_hypotheses: Vec<String>,

    /// Unique non-zero terminal commands observed before the current state.
    pub failed_commands: Vec<String>,
}

/// Structural AST change weight and enclosing declaration metadata for an edit.
#[cfg_attr(not(target_arch = "wasm32"), napi_derive::napi(object))]
#[derive(Clone, Debug, Deserialize, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AstDeltaResult {
    /// Normalized structural change score in `0.0..=10.0`.
    pub ast_delta_score: f64,

    /// Enclosing declaration symbol name at the cursor line, if any.
    pub symbol_name: Option<String>,

    /// One-based start line of the enclosing declaration.
    pub line_start: Option<u32>,

    /// One-based end line of the enclosing declaration.
    pub line_end: Option<u32>,
}

/// Heuristic window and storage retention thresholds supplied to the state engine.
#[cfg_attr(not(target_arch = "wasm32"), napi_derive::napi(object))]
#[derive(Clone, Debug, Deserialize, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct HeuristicConfig {
    /// Continuous flow duration in milliseconds required before Flow Shield engages.
    pub flow_min_duration_ms: f64,

    /// Inactivity duration in milliseconds before Flow Shield releases.
    pub flow_idle_release_ms: f64,

    /// Rolling detection window in milliseconds for thrash loops.
    pub thrash_window_ms: f64,

    /// Rolling retention period in days for local `SQLite` telemetry.
    pub storage_ttl_days: u32,

    /// Maximum local `SQLite` file size in megabytes before pruning.
    pub storage_max_mb: u32,
}

// ---------- METHODS
impl EventKind {
    /// Parses a raw event kind string into a typed [`EventKind`].
    ///
    /// # Errors
    /// Returns [`ParseEventKindError`] if `raw` does not match a known event kind.
    pub fn parse(raw: &str) -> Result<Self, ParseEventKindError> {
        match raw {
            "EDIT" => Ok(Self::Edit),
            "FOCUS" => Ok(Self::Focus),
            "CMD_END" => Ok(Self::CmdEnd),
            "UNDO" => Ok(Self::Undo),
            "GIT_HEAD" => Ok(Self::GitHead),
            _ => Err(ParseEventKindError {
                raw: raw.to_string(),
            }),
        }
    }

    /// Returns the canonical wire representation of this event kind.
    #[must_use]
    pub const fn as_str(self) -> &'static str {
        match self {
            Self::Edit => "EDIT",
            Self::Focus => "FOCUS",
            Self::CmdEnd => "CMD_END",
            Self::Undo => "UNDO",
            Self::GitHead => "GIT_HEAD",
        }
    }
}

impl CognitiveState {
    /// Returns the canonical wire representation of this cognitive state.
    #[must_use]
    pub const fn as_str(self) -> &'static str {
        match self {
            Self::Idle => "IDLE",
            Self::Exploring => "EXPLORING",
            Self::Flow => "FLOW",
            Self::Thrash => "THRASH",
        }
    }
}

impl CheckpointTrigger {
    /// Parses a checkpoint trigger label, preserving unknown strings in [`Self::Other`].
    #[must_use]
    pub fn parse(raw: &str) -> Self {
        match raw {
            "TEST_PASS" => Self::TestPass,
            "PRE_THRASH" => Self::PreThrash,
            "MANUAL" => Self::Manual,
            other => Self::Other(other.to_string()),
        }
    }

    /// Returns the canonical wire representation of this checkpoint trigger.
    #[must_use]
    pub fn as_str(&self) -> &str {
        match self {
            Self::TestPass => "TEST_PASS",
            Self::PreThrash => "PRE_THRASH",
            Self::Manual => "MANUAL",
            Self::Other(label) => label,
        }
    }
}

// ---------- TRAIT IMPLEMENTATIONS
impl Default for HeuristicConfig {
    fn default() -> Self {
        Self {
            flow_min_duration_ms: 360_000.0,
            flow_idle_release_ms: 90_000.0,
            thrash_window_ms: 720_000.0,
            storage_ttl_days: 7,
            storage_max_mb: 150,
        }
    }
}

impl fmt::Display for EventKind {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(self.as_str())
    }
}

impl TryFrom<&str> for EventKind {
    type Error = ParseEventKindError;

    fn try_from(value: &str) -> Result<Self, Self::Error> {
        Self::parse(value)
    }
}

impl fmt::Display for CognitiveState {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(self.as_str())
    }
}

impl fmt::Display for CheckpointTrigger {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(self.as_str())
    }
}

// ---------- TESTS
#[cfg(test)]
mod tests {
    use super::*;

    // HAPPY PATH
    #[test]
    fn parses_known_event_kinds_and_roundtrips_wire_strings() {
        let kinds = [
            EventKind::Edit,
            EventKind::Focus,
            EventKind::CmdEnd,
            EventKind::Undo,
            EventKind::GitHead,
        ];

        for kind in kinds {
            let parsed = EventKind::parse(kind.as_str()).expect("known event kind should parse");
            assert_eq!(parsed, kind, "event kind should roundtrip cleanly");
        }
    }

    #[test]
    fn maps_cognitive_states_and_triggers_to_expected_labels() {
        assert_eq!(CognitiveState::Idle.as_str(), "IDLE");
        assert_eq!(CognitiveState::Flow.as_str(), "FLOW");
        assert_eq!(CheckpointTrigger::TestPass.as_str(), "TEST_PASS");
        assert_eq!(CheckpointTrigger::parse("CUSTOM").as_str(), "CUSTOM");
    }

    // ERRORS
    #[test]
    fn rejects_unknown_event_kind_with_descriptive_error() {
        let err = EventKind::parse("UNKNOWN").expect_err("unknown kind should fail");

        assert_eq!(
            err,
            ParseEventKindError {
                raw: "UNKNOWN".to_string(),
            }
        );
    }
}
