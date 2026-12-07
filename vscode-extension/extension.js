const vscode = require("vscode");
const fs = require("fs");
const path = require("path");
const { execFile } = require("child_process");

const STATE_KEY = "gitconnect.liveProject";
let activeSync = null;
let outputChannel = null;
const syncStarts = new Map();
const LIVE_ENABLED_KEY = "gitconnect.liveEnabled";

function runGit(args, cwd) {
  return new Promise((resolve, reject) => execFile("git", args, { cwd, windowsHide: true }, (error, stdout, stderr) => {
    if (error) reject(new Error((stderr || stdout || error.message).trim())); else resolve(stdout.trim());
  }));
}

class GitConnectViewProvider {
  constructor(context) { this.context = context; }
  getTreeItem(element) { return element; }
  getChildren() {
    const enabled = this.context.globalState.get(LIVE_ENABLED_KEY, true);
    return [
      [ `Live sync: ${enabled ? "On" : "Off"}`, "gitconnectLive.toggleLive", enabled ? "radio-tower" : "circle-slash" ],
      [ "Connect ChatGPT", "gitconnectLive.connectChatGPT", "account" ],
      [ "Connect Claude", "gitconnectLive.connectClaude", "account" ],
      [ "Commit workspace changes", "gitconnectLive.commit", "git-commit" ],
    ].map(([label, command, icon]) => { const item = new vscode.TreeItem(label); item.command = { command, title: label }; item.iconPath = new vscode.ThemeIcon(icon); return item; });
  }
}

function tokenKey(projectId) {
  return `gitconnect.liveToken.${projectId}`;
}

function endpoint(base, owner, category, projectId, suffix) {
  const safeCategory = encodeURIComponent(category);
  return `${base}/portfolio/${encodeURIComponent(owner)}/projects/${safeCategory}/${projectId}/code/live${suffix}`;
}

function normalizeRepo(url) {
  return (url || "").toLowerCase().replace(/^https?:\/\//, "").replace(/\.git$/, "").replace(/\/$/, "");
}

function matchingWorkspace(config) {
  const expected = normalizeRepo(config.repoUrl).replace("github.com/", "");
  for (const folder of vscode.workspace.workspaceFolders || []) {
    const gitConfig = path.join(folder.uri.fsPath, ".git", "config");
    try {
      const contents = fs.readFileSync(gitConfig, "utf8").toLowerCase();
      const remotes = [...contents.matchAll(/url\s*=\s*([^\r\n]+)/g)].map((match) =>
        normalizeRepo(match[1].trim()).replace(/^git@github\.com:/, "github.com/")
      );
      if (remotes.some((remote) => remote.replace("github.com/", "") === expected)) return folder;
    } catch {
      // This folder is not a normal Git clone.
    }
  }
  return null;
}

async function apiFetch(config, token, url, options = {}) {
  const response = await fetch(url, {
    ...options,
    headers: {
      Authorization: `Bearer ${token}`,
      ...(options.body ? { "Content-Type": "application/json" } : {}),
      ...(options.headers || {}),
    },
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error || `Git-Connect returned ${response.status}.`);
  return data;
}

function safeFilePath(root, codeRoot, relativePath) {
  const clean = (relativePath || "").replace(/\\/g, "/").replace(/^\/+/, "");
  if (!clean || clean.split("/").some((part) => !part || part === "." || part === "..")) return null;
  const target = path.resolve(root, ...clean.split("/"));
  const prefix = path.resolve(codeRoot) + path.sep;
  return target.startsWith(prefix) ? target : null;
}

async function redeemPair(context, base, pairCode) {
  const response = await fetch(`${base}/code/live/redeem`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ pair_code: pairCode }),
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error || "The pairing link could not be used.");

  const config = {
    base: base.replace(/\/$/, ""),
    owner: data.github_login,
    category: data.category,
    projectId: data.project_id,
    codePath: (data.code_path || "").replace(/\\/g, "/").replace(/^\/+|\/+$/g, ""),
    repoUrl: data.repo_url,
  };
  if (!config.codePath || !config.repoUrl) throw new Error("This project is missing its repository folder information.");

  const shouldClone = !matchingWorkspace(config);
  if (shouldClone) config.seedBaselineOnFirstSync = true;
  await context.globalState.update(STATE_KEY, config);
  await context.secrets.store(tokenKey(config.projectId), data.access_token);
  vscode.window.showInformationMessage("Git-Connect live access is paired. Open the cloned project in VS Code to start syncing.");

  if (shouldClone) {
    try {
      await vscode.commands.executeCommand("git.clone", config.repoUrl);
    } catch (error) {
      vscode.window.showErrorMessage(`Could not start the Git clone: ${error.message || error}`);
    }
  }
  return config;
}

