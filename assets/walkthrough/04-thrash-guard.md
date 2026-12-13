# Getting Unstuck with Thrash Guard

When Wake notices signs of spinning your wheels-bouncing between the same 2–3 files without real code changes, undoing and redoing the same lines, or running nearly the same failing terminal command 4+ times the status bar waveform turns **red** and marks the churned lines in the editor gutter.

## Your two recovery options

Hover over the red gutter mark or click the red status bar waveform to choose:

1. **Rubber-Duck Diff:** Opens a side-by-side comparison between your current file and the last snapshot taken when your tests passed.
2. **Checkpoint & Fork:** Saves your current draft to a local recovery branch/checkpoint so nothing is lost, then cleanly resets the file to the last passing snapshot.
