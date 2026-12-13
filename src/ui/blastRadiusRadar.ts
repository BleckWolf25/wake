/**
 * @file blastRadiusRadar.ts
 *
 * @version 1.0.1
 * @author Wake Contributors
 * @license MIT
 *
 * @summary Cursor-dwell CodeLens annotating LSP reference count and historical co-edit files.
 *
 * @description
 * Waits for a 600ms cursor dwell inside a declaration symbol, queries VSCode reference
 * providers alongside SQLite co-edit affinity, and renders a quiet blast-radius annotation.
 *
 * @since 12/12/2026
 * @updated 12/12/2026
 */
// ---------- IMPORTS
import * as vscode from 'vscode';
import type { WakeBridge } from '@/bridge';

// ---------- CONSTANTS
const TRACKED_KINDS = new Set<vscode.SymbolKind>([
  vscode.SymbolKind.Function,
  vscode.SymbolKind.Method,
  vscode.SymbolKind.Class,
  vscode.SymbolKind.Constant,
  vscode.SymbolKind.Interface
]);

// ---------- TYPES
interface RadarAnnotation {
  uriString: string;
  line: number;
  label: string;
}

/**
 * Represents the Edit-Blast-Radius Radar CodeLens controller.
 */
export interface BlastRadiusRadarController {
  provider: vscode.CodeLensProvider;
  scheduleDwellCheck: (editor: vscode.TextEditor | undefined, dwellMs: number) => void;
  dispose: () => void;
}

// ---------- HELPER FUNCTIONS
/**
 * Flattens a tree of DocumentSymbols into a single array preserving the original order and hierarchy
 * @param symbols The array of DocumentSymbols to flatten
 * @returns A flat array of DocumentSymbols
 */
function flattenSymbols(symbols: vscode.DocumentSymbol[]): vscode.DocumentSymbol[] {
  const flat: vscode.DocumentSymbol[] = [];
  for (const sym of symbols) {
    flat.push(sym);
    if (sym.children.length > 0) flat.push(...flattenSymbols(sym.children));
  }
  return flat;
}

/**
 * Finds the enclosing declaration of a symbol given a position in the document.
 * @param symbols The array of DocumentSymbol to search through
 * @param position The position in the document to find the enclosing declaration for
 * @returns An array of candidate DocumentSymbols that enclose the given position, sorted by their range size.
 */
function findEnclosingDeclaration(
  symbols: vscode.DocumentSymbol[],
  position: vscode.Position
): vscode.DocumentSymbol | null {
  const candidates = flattenSymbols(symbols).filter(
    (sym) => TRACKED_KINDS.has(sym.kind) && sym.range.contains(position)
  );
  if (candidates.length === 0) return null;
  candidates.sort(
    (a, b) => a.range.end.line - a.range.start.line - (b.range.end.line - b.range.start.line)
  );
  return candidates[0] ?? null;
}

// ---------- PUBLIC METHODS
export function createBlastRadiusRadar(bridge: WakeBridge): BlastRadiusRadarController {
  const emitter = new vscode.EventEmitter<void>();
  let dwellTimer: ReturnType<typeof setTimeout> | null = null;
  let activeAnnotation: RadarAnnotation | null = null;

  async function computeForEditor(editor: vscode.TextEditor): Promise<void> {
    const doc = editor.document;
    try {
      const symbols = await vscode.commands.executeCommand<vscode.DocumentSymbol[]>(
        'vscode.executeDocumentSymbolProvider',
        doc.uri
      );
      const enclosing = symbols?.length
        ? findEnclosingDeclaration(symbols, editor.selection.active)
        : null;
      if (!enclosing) {
        activeAnnotation = null;
        emitter.fire();
        return;
      }

      const refLocations = await vscode.commands.executeCommand<vscode.Location[]>(
        'vscode.executeReferenceProvider',
        doc.uri,
        enclosing.selectionRange.start
      );
      const refCount = Math.max(0, (refLocations?.length ?? 1) - 1);
      const coEditCount = bridge.queryCoEditCount(vscode.workspace.asRelativePath(doc.uri, false));

      activeAnnotation = {
        uriString: doc.uri.toString(),
        line: enclosing.range.start.line,
        label: `blast radius: ${refCount} refs \u00b7 ${coEditCount} co-edited files`
      };
      emitter.fire();
    } catch {
      activeAnnotation = null;
      emitter.fire();
    }
  }

  function scheduleDwellCheck(editor: vscode.TextEditor | undefined, dwellMs: number): void {
    if (dwellTimer) {
      clearTimeout(dwellTimer);
      dwellTimer = null;
    }
    if (editor?.document.uri.scheme !== 'file') {
      if (activeAnnotation) {
        activeAnnotation = null;
        emitter.fire();
      }
      return;
    }
    dwellTimer = setTimeout(() => {
      void computeForEditor(editor);
    }, dwellMs);
  }

  const provider: vscode.CodeLensProvider = {
    onDidChangeCodeLenses: emitter.event,
    provideCodeLenses(document: vscode.TextDocument): vscode.CodeLens[] {
      if (!activeAnnotation || activeAnnotation.uriString !== document.uri.toString()) return [];
      const safeLine = Math.max(
        0,
        Math.min(activeAnnotation.line, Math.max(0, document.lineCount - 1))
      );
      return [
        new vscode.CodeLens(new vscode.Range(safeLine, 0, safeLine, 0), {
          title: activeAnnotation.label,
          command: ''
        })
      ];
    }
  };

  return {
    provider,
    scheduleDwellCheck,
    dispose() {
      if (dwellTimer) {
        clearTimeout(dwellTimer);
        dwellTimer = null;
      }
      emitter.dispose();
    }
  };
}