async function startSync(context, config) {
  const folder = matchingWorkspace(config);
  if (!folder) return;
  const syncKey = `${config.projectId}:${folder.uri.fsPath}`;
  if (activeSync?.projectId === config.projectId && activeSync.root === folder.uri.fsPath) return;
  if (syncStarts.has(syncKey)) return syncStarts.get(syncKey);
  const starting = initializeSync(context, config, folder);
  syncStarts.set(syncKey, starting);
  try {
    await starting;
  } finally {
    if (syncStarts.get(syncKey) === starting) syncStarts.delete(syncKey);
  }
}

async function initializeSync(context, config, folder) {
  if (activeSync) activeSync.dispose();

  const token = await context.secrets.get(tokenKey(config.projectId));
  if (!token) {
    vscode.window.showWarningMessage("Reconnect this project from Git-Connect to refresh its VS Code access.");
    return;
  }
  const root = folder.uri.fsPath;
  const codeRoot = path.resolve(root, ...config.codePath.split("/"));
  const prefix = path.relative(root, codeRoot).replace(/\\/g, "/");
  if (!prefix || prefix.startsWith("..") || path.isAbsolute(prefix)) {
    vscode.window.showErrorMessage("The project code folder is outside this repository.");
    return;
  }

  const revisions = new Map();
  const syncedContents = new Map();
  const saveTimers = new Map();
  const saving = new Set();
  const blocked = new Set();
  const updating = new Set();
  const disposables = [];
  const extensionSettings = vscode.workspace.getConfiguration("gitconnectLive");
  const configuredExcludes = extensionSettings.get("excludePatterns", ["**/.git/**", "**/node_modules/**"]);
  const excludedMatchers = (Array.isArray(configuredExcludes) ? configuredExcludes : []).filter((item) => typeof item === "string").map((pattern) => {
    const value = pattern.replace(/\\/g, "/");
    let source = "";
    for (let i = 0; i < value.length;) {
      const char = value[i];
      if (char === "*" && value[i + 1] === "*") {
        if (value[i + 2] === "/") { source += "(?:.*/)?"; i += 3; }
        else { source += ".*"; i += 2; }
      } else if (char === "*") { source += "[^/]*"; i += 1; }
      else if (char === "?") { source += "[^/]"; i += 1; }
      else { source += "\\.^$+()|{}[]".includes(char) ? "\\" + char : char; i += 1; }
    }
    return new RegExp("^" + source + "$", "i");
  });
  const isExcluded = (file) => excludedMatchers.some((matcher) => matcher.test(file));
  const status = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Left, 20);
  status.text = "$(sync~spin) Git-Connect Live";
  status.tooltip = "Syncing project drafts without Git commits";
  status.show();
  disposables.push(status);

  const liveUrl = (suffix = "") => endpoint(config.base, config.owner, config.category, config.projectId, suffix);
  const localPath = (relative) => safeFilePath(root, codeRoot, relative);
  const relativePath = (documentUri) => {
    const abs = path.resolve(documentUri.fsPath);
    const rel = path.relative(codeRoot, abs).replace(/\\/g, "/");
    if (!rel || rel.startsWith("..") || path.isAbsolute(rel)) return null;
    if (rel.split("/").some((part) => part === "." || part === "..")) return null;
    const file = `${prefix}/${rel}`;
    return isExcluded(file) ? null : file;
  };

  const installRemote = async (draft, force = false) => {
    const target = localPath(draft.file_path);
    if (!target) return;
    const uri = vscode.Uri.file(target);
    const openDoc = vscode.workspace.textDocuments.find((doc) => doc.uri.fsPath === target);
    let current = null;
    if (openDoc) current = openDoc.getText();
    else {
      try { current = (await vscode.workspace.fs.readFile(uri)).toString(); }
      catch { current = null; }
    }

    const known = syncedContents.get(draft.file_path);
    if (!force && current !== null && current !== draft.content && (known === undefined || current !== known) && !saving.has(draft.file_path)) {
      blocked.add(draft.file_path);
      revisions.set(draft.file_path, Number(draft.revision));
      const choice = await vscode.window.showWarningMessage(
        `Both sides changed ${draft.file_path}. Choose which version to keep.`,
        "Use shared version",
        "Keep my local version"
      );
      if (choice === "Use shared version") {
        blocked.delete(draft.file_path);
        await installRemote(draft, true);
      } else if (choice === "Keep my local version") {
        blocked.delete(draft.file_path);
        await pushFile(draft.file_path, current);
      }
      return;
    }
    if (current === draft.content) {
      revisions.set(draft.file_path, Number(draft.revision));
      syncedContents.set(draft.file_path, draft.content);
      return;
    }

    revisions.set(draft.file_path, Number(draft.revision));
    syncedContents.set(draft.file_path, draft.content);
    updating.add(draft.file_path);
    try {
      await vscode.workspace.fs.createDirectory(vscode.Uri.file(path.dirname(target)));
      if (openDoc) {
        const edit = new vscode.WorkspaceEdit();
        edit.replace(uri, new vscode.Range(openDoc.positionAt(0), openDoc.positionAt(openDoc.getText().length)), draft.content);
        await vscode.workspace.applyEdit(edit);
        await openDoc.save();
      } else {
        await vscode.workspace.fs.writeFile(uri, Buffer.from(draft.content, "utf8"));
      }
    } finally {
      updating.delete(draft.file_path);
    }
  };

  const pushFile = async (file, content) => {
    if (updating.has(file) || saving.has(file) || blocked.has(file) || content === syncedContents.get(file)) return;
    saving.add(file);
    let saved = false;
    try {
      const data = await apiFetch(config, token, liveUrl(), {
        method: "POST",
        body: JSON.stringify({ file_path: file, content, revision: revisions.get(file) || 0 }),
      });
      revisions.set(file, Number(data.revision));
      syncedContents.set(file, content);
      status.text = "$(sync) Git-Connect Live";
      saved = true;
    } catch (error) {
      status.text = "$(warning) Git-Connect Sync Conflict";
      outputChannel?.appendLine(`Could not sync ${file}: ${error.message || error}`);
      vscode.window.showWarningMessage(`${file}: ${error.message || error}. Your local file was kept.`);
    } finally {
      saving.delete(file);
      if (saved) {
        const doc = vscode.workspace.textDocuments.find((item) => relativePath(item.uri) === file);
        if (doc && doc.getText() !== syncedContents.get(file)) queueDocument(doc);
      }
    }
  };

  const pushDelete = async (file) => {
    if (updating.has(file) || saving.has(file) || blocked.has(file)) return;
    const timer = saveTimers.get(file);
    if (timer) clearTimeout(timer);
    saveTimers.delete(file);
    saving.add(file);
    try {
      const data = await apiFetch(config, token, liveUrl("/delete"), {
        method: "POST",
        body: JSON.stringify({ file_path: file, revision: revisions.get(file) || 0 }),
      });
      revisions.set(file, Number(data.revision));
      syncedContents.delete(file);
      status.text = "$(sync) Git-Connect Live";
    } catch (error) {
      status.text = "$(warning) Git-Connect Sync Conflict";
      outputChannel?.appendLine(`Could not sync deletion of ${file}: ${error.message || error}`);
      vscode.window.showWarningMessage(`${file}: ${error.message || error}. The shared file was kept.`);
    } finally {
      saving.delete(file);
    }
  };

  const installRemoteDelete = async (draft) => {
    const target = localPath(draft.file_path);
    if (!target) return;
    let current = null;
    try { current = (await vscode.workspace.fs.readFile(vscode.Uri.file(target))).toString(); }
    catch { current = null; }
    const known = syncedContents.get(draft.file_path);
    revisions.set(draft.file_path, Number(draft.revision));
    if (current === null) { syncedContents.delete(draft.file_path); return; }
    if (known !== undefined && current !== known) {
      blocked.add(draft.file_path);
      const choice = await vscode.window.showWarningMessage(
        `A collaborator deleted ${draft.file_path}, but your local copy has edits. Choose which version to keep.`,
        "Delete my copy",
        "Keep my copy"
      );
      blocked.delete(draft.file_path);
      if (choice === "Keep my copy") await pushFile(draft.file_path, current);
      else if (choice === "Delete my copy") {
        updating.add(draft.file_path);
        try { await vscode.workspace.fs.delete(vscode.Uri.file(target)); } finally { updating.delete(draft.file_path); }
        syncedContents.delete(draft.file_path);
      }
      return;
    }
    const choice = await vscode.window.showWarningMessage(`A collaborator deleted ${draft.file_path}. Remove your local copy too?`, "Delete local file", "Keep local file");
    if (choice === "Delete local file") {
      updating.add(draft.file_path);
      try { await vscode.workspace.fs.delete(vscode.Uri.file(target)); } finally { updating.delete(draft.file_path); }
      syncedContents.delete(draft.file_path);
    } else if (choice === "Keep local file") {
      await pushFile(draft.file_path, current);
    }
  };

  const queueDocument = (document) => {
    if (document.uri.scheme !== "file") return;
    const file = relativePath(document.uri);
    if (!file || updating.has(file)) return;
    const previous = saveTimers.get(file);
    if (previous) clearTimeout(previous);
    saveTimers.set(file, setTimeout(() => {
      saveTimers.delete(file);
      pushFile(file, document.getText());
    }, 450));
  };

  let refreshing = false;
  let initializing = true;
  const refresh = async () => {
    if (refreshing || initializing) return;
    refreshing = true;
    try {
      const data = await apiFetch(config, token, liveUrl("/snapshot"));
      for (const draft of data.drafts || []) {
        if (saving.has(draft.file_path) || saveTimers.has(draft.file_path)) continue;
        const currentRevision = revisions.get(draft.file_path) || 0;
        if (Number(draft.revision) > currentRevision) {
          if (draft.deleted) await installRemoteDelete(draft);
          else await installRemote(draft);
        }
      }
      status.text = "$(sync) Git-Connect Live";
    } catch (error) {
      status.text = "$(warning) Git-Connect Offline";
      status.tooltip = error.message || "Live sync disconnected";
      outputChannel?.appendLine(`Live sync check failed: ${error.message || error}`);
    } finally {
      refreshing = false;
    }
  };

  const watcher = vscode.workspace.createFileSystemWatcher(new vscode.RelativePattern(folder, `${prefix}/**/*`));
  watcher.onDidChange((uri) => {
    const doc = vscode.workspace.textDocuments.find((item) => item.uri.fsPath === uri.fsPath);
    if (doc) queueDocument(doc);
    else {
      const file = relativePath(uri);
      if (!file || updating.has(file)) return;
      const target = localPath(file);
      vscode.workspace.fs.readFile(uri).then((bytes) => pushFile(file, Buffer.from(bytes).toString("utf8"))).catch(() => {});
    }
  }, null, disposables);
  watcher.onDidCreate((uri) => {
    const file = relativePath(uri);
    if (!file || updating.has(file)) return;
    vscode.workspace.fs.readFile(uri).then((bytes) => pushFile(file, Buffer.from(bytes).toString("utf8"))).catch(() => {});
  }, null, disposables);
  watcher.onDidDelete((uri) => {
    const file = relativePath(uri);
    if (file && !updating.has(file)) pushDelete(file);
  }, null, disposables);
  disposables.push(watcher);
  disposables.push(vscode.workspace.onDidChangeTextDocument((event) => queueDocument(event.document)));
  disposables.push(vscode.workspace.onDidSaveTextDocument(queueDocument));

  activeSync = {
    projectId: config.projectId,
    root,
    refreshNow: refresh,
    dispose() {
      clearInterval(interval);
      for (const timer of saveTimers.values()) clearTimeout(timer);
      for (const disposable of disposables) disposable.dispose();
    },
  };
  const syncIntervalMs = Math.min(30000, Math.max(1000, Number(extensionSettings.get("syncIntervalMs", 1400)) || 1400));
  const interval = setInterval(refresh, syncIntervalMs);
  if (config.seedBaselineOnFirstSync) {
    try {
      const localFiles = await vscode.workspace.findFiles(
        new vscode.RelativePattern(folder, `${prefix}/**/*`),
        "**/{.git,node_modules}/**",
        2000
      );
      for (const uri of localFiles) {
        const file = relativePath(uri);
        if (!file || saving.has(file) || saveTimers.has(file)) continue;
        const bytes = await vscode.workspace.fs.readFile(uri);
        revisions.set(file, 0);
        syncedContents.set(file, Buffer.from(bytes).toString("utf8"));
      }
      const savedConfig = { ...config };
      delete savedConfig.seedBaselineOnFirstSync;
      await context.globalState.update(STATE_KEY, savedConfig);
      delete config.seedBaselineOnFirstSync;
    } catch (error) {
      status.tooltip = `Could not seed the cloned repository baseline: ${error.message || error}`;
      const savedConfig = { ...config };
      delete savedConfig.seedBaselineOnFirstSync;
      await context.globalState.update(STATE_KEY, savedConfig);
      delete config.seedBaselineOnFirstSync;
    }
  }
  for (const document of vscode.workspace.textDocuments) {
    if (document.isDirty && relativePath(document.uri)) queueDocument(document);
  }
  initializing = false;
  await refresh();
}

