//! @file sanitizer.rs
//!
//! @version 1.0.0
//! @author BleckWolf25
//! @license MIT
//!
//! @summary Deterministic in-memory secret sanitizer executed before telemetry persistence.
//!
//! @description
//! Strips PEM private key blocks, Bearer headers, provider API tokens, and sensitive environment
//! assignments from terminal output, clipboard snippets, and buffer snapshots prior to storage.
//!
//! @since 12/12/2026
//! @updated 12/12/2026
// ---------- CONSTANTS
const SECRET_HINTS: &[&str] = &[
    "SECRET",
    "TOKEN",
    "PASSWORD",
    "PASSWD",
    "API_KEY",
    "PRIVATE_KEY",
    "ACCESS_KEY",
    "AUTH_KEY",
    "DATABASE_URL",
    "CREDENTIAL",
    "AWS_SECRET",
    "AWS_SESSION_TOKEN",
];

const TOKEN_PREFIXES: &[&str] = &[
    "AKIA",
    "ASIA",
    "ghp_",
    "gho_",
    "ghu_",
    "ghs_",
    "github_pat_",
    "sk-",
    "xoxb-",
    "xoxp_",
];

const MIN_SECRET_TOKEN_LEN: usize = 8;

// ---------- FUNCTIONS
/// Redacts private keys, bearer headers, provider tokens, and secret env assignments.
#[must_use]
pub fn scrub_secrets(input: &str) -> String {
    if input.is_empty() {
        return String::new();
    }

    let step = mask_tokens(&mask_pem(input));
    let mut lines = Vec::new();
    for raw_line in step.split('\n') {
        let (line, suffix) = match raw_line.strip_suffix('\r') {
            Some(stripped) => (stripped, "\r"),
            None => (raw_line, ""),
        };
        let redacted = redact_env_line(line);
        lines.push(format!("{redacted}{suffix}"));
    }

    lines.join("\n")
}

fn is_token_byte(byte: u8) -> bool {
    byte.is_ascii_alphanumeric() || matches!(byte, b'_' | b'-' | b'.' | b'+' | b'/' | b'=')
}

fn is_word_boundary(bytes: &[u8], idx: usize) -> bool {
    idx == 0 || (!bytes[idx - 1].is_ascii_alphanumeric() && bytes[idx - 1] != b'_')
}

fn mask_pem(input: &str) -> String {
    let mut out = String::with_capacity(input.len());
    let mut rest = input;

    while let Some(start) = rest.find("-----BEGIN ") {
        out.push_str(&rest[..start]);
        let tail = &rest[start..];
        if let Some(end_offset) = tail.find("-----END ") {
            let after_end = &tail[end_offset + 9..];
            if let Some(close_offset) = after_end.find("-----") {
                out.push_str("[REDACTED_PRIVATE_KEY]");
                let next_offset = end_offset + 9 + close_offset + 5;
                rest = tail.get(next_offset..).unwrap_or("");
                continue;
            }
        }
        out.push_str("-----BEGIN ");
        rest = &rest[start + 11..];
    }

    out.push_str(rest);
    out
}

fn try_mask_bearer(bytes: &[u8], idx: usize) -> Option<(usize, &'static str)> {
    if !is_word_boundary(bytes, idx) {
        return None;
    }
    let prefix = bytes.get(idx..idx + 6)?;
    if !prefix.eq_ignore_ascii_case(b"bearer") {
        return None;
    }

    let mut pos = idx + 6;
    let ws_start = pos;
    while bytes.get(pos).is_some_and(u8::is_ascii_whitespace) {
        pos += 1;
    }
    if pos == ws_start {
        return None;
    }

    let tok_start = pos;
    while bytes.get(pos).is_some_and(|&b| is_token_byte(b)) {
        pos += 1;
    }
    if pos.saturating_sub(tok_start) < MIN_SECRET_TOKEN_LEN {
        return None;
    }

    Some((pos, "[REDACTED_BEARER]"))
}

