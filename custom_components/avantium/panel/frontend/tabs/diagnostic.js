/**
 * "Diagnostic" tab (admin): why each room does what it does.
 *
 *  room picker  one chip per managed room
 *  decision     phase, reason, mode chips
 *  inputs       presence (and its source), lux vs threshold, habits, timer, wake-up
 *  lamps        actual state next to what the engine targets
 *  sensors      raw states and last change
 *  commands     last light commands sent (count, failures)
 *  journal      latest decisions, newest first
 *
 * Read-only: it reloads when the rooms change (server push) or when one of the
 * room's lamps or sensors changes in HA, at most every 2 s, with a 2 min safety
 * net (pausable). The only action is clearing the journal.
 */
const V = new URL(import.meta.url).search;
const { cardStyles, kelvinToHex, emptyState, morph } = await import(`../components/theme.js${V}`);

const MODULE = "diagnostic";
const MIN_GAP_MS = 2000;
const FALLBACK_MS = 120_000;

const { esc, watchModule } = await import(`../components/shared.js${V}`);
/** Wall-clock time of a local ISO string sent by the server. */
const hms = (iso) => (iso ? iso.split("T")[1].slice(0, 8) : "—");
const hm = (iso) => (iso ? iso.split("T")[1].slice(0, 5) : "—");
const ago = (iso) => {
  if (!iso) return "";
  const s = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 1000));
  if (s < 60) return `il y a ${s} s`;
  if (s < 3600) return `il y a ${Math.floor(s / 60)} min`;
  return `il y a ${Math.floor(s / 3600)} h`;
};
const dur = (s) => (s < 60 ? `${s} s` : `${Math.floor(s / 60)} min${s % 60 ? ` ${s % 60} s` : ""}`);

const PHASES = {
  standard: ["Standard", "mdi:white-balance-sunny", "var(--avantium-ok, #66bb6a)"],
  endormissement: ["Coucher en cours", "mdi:weather-sunset-down", "var(--avantium-bedtime, #64b5f6)"],
  sommeil: ["Sommeil", "mdi:weather-night", "var(--avantium-night, #7986cb)"],
  reveil: ["Réveil en cours", "mdi:weather-sunset-up", "var(--avantium-wake-text, #ffb74d)"],
};
const SOURCES = { capteur: "capteur", porte: "capteur de porte", manuel: "réglée à la main", planning: "planning", secours: "planning (capteur indisponible)" };
const KIND_ICONS = { start: "mdi:power", power: "mdi:lightbulb-outline", mode: "mdi:tune-variant", phase: "mdi:weather-night", decision: "mdi:head-cog-outline", covers: "mdi:window-shutter" };
const ROLES = { ceiling: "Plafonnier", bedside: "Chevet", desk: "Bureau", ambient: "Ambiance", decorative: "Décorative" };

let lastData = null; // shared by instances: a re-created view shows at once

class AvantiumTabDiagnostic extends HTMLElement {
  constructor() {
    super();
    this.attachShadow({ mode: "open" });
    this._data = lastData;
    this._area = localStorage.getItem("avantium.diag.area");
    this._paused = false;
    this._timer = null;
    this.shadowRoot.addEventListener("click", (ev) => this._onClick(ev));
  }

  set hass(hass) {
    const first = !this._hass;
    this._hass = hass;
    if (first) this._load();
    if (!this._watching && this.isConnected) this._watch();
    // A lamp or sensor of the room moved: the "real" column changes.
    const sig = this._watched().map((id) => { const s = hass.states[id]; return s ? `${s.state}|${s.last_updated}` : ""; }).join(";");
    if (sig !== this._sig) {
      if (this._sig !== undefined) this._soon();
      this._sig = sig;
    }
  }

  _watch() {
    this._watching = true;
    watchModule(this._hass, "rooms", () => this._soon()).then((unsub) => {
      if (this._watching) this._unwatch = unsub;
      else unsub?.();
    });
  }

