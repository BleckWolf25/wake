# Change Impact & Commit Summaries

## Blast-Radius Hint

Pause your cursor inside a function, method, class, or exported constant for about half a second (`600ms`). Wake shows a quiet single-line hint right above the declaration:

`blast radius: 14 refs · 4 co-edited files`

- **refs:** How many places in your project reference that symbol.
- **co-edited files:** How many other files were historically edited alongside this file.

## Generate Causal Summary

When you are ready to commit, open the **Source Control** panel and click the clock icon (**Generate Causal Summary**) in the panel header, or run **Wake: Synthesize Decision Trail** from the Command Palette.

Wake fills your commit message box (or copies to your clipboard) with a short summary of the files you changed, reverted attempts, and commands that failed along the way.
