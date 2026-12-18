/** Configuration of the "Pièces" tab: equipment and roles, search, command actions, labelling assistant. Methods mixed into AvantiumTabRooms. */
const V = new URL(import.meta.url).search;
const { copyText, cardStyles, kelvinToHex, kelvinGradient, roomStore, cardYaml, loadPlan, planState, roomGlow, MODULE, REFRESH_MS, esc, CMD_ACTIONS, GESTURE_NAMES, gestureName, KIND_ORDER, KIND_ICONS, KIND_HELP, CONFIDENCE, VALIDATION, STEPS, DAYS, SLOTS, DAY_NAMES, slotTime, hhmm, untilText, toSlots, toRanges, PALETTE, formatPref } = await import(`./rooms-shared.js${V}`);

const { helpText, closeOnBackdrop } = await import(`../components/theme.js${V}`);
const { batteryIcon, airValue, AIR_ICONS, AIR_NAMES } = await import(`../cards/avantium-cards.js${V}`);
const CMD_LABELS = Object.fromEntries(CMD_ACTIONS);
const CMD_GROUPS = [
  ["Lumière", ["none", "toggle", "on", "off", "brighter_5", "dimmer_5", "brighter", "dimmer"]],
  ["Pièce", ["ambiance_next", "naturel", "sleep", "auto", "reevaluate"]],
  ["Volets", ["covers_toggle", "covers_open", "covers_close"]],
  ["Moustiquaires", ["screens_toggle", "screens_open", "screens_close"]],
  ["Maison", ["house_toggle", "house_absent", "house_present", "all_off"]],
];
// Any action missing from the groups above still shows up, at the end.
{ const grouped = new Set(CMD_GROUPS.flatMap(([, ids]) => ids)); const rest = CMD_ACTIONS.map(([id]) => id).filter((id) => !grouped.has(id)); if (rest.length) CMD_GROUPS.push(["Autres", rest]); }
const AIR_ORDER = ["co2", "voc", "hcho", "pm25", "humidity", "temperature"];
const COMFORT_NAMES = { comfort_humidity_min: "Humidité mini", comfort_humidity_max: "Humidité maxi", comfort_temperature_min: "Température mini", comfort_temperature_max: "Température maxi" };
const BATT_KINDS = [["pile", "mdi:battery-outline", "Pile", "à remplacer"], ["batterie", "mdi:battery-charging-outline", "Batterie", "à recharger"], ["ignore", "mdi:eye-off-outline", "Ignorer", "jamais signalé"]];
const BATT_STATUS = { ok: "Bon niveau", bas: "Faible", vide: "Presque vide", charge: "En charge", inconnu: "Niveau inconnu" };
const daysAgo = (iso) => {
  const days = Math.floor((Date.now() - new Date(iso)) / 86_400_000);
  return days < 1 ? "aujourd'hui" : days < 2 ? "hier" : days < 60 ? `il y a ${days} jours` : `il y a ${Math.round(days / 30)} mois`;
};

export class ConfigMethods {
  _renderConfigList() {
    const d = this._data;
    const managed = d.rooms.filter((r) => r.managed);
    const candidates = d.rooms.filter((r) => r.status === "candidate");
    const others = d.rooms.filter((r) => r.status === "autre");
    const stat = (value, label, tone = "") => `<div class="stat ${tone}"><b>${value}</b><span>${label}</span></div>`;
    return `
      <div class="card hero">
        <div class="hero-icon"><ha-icon icon="mdi:home-lightbulb-outline"></ha-icon></div>
        <div class="hero-text">
          <h2>Pièces</h2>
          <p class="subtitle">Avantium s'appuie sur les pièces de Home Assistant. Il repère les équipements de chaque pièce et vous propose un rôle pour chacun ; rien n'est utilisé tant que vous ne l'avez pas confirmé.</p>
        </div>
        <button class="btn primary" data-do="assistant"><ha-icon icon="mdi:auto-fix"></ha-icon>Assistant de configuration</button>
      </div>
      <div class="stats">
        ${stat(d.stats.managed, "pièces gérées")}
        ${stat(d.stats.validated, "validées", "ok")}
        ${stat(d.stats.pending, "équipements à confirmer", d.stats.pending ? "warn" : "")}
        ${stat(d.stats.candidates, "pièces proposées")}
      </div>
      ${d.missing_labels ? `<div class="banner-labels"><ha-icon icon="mdi:label-multiple-outline"></ha-icon><div><b>${d.missing_labels} étiquette${d.missing_labels > 1 ? "s" : ""} Avantium à créer</b><span>Elles servent à dire à Avantium quelle pièce il gère et quel rôle joue chaque équipement. Vous les retrouverez dans Paramètres › Étiquettes.</span></div><button class="btn" data-do="create-labels">Créer les étiquettes</button></div>` : ""}
      ${this._notice()}
      <h3 class="section">Pièces gérées <span>${managed.length}</span></h3>
      ${managed.length ? `<div class="rooms">${managed.map((r) => this._roomCard(r)).join("")}</div>` : `<div class="empty">Aucune pièce gérée pour l'instant. Lancez l'assistant ou ajoutez une pièce proposée ci-dessous.</div>`}
      ${candidates.length ? `<h3 class="section">Pièces proposées <span>${candidates.length}</span></h3><p class="section-help">Ces pièces ont des lampes : Avantium peut les prendre en charge.</p><div class="rooms">${candidates.map((r) => this._roomCard(r)).join("")}</div>` : ""}
      ${others.length ? `<details class="others"><summary>Autres pièces (${others.length}) : rien d'utile à Avantium pour l'instant</summary><div class="other-list">${others.map((r) => `<span>${esc(r.name)}</span>`).join("")}</div></details>` : ""}`;
  }

