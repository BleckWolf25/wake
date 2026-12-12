/**
 * @file thrashGutter.ts
 *
 * @version 1.0.1
 * @author Wake Contributors
 * @license MIT
 *
 * @summary Vermilion thrash gutter marker, Rubber-Duck Diff provider, and fork handler.
 *
 * @description
 * Marks churned line spans with a subtle vermilion gutter indicator, exposes read-only last
 * green-build snapshots via wake-green:// URIs, and executes local Wake ref forks on demand.
 *
 * @since 12/12/2026
 * @updated 12/12/2026
 */
// ---------- IMPORTS
import { execFile } from 'node:child_process';
import path from 'node:path';
import { promisify } from 'node:util';
import * as vscode from 'vscode';
import type { WakeBridge } from '@/bridge';
import { WAKE_COLORS } from '@/config/wakeConfig';
import type { PulseSnapshot } from '@/types/wake';

// ---------- CONSTANTS
const execFileAsync = promisify(execFile);
const GREEN_SCHEME = 'wake-green';
const VERMILION_GUTTER_SVG = [
  '<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 16 16" ',
  'fill="none">',
  `<rect x="6" y="2" width="3" height="12" rx="1" fill="${WAKE_COLORS.vermilion}" /></svg>`
].join('');

// ---------- TYPES
/**
 * Represents the thrash gutter decoration and recovery controller.
 */
export interface ThrashGutterController {
  contentProvider: vscode.TextDocumentContentProvider;
  scheme: string;
  updateFromPulse: (pulse: PulseSnapshot) => void;
  openRubberDuckDiff: () => Promise<void>;
  checkpointAndFork: () => Promise<void>;
  dispose: () => void;
}

// ---------- HELPER FUNCTIONS
function buildGreenUri(filePath: string, ts: number): vscode.Uri {
  return vscode.Uri.parse(`${GREEN_SCHEME}:/${filePath.replace(/\\/g, '/')}?ts=${Math.trunc(ts)}`);
}

async function createLocalWakeGitRef(workspaceRoot: string, ts: number): Promise<boolean> {
  try {
    const stashResult = await execFileAsync('git', ['stash', 'create'], { cwd: workspaceRoot });
    const commitHash = stashResult.stdout.trim();
    if (!commitHash) return false;
    await execFileAsync('git', ['update-ref', `refs/wake/fork-${Math.trunc(ts)}`, commitHash], {
      cwd: workspaceRoot
    });
    return true;
  } catch {
    return false;
  }
}

