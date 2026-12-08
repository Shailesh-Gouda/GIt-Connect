(() => {
  if (window.__gcChat) return;
  window.__gcChat = true;

  const owner = location.pathname.match(/^\/portfolio\/([^/]+)/)?.[1] || "site";
  const KEY = `gc_chat_history:${owner}`;
  const $ = (tag, cls, text) => {
    const el = document.createElement(tag);
    if (cls) el.className = cls;
    if (text != null) el.textContent = text;
    return el;
  };

  // ---- the code editor on the project code page (if we are on it) ----------------------------
  const getPage = () => {
    const m = location.pathname.match(/^(\/portfolio\/[^/]+\/projects\/[^/]+\/\d+\/code)\/?$/);
    const ta = document.querySelector(".code-edit textarea[name='content']");
    if (!m || !ta) return null;
    const file = document.querySelector(".code-edit input[name='file_path']")?.value || document.body.dataset.selectedFile || "";
    return { base: m[1], ta, file, canCreate: document.body.dataset.canCreate === "true" };
  };

  // ---- widget shell --------------------------------------------------------------------------
  const root = $("div", "gcc-root");
  const fab = $("button", "gcc-fab", "AI");
  fab.type = "button";
  fab.setAttribute("aria-label", "Open assistant");
  fab.setAttribute("aria-expanded", "false");

  const panel = $("section", "gcc-panel");
  panel.hidden = true;
  panel.setAttribute("role", "dialog");
  panel.setAttribute("aria-label", "Git-Connect AI chat");
  const head = $("header", "gcc-head");
  const title = $("div", "gcc-title");
  title.id = "gcc-title";
  panel.setAttribute("aria-labelledby", title.id);
  title.append($("strong", "", "Git-Connect AI"), $("small", "", "Answers questions and helps with code"));
  const close = $("button", "gcc-close", "x");
  close.type = "button";
  close.setAttribute("aria-label", "Close");
  head.append(title, close);

  const providerBar = $("div", "gcc-provider-bar");
  const providerButtons = {};
  [["openai", "ChatGPT"], ["anthropic", "Claude"], ["gemini", "Gemini"]].forEach(([id, label]) => {
    const button = $("button", "gcc-provider", label);
    button.type = "button";
    button.dataset.provider = id;
    button.setAttribute("aria-pressed", "false");
    button.onclick = () => selectProvider(id);
    providerButtons[id] = button;
    providerBar.appendChild(button);
  });
  const settingsToggle = $("button", "gcc-settings-toggle", "AI settings");
  settingsToggle.type = "button";
  providerBar.appendChild(settingsToggle);

  const settings = $("section", "gcc-settings");
  settings.hidden = true;
  const settingsTitle = $("strong", "", "Provider settings");
  const settingsHelp = $("p", "gcc-settings-help", "Choose a provider and model. An API key is optional when Git-Connect has configured that provider.");
  const modelLabel = $("label", "", "Model name");
  const modelInput = $("input", "gcc-setting-input");
  modelInput.type = "text";
  modelInput.autocomplete = "off";
  modelInput.maxLength = 120;
  modelLabel.appendChild(modelInput);
  const keyLabel = $("label", "", "Your API key (optional)");
  const keyInput = $("input", "gcc-setting-input");
  keyInput.type = "password";
  keyInput.autocomplete = "new-password";
  keyInput.placeholder = "Only needed if the site has not configured this provider";
  keyLabel.appendChild(keyInput);
  const keyNotice = $("p", "gcc-settings-help", "Your key stays in this tab's memory and is sent through Git-Connect to the selected AI provider. API use may be billed separately from your provider subscription. Don't enter a key on a shared device.");
  const settingsSave = $("button", "gcc-send gcc-settings-save", "Use settings for this tab");
  settingsSave.type = "button";
  const brandLabel = $("label", "", "Assistant name");
  const brandInput = $("input", "gcc-setting-input");
  brandInput.type = "text";
  brandInput.maxLength = 32;
  brandInput.placeholder = "Git-Connect AI";
  brandLabel.appendChild(brandInput);
  const colorLabel = $("label", "", "Accent color");
  const colorInput = $("input", "gcc-color-input");
  colorInput.type = "color";
  colorLabel.appendChild(colorInput);
  const appearanceSave = $("button", "gcc-provider", "Save appearance");
  appearanceSave.type = "button";
  settings.append(settingsTitle, settingsHelp, modelLabel, keyLabel, keyNotice, settingsSave, brandLabel, colorLabel, appearanceSave);

  const list = $("div", "gcc-list");
  list.setAttribute("aria-live", "polite");
  const form = $("form", "gcc-form");
  const input = $("textarea", "gcc-input");
  input.placeholder = "Ask a question or request help with code...";
  input.setAttribute("aria-label", "Message the Git-Connect AI assistant");
  input.maxLength = 4000;
  input.rows = 1;
  const send = $("button", "gcc-send", "Send");
  send.type = "submit";
  form.append(input, send);
  const hint = $("div", "gcc-hint", "Teach me with: teach: question => answer (GitHub login required)");
  panel.append(head, providerBar, settings, list, form, hint);
  root.append(panel, fab);
  document.body.appendChild(root);
  const titleName = title.querySelector("strong");
  try {
    const savedName = localStorage.getItem(`gc_chat_name:${owner}`);
    const savedColor = localStorage.getItem(`gc_chat_color:${owner}`);
    if (savedName) { titleName.textContent = savedName; fab.textContent = savedName.slice(0, 2).toUpperCase(); brandInput.value = savedName; }
    colorInput.value = /^#[0-9a-f]{6}$/i.test(savedColor || "") ? savedColor : "#2563eb";
    root.style.setProperty("--gcc-accent", colorInput.value);
  } catch { colorInput.value = "#2563eb"; }
  appearanceSave.onclick = () => {
    const name = brandInput.value.trim().slice(0, 32) || "Git-Connect AI";
    const color = colorInput.value;
    titleName.textContent = name;
    fab.textContent = name === "Git-Connect AI" ? "AI" : name.slice(0, 2).toUpperCase();
    root.style.setProperty("--gcc-accent", color);
    try { localStorage.setItem(`gc_chat_name:${owner}`, name); localStorage.setItem(`gc_chat_color:${owner}`, color); } catch {}
    appearanceSave.textContent = "Appearance saved";
    setTimeout(() => { appearanceSave.textContent = "Save appearance"; }, 1500);
  };

  let history = [];
  try { history = JSON.parse(sessionStorage.getItem(KEY) || "[]"); } catch { history = []; }
  const save = () => { try { sessionStorage.setItem(KEY, JSON.stringify(history.slice(-40))); } catch {} };
  const scrollDown = () => { list.scrollTop = list.scrollHeight; };
  const providerInfo = { openai: { configured: false, model: "gpt-4o-mini" }, anthropic: { configured: false, model: "claude-sonnet-4-20250514" }, gemini: { configured: false, model: "gemini-3.8-flash" } };
  const providerSettings = { openai: { apiKey: "", model: "" }, anthropic: { apiKey: "", model: "" }, gemini: { apiKey: "", model: "" } };
  let selectedProvider = "openai";
  try {
    const savedProvider = sessionStorage.getItem(`gc_chat_provider:${owner}`);
    if (savedProvider === "openai" || savedProvider === "anthropic" || savedProvider === "gemini") selectedProvider = savedProvider;
  } catch {}
  const selectProvider = (provider) => {
    selectedProvider = provider;
    providerButtons.openai.setAttribute("aria-pressed", String(provider === "openai"));
    providerButtons.anthropic.setAttribute("aria-pressed", String(provider === "anthropic"));
    providerButtons.gemini.setAttribute("aria-pressed", String(provider === "gemini"));
    const config = providerSettings[provider];
    modelInput.value = config.model || providerInfo[provider].model || "";
    keyInput.value = "";
    const providerName = { openai: "ChatGPT API", anthropic: "Claude API", gemini: "Gemini API" }[provider];
    settingsHelp.textContent = providerInfo[provider].configured
      ? `${providerName} is ready through the site. You can use your own API key instead.`
      : `The site has not configured ${providerName}. Add your own API key below to use it.`;
    hint.textContent = `${providerName} selected. Provider API use can have separate charges.`;
    try { sessionStorage.setItem(`gc_chat_provider:${owner}`, provider); } catch {}
  };
  settingsToggle.onclick = () => { settings.hidden = !settings.hidden; if (!settings.hidden) modelInput.focus(); };
  settingsSave.onclick = () => {
    providerSettings[selectedProvider] = { apiKey: keyInput.value.trim(), model: modelInput.value.trim() };
    keyInput.value = "";
    settingsHelp.textContent = "Settings are active for this tab. Your API key is held in memory only.";
  };
  fetch("/api/chat/providers", { credentials: "same-origin" }).then((r) => r.json()).then((data) => {
    if (data.openai) providerInfo.openai = data.openai;
    if (data.anthropic) providerInfo.anthropic = data.anthropic;
    if (data.gemini) providerInfo.gemini = data.gemini;
    selectProvider(selectedProvider);
  }).catch(() => selectProvider(selectedProvider));
  selectProvider(selectedProvider);

  // ---- small line diff (counts only) so the user sees how big a change is ------------------------
  const diffCounts = (a, b) => {
    const x = a.split("\n"), y = b.split("\n");
    if (x.length * y.length > 4e6) return null;
    let prev = new Uint16Array(y.length + 1), cur = new Uint16Array(y.length + 1);
    for (let i = 1; i <= x.length; i++) {
      for (let j = 1; j <= y.length; j++) {
        cur[j] = x[i - 1] === y[j - 1] ? prev[j - 1] + 1 : Math.max(prev[j], cur[j - 1]);
      }
      [prev, cur] = [cur, prev];
    }
    const lcs = prev[y.length];
    return { added: y.length - lcs, removed: x.length - lcs };
  };

  // ---- actions on a code block: Apply to editor (with Undo) / Create file ------------------------
  const applyToEditor = (page, code, note) => {
    const before = page.ta.value;
    const next = before.endsWith("\n") && !code.endsWith("\n") ? code + "\n" : code;
    if (before === next) { note.textContent = "The editor already contains exactly this."; return; }
    page.ta.value = next;
    page.ta.dispatchEvent(new Event("input", { bubbles: true }));
    const d = diffCounts(before, next);
    note.textContent = `Applied to the editor${d ? ` (+${d.added} / -${d.removed} lines)` : ""}. Nothing is saved yet. Review it, then commit when ready. `;
    const undo = $("button", "gcc-copy", "Undo");
    undo.type = "button";
    undo.onclick = () => {
      page.ta.value = before;
      page.ta.dispatchEvent(new Event("input", { bubbles: true }));
      note.textContent = "Undone. The editor is back to how it was.";
    };
    note.appendChild(undo);
  };

  const createFile = async (page, rel, code, note, btn) => {
    rel = rel.replace(/\\/g, "/").replace(/^\/+/, "");
    if (!rel || rel.split("/").some((p) => p === ".." || p === "")) { note.textContent = "That file name isn't valid."; return; }
    btn.disabled = true;
    note.textContent = "Creating the file...";
    const fd = new FormData();
    fd.set("new_file", rel);
    fd.set("new_content", code.endsWith("\n") ? code : code + "\n");
    fd.set("message", `Add ${rel.split("/").pop()} (AI assistant)`);
    try {
      const res = await fetch(page.base + "/add-file", { method: "POST", body: fd, credentials: "same-origin" });
      if (res.ok && new URL(res.url).pathname.startsWith(page.base)) {
        note.textContent = "Request sent. Opening the project...";
        location.href = res.url;
      } else {
        note.textContent = "I couldn't create the file here. Only the project owner can add files. Use Copy instead.";
        btn.disabled = false;
      }
    } catch {
      note.textContent = "Network problem. Nothing was created.";
      btn.disabled = false;
    }
  };

  // ---- safe renderer: ``` blocks become code boxes (DOM nodes only, never innerHTML) -------------
  const renderText = (el, text, opts = {}) => {
    const { page = null, actions = false } = opts;
    const re = /```([\w+#.-]*)[ \t]*\n?([\s\S]*?)```/g;
    let last = 0, m, found = false;
    const plain = (s) => { if (s.trim()) el.appendChild($("div", "gcc-text", s.trim())); };
    while ((m = re.exec(text))) {
      found = true;
      let before = text.slice(last, m.index);
      let newFile = "";
      const mark = before.match(/(?:^|\n)[ \t]*NEW FILE:[ \t]*([^\s`]+)[ \t]*\s*$/i);
      if (mark) { newFile = mark[1]; before = before.slice(0, mark.index); }
      plain(before);

      const code = m[2].replace(/\n$/, "");
      const box = $("div", "gcc-code");
      const bar = $("div", "gcc-code-bar");
      bar.appendChild($("span", "", newFile ? `new file: ${newFile}` : (m[1] || "code")));
      const btns = $("div", "gcc-actions");
      const note = $("div", "gcc-note");

      if (actions && page && (!newFile || page.canCreate)) {
        const act = $("button", "gcc-apply", newFile ? "Create file" : "Apply to editor");
        act.type = "button";
        act.onclick = () => (newFile ? createFile(page, newFile, code, note, act) : applyToEditor(page, code, note));
        btns.appendChild(act);
      }
      const copy = $("button", "gcc-copy", "Copy");
      copy.type = "button";
      copy.onclick = async () => {
        try { await navigator.clipboard.writeText(code); copy.textContent = "Copied"; }
        catch { copy.textContent = "Press Ctrl+C"; }
        setTimeout(() => (copy.textContent = "Copy"), 1400);
      };
      btns.appendChild(copy);
      bar.appendChild(btns);
      const pre = $("pre", "");
      pre.appendChild($("code", "", code));
      box.append(bar, pre, note);
      el.appendChild(box);
      last = re.lastIndex;
    }
    if (!found) { el.textContent = text; return; }
    plain(text.slice(last));
  };

  // ---- messages ------------------------------------------------------------------------------
  const createRow = (role) => {
    const row = $("div", `gcc-msg gcc-${role}`);
    row.appendChild($("div", "gcc-bubble"));
    list.appendChild(row);
    return row;
  };

  const decorate = (row, meta) => {           // "via …" line and 👍/👎
    if (meta && meta.source) {
      const info = $("div", "gcc-meta");
      info.textContent = `via ${meta.source}` + (meta.unverified ? " · unverified" : "");
      row.appendChild(info);
    }
    if (meta && meta.id) {
      const fb = $("div", "gcc-fb");
      const up = $("button", "", "+");
      const down = $("button", "", "-");
      [up, down].forEach((b) => (b.type = "button"));
      up.setAttribute("aria-label", "Helpful answer");
      down.setAttribute("aria-label", "Not helpful");
      const vote = async (helpful) => {
        up.disabled = down.disabled = true;
        try {
          await fetch("/api/chat/feedback", {
            method: "POST",
            credentials: "same-origin",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ id: meta.id, helpful }),
          });
          fb.textContent = helpful ? "Thanks, that was helpful." : "Thanks for the feedback.";
        } catch { fb.textContent = ""; }
      };
      up.onclick = () => vote(true);
      down.onclick = () => vote(false);
      fb.append(up, down);
      row.appendChild(fb);
    }
  };

  const addMsg = (role, text, meta, opts) => {
    const row = createRow(role);
    renderText(row.firstChild, text, opts);
    decorate(row, meta);
    scrollDown();
    return row;
  };

  // ---- talking to the server ----------------------------------------------------------------
  const readStream = async (res, row) => {
    const bubble = row.firstChild;
    row.classList.remove("gcc-typing");
    const reader = res.body.getReader();
    const dec = new TextDecoder();
    let buf = "", acc = "", done = null, queued = false;
    const paint = (final) => {
      queued = false;
      const t = (acc.match(/```/g) || []).length % 2 ? acc + "\n```" : acc;   // close a half-written code block
      bubble.replaceChildren();
      renderText(bubble, t, final || {});
      scrollDown();
    };
    const handle = (line) => {
      if (!line.startsWith("data:")) return;
      let ev; try { ev = JSON.parse(line.slice(5)); } catch { return; }
      if (ev.delta) { acc += ev.delta; if (!queued) { queued = true; requestAnimationFrame(() => paint()); } }
      if (ev.done) done = ev;
    };
    try {
      for (;;) {
        const { value, done: end } = await reader.read();
        if (end) break;
        buf += dec.decode(value, { stream: true });
        let i;
        while ((i = buf.indexOf("\n\n")) >= 0) { handle(buf.slice(0, i)); buf = buf.slice(i + 2); }
      }
      if (buf.trim()) handle(buf);
    } catch { /* connection dropped: handled below */ }

    if (done && done.error) { bubble.replaceChildren(); bubble.textContent = done.error; return done.error; }
    const complete = !!(done && done.complete);
    acc += (done && done.append) || "";
    const page = getPage();
    paint({ page, actions: complete && !!page });
    if (!complete) {
      const warn = $("div", "gcc-note", "This reply was interrupted, so Apply/Create is unavailable. Ask me to continue or split the request into smaller steps.");
      bubble.appendChild(warn);
    }
    decorate(row, done || {});
    return acc;
  };

  const ask = async (text) => {
    addMsg("user", text);
    const context = history.slice(-6);      // earlier turns, so follow-up questions make sense
    history.push({ role: "user", text });
    const page = getPage();
    const file = page && page.ta.value.length <= 200000 ? { file_path: page.file, content: page.ta.value } : undefined;
    const typing = addMsg("bot", page ? "Thinking... (I can see your open file)" : "Thinking...");
    typing.classList.add("gcc-typing");
    send.disabled = true;
    try {
      const res = await fetch("/api/chat", {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ message: text, history: context, context: file, provider: selectedProvider, api_key: providerSettings[selectedProvider].apiKey, model: providerSettings[selectedProvider].model }),
      });
      let answer;
      if ((res.headers.get("content-type") || "").includes("text/event-stream")) {
        answer = await readStream(res, typing);
      } else {
        const data = await res.json().catch(() => ({}));
        typing.remove();
        answer = data.answer || data.error || "Sorry, something went wrong.";
        addMsg("bot", answer, data);
      }
      history.push({ role: "bot", text: answer });
    } catch {
      typing.remove();
      addMsg("bot", "I can't reach the server right now. Please try again.");
    } finally {
      send.disabled = false;
      save();
      input.focus();
    }
  };

  const open = (on) => {
    panel.hidden = !on;
    fab.classList.toggle("gcc-fab-open", on);
    fab.setAttribute("aria-expanded", String(on));
    if (on) input.focus();
  };

  fab.onclick = () => open(panel.hidden);
  close.onclick = () => open(false);
  document.addEventListener("keydown", (e) => { if (e.key === "Escape" && !panel.hidden) open(false); });
  input.addEventListener("keydown", (e) => {          // Enter sends, Shift+Enter adds a new line
    if (e.key === "Enter" && !e.shiftKey && !e.isComposing) { e.preventDefault(); form.requestSubmit(); }
  });
  input.addEventListener("input", () => { input.style.height = "auto"; input.style.height = Math.min(input.scrollHeight, 120) + "px"; });
  form.addEventListener("submit", (e) => {
    e.preventDefault();
    const text = input.value.trim();
    if (!text) return;
    input.value = "";
    input.style.height = "auto";
    ask(text);
  });

  if (getPage()) hint.textContent = "I can see the open file. Its content is sent to the AI service when you ask a question.";
  if (history.length) {
    history.forEach((m) => addMsg(m.role, m.text));
  } else {
    addMsg("bot", getPage()
      ? "Hi! I can see the file you have open. Ask me to explain it, fix a bug, or change it. I never save anything on my own; you review every change first."
      : "Hi! I'm the Git-Connect assistant. Ask me about the app or request help with code. Open a project code page to apply suggestions to the editor.");
  }
})();
