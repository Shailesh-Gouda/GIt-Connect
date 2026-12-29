const vscode = require("vscode");
const crypto = require("crypto");

class ControlsView {
  /**
   * @param {vscode.ExtensionContext} context
   * @param {{ getState: () => Promise<object>, onMessage: (msg: object) => Promise<void> }} controller
   */
  constructor(context, controller) {
    this.context = context;
    this.controller = controller;
    this.view = null;
    this.timer = null;
  }

  resolveWebviewView(view) {
    this.view = view;
    const { extensionUri } = this.context;
    view.webview.options = {
      enableScripts: true,
      localResourceRoots: [vscode.Uri.joinPath(extensionUri, "media"), vscode.Uri.joinPath(extensionUri, "images")],
    };
    view.webview.html = this.html(view.webview);
    view.webview.onDidReceiveMessage((message) => {
      Promise.resolve(this.controller.onMessage(message)).catch((error) => {
        this.notice("error", error?.message || String(error));
      });
    });
    view.onDidChangeVisibility(() => {
      if (view.visible) this.refresh();
    });
    view.onDidDispose(() => {
      if (this.view === view) this.view = null;
    });
  }

  get visible() {
    return !!this.view?.visible;
  }

  // Debounced: many events (saves, sync ticks) can ask for a refresh at once.
  refresh(delay = 250) {
    if (!this.visible) return;
    clearTimeout(this.timer);
    this.timer = setTimeout(async () => {
      if (!this.visible) return;
      try {
        const state = await this.controller.getState();
        this.post({ type: "state", state });
      } catch (error) {
        this.notice("error", error?.message || String(error));
      }
    }, delay);
  }

  post(message) {
    return this.view?.webview.postMessage(message);
  }

  notice(kind, text) {
    this.post({ type: "notice", kind, text });
  }

  html(webview) {
    const uri = (...parts) => webview.asWebviewUri(vscode.Uri.joinPath(this.context.extensionUri, ...parts));
    const nonce = crypto.randomBytes(16).toString("base64");
    const csp = [
      "default-src 'none'",
      `style-src ${webview.cspSource}`,
      `script-src 'nonce-${nonce}'`,
      `img-src ${webview.cspSource} data:`,
    ].join("; ");
    return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta http-equiv="Content-Security-Policy" content="${csp}">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<link rel="stylesheet" href="${uri("media", "main.css")}">
<title>Git-Connect</title>
</head>
<body>
  <header class="top">
    <img class="logo" src="${uri("images", "gitconnect.png")}" alt="">
    <div class="title">Git-Connect</div>
    <span id="pill" class="pill muted">Loading…</span>
  </header>

  <div id="notice" class="notice" role="status" aria-live="polite" hidden></div>

  <section class="card" aria-labelledby="h-live">
    <h2 id="h-live">Live sync</h2>
    <div id="liveBody"></div>
  </section>

  <section class="card" aria-labelledby="h-project-chat">
    <div class="between"><h2 id="h-project-chat">Project chat</h2><button class="link" data-action="chatRefresh" type="button">Refresh</button></div>
    <p id="chatMembers" class="muted small">Connect a project to see its collaborators.</p>
    <div id="chatMessages" class="chat-messages" aria-live="polite"></div>
    <textarea id="chatBody" rows="2" maxlength="2000" placeholder="Message your collaborators"></textarea>
    <div class="btn-row"><label class="btn">Attach photo<input id="chatPhoto" type="file" accept="image/png,image/jpeg,image/gif,image/webp" hidden></label><span id="chatPhotoName" class="muted small"></span><button class="btn primary" data-action="chatSend" type="button">Send</button></div>
  </section>

  <section class="card" aria-labelledby="h-changes">
    <div class="between">
      <h2 id="h-changes">Changes <span id="changeCount" class="badge">0</span></h2>
      <span id="branchChip" class="chip" hidden></span>
    </div>
    <div id="gitMsg" class="muted small"></div>
    <div id="selectRow" class="select-row" hidden>
      <label class="check"><input type="checkbox" id="selectAll"> <span id="selCount">All files</span></label>
    </div>
    <div id="files" class="files" role="list"></div>
    <div id="commitBox" hidden>
      <textarea id="message" rows="2" maxlength="1000" placeholder="Commit message (Ctrl/Cmd+Enter to commit)" aria-label="Commit message"></textarea>
      <div class="between">
        <button class="link" data-action="suggest" type="button">Suggest message</button>
      </div>
      <div class="btn-row">
        <button class="btn primary" id="btnCommit" data-action="commit" type="button">Commit</button>
        <button class="btn primary" id="btnCommitPush" data-action="commitPush" type="button">Commit &amp; Push</button>
      </div>
    </div>
    <div class="btn-row" id="syncRow" hidden>
      <button class="btn" id="btnPull" data-action="pull" type="button"></button>
      <button class="btn" id="btnPush" data-action="push" type="button"></button>
    </div>
  </section>

  <section class="card" aria-labelledby="h-quick">
    <h2 id="h-quick">Quick actions</h2>
    <div class="grid">
      <button class="btn" data-action="quickOpen" type="button"><span data-icon="file"></span>Open file…</button>
      <button class="btn" data-action="newFile" type="button"><span data-icon="plus"></span>New file</button>
      <button class="btn" data-action="openSite" type="button"><span data-icon="external"></span>Open website</button>
      <button class="btn" data-action="output" type="button"><span data-icon="list"></span>Sync log</button>
    </div>
  </section>

  <section class="card" aria-labelledby="h-ai">
    <h2 id="h-ai">AI assistants</h2>
    <div class="grid">
      <button class="btn" data-action="connectAI" data-provider="chatgpt" type="button" aria-label="Connect ChatGPT"><span data-icon="chat"></span>ChatGPT</button>
      <button class="btn" data-action="connectAI" data-provider="claude" type="button" aria-label="Connect Claude"><span data-icon="chat"></span>Claude</button>
    </div>
    <p class="muted small">Opens Git-Connect so the provider asks for access directly. No passwords or API keys are entered or stored here.</p>
  </section>

  <details class="card" id="activityBox">
    <summary><h2>Activity <span id="actCount" class="badge">0</span></h2></summary>
    <ul id="actList" class="activity"></ul>
    <p id="actEmpty" class="muted small">Nothing yet. Syncs, commits and conflicts show up here.</p>
  </details>

  <script nonce="${nonce}" src="${uri("media", "main.js")}"></script>
</body>
</html>`;
  }
}

module.exports = { ControlsView };
