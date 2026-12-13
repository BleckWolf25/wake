/**
 * @file extension.ts
 *
 * @version 1.0.1
 * @author BleckWolf25
 * @license MIT
 *
 * @summary Thin VSCode Extension Host lifecycle adapter and UI orchestrator for Wake.
 *
 * @description
 * Activates lazily on onStartupFinished within the 25ms budget, wires non-blocking document,
 * focus, selection, and terminal shell listeners to WakeBridge, and drives all cockpit surfaces.
 *
 * @since 12/12/2026
 * @updated 12/12/2026
 */
// ---------- IMPORTS
import { randomUUID } from 'node:crypto';
import * as vscode from 'vscode';
import type { WakeBridge } from '@/bridge';
import { createWakeBridge } from '@/bridge';
import type { RawWakeSettings } from '@/config/wakeConfig';
import { buildWakeConfig, WAKE_STORAGE_KEYS } from '@/config/wakeConfig';
import { formatDecisionTrailMarkdown } from '@/core/gitStoryteller';
import { scrubSecrets } from '@/core/secretScrubber';
import type { WakeExtensionConfig } from '@/types/wake';
import { createBlastRadiusRadar } from '@/ui/blastRadiusRadar';
import { createFlowShieldController } from '@/ui/flowShield';
import { createGhostScrubController } from '@/ui/ghostScrubOverlay';
import { createResumeBreadcrumbController } from '@/ui/resumeBreadcrumb';
import { createStatusBarSeismograph } from '@/ui/statusBarSeismograph';
import { createThrashGutterController } from '@/ui/thrashGutter';

// ---------- CONSTANTS
const TEST_COMMAND_PATTERN = /\b(?:test|vitest|jest|pytest|cargo\s+test|npm\s+t)\b/i;

// ---------- STATE

let activeBridge: WakeBridge | null = null;
let pulseTimer: ReturnType<typeof setInterval> | null = null;
let pruneTimer: ReturnType<typeof setInterval> | null = null;
let flowShieldCleanup: (() => Promise<void>) | null = null;

// ---------- HELPER FUNCTIONS
function readWorkspaceSettings(): WakeExtensionConfig {
  const cfg = vscode.workspace.getConfiguration('wake');
  const raw: RawWakeSettings = {
    idleResumeThresholdMinutes: cfg.get<number>('idleResumeThresholdMinutes'),
    flowShieldEnabled: cfg.get<boolean>('flowShieldEnabled'),
    flowMinDurationMinutes: cfg.get<number>('flowMinDurationMinutes'),
    flowIdleReleaseSeconds: cfg.get<number>('flowIdleReleaseSeconds'),
    thrashWindowMinutes: cfg.get<number>('thrashWindowMinutes'),
    blastRadiusDwellMs: cfg.get<number>('blastRadiusDwellMs'),
    storageTtlDays: cfg.get<number>('storageTtlDays'),
    storageMaxMb: cfg.get<number>('storageMaxMb')
  };
  return buildWakeConfig(raw);
}

function getWorkspaceUriString(): string {
  return vscode.workspace.workspaceFolders?.[0]?.uri.toString() ?? 'global-scratch';
}

function registerSafeCommand(
  context: vscode.ExtensionContext,
  commandId: string,
  handler: () => Promise<void> | void
): void {
  context.subscriptions.push(
    vscode.commands.registerCommand(commandId, async () => {
      try {
        await handler();
      } catch (error: unknown) {
        const message = error instanceof Error ? error.message : 'Command execution failed.';
        console.error(`[wake:extension] Command ${commandId} failed: ${message}`);
      }
    })
  );
}

async function publishCausalSummary(bridge: WakeBridge): Promise<void> {
  const summary = bridge.synthesizeDecisionTrail();
  const markdown = formatDecisionTrailMarkdown(summary);

  const gitExt = vscode.extensions.getExtension<{
    getAPI: (version: number) => {
      repositories: Array<{ inputBox: { value: string } }>;
    };
  }>('vscode.git');

  const repo = gitExt?.isActive ? gitExt.exports.getAPI(1).repositories[0] : undefined;
  if (repo) {
    const existing = repo.inputBox.value.trim();
    repo.inputBox.value = existing ? `${existing}\n\n${markdown}` : markdown;
    vscode.window.setStatusBarMessage(
      'Wake: Populated Source Control commit input with causal summary.',
      4000
    );
    return;
  }

  await vscode.env.clipboard.writeText(markdown);
  vscode.window.setStatusBarMessage('Wake: Copied causal decision summary to clipboard.', 4000);
}

// ---------- EXTENSION LIFECYCLE

