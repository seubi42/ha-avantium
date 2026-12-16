/**
 * AVANTIUM admin panel (sidebar entry, administrators only).
 *
 * Plain web components, no build step and no external dependency: the files
 * are served as-is by the integration. Sub-modules are loaded with the same
 * cache token as this file, so a deploy is always picked up by the browser.
 */
const V = new URL(import.meta.url).search;
await import(`./cards/avantium-icons.js${V}`);
await import(`./components/theme.js${V}`);
await import(`./tabs/natural-light.js${V}`);
await import(`./tabs/rooms.js${V}`);
await import(`./tabs/themes.js${V}`);
await import(`./tabs/diagnostic.js${V}`);
await import(`./tabs/plan.js${V}`);
await import(`./tabs/backup.js${V}`);
await import(`./cards/avantium-house.js${V}`);

// Pièces is the everyday screen, open to every user; the rest is for admins.
const TABS = [
  { key: "rooms", path: "pieces", label: "Pièces", element: "avantium-tab-rooms" },
  { key: "natural-light", path: "general", label: "Général", element: "avantium-tab-natural-light", admin: true },
  { key: "themes", path: "ambiances", label: "Ambiances", element: "avantium-tab-themes", admin: true },
  { key: "plan", path: "plan", label: "Plan", element: "avantium-tab-plan", admin: true },
  { key: "backup", path: "sauvegarde", label: "Sauvegarde", element: "avantium-tab-backup", admin: true },
];
const { routeParts, routeUrl, navigate, wantsNewTab } = await import(`./components/route.js${new URL(import.meta.url).search}`);

class AvantiumPanel extends HTMLElement {
  constructor() {
    super();
    this.attachShadow({ mode: "open" });
    this._tab = "rooms";
    this._hass = null;
    // The URL drives the tabs: back/forward, reload and links opened in a new tab.
    this._onLocation = () => this._applyRoute();
  }

  disconnectedCallback() {
    window.removeEventListener("location-changed", this._onLocation);
    window.removeEventListener("popstate", this._onLocation);
  }

  /** Tab (and the rest of the path, for the page) from the URL. */
  _applyRoute() {
    if (!this._hass) return;
    const [first, ...rest] = routeParts();
    const tab = this._tabs().find((t) => t.path === (first === "themes" ? "ambiances" : first)) || this._tabs()[0];
    const page = this.shadowRoot.querySelector(".page > *");
    if (tab.key !== this._tab || !page) {
      this._tab = tab.key;
      this._rest = rest;
      this._render();
    } else if (page) page.route = rest;
  }

  connectedCallback() {
    window.addEventListener("location-changed", this._onLocation);
    window.addEventListener("popstate", this._onLocation);
    // HA may set hass/narrow/panel before this element is upgraded: those
    // values then sit as plain own properties that hide the setters below.
    // Re-apply them through the setters (standard "upgrade property" pattern).
    for (const prop of ["panel", "narrow", "hass"]) {
      if (Object.prototype.hasOwnProperty.call(this, prop)) {
        const value = this[prop];
        delete this[prop];
        this[prop] = value;
      }
    }
  }

  get hass() {
    return this._hass;
  }

  set hass(hass) {
    const first = !this._hass;
    this._hass = hass;
    if (first) this._applyRoute();
    const page = this.shadowRoot.querySelector(".page > *");
    if (page) page.hass = hass;
    const menu = this.shadowRoot.querySelector("ha-menu-button");
    if (menu) menu.hass = hass;
    const bar = this.shadowRoot.querySelector("avantium-house-bar");
    if (bar) bar.hass = hass;
  }

  set narrow(narrow) {
    this._narrow = narrow;
    const menu = this.shadowRoot.querySelector("ha-menu-button");
    if (menu) menu.narrow = narrow;
  }

  set panel(panel) {
    this._panel = panel;
    const version = this.shadowRoot.querySelector(".version");
    if (version) version.title = `Avantium v${panel?.config?.version ?? ""}`;
  }

  get panel() {
    return this._panel;
  }

  get narrow() {
    return this._narrow;
  }

  _tabs() {
    return TABS.filter((t) => !t.admin || this._hass?.user?.is_admin);
  }

