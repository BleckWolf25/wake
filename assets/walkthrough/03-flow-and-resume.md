# Flow Shield & Break Recovery

Wake helps protect your concentration when you hit a steady rhythm, and helps you pick up the thread after stepping away.

## Adaptive Flow Shield (Teal)

After about **6 minutes** of steady typing with low file-switching, the status bar turns teal and Wake reduces visual clutter:

- Hides the editor minimap
- Dims inactive editor tabs
- Hides minor `Hint` and `Info` squiggles (keeping `Errors` and `Warnings`)
- Turns on VSCode Do Not Disturb for notifications

As soon as you pause for **90 seconds**, hit a failing terminal command, or trigger Thrash Guard, Wake restores all of your original settings automatically.

## Black-Box Resume

If you return after **25+ minutes** away (or reopen VSCode after an unexpected close), Wake displays a single-line reminder above your active code showing the last file, function, and any command that failed before you left.

It fades out on its own after **8 seconds** or as soon as you type **3 characters**.
