# Git-Connect Live Collaboration for VS Code

The extension pairs an authorized GitHub clone with Git-Connect, then syncs text edits, new files, and deletions with collaborators. It does not create Git commits. Use Git's Source Control view to review, commit, and push changes to GitHub when you are ready.

## Install for development

1. Open this `vscode-extension` folder in VS Code.
2. Press **F5** to open an Extension Development Host.
3. In that VS Code window, sign in to Git-Connect in a browser and open an authorized project code page.
4. Choose **Share → Clone & connect live in VS Code** and allow VS Code to open the link.

The extension trusts `https://git-connect.onrender.com` by default. If Git-Connect runs on another domain, set `gitconnectLive.serviceUrl` in VS Code settings to that exact HTTPS site before pairing. If an older install has an explicit `https://port-polio.onrender.com` setting, change or remove it, then reload/update the extension.

The extension redeems a short-lived, one-use pairing code, stores the project token in VS Code Secret Storage, and clones the project repository. Pairing links expire after two minutes; VS Code access tokens expire after 30 days and are checked against the project's current collaboration access.

Use **Clone & connect live in VS Code** in the Git-Connect code page's Share menu. This pairs the project and starts the Git clone; after you open the cloned repository, edits sync both ways as you work. A plain GitHub clone does not pair live drafts. Git-Connect live drafts do not create Git commits; commit or push separately when you want to update GitHub. If both sides edit the same file before syncing, VS Code asks which version to keep instead of silently replacing it.

The extension syncs edits, new files, and deletions inside the project's code folder. A remote deletion asks before removing a local file; if both copies changed, you choose which copy to keep. Deletions and edits are shared as live drafts first. GitHub is changed only when someone commits and pushes using Git, or commits from the Git-Connect website.

The Git-Connect activity-bar view provides Live sync On/Off, Connect ChatGPT, Connect Claude, and Commit workspace changes. AI connections open Git-Connect's permission page so the provider authorizes access directly; the extension never asks for or stores an AI password or API key. Commit uses the local Git repository and prompts for a commit message. Push remains under your control in VS Code Source Control.

## Extension commands

- **Git-Connect: Show Live Sync Status** reports the paired project and matching local clone.
- **Git-Connect: Open Pairing Page** opens the current project so you can create a fresh pairing after access expires.
- **Git-Connect: Sync Now** checks for collaborator updates immediately.
- **Git-Connect: Show Sync Output** opens connection diagnostics without exposing file contents.
- **Git-Connect: Reconnect Current Project** restarts live sync if the connection stopped.
- **Git-Connect: Disconnect Current Project** revokes the server token when reachable, clears the local token, and stops sync. It leaves local files and GitHub unchanged.

Customize **Git-Connect: Sync Interval Ms** and **Git-Connect: Exclude Patterns** in VS Code Settings. The defaults check every 1.4 seconds and skip the Git metadata and dependency folders.

Live sync access is checked against the current accepted collaboration, allowed file list, and create/delete controls. Owners manage these from **Projects → Collaboration** or the **Collaborations** page. GitHub repository permissions are managed separately by GitHub and can be broader than Git-Connect's live editing limits. The collaborator must accept GitHub's repository invitation before the clone can read or push a private repository.
