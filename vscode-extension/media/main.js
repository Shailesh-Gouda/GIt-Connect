/* Git-Connect sidebar. Renders from the state object posted by the extension. */
(function () {
  const vscode = acquireVsCodeApi();
  const $ = (id) => document.getElementById(id);

  // Static, trusted icon paths (16x16, stroke only). Never built from user data.
  const ICONS = {
    file: '<path d="M4 2h5l3 3v9H4z"/><path d="M9 2v3h3"/>',
    plus: '<path d="M8 3v10M3 8h10"/>',
    external: '<path d="M9 3h4v4M13 3L7 9M6 4H3v9h9v-3"/>',
    list: '<path d="M3 4h10M3 8h10M3 12h7"/>',
    chat: '<path d="M3 4h10v7H8l-3 3v-3H3z"/>',
    diff: '<rect x="2.5" y="3" width="11" height="10" rx="1"/><path d="M8 3v10"/>',
    undo: '<path d="M4 6h5.5a3 3 0 0 1 0 6H6"/><path d="M6.5 3.5L4 6l2.5 2.5"/>',
    ban: '<circle cx="8" cy="8" r="5.5"/><path d="M4.2 11.8l7.6-7.6"/>',
    sync: '<path d="M13 8a5 5 0 0 1-9 3M3 8a5 5 0 0 1 9-3"/><path d="M12 2v3H9M4 14v-3h3"/>',
    up: '<path d="M8 13V3M4 7l4-4 4 4"/>',
    down: '<path d="M8 3v10M4 9l4 4 4-4"/>',
    check: '<path d="M3 8.5l3 3 7-7"/>',
    folder: '<path d="M2 4.5h4l1.5 1.5H14V13H2z"/>',
    plug: '<path d="M6 2v4M10 2v4M4.5 6h7v2a3.5 3.5 0 0 1-7 0zM8 11.5V14"/>',
    branch: '<circle cx="4.5" cy="3.5" r="1.5"/><circle cx="4.5" cy="12.5" r="1.5"/><circle cx="11.5" cy="6" r="1.5"/><path d="M4.5 5v6M11.5 7.5c0 2.5-3.5 2-7 3.5"/>',
  };

  function icon(name) {
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    svg.setAttribute("viewBox", "0 0 16 16");
    svg.setAttribute("class", "i");
    svg.setAttribute("aria-hidden", "true");
    svg.innerHTML = ICONS[name] || "";
    return svg;
  }

  function h(tag, props, ...kids) {
    const node = document.createElement(tag);
    for (const [key, value] of Object.entries(props || {})) {
      if (value === false || value == null) continue;
      if (key === "class") node.className = value;
      else if (key === "dataset") Object.assign(node.dataset, value);
      else if (key in node && key !== "type") node[key] = value;
      else node.setAttribute(key, value === true ? "" : value);
    }
    for (const kid of kids.flat()) {
      if (kid == null || kid === false) continue;
      node.append(kid.nodeType ? kid : document.createTextNode(String(kid)));
    }
    return node;
  }

  function button(label, action, opts = {}) {
    return h(
      "button",
      { class: "btn" + (opts.primary ? " primary" : ""), type: "button", dataset: { action }, disabled: !!opts.disabled, title: opts.title },
      opts.icon ? icon(opts.icon) : null,
      label
    );
  }

  const PILL = {
    live: ["Live", "ok"],
    syncing: ["Connecting…", "info"],
    paused: ["Paused", "muted"],
    offline: ["Offline", "warn"],
    conflict: ["Needs attention", "err"],
    notconnected: ["Not connected", "muted"],
    noclone: ["Open clone", "warn"],
    needsreconnect: ["Reconnect", "warn"],
  };

  const STATUS_LABEL = { M: "Modified", A: "Added", D: "Deleted", U: "New file", R: "Renamed", C: "Conflict" };

  let state = null;
  const unchecked = new Set(); // paths the user un-ticked; everything else is selected
  let noticeTimer = null;
  let selectedPhoto = "";

  // Draft commit message survives the panel being hidden.
  const saved = vscode.getState() || {};
  $("message").value = saved.message || "";
  $("message").addEventListener("input", () => {
    $("message").classList.remove("invalid");
    vscode.setState({ message: $("message").value });
  });
  document.querySelectorAll("[data-icon]").forEach((node) => node.prepend(icon(node.dataset.icon)));

  function ago(ts) {
    if (!ts) return "not yet";
    const seconds = Math.max(0, Math.round((Date.now() - ts) / 1000));
    if (seconds < 5) return "just now";
    if (seconds < 60) return `${seconds}s ago`;
    if (seconds < 3600) return `${Math.floor(seconds / 60)}m ago`;
    return `${Math.floor(seconds / 3600)}h ago`;
  }

  function showNotice(kind, text, sticky) {
    const box = $("notice");
    clearTimeout(noticeTimer);
    box.className = "notice " + kind;
    box.textContent = text;
    box.hidden = false;
    if (!sticky) noticeTimer = setTimeout(() => { box.hidden = true; }, kind === "error" ? 9000 : 5000);
  }

  function selectedPaths() {
    return (state?.git?.files || []).filter((f) => !unchecked.has(f.path)).map((f) => f.path);
  }

  /* ---------- Render ---------- */

  function renderPill(s) {
    const [label, tone] = PILL[s.syncState] || ["Unknown", "muted"];
    const pill = $("pill");
    pill.textContent = label;
    pill.className = "pill " + tone;
    pill.title = s.syncDetail || label;
  }

  const sentence = (text) => (/[.!?…]$/.test(text) ? text : text + ".");

  function liveDescription(s) {
    switch (s.syncState) {
      case "live": return null; // handled with the ticking "checked" text
      case "syncing": return "Connecting to Git-Connect…";
      case "paused": return "Paused. Your edits stay on this computer until you turn it back on.";
      case "offline": return sentence(s.syncDetail || "Can't reach Git-Connect") + " Retrying automatically.";
      case "conflict": return sentence(s.syncDetail || "A file could not sync") + " Your local copy was kept.";
      case "noclone": return "Open the cloned repository folder in VS Code to start syncing.";
      case "needsreconnect": return "Access expired. Open Git-Connect and create a new connection, then press Reconnect.";
      default: return "";
    }
  }

  function renderLive(s) {
    const body = $("liveBody");
    body.replaceChildren();
    if (s.syncState === "notconnected") {
      body.append(
        h("p", {}, "No project connected yet."),
        h("p", { class: "muted small" }, "On Git-Connect, open a project's code page and choose Share → Clone & connect live in VS Code."),
        button("Open Git-Connect", "openSite", { primary: true, icon: "external" })
      );
      return;
    }
    const on = s.liveEnabled;
    body.append(
      h(
        "div",
        { class: "switch-row" },
        h("button", { class: "switch", type: "button", role: "switch", "aria-checked": String(on), "aria-label": "Live sync", dataset: { action: "toggleLive" }, disabled: !!s.busy }),
        h("div", { style: "min-width:0" },
          h("div", { class: "switch-label" }, on ? "Live sync is on" : "Live sync is off"),
          h("div", { class: "project", title: s.project }, s.project)
        )
      )
    );
    if (s.syncState === "live") {
      body.append(h("p", { class: "muted small" }, "Edits sync with collaborators as you type.", s.lastSync ? [" Last checked ", h("span", { id: "agoText" }, ago(s.lastSync)), "."] : null));
    } else {
      body.append(h("p", { class: "muted small" }, liveDescription(s)));
    }
    if (s.syncState === "noclone") body.append(button("Open folder…", "openFolder", { icon: "folder" }));
    else
      body.append(
        h(
          "div",
          { class: "btn-row three" },
          button("Sync now", "syncNow", { disabled: !on }),
          button("Reconnect", "reconnect"),
          button("Disconnect", "disconnect")
        )
      );
  }

  function renderFileRow(f, s) {
    const slash = f.path.lastIndexOf("/");
    const base = f.path.slice(slash + 1);
    const dir = slash >= 0 ? f.path.slice(0, slash) : "";
    const canDiscard = ["M", "D", "U", "A"].includes(f.status);
    const iconBtn = (action, name, title) =>
      h("button", { class: "icon-btn", type: "button", dataset: { action }, title, "aria-label": `${title}: ${f.path}`, disabled: !!s.busy }, icon(name));
    return h(
      "div",
      { class: "file", role: "listitem", dataset: { path: f.path } },
      h("input", { type: "checkbox", checked: !unchecked.has(f.path), "aria-label": `Include ${f.path} in commit`, dataset: { role: "pick" } }),
      h("span", { class: "st st-" + f.status, title: STATUS_LABEL[f.status] }, f.status),
      h("button", { class: "name", type: "button", dataset: { action: f.status === "D" ? "openDiff" : "openFile" }, title: f.path }, base, dir ? h("span", { class: "dir" }, dir) : null),
      f.live ? h("span", { class: "live-dot", title: "Shared by live sync" }) : null,
      h(
        "span",
        { class: "actions" },
        iconBtn("openDiff", "diff", "Open changes"),
        canDiscard ? iconBtn("discard", "undo", "Discard changes") : null,
        f.live ? iconBtn("exclude", "ban", "Stop sharing this file in live sync") : null
      )
    );
  }

  function renderChanges(s) {
    const git = s.git;
    const files = git.ok ? git.files : [];
    const hasFiles = files.length > 0;
    $("changeCount").textContent = String(files.length + (git.ok ? git.more : 0));

    const chip = $("branchChip");
    chip.hidden = !git.ok || !git.branch;
    chip.replaceChildren();
    if (git.ok && git.branch) {
      chip.append(icon("branch"), git.branch);
      if (git.upstream) {
        if (git.ahead) chip.append(` ↑${git.ahead}`);
        if (git.behind) chip.append(` ↓${git.behind}`);
      }
      chip.title = git.upstream ? `Tracking ${git.upstream}` : "No upstream branch yet";
    }

    const msg = $("gitMsg");
    msg.replaceChildren();
    $("commitBox").hidden = !hasFiles;
    $("selectRow").hidden = !hasFiles;
    $("syncRow").hidden = !git.ok;

    if (!git.ok) {
      const text = {
        "no-folder": "Open a folder to see and commit changes.",
        "no-git": "Git isn't installed or isn't on your PATH.",
        "not-repo": "This folder isn't a Git repository.",
        error: git.message || "Couldn't read Git status.",
      }[git.reason] || "Git status unavailable.";
      msg.append(h("p", {}, text));
      if (git.reason === "no-folder") msg.append(button("Open folder…", "openFolder", { icon: "folder" }));
      $("files").replaceChildren();
      return;
    }

    msg.textContent = hasFiles ? "" : "No uncommitted changes. You're all caught up.";

    const list = $("files");
    list.replaceChildren(...files.map((f) => renderFileRow(f, s)));
    if (git.more) list.append(h("p", { class: "muted small" }, `…and ${git.more} more not shown.`));

    const picked = selectedPaths().length;
    const all = $("selectAll");
    all.checked = picked === files.length && files.length > 0;
    all.indeterminate = picked > 0 && picked < files.length;
    $("selCount").textContent = picked === files.length ? `All ${files.length} selected` : `${picked} of ${files.length} selected`;

    const busy = !!s.busy;
    $("btnCommit").disabled = busy || picked === 0;
    $("btnCommitPush").disabled = busy || picked === 0;
    $("btnCommit").textContent = picked ? `Commit (${picked})` : "Commit";

    const pull = $("btnPull");
    const push = $("btnPush");
    pull.replaceChildren(icon("down"), git.behind ? `Pull (${git.behind})` : "Pull");
    push.replaceChildren(icon("up"), git.ahead ? `Push (${git.ahead})` : git.upstream ? "Push" : "Publish");
    pull.disabled = busy || !git.upstream;
    pull.title = git.upstream ? "Pull the latest commits" : "This branch has no remote yet";
    push.disabled = busy;
    push.title = git.upstream ? "Push commits to the remote" : "Publish this branch to the remote";
  }

  function renderActivity(s) {
    const items = s.activity || [];
    $("actCount").textContent = String(items.length);
    $("actEmpty").hidden = items.length > 0;
    const glyph = { push: "↑", pull: "↓", commit: "✓", delete: "✕", conflict: "!", error: "!", info: "•" };
    $("actList").replaceChildren(
      ...items.map((a) =>
        h(
          "li",
          { class: "k-" + a.kind },
          h("time", { dateTime: new Date(a.t).toISOString() }, new Date(a.t).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })),
          h("span", { "aria-hidden": "true" }, glyph[a.kind] || "•"),
          h("span", { class: "txt" }, a.text, a.count > 1 ? h("span", { class: "count" }, ` ×${a.count}`) : null)
        )
      )
    );
  }

  function render(s) {
    state = s;
    // Forget selections for files that are no longer changed.
    const current = new Set((s.git.ok ? s.git.files : []).map((f) => f.path));
    for (const p of [...unchecked]) if (!current.has(p)) unchecked.delete(p);
    renderPill(s);
    renderLive(s);
    renderChanges(s);
    renderActivity(s);
    if (s.busy) showNotice("busy", s.busy, true);
    else if ($("notice").classList.contains("busy")) $("notice").hidden = true;
  }

  function renderChat(data) {
    $("chatMembers").textContent = `Collaborators: ${(data.members || []).join(", ")}`;
    const box = $("chatMessages");
    box.replaceChildren();
    for (const item of data.messages || []) {
      const row = h("article", { class: "chat-message" }, h("strong", {}, item.sender_login), h("p", {}, item.body || ""));
      if (item.image_data) row.append(h("img", { src: item.image_data, alt: `Photo shared by ${item.sender_login}` }));
      box.append(row);
    }
    box.scrollTop = box.scrollHeight;
  }

  /* ---------- Events ---------- */

  function commit(push) {
    const files = selectedPaths();
    const message = $("message").value.trim();
    if (!files.length) return showNotice("error", "Tick at least one file to commit.");
    if (!message) {
      $("message").classList.add("invalid");
      $("message").focus();
      return showNotice("error", "Write a commit message first, or press “Suggest message”.");
    }
    vscode.postMessage({ type: "commit", files, message, push });
  }

  document.addEventListener("click", (event) => {
    const target = event.target.closest("[data-action]");
    if (!target || target.disabled) return;
    const action = target.dataset.action;
    const file = target.closest(".file")?.dataset.path;
    switch (action) {
      case "commit": return commit(false);
      case "commitPush": return commit(true);
      case "suggest": return vscode.postMessage({ type: "suggest", files: selectedPaths() });
      case "chatRefresh": return vscode.postMessage({ type: "chatLoad" });
      case "chatSend": {
        const body = $("chatBody").value.trim();
        if (!body && !selectedPhoto) return showNotice("error", "Write a message or attach a photo.");
        vscode.postMessage({ type: "chatSend", body, image_data: selectedPhoto });
        return;
      }
      case "connectAI": return vscode.postMessage({ type: "connectAI", provider: target.dataset.provider });
      case "openFile":
      case "openDiff":
      case "discard":
      case "exclude":
        return file && vscode.postMessage({ type: action, path: file });
      default: return vscode.postMessage({ type: action });
    }
  });

  document.addEventListener("change", (event) => {
    const box = event.target;
    if (box.id === "chatPhoto") {
      const file = box.files?.[0];
      if (!file) { selectedPhoto = ""; $("chatPhotoName").textContent = ""; return; }
      if (file.size > 1024 * 1024 || !["image/png", "image/jpeg", "image/gif", "image/webp"].includes(file.type)) {
        box.value = ""; selectedPhoto = ""; $("chatPhotoName").textContent = "";
        return showNotice("error", "Choose a PNG, JPG, GIF or WebP photo under 1 MB.");
      }
      const reader = new FileReader();
      reader.onload = () => { selectedPhoto = String(reader.result); $("chatPhotoName").textContent = file.name; };
      reader.readAsDataURL(file);
      return;
    }
    if (box.id === "selectAll") {
      unchecked.clear();
      if (!box.checked) for (const f of state?.git?.files || []) unchecked.add(f.path);
      if (state) renderChanges(state);
    } else if (box.dataset?.role === "pick") {
      const path = box.closest(".file").dataset.path;
      if (box.checked) unchecked.delete(path);
      else unchecked.add(path);
      if (state) renderChanges(state);
    }
  });

  $("message").addEventListener("keydown", (event) => {
    if (event.key === "Enter" && (event.ctrlKey || event.metaKey)) {
      event.preventDefault();
      commit(false);
    }
  });

  window.addEventListener("message", (event) => {
    const msg = event.data;
    switch (msg.type) {
      case "state": return render(msg.state);
      case "notice": return showNotice(msg.kind, msg.text);
      case "chatData":
        if (msg.sent) { $("chatBody").value = ""; $("chatPhoto").value = ""; $("chatPhotoName").textContent = ""; selectedPhoto = ""; }
        return renderChat(msg.data);
      case "chatError": return showNotice("error", msg.error);
      case "suggestion":
        if (msg.text) {
          $("message").value = msg.text;
          $("message").classList.remove("invalid");
          vscode.setState({ message: msg.text });
        } else showNotice("error", "Tick some files first, then I can suggest a message.");
        return;
      case "clearMessage":
        $("message").value = "";
        vscode.setState({ message: "" });
        return;
      case "lastSync": {
        if (state) state.lastSync = msg.value;
        const node = $("agoText");
        if (node) node.textContent = ago(msg.value);
        return;
      }
    }
  });

  setInterval(() => {
    const node = $("agoText");
    if (node && state) node.textContent = ago(state.lastSync);
  }, 1000);
  setInterval(() => vscode.postMessage({ type: "chatLoad" }), 7000);

  vscode.postMessage({ type: "ready" });
  vscode.postMessage({ type: "chatLoad" });
})();
