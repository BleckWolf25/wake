/**
 * @file flowShield.ts
 *
 * @version 1.0.1
 * @author Wake Contributors
 * @license MIT
 *
 * @summary Adaptive Flow Shield chrome reducer with crash-safe globalState settings recovery.
 *
 * @description
 * Minimizes editor distractions during sustained flow states by hiding minimap, dimming
 * inactive chrome, masking Hint/Info squiggles, and enabling Do Not Disturb with recovery.
 *
 * @since 12/12/2026
 * @updated 12/12/2026
 */
// ---------- IMPORTS
import * as vscode from 'vscode';
import { WAKE_STORAGE_KEYS } from '@/config/wakeConfig';

// ---------- TYPES
interface FlowShieldBackup {
  isDirty: boolean;
  minimapSetting: boolean | undefined;
  colorCustomizations: Record<string, string> | undefined;
  doNotDisturbSetting: boolean | undefined;
}

/**
 * Represents the Adaptive Flow Shield controller managing chrome collapse and recovery.
 */
export interface FlowShieldController {
  readonly isEngaged: boolean;
  restoreIfDirty: () => Promise<void>;
  syncWithFlowState: (shouldEngage: boolean, isFeatureEnabled: boolean) => Promise<void>;
  release: () => Promise<void>;
}

// ---------- HELPER FUNCTIONS
function getConfigTarget(): vscode.ConfigurationTarget {
  return vscode.workspace.workspaceFolders?.length
    ? vscode.ConfigurationTarget.Workspace
    : vscode.ConfigurationTarget.Global;
}

function readScopedValue<T>(
  cfg: vscode.WorkspaceConfiguration,
  key: string,
  target: vscode.ConfigurationTarget
): T | undefined {
  const inspected = cfg.inspect<T>(key);
  if (!inspected) return undefined;
  return target === vscode.ConfigurationTarget.Workspace
    ? inspected.workspaceValue
    : inspected.globalValue;
}

async function safeUpdateSetting(
  section: string,
  key: string,
  value: unknown,
  target: vscode.ConfigurationTarget
): Promise<void> {
  try {
    await vscode.workspace.getConfiguration(section).update(key, value, target);
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : 'Unable to update VSCode setting.';
    console.debug(`[wake:flowShield] Skipped ${section}.${key}: ${message}`);
  }
}

// ---------- PUBLIC METHODS
export function createFlowShieldController(context: vscode.ExtensionContext): FlowShieldController {
  let isEngaged = false;
  let isTransitioning = false;

  async function restoreFromBackup(backup: FlowShieldBackup): Promise<void> {
    const target = getConfigTarget();
    await safeUpdateSetting('editor', 'minimap.enabled', backup.minimapSetting, target);
    await safeUpdateSetting('workbench', 'colorCustomizations', backup.colorCustomizations, target);
    await safeUpdateSetting(
      'notifications',
      'doNotDisturbMode',
      backup.doNotDisturbSetting,
      target
    );
    await context.globalState.update(WAKE_STORAGE_KEYS.flowShieldBackup, {
      ...backup,
      isDirty: false
    });
    isEngaged = false;
  }

  async function restoreIfDirty(): Promise<void> {
    const backup = context.globalState.get<FlowShieldBackup>(WAKE_STORAGE_KEYS.flowShieldBackup);
    if (!backup?.isDirty) return;
    await restoreFromBackup(backup);
    console.info('[wake:flowShield] Restored workspace chrome after unclean exit.');
  }

  async function engage(): Promise<void> {
    if (isEngaged || isTransitioning) return;
    isTransitioning = true;
    try {
      const target = getConfigTarget();
      const editorCfg = vscode.workspace.getConfiguration('editor');
      const workbenchCfg = vscode.workspace.getConfiguration('workbench');
      const notificationsCfg = vscode.workspace.getConfiguration('notifications');
      const existingColors = readScopedValue<Record<string, string>>(
        workbenchCfg,
        'colorCustomizations',
        target
      );

      await context.globalState.update(WAKE_STORAGE_KEYS.flowShieldBackup, {
        isDirty: true,
        minimapSetting: readScopedValue<boolean>(editorCfg, 'minimap.enabled', target),
        colorCustomizations: existingColors ? { ...existingColors } : undefined,
        doNotDisturbSetting: readScopedValue<boolean>(notificationsCfg, 'doNotDisturbMode', target)
      });

      await safeUpdateSetting('editor', 'minimap.enabled', false, target);
      await safeUpdateSetting('notifications', 'doNotDisturbMode', true, target);
      const nextColors: Record<string, string> = existingColors ? { ...existingColors } : {};
      nextColors['tab.inactiveBackground'] = '#00000033';
      nextColors['editorGroup.border'] = '#00000022';
      nextColors['editorHint.foreground'] = '#00000000';
      nextColors['editorInfo.foreground'] = '#00000000';
      await safeUpdateSetting('workbench', 'colorCustomizations', nextColors, target);
      isEngaged = true;
    } finally {
      isTransitioning = false;
    }
  }

  async function release(): Promise<void> {
    if (!isEngaged || isTransitioning) return;
    isTransitioning = true;
    try {
      const backup = context.globalState.get<FlowShieldBackup>(WAKE_STORAGE_KEYS.flowShieldBackup);
      if (backup) await restoreFromBackup(backup);
      else isEngaged = false;
    } finally {
      isTransitioning = false;
    }
  }

  return {
    get isEngaged() {
      return isEngaged;
    },
    restoreIfDirty,
    async syncWithFlowState(shouldEngage, isFeatureEnabled) {
      if (!isFeatureEnabled) {
        if (isEngaged) await release();
        return;
      }
      if (shouldEngage && !isEngaged) await engage();
      else if (!shouldEngage && isEngaged) await release();
    },
    release
  };
}