  _roomCard(r) {
    const counts = KIND_ORDER.filter((k) => r.counts[k]).map((k) => `<span class="count" title="${esc(this._data.kinds[k])}"><ha-icon icon="${KIND_ICONS[k]}"></ha-icon>${r.counts[k]}</span>`).join("");
    const lights = r.equipment.filter((e) => e.kind === "light" && !e.excluded).length;
    if (!r.managed) {
      return `<div class="room candidate">
        <div class="room-head"><h4>${esc(r.name)}</h4>${this._chip(["Proposée", "muted"])}</div>
        <p class="muted small">${lights} lampe${lights > 1 ? "s" : ""} trouvée${lights > 1 ? "s" : ""}, ${r.equipment.length} équipement${r.equipment.length > 1 ? "s" : ""} au total</p>
        <div class="room-actions"><button class="btn primary" data-do="manage" data-area="${esc(r.area_id)}">Ajouter à Avantium</button><button class="btn ghost" data-do="open" data-area="${esc(r.area_id)}">Voir</button></div>
      </div>`;
    }
    const blocking = r.checks.find((c) => c.level === "bloquant");
    return `<div class="room" data-do="open" data-area="${esc(r.area_id)}" role="button" tabindex="0">
      <div class="room-head"><h4>${esc(r.name)}</h4>${r.bedroom ? this._chip(["Chambre", "info"]) : ""}${this._chip(VALIDATION[r.validation])}</div>
      <div class="counts">${counts || `<span class="muted small">Aucun équipement confirmé</span>`}</div>
      ${blocking ? `<p class="small warn-text"><ha-icon icon="mdi:alert-circle-outline"></ha-icon>${esc(blocking.text)}</p>` : r.pending && r.validation === "validee" ? `<p class="small muted"><ha-icon icon="mdi:new-box"></ha-icon>${r.pending} nouveauté${r.pending > 1 ? "s" : ""} à trier</p>` : r.pending ? `<p class="small warn-text"><ha-icon icon="mdi:help-circle-outline"></ha-icon>${r.pending} équipement${r.pending > 1 ? "s" : ""} à confirmer</p>` : `<p class="small ok-text"><ha-icon icon="mdi:check-circle-outline"></ha-icon>Équipements confirmés</p>`}
      <span class="open">Ouvrir ›</span>
    </div>`;
  }

  _renderConfig(r, byKind, unknown, blocking) {
    return `
      ${this._notice()}
      <div class="layout">
        <div class="main">
          ${this._addCard(r)}
          ${KIND_ORDER.map((k) => this._kindCard(k, byKind[k]) + (k === "light" && r.managed ? this._whiteRangeCard(r, this._active(r, "light")) : "")).join("")}
          ${unknown.length ? this._kindCard(null, unknown, true) : ""}
          ${this._airCard(r)}
          ${this._batteryCard(r)}
        </div>
        <aside>
          ${r.engine_entities?.length ? `<div class="card ha-entities">
            <h2>Dans Home Assistant</h2>
            <p class="subtitle">Les entités qu'Avantium a créées pour cette pièce, à utiliser dans vos tableaux de bord et automatisations.</p>
            ${r.engine_entities.map((id) => { const st = this._hass.states[id]; return `<div class="ha-ent"><ha-icon icon="${id.startsWith("light.") ? "mdi:lightbulb-group" : id.startsWith("select.") ? "mdi:palette" : "mdi:robot-outline"}"></ha-icon><span><b>${esc(st?.attributes.friendly_name || id)}</b><small>${esc(id)}</small></span>${this._infoBtn(id)}</div>`; }).join("")}
            ${r.device_id ? `<button class="btn wide" data-do="navigate" data-path="/config/devices/device/${esc(r.device_id)}"><ha-icon icon="mdi:open-in-new"></ha-icon>Ouvrir l'appareil de la pièce</button>` : ""}
          </div>` : ""}
          <div class="card">
            <h2>Avant activation</h2>
            <p class="subtitle">Ce qu'Avantium vérifie avant de pouvoir piloter la pièce.</p>
            <ul class="checks">${r.checks.map((c) => `<li class="${c.level}"><ha-icon icon="${c.level === "bloquant" ? "mdi:close-circle" : c.level === "ok" ? "mdi:check-circle" : "mdi:alert-circle-outline"}"></ha-icon><span>${esc(c.text)}</span></li>`).join("")}</ul>
            ${r.managed ? `<button class="btn primary wide" data-do="validate" data-area="${esc(r.area_id)}" ${blocking ? "disabled" : ""}>${r.validation === "validee" ? "Valider à nouveau" : "Valider la pièce"}</button><p class="hint">${blocking ? "Corrigez d'abord le point bloquant." : "Valider mémorise les équipements confirmés de la pièce. Si l'un d'eux disparaît ou change de rôle, la pièce repasse « à revalider ». Les nouveautés trouvées ensuite ne changent rien."}</p>` : `<p class="hint">Ajoutez la pièce à Avantium pour pouvoir la valider.</p>`}
          </div>
          <div class="card">
            <h2>Comment Avantium a trouvé</h2>
            <ul class="how">
              <li><b>La pièce</b> dit où se trouve l'équipement (pièce de l'entité ou de son appareil).</li>
              <li><b>Le type</b> dit ce qu'il sait faire (lampe, capteur, volet…).</li>
              <li><b>L'étiquette</b> dit son rôle. Sans étiquette, Avantium propose un rôle d'après le nom et le type, avec un niveau de confiance.</li>
            </ul>
          </div>
        </aside>
      </div>`;
  }

