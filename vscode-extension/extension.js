const vscode = require("vscode");
const fs = require("fs");
const path = require("path");

const STATE_KEY = "gitconnect.liveProject";
let activeSync = null;
const syncStarts = new Map();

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
    return `${prefix}/${rel}`;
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
      vscode.window.showWarningMessage(`${file}: ${error.message || error}. Your local file was kept.`);
    } finally {
      saving.delete(file);
      if (saved) {
        const doc = vscode.workspace.textDocuments.find((item) => relativePath(item.uri) === file);
        if (doc && doc.getText() !== syncedContents.get(file)) queueDocument(doc);
      }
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
        if (Number(draft.revision) > currentRevision) await installRemote(draft);
      }
      status.text = "$(sync) Git-Connect Live";
    } catch (error) {
      status.text = "$(warning) Git-Connect Offline";
      status.tooltip = error.message || "Live sync disconnected";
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
  disposables.push(watcher);
  disposables.push(vscode.workspace.onDidChangeTextDocument((event) => queueDocument(event.document)));
  disposables.push(vscode.workspace.onDidSaveTextDocument(queueDocument));

  activeSync = {
    projectId: config.projectId,
    root,
    dispose() {
      clearInterval(interval);
      for (const timer of saveTimers.values()) clearTimeout(timer);
      for (const disposable of disposables) disposable.dispose();
    },
  };
  const interval = setInterval(refresh, 1400);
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
  const output = vscode.window.createOutputChannel("Git-Connect Live");
  context.subscriptions.push(output);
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
  if (config) startSync(context, config);
}

function deactivate() {
  if (activeSync) activeSync.dispose();
  activeSync = null;
}

module.exports = { activate, deactivate };
