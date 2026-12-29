const vscode = require("vscode");
const path = require("path");
const store = require("./src/store");
const sync = require("./src/sync");
const gitOps = require("./src/gitOps");
const { ControlsView } = require("./src/panel");
const { STATE_KEY, LIVE_ENABLED_KEY } = require("./src/constants");

function activate(context) {
  const output = vscode.window.createOutputChannel("Git-Connect Live");
  store.channel = output;
  context.subscriptions.push(output);

  /* ---------- helpers ---------- */

  const getConfig = () => context.globalState.get(STATE_KEY);
  const isLiveEnabled = () => context.globalState.get(LIVE_ENABLED_KEY, true);
  const serviceBase = () => {
    const base = (vscode.workspace.getConfiguration("gitconnectLive").get("serviceUrl") || "").replace(/\/$/, "");
    return base.startsWith("https://") ? base : null;
  };
  const projectUrl = (config) =>
    `${config.base}/portfolio/${encodeURIComponent(config.owner)}/projects/${encodeURIComponent(config.category)}/${config.projectId}/code`;
  async function projectChat(method = "GET", payload = null) {
    const config = getConfig();
    if (!config) throw new Error("Connect a Git-Connect project first.");
    const token = await context.secrets.get(sync.tokenKey(config.projectId));
    if (!token) throw new Error("Reconnect this project to use project chat.");
    const url = `${config.base}/portfolio/${encodeURIComponent(config.owner)}/projects/${encodeURIComponent(config.category)}/${config.projectId}/code/live/messages`;
    const response = await fetch(url, { method, headers: { Authorization: `Bearer ${token}`, ...(payload ? { "Content-Type": "application/json" } : {}) }, ...(payload ? { body: JSON.stringify(payload) } : {}) });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || "Project chat is unavailable.");
    return data;
  }

  const deriveSyncState = (config, enabled, folder) => {
    if (!config) return "notconnected";
    if (!enabled) return "paused";
    if (!folder) return "noclone";
    return store.sync.state === "idle" ? "syncing" : store.sync.state;
  };

  const gitFolder = () => {
    const config = getConfig();
    return (config && sync.matchingWorkspace(config)) || vscode.workspace.workspaceFolders?.[0] || null;
  };

  let busy = null;
  const withBusy = async (label, task) => {
    if (busy) return;
    busy = label;
    view.refresh(0);
    try {
      return await task();
    } finally {
      busy = null;
      view.refresh(0);
    }
  };

  const fail = (prefix, error) => {
    const message = `${prefix}: ${error?.message || error}`;
    store.log("error", message);
    view.notice("error", message);
    vscode.window.showErrorMessage(message);
  };

  /* ---------- sidebar state ---------- */

  async function getState() {
    const config = getConfig();
    const enabled = isLiveEnabled();
    const syncFolder = config ? sync.matchingWorkspace(config) : null;
    const folder = syncFolder || vscode.workspace.workspaceFolders?.[0] || null;

    let git = { ok: false, reason: "no-folder" };
    if (folder) {
      git = await gitOps.summary(folder.uri.fsPath);
      if (git.ok) for (const f of git.files) f.live = !!syncFolder && enabled && sync.isTracked(config, f.path);
    }
    return {
      project: config ? `${config.owner}/${config.category}` : null,
      liveEnabled: enabled,
      syncState: deriveSyncState(config, enabled, syncFolder),
      syncDetail: store.sync.detail,
      lastSync: store.lastSync,
      busy,
      git,
      activity: store.activity.slice(0, 30),
    };
  }

  async function findChange(relPath) {
    const folder = gitFolder();
    if (!folder) throw new Error("Open a folder first.");
    const git = await gitOps.summary(folder.uri.fsPath);
    if (!git.ok) throw new Error("This folder isn't a Git repository.");
    const file = git.files.find((f) => f.path === relPath);
    if (!file) throw new Error(`${relPath} no longer has changes.`);
    return { git, file, abs: path.join(git.root, ...file.path.split("/")) };
  }

  /* ---------- actions ---------- */

  async function setLive(enabled) {
    await context.globalState.update(LIVE_ENABLED_KEY, enabled);
    const config = getConfig();
    if (enabled) {
      if (config) await sync.startSync(context, config);
    } else {
      sync.stopSync();
    }
    store.log("info", `Live sync turned ${enabled ? "on" : "off"}`);
    updateStatusBar();
    view.refresh(0);
  }

  async function doCommit({ files, message, push }) {
    if (typeof message !== "string" || !message.trim()) throw new Error("Write a commit message first.");
    if (!Array.isArray(files) || !files.length) throw new Error("Tick at least one file to commit.");
    await withBusy(push ? "Committing and pushing…" : "Committing…", async () => {
      const folder = gitFolder();
      if (!folder) throw new Error("Open a folder first.");
      const git = await gitOps.summary(folder.uri.fsPath);
      if (!git.ok) throw new Error("This folder isn't a Git repository.");
      const wanted = new Set(files);
      const selected = git.files.filter((f) => wanted.has(f.path));
      if (!selected.length) throw new Error("Those files no longer have changes.");
      try {
        await gitOps.commit(git.root, selected, message.trim().slice(0, 1000));
      } catch (error) {
        return fail("Commit failed", error);
      }
      store.log("commit", `Committed ${selected.length} file${selected.length === 1 ? "" : "s"}: ${message.trim()}`);
      view.post({ type: "clearMessage" });
      if (!push) return view.notice("ok", `Committed ${selected.length} file${selected.length === 1 ? "" : "s"}. Push when you're ready.`);
      try {
        await vscode.commands.executeCommand("git.push", vscode.Uri.file(git.root));
        store.log("push", "Pushed to the remote");
        view.notice("ok", "Committed and pushed.");
      } catch (error) {
        fail("Committed, but push failed", error);
      }
    });
  }

  async function runGitCommand(command, label, doneText) {
    await withBusy(label, async () => {
      const folder = gitFolder();
      if (!folder) return view.notice("error", "Open a folder first.");
      try {
        await vscode.commands.executeCommand(command, vscode.Uri.file(folder.uri.fsPath));
        store.log(command === "git.pull" ? "pull" : "push", doneText);
        view.notice("ok", doneText);
      } catch (error) {
        fail(`${label.replace("…", "")} failed`, error);
      }
    });
  }

  async function excludeFromSync(relPath) {
    const config = getConfig();
    if (!config || !sync.isTracked(config, relPath)) return view.notice("error", "That file isn't part of live sync.");
    const settings = vscode.workspace.getConfiguration("gitconnectLive");
    const patterns = settings.get("excludePatterns", []);
    if (!patterns.includes(relPath)) {
      const target = vscode.workspace.workspaceFolders?.length ? vscode.ConfigurationTarget.Workspace : vscode.ConfigurationTarget.Global;
      await settings.update("excludePatterns", [...patterns, relPath], target);
    }
    store.log("info", `${relPath} is no longer shared by live sync`);
    view.notice("ok", `${path.posix.basename(relPath)} stays on this computer from now on. Edit the exclude list in Settings to undo.`);
  }

  async function discardChange(relPath) {
    const { git, file, abs } = await findChange(relPath);
    const live = !!getConfig() && isLiveEnabled() && sync.isTracked(getConfig(), file.path);
    const detail = [
      file.status === "U" || file.status === "A" ? "The new file will be moved to your trash." : "Your edits to this file will be lost.",
      live ? "Live sync is on, so the reverted version will be shared with collaborators too." : "",
    ].filter(Boolean).join(" ");
    const choice = await vscode.window.showWarningMessage(`Discard changes to ${file.path}?`, { modal: true, detail }, "Discard");
    if (choice !== "Discard") return;
    try {
      const result = await gitOps.discard(git.root, file.path, file.status);
      if (result === "trash") await vscode.workspace.fs.delete(vscode.Uri.file(abs), { useTrash: true });
      store.log("info", `Discarded changes to ${file.path}`);
      view.notice("ok", `Discarded changes to ${path.posix.basename(file.path)}.`);
    } catch (error) {
      fail("Couldn't discard", error);
    }
    view.refresh(0);
  }

  async function newFile() {
    const config = getConfig();
    const syncFolder = config ? sync.matchingWorkspace(config) : null;
    const folder = syncFolder || vscode.workspace.workspaceFolders?.[0];
    if (!folder) return vscode.window.showInformationMessage("Open a folder first.");
    const base = syncFolder ? path.resolve(folder.uri.fsPath, ...config.codePath.split("/")) : folder.uri.fsPath;
    const name = await vscode.window.showInputBox({
      title: "New file",
      prompt: syncFolder ? `Created inside ${config.codePath} and shared with collaborators` : "Path relative to the workspace folder",
      placeHolder: "src/example.js",
      validateInput: (value) => {
        const clean = value.trim().replace(/\\/g, "/");
        if (!clean) return "Enter a file name.";
        if (clean.startsWith("/") || /^[a-zA-Z]:/.test(clean) || clean.split("/").some((p) => p === ".." || p === "." || !p)) return "Use a simple relative path like src/app.js.";
        return null;
      },
    });
    if (!name) return;
    const target = path.resolve(base, ...name.trim().replace(/\\/g, "/").split("/"));
    if (!target.startsWith(path.resolve(base) + path.sep)) return;
    const uri = vscode.Uri.file(target);
    try {
      await vscode.workspace.fs.stat(uri);
    } catch {
      await vscode.workspace.fs.createDirectory(vscode.Uri.file(path.dirname(target)));
      await vscode.workspace.fs.writeFile(uri, new Uint8Array());
    }
    await vscode.window.showTextDocument(uri);
  }

  /* ---------- status bar ---------- */

  const statusBar = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Left, 20);
  statusBar.command = "gitconnectLive.openPanel";
  context.subscriptions.push(statusBar);

  function updateStatusBar() {
    const config = getConfig();
    if (!config) return statusBar.hide();
    const syncFolder = sync.matchingWorkspace(config);
    const state = deriveSyncState(config, isLiveEnabled(), syncFolder);
    const table = {
      live: ["$(broadcast) Git-Connect: Live", "Live sync is on. Click to open Git-Connect."],
      syncing: ["$(sync~spin) Git-Connect", "Connecting to Git-Connect…"],
      paused: ["$(debug-pause) Git-Connect: Paused", "Live sync is paused. Click to open Git-Connect."],
      offline: ["$(warning) Git-Connect: Offline", store.sync.detail || "Can't reach Git-Connect."],
      conflict: ["$(warning) Git-Connect: Attention", store.sync.detail || "A file could not sync."],
      noclone: ["$(folder) Git-Connect: Open clone", "Open the cloned repository folder to start syncing."],
      needsreconnect: ["$(warning) Git-Connect: Reconnect", "Access expired. Reconnect from Git-Connect."],
    };
    const [text, tooltip] = table[state] || table.syncing;
    statusBar.text = text;
    statusBar.tooltip = tooltip;
    statusBar.backgroundColor = ["offline", "conflict", "needsreconnect"].includes(state)
      ? new vscode.ThemeColor("statusBarItem.warningBackground")
      : undefined;
    statusBar.show();
  }

  /* ---------- sidebar wiring ---------- */

  const run = (command) => vscode.commands.executeCommand(command);

  const view = new ControlsView(context, {
    getState,
    async onMessage(msg) {
      if (!msg || typeof msg.type !== "string") return;
      switch (msg.type) {
        case "ready": return view.refresh(0);
        case "chatLoad": {
          try { view.post({ type: "chatData", data: await projectChat() }); }
          catch (error) { view.post({ type: "chatError", error: error.message }); }
          return;
        }
        case "chatSend": {
          try {
            const data = await projectChat("POST", { body: String(msg.body || ""), image_data: String(msg.image_data || "") });
            view.post({ type: "chatData", data, sent: true });
          } catch (error) { view.post({ type: "chatError", error: error.message }); }
          return;
        }
        case "toggleLive": return setLive(!isLiveEnabled());
        case "syncNow": return run("gitconnectLive.syncNow");
        case "reconnect": return run("gitconnectLive.reconnect");
        case "disconnect": return run("gitconnectLive.disconnect");
        case "output": return run("gitconnectLive.output");
        case "openSite": return run("gitconnectLive.openSite");
        case "quickOpen": return run("workbench.action.quickOpen");
        case "newFile": return run("gitconnectLive.newFile");
        case "openFolder": return run("workbench.action.files.openFolder");
        case "pull": return runGitCommand("git.pull", "Pulling…", "Pulled the latest changes.");
        case "push": return runGitCommand("git.push", "Pushing…", "Pushed to the remote.");
        case "connectAI":
          if (msg.provider === "chatgpt") return run("gitconnectLive.connectChatGPT");
          if (msg.provider === "claude") return run("gitconnectLive.connectClaude");
          return;
        case "suggest": {
          const folder = gitFolder();
          const git = folder ? await gitOps.summary(folder.uri.fsPath) : null;
          const wanted = new Set(Array.isArray(msg.files) ? msg.files : []);
          const chosen = git?.ok ? git.files.filter((f) => wanted.has(f.path)) : [];
          return view.post({ type: "suggestion", text: gitOps.suggestMessage(chosen) });
        }
        case "commit":
          try {
            return await doCommit({ files: msg.files, message: msg.message, push: !!msg.push });
          } catch (error) {
            return view.notice("error", error.message);
          }
        case "openFile": {
          const { abs, file } = await findChange(String(msg.path));
          if (file.status === "D") return vscode.commands.executeCommand("git.openChange", vscode.Uri.file(abs));
          return vscode.window.showTextDocument(vscode.Uri.file(abs));
        }
        case "openDiff": {
          const { abs } = await findChange(String(msg.path));
          try {
            return await vscode.commands.executeCommand("git.openChange", vscode.Uri.file(abs));
          } catch {
            return vscode.window.showTextDocument(vscode.Uri.file(abs));
          }
        }
        case "discard": return discardChange(String(msg.path));
        case "exclude": return excludeFromSync(String(msg.path));
      }
    },
  });

  context.subscriptions.push(
    vscode.window.registerWebviewViewProvider("gitconnectLive.controls", view)
  );

  // Refresh the sidebar and status bar when things change.
  store.on("change", () => { updateStatusBar(); view.refresh(); });
  store.on("synced", (value) => view.post({ type: "lastSync", value }));
  const poll = setInterval(() => view.refresh(), 5000);
  context.subscriptions.push({ dispose: () => clearInterval(poll) });
  const fsWatcher = vscode.workspace.createFileSystemWatcher("**/*");
  const bump = () => view.refresh(600);
  fsWatcher.onDidChange(bump);
  fsWatcher.onDidCreate(bump);
  fsWatcher.onDidDelete(bump);
  context.subscriptions.push(fsWatcher);
  context.subscriptions.push(vscode.window.onDidChangeWindowState((e) => { if (e.focused) view.refresh(0); }));

  /* ---------- commands ---------- */

  const register = (id, fn) => context.subscriptions.push(vscode.commands.registerCommand(id, fn));

  register("gitconnectLive.openPanel", () => run("workbench.view.extension.gitconnectLive"));

  register("gitconnectLive.status", async () => {
    const config = getConfig();
    if (!config) return vscode.window.showInformationMessage("Open an authorized Git-Connect project and choose Share → Clone & connect live in VS Code.");
    if (isLiveEnabled()) await sync.startSync(context, config);
    const folder = sync.matchingWorkspace(config);
    vscode.window.showInformationMessage(
      folder
        ? `Git-Connect is connected to ${config.owner}/${config.category} in ${path.basename(folder.uri.fsPath)}.`
        : "Project access is saved. Open the matching GitHub clone to start live sync."
    );
  });

  register("gitconnectLive.pair", async () => {
    const config = getConfig();
    if (!config) return vscode.window.showInformationMessage("Open an authorized project on Git-Connect, then choose Share → Clone & connect live in VS Code.");
    await vscode.env.openExternal(vscode.Uri.parse(projectUrl(config)));
    vscode.window.showInformationMessage("On the Git-Connect page, open Share and choose Clone & connect live in VS Code to create a fresh access token.");
  });

  register("gitconnectLive.openSite", async () => {
    const config = getConfig();
    const url = config ? projectUrl(config) : serviceBase();
    if (!url) return vscode.window.showErrorMessage("Set gitconnectLive.serviceUrl to your Git-Connect HTTPS address first.");
    await vscode.env.openExternal(vscode.Uri.parse(url));
  });

  register("gitconnectLive.syncNow", async () => {
    const config = getConfig();
    if (config && !isLiveEnabled()) return view.notice("error", "Live sync is off. Turn it on first.");
    if (!sync.isActive() && config) await sync.startSync(context, config);
    if (sync.isActive()) {
      await sync.refreshNow();
      view.notice("ok", "Checked for collaborator updates.");
    } else vscode.window.showInformationMessage("Open the matching project clone and connect it from Git-Connect first.");
  });

  register("gitconnectLive.toggleLive", () => setLive(!isLiveEnabled()));

  register("gitconnectLive.commit", async () => {
    const folder = gitFolder();
    if (!folder) return vscode.window.showInformationMessage("Open a Git repository first.");
    const git = await gitOps.summary(folder.uri.fsPath);
    if (!git.ok) return vscode.window.showInformationMessage("This folder isn't a Git repository.");
    if (!git.files.length) return vscode.window.showInformationMessage("There are no changes to commit.");
    const message = await vscode.window.showInputBox({
      prompt: `Commit ${git.files.length} changed file${git.files.length === 1 ? "" : "s"} on ${git.branch}`,
      value: gitOps.suggestMessage(git.files),
      placeHolder: "Describe your changes",
    });
    if (!message?.trim()) return;
    try {
      await doCommit({ files: git.files.map((f) => f.path), message, push: false });
      vscode.window.showInformationMessage("Changes committed. Push them from the Git-Connect panel or Source Control.");
    } catch (error) {
      vscode.window.showErrorMessage(error.message);
    }
  });

  register("gitconnectLive.push", () => runGitCommand("git.push", "Pushing…", "Pushed to the remote."));
  register("gitconnectLive.pull", () => runGitCommand("git.pull", "Pulling…", "Pulled the latest changes."));
  register("gitconnectLive.newFile", newFile);
  register("gitconnectLive.quickOpen", () => run("workbench.action.quickOpen"));
  register("gitconnectLive.openSettings", () => vscode.commands.executeCommand("workbench.action.openSettings", "gitconnectLive"));
  register("gitconnectLive.output", () => output.show(true));

  const connectAi = async (provider) => {
    const base = serviceBase();
    if (!base) return vscode.window.showErrorMessage("Set gitconnectLive.serviceUrl to your Git-Connect HTTPS address first.");
    await vscode.env.openExternal(vscode.Uri.parse(`${base}/settings/integrations/ai?provider=${provider}&source=vscode`));
    vscode.window.showInformationMessage(`Continue in Git-Connect to authorize ${provider}. Review or cancel permissions there.`);
  };
  register("gitconnectLive.connectChatGPT", () => connectAi("chatgpt"));
  register("gitconnectLive.connectClaude", () => connectAi("claude"));

  register("gitconnectLive.reconnect", async () => {
    const config = getConfig();
    if (!config) return vscode.window.showInformationMessage("Pair a project from Git-Connect first.");
    sync.stopSync();
    await context.globalState.update(LIVE_ENABLED_KEY, true);
    await sync.startSync(context, config);
    store.log("info", "Reconnected live sync");
    updateStatusBar();
    view.refresh(0);
  });

  register("gitconnectLive.disconnect", async () => {
    const config = getConfig();
    if (!config) return vscode.window.showInformationMessage("No Git-Connect project is connected.");
    const choice = await vscode.window.showWarningMessage(
      "Disconnect live sync for this project? Your local files and GitHub repository will stay as they are.",
      { modal: true },
      "Disconnect"
    );
    if (choice !== "Disconnect") return;
    const token = await context.secrets.get(sync.tokenKey(config.projectId));
    if (token) {
      try { await sync.apiFetch(token, sync.endpoint(config.base, config.owner, config.category, config.projectId, "/revoke"), { method: "POST" }); }
      catch { /* Local credentials are still cleared when the service is offline. */ }
    }
    sync.stopSync();
    await context.secrets.delete(sync.tokenKey(config.projectId));
    await context.globalState.update(STATE_KEY, undefined);
    store.setSync("idle");
    store.log("info", "Disconnected live sync");
    updateStatusBar();
    view.refresh(0);
  });

  /* ---------- pairing link + lifecycle ---------- */

  context.subscriptions.push(vscode.window.registerUriHandler({
    async handleUri(uri) {
      if (uri.path !== "/connect") return;
      const params = new URLSearchParams(uri.query);
      const base = (params.get("base") || "").replace(/\/$/, "");
      const pairCode = params.get("pair") || "";
      if (!base.startsWith("https://") || base !== serviceBase() || !pairCode) {
        vscode.window.showErrorMessage("This Git-Connect VS Code link is invalid.");
        return;
      }
      try {
        const config = await sync.redeemPair(context, base, pairCode);
        await context.globalState.update(LIVE_ENABLED_KEY, true);
        await sync.startSync(context, config);
      } catch (error) {
        vscode.window.showErrorMessage(error.message || "Could not connect this project.");
      }
      updateStatusBar();
      view.refresh(0);
    },
  }));

  context.subscriptions.push(vscode.workspace.onDidChangeWorkspaceFolders(async () => {
    const config = getConfig();
    if (config && isLiveEnabled()) await sync.startSync(context, config);
    updateStatusBar();
    view.refresh(0);
  }));

  // Restart sync when the settings that shape it change.
  context.subscriptions.push(vscode.workspace.onDidChangeConfiguration(async (event) => {
    const relevant = ["excludePatterns", "syncIntervalMs", "notifyOnRemoteChanges"].some((key) => event.affectsConfiguration(`gitconnectLive.${key}`));
    if (!relevant || !sync.isActive()) return;
    const config = getConfig();
    sync.stopSync();
    if (config && isLiveEnabled()) await sync.startSync(context, config);
  }));

  const config = getConfig();
  if (config && isLiveEnabled()) sync.startSync(context, config);
  updateStatusBar();
}

function deactivate() {
  sync.stopSync();
}

module.exports = { activate, deactivate };
