/**
 * Général › Installation › Govee (administrators): get the Govee lamps
 * driven over the LAN. From top to bottom: the IP range reserved for them,
 * the table of the Govee devices (MAC, IP, fixed IP, direct send, state,
 * "Découvrir" in UniFi, read only), and the `lan_targets` value built from
 * them, to copy or to apply (Govee then reloads by itself). The "govee"
 * module checks and does everything; this page only shows and sends.
 */
const V = new URL(import.meta.url).search;
const { cardStyles, morph } = await import(`../components/theme.js${V}`);
const { esc, watchModule } = await import(`../components/shared.js${V}`);

const MODULE = "govee";
const MODES = { lan: "LAN", mqtt: "MQTT (cloud)", cloud_api: "Cloud", ble: "Bluetooth", unavailable: "Indisponible" };
const SOURCES = { unifi: "UniFi", govee: "scan Govee", lan_targets: "réglage Govee", manual: "saisie" };
const STATUS_CLASS = { ok: "ok", excluded: "mute", unknown_ip: "warn", out_of_range: "bad", duplicate: "bad", not_fixed: "warn" };

class AvantiumGoveeSettings extends HTMLElement {
  constructor() {
    super();
    this.attachShadow({ mode: "open" });
    this.shadowRoot.addEventListener("click", (ev) => this._click(ev));
    this.shadowRoot.addEventListener("change", (ev) => this._change(ev));
  }

  set hass(hass) {
    const first = !this._hass;
    this._hass = hass;
    if (!first) return;
    this._render();
    this._load();
    watchModule(hass, MODULE, () => {
      clearTimeout(this._pushTimer);
      this._pushTimer = setTimeout(() => this._load(), 150);
    }).then((unsub) => { this._unwatch = unsub; });
  }

  disconnectedCallback() {
    this._unwatch?.();
    this._unwatch = null;
    this._hass = null; // re-attached later: subscribe again
  }

  async _load() {
    try {
      this._data = await this._hass.callWS({ type: "avantium/module/get", module: MODULE });
      this._error = "";
    } catch (err) {
      this._error = err.message || String(err);
    }
    this._render();
  }

  async _act(changes) {
    try {
      this._error = "";
      this._busy = true;
      this._render();
      this._data = await this._hass.callWS({ type: "avantium/module/update", module: MODULE, changes });
    } catch (err) {
      this._error = err.message || String(err);
    }
    this._busy = false;
    this._render();
  }

  _change(ev) {
    const el = ev.target;
    const id = el.closest("[data-dev]")?.dataset.dev;
    if (el.dataset.range !== undefined) {
      const first = this.shadowRoot.querySelector('[data-range="first"]').value.trim();
      const last = this.shadowRoot.querySelector('[data-range="last"]').value.trim();
      if ((first && last) || (!first && !last)) this._act({ action: "set_range", first, last });
    } else if (el.dataset.field && id) {
      const field = el.dataset.field;
      const value = el.type === "checkbox" ? el.checked : el.value.trim();
      const change = field === "included" ? { excluded: !el.checked } : { [field]: value };
      this._act({ action: "set_device", device_id: id, ...change });
    } else if (el.dataset.entry) {
      this._act({ action: "set_entry", entry_id: el.value });
    }
  }

  async _click(ev) {
    const btn = ev.target.closest("button[data-act]");
    if (!btn || btn.disabled) return;
    const { act, dev, mac } = btn.dataset;
    const d = this._data;
    if (act === "discover") this._act({ action: "discover", device_id: dev });
    else if (act === "discover_all") this._act({ action: "discover_all" });
    else if (act === "match") this._act({ action: "confirm_match", device_id: dev, mac });
    else if (act === "dismiss") this._act({ action: "dismiss_suggestions", device_id: dev });
    else if (act === "copy") {
      try {
        await navigator.clipboard.writeText(d.generated.value);
        this._copied = true;
      } catch (_err) {
        this.shadowRoot.querySelector(".value code")?.focus();
        this._error = "Copie impossible ici : sélectionnez le texte et copiez-le à la main.";
      }
      this._render();
      setTimeout(() => { this._copied = false; this._render(); }, 2000);
    } else if (act === "apply") {
      const foreign = d.current.foreign.length > 0;
      if (!confirm("Appliquer ces paramètres à Govee ? L'intégration redémarre : les lampes Govee ne répondent plus pendant 15 à 25 secondes.")) return;
      if (foreign && !confirm(d.current.off
        ? "Le LAN est coupé dans Govee (« off »). Le réactiver en remplaçant cette valeur ?"
        : `La valeur actuelle de Govee contient des éléments qu'Avantium n'a pas créés (${d.current.foreign.join(", ")}). Les remplacer ?`)) return;
      this._act({ action: "apply", value: d.generated.value, replace_foreign: foreign });
    } else if (act === "revert") {
      if (!confirm(`Remettre la valeur précédente dans Govee ?\n\n${d.previous || "(vide)"}\n\nL'intégration redémarre : les lampes ne répondent plus pendant 15 à 25 secondes.`)) return;
      this._act({ action: "revert" });
    }
  }

