# Git-Connect Live Collaboration for VS Code

Click the **Git-Connect** icon in the Activity Bar (left edge of VS Code, like Copilot or Source Control) to open the control panel. Everything you need is in one place, with no commands to remember.

## What's in the panel

| Section | What it does |
| --- | --- |
| **Live sync** | One switch to turn live collaboration on or off. Shows the project, connection status and when it last checked. **Sync now**, **Reconnect** and **Disconnect** are one click away. |
| **Project chat** | Message accepted project collaborators and attach PNG, JPG, GIF or WebP photos from the sidebar. |
| **Changes** | Every uncommitted file with a checkbox. Click a file to open it, or use the hover buttons to see the diff, discard changes, or stop sharing that file in live sync. A green dot marks files shared by live sync. |
| **Commit** | Write a message (or press **Suggest message**), then **Commit** or **Commit & Push**. Only the files you tick are committed. |
| **Pull / Push** | Shows the branch and how many commits you're ahead or behind. Uses VS Code's Git, so your existing sign-in is used. |
| **Quick actions** | Open any file, create a new file inside the shared project folder, open the Git-Connect site, or view the sync log. |
| **AI assistants** | Connect ChatGPT or Claude. This opens Git-Connect so the provider authorizes access directly; no passwords or API keys are entered or stored in VS Code. |
| **Activity** | A running feed of files sent, received, deleted, committed, and any conflicts or errors. |

The status bar (bottom left) also shows **Live / Paused / Offline** and opens the panel when clicked.

## Getting started

1. Install the `.vsix`: Extensions view → `...` menu → **Install from VSIX...**
2. Sign in to Git-Connect in a browser and open an authorized project's code page.
3. Choose **Share → Clone & connect live in VS Code** and allow VS Code to open the link.
4. Open the cloned folder. Edits now sync both ways as you work.

Live drafts never create Git commits. Commit and push when you want GitHub updated, from the panel or Source Control.

## Safety

- If you and a collaborator both change the same file, VS Code asks which version to keep. Nothing is overwritten silently.
- Remote deletions ask before removing your local copy.
- Discarding changes always asks first. If live sync is on, the confirmation tells you the reverted file will be shared too.
- The access token is kept in VS Code Secret Storage. Pairing links expire after two minutes and tokens after 30 days.
- The extension only trusts the site set in `gitconnectLive.serviceUrl` (default `https://git-connect.onrender.com`).

## Commands

All commands are in the Command Palette under **Git-Connect:** — Open Panel, Toggle Live Sync, Sync Now, Commit Workspace Changes, Push, Pull, New File, Open File, Open Pairing Page, Open Git-Connect Site, Show Sync Output, Reconnect, Disconnect, Connect ChatGPT, Connect Claude, Open Settings.

## Settings

- `gitconnectLive.serviceUrl`: the trusted Git-Connect site.
- `gitconnectLive.syncIntervalMs`: how often to check for collaborator changes (default 1400).
- `gitconnectLive.excludePatterns`: files never shared by live sync. The panel's "stop sharing this file" button adds to this list.
- `gitconnectLive.notifyOnRemoteChanges`: show a notification when collaborators' edits arrive (default off).

## Development

Open this folder in VS Code and press **F5** to launch an Extension Development Host.

```
extension.js     commands, status bar, sidebar wiring
src/sync.js      live sync engine
src/gitOps.js    status, commit, discard, message suggestions
src/panel.js     sidebar webview host
media/           sidebar UI (main.js, main.css)
```
