/**
 * "Sauvegarde" tab (administrators): keep a copy of every Avantium setting
 * in a file, and bring it back.
 *
 *  summary   what Avantium holds now (rooms, roles, ambiances, plan…)
 *  export    one button: a JSON file is downloaded
 *  restore   choose a file → what it holds, what this house lacks → parts to
 *            bring back → confirm. Avantium restarts with it.
 *  undo      the settings replaced by the last restore can come back once
 */
const V = new URL(import.meta.url).search;
const { cardStyles, emptyState } = await import(`../components/theme.js${V}`);

const MODULE = "backup";
const esc = (v) => String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const when = (iso) => (iso ? new Date(iso).toLocaleString("fr-FR", { dateStyle: "long", timeStyle: "short" }) : "—");
const plural = (n, one, many) => `${n} ${n > 1 ? many : one}`;
const ICONS = { rooms: "mdi:sofa-outline", natural_light: "mdi:white-balance-sunny", themes: "mdi:palette-outline", plan: "mdi:floor-plan", house: "mdi:home-switch-outline" };
const dayName = (iso) => new Date(`${iso}T12:00`).toLocaleDateString("fr-FR", { weekday: "long", day: "numeric", month: "long" });

class AvantiumTabBackup extends HTMLElement {
  constructor() {
    super();
    this.attachShadow({ mode: "open" });
    this._file = null; // { name, backup, inspect, parts:Set }
    this._confirm = false;
    this._busy = false;
    this.shadowRoot.addEventListener("click", (ev) => this._onClick(ev));
    this.shadowRoot.addEventListener("change", (ev) => this._onChange(ev));
  }

  set hass(hass) {
    const first = !this._hass;
    this._hass = hass;
    if (first) this._load();
  }

  set route(_parts) {}

  async _call(changes) {
    return this._hass.callWS({ type: "avantium/module/update", module: MODULE, changes });
  }

  async _load() {
    try {
      this._data = await this._hass.callWS({ type: "avantium/module/get", module: MODULE });
      this._error = null;
    } catch (err) {
      this._error = err?.message || String(err);
    }
    this._render();
  }

  _toast(text) {
    this._flash = text;
    this._render();
    clearTimeout(this._flashTimer);
    this._flashTimer = setTimeout(() => { this._flash = ""; this.shadowRoot.querySelector(".toast")?.classList.remove("show"); }, 3000);
  }

  /** After a restore or an undo: Avantium reloads, then the tab reads it again. */
  _afterReload(text) {
    this._file = null;
    this._confirm = false;
    this._toast(text);
    setTimeout(() => this._load(), 2500);
  }

