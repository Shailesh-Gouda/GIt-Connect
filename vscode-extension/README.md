# Git-Connect Live Drafts for VS Code

This small VS Code extension syncs saved project files with Git-Connect's live drafts. It does not create Git commits. GitHub remains unchanged until someone commits from Git-Connect or pushes from VS Code.

## Install for development

1. Open this `vscode-extension` folder in VS Code.
2. Press **F5** to open an Extension Development Host.
3. In that VS Code window, sign in to Git-Connect in a browser and open an authorized project code page.
4. Choose **Share → Connect live drafts in VS Code** and allow VS Code to open the link.

The extension trusts `https://port-polio.onrender.com` by default. If Git-Connect runs on another domain, set `gitconnectLive.serviceUrl` in VS Code settings to that exact HTTPS site before pairing.

The extension redeems a short-lived, one-use pairing code, stores the project token in VS Code Secret Storage, and clones the project repository. Pairing links expire after two minutes; VS Code access tokens expire after 30 days and are checked against the project's current collaboration access.

Edit and save files under the project's code folder. Saved changes sync to the shared Git-Connect draft; changes from other connected editors sync back into the VS Code workspace. If both sides edit the same file before syncing, VS Code keeps the local file and reports the conflict so it is not silently replaced.

The extension syncs project files only. Portfolio management, collaboration approvals, deployment controls, and the Git-Connect web preview remain in the website.
