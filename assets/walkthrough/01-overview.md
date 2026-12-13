# Reading the Status Bar Pulse

Wake has no sidebar panel and never shows popups while you type. Its main indicator is the **12-bar waveform** in the bottom-left of your status bar, right next to your Git branch.

| Color & Shape | State | What it means |
| :--- | :--- | :--- |
| Flat grey line | **IDLE** | You are reading, paused, or away from the keyboard. |
| Amber bars | **EXPLORING** | You are editing or moving between files; Wake is recording snapshots. |
| Teal bars | **FLOW** | Steady, uninterrupted coding; Focus protection is turned on. |
| Red bars | **THRASH** | You may be stuck in a loop (switching files, undoing, or failing tests repeatedly). |

## What happens to your data

Everything Wake records stays locally on your computer. Secrets such as API tokens, private keys, and passwords are stripped out before anything is saved.
