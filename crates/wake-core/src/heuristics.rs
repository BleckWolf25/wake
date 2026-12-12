//! @file heuristics.rs
//!
//! @version 1.0.0
//! @author BleckWolf25
//! @license MIT
//!
//! @summary Deterministic cognitive state machine and Levenshtein command matcher.
//!
//! @description
//! Evaluates sliding-window typing cadence, behavioral entropy ratio, thrash loops, flow shield
//! engagement thresholds, and 12-bar seismograph amplitudes.
//!
//! @since 12/12/2026
//! @updated 12/12/2026
// ---------- IMPORTS
use std::collections::{HashMap, HashSet, VecDeque};

use crate::types::{CognitiveState, EventKind, HeuristicConfig, IngestEventInput, PulseSnapshot};

// ---------- CONSTANTS
const MAX_EVENTS: usize = 2048;
const MIN_DT_MS: f64 = 200.0;
const MAX_DT_MS: f64 = 4000.0;
const CADENCE_ALPHA: f64 = 0.25;
const BAR_COUNT: usize = 12;
const MIN_FILE_SWITCHES_FOR_THRASH: usize = 8;
const MIN_UNDOS_FOR_THRASH: usize = 4;
const UNDO_LINE_SPAN: u32 = 15;
const MIN_FAILED_CMDS_FOR_THRASH: usize = 4;
const MAX_CMD_LEVENSHTEIN: usize = 6;

// ---------- TYPES
/// Stateful sliding-window cognitive state evaluator.
#[derive(Debug)]
pub struct CognitiveEngine {
    recent: VecDeque<IngestEventInput>,
    cadence_ema: f64,
    last_edit_ts: Option<f64>,
    last_active_ts: f64,
    flow_started_ts: Option<f64>,
    bars: VecDeque<u32>,
    config: HeuristicConfig,
}

#[derive(Clone, Copy, Debug)]
struct StateEvalInput {
    now_ts: f64,
    idle_ms: f64,
    cadence: f64,
    entropy: f64,
    is_thrashing: bool,
    is_window_empty: bool,
}

#[derive(Clone, Debug)]
struct CmdMeta {
    command: String,
    exit_code: i32,
}

#[derive(Debug)]
struct ThrashMatch {
    reason: String,
    file_path: Option<String>,
    line_start: Option<u32>,
    line_end: Option<u32>,
}

// ---------- METHODS
impl CognitiveEngine {
    /// Creates a new cognitive engine initialized with the given heuristic configuration.
    #[must_use]
    pub fn new(config: HeuristicConfig) -> Self {
        Self {
            recent: VecDeque::with_capacity(MAX_EVENTS),
            cadence_ema: 0.0,
            last_edit_ts: None,
            last_active_ts: 0.0,
            flow_started_ts: None,
            bars: VecDeque::from(vec![1u32; BAR_COUNT]),
            config,
        }
    }

    /// Replaces the active heuristic configuration.
    pub fn update_config(&mut self, config: HeuristicConfig) {
        self.config = config;
    }

    /// Pushes a batch of ingested events into the rolling heuristic window.
    pub fn push_events(&mut self, events: &[IngestEventInput]) {
        for ev in events {
            if ev.ts > self.last_active_ts {
                self.last_active_ts = ev.ts;
            }
            if let Ok(kind) = EventKind::parse(&ev.kind) {
                match kind {
                    EventKind::Edit => self.record_edit_cadence(ev.ts),
                    EventKind::CmdEnd => {
                        if parse_cmd(ev.meta_json.as_deref()).is_some_and(|cmd| cmd.exit_code != 0)
                        {
                            self.flow_started_ts = None;
                        }
                    }
                    EventKind::Focus | EventKind::Undo | EventKind::GitHead => {}
                }
            }
            if self.recent.len() >= MAX_EVENTS {
                self.recent.pop_front();
            }
            self.recent.push_back(ev.clone());
        }
    }