  async _onClick(ev) {
    const el = ev.target.closest("[data-do]");
    if (!el || this._busy) return;
    const action = el.dataset.do;
    try {
      if (action === "export") {
        this._busy = true;
        this._render();
        const res = await this._call({ action: "export" });
        const blob = new Blob([JSON.stringify(res.backup, null, 2)], { type: "application/json" });
        const stamp = res.backup.exported_at.slice(0, 16).replace("T", "-").replace(":", "h");
        const a = document.createElement("a");
        a.href = URL.createObjectURL(blob);
        a.download = `avantium-sauvegarde-${stamp}.json`;
        document.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(a.href), 1000);
        this._busy = false;
        this._toast("Sauvegarde téléchargée");
      } else if (action === "copy-now") {
        this._busy = true;
        this._render();
        this._data = await this._call({ action: "copy_now" });
        this._busy = false;
        this._toast("Copie du jour enregistrée");
      } else if (action === "load-copy") {
        this._busy = true;
        this._render();
        const res = await this._call({ action: "load_copy", name: el.dataset.name });
        const ins = await this._call({ action: "inspect", backup: res.backup });
        this._busy = false;
        this._file = { name: `Copie du ${dayName(el.dataset.name.slice(9, 19))}`, backup: res.backup, inspect: ins.inspect, parts: new Set(ins.inspect.summary.parts) };
        this._confirm = false;
        this._render();
        this.shadowRoot.querySelector(".restore")?.scrollIntoView({ behavior: "smooth", block: "start" });
      } else if (action === "pick") {
        this.shadowRoot.querySelector("input[type=file]").click();
      } else if (action === "forget") {
        this._file = null;
        this._confirm = false;
        this._render();
      } else if (action === "restore") {
        this._confirm = true;
        this._render();
      } else if (action === "cancel") {
        this._confirm = false;
        this._render();
      } else if (action === "confirm") {
        this._busy = true;
        this._render();
        const res = await this._call({ action: "restore", backup: this._file.backup, parts: [...this._file.parts] });
        this._busy = false;
        const skipped = (res.missing?.entities?.length || 0) + (res.missing?.areas?.length || 0);
        this._afterReload(`Réglages restaurés : Avantium redémarre${skipped ? ` (${plural(skipped, "élément absent ignoré", "éléments absents ignorés")})` : ""}`);
      } else if (action === "undo") {
        this._busy = true;
        this._render();
        await this._call({ action: "undo" });
        this._busy = false;
        this._afterReload("Restauration annulée : Avantium redémarre avec vos réglages d'avant");
      }
    } catch (err) {
      this._busy = false;
      this._error = err?.message || String(err);
      this._render();
    }
  }

  async _onChange(ev) {
    const el = ev.target;
    if (el.matches("input[type=file]")) {
      const file = el.files?.[0];
      el.value = "";
      if (!file) return;
      this._error = null;
      try {
        const backup = JSON.parse(await file.text());
        const res = await this._call({ action: "inspect", backup });
        this._file = { name: file.name, backup, inspect: res.inspect, parts: new Set(res.inspect.summary.parts) };
        this._confirm = false;
      } catch (err) {
        this._file = null;
        this._error = err instanceof SyntaxError ? "Ce fichier n'est pas lisible : choisissez un fichier .json exporté par Avantium" : (err?.message || String(err));
      }
      this._render();
    } else if (el.dataset.part && this._file) {
      if (el.checked) this._file.parts.add(el.dataset.part);
      else this._file.parts.delete(el.dataset.part);
      this._confirm = false;
      this._render();
    }
  }

  _render() {
    const d = this._data;
    let body;
    if (!d) body = this._error ? emptyState("mdi:alert-circle-outline", "Sauvegarde indisponible", esc(this._error)) : `<div class="loading">Chargement…</div>`;
    else {
      body = `
        <div class="card hero">
          <span class="hero-icon"><ha-icon icon="mdi:shield-check-outline"></ha-icon></span>
          <div>
            <h2>Sauvegarde</h2>
            <p class="subtitle">Gardez une copie de tous les réglages d'Avantium dans un fichier, pour revenir en arrière après une fausse manœuvre ou passer sur un autre Home Assistant.</p>
            <div class="facts">${this._facts(d.summary)}</div>
          </div>
        </div>
        <div class="two">
          <div class="card">
            <div class="step"><span class="num"><ha-icon icon="mdi:download"></ha-icon></span><div><h3>Exporter</h3><p class="muted">Un fichier .json avec tout : pièces gérées et rôles des équipements, préférences, plannings, commandes murales, réglages de la maison, modes Maison, lumière naturelle, ambiances et plan.</p></div></div>
            <button class="btn primary" data-do="export" ${this._busy ? "disabled" : ""}><ha-icon icon="mdi:download"></ha-icon>Télécharger la sauvegarde</button>
          </div>
          <div class="card">
            <div class="step"><span class="num"><ha-icon icon="mdi:upload"></ha-icon></span><div><h3>Restaurer</h3><p class="muted">Choisissez un fichier : Avantium montre ce qu'il contient avant de toucher à quoi que ce soit.</p></div></div>
            <input type="file" accept=".json,application/json" hidden>
            <button class="btn" data-do="pick" ${this._busy ? "disabled" : ""}><ha-icon icon="mdi:file-upload-outline"></ha-icon>${this._file ? "Choisir un autre fichier…" : "Choisir un fichier…"}</button>
          </div>
        </div>
        ${this._copiesCard(d)}
        ${this._file ? this._restoreCard(d) : ""}
        ${d.previous ? `<div class="card undo">
          <ha-icon icon="mdi:undo-variant"></ha-icon>
          <div class="grow"><b>Revenir aux réglages d'avant la dernière restauration</b><span class="muted">Mis de côté le ${when(d.previous.saved_at)} · ${this._short(d.previous.summary)}</span></div>
          <button class="btn" data-do="undo" ${this._busy ? "disabled" : ""}>Annuler la restauration</button>
        </div>` : ""}
        ${this._error ? `<div class="error">${esc(this._error)}</div>` : ""}
        <p class="hint">Les sauvegardes de Home Assistant contiennent déjà Avantium. Ce fichier est un complément : il ne contient ni l'historique des pièces ni vos identifiants.</p>`;
    }
    this.shadowRoot.innerHTML = `<style>${cardStyles}${STYLES}</style><div class="wrap">${body}</div>
      <div class="toast ${this._flash ? "show" : ""}">${esc(this._flash || "")}</div>`;
  }

  _copiesCard(d) {
    const copies = d.copies || [];
    return `<div class="card copies">
      <div class="step"><span class="num"><ha-icon icon="mdi:calendar-clock"></ha-icon></span><div class="grow"><h3>Copies automatiques</h3>
        <p class="muted">Chaque nuit à 3 h 30, une copie dans ${esc(d.copies_folder || "/config/avantium/")} (donc aussi dans les sauvegardes Home Assistant). Les ${d.copies_keep || 7} dernières sont gardées.</p></div>
        <button class="btn ghost" data-do="copy-now" ${this._busy ? "disabled" : ""}><ha-icon icon="mdi:content-save-outline"></ha-icon>Copier maintenant</button></div>
      ${copies.length ? `<div class="copy-list">${copies.map((c) => `<div class="copy-row"><ha-icon icon="mdi:file-clock-outline"></ha-icon><span class="grow"><b>${esc(dayName(c.date))}</b><small class="muted">${Math.max(1, Math.round(c.size / 1024))} Ko</small></span>
          <button class="btn" data-do="load-copy" data-name="${esc(c.name)}" ${this._busy ? "disabled" : ""}><ha-icon icon="mdi:backup-restore"></ha-icon>Restaurer…</button></div>`).join("")}</div>`
        : `<p class="muted none">Pas encore de copie : la première sera faite cette nuit, ou maintenant avec le bouton.</p>`}
    </div>`;
  }

  _facts(s) {
    const facts = [
      ["mdi:sofa-outline", plural(s.rooms.length, "pièce gérée", "pièces gérées")],
      ["mdi:tag-outline", plural(s.roles, "rôle d'équipement", "rôles d'équipement")],
      ["mdi:palette-outline", plural(s.ambiances, "ambiance", "ambiances")],
      ["mdi:calendar-week", plural(s.schedules, "planning", "plannings")],
      ["mdi:gesture-tap-button", plural(s.controls, "commande murale", "commandes murales")],
      ["mdi:floor-plan", s.floors ? plural(s.floors, "étage dessiné", "étages dessinés") : "Pas de plan"],
    ];
    return facts.map(([icon, text]) => `<span class="fact"><ha-icon icon="${icon}"></ha-icon>${text}</span>`).join("");
  }

  _short(s) {
    return [plural(s.rooms.length, "pièce", "pièces"), plural(s.ambiances, "ambiance", "ambiances")].join(" · ");
  }

  _partCount(key, s) {
    if (key === "rooms") return `${plural(s.rooms.length, "pièce", "pièces")} · ${plural(s.roles, "rôle", "rôles")}`;
    if (key === "themes") return plural(s.ambiances, "ambiance", "ambiances");
    if (key === "plan") return s.floors ? plural(s.floors, "étage", "étages") : "vide";
    return "réglages";
  }

  _restoreCard(d) {
    const f = this._file;
    const s = f.inspect.summary;
    const missing = s.rooms.filter((r) => !r.found);
    const parts = d.parts.filter((p) => s.parts.includes(p.key));
    return `<div class="card restore">
      <div class="file"><ha-icon icon="mdi:file-check-outline"></ha-icon>
        <div class="grow"><b>${esc(f.name)}</b><span class="muted">Exporté le ${when(f.inspect.exported_at)} · Avantium ${esc(f.inspect.version || "?")}</span></div>
        <button class="btn ghost" data-do="forget" ${this._busy ? "disabled" : ""}>Fermer</button>
      </div>
      <h3>Ce qui sera restauré</h3>
      <div class="parts">${parts.map((p) => `
        <label class="part ${f.parts.has(p.key) ? "on" : ""}">
          <input type="checkbox" data-part="${p.key}" ${f.parts.has(p.key) ? "checked" : ""} ${this._busy ? "disabled" : ""}>
          <ha-icon icon="${ICONS[p.key] || "mdi:cog-outline"}"></ha-icon>
          <span><b>${esc(p.name)}</b><small>${this._partCount(p.key, s)}</small></span>
        </label>`).join("")}</div>
      ${missing.length && f.parts.has("rooms") ? `<div class="warn"><ha-icon icon="mdi:alert-outline"></ha-icon><span>${plural(missing.length, "pièce du fichier n'existe", "pièces du fichier n'existent")} pas dans ce Home Assistant : ${missing.map((r) => `<b>${esc(r.name || r.area_id)}</b>`).join(", ")}. Leurs réglages sont gardés mais rien n'y sera piloté.</span></div>` : ""}
      ${this._confirm ? `<div class="confirm">
          <span>Les parties cochées remplacent les réglages actuels, puis Avantium redémarre (quelques secondes). Vos réglages actuels sont mis de côté : vous pourrez annuler.</span>
          <div class="actions"><button class="btn ghost" data-do="cancel" ${this._busy ? "disabled" : ""}>Retour</button><button class="btn primary" data-do="confirm" ${this._busy ? "disabled" : ""}><ha-icon icon="mdi:backup-restore"></ha-icon>${this._busy ? "Restauration…" : "Restaurer maintenant"}</button></div>
        </div>`
        : `<div class="actions"><button class="btn primary" data-do="restore" ${f.parts.size && !this._busy ? "" : "disabled"}><ha-icon icon="mdi:backup-restore"></ha-icon>Restaurer ${f.parts.size === parts.length ? "tout" : "la sélection"}</button></div>`}
    </div>`;
  }
}

const STYLES = `
  :host { display: block; }
  .wrap { max-width: 1100px; margin: 0 auto; }
  .loading { padding: 40px; text-align: center; color: var(--secondary-text-color); }
  .hero { display: flex; gap: 16px; align-items: flex-start; }
  .hero-icon { flex: none; width: 52px; height: 52px; border-radius: 50%; display: grid; place-items: center; background: color-mix(in srgb, var(--av-accent) 18%, transparent); color: var(--av-accent); --mdc-icon-size: 26px; }
  .facts { display: flex; flex-wrap: wrap; gap: 6px; }
  .fact { display: inline-flex; align-items: center; gap: 6px; height: 28px; padding: 0 12px; border-radius: 14px; background: var(--av-soft); font-size: 12px; color: var(--secondary-text-color); --mdc-icon-size: 15px; }
  .two { display: grid; grid-template-columns: 1fr 1fr; gap: 16px; }
  .two .card { display: flex; flex-direction: column; justify-content: space-between; gap: 16px; margin-bottom: 0; }
  .two .btn { align-self: flex-start; }
  @media (max-width: 760px) { .two { grid-template-columns: 1fr; gap: 0; } .two .card { margin-bottom: 16px; } }
  .two + * { margin-top: 16px; }
  .step { display: flex; gap: 14px; }
  .num { flex: none; width: 40px; height: 40px; border-radius: 50%; display: grid; place-items: center; background: var(--av-soft); color: var(--primary-text-color); --mdc-icon-size: 20px; }
  h3 { margin: 2px 0 4px; font-size: 15px; font-weight: 500; }
  p { margin: 0; font-size: 13px; line-height: 1.45; }
  .restore h3 { margin: 18px 0 10px; }
  .file, .undo { display: flex; align-items: center; gap: 12px; }
  .file > ha-icon, .undo > ha-icon { flex: none; color: var(--av-accent); }
  .grow { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 2px; font-size: 14px; }
  .grow .muted { font-size: 12px; }
  .parts { display: grid; grid-template-columns: repeat(auto-fill, minmax(200px, 1fr)); gap: 8px; }
  .part { display: flex; align-items: center; gap: 10px; padding: 12px 14px; border-radius: 16px; background: var(--av-soft); cursor: pointer; transition: background .2s; }
  .part.on { background: color-mix(in srgb, var(--av-accent) 16%, transparent); }
  .part.on > ha-icon { color: var(--av-accent); }
  .part input { position: absolute; opacity: 0; pointer-events: none; }
  .part:focus-within { outline: 2px solid var(--av-accent); outline-offset: 1px; }
  .part span { display: flex; flex-direction: column; font-size: 14px; }
  .part small { font-size: 12px; color: var(--secondary-text-color); }
  .warn { display: flex; gap: 10px; align-items: flex-start; margin-top: 12px; padding: 12px 14px; border-radius: 14px; font-size: 13px; background: color-mix(in srgb, var(--avantium-warning, #ff9800) 14%, transparent); color: var(--primary-text-color); }
  .warn ha-icon { flex: none; color: var(--avantium-warning, #ffb74d); --mdc-icon-size: 18px; }
  .confirm { margin-top: 16px; padding: 14px; border-radius: 16px; background: var(--av-soft); font-size: 13px; display: flex; flex-direction: column; gap: 12px; }
  .actions { display: flex; justify-content: flex-end; gap: 8px; margin-top: 16px; }
  .confirm .actions { margin-top: 0; }
  .undo { flex-wrap: wrap; }
  .toast.show { opacity: 1; transform: translate(-50%, 0); }
  .copies .step { align-items: flex-start; }
  .copy-list { display: flex; flex-direction: column; gap: 6px; margin-top: 14px; }
  .copy-row { display: flex; align-items: center; gap: 12px; padding: 8px 8px 8px 14px; border-radius: 16px; background: var(--av-soft); }
  .copy-row > ha-icon { color: var(--secondary-text-color); --mdc-icon-size: 20px; }
  .copy-row b { font-weight: 500; text-transform: capitalize; }
  .none { margin-top: 12px; }
  .hint { color: var(--secondary-text-color); font-size: 12px; text-align: center; margin: 8px auto 0; max-width: 640px; }
`;

if (!customElements.get("avantium-tab-backup")) customElements.define("avantium-tab-backup", AvantiumTabBackup);
