//! @file ast_diff.rs
//!
//! @version 1.0.0
//! @author BleckWolf25
//! @license MIT
//!
//! @summary Tree-sitter incremental CST diffing and enclosing symbol lookup.
//!
//! @since 12/12/2026
//! @updated 12/12/2026
// ---------- IMPORTS
#[cfg(not(target_arch = "wasm32"))]
use std::collections::HashMap;
#[cfg(not(target_arch = "wasm32"))]
use std::path::Path;

#[cfg(not(target_arch = "wasm32"))]
use tree_sitter::{Language, Node, Parser, Tree};

use crate::types::AstDeltaResult;

// ---------- FUNCTIONS
/// Computes a normalized structural AST delta and enclosing declaration metadata.
#[must_use]
pub fn compute_ast_delta(
    file_path: &str,
    prev_text: &str,
    next_text: &str,
    cursor_line: u32,
) -> AstDeltaResult {
    #[cfg(not(target_arch = "wasm32"))]
    if let Some(native) = compute_native(file_path, prev_text, next_text, cursor_line) {
        return native;
    }

    #[cfg(target_arch = "wasm32")]
    let _ = (file_path, cursor_line);

    compute_token_fallback(prev_text, next_text)
}

#[cfg(not(target_arch = "wasm32"))]
fn compute_native(
    file_path: &str,
    prev: &str,
    next: &str,
    cursor_line: u32,
) -> Option<AstDeltaResult> {
    let lang = language_for_path(file_path)?;
    let prev_tree = parse_tree(prev, &lang)?;
    let next_tree = parse_tree(next, &lang)?;

    let prev_hist = collect_histogram(&prev_tree);
    let next_hist = collect_histogram(&next_tree);
    let (delta, total) = histogram_distance(&prev_hist, &next_hist);

    let score = if delta == 0 {
        0.0
    } else {
        ((f64::from(delta) / f64::from(total.max(1))) * 10.0).min(10.0)
    };

    let target_row = usize::try_from(cursor_line.saturating_sub(1)).unwrap_or(usize::MAX);
    let (symbol_name, line_start, line_end) = enclosing_symbol(&next_tree, next, target_row);

    Some(AstDeltaResult {
        ast_delta_score: (score * 1000.0).round() / 1000.0,
        symbol_name,
        line_start,
        line_end,
    })
}

#[cfg(not(target_arch = "wasm32"))]
fn language_for_path(file_path: &str) -> Option<Language> {
    let ext = Path::new(file_path)
        .extension()
        .and_then(|e| e.to_str())
        .map(str::to_ascii_lowercase)?;

    match ext.as_str() {
        "tsx" => Some(tree_sitter_typescript::LANGUAGE_TSX.into()),
        "ts" | "mts" | "cts" => Some(tree_sitter_typescript::LANGUAGE_TYPESCRIPT.into()),
        "js" | "jsx" | "mjs" | "cjs" => Some(tree_sitter_javascript::LANGUAGE.into()),
        "rs" => Some(tree_sitter_rust::LANGUAGE.into()),
        "py" => Some(tree_sitter_python::LANGUAGE.into()),
        _ => None,
    }
}

#[cfg(not(target_arch = "wasm32"))]
fn parse_tree(src: &str, lang: &Language) -> Option<Tree> {
    let mut parser = Parser::new();
    parser.set_language(lang).ok()?;
    parser.parse(src, None)
}

#[cfg(not(target_arch = "wasm32"))]
fn collect_histogram(tree: &Tree) -> HashMap<&'static str, u32> {
    let mut hist = HashMap::new();
    let mut cursor = tree.walk();

    loop {
        let node = cursor.node();
        let kind = node.kind();
        if node.is_named() && !matches!(kind, "comment" | "line_comment" | "block_comment") {
            let count = hist.entry(kind).or_insert(0u32);
            *count = count.saturating_add(1);
        }

        if cursor.goto_first_child() {
            continue;
        }
        while !cursor.goto_next_sibling() {
            if !cursor.goto_parent() {
                return hist;
            }
        }
    }
}

#[cfg(not(target_arch = "wasm32"))]
fn histogram_distance(
    prev: &HashMap<&'static str, u32>,
    next: &HashMap<&'static str, u32>,
) -> (u32, u32) {
    let mut delta = 0u32;
    let mut total = 0u32;

    for (kind, &next_count) in next {
        total = total.saturating_add(next_count);
        let prev_count = prev.get(kind).copied().unwrap_or(0);
        delta = delta.saturating_add(next_count.abs_diff(prev_count));
    }
    for (kind, &prev_count) in prev {
        if !next.contains_key(kind) {
            delta = delta.saturating_add(prev_count);
        }
    }

    (delta, total)
}

