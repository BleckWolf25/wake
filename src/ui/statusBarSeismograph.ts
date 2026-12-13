/**
 * @file statusBarSeismograph.ts
 *
 * @version 1.0.1
 * @author Wake Contributors
 * @license MIT
 *
 * @summary Flush-left 36px VSCode status-bar micro-oscilloscope and bow-wave mark renderer.
 *
 * @description
 * Updates the status-bar seismograph every 2000ms with signal colors (amber, teal, vermilion)
 * and builds crisp inline SVG oscilloscope and bow-wave mark tooltips using tabular numerals.
 *
 * @since 12/12/2026
 * @updated 12/12/2026
 */
// ---------- IMPORTS
import * as vscode from 'vscode';
import { WAKE_COLORS } from '@/config/wakeConfig';
import type { BridgeBackendMode, PulseSnapshot } from '@/types/wake';

// ---------- CONSTANTS
const BAR_GLYPHS = [
  '\u2581',
  '\u2582',
  '\u2583',
  '\u2584',
  '\u2585',
  '\u2586',
  '\u2587',
  '\u2588'
] as const;
const FLAT_WAVEFORM = '\u2581'.repeat(12);
const STATUS_BAR_PRIORITY = 10000;
const SVG_WIDTH = 36;
const SVG_HEIGHT = 14;

// ---------- TYPES
/**
 * Represents the status-bar seismograph controller managed by the extension lifecycle.
 */
export interface StatusBarSeismograph {
  update: (
    pulse: PulseSnapshot,
    backendMode: BridgeBackendMode,
    isRecordingHighlight: boolean
  ) => void;
  dispose: () => void;
}

// ---------- HELPER FUNCTIONS
function pickColorForPulse(
  pulse: PulseSnapshot,
  isRecordingHighlight: boolean
): string | vscode.ThemeColor {
  if (pulse.state === 'THRASH') return WAKE_COLORS.vermilion;
  if (pulse.state === 'FLOW' && pulse.isFlowShieldActive) return WAKE_COLORS.teal;
  if (isRecordingHighlight) return WAKE_COLORS.amber;
  return new vscode.ThemeColor('statusBar.foreground');
}

function pickStrokeHex(pulse: PulseSnapshot, isRecordingHighlight: boolean): string {
  if (pulse.state === 'THRASH') return WAKE_COLORS.vermilion;
  if (pulse.state === 'FLOW' && pulse.isFlowShieldActive) return WAKE_COLORS.teal;
  if (isRecordingHighlight) return WAKE_COLORS.amber;
  return '#A1A1AA';
}

function padTwelveBars(bars: number[]): number[] {
  if (bars.length >= 12) return bars.slice(-12);
  return [...Array.from({ length: 12 - bars.length }, () => 1), ...bars];
}

function formatGlyphWaveform(bars: number[]): string {
  return padTwelveBars(bars)
    .map((level) => {
      const idx = Math.max(0, Math.min(BAR_GLYPHS.length - 1, Math.round(((level - 1) / 9) * 7)));
      return BAR_GLYPHS[idx] ?? '\u2581';
    })
    .join('');
}

// ---------- PUBLIC METHODS
export function buildSeismographSvg(pulse: PulseSnapshot, isRecordingHighlight = false): string {
  const strokeColor = pickStrokeHex(pulse, isRecordingHighlight);
  const bars = padTwelveBars(pulse.bars);

  if (pulse.state === 'IDLE') {
    return [
      `<svg xmlns="http://www.w3.org/2000/svg" width="${SVG_WIDTH}" height="${SVG_HEIGHT}" `,
      `viewBox="0 0 ${SVG_WIDTH} ${SVG_HEIGHT}" fill="none">`,
      `<line x1="0" y1="12" x2="${SVG_WIDTH}" y2="12" stroke="${strokeColor}" stroke-width="1" />`,
      '</svg>'
    ].join('');
  }

  const rects = bars
    .map((level, index) => {
      const clamped = Math.max(1, Math.min(10, level));
      const barHeight = Math.max(1, Math.round((clamped / 10) * 12));
      const x = index * 3;
      const y = SVG_HEIGHT - barHeight;
      return `<rect x="${x}" y="${y}" width="2" height="${barHeight}" fill="${strokeColor}" />`;
    })
    .join('');

  return [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${SVG_WIDTH}" height="${SVG_HEIGHT}" `,
    `viewBox="0 0 ${SVG_WIDTH} ${SVG_HEIGHT}" fill="none">${rects}</svg>`
  ].join('');
}

