/**
 * Small pieces shared by the panel tabs and the dashboard cards.
 *
 *  esc            escape a value before it joins an HTML string
 *  FALLBACK_MS    safety reload when the server push is quiet (2 min)
 *  watchModule    follow a module's "changed" push (avantium/module/subscribe)
 *  ModuleStore    one shared copy of a module's data per HA connection:
 *                 loads once, reloads on the server push, safety reload every 2 min
 *  sharedStore    get (or create) the store of a module for a connection
 *  toast          show a short confirmation (or an error) in a shadow root
 */

export const esc = (v) => String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

export const FALLBACK_MS = 120_000;

/** Subscribe to a module's changes. Resolves to an unsubscribe function, or null
 *  when the server (or the module) does not push: the caller then keeps polling. */
export const watchModule = async (hass, module, onChange) => {
  if (typeof hass?.connection?.subscribeMessage !== "function") return null;
  try {
    return await hass.connection.subscribeMessage(() => onChange(), { type: "avantium/module/subscribe", module });
  } catch (err) {
    return null;
  }
};

export class ModuleStore {
  constructor(module) {
    this.module = module;
    this.data = null;
    this.error = null;
    this.subs = new Set();
    this.at = 0;
    this.pushed = false; // true once the server push is confirmed
  }

  /** Called with every new hass: first load, push subscription, safety reload. */
  attach(hass) {
    reportErrors(hass);
    this.hass = hass;
    this.listen();
    if (!this.data && !this.loading && !this.failed) {
      this.load();
      return;
    }
    const sig = this.data ? this.signature(hass) : "";
    const changed = sig !== this.sig;
    this.sig = sig;
    // Without push, a change of the watched entities reloads; with push, only the 2 min safety net.
    const stale = Date.now() - this.at > FALLBACK_MS;
    if (this.data && ((changed && !this.pushed) || stale)) this.reloadSoon(changed ? 400 : 0);
  }

  /** What to watch in hass.states when the server cannot push (override). */
  signature() {
    return "";
  }

  listen() {
    if (this.listening || typeof this.hass?.connection?.subscribeMessage !== "function") return;
    this.listening = true;
    watchModule(this.hass, this.module, () => this.reloadSoon(0)).then((unsub) => { this.pushed = !!unsub; });
  }

  reloadSoon(delay = 150) {
    if (this.timer || this.loading) return;
    this.timer = setTimeout(() => { this.timer = null; this.load(); }, delay);
  }

  async load() {
    if (!this.hass || this.loading) return;
    this.loading = true;
    try {
      const data = await this.hass.callWS({ type: "avantium/module/get", module: this.module });
      this.error = null;
      this.loading = false;
      this.set(data);
      return;
    } catch (err) {
      this.error = err?.message || String(err);
      this.failed = err?.code === "unknown_module";
      this.at = Date.now(); // no hammering a failing server
    }
    this.loading = false;
    this.notify();
  }

  set(data) {
    if (!data || data === this.data) return;
    this.data = data;
    this.at = Date.now();
    this.notify();
  }

  notify() {
    this.subs.forEach((f) => f());
  }

  subscribe(fn) {
    this.subs.add(fn);
    return () => this.subs.delete(fn);
  }

  async act(changes) {
    const data = await this.hass.callWS({ type: "avantium/module/update", module: this.module, changes });
    this.set(data);
    return data;
  }
}

window.__avantiumModuleStores ||= new Map();
/** One store per module and HA connection, shared by the panel and every card. */
export const sharedStore = (hass, module, Cls = ModuleStore) => {
  const key = `${module}`;
  let byConn = window.__avantiumModuleStores.get(key);
  if (!byConn) window.__avantiumModuleStores.set(key, (byConn = new Map()));
  const conn = hass?.connection || "default";
  if (!byConn.has(conn)) byConn.set(conn, new Cls(module));
  return byConn.get(conn);
};

/** Show a toast in a shadow root (the `.toast` style comes from cardStyles). */
export const toast = (root, text, { error = false, ms } = {}) => {
  let el = root.querySelector(".toast[data-shared]");
  if (!el) {
    el = document.createElement("div");
    el.className = "toast";
    el.dataset.shared = "";
    el.setAttribute("role", "status");
    root.appendChild(el);
  }
  el.textContent = text || "";
  el.classList.toggle("error-toast", !!error);
  el.classList.toggle("show", !!text);
  clearTimeout(el._timer);
  if (text) el._timer = setTimeout(() => el.classList.remove("show"), ms ?? (error ? 5000 : 2500));
};

/**
 * JavaScript errors of the panel and the cards go to the server's diagnostic
 * trace (Rapport de diagnostic). Installed once per page; only errors raised
 * by Avantium's own files, each message once, 20 at most per page load.
 */
export const reportErrors = (hass) => {
  window.__avantiumErrors ??= { hass: null, seen: new Set(), sent: 0 };
  const state = window.__avantiumErrors;
  state.hass = hass;
  if (state.installed) return;
  state.installed = true;
  const send = (message, stack, where) => {
    if (!/avantium_static|avantium-/.test(`${stack} ${where}`)) return;
    const key = String(message).slice(0, 200);
    if (state.seen.has(key) || state.sent >= 20 || !state.hass) return;
    state.seen.add(key);
    state.sent += 1;
    state.hass.callWS({ type: "avantium/diagnostic/client_error", message: String(message).slice(0, 1000), stack: String(stack || "").slice(0, 1500), where: String(where || "").slice(0, 300), page: location.pathname }).catch(() => {});
  };
  window.addEventListener("error", (ev) => send(ev.message, ev.error?.stack, `${ev.filename || ""}:${ev.lineno || ""}`));
  window.addEventListener("unhandledrejection", (ev) => send(ev.reason?.message || ev.reason, ev.reason?.stack, ""));
};
