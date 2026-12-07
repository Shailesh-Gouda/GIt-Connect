# Git-Connect feature guide

This guide describes what the current website and VS Code extension can do, where to find each feature, and which actions update GitHub.

## Projects and code

- **Projects** lists your projects and includes a **Projects shared with me** section for accepted collaborations.
- **Project categories** group projects and include GitHub links, previews, and collaboration controls.
- **Git-Connect code view** lists project files, opens an editor, and can show a live preview beside the code.
- **Edit and commit** saves a draft to Git-Connect while you work. Choose **Commit to GitHub** when you want to create a GitHub commit.
- Project owners can add, rename, and delete files. Collaborators can do those actions only when the owner grants the matching access.
- **Deploy** publishes eligible projects with GitHub Pages. Visibility controls and the live URL appear with the project tools.

## Collaboration

Open **Projects → Collaboration** or visit **Collaborations** from the Projects page.

- Project owners can invite a GitHub developer or review an incoming request.
- Developers can request access to selected project files. Owners can accept or decline.
- Accepted projects appear in **Projects shared with me** and have an **Open shared project** link.
- Owners can grant access to all files or choose specific files, allow file creation, allow file deletion and renaming, remove a collaborator, or restore a removed collaboration by sending a new invite.
- Developers can accept or decline an invite, cancel a request, or leave a project.
- File and action rules are enforced in Git-Connect's editor, preview, and live sync APIs. GitHub's repository permission can be broader. A developer may need to accept GitHub's separate repository invitation before Git operations work, especially for private repositories.

## Live collaboration and VS Code

From a project code page, use **Share → Clone & connect live in VS Code**. This pairs the project and opens a Git clone.

- Website edits and VS Code edits share live drafts with authorized collaborators.
- VS Code syncs text edits, new files, and deletions. A collaborator's remote deletion asks before removing your local file. If both copies changed, VS Code asks which copy to keep.
- A private-repository collaborator can create new files from the website first; the server cannot check whether a private GitHub path already exists from the VS Code pairing alone.
- Live drafts do not make GitHub commits. Review changes in Git's Source Control view and commit/push with Git, or use **Commit to GitHub** in the website.
- Pairing codes expire after two minutes. Extension access tokens are stored in VS Code Secret Storage and expire after 30 days. Use **Git-Connect: Open Pairing Page** to pair again.
- The extension has commands to show status, sync now, reconnect, open sync output, and disconnect. Disconnect revokes the server token when the service is reachable and clears the local token.
- Set **Git-Connect: Sync Interval Ms** and **Git-Connect: Exclude Patterns** in VS Code Settings. By default, sync checks every 1.4 seconds and skips Git metadata and dependency folders.

## AI chat

The **AI** button opens the coding assistant. On a code page, the assistant can use the open file as context, suggest code, apply a suggestion to the editor with Undo, or create a file when your access allows it. Suggestions are not saved until you choose to commit them. Chat history is kept for the current browser session. Signed-in users can teach account-specific answers with the teach command: teach: question => answer.

Choose **ChatGPT** or **Claude** in the provider bar. The site owner can configure OPENAI_API_KEY or ANTHROPIC_API_KEY; model names can be set with OPENAI_CHAT_MODEL or ANTHROPIC_CHAT_MODEL. Users can also enter a provider API key in **AI settings**. A user key stays in the current tab's memory and is sent through the Git-Connect server to the chosen provider; it is not saved in Git-Connect's database. Do not enter a key on a shared device. Provider API usage may be billed separately; a ChatGPT or Claude subscription by itself is not API access.

The assistant's display name and accent color can be customized in **AI settings** and are stored in that browser.

## Run and configure

Install dependencies and start the Flask app:

```powershell
py -m pip install -r requirements.txt
py app.py
```

GitHub OAuth requires GITHUB_CLIENT_ID, GITHUB_CLIENT_SECRET, GITHUB_REDIRECT_URI, and FLASK_SECRET_KEY. Add either AI provider key to enable it for all site users; both are optional when each user supplies their own API key. See README.md for deployment and persistent SQLite storage settings.

For extension development and pairing settings, see vscode-extension/README.md.