  // ------------------------------------------------------------- pieces
  _header(d) {
    if (d.govee === "missing") {
      return `<div class="card"><div class="banner warn"><ha-icon icon="mdi:alert-circle-outline"></ha-icon>
        <div>L'intégration Govee (« Govee Cloud Integration », HACS) n'est pas installée. Installez-la et ajoutez votre compte : cette page saura ensuite lister vos lampes.</div></div></div>`;
    }
    const accounts = (d.entries || []).length > 1
      ? `<select data-entry title="Compte Govee">${d.entries.map((e) => `<option value="${esc(e.entry_id)}" ${e.entry_id === d.entry_id ? "selected" : ""}>${esc(e.title)}</option>`).join("")}</select>` : "";
    const state = d.govee === "not_loaded"
      ? `<div class="banner warn"><ha-icon icon="mdi:alert-circle-outline"></ha-icon><div>Govee est installé mais pas chargé : regardez son état dans Paramètres › Appareils et services. Les réglages restent modifiables, l'application attendra qu'il fonctionne.</div></div>` : "";
    const unifi = d.unifi
      ? `<span class="pill ok"><ha-icon icon="mdi:check"></ha-icon>UniFi : ${d.unifi.online} clients en ligne, ${d.unifi.clients} connus</span>`
      : `<span class="pill mute"><ha-icon icon="mdi:information-outline"></ha-icon>UniFi absent : MAC, IP et IP fixe se saisissent à la main</span>`;
    return `<div class="card" data-key="head">
      <p class="lead">Piloter les lampes Govee sur le réseau local rend le variateur fluide et instantané. Il faut pour cela que chaque lampe ait une IP fixe, dans une plage connue, et que Govee la connaisse. Cette page vérifie le réseau puis fabrique le réglage <code>lan_targets</code> de Govee.</p>
      <div class="chips">${unifi}${accounts}</div>
      ${state}
    </div>`;
  }

  _range(d) {
    const r = d.range;
    const info = r.error
      ? `<div class="error">${esc(r.error)}</div>`
      : r.size ? `<p class="muted">${r.size} adresses : ${r.blocks.map((b) => `<code>${esc(b)}</code>`).join(" ")}${r.missed.length ? ` · plus ${r.missed.map((b) => `<code>${esc(b)}</code>`).join(" ")}, que le scan de Govee oublie` : ""}</p>` : "";
    return `<div class="card" data-key="range">
      <h2>1. Plage réservée aux Govee</h2>
      <p class="subtitle">Les adresses que votre routeur réserve aux lampes Govee (256 au maximum). Donnez à chaque lampe une IP fixe dans cette plage.</p>
      <div class="rangef">
        <label>Première IP<input data-range="first" inputmode="decimal" placeholder="192.0.2.150" value="${esc(r.first)}"></label>
        <label>Dernière IP<input data-range="last" inputmode="decimal" placeholder="192.0.2.175" value="${esc(r.last)}"></label>
      </div>
      ${info}
    </div>`;
  }

  _mode(row) {
    if (!row.mode) return `<span class="pill mute">—</span>`;
    const lan = row.mode === "lan";
    const later = !lan && row.direct && !row.excluded && row.status === "ok" && this._data.apply?.status === "done";
    return `<span class="pill ${lan ? "ok" : "mute"}" title="Capteur « Connection mode » de Govee">${esc(MODES[row.mode] || row.mode)}</span>${later ? `<div class="hint">LAN à la prochaine commande</div>` : ""}`;
  }