export function buildBowWaveSvg(color = '#E5A93C'): string {
  return [
    '<svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" ',
    'viewBox="0 0 16 16" fill="none">',
    `<path d="M6 4H10M4 8H12M2 12H14" stroke="${color}" stroke-width="2" `,
    'stroke-linecap="butt" /></svg>'
  ].join('');
}

export function createStatusBarSeismograph(): StatusBarSeismograph {
  const item = vscode.window.createStatusBarItem(
    vscode.StatusBarAlignment.Left,
    STATUS_BAR_PRIORITY
  );
  item.name = 'Wake Seismograph';
  item.command = 'wake.toggleGhostScrub';
  item.text = FLAT_WAVEFORM;

  const initialTooltip = new vscode.MarkdownString('', true);
  initialTooltip.isTrusted = true;
  initialTooltip.appendMarkdown(
    'Wake is standing by. Click to enter Ghost-Scrub (`Cmd/Ctrl + Shift + \\`) \u00b7 ' +
      '[Open Guide](command:wake.openGuide)\n'
  );
  item.tooltip = initialTooltip;
  item.show();

  return {
    update(pulse, backendMode, isRecordingHighlight) {
      item.text = pulse.state === 'IDLE' ? FLAT_WAVEFORM : formatGlyphWaveform(pulse.bars);
      item.color = pickColorForPulse(pulse, isRecordingHighlight);
      item.command = pulse.state === 'THRASH' ? 'wake.openRubberDuckDiff' : 'wake.toggleGhostScrub';

      const svgUri = `data:image/svg+xml;utf8,${encodeURIComponent(
        buildSeismographSvg(pulse, isRecordingHighlight)
      )}`;
      const markUri = `data:image/svg+xml;utf8,${encodeURIComponent(
        buildBowWaveSvg(pickStrokeHex(pulse, isRecordingHighlight))
      )}`;

      const tooltip = new vscode.MarkdownString('', true);
      tooltip.isTrusted = true;
      tooltip.supportHtml = true;
      tooltip.appendMarkdown(
        `<img src="${markUri}" width="14" height="14" /> **Wake** (${pulse.state}) ` +
          `<img src="${svgUri}" width="36" height="14" />\n\n`
      );
      tooltip.appendMarkdown(
        `- Cadence: \`${pulse.cadenceScore.toFixed(2)}\` | ` +
          `Entropy: \`${pulse.entropyRatio.toFixed(2)}\`\n`
      );
      tooltip.appendMarkdown(
        `- Flow Shield: \`${pulse.isFlowShieldActive ? 'engaged' : 'standby'}\` | ` +
          `Core: \`${backendMode}\`\n`
      );
      if (pulse.isThrashing && pulse.thrashReason) {
        tooltip.appendMarkdown(
          '\n[Inspect Rubber-Duck Diff](command:wake.openRubberDuckDiff) \u00b7 ' +
            '[Checkpoint & Fork](command:wake.checkpointAndFork) \u00b7 ' +
            '[Open Guide](command:wake.openGuide)\n'
        );
      } else {
        tooltip.appendMarkdown(
          '\nClick to enter Ghost-Scrub Overlay (`Cmd/Ctrl + Shift + \\`) \u00b7 ' +
            '[Open Guide](command:wake.openGuide)\n'
        );
      }
      item.tooltip = tooltip;
    },
    dispose: () => item.dispose()
  };
}