  _watched() {
    const rooms = this._data?.rooms || [];
    const r = rooms.find((x) => x.area_id === this._area) || rooms[0];
    const e = r?.engine;
    return e ? [...(e.lamps || []), ...(e.sensors || [])].map((x) => x.entity_id) : [];
  }

  /** Reload soon, never more than once every 2 s. */
  _soon() {
    if (this._paused || this._soonTimer) return;
    const wait = Math.max(150, MIN_GAP_MS - (Date.now() - (this._loadedAt || 0)));
    this._soonTimer = setTimeout(() => { this._soonTimer = null; if (!document.hidden) this._load(); }, wait);
  }

  connectedCallback() {
    // Inside a room's page: that room only, without the room picker.
    this._fixed = this.getAttribute("area");
    if (this._fixed) this._area = this._fixed;
    if (this._data) this._render();
    this._timer = setInterval(() => { if (!this._paused && !document.hidden) this._load(); }, FALLBACK_MS);
    if (this._hass && !this._watching) this._watch();
  }

  disconnectedCallback() {
    clearInterval(this._timer);
    this._timer = null;
    clearTimeout(this._soonTimer);
    this._soonTimer = null;
    this._watching = false;
    this._unwatch?.();
    this._unwatch = null;
  }

  async _load() {
    if (!this._hass) return;
    this._loadedAt = Date.now();
    try {
      this._data = lastData = await this._hass.callWS({ type: "avantium/module/get", module: MODULE });
      this._error = null;
    } catch (err) {
      this._error = err.message || String(err);
    }
    this._render();
  }

  async _onClick(ev) {
    const el = ev.target.closest("[data-do]");
    if (!el) return;
    switch (el.dataset.do) {
      case "room":
        this._area = el.dataset.area;
        localStorage.setItem("avantium.diag.area", this._area);
        this._render();
        break;
      case "pause":
        this._paused = !this._paused;
        this._render();
        break;
      case "clear":
        try {
          this._data = await this._hass.callWS({ type: "avantium/module/update", module: MODULE, changes: { action: "clear_journal", area_id: this._area } });
        } catch (err) {
          this._error = err.message || String(err);
        }
        this._render();
        break;
      case "report":
        await this._report();
        break;
      case "report-close":
        this._findings = null;
        this._render();
        break;
      case "more-info":
        this.dispatchEvent(new CustomEvent("hass-more-info", { detail: { entityId: el.dataset.entity }, bubbles: true, composed: true }));
        break;
    }
  }

