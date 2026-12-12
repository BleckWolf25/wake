/**
 * @file ghostScrubOverlay.ts
 *
 * @version 1.0.0
 * @author BleckWolf25
 * @license MIT
 *
 * @summary Non-destructive Black-Box Scrubbing Mode overlay with amber playhead ruler.
 *
 * @description
 * Activates via Cmd/Ctrl+Shift+\, dims non-active lines to 35% opacity, pins a 1px amber
 * playhead ruler at the viewport top, and steps across checkpoints without mutating files.
 *
 * @since 12/12/2026
 * @updated 12/12/2026
 */
// ---------- IMPORTS
import path from 'node:path';
import * as vscode from 'vscode';
import type { WakeBridge } from '@/bridge';
import { WAKE_COLORS } from '@/config/wakeConfig';
import type { CheckpointRecord } from '@/types/wake';

// ---------- CONSTANTS
const SCRUB_SCHEME = 'wake-scrub';
const MAX_CHECKPOINTS = 64;

// ---------- TYPES
/**
 * Represents the Ghost-Scrub Overlay state and navigation controller.
 */
export interface GhostScrubController {
  readonly scheme: string;
  readonly isActive: boolean;
  contentProvider: vscode.TextDocumentContentProvider;
  toggle: () => Promise<void>;
  stepBack: () => Promise<void>;
  stepForward: () => Promise<void>;
  commitJump: () => Promise<void>;
  exit: () => Promise<void>;
  dispose: () => void;
}

// ---------- HELPER FUNCTIONS
function buildCheckpointUri(record: CheckpointRecord): vscode.Uri {
  return vscode.Uri.parse(
    `${SCRUB_SCHEME}:/${record.filePath.replace(/\\/g, '/')}?checkpoint=${record.id}`
  );
}

function formatAgeLabel(ts: number): string {
  return `-${Math.max(0, Math.round((Date.now() - ts) / 60_000))}m`;
}

// ---------- PUBLIC METHODS
export function createGhostScrubController(bridge: WakeBridge): GhostScrubController {
  const emitter = new vscode.EventEmitter<vscode.Uri>();
  const previewStore = new Map<string, string>();
  let isActive = false;
  let checkpoints: CheckpointRecord[] = [];
  let activeIndex = 0;

  const playheadDecoration = vscode.window.createTextEditorDecorationType({
    isWholeLine: true,
    borderWidth: '1px 0 0 0',
    borderStyle: 'solid',
    borderColor: WAKE_COLORS.amber
  });

  const dimmedDecoration = vscode.window.createTextEditorDecorationType({ opacity: '0.35' });

  const contentProvider: vscode.TextDocumentContentProvider = {
    onDidChange: emitter.event,
    provideTextDocumentContent: (uri) => previewStore.get(uri.toString()) ?? ''
  };

  function clearDecorations(): void {
    for (const editor of vscode.window.visibleTextEditors) {
      editor.setDecorations(playheadDecoration, []);
      editor.setDecorations(dimmedDecoration, []);
    }
  }

  async function renderCurrentCheckpoint(): Promise<void> {
    const record = checkpoints[activeIndex];
    if (!record) return;

    const previewUri = buildCheckpointUri(record);
    previewStore.set(previewUri.toString(), record.content);
    emitter.fire(previewUri);

    const doc = await vscode.workspace.openTextDocument(previewUri);
    const editor = await vscode.window.showTextDocument(doc, { preview: true });
    const topLine = editor.visibleRanges[0]?.start.line ?? 0;
    const ageMeta = formatAgeLabel(record.ts);
    const stepMeta = `Step ${activeIndex + 1}/${checkpoints.length}`;
    const labelText = ` ${ageMeta} \u00b7 ${stepMeta} \u00b7 ${record.summaryLabel}`;

    editor.setDecorations(playheadDecoration, [
      {
        range: new vscode.Range(topLine, 0, topLine, 0),
        renderOptions: {
          after: { contentText: labelText, color: WAKE_COLORS.amber, margin: '0 0 0 16px' }
        }
      }
    ]);

    const dimRanges: vscode.Range[] = [];
    for (let i = 0; i < doc.lineCount; i += 1) {
      if (i < topLine || i > topLine + 24) {
        dimRanges.push(new vscode.Range(i, 0, i, doc.lineAt(i).text.length));
      }
    }
    editor.setDecorations(dimmedDecoration, dimRanges);
  }

  async function exit(): Promise<void> {
    if (!isActive) return;
    isActive = false;
    clearDecorations();
    await vscode.commands.executeCommand('setContext', 'wake.ghostScrubActive', false);
    if (vscode.window.activeTextEditor?.document.uri.scheme === SCRUB_SCHEME) {
      await vscode.commands.executeCommand('workbench.action.closeActiveEditor');
    }
  }

  return {
    get scheme() {
      return SCRUB_SCHEME;
    },
    get isActive() {
      return isActive;
    },
    contentProvider,
    async toggle() {
      if (isActive) {
        await exit();
        return;
      }
      const activeEditor = vscode.window.activeTextEditor;
      if (activeEditor && activeEditor.document.uri.scheme === 'file') {
        const relPath = vscode.workspace.asRelativePath(activeEditor.document.uri, false);
        bridge.saveCheckpoint(Date.now(), 'MANUAL', relPath, activeEditor.document.getText());
      }
      checkpoints = bridge.scrubAt(MAX_CHECKPOINTS);
      if (checkpoints.length === 0) {
        vscode.window.setStatusBarMessage(
          'Wake: No recorded checkpoints available for Ghost-Scrub yet.',
          4000
        );
        return;
      }
      activeIndex = checkpoints.length - 1;
      isActive = true;
      await vscode.commands.executeCommand('setContext', 'wake.ghostScrubActive', true);
      await renderCurrentCheckpoint();
    },
    async stepBack() {
      if (!isActive || checkpoints.length === 0) return;
      activeIndex = Math.max(0, activeIndex - 1);
      await renderCurrentCheckpoint();
    },
    async stepForward() {
      if (!isActive || checkpoints.length === 0) return;
      activeIndex = Math.min(checkpoints.length - 1, activeIndex + 1);
      await renderCurrentCheckpoint();
    },
    async commitJump() {
      if (!isActive) return;
      const record = checkpoints[activeIndex];
      await exit();
      const workspaceFolder = vscode.workspace.workspaceFolders?.[0];
      if (!record || !workspaceFolder) return;
      const targetUri = path.isAbsolute(record.filePath)
        ? vscode.Uri.file(record.filePath)
        : vscode.Uri.joinPath(workspaceFolder.uri, record.filePath);
      try {
        const doc = await vscode.workspace.openTextDocument(targetUri);
        await vscode.window.showTextDocument(doc, { preview: false });
      } catch (error: unknown) {
        const message = error instanceof Error ? error.message : 'Unable to open checkpoint file.';
        console.warn(`[wake:ghostScrub] Jump failed: ${message}`);
      }
    },
    exit,
    dispose() {
      clearDecorations();
      playheadDecoration.dispose();
      dimmedDecoration.dispose();
      emitter.dispose();
    }
  };
}