    /// Evaluates the current cognitive state and updates the 12-bar seismograph history.
    #[must_use]
    pub fn evaluate(&mut self, now_ts: f64) -> PulseSnapshot {
        let retention_floor = now_ts - (self.config.thrash_window_ms * 2.0);
        while self
            .recent
            .front()
            .is_some_and(|ev| ev.ts < retention_floor)
        {
            self.recent.pop_front();
        }

        let start = now_ts - self.config.thrash_window_ms;
        let win: Vec<&IngestEventInput> = self.recent.iter().filter(|ev| ev.ts >= start).collect();
        let idle_ms = if self.last_active_ts > 0.0 {
            (now_ts - self.last_active_ts).max(0.0)
        } else {
            f64::MAX
        };

        let (entropy, cadence) = self.compute_window_metrics(&win, idle_ms);
        let thrash = detect_thrash(&win);
        let is_thrashing = thrash.is_some();
        let state = self.classify_state(StateEvalInput {
            now_ts,
            idle_ms,
            cadence,
            entropy,
            is_thrashing,
            is_window_empty: win.is_empty(),
        });

        let is_flow_shield_active = state == CognitiveState::Flow
            && self
                .flow_started_ts
                .is_some_and(|started| now_ts - started >= self.config.flow_min_duration_ms);

        self.push_bar(bar_for_state(state, cadence, entropy));

        let (thrash_reason, thrash_file_path, thrash_line_start, thrash_line_end) = match thrash {
            Some(found) => (
                Some(found.reason),
                found.file_path,
                found.line_start,
                found.line_end,
            ),
            None => (None, None, None, None),
        };

        PulseSnapshot {
            state: state.as_str().to_string(),
            cadence_score: (cadence * 100.0).round() / 100.0,
            entropy_ratio: (entropy * 100.0).round() / 100.0,
            is_flow_shield_active,
            is_thrashing,
            thrash_reason,
            thrash_file_path,
            thrash_line_start,
            thrash_line_end,
            bars: self.bars.iter().copied().collect(),
            last_active_ts: self.last_active_ts,
        }
    }

    fn record_edit_cadence(&mut self, ts: f64) {
        if let Some(prev) = self.last_edit_ts {
            let dt = ts - prev;
            if (MIN_DT_MS..=MAX_DT_MS).contains(&dt) {
                let inst = 1.0 - ((dt - MIN_DT_MS) / (MAX_DT_MS - MIN_DT_MS));
                self.cadence_ema =
                    (CADENCE_ALPHA * inst) + ((1.0 - CADENCE_ALPHA) * self.cadence_ema);
            }
        }
        self.last_edit_ts = Some(ts);
    }

    fn compute_window_metrics(&self, win: &[&IngestEventInput], idle_ms: f64) -> (f64, f64) {
        let mut switches = 0u32;
        let mut undos = 0u32;
        let mut ast_sum = 0.0;
        let mut prev_fp: Option<&str> = None;

        for ev in win {
            let Ok(kind) = EventKind::parse(&ev.kind) else {
                continue;
            };
            match kind {
                EventKind::Focus => {
                    if let Some(fp) = ev.file_path.as_deref() {
                        if prev_fp.is_some_and(|prev| prev != fp) {
                            switches = switches.saturating_add(1);
                        }
                        prev_fp = Some(fp);
                    }
                }
                EventKind::Undo => undos = undos.saturating_add(1),
                EventKind::Edit => ast_sum += ev.ast_delta_score.max(0.0),
                EventKind::CmdEnd | EventKind::GitHead => {}
            }
        }

        let entropy = f64::from(switches.saturating_add(undos)) / ast_sum.max(1.0);
        let cadence = if idle_ms > self.config.flow_idle_release_ms {
            0.0
        } else {
            self.cadence_ema
        };
        (entropy, cadence)
    }

    fn classify_state(&mut self, input: StateEvalInput) -> CognitiveState {
        if input.is_thrashing {
            self.flow_started_ts = None;
            return CognitiveState::Thrash;
        }
        if input.idle_ms > self.config.flow_idle_release_ms {
            self.flow_started_ts = None;
            return CognitiveState::Idle;
        }
        if input.cadence >= 0.45 && input.entropy < 0.45 {
            if self.flow_started_ts.is_none() {
                self.flow_started_ts = Some(input.now_ts);
            }
            return CognitiveState::Flow;
        }

        self.flow_started_ts = None;
        if input.is_window_empty {
            CognitiveState::Idle
        } else {
            CognitiveState::Exploring
        }
    }

    fn push_bar(&mut self, bar: u32) {
        if self.bars.len() >= BAR_COUNT {
            self.bars.pop_front();
        }
        self.bars.push_back(bar);
    }
}