// ---------- PUBLIC METHODS
export function createThrashGutterController(bridge: WakeBridge): ThrashGutterController {
  const greenSnapshots = new Map<string, string>();
  const emitter = new vscode.EventEmitter<vscode.Uri>();
  const decorationType = vscode.window.createTextEditorDecorationType({
    gutterIconPath: vscode.Uri.parse(
      `data:image/svg+xml;utf8,${encodeURIComponent(VERMILION_GUTTER_SVG)}`
    ),
    gutterIconSize: 'contain',
    overviewRulerColor: WAKE_COLORS.vermilion,
    overviewRulerLane: vscode.OverviewRulerLane.Right
  });

  let activeThrashFile: string | null = null;
  let activeLineStart = 1;
  let activeLineEnd = 1;

  const contentProvider: vscode.TextDocumentContentProvider = {
    onDidChange: emitter.event,
    provideTextDocumentContent: (uri) =>
      greenSnapshots.get(uri.toString()) ?? '// No green-build snapshot recorded yet.\n'
  };

  function clearDecorations(): void {
    for (const editor of vscode.window.visibleTextEditors) {
      editor.setDecorations(decorationType, []);
    }
  }

  return {
    contentProvider,
    scheme: GREEN_SCHEME,
    updateFromPulse(pulse) {
      if (!pulse.isThrashing || !pulse.thrashFilePath) {
        activeThrashFile = null;
        clearDecorations();
        return;
      }

      activeThrashFile = pulse.thrashFilePath;
      activeLineStart = Math.max(1, pulse.thrashLineStart ?? 1);
      activeLineEnd = Math.max(activeLineStart, pulse.thrashLineEnd ?? activeLineStart);

      const hover = new vscode.MarkdownString('', true);
      hover.isTrusted = true;
      hover.appendMarkdown(
        `**Wake Thrash Guard:** ${pulse.thrashReason ?? 'High-entropy edit loop detected.'}\n\n`
      );
      hover.appendMarkdown(
        '[Rubber-Duck Gutter Diff](command:wake.openRubberDuckDiff) \u00b7 ' +
          '[Checkpoint & Fork](command:wake.checkpointAndFork)'
      );

      for (const editor of vscode.window.visibleTextEditors) {
        if (vscode.workspace.asRelativePath(editor.document.uri, false) !== activeThrashFile) {
          editor.setDecorations(decorationType, []);
          continue;
        }
        const maxLine = Math.max(0, editor.document.lineCount - 1);
        const range = new vscode.Range(
          Math.min(maxLine, activeLineStart - 1),
          0,
          Math.min(maxLine, activeLineEnd - 1),
          0
        );
        editor.setDecorations(decorationType, [{ range, hoverMessage: hover }]);
      }
    },
    async openRubberDuckDiff() {
      const editor = vscode.window.activeTextEditor;
      const relPath =
        activeThrashFile ??
        (editor ? vscode.workspace.asRelativePath(editor.document.uri, false) : null);
      const workspaceFolder = vscode.workspace.workspaceFolders?.[0];
      if (!relPath || !workspaceFolder) return;

      const diffData = bridge.queryRubberDuckDiff(relPath, activeLineStart, activeLineEnd);
      if (!diffData) {
        vscode.window.setStatusBarMessage(
          'Wake: No green-build snapshot recorded for this file yet.',
          4000
        );
        return;
      }

      const currentUri = path.isAbsolute(relPath)
        ? vscode.Uri.file(relPath)
        : vscode.Uri.joinPath(workspaceFolder.uri, relPath);
      const greenUri = buildGreenUri(relPath, diffData.greenTs);
      greenSnapshots.set(greenUri.toString(), diffData.greenContent);
      emitter.fire(greenUri);

      await vscode.commands.executeCommand(
        'vscode.diff',
        greenUri,
        currentUri,
        `Wake Rubber-Duck Diff: ${path.basename(relPath)} (Last Green vs Current)`
      );
    },
    async checkpointAndFork() {
      const editor = vscode.window.activeTextEditor;
      if (!editor) return;
      const relPath = vscode.workspace.asRelativePath(editor.document.uri, false);
      const nowTs = Date.now();
      bridge.saveCheckpoint(nowTs, 'PRE_THRASH', relPath, editor.document.getText());

      const workspaceFolder = vscode.workspace.workspaceFolders?.[0];
      if (workspaceFolder) await createLocalWakeGitRef(workspaceFolder.uri.fsPath, nowTs);

      const diffData = bridge.queryRubberDuckDiff(relPath, activeLineStart, activeLineEnd);
      if (diffData) {
        const lastLine = Math.max(0, editor.document.lineCount - 1);
        const fullRange = new vscode.Range(
          0,
          0,
          lastLine,
          editor.document.lineAt(lastLine).text.length
        );
        const edit = new vscode.WorkspaceEdit();
        edit.replace(editor.document.uri, fullRange, diffData.greenContent);
        await vscode.workspace.applyEdit(edit);
        vscode.window.setStatusBarMessage(
          `Wake: Forked checkpoint and restored ${path.basename(relPath)} to last green state.`,
          4000
        );
      } else {
        vscode.window.setStatusBarMessage(
          `Wake: Saved local PRE_THRASH checkpoint for ${path.basename(relPath)}.`,
          4000
        );
      }
      clearDecorations();
    },
    dispose() {
      decorationType.dispose();
      emitter.dispose();
    }
  };
}