function activate(context) {
  outputChannel = vscode.window.createOutputChannel("Git-Connect Live");
  context.subscriptions.push(outputChannel);
  context.subscriptions.push(vscode.window.registerTreeDataProvider("gitconnectLive.controls", new GitConnectViewProvider(context)));
  const statusCommand = vscode.commands.registerCommand("gitconnectLive.status", async () => {
    const config = context.globalState.get(STATE_KEY);
    if (config) {
      await startSync(context, config);
      const folder = matchingWorkspace(config);
      vscode.window.showInformationMessage(folder
        ? `Git-Connect is connected to ${config.owner}/${config.category} in ${path.basename(folder.uri.fsPath)}.`
        : "Project access is saved. Open the matching GitHub clone to start live sync.");
    }
    else vscode.window.showInformationMessage("Open an authorized Git-Connect project and choose Share → Connect live drafts in VS Code.");
  });
  context.subscriptions.push(statusCommand);

  context.subscriptions.push(vscode.commands.registerCommand("gitconnectLive.pair", async () => {
    const config = context.globalState.get(STATE_KEY);
    if (!config) return vscode.window.showInformationMessage("Open an authorized project on Git-Connect, then choose Share → Clone & connect live in VS Code.");
    const url = `${config.base}/portfolio/${encodeURIComponent(config.owner)}/projects/${encodeURIComponent(config.category)}/${config.projectId}/code`;
    await vscode.env.openExternal(vscode.Uri.parse(url));
    vscode.window.showInformationMessage("On the Git-Connect page, open Share and choose Clone & connect live in VS Code to create a fresh access token.");
  }));

  context.subscriptions.push(vscode.commands.registerCommand("gitconnectLive.syncNow", async () => {
    if (!activeSync) {
      const config = context.globalState.get(STATE_KEY);
      if (config) await startSync(context, config);
    }
    if (activeSync?.refreshNow) await activeSync.refreshNow();
    else vscode.window.showInformationMessage("Open the matching project clone and connect it from Git-Connect first.");
  }));
  context.subscriptions.push(vscode.commands.registerCommand("gitconnectLive.toggleLive", async () => {
    const enabled = !context.globalState.get(LIVE_ENABLED_KEY, true);
    await context.globalState.update(LIVE_ENABLED_KEY, enabled);
    if (enabled) {
      const config = context.globalState.get(STATE_KEY);
      if (config) await startSync(context, config);
    } else if (activeSync) { activeSync.dispose(); activeSync = null; }
    vscode.window.showInformationMessage(`Git-Connect live sync is now ${enabled ? "on" : "off"}.`);
  }));
  context.subscriptions.push(vscode.commands.registerCommand("gitconnectLive.commit", async () => {
    const folder = vscode.workspace.workspaceFolders?.[0];
    if (!folder) return vscode.window.showInformationMessage("Open a Git repository first.");
    const message = await vscode.window.showInputBox({ prompt: "Commit message", placeHolder: "Describe your changes" });
    if (!message?.trim()) return;
    try {
      await runGit(["add", "-A"], folder.uri.fsPath);
      await runGit(["commit", "-m", message.trim()], folder.uri.fsPath);
      vscode.window.showInformationMessage("Workspace changes committed. Push them from Source Control when ready.");
    } catch (error) { vscode.window.showErrorMessage(`Commit failed: ${error.message || error}`); }
  }));
  const connectAi = async (provider) => {
    const base = (vscode.workspace.getConfiguration("gitconnectLive").get("serviceUrl") || "").replace(/\/$/, "");
    await vscode.env.openExternal(vscode.Uri.parse(`${base}/settings/integrations/ai?provider=${provider}&source=vscode`));
    vscode.window.showInformationMessage(`Continue in Git-Connect to authorize ${provider}. Review or cancel permissions there.`);
  };
  context.subscriptions.push(vscode.commands.registerCommand("gitconnectLive.connectChatGPT", () => connectAi("chatgpt")));
  context.subscriptions.push(vscode.commands.registerCommand("gitconnectLive.connectClaude", () => connectAi("claude")));
  context.subscriptions.push(vscode.commands.registerCommand("gitconnectLive.output", () => outputChannel.show(true)));

  context.subscriptions.push(vscode.commands.registerCommand("gitconnectLive.reconnect", async () => {
    const config = context.globalState.get(STATE_KEY);
    if (!config) return vscode.window.showInformationMessage("Pair a project from Git-Connect first.");
    if (activeSync) { activeSync.dispose(); activeSync = null; }
    await startSync(context, config);
    vscode.window.showInformationMessage("Git-Connect reconnect requested. Check the status bar for sync state.");
  }));

  context.subscriptions.push(vscode.commands.registerCommand("gitconnectLive.disconnect", async () => {
    const config = context.globalState.get(STATE_KEY);
    if (!config) return vscode.window.showInformationMessage("No Git-Connect project is connected.");
    const choice = await vscode.window.showWarningMessage("Disconnect live sync for this project? Your local files and GitHub repository will stay as they are.", "Disconnect");
    if (choice !== "Disconnect") return;
    const token = await context.secrets.get(tokenKey(config.projectId));
    if (token) {
      try { await apiFetch(config, token, endpoint(config.base, config.owner, config.category, config.projectId, "/revoke"), { method: "POST" }); }
      catch { /* Local credentials are still cleared when the service is offline. */ }
    }
    if (activeSync) { activeSync.dispose(); activeSync = null; }
    await context.secrets.delete(tokenKey(config.projectId));
    await context.globalState.update(STATE_KEY, undefined);
    vscode.window.showInformationMessage("Git-Connect live sync disconnected.");
  }));

  context.subscriptions.push(vscode.window.registerUriHandler({
    async handleUri(uri) {
      if (uri.path !== "/connect") return;
      const params = new URLSearchParams(uri.query);
      const base = (params.get("base") || "").replace(/\/$/, "");
      const pairCode = params.get("pair") || "";
      const trustedBase = (vscode.workspace.getConfiguration("gitconnectLive").get("serviceUrl") || "")
        .replace(/\/$/, "");
      if (!base.startsWith("https://") || base !== trustedBase || !pairCode) {
        vscode.window.showErrorMessage("This Git-Connect VS Code link is invalid.");
        return;
      }
      try {
        const config = await redeemPair(context, base, pairCode);
        await startSync(context, config);
      } catch (error) {
        vscode.window.showErrorMessage(error.message || "Could not connect this project.");
      }
    },
  }));

  context.subscriptions.push(vscode.workspace.onDidChangeWorkspaceFolders(async () => {
    const config = context.globalState.get(STATE_KEY);
    if (config) await startSync(context, config);
  }));

  const config = context.globalState.get(STATE_KEY);
  if (config && context.globalState.get(LIVE_ENABLED_KEY, true)) startSync(context, config);
}

function deactivate() {
  if (activeSync) activeSync.dispose();
  activeSync = null;
}

module.exports = { activate, deactivate };