// ---------- FUNCTIONS
/// Computes the Levenshtein edit distance between two strings.
#[must_use]
pub fn levenshtein_distance(lhs: &str, rhs: &str) -> usize {
    let left_chars: Vec<char> = lhs.chars().collect();
    let right_chars: Vec<char> = rhs.chars().collect();
    if left_chars.is_empty() {
        return right_chars.len();
    }
    if right_chars.is_empty() {
        return left_chars.len();
    }

    let mut prev: Vec<usize> = (0..=right_chars.len()).collect();
    let mut curr = vec![0usize; right_chars.len() + 1];
    for (i, ch_left) in left_chars.iter().enumerate() {
        curr[0] = i + 1;
        for (j, ch_right) in right_chars.iter().enumerate() {
            curr[j + 1] = (prev[j + 1] + 1)
                .min(curr[j] + 1)
                .min(prev[j] + usize::from(ch_left != ch_right));
        }
        std::mem::swap(&mut prev, &mut curr);
    }

    prev[right_chars.len()]
}

fn parse_cmd(meta: Option<&str>) -> Option<CmdMeta> {
    let val: serde_json::Value = serde_json::from_str(meta?).ok()?;
    let command = val.get("command")?.as_str()?.trim().to_string();
    let exit_code = i32::try_from(val.get("exitCode")?.as_i64()?).ok()?;
    Some(CmdMeta { command, exit_code })
}

fn bar_for_state(state: CognitiveState, cadence: f64, entropy: f64) -> u32 {
    match state {
        CognitiveState::Idle => 1,
        CognitiveState::Exploring => clamp_bar_level(cadence * 4.0, 1, 5),
        CognitiveState::Flow => clamp_bar_level((cadence * 7.0) + 2.0, 3, 9),
        CognitiveState::Thrash => clamp_bar_level((entropy * 3.0) + 6.0, 6, 10),
    }
}

#[allow(clippy::cast_possible_truncation, clippy::cast_sign_loss)]
fn clamp_bar_level(value: f64, min_val: u32, max_val: u32) -> u32 {
    if !value.is_finite() {
        return min_val;
    }
    // Rounded value is clamped to non-negative u32 bounds before casting.
    value.round().clamp(f64::from(min_val), f64::from(max_val)) as u32
}

fn detect_thrash(events: &[&IngestEventInput]) -> Option<ThrashMatch> {
    let mut focus = Vec::new();
    let mut ast_by_file: HashMap<&str, f64> = HashMap::new();
    let mut undos_by_file: HashMap<&str, Vec<u32>> = HashMap::new();
    let mut cmds = Vec::new();

    for ev in events {
        let Ok(kind) = EventKind::parse(&ev.kind) else {
            continue;
        };
        match kind {
            EventKind::Focus => {
                if let Some(fp) = ev
                    .file_path
                    .as_deref()
                    .filter(|&path| focus.last().copied() != Some(path))
                {
                    focus.push(fp);
                }
            }
            EventKind::Edit => {
                if let Some(fp) = ev.file_path.as_deref() {
                    *ast_by_file.entry(fp).or_insert(0.0) += ev.ast_delta_score;
                }
            }
            EventKind::Undo => {
                if let (Some(fp), Some(line)) = (ev.file_path.as_deref(), ev.line_start) {
                    undos_by_file.entry(fp).or_default().push(line);
                }
            }
            EventKind::CmdEnd => {
                if let Some(cmd) = parse_cmd(ev.meta_json.as_deref()) {
                    cmds.push(cmd);
                }
            }
            EventKind::GitHead => {}
        }
    }

    detect_file_bounce(&focus, &ast_by_file)
        .or_else(|| detect_undo_oscillation(undos_by_file))
        .or_else(|| detect_failed_command_streak(events, &cmds))
}

fn detect_file_bounce(focus: &[&str], ast_by_file: &HashMap<&str, f64>) -> Option<ThrashMatch> {
    if focus.len() <= MIN_FILE_SWITCHES_FOR_THRASH {
        return None;
    }
    let tail = &focus[focus.len() - (MIN_FILE_SWITCHES_FOR_THRASH + 1)..];
    let unique: HashSet<&str> = tail.iter().copied().collect();
    if !(2..=3).contains(&unique.len()) {
        return None;
    }

    let net_ast: f64 = unique
        .iter()
        .map(|file| ast_by_file.get(file).copied().unwrap_or(0.0))
        .sum();
    if net_ast > 0.001 {
        return None;
    }

    Some(ThrashMatch {
        reason: "Repeated file switching with zero net AST structural change".to_string(),
        file_path: tail.last().map(|&s| s.to_string()),
        line_start: Some(1),
        line_end: Some(1),
    })
}