fn try_mask_prefixed_token(input: &str, bytes: &[u8], idx: usize) -> Option<usize> {
    if !is_word_boundary(bytes, idx) {
        return None;
    }

    let tail = input.get(idx..)?;
    let prefix = TOKEN_PREFIXES.iter().find(|&&p| tail.starts_with(p))?;
    let mut pos = idx + prefix.len();
    let tok_start = pos;
    while bytes.get(pos).is_some_and(|&b| is_token_byte(b)) {
        pos += 1;
    }

    if pos.saturating_sub(tok_start) < MIN_SECRET_TOKEN_LEN {
        return None;
    }

    Some(pos)
}

fn mask_tokens(input: &str) -> String {
    let mut out = String::with_capacity(input.len());
    let bytes = input.as_bytes();
    let mut idx = 0usize;

    while idx < bytes.len() {
        if let Some((end_pos, marker)) = try_mask_bearer(bytes, idx) {
            out.push_str(&input[idx..idx + 7]);
            out.push_str(marker);
            idx = end_pos;
            continue;
        }
        if let Some(end_pos) = try_mask_prefixed_token(input, bytes, idx) {
            out.push_str("[REDACTED_TOKEN]");
            idx = end_pos;
            continue;
        }
        if let Some(ch) = input.get(idx..).and_then(|s| s.chars().next()) {
            out.push(ch);
            idx += ch.len_utf8();
        } else {
            break;
        }
    }

    out
}

fn redact_env_line(line: &str) -> String {
    let Some(eq_idx) = line.find('=') else {
        return line.to_string();
    };
    let lhs = &line[..eq_idx];
    let rhs = &line[eq_idx + 1..];
    if rhs.trim().is_empty() {
        return line.to_string();
    }

    let trimmed_lhs = lhs.trim_start();
    let ident = trimmed_lhs
        .strip_prefix("export")
        .filter(|rest| rest.starts_with(char::is_whitespace))
        .map_or(trimmed_lhs, str::trim_start)
        .trim_end();

    let is_valid_ident = !ident.is_empty()
        && ident
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'_');
    let upper = ident.to_ascii_uppercase();
    if is_valid_ident && SECRET_HINTS.iter().any(|hint| upper.contains(hint)) {
        let leading_ws = &rhs[..rhs.len() - rhs.trim_start().len()];
        return format!("{lhs}={leading_ws}[REDACTED_ENV]");
    }

    line.to_string()
}

// ---------- TESTS
#[cfg(test)]
mod tests {
    use super::*;

    // HAPPY PATH
    #[test]
    fn redacts_bearer_aws_env_and_pem_secrets() {
        let raw = [
            "Authorization: Bearer eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9",
            "AWS_SECRET_ACCESS_KEY=supersecretvalue123",
            "AKIAIOSFODNN7EXAMPLE",
            "-----BEGIN RSA PRIVATE KEY-----\nMIIEowIBAAKCAQEA\n-----END RSA PRIVATE KEY-----",
        ]
        .join("\n");

        let scrubbed = scrub_secrets(&raw);

        assert!(scrubbed.contains("Bearer [REDACTED_BEARER]"));
        assert!(scrubbed.contains("AWS_SECRET_ACCESS_KEY=[REDACTED_ENV]"));
        assert!(scrubbed.contains("[REDACTED_TOKEN]"));
        assert!(scrubbed.contains("[REDACTED_PRIVATE_KEY]"));
        assert!(!scrubbed.contains("supersecretvalue123"));
        assert!(!scrubbed.contains("MIIEowIBAAKCAQEA"));
    }

    // EDGE CASES
    #[test]
    fn returns_empty_for_empty_input() {
        assert_eq!(scrub_secrets(""), "");
    }

    #[test]
    fn handles_unicode_before_secrets_without_slicing_panics() {
        let raw = "🚀🔥 Bearer supersecrettoken123";

        let scrubbed = scrub_secrets(raw);

        assert_eq!(scrubbed, "🚀🔥 Bearer [REDACTED_BEARER]");
    }

    #[test]
    fn preserves_identifiers_containing_token_substrings() {
        let raw = "task-12345678 and disk-partition-ok";

        let scrubbed = scrub_secrets(raw);

        assert_eq!(scrubbed, raw);
    }
}
