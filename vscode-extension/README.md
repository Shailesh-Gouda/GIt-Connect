# Git-Connect Live Drafts for VS Code

This small VS Code extension syncs saved project files with Git-Connect's live drafts. It does not create Git commits. GitHub remains unchanged until someone commits from Git-Connect or pushes from VS Code.

## Install for development

1. Open this `vscode-extension` folder in VS Code.
2. Press **F5** to open an Extension Development Host.
3. In that VS Code window, sign in to Git-Connect in a browser and open an authorized project code page.
4. Choose **Share → Clone & connect live in VS Code** and allow VS Code to open the link.

The extension trusts `https://git-connect.onrender.com` by default. If Git-Connect runs on another domain, set `gitconnectLive.serviceUrl` in VS Code settings to that exact HTTPS site before pairing. If an older install has an explicit `https://port-polio.onrender.com` setting, change or remove it, then reload/update the extension.

The extension redeems a short-lived, one-use pairing code, stores the project token in VS Code Secret Storage, and clones the project repository. Pairing links expire after two minutes; VS Code access tokens expire after 30 days and are checked against the project's current collaboration access.

Use **Clone & connect live in VS Code** in the Git-Connect code page's Share menu. This pairs the project and starts the Git clone; after you open the cloned repository, edits sync both ways as you work. A plain GitHub clone does not pair live drafts. Git-Connect live drafts do not create Git commits; commit or push separately when you want to update GitHub. If both sides edit the same file before syncing, VS Code asks which version to keep instead of silently replacing it.

The extension syncs edits and newly created files in the project's code folder. It does not sync file deletions yet. Portfolio management, collaboration approvals, deployment controls, and the Git-Connect web preview remain in the website.

## Extension commands

- **Git-Connect: Show Live Sync Status** reports the paired project and matching local clone.
- **Git-Connect: Reconnect Current Project** restarts live sync if the connection stopped.
- **Git-Connect: Disconnect Current Project** removes the local pairing token and stops live sync. It leaves local files and GitHub unchanged.

Live sync access is checked against the current accepted collaboration. Owners can manage collaborators and Git-Connect editable file paths from the website's **Collaborations** page. GitHub repository permissions are managed separately by GitHub and can be broader than Git-Connect's live editing limits.
