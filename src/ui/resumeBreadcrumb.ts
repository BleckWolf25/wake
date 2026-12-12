/**
 * @file resumeBreadcrumb.ts
 *
 * @version 1.0.0
 * @author BleckWolf25
 * @license MIT
 *
 * @summary Transient CodeLens breadcrumb strip reconstructing context after idle interruptions.
 *
 * @description
 * Renders a single-line Black-Box Resume CodeLens directly above the active enclosing symbol
 * when returning from an idle gap, automatically fading after 8s or 3 typed characters.
 *
 * @since 12/12/2026
 * @updated 12/12/2026
 */
// ---------- IMPORTS
import path from 'node:path';
import * as vscode from 'vscode';
import type { ResumeTrail } from '@/types/wake';

// ---------- TYPES
/**
 * Represents the Black-Box Resume CodeLens controller and auto-dismiss lifecycle.
 */
export interface ResumeBreadcrumbController {
  provider: vscode.CodeLensProvider;
  show: (trail: ResumeTrail, editor: vscode.TextEditor | undefined) => void;
  recordTypedCharacters: (charCount: number) => void;
  jumpToTrail: () => Promise<void>;
  dismiss: () => void;
  dispose: () => void;
}

// ---------- HELPER FUNCTIONS
function formatBreadcrumbTitle(trail: ResumeTrail): string {
  const fileName = path.basename(trail.filePath);
  const symbolPart = trail.symbolName ? `${trail.symbolName}() \u2192 ` : '';
  const base = `[wake] last trail: ${symbolPart}${fileName}:${trail.lineStart}`;
  if (!trail.failedCommand) return `${base}  [Jump] [Dismiss]`;

  const cleanOutput = trail.failedOutput ? ` (${trail.failedOutput.slice(0, 48)})` : '';
  return `${base} \u2192 failed: \`${trail.failedCommand}\`${cleanOutput}  [Jump] [Dismiss]`;
}

// ---------- PUBLIC METHODS
export function createResumeBreadcrumbController(
  fadeDurationMs: number,
  dismissKeystrokes: number
): ResumeBreadcrumbController {
  const emitter = new vscode.EventEmitter<void>();
  let activeTrail: ResumeTrail | null = null;
  let targetLine = 0;
  let targetUriString: string | null = null;
  let typedKeystrokeCount = 0;
  let fadeTimer: ReturnType<typeof setTimeout> | null = null;

  function dismiss(): void {
    if (fadeTimer) {
      clearTimeout(fadeTimer);
      fadeTimer = null;
    }
    if (!activeTrail) return;
    activeTrail = null;
    targetUriString = null;
    typedKeystrokeCount = 0;
    void vscode.commands.executeCommand('setContext', 'wake.resumeBreadcrumbVisible', false);
    emitter.fire();
  }

  function show(trail: ResumeTrail, editor: vscode.TextEditor | undefined): void {
    dismiss();
    activeTrail = trail;
    typedKeystrokeCount = 0;
    targetUriString = editor?.document.uri.toString() ?? null;
    targetLine = editor
      ? Math.max(0, editor.selection.active.line)
      : Math.max(0, trail.lineStart - 1);

    void vscode.commands.executeCommand('setContext', 'wake.resumeBreadcrumbVisible', true);
    emitter.fire();
    fadeTimer = setTimeout(dismiss, fadeDurationMs);
  }

  function recordTypedCharacters(charCount: number): void {
    if (!activeTrail || charCount <= 0) return;
    typedKeystrokeCount += charCount;
    if (typedKeystrokeCount >= dismissKeystrokes) dismiss();
  }

  async function jumpToTrail(): Promise<void> {
    if (!activeTrail) return;
    const trail = activeTrail;
    dismiss();

    const workspaceFolder = vscode.workspace.workspaceFolders?.[0];
    if (!workspaceFolder) return;

    const targetUri = path.isAbsolute(trail.filePath)
      ? vscode.Uri.file(trail.filePath)
      : vscode.Uri.joinPath(workspaceFolder.uri, trail.filePath);

    try {
      const doc = await vscode.workspace.openTextDocument(targetUri);
      const editor = await vscode.window.showTextDocument(doc, { preview: false });
      const pos = new vscode.Position(Math.max(0, trail.lineStart - 1), 0);
      editor.selection = new vscode.Selection(pos, pos);
      editor.revealRange(new vscode.Range(pos, pos), vscode.TextEditorRevealType.InCenter);
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : 'Unable to open trail file.';
      console.warn(`[wake:resume] Jump failed: ${message}`);
    }
  }

  const provider: vscode.CodeLensProvider = {
    onDidChangeCodeLenses: emitter.event,
    provideCodeLenses(document: vscode.TextDocument): vscode.CodeLens[] {
      if (!activeTrail) return [];
      if (targetUriString && document.uri.toString() !== targetUriString) return [];
      const safeLine = Math.max(0, Math.min(targetLine, Math.max(0, document.lineCount - 1)));
      return [
        new vscode.CodeLens(new vscode.Range(safeLine, 0, safeLine, 0), {
          title: formatBreadcrumbTitle(activeTrail),
          command: 'wake.jumpToResumeBreadcrumb'
        })
      ];
    }
  };

  return {
    provider,
    show,
    recordTypedCharacters,
    jumpToTrail,
    dismiss,
    dispose() {
      dismiss();
      emitter.dispose();
    }
  };
}