  /** Rapport de diagnostic: downloaded as JSON, and its findings shown here. */
  async _report() {
    if (this._reporting) return;
    this._reporting = true;
    this._render();
    try {
      const report = await this._hass.callWS({ type: "avantium/module/update", module: MODULE, changes: { action: "report" } });
      this._findings = report.findings || [];
      const stamp = new Date().toISOString().slice(0, 16).replace("T", "-").replace(":", "h");
      const url = URL.createObjectURL(new Blob([JSON.stringify(report, null, 2)], { type: "application/json" }));
      const a = Object.assign(document.createElement("a"), { href: url, download: `avantium-rapport-${stamp}.json` });
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 10_000);
      this._error = null;
    } catch (err) {
      this._error = err.message || String(err);
    }
    this._reporting = false;
    this._render();
  }

  _findingsCard() {
    const f = this._findings;
    if (!f) return "";
    const LEVELS = { bug: ["Bug probable", "mdi:bug-outline"], attention: ["À vérifier", "mdi:alert-outline"], info: ["Pour info", "mdi:information-outline"] };
    const rows = f.map((x) => {
      const [label, icon] = LEVELS[x.level] || LEVELS.info;
      return `<li class="finding ${esc(x.level)}"><ha-icon icon="${icon}"></ha-icon><span><b>${esc(x.title)}</b>${x.room ? ` · ${esc(x.room)}` : ""}<small>${esc(label)} · ${esc(x.detail)}</small></span></li>`;
    }).join("");
    return `<div class="card findings" data-key="findings">
      <h3 class="section">Points à vérifier<button class="link" data-do="report-close">Fermer</button></h3>
      ${f.length ? `<ul>${rows}</ul>` : `<p class="muted">Rien d'anormal sur les dernières 48 h.</p>`}
      <p class="muted small">Le rapport complet (réglages, pièces, journal, commandes envoyées, changements des lampes et erreurs des 48 dernières heures) vient d'être téléchargé.</p>
    </div>`;
  }

  _render() {
    // Keep the scroll position of long lists across refreshes.
    const scroll = [...this.shadowRoot.querySelectorAll("[data-scroll]")].map((x) => [x.dataset.scroll, x.scrollTop]);
    const d = this._data;
    let body;
    if (!d) body = this._error ? emptyState("mdi:alert-circle-outline", "Diagnostic indisponible", this._error) : `<div class="sk" style="height:120px;border-radius:20px;margin-bottom:12px"></div><div class="sk" style="height:220px;border-radius:20px"></div>`;
    else if (!d.rooms.length) body = emptyState("mdi:home-lightbulb-outline", "Aucune pièce gérée", "Ajoutez une pièce à Avantium pour voir ici ce que décide son moteur.");
    else {
      const room = d.rooms.find((r) => r.area_id === this._area) || (this._fixed ? null : d.rooms[0]);
      if (!room) {
        morph(this.shadowRoot, `<style>${cardStyles}${STYLES}</style><div class="wrap">${emptyState("mdi:engine-off-outline", "Moteur pas démarré", "Le moteur de cette pièce ne tourne pas encore : vérifiez ses équipements dans la Configuration.")}</div>`);
        return;
      }
      this._area = room.area_id;
      body = `${this._toolbar(d, room)}${this._findingsCard()}${room.engine ? this._room(d, room) : emptyState("mdi:engine-off-outline", "Moteur pas démarré", "Le moteur de cette pièce ne tourne pas encore : vérifiez ses équipements dans la Configuration.")}`;
    }
    morph(this.shadowRoot, `<style>${cardStyles}${STYLES}</style><div class="wrap">${body}${this._error && d ? `<div class="error">${esc(this._error)}</div>` : ""}</div>`);
    for (const [key, top] of scroll) {
      const x = this.shadowRoot.querySelector(`[data-scroll="${key}"]`);
      if (x) x.scrollTop = top;
    }
  }

  _toolbar(d, room) {
    return `<div class="toolbar">
      <div class="chips">${this._fixed ? "" : d.rooms.map((r) => `<button class="chip ${r.area_id === room.area_id ? "active" : ""}" data-do="room" data-area="${esc(r.area_id)}">${esc(r.name)}</button>`).join("")}</div>
      <div class="tools">
        ${d.simulating ? `<span class="sim"><ha-icon icon="mdi:clock-fast"></ha-icon>Heure simulée ${hm(d.clock)}</span>` : ""}
        <span class="muted small">Référence ${d.reference_k ?? "—"} K · v${esc(d.version)}</span>
        <button class="chip" data-do="report" ${this._reporting ? "disabled" : ""} title="Télécharge tout ce qui explique les 48 dernières heures, et montre les points à vérifier"><ha-icon icon="mdi:file-download-outline"></ha-icon>${this._reporting ? "Rapport…" : "Rapport de diagnostic"}</button>
        <button class="chip" data-do="pause"><ha-icon icon="${this._paused ? "mdi:play" : "mdi:pause"}"></ha-icon>${this._paused ? "Reprendre" : "En direct"}</button>
      </div>
    </div>`;
  }

  _room(d, room) {
    const e = room.engine;
    const st = e.state;
    const [phaseLabel, phaseIcon, phaseColor] = PHASES[e.phase] || PHASES.standard;
    return `
      <div class="card hero" style="--c:${phaseColor}">
        <div class="hero-icon"><ha-icon icon="${phaseIcon}"></ha-icon></div>
        <div class="hero-text">
          <div class="eyebrow">${esc(room.name)} · ${phaseLabel}${e.transition_progress != null ? ` · ${Math.round(e.transition_progress * 100)} %` : ""}</div>
          <div class="reason">${esc(e.reason)}</div>
          <div class="pills">
            <span class="pill ${st.on ? "on" : ""}">${st.on ? `Allumé · ${Math.round(e.level)} %` : "Éteint"}</span>
            <span class="pill ${st.control === "auto" ? "auto" : ""}">${st.control === "auto" ? "Auto" : "Manuel"}</span>
            <span class="pill">${esc(e.ambiance_name || st.ambiance)}</span>
            <span class="pill">Profil ${st.profile === "sommeil" ? "Sommeil" : "Standard"}</span>
            ${st.suspended ? `<span class="pill warn">Éteint à la main (en attente d'absence)</span>` : ""}
            ${e.animation ? `<span class="pill">Animation active</span>` : ""}
          </div>
        </div>
      </div>

      <h3 class="section">Ce que le moteur voit</h3>
      <div class="grid">
        ${this._fact("mdi:motion-sensor", "Présence", e.presence === true ? "Quelqu'un" : e.presence === false ? "Personne" : "Inconnue", `${e.presence_source ? `Source : ${SOURCES[e.presence_source] || e.presence_source}` : "Aucune source"}${e.presence_trigger ? ` · déclenchée par ${e.presence_trigger.name} à ${hm(e.presence_trigger.at)}` : ""}`, e.presence === true ? "ok" : e.presence === false ? "" : "warn")}
        ${this._fact("mdi:brightness-5", "Luminosité", e.lux == null ? "Pas de capteur" : `${Math.round(e.lux)} lx`, `Seuil ${e.lux_threshold} lx · ${e.dark ? "assez sombre pour allumer" : "trop clair pour allumer"}`, e.dark ? "ok" : "warn")}
        ${this._fact("mdi:calendar-week", "Habitudes", e.habit_presence ? "Présence habituelle" : "Hors présence habituelle", e.habit_sleep ? "Heures de sommeil" : "Hors heures de sommeil", "")}
        ${this._fact("mdi:timer-sand", "Minuterie", e.pending === "on" ? "Allumage prévu" : e.pending === "off" ? "Extinction prévue" : "Aucune", `Délais : allumage ${dur(e.presence_delay_s)} · extinction ${dur(e.absence_delay_s)}`, e.pending ? "warn" : "")}
        ${room.bedroom ? this._fact("mdi:alarm", "Réveil", e.next_wakeup ? hm(e.next_wakeup) : "Désactivé", st.asleep ? "La pièce dort" : "La pièce est éveillée", st.asleep ? "info" : "") : ""}
        ${e.covers ? this._fact("mdi:window-shutter-auto", "Volets", !e.covers.auto ? "Automatisme désactivé" : e.covers.override_until ? `En pause jusqu'à ${hm(e.covers.override_until)}` : "Automatique", `${e.covers.position != null ? `Position ${e.covers.position} % · ` : `État ${e.covers.status} · `}${e.covers.next_event ? `${e.covers.next_event.kind === "open" ? "ouverture" : "fermeture"} vers ${hm(e.covers.next_event.at)}` : ""}`, e.covers.override_until ? "warn" : e.covers.auto ? "ok" : "") : ""}
        ${this._fact("mdi:send-outline", "Commandes", `${e.commands_total} envoyée${e.commands_total > 1 ? "s" : ""}`, `${e.commands_failed ? `${e.commands_failed} refusée(s) par HA` : "Aucune refusée"}${e.commands_coalesced ? ` · ${e.commands_coalesced} regroupée(s)` : ""}`, e.commands_failed ? "bad" : "")}
      </div>

      <h3 class="section">Lampes : état réel et cible</h3>
      <div class="card flat">${e.lamps.length ? `<table>
        <thead><tr><th>Lampe</th><th>Rôle</th><th>Réel</th><th>Cible</th><th></th></tr></thead>
        <tbody>${e.lamps.map((l) => this._lampRow(l, st.on)).join("")}</tbody></table>` : `<div class="empty small">Aucune lampe confirmée.</div>`}</div>

      <div class="two">
        <div>
          <h3 class="section">Capteurs</h3>
          <div class="card flat">${e.sensors.length ? e.sensors.map((s) => `
            <div class="line clickable" data-do="more-info" data-entity="${esc(s.entity_id)}">
              <ha-icon icon="${s.kind === "presence" ? "mdi:motion-sensor" : "mdi:brightness-5"}"></ha-icon>
              <span class="grow">${esc(s.name)}<small>${esc(s.entity_id)}</small></span>
              <b class="${["unavailable", "unknown", "absent"].includes(s.state) ? "bad" : ""}">${esc(s.state)}${s.unit ? ` ${esc(s.unit)}` : ""}</b>
              <small class="muted">${ago(s.changed)}</small>
            </div>`).join("") : `<div class="empty small">Aucun capteur de présence ou de luminosité.</div>`}</div>
          <h3 class="section">Dernières commandes</h3>
          <div class="card flat scroll" data-scroll="cmd">${e.commands.length ? e.commands.map((c) => `
            <div class="line mono ${c.error ? "bad" : ""}">
              <span class="time">${hms(c.at)}</span>
              <span class="grow">${{ turn_off: "éteindre", turn_on: "allumer", "cover.open_cover": "ouvrir", "cover.close_cover": "fermer", "cover.stop_cover": "arrêter", "cover.set_cover_position": "positionner" }[c.service] || esc(c.service)} <b>${esc(c.entity_id)}</b>${this._cmdDetails(c)}${c.error ? ` · refusé : ${esc(c.error)}` : ""}</span>
            </div>`).join("") : `<div class="empty small">Aucune commande depuis le démarrage.</div>`}</div>
        </div>
        <div>
          <h3 class="section">Journal des décisions<button class="link" data-do="clear">Effacer</button></h3>
          <div class="card flat scroll tall" data-scroll="journal">${e.journal.length ? e.journal.map((j) => `
            <div class="line k-${esc(j.kind)}">
              <span class="time">${hms(j.at)}${j.sim ? `<small>sim. ${esc(j.sim)}</small>` : ""}</span>
              <ha-icon icon="${KIND_ICONS[j.kind] || "mdi:circle-small"}"></ha-icon>
              <span class="grow">${esc(j.text)}</span>
            </div>`).join("") : `<div class="empty small">Rien pour l'instant.</div>`}</div>
        </div>
      </div>
      <p class="hint">Actualisé toutes les 2 secondes. Le journal est gardé 48 h, même après un redémarrage (sous-onglet Historique) ; les commandes repartent de zéro.</p>`;
  }

  _fact(icon, title, value, detail, tone) {
    return `<div class="fact ${tone}"><ha-icon icon="${icon}"></ha-icon><div><div class="f-title">${title}</div><div class="f-value">${esc(value)}</div><div class="f-detail">${esc(detail)}</div></div></div>`;
  }

  _lampRow(l, roomOn) {
    const real = l.state === "on"
      ? `${l.brightness_pct ?? "?"} %${l.kelvin ? ` · ${l.kelvin} K` : ""}${l.effect ? ` · ${esc(l.effect)}` : ""}`
      : esc(l.state === "off" ? "éteinte" : l.state);
    const target = !roomOn || !l.target_pct ? "éteinte" : `${l.target_pct} %${l.target_kelvin ? ` · ${l.target_kelvin} K` : ""}`;
    const bad = ["unavailable", "unknown", "absent"].includes(l.state);
    const gap = !bad && roomOn && l.target_pct && l.state === "on" && l.brightness_pct != null && Math.abs(l.brightness_pct - l.target_pct) > 3;
    const offGap = !bad && ((roomOn && l.target_pct && l.state !== "on") || ((!roomOn || !l.target_pct) && l.state === "on"));
    const sw = (k) => (k ? `<i class="sw" style="background:${kelvinToHex(k)}"></i>` : "");
    return `<tr class="${bad ? "bad" : gap || offGap ? "gap" : ""}">
      <td class="clickable" data-do="more-info" data-entity="${esc(l.entity_id)}">${esc(l.name)}<small>${esc(l.entity_id)}</small></td>
      <td>${esc(ROLES[l.role] || l.role || "—")}</td>
      <td>${l.state === "on" ? sw(l.kelvin) : ""}${real}</td>
      <td>${roomOn && l.target_pct ? sw(l.target_kelvin) : ""}${target}</td>
      <td class="flag">${bad ? "Indisponible" : gap || offGap ? "Écart" : "OK"}</td>
    </tr>`;
  }

  _cmdDetails(c) {
    const bits = [];
    if (c.brightness != null) bits.push(`${Math.round(c.brightness / 2.55)} %`);
    if (c.color_temp_kelvin) bits.push(`${c.color_temp_kelvin} K`);
    if (c.rgb_color) bits.push(`RVB ${c.rgb_color.join(",")}`);
    if (c.effect) bits.push(`effet ${esc(c.effect)}`);
    if (c.position != null) bits.push(`${c.position} %`);
    if (c.transition != null) bits.push(`transition ${c.transition} s`);
    return bits.length ? ` · ${bits.join(" · ")}` : "";
  }
}

const STYLES = `
  :host { display: block; }
  .wrap { max-width: 1100px; margin: 0 auto; padding: 16px; }
  :host([area]) .wrap { max-width: none; padding: 0; }
  .card { border: none; border-radius: 20px; }
  .card.flat { padding: 8px 12px; }
  .empty { padding: 40px; text-align: center; color: var(--secondary-text-color); }
  .empty.small { padding: 14px; font-size: 13px; }
  .small { font-size: 12px; }
  .findings ul { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 8px; }
  .finding { display: flex; gap: 12px; align-items: flex-start; padding: 10px 12px; border-radius: 14px; background: var(--av-soft); }
  .finding ha-icon { flex: none; --mdc-icon-size: 20px; color: var(--secondary-text-color); }
  .finding.bug ha-icon { color: var(--avantium-danger, #ef5350); }
  .finding.attention ha-icon { color: var(--avantium-warning, #ffb74d); }
  .finding span { display: flex; flex-direction: column; gap: 2px; }
  .finding small { color: var(--secondary-text-color); }
  .findings { margin-bottom: 16px; }
  .toolbar { display: flex; flex-wrap: wrap; gap: 12px; align-items: center; justify-content: space-between; margin-bottom: 16px; }
  .chips, .tools { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; }
  .chip { display: inline-flex; align-items: center; gap: 6px; height: 34px; padding: 0 14px; border: none; border-radius: 17px; background: var(--secondary-background-color, #262a33); color: var(--primary-text-color); font: inherit; font-size: 13px; cursor: pointer; }
  .chip.active { background: color-mix(in srgb, var(--av-accent) 20%, transparent); color: var(--av-accent); }
  .chip ha-icon, .sim ha-icon { --mdc-icon-size: 16px; }
  .sim { display: inline-flex; align-items: center; gap: 6px; color: var(--avantium-accent, #ffb74d); font-size: 13px; }
  .hero { display: flex; gap: 16px; align-items: flex-start; background: color-mix(in srgb, var(--c) 10%, var(--card-background-color)); }
  .hero-icon { width: 52px; height: 52px; border-radius: 50%; flex: none; display: flex; align-items: center; justify-content: center; background: color-mix(in srgb, var(--c) 25%, transparent); color: var(--c); }
  .eyebrow { font-size: 12px; color: var(--secondary-text-color); text-transform: uppercase; letter-spacing: .06em; }
  .reason { font-size: 20px; margin: 4px 0 10px; }
  .pills { display: flex; flex-wrap: wrap; gap: 6px; }
  .pill { padding: 3px 10px; border-radius: 12px; background: rgba(255,255,255,.07); font-size: 12px; }
  .pill.on { background: color-mix(in srgb, var(--avantium-accent, #ffb74d) 20%, transparent); color: var(--avantium-light, #ffcc80); }
  .pill.auto { background: color-mix(in srgb, var(--avantium-ok, #66bb6a) 18%, transparent); color: var(--avantium-ok-text, #81c784); }
  .pill.warn { background: color-mix(in srgb, var(--avantium-warning, #ff9800) 18%, transparent); color: var(--avantium-warning, #ffb74d); }
  .section { display: flex; align-items: center; gap: 10px; font-size: 13px; font-weight: 500; text-transform: uppercase; letter-spacing: .06em; color: var(--secondary-text-color); margin: 22px 0 10px; }
  .section::after { content: ""; flex: 1; height: 1px; background: var(--divider-color); }
  .section .link { order: 2; border: none; background: none; color: var(--av-accent); font: inherit; font-size: 12px; text-transform: none; letter-spacing: 0; cursor: pointer; }
  .grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(230px, 1fr)); gap: 10px; }
  .fact { display: flex; gap: 12px; padding: 14px; border-radius: 16px; background: var(--card-background-color); }
  .fact > ha-icon { color: var(--secondary-text-color); margin-top: 2px; }
  .fact.ok > ha-icon { color: var(--avantium-ok-text, #81c784); } .fact.warn > ha-icon { color: var(--avantium-warning, #ffb74d); } .fact.bad > ha-icon { color: var(--avantium-danger, #ef5350); } .fact.info > ha-icon { color: var(--avantium-night, #7986cb); }
  .f-title { font-size: 12px; color: var(--secondary-text-color); }
  .f-value { font-size: 15px; margin: 2px 0; }
  .f-detail { font-size: 12px; color: var(--secondary-text-color); }
  table { width: 100%; border-collapse: collapse; font-size: 13px; }
  th { text-align: left; font-weight: 500; color: var(--secondary-text-color); font-size: 12px; padding: 8px 6px; }
  td { padding: 8px 6px; border-top: 1px solid rgba(255,255,255,.05); vertical-align: middle; }
  td small, .line small { display: block; color: var(--secondary-text-color); font-size: 11px; }
  tr.gap .flag { color: var(--avantium-accent, #ffb74d); } tr.bad .flag, tr.bad td { color: var(--avantium-danger, #ef5350); } .flag { color: var(--avantium-ok-text, #81c784); font-size: 12px; }
  .sw { display: inline-block; width: 10px; height: 10px; border-radius: 50%; margin-right: 6px; vertical-align: middle; }
  .two { display: grid; grid-template-columns: 1fr 1fr; gap: 16px; }
  @media (max-width: 800px) { .two { grid-template-columns: 1fr; } }
  .line { display: flex; align-items: center; gap: 10px; padding: 7px 2px; border-top: 1px solid rgba(255,255,255,.05); font-size: 13px; }
  .line:first-child { border-top: none; }
  .line ha-icon { --mdc-icon-size: 18px; color: var(--secondary-text-color); flex: none; }
  .line .grow { flex: 1; min-width: 0; overflow-wrap: anywhere; }
  .line .time { font-variant-numeric: tabular-nums; color: var(--secondary-text-color); font-size: 12px; width: 62px; flex: none; }
  .line.mono { font-size: 12px; }
  .line b.bad, .line.bad { color: var(--avantium-danger, #ef5350); }
  .k-power ha-icon { color: var(--avantium-light, #ffcc80); } .k-covers ha-icon { color: var(--avantium-covers, #64b5f6); } .k-mode ha-icon { color: var(--avantium-ok-text, #81c784); } .k-phase ha-icon { color: var(--avantium-night, #7986cb); }
  .scroll { max-height: 260px; overflow: auto; }
  .scroll.tall { max-height: 560px; }
  .clickable { cursor: pointer; }
  .hint { color: var(--secondary-text-color); font-size: 12px; text-align: center; margin-top: 16px; }
`;

if (!customElements.get("avantium-tab-diagnostic")) customElements.define("avantium-tab-diagnostic", AvantiumTabDiagnostic);