#[cfg(not(target_arch = "wasm32"))]
fn is_declaration_kind(kind: &str) -> bool {
    matches!(
        kind,
        "function_declaration"
            | "function_definition"
            | "function_item"
            | "method_definition"
            | "class_declaration"
            | "class_definition"
            | "struct_item"
            | "enum_item"
            | "trait_item"
            | "impl_item"
            | "variable_declarator"
    )
}

#[cfg(not(target_arch = "wasm32"))]
fn extract_symbol_name(node: Node<'_>, src: &str) -> Option<String> {
    let name_node = node
        .child_by_field_name("name")
        .or_else(|| node.child_by_field_name("type"))?;

    name_node
        .utf8_text(src.as_bytes())
        .ok()
        .map(str::trim)
        .filter(|text| !text.is_empty())
        .map(str::to_string)
}

#[cfg(not(target_arch = "wasm32"))]
fn enclosing_symbol(
    tree: &Tree,
    src: &str,
    row: usize,
) -> (Option<String>, Option<u32>, Option<u32>) {
    let mut cursor = tree.walk();
    let mut best: Option<(String, u32, u32, usize)> = None;

    loop {
        let node = cursor.node();
        let start_row = node.start_position().row;
        let end_row = node.end_position().row;

        let is_candidate = start_row <= row && row <= end_row && is_declaration_kind(node.kind());
        let candidate_name = if is_candidate {
            extract_symbol_name(node, src)
        } else {
            None
        };

        if let Some(name) = candidate_name {
            let span = end_row.saturating_sub(start_row);
            let is_better = best.as_ref().is_none_or(|current| span <= current.3);
            let lines = (to_one_based(start_row), to_one_based(end_row));
            if let (true, (Some(ls), Some(le))) = (is_better, lines) {
                best = Some((name, ls, le, span));
            }
        }

        if cursor.goto_first_child() {
            continue;
        }
        while !cursor.goto_next_sibling() {
            if !cursor.goto_parent() {
                return best.map_or((None, None, None), |(nm, ls, le, _)| {
                    (Some(nm), Some(ls), Some(le))
                });
            }
        }
    }
}

#[cfg(not(target_arch = "wasm32"))]
fn to_one_based(row: usize) -> Option<u32> {
    u32::try_from(row).ok().and_then(|val| val.checked_add(1))
}

fn structural_tokens(source: &str) -> Vec<&str> {
    source
        .split_whitespace()
        .filter(|tok| !tok.starts_with("//") && !tok.starts_with('#'))
        .collect()
}

fn compute_token_fallback(prev_text: &str, next_text: &str) -> AstDeltaResult {
    let prev_tokens = structural_tokens(prev_text);
    let next_tokens = structural_tokens(next_text);

    if prev_tokens == next_tokens {
        return AstDeltaResult {
            ast_delta_score: 0.0,
            symbol_name: None,
            line_start: None,
            line_end: None,
        };
    }

    let diff =
        u32::try_from(prev_tokens.len().abs_diff(next_tokens.len()).max(1)).unwrap_or(u32::MAX);
    let denom = u32::try_from(next_tokens.len().max(1)).unwrap_or(u32::MAX);
    let score = ((f64::from(diff) / f64::from(denom)) * 5.0).min(10.0);

    AstDeltaResult {
        ast_delta_score: (score * 1000.0).round() / 1000.0,
        symbol_name: None,
        line_start: None,
        line_end: None,
    }
}

// ---------- TESTS
#[cfg(test)]
mod tests {
    use super::*;

    // HAPPY PATH
    #[test]
    fn returns_zero_delta_when_only_comments_or_whitespace_change() {
        let before = "export function add(a: number, b: number) {\n  return a + b;\n}\n";
        let after =
            "// clarify sum\nexport function add(a: number, b: number) {\n\n  return a + b;\n}\n";

        let delta = compute_ast_delta("src/math.ts", before, after, 3);

        assert!(
            delta.ast_delta_score <= f64::EPSILON,
            "comment edits must yield zero AST delta"
        );
        assert_eq!(delta.symbol_name.as_deref(), Some("add"));
    }

    #[test]
    fn detects_structural_delta_and_enclosing_rust_function() {
        let before = "pub fn parse(x: i32) -> i32 {\n    x\n}\n";
        let after = "pub fn parse(x: i32) -> i32 {\n    if x > 0 { x + 1 } else { 0 }\n}\n";

        let delta = compute_ast_delta("src/parser.rs", before, after, 2);

        assert!(
            delta.ast_delta_score > 0.0,
            "control-flow edit should score > 0"
        );
        assert_eq!(delta.symbol_name.as_deref(), Some("parse"));
        assert_eq!(delta.line_start, Some(1));
    }

    // EDGE CASES
    #[test]
    fn falls_back_to_token_diff_for_unsupported_extensions() {
        let delta = compute_ast_delta("notes.md", "alpha beta", "alpha beta gamma", 1);

        assert!(
            delta.ast_delta_score > 0.0,
            "token fallback should score text changes"
        );
        assert_eq!(delta.symbol_name, None);
    }
}
