//! @file build.rs
//!
//! @version 1.0.0
//! @author BleckWolf25
//! @license MIT
//!
//! @summary Build script configuring N-API linkage for non-WASM targets.
//!
//! @since 12/12/2026
//! @updated 12/12/2026
// ---------- MAIN
fn main() {
    println!("cargo:rerun-if-env-changed=CARGO_CFG_TARGET_ARCH");

    // Cargo compiles build.rs for the host architecture, so target inspection
    // must use CARGO_CFG_TARGET_ARCH rather than #[cfg(target_arch = ...)].
    if std::env::var("CARGO_CFG_TARGET_ARCH").as_deref() != Ok("wasm32") {
        napi_build::setup();
    }
}
