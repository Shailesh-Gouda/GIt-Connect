(() => {
  const form = document.querySelector("form[data-live-sync]");
  const textarea = form?.querySelector("textarea[name='content']");
  const status = form?.querySelector("[data-live-status]");
  const toggle = form?.querySelector("[data-live-toggle]");
  const useLatest = form?.querySelector("[data-live-use-latest]");
  if (!form || !textarea || !status || !toggle || !useLatest) return;

  const endpoint = form.dataset.liveUrl;
  const filePath = form.querySelector("input[name='file_path']")?.value || "";
  let revision = Number(form.dataset.liveRevision || 0);
  let lastContent = textarea.value;
  let pendingRemote = null;
  let enabled = true;
  let conflict = false;
  let saving = false;
  let saveTimer = null;
  let polling = false;

  const showLatest = (payload) => {
    pendingRemote = payload;
    conflict = true;
    useLatest.hidden = false;
    status.textContent = payload.deleted
      ? "A collaborator deleted this file from the shared workspace. Choose whether to load that deletion."
      : "A collaborator has a newer version. Load it before continuing to avoid overwriting their changes.";
    useLatest.textContent = payload.deleted ? "Load shared deletion" : "Load latest shared version";
  };

  const loadLatest = (payload) => {
    if (payload?.deleted) {
      revision = Number(payload.revision || revision);
      pendingRemote = null;
      conflict = false;
      useLatest.hidden = true;
      if (window.confirm("Remove this file from the shared Git-Connect workspace and open another project file? This does not delete the GitHub copy.")) {
        window.location.href = window.location.pathname;
      } else {
        status.textContent = "The shared deletion was not loaded; your editor copy stays open.";
      }
      return;
    }
    if (!payload || typeof payload.content !== "string") return;
    textarea.value = payload.content;
    lastContent = payload.content;
    revision = Number(payload.revision || 0);
    pendingRemote = null;
    conflict = false;
    useLatest.hidden = true;
    useLatest.textContent = "Load latest shared version";
    status.textContent = `Latest shared version loaded${payload.updated_by ? ` from ${payload.updated_by}` : ""}.`;
    textarea.dispatchEvent(new Event("input", { bubbles: true }));
    window.dispatchEvent(new Event("project-live-update"));
  };

  const request = async (method, payload) => {
    const url = new URL(endpoint, window.location.href);
    if (method === "GET") url.searchParams.set("file_path", filePath);
    const response = await fetch(url, {
      method,
      credentials: "same-origin",
      headers: method === "POST" ? { "Content-Type": "application/json" } : {},
      body: method === "POST" ? JSON.stringify(payload) : undefined,
    });
    const data = await response.json().catch(() => ({}));
    return { response, data };
  };

  const save = async () => {
    if (!enabled || conflict || textarea.value === lastContent) return;
    const content = textarea.value;
    saving = true;
    status.textContent = "Syncing live draft…";
    try {
      const { response, data } = await request("POST", { file_path: filePath, content, revision });
      if (response.status === 409) {
        showLatest(data);
        return;
      }
      if (!response.ok) throw new Error(data.error || "Live update failed.");
      revision = Number(data.revision || revision);
      lastContent = content;
      window.dispatchEvent(new Event("project-live-update"));
      status.textContent = "Live draft synced to project collaborators. Not published to GitHub.";
    } catch (error) {
      status.textContent = `${error.message || "Live update failed."} Your text is still in this editor.`;
    } finally {
      saving = false;
    }
  };

  const poll = async () => {
    if (polling) return;
    polling = true;
    try {
      const { response, data } = await request("GET");
      if (response.ok && Number(data.revision || 0) > revision) {
        if (saving) {
          return;
        } else if (textarea.value === lastContent) {
          loadLatest(data);
        } else {
          showLatest(data);
        }
      }
    } catch {
      status.textContent = "Reconnecting to live updates…";
    } finally {
      polling = false;
      window.setTimeout(poll, 1400);
    }
  };

  toggle.addEventListener("click", () => {
    enabled = !enabled;
    toggle.textContent = `Live updates: ${enabled ? "On" : "Off"}`;
    toggle.setAttribute("aria-pressed", String(enabled));
    status.textContent = enabled
      ? "Your changes sync to project collaborators without publishing to GitHub."
      : "Your edits are paused; you can still receive shared updates. Turn live updates on to sync your edits.";
    if (enabled) save();
  });

  useLatest.addEventListener("click", () => loadLatest(pendingRemote));
  textarea.addEventListener("input", () => {
    if (!enabled || conflict) return;
    window.clearTimeout(saveTimer);
    saveTimer = window.setTimeout(save, 450);
  });
  form.addEventListener("submit", () => {
    enabled = false;
    window.clearTimeout(saveTimer);
  });

  request("GET").then(({ response, data }) => {
    if (!response.ok) throw new Error(data.error || "Live updates are unavailable.");
    revision = Number(data.revision || 0);
    if (typeof data.content === "string" && data.content !== textarea.value) {
      textarea.value = data.content;
      textarea.dispatchEvent(new Event("input", { bubbles: true }));
    }
    lastContent = textarea.value;
    status.textContent = "Live updates are on. Changes sync to project collaborators without a GitHub commit.";
  }).catch((error) => {
    status.textContent = error.message || "Could not connect to live updates.";
  }).finally(poll);
})();