  _render() {
    const version = this._panel?.config?.version ?? "";
    this.shadowRoot.innerHTML = `
      <style>
        :host { display: block; min-height: 100vh; background: var(--primary-background-color); color: var(--primary-text-color); font-family: var(--paper-font-body1_-_font-family, Roboto, sans-serif); }
        :host { --av-accent: var(--avantium-accent-strong, #ffb547); --av-soft: color-mix(in srgb, var(--primary-text-color, #fff) 8%, transparent); }
        header { display: flex; align-items: center; gap: 10px; height: 60px; padding: 0 12px; max-width: 1100px; margin: 0 auto; box-sizing: border-box; color: var(--primary-text-color); }
        header ha-menu-button { color: var(--secondary-text-color); }
        .logo { flex: none; width: 36px; height: 36px; border-radius: 50%; display: grid; place-items: center; background: color-mix(in srgb, var(--av-accent) 16%, transparent); color: var(--av-accent); --mdc-icon-size: 20px; }
        header h1 { font-size: 18px; font-weight: 600; margin: 0; letter-spacing: 0; }
        header .grow { flex: 1; }
        header .cfg { all: unset; cursor: pointer; flex: none; width: 40px; height: 40px; border-radius: 50%; display: grid; place-items: center; background: var(--av-soft); color: var(--secondary-text-color); transition: background .2s, color .2s; --mdc-icon-size: 20px; }
        header .cfg:hover { color: var(--primary-text-color); }
        header .cfg.on { background: color-mix(in srgb, var(--av-accent) 18%, transparent); color: var(--av-accent); }
        header .cfg:focus-visible, nav a:focus-visible { outline: 2px solid var(--av-accent); outline-offset: 2px; }
        nav { display: flex; gap: 6px; padding: 4px 16px 8px; max-width: 1100px; margin: 0 auto; box-sizing: border-box; overflow-x: auto; scrollbar-width: none; }
        nav a { all: unset; cursor: pointer; flex: none; height: 36px; display: inline-flex; align-items: center; padding: 0 16px; border-radius: 18px; font-size: 14px; color: var(--secondary-text-color); background: var(--av-soft); transition: background .2s, color .2s; }
        nav a:hover { color: var(--primary-text-color); }
        nav a.active { color: var(--av-accent); background: color-mix(in srgb, var(--av-accent) 18%, transparent); font-weight: 500; }
        .page { max-width: 1100px; margin: 0 auto; padding: 12px 16px 16px; }
        .look-dlg { position: fixed; inset: 0; z-index: 20; display: none; align-items: flex-start; justify-content: center; padding: 24px 12px; overflow-y: auto; background: rgba(0, 0, 0, .55); box-sizing: border-box; }
        .look-dlg.open { display: flex; }
        .look-box { width: min(1000px, 100%); padding: 18px 18px 22px; border-radius: 28px; background: var(--primary-background-color); box-shadow: 0 12px 40px rgba(0, 0, 0, .5); box-sizing: border-box; }
        .look-head { display: flex; align-items: center; gap: 10px; margin-bottom: 14px; }
        .look-head h2 { flex: 1; margin: 0; font-size: 18px; font-weight: 600; }
        .house { max-width: 1100px; margin: 0 auto; padding: 4px 16px 0; box-sizing: border-box; }
      </style>
      <header>
        <ha-menu-button></ha-menu-button>
        <span class="logo version" title="Avantium v${version}"><ha-icon icon="avantium:logo"></ha-icon></span>
        <h1>Avantium</h1>
        <span class="grow"></span>
        ${this._hass?.user?.is_admin && this._tab === "rooms" ? `<button class="cfg ${localStorage.getItem("avantium.config") === "1" ? "on" : ""}" role="switch" aria-checked="${localStorage.getItem("avantium.config") === "1"}" aria-label="Configuration" title="Configuration : pièces, équipements et étiquettes (administrateurs)"><ha-icon icon="${localStorage.getItem("avantium.config") === "1" ? "mdi:cog" : "mdi:cog-outline"}"></ha-icon></button>` : ""}
        ${this._hass?.user?.is_admin ? "" : `<button class="cfg look" aria-label="Mon apparence" title="Mon apparence : le style de vos cartes Avantium (réglage personnel)"><ha-icon icon="mdi:palette-outline"></ha-icon></button>`}
      </header>
      <nav>
        ${this._tabs().map((t) => `<a href="${routeUrl(t.path)}" data-tab="${t.key}" class="${t.key === this._tab ? "active" : ""}">${t.label}</a>`).join("")}
      </nav>
      <div class="house"><avantium-house-bar></avantium-house-bar></div>
      <div class="page"></div>
      ${this._hass?.user?.is_admin ? "" : `<div class="look-dlg" role="dialog" aria-modal="true" aria-label="Mon apparence"><div class="look-box">
        <div class="look-head"><ha-icon icon="mdi:palette-outline"></ha-icon><h2>Mon apparence</h2><button class="cfg look-close" aria-label="Fermer"><ha-icon icon="mdi:close"></ha-icon></button></div>
        <avantium-appearance-settings scope="me"></avantium-appearance-settings>
      </div></div>`}`;
    const menu = this.shadowRoot.querySelector("ha-menu-button");
    menu.hass = this._hass;
    menu.narrow = this._narrow;
    this.shadowRoot.querySelector("avantium-house-bar").hass = this._hass;
    this.shadowRoot.querySelectorAll("nav a").forEach((link) =>
      link.addEventListener("click", (ev) => {
        if (wantsNewTab(ev)) return; // the browser opens the link in a new tab
        ev.preventDefault();
        navigate(link.getAttribute("href"));
      }),
    );
    const tab = this._tabs().find((t) => t.key === this._tab) || this._tabs()[0];
    const page = document.createElement(tab.element);
    this.shadowRoot.querySelector("button.cfg")?.addEventListener("click", (ev) => {
      const btn = ev.currentTarget;
      const on = localStorage.getItem("avantium.config") !== "1";
      localStorage.setItem("avantium.config", on ? "1" : "0");
      btn.classList.toggle("on", on);
      btn.setAttribute("aria-checked", String(on));
      btn.querySelector("ha-icon").setAttribute("icon", on ? "mdi:cog" : "mdi:cog-outline");
      page.setConfigMode?.(on);
    });
    // Users who are not admins set their own card style here (Général is for admins).
    const dlg = this.shadowRoot.querySelector(".look-dlg");
    if (dlg) {
      const close = () => dlg.classList.remove("open");
      this.shadowRoot.querySelector("button.look").addEventListener("click", () => {
        dlg.querySelector("avantium-appearance-settings").hass = this._hass;
        dlg.classList.add("open");
      });
      this.shadowRoot.querySelector("button.look-close").addEventListener("click", close);
      dlg.addEventListener("click", (ev) => { if (ev.target === dlg) close(); });
      dlg.addEventListener("keydown", (ev) => { if (ev.key === "Escape") close(); });
    }
    page.route = this._rest || [];
    this._rest = null;
    page.hass = this._hass;
    this.shadowRoot.querySelector(".page").appendChild(page);
  }
}

if (!customElements.get("avantium-panel")) customElements.define("avantium-panel", AvantiumPanel);