fn detect_undo_oscillation(undos_by_file: HashMap<&str, Vec<u32>>) -> Option<ThrashMatch> {
    for (file_path, mut lines) in undos_by_file {
        if lines.len() < MIN_UNDOS_FOR_THRASH {
            continue;
        }
        lines.sort_unstable();
        for win in lines.windows(MIN_UNDOS_FOR_THRASH) {
            if win[MIN_UNDOS_FOR_THRASH - 1].saturating_sub(win[0]) <= UNDO_LINE_SPAN {
                return Some(ThrashMatch {
                    reason: "Undo/redo oscillation detected inside a tight line span".to_string(),
                    file_path: Some(file_path.to_string()),
                    line_start: Some(win[0]),
                    line_end: Some(win[MIN_UNDOS_FOR_THRASH - 1]),
                });
            }
        }
    }
    None
}

fn detect_failed_command_streak(
    events: &[&IngestEventInput],
    cmds: &[CmdMeta],
) -> Option<ThrashMatch> {
    let mut streak: Vec<&CmdMeta> = Vec::new();
    for cmd in cmds.iter().rev() {
        if cmd.exit_code == 0 {
            break;
        }
        if streak.first().is_none_or(|anchor| {
            levenshtein_distance(&anchor.command, &cmd.command) < MAX_CMD_LEVENSHTEIN
        }) {
            streak.push(cmd);
        } else {
            break;
        }
    }

    if streak.len() < MIN_FAILED_CMDS_FOR_THRASH {
        return None;
    }

    let last_file = events
        .iter()
        .rev()
        .find(|ev| ev.kind == EventKind::Edit.as_str())
        .and_then(|ev| ev.file_path.clone());

    Some(ThrashMatch {
        reason: "Consecutive failing runs of near-identical terminal commands".to_string(),
        file_path: last_file,
        line_start: Some(1),
        line_end: Some(1),
    })
}

// ---------- TESTS
#[cfg(test)]
mod tests {
    use super::*;

    fn edit_event(ts: f64, file_path: &str, ast_delta_score: f64) -> IngestEventInput {
        IngestEventInput {
            session_id: "s1".to_string(),
            ts,
            kind: "EDIT".to_string(),
            file_path: Some(file_path.to_string()),
            symbol_name: Some("parseToken".to_string()),
            line_start: Some(10),
            line_end: Some(12),
            ast_delta_score,
            meta_json: None,
        }
    }

    fn cmd_event(ts: f64, command: &str, exit_code: i32) -> IngestEventInput {
        IngestEventInput {
            session_id: "s1".to_string(),
            ts,
            kind: "CMD_END".to_string(),
            file_path: None,
            symbol_name: None,
            line_start: None,
            line_end: None,
            ast_delta_score: 0.0,
            meta_json: Some(format!(
                r#"{{"command":"{command}","exitCode":{exit_code}}}"#
            )),
        }
    }

    // HAPPY PATH
    #[test]
    fn measures_levenshtein_distance_for_similar_commands() {
        let distance = levenshtein_distance("npm test -- lexer", "npm test -- parser");

        assert_eq!(distance, 4, "lexer -> parser requires four edits");
    }

    #[test]
    fn activates_flow_shield_after_sustained_steady_cadence() {
        let mut engine = CognitiveEngine::new(HeuristicConfig::default());
        let start = 1_000_000.0;

        for i in 0..12 {
            engine.push_events(&[edit_event(
                start + f64::from(i) * 600.0,
                "src/lexer.ts",
                1.5,
            )]);
        }
        let initial = engine.evaluate(start + 7_000.0);

        for i in 1..=8 {
            engine.push_events(&[edit_event(
                start + 7_000.0 + f64::from(i) * 50_000.0,
                "src/lexer.ts",
                1.2,
            )]);
        }
        let sustained = engine.evaluate(start + 410_000.0);

        assert_eq!(initial.state, "FLOW");
        assert!(!initial.is_flow_shield_active);
        assert_eq!(sustained.state, "FLOW");
        assert!(sustained.is_flow_shield_active);
    }

    // EDGE CASES
    #[test]
    fn triggers_thrash_after_four_similar_failing_commands() {
        let mut engine = CognitiveEngine::new(HeuristicConfig::default());
        let start = 2_000_000.0;

        engine.push_events(&[
            edit_event(start, "src/parser.ts", 1.0),
            cmd_event(start + 1_000.0, "npm test -- parser", 1),
            cmd_event(start + 2_000.0, "npm test -- parser", 1),
            cmd_event(start + 3_000.0, "npm test -- parser -t", 1),
            cmd_event(start + 4_000.0, "npm test -- parser", 1),
        ]);

        let pulse = engine.evaluate(start + 5_000.0);

        assert_eq!(pulse.state, "THRASH");
        assert!(pulse.is_thrashing);
        assert_eq!(pulse.thrash_file_path.as_deref(), Some("src/parser.ts"));
    }
}
