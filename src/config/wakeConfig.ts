/**
 * @file wakeConfig.ts
 *
 * @version 1.0.0
 * @author BleckWolf25
 * @license MIT
 *
 * @summary Hardware-instrument signal palette, timing constants, and configuration defaults.
 *
 * @description
 * Defines the three Braun-inspired signal color tokens, fixed runtime budgets, and pure
 * configuration merge logic shared between the VSCode shell and core heuristics.
 *
 * @since 12/12/2026
 * @updated 12/12/2026
 */
// ---------- IMPORTS
import type { WakeExtensionConfig } from '@/types/wake';

// ---------- CONSTANTS
export const WAKE_COLORS = {
  amber: '#E5A93C',
  teal: '#38BDF8',
  vermilion: '#EF4444'
} as const;

export const WAKE_STORAGE_KEYS = {
  flowShieldBackup: 'wake_flow_shield_backup',
  lastActiveTimestamp: 'wake_last_active_ts',
  sessionUncleanExit: 'wake_session_unclean_exit'
} as const;

export const WAKE_DEFAULTS: WakeExtensionConfig = {
  idleResumeThresholdMs: 25 * 60 * 1000,
  isFlowShieldEnabled: true,
  flowMinDurationMs: 6 * 60 * 1000,
  flowIdleReleaseMs: 90 * 1000,
  thrashWindowMs: 12 * 60 * 1000,
  blastRadiusDwellMs: 600,
  batchFlushMs: 250,
  pulseIntervalMs: 2000,
  resumeFadeMs: 8000,
  resumeDismissKeystrokes: 3,
  storageTtlDays: 7,
  storageMaxMb: 150,
  ringBufferCapacity: 2048
};

// ---------- TYPES
/**
 * Represents raw user settings values read from workspace configuration.
 */
export interface RawWakeSettings {
  idleResumeThresholdMinutes?: number;
  flowShieldEnabled?: boolean;
  flowMinDurationMinutes?: number;
  flowIdleReleaseSeconds?: number;
  thrashWindowMinutes?: number;
  blastRadiusDwellMs?: number;
  storageTtlDays?: number;
  storageMaxMb?: number;
}

// ---------- PUBLIC METHODS
export function buildWakeConfig(raw: RawWakeSettings): WakeExtensionConfig {
  return {
    ...WAKE_DEFAULTS,
    idleResumeThresholdMs: Math.max(1, raw.idleResumeThresholdMinutes ?? 25) * 60 * 1000,
    isFlowShieldEnabled: raw.flowShieldEnabled ?? WAKE_DEFAULTS.isFlowShieldEnabled,
    flowMinDurationMs: Math.max(1, raw.flowMinDurationMinutes ?? 6) * 60 * 1000,
    flowIdleReleaseMs: Math.max(10, raw.flowIdleReleaseSeconds ?? 90) * 1000,
    thrashWindowMs: Math.max(2, raw.thrashWindowMinutes ?? 12) * 60 * 1000,
    blastRadiusDwellMs: Math.max(150, raw.blastRadiusDwellMs ?? WAKE_DEFAULTS.blastRadiusDwellMs),
    storageTtlDays: Math.max(1, raw.storageTtlDays ?? WAKE_DEFAULTS.storageTtlDays),
    storageMaxMb: Math.max(16, raw.storageMaxMb ?? WAKE_DEFAULTS.storageMaxMb)
  };
}
