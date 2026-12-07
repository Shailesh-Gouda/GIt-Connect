// Shared, in-memory state that the sync engine writes and the sidebar / status bar read.
const { EventEmitter } = require("events");

class Store extends EventEmitter {
  constructor() {
    super();
    this.sync = { state: "idle", detail: "" };
    this.lastSync = null;
    this.activity = [];
    this.channel = null;
  }

  setSync(state, detail = "") {
    if (this.sync.state === state && this.sync.detail === detail) return;
    this.sync = { state, detail };
    this.emit("change");
  }

  markSynced() {
    this.lastSync = Date.now();
    this.emit("synced", this.lastSync);
  }

  // kind: push | pull | delete | commit | conflict | error | info
  log(kind, text) {
    const message = String(text).slice(0, 300);
    const now = Date.now();
    const last = this.activity[0];
    if (last && last.kind === kind && last.text === message && now - last.t < 60000) {
      last.t = now;
      last.count = (last.count || 1) + 1;
    } else {
      this.activity.unshift({ t: now, kind, text: message, count: 1 });
      if (this.activity.length > 50) this.activity.length = 50;
    }
    this.channel?.appendLine(`[${new Date(now).toLocaleTimeString()}] ${message}`);
    this.emit("change");
  }

  diag(text) {
    this.channel?.appendLine(text);
  }
}

module.exports = new Store();