  /** Config: devices of the room on cells or battery, watched in silence. */
  _batteryCard(r) {
    const items = r.batteries || [];
    const house = this._data.battery_threshold ?? 20;
    const alerts = items.filter((i) => i.alert).length;
    const head = alerts ? `<span class="batt-count ${r.battery_alert?.level || ""}">${esc(r.battery_alert.text)}</span>`
      : items.length ? `<span class="muted small">${items.length} appareil${items.length > 1 ? "s" : ""} · tout va bien</span>` : "";
    const thresholds = [10, 15, 20, 25, 30, 40];
    return `<div class="card batt-card">
      <div class="kind-head"><ha-icon icon="mdi:battery-heart-variant"></ha-icon><h2>Piles et batteries</h2>${head}</div>
      <p class="subtitle">${helpText("Avantium surveille en silence les appareils de la pièce qui annoncent leur batterie, sans rien à étiqueter. Rien ne s'affiche ailleurs tant que tout va bien ; dès qu'une pile est à changer ou une batterie à recharger, une petite pastille apparaît sur la pièce (fiche, cartes, plan), puis disparaît d'elle-même. Aucune notification n'est envoyée.")}</p>
      ${items.length ? `<div class="batt-list">${items.map((i) => this._batteryRow(i, house)).join("")}</div>`
        : `<p class="empty small">Aucun appareil à pile ou à batterie dans cette pièce. Dès qu'un appareil rangé ici annonce son niveau de batterie dans Home Assistant, il apparaîtra.</p>`}
      <div class="batt-foot">
        <label class="batt-house"><span><b>Seuil d'alerte de la maison</b><small>${helpText("Commun à toutes les pièces. Un appareil est signalé à ce niveau ou en dessous. Chaque appareil peut avoir le sien. Sous 5 %, la pastille passe au rouge.")}</small></span>
          <select data-do="batt-house-threshold">${thresholds.map((t) => `<option value="${t}" ${t === house ? "selected" : ""}>${t} %</option>`).join("")}${thresholds.includes(house) ? "" : `<option value="${house}" selected>${house} %</option>`}</select></label>
      </div>
    </div>`;
  }

  /** Config: the room's air sensors, found by themselves, each one changeable. */
  _airCard(r) {
    const air = r.air || { sensors: [], none: [], comfort: [] };
    // Every air sensor of the house is sent once; the room's own come first.
    const all = this._data?.air_candidates || {};
    const candidates = Object.fromEntries(Object.entries(all).map(([m, list]) => [m, list.map((c) => ({ ...c, here: c.area_id === r.area_id }))]));
    const by = Object.fromEntries(air.sensors.map((s) => [s.metric, s]));
    const metrics = AIR_ORDER.filter((m) => by[m] || candidates[m]?.length || air.none.includes(m));
    const sum = air.summary;
    const head = sum ? `<span class="air-count ${sum.level}">${esc(sum.text)}</span>` : "";
    const row = (m) => {
      const s = by[m];
      const cands = candidates[m] || [];
      const here = cands.filter((c) => c.here), elsewhere = cands.filter((c) => !c.here);
      const opt = (c) => `<option value="${esc(c.entity_id)}" ${s && !s.auto && s.entity_id === c.entity_id ? "selected" : ""}>${esc(c.name)}</option>`;
      const autoName = s && s.auto ? s.name : here[0]?.name;
      const select = `<select data-do="air-sensor" data-metric="${m}" title="Capteur utilisé pour cette mesure">
        <option value="" ${(!s || s.auto) && !air.none.includes(m) ? "selected" : ""}>Automatique${autoName ? ` (${esc(autoName)})` : " : aucun dans la pièce"}</option>
        ${here.length ? `<optgroup label="Dans la pièce">${here.map(opt).join("")}</optgroup>` : ""}
        ${elsewhere.length ? `<optgroup label="Ailleurs dans la maison">${elsewhere.map(opt).join("")}</optgroup>` : ""}
        <option value="none" ${air.none.includes(m) ? "selected" : ""}>Ne pas suivre cette mesure</option></select>`;
      const issue = sum?.issues.find((i) => i.metric === m);
      return `<div class="air-eq ${s?.level || "off"}">
        <span class="air-ic ${s?.level || "off"}"><ha-icon icon="${AIR_ICONS[m]}"></ha-icon></span>
        <div class="air-name"><b>${esc(AIR_NAMES[m])}</b><small>${esc(issue ? issue.advice : !s ? "Non suivie" : s.level == null ? "Ne répond pas en ce moment" : s.index ? "Indice COV (0 à 500)" : "Dans les recommandations")}</small></div>
        <b class="air-v ${s?.level || ""}">${s ? esc(airValue(this._hass, s)) : ""}</b>
        ${select}
      </div>`;
    };
    const comfort = air.comfort?.length ? `<div class="pref-toggle toggle-row air-sync"><div class="tr-text"><label class="tr-title" for="air-sync">Recopier les seuils sur l'écran du capteur</label>
        <small>${helpText(`Le capteur a ses propres réglages de confort (${air.comfort.map((c) => COMFORT_NAMES[c.key] || c.key).join(", ")}). Avantium y écrit ses seuils orange d'humidité et de température, et les remet à jour quand vous les changez dans Général : l'écran du capteur affiche alors les mêmes alertes qu'Avantium.`)}</small></div>
        <label class="toggle"><input type="checkbox" id="air-sync" data-do="air-sync" ${air.sync ? "checked" : ""}></label></div>` : "";
    return `<div class="card air-card">
      <div class="kind-head"><ha-icon icon="mdi:air-filter"></ha-icon><h2>Qualité de l'air</h2>${head}</div>
      <p class="subtitle">${helpText("Avantium repère tout seul les capteurs de la pièce : CO₂, COV, formaldéhyde, particules fines, humidité et température. Une pastille discrète s'affiche sur la pièce, avec la température et l'humidité en vert tant que tout va bien ; elle passe en orange ou en rouge dès qu'une mesure sort des recommandations. Les seuils se règlent pour toute la maison dans Général › Qualité de l'air.")}</p>
      ${metrics.length ? `<div class="air-list">${metrics.map(row).join("")}</div>`
        : `<p class="empty small">Aucun capteur de qualité de l'air, d'humidité ou de température dans cette pièce. Dès qu'un capteur rangé ici apparaît dans Home Assistant, il est pris en compte.</p>`}
      ${comfort}
    </div>`;
  }

  _batteryRow(i, house) {
    const level = i.level != null ? i.level : null;
    const tone = i.kind === "ignore" ? "muted" : i.status;
    const gauge = level != null
      ? `<span class="batt-gauge ${tone}" title="${esc(BATT_STATUS[i.status])}"><i style="width:${Math.max(4, level)}%"></i></span><b class="batt-val ${tone}">${level} %</b>`
      : `<b class="batt-val ${tone}">${esc(BATT_STATUS[i.status])}</b>`;
    const facts = [
      i.acked ? `${i.kind === "batterie" ? "Rechargée" : "Changée"} : en attente du nouveau niveau` : "",
      i.replaced_at && !i.acked ? `${i.kind === "batterie" ? "Rechargée" : "Changée"} ${daysAgo(i.replaced_at)}` : "",
      !i.available ? "Ne répond pas en ce moment" : "",
      i.kind_auto && i.kind !== "pile" ? `Type deviné : ${i.kind_reason.charAt(0).toLowerCase()}${i.kind_reason.slice(1)}` : "",
    ].filter(Boolean).join(" · ");
    const th = [null, 10, 15, 20, 25, 30, 40];
    return `<div class="batt-eq ${i.alert ? "alert" : ""} ${i.kind === "ignore" ? "ignored" : ""}">
      <div class="batt-top">
        <span class="batt-ic ${tone}"><ha-icon icon="${i.kind === "ignore" ? "mdi:battery-off-outline" : i.status === "charge" ? "mdi:battery-charging" : i.alert ? batteryIcon(i) : "mdi:battery-high"}"></ha-icon></span>
        <div class="batt-name"><b>${esc(i.name)}</b><small>${esc([i.model, i.ref].filter(Boolean).join(" · ")) || "&nbsp;"}</small></div>
        <div class="batt-level">${gauge}</div>
      </div>
      <div class="batt-ctrl">
        <div class="seg batt-seg">${BATT_KINDS.map(([k, icon, label, hint]) => `<button class="${i.kind === k ? "active" : ""}" data-do="batt-kind" data-id="${esc(i.id)}" data-value="${k}" title="${label} : ${hint}"><ha-icon icon="${icon}"></ha-icon>${label}</button>`).join("")}</div>
        <input class="batt-ref" type="text" maxlength="40" data-do="batt-ref" data-id="${esc(i.id)}" value="${esc(i.ref_auto ? "" : i.ref)}" placeholder="${esc(i.ref_auto ? i.ref : "Référence (ex. CR2032)")}" title="Référence de la pile, pour savoir laquelle acheter">
        <select data-do="batt-threshold" data-id="${esc(i.id)}" title="Seuil d'alerte de cet appareil">${th.map((t) => `<option value="${t ?? ""}" ${(t ?? null) === (i.threshold_own ?? null) ? "selected" : ""}>${t == null ? `Alerte : maison (${house} %)` : `Alerte : ${t} %`}</option>`).join("")}</select>
        ${i.kind !== "ignore" ? `<button class="btn ghost small-btn" data-do="batt-done" data-id="${esc(i.id)}" title="Note la date et cache la pastille jusqu'au prochain niveau annoncé"><ha-icon icon="mdi:check"></ha-icon>${i.kind === "batterie" ? "Rechargée" : "Pile changée"}</button>` : ""}
        ${i.device_id ? `<button class="icon-btn" data-do="navigate" data-path="/config/devices/device/${esc(i.device_id)}" title="Ouvrir l'appareil dans Home Assistant"><ha-icon icon="mdi:open-in-new"></ha-icon></button>` : ""}
      </div>
      ${facts ? `<p class="batt-facts">${esc(facts)}</p>` : ""}
    </div>`;
  }

  /** Config: add equipment, from the suggestions or from any room of the house. */
  _addCard(r) {
    const pending = this._pending(r).length;
    return `<div class="card add-eq">
      <h2>Ajouter un équipement</h2>
      <p class="subtitle">Cherchez une entité par son nom ou son identifiant, dans toute la maison. Si elle est rangée dans une autre pièce, Avantium la déplace ici en lui donnant son rôle.</p>
      <div class="search-box"><ha-icon icon="mdi:magnify"></ha-icon><input type="search" data-do="eq-search" placeholder="Ex. volet, cover.volet_bureau…" value="${esc(this._search)}" autocomplete="off"></div>
      <div class="search-results">${this._searchResults()}</div>
      ${pending ? `<div class="add-foot"><span class="muted small">${pending} suggestion${pending > 1 ? "s" : ""} à confirmer dans cette pièce.</span><button class="btn ghost small-btn" data-do="room-assistant"><ha-icon icon="mdi:auto-fix"></ha-icon>Les passer en revue</button></div>` : ""}
    </div>`;
  }

  /** Effective room of an entity: its own, else its device's. */
  _areaOf(entityId) {
    const ent = this._hass.entities?.[entityId];
    if (!ent) return null;
    return ent.area_id || (ent.device_id && this._hass.devices?.[ent.device_id]?.area_id) || null;
  }

  _guessRole(entityId) {
    const known = this._data.rooms.flatMap((x) => x.equipment).find((e) => e.entity_id === entityId);
    if (known?.role) return known.role;
    const domain = entityId.split(".")[0];
    const st = this._hass.states[entityId];
    if (domain === "cover") return "cover";
    if (domain === "lock") return "lock";
    if (domain === "binary_sensor" && ["door", "window", "opening", "garage_door"].includes(st?.attributes.device_class)) return "opening";
    if (domain === "binary_sensor") return "presence";
    if (domain === "sensor" && st?.attributes.device_class === "illuminance") return "illuminance";
    if (domain === "event" || domain === "sensor") return "command";
    return "ambient";
  }

  _searchResults() {
    const q = this._search.trim().toLowerCase();
    if (q.length < 2) return "";
    const area = this._view.area;
    const domains = new Set(["light", "switch", "binary_sensor", "sensor", "cover", "event", "lock"]);
    const hits = Object.keys(this._hass.states)
      .filter((id) => domains.has(id.split(".")[0]))
      .map((id) => ({ id, name: this._hass.states[id].attributes.friendly_name || id }))
      .filter((e) => e.id.toLowerCase().includes(q) || e.name.toLowerCase().includes(q))
      .slice(0, 12);
    if (!hits.length) return `<p class="muted small">Aucune entité ne correspond.</p>`;
    const room = this._room(area);
    return hits.map((e) => {
      const where = this._areaOf(e.id);
      const whereName = where ? this._hass.areas?.[where]?.name || where : null;
      const eq = room?.equipment.find((x) => x.entity_id === e.id);
      const confirmed = eq && eq.source === "etiquette" && !eq.excluded;
      const role = this._searchRoles[e.id] || this._guessRole(e.id);
      const opts = this._data.roles.map((x) => `<option value="${x.key}" ${x.key === role ? "selected" : ""}>${esc(x.name)}</option>`).join("");
      const placeChip = where === area ? this._chip(["Dans cette pièce", "ok"]) : whereName ? this._chip([`Dans ${whereName}`, "warn"]) : this._chip(["Sans pièce", "warn"]);
      return `<div class="hit">
        <div class="eq-name"><div><div>${esc(e.name)}</div><div class="eid">${esc(e.id)}</div></div></div>
        ${placeChip}
        ${confirmed ? this._chip([this._roleName(eq.role), "label"]) : `<select class="sel" data-do="search-role" data-entity="${esc(e.id)}" aria-label="Rôle">${opts}</select>
        <button class="btn primary small-btn" data-do="assign-entity" data-entity="${esc(e.id)}">${where === area ? "Ajouter" : "Déplacer ici et ajouter"}</button>`}
      </div>`;
    }).join("");
  }

  _infoBtn(entityId) {
    return `<button class="icon-btn info" title="Ouvrir dans Home Assistant" data-do="more-info" data-entity="${esc(entityId)}"><ha-icon icon="mdi:open-in-new"></ha-icon></button>`;
  }

  _kindCard(kind, list, isUnknown = false) {
    const title = kind ? this._data.kinds[kind] : "Autres équipements";
    const help = kind ? KIND_HELP[kind] : "Avantium n'a pas su deviner leur rôle : choisissez-en un, ou excluez-les.";
    const active = list.filter((e) => e.source === "etiquette" && !e.excluded);
    const others = list.filter((e) => !(e.source === "etiquette" && !e.excluded));
    const key = kind || "unknown";
    const open = this._openKinds.has(key);
    const shown = open ? [...active, ...others] : active;
    const empty = kind === "presence" ? "Aucun capteur de présence confirmé. Sans lui, l'allumage et l'extinction resteront manuels." : "Rien de confirmé dans cette famille.";
    if (isUnknown && !open) {
      return `<div class="kind-foot more-equipment"><button class="btn ghost small-btn" data-do="toggle-kind" data-kind="unknown"><ha-icon icon="mdi:magnify"></ha-icon>Voir ${list.length} équipement${list.length > 1 ? "s" : ""} sans rôle deviné</button></div>`;
    }
    const searchBtn = others.length
      ? `<button class="btn ghost small-btn" data-do="toggle-kind" data-kind="${key}"><ha-icon icon="${open ? "mdi:chevron-up" : "mdi:magnify"}"></ha-icon>${open ? "Masquer les suggestions" : `Voir ${others.length} autre${others.length > 1 ? "s" : ""} trouvé${others.length > 1 ? "s" : ""}`}</button>`
      : "";
    return `<div class="card kind">
      <div class="kind-head"><ha-icon icon="${kind ? KIND_ICONS[kind] : "mdi:help-box-outline"}"></ha-icon><h2>${title}</h2><span class="muted small">${active.length} actif${active.length > 1 ? "s" : ""}</span></div>
      <p class="subtitle">${help}</p>
      ${shown.length ? `<div class="eq-list">${shown.map((eq) => this._eqRow(eq)).join("")}</div>` : `<p class="empty small">${empty}</p>`}
      ${searchBtn ? `<div class="kind-foot">${searchBtn}</div>` : ""}
    </div>`;
  }

  _eqRow(eq) {
    const id = `<div class="eq-name"><span class="dot ${eq.available ? "" : "off"}" title="${eq.available ? "Disponible" : "Indisponible"}"></span><div><div>${esc(eq.name)}</div><div class="eid">${esc(eq.entity_id)}</div></div></div>`;
    if (eq.excluded) {
      return `<div class="eq excluded">${id}<div class="muted small">Exclu : jamais piloté par Avantium</div><div></div><div class="eq-actions">${this._infoBtn(eq.entity_id)}<button class="btn ghost" data-do="restore" data-entity="${esc(eq.entity_id)}">Réintégrer</button></div></div>`;
    }
    if (eq.source === "etiquette") {
      const cmd = eq.kind === "command" && eq.entity_id.startsWith("event.") && this._view.area
        ? `<button class="btn ghost cmd-btn" data-do="cmd-actions" data-entity="${esc(eq.entity_id)}" title="Choisir ce que fait chaque geste"><ha-icon icon="mdi:gesture-tap-button"></ha-icon>Actions</button>` : "";
      return `<div class="eq">${id}${this._roleSelect(eq, "role", eq.role, false)}<div class="caps">${this._caps(eq)}</div><div class="eq-actions">${cmd}${this._chip(["Étiquette", "label"], `title="Rôle donné par l'étiquette Avantium"`)}${this._infoBtn(eq.entity_id)}<button class="icon-btn" title="Exclure" data-do="exclude" data-entity="${esc(eq.entity_id)}"><ha-icon icon="mdi:cancel"></ha-icon></button></div></div>`;
    }
    const [conf, tone] = CONFIDENCE[eq.confidence];
    return `<div class="eq proposed">${id}
      ${this._roleSelect(eq, "choice-role", this._choice(eq.entity_id).role, !eq.role)}
      <div class="caps">${this._caps(eq)}<div class="reason">${this._chip([conf, tone])} ${esc(eq.reason)}</div></div>
      <div class="eq-actions">${this._infoBtn(eq.entity_id)}<button class="btn primary" data-do="accept-row" data-entity="${esc(eq.entity_id)}">Ajouter</button><button class="btn ghost" data-do="exclude" data-entity="${esc(eq.entity_id)}">Exclure</button></div>
    </div>`;
  }

  _roleName(key) {
    return this._data.roles.find((r) => r.key === key)?.name ?? key;
  }

  _rolesOf(kind) {
    // A shutter can become a mosquito screen and back: same family in the list.
    const family = (k) => (k === "screen" ? "cover" : k);
    return this._data.roles.filter((r) => !kind || family(r.kind) === family(kind));
  }

  _pending(room) {
    return room.equipment.filter((e) => e.source !== "etiquette" && !e.excluded);
  }

  _choice(entityId) {
    if (!this._choices[entityId]) {
      const eq = this._data.rooms.flatMap((r) => r.equipment).find((e) => e.entity_id === entityId);
      this._choices[entityId] = { role: eq?.role || "", include: eq?.confidence === "sur" || eq?.confidence === "a_verifier" };
    }
    return this._choices[entityId];
  }

  _confirmEquipment() {
    const only = this._view.area;
    const managed = this._data.rooms.filter((r) => (only ? r.area_id === only : r.managed));
    const assignments = [];
    for (const room of managed) {
      for (const eq of this._pending(room)) {
        const choice = this._choice(eq.entity_id);
        if (choice.include && choice.role) assignments.push({ entity_id: eq.entity_id, role: choice.role });
      }
    }
    const next = () => (only ? this._go({ name: "room", area: only }) : this._go({ ...this._view, step: 3 }));
    if (!assignments.length) return next();
    this._act({ action: "apply_labels", assignments }, `${assignments.length} équipement${assignments.length > 1 ? "s" : ""} étiqueté${assignments.length > 1 ? "s" : ""}`).then(next);
  }

  _roleSelect(eq, action, value, allowEmpty) {
    const roles = eq.kind ? this._rolesOf(eq.kind) : this._rolesOf();
    const opts = roles.map((r) => `<option value="${r.key}" ${r.key === value ? "selected" : ""}>${esc(r.name)}</option>`).join("");
    return `<select class="sel" data-do="${action}" data-entity="${esc(eq.entity_id)}" aria-label="Rôle de ${esc(eq.name)}">${allowEmpty ? `<option value="" ${value ? "" : "selected"}>— Choisir un rôle —</option>` : ""}${opts}</select>`;
  }

  _caps(eq) {
    return eq.capabilities.map((c) => `<span class="cap ${/Pas de blanc|seule|Marche/.test(c) && eq.kind === "light" ? "cap-warn" : ""}">${esc(c)}</span>`).join("");
  }

  _chip([label, tone], extra = "") {
    return `<span class="chip ${tone}" ${extra}>${esc(label)}</span>`;
  }

  /** Popup with the card YAML, selected and ready to copy by hand. */
  // ----- physical controls: one action per gesture, with a learning mode
  _openCmd(entityId) {
    const root = this.shadowRoot;
    root.querySelector("dialog.cmd-pop")?.remove();
    const dlg = document.createElement("dialog");
    dlg.className = "cmd-pop";
    this._cmd = { entity_id: entityId, area: this._view.area, opened: Date.now() };
    closeOnBackdrop(dlg, () => dlg.close());
    dlg.addEventListener("click", (ev) => {
      if (ev.target === dlg) return; // backdrop: see closeOnBackdrop above
      const b = ev.target.closest("[data-cmd]");
      if (!b) return;
      if (b.dataset.cmd === "close") dlg.close();
      if (b.dataset.cmd === "defaults") this._saveCmd({});
    });
    dlg.addEventListener("change", (ev) => {
      const sel = ev.target.closest("select[data-gesture]");
      if (!sel) return;
      const mapping = { ...(this._cmdData()?.mapping || {}), [sel.dataset.gesture]: sel.value };
      this._saveCmd(mapping);
    });
    dlg.addEventListener("close", () => {
      clearInterval(this._cmdTimer);
      this._cmd = null;
      dlg.remove();
      this._render();
    });
    root.appendChild(dlg);
    this._fillCmd();
    dlg.showModal();
    // Learning mode: follow the gestures received while the popup is open.
    this._cmdTimer = setInterval(() => this._load(true), 1000);
  }

  _cmdData() {
    const r = this._data?.rooms.find((x) => x.area_id === this._cmd?.area);
    return r?.engine?.controls?.[this._cmd?.entity_id] || null;
  }

  async _saveCmd(mapping) {
    try {
      this._data = await this._hass.callWS({ type: "avantium/module/update", module: MODULE, changes: { action: "set_command", area_id: this._cmd.area, entity_id: this._cmd.entity_id, mapping } });
      this._store?.set(this._data);
      this._cmdNote = "Enregistré";
    } catch (err) {
      this._cmdNote = err.message || String(err);
    }
    this._fillCmd();
  }

  /** Fills the popup. Built once, then patched in place: the learning mode
   *  refreshes every second, and rebuilding the HTML closed an open list. */
  _fillCmd() {
    const dlg = this.shadowRoot.querySelector("dialog.cmd-pop");
    if (!dlg || !this._cmd) return;
    const ctl = this._cmdData();
    const st = this._hass.states[this._cmd.entity_id];
    const name = st?.attributes.friendly_name || this._cmd.entity_id;
    const last = ctl?.last;
    const fresh = last && Date.parse(last.at) > this._cmd.opened - 1000 && Date.now() - Date.parse(last.at) < 8000;
    const mapping = ctl?.mapping || {};
    const gestures = Object.keys(mapping);
    const bedroom = !!this._data?.rooms.find((x) => x.area_id === this._cmd.area)?.bedroom;
    const key = `${this._cmd.entity_id}|${bedroom}|${gestures.join(",")}`;
    if (dlg.dataset.key !== key) {
      dlg.dataset.key = key;
      dlg.innerHTML = `
      <div class="cmd-head"><ha-icon icon="mdi:gesture-tap-button"></ha-icon>
        <div><div class="cmd-title">${esc(name)}</div><div class="hint">Choisissez ce que fait chaque geste dans la pièce.${bedroom ? "" : " Le Sommeil n'est proposé que dans une chambre (Profil chambre)."}</div></div></div>
      <div class="learn"><ha-icon></ha-icon><span></span></div>
      ${gestures.length ? `<div class="gestures">${gestures.map((g) => `
        <div class="gesture" data-g="${esc(g)}">
          <div><b>${esc(gestureName(g))}</b><span class="eid">${esc(g)}</span></div>
          <select data-gesture="${esc(g)}" aria-label="Action pour ${esc(gestureName(g))}">${CMD_GROUPS.map(([label, ids]) => `<optgroup label="${esc(label)}">${ids.filter((id) => bedroom || id !== "sleep").map((id) => `<option value="${id}">${esc(CMD_LABELS[id] || id)}</option>`).join("")}</optgroup>`).join("")}</select>
        </div>`).join("")}</div>`
        : `<div class="empty">Cette commande n'annonce aucun geste. Appuyez dessus une fois : il apparaîtra ici.</div>`}
      <div class="yaml-actions"><span class="hint cmd-note"></span><button class="small-btn" data-cmd="defaults"><ha-icon icon="mdi:restore"></ha-icon>Par défaut</button><button class="small-btn" data-cmd="close">Fermer</button></div>`;
    }
    const learn = dlg.querySelector(".learn");
    learn.classList.toggle("hit", !!fresh);
    learn.querySelector("ha-icon").setAttribute("icon", fresh ? "mdi:check-circle" : "mdi:radar");
    learn.querySelector("span").innerHTML = fresh ? `Reçu : <b>${esc(gestureName(last.type))}</b>` : "Appuyez sur la commande : le geste reçu s'allume ci-dessous.";
    const active = this.shadowRoot.activeElement;
    dlg.querySelectorAll(".gesture").forEach((row) => {
      const g = row.dataset.g;
      row.classList.toggle("hit", !!fresh && last.type === g);
      const sel = row.querySelector("select");
      // Never touch the list the user is choosing in.
      if (sel !== active && sel.value !== (mapping[g] || "none")) sel.value = mapping[g] || "none";
    });
    const note = dlg.querySelector(".cmd-note");
    if (this._cmdNote) {
      note.textContent = this._cmdNote;
      this._cmdNote = "";
      clearTimeout(this._cmdNoteTimer);
      this._cmdNoteTimer = setTimeout(() => { note.textContent = ""; }, 2500);
    }
  }

  // ----- assistant
  _renderAssistant() {
    const step = this._view.step ?? 0;
    const body = [this._stepLabels, this._stepRooms, this._stepEquipment, this._stepSummary][step].call(this);
    if (this._view.area) {
      return `<a class="back" data-do="back-room">‹ Retour à la pièce</a>${body}`;
    }
    return `
      <a class="back" data-do="${this._view.area ? "back-room" : "back"}">‹ ${this._view.area ? "Retour à la pièce" : "Quitter l'assistant"}</a>
      <div class="card">
        <h2>Assistant de configuration</h2>
        <p class="subtitle">Quatre étapes pour dire à Avantium quelles pièces gérer et avec quels équipements. Tout reste modifiable ensuite.</p>
        <ol class="stepper">${STEPS.map((s, i) => `<li class="${i < step ? "done" : i === step ? "current" : ""}" ${i < step ? `data-do="step" data-step="${i}"` : ""}><span>${i < step ? "✓" : i + 1}</span>${s}</li>`).join("")}</ol>
      </div>
      ${body}`;
  }

  _nav(prev, next, nextLabel = "Continuer", nextAction = "step") {
    return `<div class="wizard-nav">${prev !== null ? `<button class="btn ghost" data-do="step" data-step="${prev}">Retour</button>` : "<span></span>"}<button class="btn primary" data-do="${nextAction}" ${next !== null ? `data-step="${next}"` : ""}>${nextLabel}</button></div>`;
  }

  _stepLabels() {
    const d = this._data;
    return `<div class="card">
      <h2>1. Les étiquettes Avantium</h2>
      <p class="subtitle">Avantium utilise des étiquettes Home Assistant standard. Une étiquette sur une pièce dit qu'elle est gérée ; une étiquette sur un équipement dit son rôle. Les étiquettes déjà présentes sont réutilisées.</p>
      <div class="labels">${d.labels.map((l) => `<div class="label-row"><span class="label-pill" style="--lc: var(--${l.color}-color, var(--primary-color))"><ha-icon icon="${l.icon}"></ha-icon>${esc(l.name)}</span><span class="muted small">${esc(l.description)}</span>${l.exists ? this._chip(["Présente", "ok"]) : this._chip(["À créer", "warn"])}</div>`).join("")}</div>
      ${d.missing_labels ? `<div class="wizard-nav"><span></span><button class="btn primary" data-do="create-labels">Créer les ${d.missing_labels} étiquettes et continuer</button></div>` : this._nav(null, 1)}
    </div>`;
  }

  _stepRooms() {
    const rooms = this._data.rooms;
    const row = (r) => {
      const lights = r.equipment.filter((e) => e.kind === "light" && !e.excluded).length;
      return `<div class="pick ${r.managed ? "on" : ""}">
        <label class="pick-main"><input type="checkbox" data-do="pick-area" data-area="${esc(r.area_id)}" ${r.managed ? "checked" : ""}>
        <div class="pick-text"><b>${esc(r.name)}</b><span class="muted small">${lights} lampe${lights > 1 ? "s" : ""} · ${r.equipment.length} équipement${r.equipment.length > 1 ? "s" : ""}${r.status === "candidate" && !r.managed ? " · proposée" : ""}</span></div></label>
        ${r.managed ? `<label class="toggle small-toggle" title="Profil chambre : sommeil et réveil naturel"><input type="checkbox" data-do="bedroom" data-area="${esc(r.area_id)}" ${r.bedroom ? "checked" : ""}><span>Chambre</span></label>` : ""}
      </div>`;
    };
    const useful = rooms.filter((r) => r.status !== "autre");
    const others = rooms.filter((r) => r.status === "autre");
    return `<div class="card">
      <h2>2. Les pièces à gérer</h2>
      <p class="subtitle">Cochez les pièces qu'Avantium doit prendre en charge. Activez « Chambre » pour les pièces où l'on dort : elles auront le sommeil et le réveil naturel.</p>
      <div class="picks">${useful.map(row).join("") || `<p class="empty">Aucune pièce avec des lampes. Placez vos lampes dans des pièces Home Assistant.</p>`}</div>
      ${others.length ? `<details class="others"><summary>Pièces sans lampe (${others.length})</summary><div class="picks">${others.map(row).join("")}</div></details>` : ""}
      ${this._nav(0, 2)}
    </div>`;
  }

  _stepEquipment() {
    const only = this._view.area;
    const managed = this._data.rooms.filter((r) => (only ? r.area_id === only : r.managed));
    const sections = managed.map((r) => {
      const pending = this._pending(r);
      const done = r.equipment.filter((e) => e.source === "etiquette" && !e.excluded).length;
      return `<div class="wiz-room"><div class="kind-head"><h3>${esc(r.name)}</h3><span class="muted small">${done} déjà confirmé${done > 1 ? "s" : ""}${pending.length ? ` · ${pending.length} proposé${pending.length > 1 ? "s" : ""}` : ""}</span>
          ${pending.length > 1 ? `<span class="spacer"></span><button class="btn ghost small-btn" data-do="check-all" data-area="${esc(r.area_id)}">Tout cocher</button><button class="btn ghost small-btn" data-do="uncheck-all" data-area="${esc(r.area_id)}">Tout décocher</button>` : ""}</div>
        ${pending.length ? pending.map((eq) => {
          const c = this._choice(eq.entity_id);
          const [conf, tone] = CONFIDENCE[eq.confidence];
          return `<div class="wiz-eq ${c.include ? "" : "skipped"}">
            <label class="check"><input type="checkbox" data-do="choice-include" data-entity="${esc(eq.entity_id)}" ${c.include ? "checked" : ""}></label>
            <div class="eq-name"><div><div>${esc(eq.name)}</div><div class="eid">${esc(eq.entity_id)}</div></div></div>
            ${this._roleSelect(eq, "choice-role", c.role, !eq.role)}
            <div class="reason">${this._chip([conf, tone])} ${esc(eq.reason)}</div>
          </div>`;
        }).join("") : `<p class="muted small">Rien de nouveau à confirmer.</p>`}
      </div>`;
    });
    return `<div class="card">
      <h2>${only ? `Équipements proposés · ${esc(managed[0]?.name || "")}` : "3. Les équipements"}</h2>
      <p class="subtitle">${only ? "Cochez seulement ceux qu'Avantium doit utiliser. « Tout décocher » permet de repartir de zéro pour n'en confirmer qu'un. " : ""}Pour chaque pièce, Avantium propose un rôle. Les propositions « À préciser » sont décochées : cochez-les si l'équipement doit servir. Ce qui reste décoché n'est pas modifié.</p>
      ${sections.join("") || `<p class="empty">Aucune pièce cochée à l'étape précédente.</p>`}
      ${only ? `<div class="wizard-nav"><button class="btn ghost" data-do="back-room">Retour à la pièce</button><button class="btn primary" data-do="confirm-equipment">Appliquer les étiquettes</button></div>` : this._nav(1, null, "Appliquer les étiquettes", "confirm-equipment")}
    </div>`;
  }

  _stepSummary() {
    const managed = this._data.rooms.filter((r) => r.managed);
    return `<div class="card">
      <h2>4. Vérification</h2>
      <p class="subtitle">Le bilan de chaque pièce. Validez celles qui sont prêtes ; vous pourrez ajuster les autres depuis leur fiche.</p>
      ${managed.map((r) => {
        const blocking = r.checks.some((c) => c.level === "bloquant");
        return `<div class="summary">
          <div class="summary-head"><h3>${esc(r.name)}</h3>${r.bedroom ? this._chip(["Chambre", "info"]) : ""}${this._chip(VALIDATION[r.validation])}
            <span class="spacer"></span><button class="btn ghost" data-do="open" data-area="${esc(r.area_id)}">Ouvrir la fiche</button>
            <button class="btn primary" data-do="validate" data-area="${esc(r.area_id)}" ${blocking || r.validation === "validee" ? "disabled" : ""}>${r.validation === "validee" ? "Validée" : "Valider"}</button></div>
          <ul class="checks">${r.checks.map((c) => `<li class="${c.level}"><ha-icon icon="${c.level === "bloquant" ? "mdi:close-circle" : c.level === "ok" ? "mdi:check-circle" : "mdi:alert-circle-outline"}"></ha-icon><span>${esc(c.text)}</span></li>`).join("")}</ul>
        </div>`;
      }).join("") || `<p class="empty">Aucune pièce gérée.</p>`}
      ${this._nav(2, null, "Terminer", "finish")}
    </div>`;
  }
}