  _device(row) {
    const disabled = row.excluded ? "disabled" : "";
    const src = (s) => (s && SOURCES[s] ? `<div class="hint">${esc(SOURCES[s])}</div>` : "");
    const seen = row.govee_ip && row.govee_ip !== row.ip ? `<div class="hint">Govee la voit en ${esc(row.govee_ip)}</div>` : "";
    const sugg = (row.suggestions || []).length ? `<tr class="sub" data-key="${esc(row.device_id)}-s" data-dev="${esc(row.device_id)}"><td colspan="9">
        <div class="sugg"><span>Ressemble à :</span>
        ${row.suggestions.map((s) => `<button class="btn ghost" data-act="match" data-dev="${esc(row.device_id)}" data-mac="${esc(s.mac)}" title="${esc(s.mac)}${s.hostname ? ` · ${esc(s.hostname)}` : ""}">
          ${esc(s.name)} · ${esc(s.ip || "sans IP")}${s.online ? "" : " · hors ligne"}<ha-icon icon="mdi:check"></ha-icon>C'est elle</button>`).join("")}
        <button class="btn ghost" data-act="dismiss" data-dev="${esc(row.device_id)}">Aucune</button></div></td></tr>` : "";
    return `<tr data-key="${esc(row.device_id)}" data-dev="${esc(row.device_id)}" class="${row.excluded ? "off" : ""}">
      <td><label class="toggle" title="${row.excluded ? "Exclu : pas de LAN pour cet appareil" : "Inclus dans les paramètres générés"}"><input type="checkbox" data-field="included" ${row.excluded ? "" : "checked"}></label></td>
      <td><div class="name">${esc(row.name)}</div><div class="hint">${esc(row.model || "")}</div></td>
      <td><code class="id">${esc(row.device_id)}</code></td>
      <td><input data-field="mac" placeholder="aa:bb:cc:dd:ee:ff" value="${esc(row.mac || "")}" ${disabled}>${src(row.mac_source)}</td>
      <td><input data-field="ip" inputmode="decimal" placeholder="IP" value="${esc(row.ip || "")}" ${disabled}>${src(row.ip_source)}${seen}${row.online === false ? `<div class="hint">hors ligne</div>` : ""}</td>
      <td class="c"><input type="checkbox" data-field="fixed" title="IP fixe (réservée dans UniFi ou la box)" ${row.fixed ? "checked" : ""} ${disabled}>${src(row.fixed_source)}</td>
      <td class="c"><input type="checkbox" data-field="direct" title="Envoi direct (!) : sans attendre de réponse" ${row.direct ? "checked" : ""} ${disabled}></td>
      <td><span class="pill ${STATUS_CLASS[row.status] || "mute"}">${esc(row.status_label)}</span>${this._mode(row)}</td>
      <td><button class="btn ghost" data-act="discover" data-dev="${esc(row.device_id)}" ${disabled || (this._busy ? "disabled" : "")}><ha-icon icon="mdi:magnify"></ha-icon>Découvrir</button></td>
    </tr>
    <tr class="sub" data-key="${esc(row.device_id)}-m"><td></td><td colspan="8"><span class="msg ${STATUS_CLASS[row.status] || ""}">${esc(row.message)}</span>${row.found ? ` <span class="found">${esc(row.found)}</span>` : ""}</td></tr>
    ${sugg}`;
  }

  _devices(d) {
    if (!d.devices.length) {
      return `<div class="card" data-key="devices"><h2>2. Appareils</h2><p class="muted">Aucun appareil Govee dans Home Assistant pour ce compte.</p></div>`;
    }
    return `<div class="card" data-key="devices">
      <div class="head"><div class="ht"><h2>2. Appareils</h2>
        <p class="subtitle">« Découvrir » cherche la lampe dans UniFi (lecture seule) : par sa MAC, sinon par l'IP que Govee connaît, sinon propose les clients au nom proche, à confirmer. Tout se corrige à la main.</p></div>
        <button class="btn" data-act="discover_all" ${this._busy ? "disabled" : ""}><ha-icon icon="mdi:magnify"></ha-icon>Tout découvrir</button></div>
      <div class="scroll"><table>
        <thead><tr><th></th><th>Appareil</th><th>Identifiant Govee</th><th>MAC Wi-Fi</th><th>IP</th><th class="c">IP fixe</th><th class="c">Envoi direct (!)</th><th>État</th><th></th></tr></thead>
        <tbody>${d.devices.map((r) => this._device(r)).join("")}</tbody>
      </table></div>
      <p class="note"><b>Identifiant Govee ≠ MAC Wi-Fi.</b> L'identifiant (8 octets) vient de Govee et c'est lui que <code>lan_targets</code> attend ; la MAC (6 octets) sert seulement à retrouver la lampe dans UniFi.
      <b>Envoi direct (!)</b> : Avantium envoie la commande sans attendre de confirmation, d'où une variation fluide ; mais avec une mauvaise IP la commande semblera passer quand même. À garder seulement avec une IP fixe.
      Seuls marche/arrêt, luminosité, couleur et blanc passent par le LAN : les scènes Govee restent dans le cloud.</p>
    </div>`;
  }

  _generated(d) {
    const g = d.generated;
    const a = d.apply;
    let status = "";
    if (a?.status === "reloading" || a?.status === "settling") {
      status = `<div class="banner"><ha-icon icon="mdi:timer-sand"></ha-icon><div>Govee redémarre : les lampes ne répondent plus pendant 15 à 25 secondes. ${a.status === "settling" ? "Rechargé, lecture du mode de connexion de chaque lampe…" : "En attente…"}</div></div>`;
    } else if (a?.status === "done") {
      const rows = d.devices.filter((r) => !r.excluded);
      const lan = rows.filter((r) => r.mode === "lan").length;
      status = `<div class="banner ${lan === rows.length ? "okb" : ""}"><ha-icon icon="mdi:check-circle-outline"></ha-icon><div>Govee a redémarré avec les nouveaux paramètres. ${lan} lampe(s) sur ${rows.length} en LAN.
        ${lan < rows.length ? "Avec l'envoi direct (!), Govee n'interroge jamais la lampe : elle passe en LAN à sa prochaine commande (allumez-la ou bougez le variateur)." : ""}</div></div>`;
    } else if (a?.status === "timeout" || a?.status === "error") {
      status = `<div class="banner warn"><ha-icon icon="mdi:alert-circle-outline"></ha-icon><div>${esc(a.message)}</div></div>`;
    }
    const current = d.current || {};
    const cur = current.differs || current.off
      ? `<div class="valuelbl">Valeur actuelle de Govee${current.off ? " (LAN coupé)" : ""}</div><div class="value old"><code>${esc(current.value || "(vide)")}</code></div>` : "";
    const foreign = current.foreign?.length && !current.off
      ? `<p class="warn-t"><ha-icon icon="mdi:alert-outline"></ha-icon>Éléments qu'Avantium n'a pas créés : ${current.foreign.map((x) => `<code>${esc(x)}</code>`).join(" ")}. Ils seront remplacés après confirmation.</p>` : "";
    const busy = a?.status === "reloading" || a?.status === "settling";
    return `<div class="card" data-key="gen">
      <h2>3. Paramètres générés</h2>
      <p class="subtitle">À coller dans Govee › Configurer › « LAN targets », ou à appliquer d'ici.</p>
      ${g?.value ? `<div class="valuelbl">Nouvelle valeur</div><div class="value"><code tabindex="0">${esc(g.value)}</code>
        <button class="btn ghost" data-act="copy"><ha-icon icon="${this._copied ? "mdi:check" : "mdi:content-copy"}"></ha-icon>${this._copied ? "Copié" : "Copier"}</button></div>` : ""}
      ${cur}${foreign}
      ${g?.reason ? `<p class="muted">${esc(g.reason)}</p>` : ""}
      <div class="actions">
        <button class="btn primary" data-act="apply" ${g?.can_apply && !busy && !this._busy ? "" : "disabled"}><ha-icon icon="mdi:upload"></ha-icon>Appliquer et recharger Govee</button>
        ${d.previous !== null && d.previous !== undefined ? `<button class="btn ghost" data-act="revert" ${busy || this._busy ? "disabled" : ""} title="${esc(d.previous || "(vide)")}"><ha-icon icon="mdi:undo"></ha-icon>Revenir à la valeur précédente</button>` : ""}
      </div>
      ${status}
    </div>`;
  }

  _render() {
    if (!this._hass) return;
    const d = this._data;
    const body = !d
      ? `<div class="card">${this._error ? `<span class="error">${esc(this._error)}</span>` : "Chargement…"}</div>`
      : `${this._header(d)}${this._range(d)}${d.govee === "missing" ? "" : this._devices(d) + this._generated(d)}`;
    morph(this.shadowRoot, `<style>${cardStyles}
        .lead { margin: 0 0 12px; color: var(--secondary-text-color); font-size: 13px; }
        p.muted { font-size: 13px; color: var(--secondary-text-color); margin: 10px 0 0; }
        .head { display: flex; align-items: flex-start; gap: 10px; flex-wrap: wrap; }
        .head .ht { flex: 1; min-width: 220px; }
        .head h2 { margin: 0; }
        h2 { margin: 0 0 4px; }
        code { font-size: 12px; padding: 1px 5px; border-radius: 6px; background: var(--av-soft); word-break: break-all; }
        .chips { display: flex; gap: 8px; flex-wrap: wrap; align-items: center; }
        .pill { display: inline-flex; align-items: center; gap: 5px; padding: 3px 10px; border-radius: 12px; font-size: 12px; background: var(--av-soft); color: var(--secondary-text-color); white-space: nowrap; --mdc-icon-size: 14px; }
        .pill.ok { color: #66bb6a; background: color-mix(in srgb, #66bb6a 15%, transparent); }
        .pill.warn { color: #ffb74d; background: color-mix(in srgb, #ffb74d 15%, transparent); }
        .pill.bad { color: #ef5350; background: color-mix(in srgb, #ef5350 15%, transparent); }
        .banner { display: flex; gap: 10px; align-items: flex-start; margin-top: 12px; padding: 10px 14px; border-radius: 14px; background: var(--av-soft); font-size: 13px; --mdc-icon-size: 20px; }
        .banner.warn { background: color-mix(in srgb, #ffb74d 14%, transparent); }
        .banner.okb { background: color-mix(in srgb, #66bb6a 14%, transparent); }
        input:not([type]), input[inputmode] { height: 34px; padding: 0 12px; border-radius: 17px; border: none; background: var(--av-soft); color: var(--primary-text-color); font: inherit; font-size: 13px; box-sizing: border-box; width: 100%; min-width: 120px; }
        input:disabled { opacity: .5; }
        input[type=checkbox] { width: 18px; height: 18px; accent-color: var(--av-accent); cursor: pointer; }
        select { height: 30px; padding: 0 10px; border-radius: 15px; border: none; background: var(--av-soft); color: var(--primary-text-color); font: inherit; font-size: 12.5px; color-scheme: dark; }
        .rangef { display: flex; gap: 12px; flex-wrap: wrap; margin: 12px 0 6px; }
        .rangef label { display: flex; flex-direction: column; gap: 4px; font-size: 12px; color: var(--secondary-text-color); flex: 1; max-width: 220px; min-width: 150px; }
        .scroll { overflow-x: auto; margin-top: 12px; }
        table { border-collapse: collapse; width: 100%; min-width: 980px; font-size: 13px; }
        th { text-align: left; font-weight: 500; font-size: 12px; color: var(--secondary-text-color); padding: 4px 6px 8px; white-space: nowrap; }
        td { padding: 8px 6px 2px; vertical-align: top; }
        tr:not(.sub) td { border-top: 1px solid var(--av-soft2); }
        tr.sub td { padding-top: 0; padding-bottom: 8px; }
        .c { text-align: center; }
        tr.off .name, tr.off code.id { opacity: .5; }
        .name { font-weight: 500; }
        .hint { font-size: 11.5px; color: var(--secondary-text-color); margin-top: 3px; }
        code.id { white-space: nowrap; word-break: normal; }
        .msg { font-size: 12.5px; color: var(--secondary-text-color); }
        .msg.bad { color: #ef5350; } .msg.warn { color: #ffb74d; }
        .found { font-size: 12.5px; color: var(--primary-text-color); }
        .sugg { display: flex; gap: 6px; flex-wrap: wrap; align-items: center; font-size: 12.5px; }
        .sugg .btn { height: 30px; font-size: 12.5px; }
        .note { font-size: 12.5px; color: var(--secondary-text-color); margin: 14px 0 0; line-height: 1.5; }
        .valuelbl { font-size: 12px; color: var(--secondary-text-color); margin: 12px 0 4px; }
        .value { display: flex; gap: 8px; align-items: flex-start; }
        .value code { flex: 1; display: block; padding: 10px 12px; border-radius: 12px; font-size: 12.5px; line-height: 1.5; user-select: all; }
        .value.old code { opacity: .75; }
        .warn-t { display: flex; gap: 6px; align-items: center; color: #ffb74d; font-size: 12.5px; --mdc-icon-size: 16px; }
        .actions { display: flex; gap: 8px; flex-wrap: wrap; margin-top: 14px; }
        .toggle input { appearance: none; width: 36px; height: 20px; border-radius: 10px; background: var(--disabled-color, #666); position: relative; cursor: pointer; transition: background .2s; margin: 0; display: block; }
        .toggle input::after { content: ""; position: absolute; top: 3px; left: 3px; width: 14px; height: 14px; border-radius: 50%; background: #fff; transition: left .2s; }
        .toggle input:checked { background: var(--av-accent); }
        .toggle input:checked::after { left: 19px; }
      </style>
      ${body}
      ${d && this._error ? `<div class="error">${esc(this._error)}</div>` : ""}`);
  }
}
if (!customElements.get("avantium-govee-settings")) customElements.define("avantium-govee-settings", AvantiumGoveeSettings);