export function activate(context: vscode.ExtensionContext): void {
  const sessionId = randomUUID();
  let config = readWorkspaceSettings();
  const documentSnapshots = new Map<string, string>();
  let lastInteractionTs = context.globalState.get<number>(
    WAKE_STORAGE_KEYS.lastActiveTimestamp,
    Date.now()
  );
  const hasUncleanExit = context.globalState.get<boolean>(
    WAKE_STORAGE_KEYS.sessionUncleanExit,
    false
  );

  // ---------- CRASH SAFE RECOVERY
  void context.globalState.update(WAKE_STORAGE_KEYS.sessionUncleanExit, true);
  const flowShield = createFlowShieldController(context);
  flowShieldCleanup = flowShield.release;
  void flowShield.restoreIfDirty();

  // ---------- BRIDGE & UI INITIALIZATION
  const bridge = createWakeBridge(context.extensionPath, config);
  activeBridge = bridge;

  const seismograph = createStatusBarSeismograph();
  const resumeBreadcrumb = createResumeBreadcrumbController(
    config.resumeFadeMs,
    config.resumeDismissKeystrokes
  );
  const thrashGutter = createThrashGutterController(bridge);
  const blastRadar = createBlastRadiusRadar(bridge);
  const ghostScrub = createGhostScrubController(bridge);

  context.subscriptions.push(
    seismograph,
    resumeBreadcrumb,
    thrashGutter,
    blastRadar,
    ghostScrub,
    vscode.languages.registerCodeLensProvider({ scheme: 'file' }, resumeBreadcrumb.provider),
    vscode.languages.registerCodeLensProvider({ scheme: 'file' }, blastRadar.provider),
    vscode.workspace.registerTextDocumentContentProvider(
      thrashGutter.scheme,
      thrashGutter.contentProvider
    ),
    vscode.workspace.registerTextDocumentContentProvider(
      ghostScrub.scheme,
      ghostScrub.contentProvider
    )
  );

  void bridge
    .initialize(getWorkspaceUriString())
    .then(() => {
      if (!hasUncleanExit) return;
      const trail = bridge.queryResumeTrail(Date.now());
      if (trail) {
        resumeBreadcrumb.show(trail, vscode.window.activeTextEditor);
      }
    })
    .catch((error: unknown) => {
      const message = error instanceof Error ? error.message : 'Bridge initialization failed.';
      console.error(`[wake:extension] ${message}`);
    });

  // ---------- EVENT COLLECTORS
  context.subscriptions.push(
    vscode.workspace.onDidChangeTextDocument((event) => {
      if (event.document.uri.scheme !== 'file' || event.contentChanges.length === 0) return;

      const now = Date.now();
      const gap = now - lastInteractionTs;
      lastInteractionTs = now;
      if (gap >= config.idleResumeThresholdMs) {
        const trail = bridge.queryResumeTrail(now - 1000);
        if (trail) resumeBreadcrumb.show(trail, vscode.window.activeTextEditor);
      }

      const uriKey = event.document.uri.toString();
      const prevText = documentSnapshots.get(uriKey) ?? '';
      const nextText = event.document.getText();
      documentSnapshots.set(uriKey, nextText);

      const firstChange = event.contentChanges[0];
      const typedChars = event.contentChanges.reduce((sum, ch) => sum + ch.text.length, 0);
      resumeBreadcrumb.recordTypedCharacters(typedChars);

      const isUndoOrRedo =
        event.reason === vscode.TextDocumentChangeReason.Undo ||
        event.reason === vscode.TextDocumentChangeReason.Redo;

      bridge.enqueueTextEdit(sessionId, {
        filePath: vscode.workspace.asRelativePath(event.document.uri, false),
        ts: now,
        lineStart: (firstChange?.range.start.line ?? 0) + 1,
        lineEnd: (firstChange?.range.end.line ?? 0) + 1,
        isUndoOrRedo,
        previousText: prevText,
        currentText: nextText
      });
    }),

    vscode.window.onDidChangeActiveTextEditor((editor) => {
      if (editor?.document.uri.scheme !== 'file') return;

      const now = Date.now();
      const gap = now - lastInteractionTs;
      lastInteractionTs = now;
      if (gap >= config.idleResumeThresholdMs) {
        const trail = bridge.queryResumeTrail(now - 1000);
        if (trail) resumeBreadcrumb.show(trail, editor);
      }

      const uriKey = editor.document.uri.toString();
      if (!documentSnapshots.has(uriKey)) {
        documentSnapshots.set(uriKey, editor.document.getText());
      }

      bridge.enqueueEvent({
        sessionId,
        ts: now,
        kind: 'FOCUS',
        filePath: vscode.workspace.asRelativePath(editor.document.uri, false),
        symbolName: null,
        lineStart: editor.selection.active.line + 1,
        lineEnd: editor.selection.active.line + 1,
        astDeltaScore: 0,
        metaJson: null
      });
      blastRadar.scheduleDwellCheck(editor, config.blastRadiusDwellMs);
    }),

    vscode.window.onDidChangeTextEditorSelection((event) => {
      if (event.textEditor.document.uri.scheme !== 'file') return;
      blastRadar.scheduleDwellCheck(event.textEditor, config.blastRadiusDwellMs);
    }),

    vscode.workspace.onDidSaveTextDocument((document) => {
      if (document.uri.scheme !== 'file') return;
      documentSnapshots.set(document.uri.toString(), document.getText());
      void context.globalState.update(WAKE_STORAGE_KEYS.lastActiveTimestamp, Date.now());
    }),

    vscode.workspace.onDidCloseTextDocument((document) => {
      documentSnapshots.delete(document.uri.toString());
    }),

    vscode.workspace.onDidChangeConfiguration((event) => {
      if (!event.affectsConfiguration('wake')) return;
      config = readWorkspaceSettings();
      bridge.updateConfig(config);
    })
  );

  // ---------- TERMINAL SHELL INTEGRATION
  const windowWithShell = vscode.window as unknown as {
    onDidEndTerminalShellExecution?: (
      listener: (e: {
        execution: { commandLine: { value: string } };
        exitCode: number | undefined;
      }) => void
    ) => vscode.Disposable;
  };

  if (typeof windowWithShell.onDidEndTerminalShellExecution === 'function') {
    context.subscriptions.push(
      windowWithShell.onDidEndTerminalShellExecution((event) => {
        const now = Date.now();
        const command = scrubSecrets(event.execution.commandLine.value);
        const exitCode = event.exitCode ?? 0;

        bridge.enqueueEvent({
          sessionId,
          ts: now,
          kind: 'CMD_END',
          filePath: null,
          symbolName: null,
          lineStart: null,
          lineEnd: null,
          astDeltaScore: 0,
          metaJson: JSON.stringify({ command, exitCode })
        });

        if (exitCode === 0 && TEST_COMMAND_PATTERN.test(command)) {
          const editor = vscode.window.activeTextEditor;
          if (editor && editor.document.uri.scheme === 'file') {
            const relPath = vscode.workspace.asRelativePath(editor.document.uri, false);
            bridge.saveCheckpoint(now, 'TEST_PASS', relPath, editor.document.getText());
          }
        }
      })
    );
  }

  // ---------- COMMAND REGISTRATION
  registerSafeCommand(context, 'wake.openGuide', async () => {
    const walkthroughId = `${context.extension.id}#wake.guide`;
    await vscode.commands.executeCommand('workbench.action.openWalkthrough', walkthroughId, false);
  });
  registerSafeCommand(context, 'wake.toggleGhostScrub', () => ghostScrub.toggle());
  registerSafeCommand(context, 'wake.scrubStepBack', () => ghostScrub.stepBack());
  registerSafeCommand(context, 'wake.scrubStepForward', () => ghostScrub.stepForward());
  registerSafeCommand(context, 'wake.scrubCommitJump', () => ghostScrub.commitJump());
  registerSafeCommand(context, 'wake.scrubExit', () => ghostScrub.exit());
  registerSafeCommand(context, 'wake.jumpToResumeBreadcrumb', () => resumeBreadcrumb.jumpToTrail());
  registerSafeCommand(context, 'wake.dismissResumeBreadcrumb', () => resumeBreadcrumb.dismiss());
  registerSafeCommand(context, 'wake.openRubberDuckDiff', () => thrashGutter.openRubberDuckDiff());
  registerSafeCommand(context, 'wake.checkpointAndFork', () => thrashGutter.checkpointAndFork());
  registerSafeCommand(context, 'wake.synthesizeDecisionTrail', () => publishCausalSummary(bridge));

  // ---------- PULSE HEARTBEAT
  pulseTimer = setInterval(() => {
    const pulse = bridge.getPulse(Date.now());
    seismograph.update(pulse, bridge.backendMode, pulse.state !== 'IDLE');
    thrashGutter.updateFromPulse(pulse);
    void flowShield.syncWithFlowState(pulse.isFlowShieldActive, config.isFlowShieldEnabled);
  }, config.pulseIntervalMs);

  pruneTimer = setInterval(
    () => {
      bridge.pruneStorage(Date.now());
    },
    60 * 60 * 1000
  );

  context.subscriptions.push({
    dispose: () => {
      void context.globalState.update(WAKE_STORAGE_KEYS.lastActiveTimestamp, Date.now());
      void context.globalState.update(WAKE_STORAGE_KEYS.sessionUncleanExit, false);
    }
  });
}

export async function deactivate(): Promise<void> {
  if (pulseTimer) {
    clearInterval(pulseTimer);
    pulseTimer = null;
  }
  if (pruneTimer) {
    clearInterval(pruneTimer);
    pruneTimer = null;
  }
  if (flowShieldCleanup) {
    await flowShieldCleanup();
    flowShieldCleanup = null;
  }
  if (activeBridge) {
    activeBridge.dispose();
    activeBridge = null;
  }
}
