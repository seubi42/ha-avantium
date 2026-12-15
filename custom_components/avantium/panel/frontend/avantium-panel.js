/**
 * AVANTIUM admin panel (sidebar entry, administrators only).
 *
 * Plain web components, no build step and no external dependency: the files
 * are served as-is by the integration. Sub-modules are loaded with the same
 * cache token as this file, so a deploy is always picked up by the browser.
 */
const V = new URL(import.meta.url).search;
await import(`./components/theme.js${V}`);
await import(`./tabs/natural-light.js${V}`);
await import(`./tabs/rooms.js${V}`);
await import(`./tabs/themes.js${V}`);
await import(`./tabs/diagnostic.js${V}`);
await import(`./tabs/plan.js${V}`);

// Pièces is the everyday screen, open to every user; the rest is for admins.
const TABS = [
  { key: "rooms", path: "pieces", label: "Pièces", element: "avantium-tab-rooms" },
  { key: "natural-light", path: "general", label: "Général", element: "avantium-tab-natural-light", admin: true },
  { key: "themes", path: "themes", label: "Thèmes", element: "avantium-tab-themes", admin: true },
  { key: "plan", path: "plan", label: "Plan", element: "avantium-tab-plan", admin: true },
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
    const tab = this._tabs().find((t) => t.path === first) || this._tabs()[0];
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
  }

  set narrow(narrow) {
    this._narrow = narrow;
    const menu = this.shadowRoot.querySelector("ha-menu-button");
    if (menu) menu.narrow = narrow;
  }

  set panel(panel) {
    this._panel = panel;
    const version = this.shadowRoot.querySelector(".version");
    if (version) version.textContent = `v${panel?.config?.version ?? ""}`;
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
        header { display: flex; align-items: center; gap: 8px; height: 56px; padding: 0 12px; background: var(--app-header-background-color, var(--primary-color)); color: var(--app-header-text-color, #fff); }
        header h1 { font-size: 20px; font-weight: 400; margin: 0; letter-spacing: 0.04em; }
        header .version { margin-left: auto; opacity: 0.7; font-size: 12px; }
        header .cfg { display: inline-flex; align-items: center; gap: 8px; cursor: pointer; font-size: 13px; padding: 6px 12px; border-radius: 999px; background: rgba(255,255,255,.08); margin-right: 8px; user-select: none; }
        header .cfg.on { background: color-mix(in srgb, var(--primary-color) 30%, transparent); }
        header .cfg input { accent-color: var(--primary-color); margin: 0; }
        header .cfg ha-icon { --mdc-icon-size: 18px; }
        nav { display: flex; gap: 4px; padding: 0 16px; border-bottom: 1px solid var(--divider-color); background: var(--card-background-color); }
        nav a { all: unset; cursor: pointer; padding: 14px 18px; font-size: 14px; border-bottom: 2px solid transparent; color: var(--secondary-text-color); }
        nav a.active { color: var(--primary-color); border-bottom-color: var(--primary-color); }
        nav button { all: unset; cursor: pointer; padding: 14px 18px; font-size: 14px; border-bottom: 2px solid transparent; color: var(--secondary-text-color); }
        nav button.active { color: var(--primary-color); border-bottom-color: var(--primary-color); }
        nav button[disabled] { cursor: default; opacity: 0.45; }
        nav small { font-size: 10px; margin-left: 4px; text-transform: uppercase; }
        .page { max-width: 1100px; margin: 0 auto; padding: 16px; }
      </style>
      <header>
        <ha-menu-button></ha-menu-button>
        <h1>Avantium</h1>
        <span class="version">v${version}</span>
        ${this._hass?.user?.is_admin && this._tab === "rooms" ? `<label class="cfg ${localStorage.getItem("avantium.config") === "1" ? "on" : ""}" title="Pièces, équipements et étiquettes (administrateurs)"><ha-icon icon="mdi:cog-outline"></ha-icon>Configuration<input type="checkbox" ${localStorage.getItem("avantium.config") === "1" ? "checked" : ""}></label>` : ""}
      </header>
      <nav>
        ${this._tabs().map((t) => `<a href="${routeUrl(t.path)}" data-tab="${t.key}" class="${t.key === this._tab ? "active" : ""}">${t.label}</a>`).join("")}
      </nav>
      <div class="page"></div>`;
    const menu = this.shadowRoot.querySelector("ha-menu-button");
    menu.hass = this._hass;
    menu.narrow = this._narrow;
    this.shadowRoot.querySelectorAll("nav a").forEach((link) =>
      link.addEventListener("click", (ev) => {
        if (wantsNewTab(ev)) return; // the browser opens the link in a new tab
        ev.preventDefault();
        navigate(link.getAttribute("href"));
      }),
    );
    const tab = this._tabs().find((t) => t.key === this._tab) || this._tabs()[0];
    const page = document.createElement(tab.element);
    this.shadowRoot.querySelector(".cfg input")?.addEventListener("change", (ev) => {
      localStorage.setItem("avantium.config", ev.target.checked ? "1" : "0");
      ev.target.closest(".cfg").classList.toggle("on", ev.target.checked);
      page.setConfigMode?.(ev.target.checked);
    });
    page.route = this._rest || [];
    this._rest = null;
    page.hass = this._hass;
    this.shadowRoot.querySelector(".page").appendChild(page);
  }
}

if (!customElements.get("avantium-panel")) customElements.define("avantium-panel", AvantiumPanel);
