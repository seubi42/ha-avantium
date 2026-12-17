/**
 * Plan tab (administrators): draw the house once, shown by the plan card.
 *
 * Tools: Sélection (move, resize, edit), Mur (chained clicks), Pièce (drag a
 * rectangle, or click the corners of any shape), Fenêtre and Porte (click on a
 * wall). Grid snapping (Alt: free), undo/redo, full screen, import/export.
 * Rooms are linked to Home Assistant areas, windows to a shutter, doors to a
 * contact sensor: on the card they are indicators only.
 */
const V = new URL(import.meta.url).search;
const { cardStyles } = await import(`../components/theme.js${V}`);
const { planSvg, openingEnds, setPlanData } = await import(`../cards/avantium-plan.js${V}`);

const esc = (v) => String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const uid = (p) => `${p}_${Math.random().toString(36).slice(2, 8)}`;
const clone = (o) => JSON.parse(JSON.stringify(o));
const TOOLS = [
  ["select", "mdi:cursor-default-outline", "Sélection"],
  ["wall", "mdi:wall", "Mur"],
  ["room", "mdi:vector-square", "Pièce"],
  ["window", "mdi:window-closed-variant", "Fenêtre"],
  ["door", "mdi:door", "Porte"],
  ["light", "mdi:lightbulb-outline", "Lampe"],
];
const HELP = {
  select: "Cliquez un élément pour le régler ; glissez-le pour le déplacer, ses poignées pour le déformer. Suppr pour l'effacer.",
  wall: "Cliquez le début puis chaque angle : les murs s'enchaînent. Échap ou double-clic pour arrêter.",
  room: "Glissez pour un rectangle, ou cliquez chaque coin puis le premier pour fermer. Reliez ensuite la pièce à une pièce Home Assistant.",
  window: "Cliquez sur un mur pour y poser une fenêtre, puis choisissez son volet.",
  light: "Cliquez dans une pièce pour y poser une lampe, puis choisissez-la : la pièce s'éclairera depuis cet endroit. Simple témoin, la pièce reste ce qu'on touche.",
  door: "Cliquez sur un mur pour y poser une porte, puis choisissez son capteur d'ouverture (facultatif).",
};

/** Is a point inside a polygon (ray casting). */
const pointIn = ([px, py], pts) => {
  let ok = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const [xi, yi] = pts[i], [xj, yj] = pts[j];
    if ((yi > py) !== (yj > py) && px < ((xj - xi) * (py - yi)) / (yj - yi || 1e-9) + xi) ok = !ok;
  }
  return ok;
};

/** Closest point of segment ab to p, with its distance. */
const project = (px, py, ax, ay, bx, by) => {
  const dx = bx - ax, dy = by - ay;
  const len2 = dx * dx + dy * dy || 1;
  const t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / len2));
  const x = ax + t * dx, y = ay + t * dy;
  return { x, y, d: Math.hypot(px - x, py - y), angle: (Math.atan2(dy, dx) * 180) / Math.PI };
};

class AvantiumTabPlan extends HTMLElement {
  constructor() {
    super();
    this.attachShadow({ mode: "open" });
    this._tool = "select";
    this._sel = null;
    this._undo = [];
    this._redo = [];
    this._draft = null; // wall chain or room corners being drawn
    this._fs = false;
    this.shadowRoot.addEventListener("click", (ev) => this._onClick(ev));
    this.shadowRoot.addEventListener("change", (ev) => this._onChange(ev));
    this._onKey = (ev) => this._key(ev);
  }

  set hass(hass) {
    const first = !this._hass;
    this._hass = hass;
    if (first) this._load();
  }

  connectedCallback() {
    window.addEventListener("keydown", this._onKey);
  }

  disconnectedCallback() {
    window.removeEventListener("keydown", this._onKey);
  }

  async _load() {
    try {
      const d = await this._hass.callWS({ type: "avantium/module/get", module: "plan" });
      this._take(d);
    } catch (err) {
      this._error = err.message || String(err);
      this._renderAll();
    }
  }

  _take(d) {
    this._areas = d.areas;
    this._doc = clone(d.plan);
    this._fi = 0;
    this._saved = JSON.stringify(d.plan);
    this._undo = [];
    this._redo = [];
    this._sel = null;
    this._draft = null;
    setPlanData(d);
    this._renderAll();
  }

  /** The floor being drawn (the plan holds one or more floors). */
  get _plan() {
    return this._doc?.floors[this._fi] || null;
  }

  get _dirty() {
    return this._doc && JSON.stringify(this._doc) !== this._saved;
  }

  // ------------------------------------------------------------- history
  _commit(fn) {
    this._undo.push(JSON.stringify(this._doc));
    if (this._undo.length > 100) this._undo.shift();
    this._redo = [];
    fn();
    this._renderAll();
  }

  _history(back) {
    const from = back ? this._undo : this._redo;
    const to = back ? this._redo : this._undo;
    if (!from.length) return;
    to.push(JSON.stringify(this._doc));
    this._doc = JSON.parse(from.pop());
    this._fi = Math.min(this._fi, this._doc.floors.length - 1);
    this._sel = null;
    this._renderAll();
  }

  // ------------------------------------------------------------- render
  _renderAll() {
    const p = this._plan;
    if (!p) {
      this.shadowRoot.innerHTML = `<style>${cardStyles}${STYLES}</style><div class="card msg">${esc(this._error || "Chargement…")}</div>`;
      return;
    }
    if (!this.shadowRoot.querySelector(".editor")) {
      this.shadowRoot.innerHTML = `<style>${cardStyles}${STYLES}</style>
        <div class="editor">
          <div class="toolbar"></div>
          <div class="body"><div class="stage"><svg class="canvas" xmlns="http://www.w3.org/2000/svg"></svg></div><aside class="side"></aside></div>
          <div class="toast"></div>
        </div>
        <dialog class="io"></dialog>`;
      this._svg = this.shadowRoot.querySelector("svg.canvas");
      this._svg.addEventListener("pointerdown", (ev) => this._down(ev));
      this._svg.addEventListener("pointermove", (ev) => this._move(ev));
      this._svg.addEventListener("pointerup", (ev) => this._up(ev));
      this._svg.addEventListener("dblclick", () => this._finishDraft());
      this._svg.addEventListener("contextmenu", (ev) => { ev.preventDefault(); this._finishDraft(); });
    }
    this.shadowRoot.querySelector(".editor").classList.toggle("fs", this._fs);
    this._renderToolbar();
    this._renderCanvas();
    this._renderSide();
  }

  _renderToolbar() {
    const floors = this._doc.floors;
    this.shadowRoot.querySelector(".toolbar").innerHTML = `
      <div class="seg floors">${floors.map((f, i) => `<button data-do="floor" data-index="${i}" class="${i === this._fi ? "active" : ""}">${esc(f.name)}</button>`).join("")}<button data-do="add-floor" title="Ajouter un étage ou un autre plan"><ha-icon icon="mdi:plus"></ha-icon></button></div>
      <div class="seg">${TOOLS.map(([k, icon, label]) => `<button data-do="tool" data-tool="${k}" class="${this._tool === k ? "active" : ""}" title="${label}"><ha-icon icon="${icon}"></ha-icon><span>${label}</span></button>`).join("")}</div>
      <span class="grow"></span>
      <button class="icon-btn" data-do="undo" ${this._undo.length ? "" : "disabled"} title="Annuler (Ctrl+Z)"><ha-icon icon="mdi:undo"></ha-icon></button>
      <button class="icon-btn" data-do="redo" ${this._redo.length ? "" : "disabled"} title="Rétablir (Ctrl+Y)"><ha-icon icon="mdi:redo"></ha-icon></button>
      <button class="pill-btn" data-do="import"><ha-icon icon="mdi:import"></ha-icon>Importer</button>
      <button class="pill-btn" data-do="export"><ha-icon icon="mdi:export"></ha-icon>Exporter</button>
      <button class="pill-btn" data-do="fs"><ha-icon icon="${this._fs ? "mdi:fullscreen-exit" : "mdi:fullscreen"}"></ha-icon>${this._fs ? "Réduire" : "Plein écran"}</button>
      <button class="pill-btn primary" data-do="save" ${this._dirty ? "" : "disabled"}><ha-icon icon="mdi:content-save-outline"></ha-icon>${this._dirty ? "Enregistrer" : "Enregistré"}</button>`;
  }

  _renderCanvas() {
    const p = this._plan;
    const areaNames = Object.fromEntries((this._areas || []).map((a) => [a.area_id, a.name]));
    const inner = planSvg(p, { hass: this._hass, editing: true, selected: this._sel, areaNames })
      .replace(/^<svg[^>]*>/, "").replace(/<\/svg>$/, "");
    const g = p.grid;
    let overlay = "";
    const handle = (x, y, key) => `<circle class="handle" data-handle="${key}" cx="${x}" cy="${y}" r="${Math.max(6, p.width / 120)}"/>`;
    const s = this._sel;
    if (s?.kind === "wall") {
      const w = p.walls.find((x) => x.id === s.id);
      if (w) overlay += handle(w.x1, w.y1, "1") + handle(w.x2, w.y2, "2");
    } else if (s?.kind === "room") {
      const r = p.rooms.find((x) => x.id === s.id);
      if (r) overlay += r.points.map(([x, y], i) => handle(x, y, String(i))).join("");
    } else if (s?.kind === "opening") {
      const o = p.openings.find((x) => x.id === s.id);
      if (o) { const [x1, y1, x2, y2] = openingEnds(o); overlay += handle(x1, y1, "a") + handle(x2, y2, "b"); }
    }
    const d = this._draft;
    if (d?.points?.length) {
      const pts = [...d.points, ...(d.cursor ? [d.cursor] : [])];
      if (d.kind === "wall") overlay += `<polyline class="draft" points="${pts.map((q) => q.join(",")).join(" ")}"/>`;
      else overlay += `<polygon class="draft room-draft" points="${pts.map((q) => q.join(",")).join(" ")}"/>` + handle(d.points[0][0], d.points[0][1], "first");
    }
    if (d?.rect) {
      const [x1, y1, x2, y2] = d.rect;
      overlay += `<rect class="draft room-draft" x="${Math.min(x1, x2)}" y="${Math.min(y1, y2)}" width="${Math.abs(x2 - x1)}" height="${Math.abs(y2 - y1)}"/>`;
    }
    if (this._hover && ["window", "door"].includes(this._tool)) overlay += `<circle class="snap" cx="${this._hover.x}" cy="${this._hover.y}" r="${Math.max(5, p.width / 150)}"/>`;
    this._svg.setAttribute("viewBox", `0 0 ${p.width} ${p.height}`);
    this._svg.dataset.tool = this._tool;
    this._svg.innerHTML = `<defs><pattern id="grid" width="${g}" height="${g}" patternUnits="userSpaceOnUse"><path d="M ${g} 0 L 0 0 0 ${g}" fill="none" stroke="rgba(255,255,255,.05)" stroke-width="1"/></pattern>
      <pattern id="grid5" width="${g * 5}" height="${g * 5}" patternUnits="userSpaceOnUse"><path d="M ${g * 5} 0 L 0 0 0 ${g * 5}" fill="none" stroke="rgba(255,255,255,.09)" stroke-width="1"/></pattern></defs>
      <rect width="${p.width}" height="${p.height}" fill="#12151b"/><rect width="${p.width}" height="${p.height}" fill="url(#grid)"/><rect width="${p.width}" height="${p.height}" fill="url(#grid5)"/>
      ${inner}<g class="overlay">${overlay}</g>`;
  }

  _renderSide() {
    const side = this.shadowRoot.querySelector(".side");
    const p = this._plan;
    const s = this._sel;
    let html = `<div class="help"><ha-icon icon="mdi:information-outline"></ha-icon>${HELP[this._tool]}</div>`;
    const areaOpts = (cur) => `<option value="">— Aucune —</option>${(this._areas || []).map((a) => `<option value="${esc(a.area_id)}" ${a.area_id === cur ? "selected" : ""}>${esc(a.name)}</option>`).join("")}${cur && !(this._areas || []).some((a) => a.area_id === cur) ? `<option value="${esc(cur)}" selected>${esc(cur)} (introuvable)</option>` : ""}`;
    if (s?.kind === "room") {
      const r = p.rooms.find((x) => x.id === s.id);
      if (r) html += `<h3>Pièce</h3>
        <label>Pièce Home Assistant<select data-prop="area_id">${areaOpts(r.area_id)}</select></label>
        ${r.area_id && !(this._areas || []).some((a) => a.area_id === r.area_id) ? `<p class="warn">Cette pièce n'existe pas dans Home Assistant.</p>` : ""}
        <label>Nom affiché<input data-prop="name" value="${esc(r.name || "")}" placeholder="Nom de la pièce HA"></label>
        <p class="muted">${r.points.length} coins. Glissez une poignée pour déplacer un coin.</p>
        <button class="pill-btn danger" data-do="delete"><ha-icon icon="mdi:delete-outline"></ha-icon>Supprimer la pièce</button>`;
    } else if (s?.kind === "opening") {
      const o = p.openings.find((x) => x.id === s.id);
      if (o) {
        const states = this._hass.states;
        const list = Object.keys(states).filter((id) => (o.type === "window" ? id.startsWith("cover.") : id.startsWith("binary_sensor.") && ["door", "window", "opening", "garage_door"].includes(states[id].attributes.device_class)));
        list.sort((a, b) => (states[a].attributes.friendly_name || a).localeCompare(states[b].attributes.friendly_name || b));
        html += `<h3>${o.type === "window" ? "Fenêtre" : "Porte"}</h3>
          <label>Type<select data-prop="type"><option value="window" ${o.type === "window" ? "selected" : ""}>Fenêtre</option><option value="door" ${o.type === "door" ? "selected" : ""}>Porte</option></select></label>
          <label>${o.type === "window" ? "Volet (témoin ouvert / fermé / %)" : "Capteur d'ouverture"}<select data-prop="entity"><option value="">— Aucun —</option>${list.map((id) => `<option value="${esc(id)}" ${id === o.entity ? "selected" : ""}>${esc(states[id].attributes.friendly_name || id)}</option>`).join("")}${o.entity && !states[o.entity] ? `<option value="${esc(o.entity)}" selected>${esc(o.entity)} (introuvable)</option>` : ""}</select></label>
          ${o.type === "window" ? (() => {
            const contacts = Object.keys(states).filter((id) => id.startsWith("binary_sensor.") && ["window", "opening", "door"].includes(states[id].attributes.device_class));
            contacts.sort((a, b) => (states[a].attributes.friendly_name || a).localeCompare(states[b].attributes.friendly_name || b));
            return `<label>Capteur d'ouverture de la fenêtre<select data-prop="sensor"><option value="">— Aucun —</option>${contacts.map((id) => `<option value="${esc(id)}" ${id === o.sensor ? "selected" : ""}>${esc(states[id].attributes.friendly_name || id)}</option>`).join("")}${o.sensor && !states[o.sensor] ? `<option value="${esc(o.sensor)}" selected>${esc(o.sensor)} (introuvable)</option>` : ""}</select></label>
          <p class="muted">Fenêtre ouverte : une petite icône rouge s'affiche à côté (juste après le pourcentage du volet).</p>`;
          })() : ""}
          <div class="row2"><label>Largeur<input type="number" data-prop="length" value="${o.length}" min="5" step="5"></label><label>Angle<input type="number" data-prop="angle" value="${o.angle}" step="90"></label></div>
          ${o.type === "door" ? `<label>Type de porte<select data-prop="door">${[["swing", "Battante (arc d'ouverture)"], ["sliding", "Coulissante"], ["open", "Ouverte (simple passage)"]].map(([v, t]) => `<option value="${v}" ${(o.door || "swing") === v ? "selected" : ""}>${t}</option>`).join("")}</select></label>
          ${o.door === "open" ? "" : `<label class="check"><input type="checkbox" data-prop="flip" ${o.flip ? "checked" : ""}>${o.door === "sliding" ? "Coulisse vers l'autre côté" : "Ouvre de l'autre côté"}</label>`}` : ""}
          ${o.type === "window" && o.entity?.startsWith("cover.") ? `<label class="check"><input type="checkbox" data-prop="label_flip" ${o.label_flip ? "checked" : ""}>Pourcentage de l'autre côté</label>
          <label>Distance du pourcentage<input type="number" data-prop="label_gap" value="${o.label_gap || 0}" min="-40" max="100" step="2"></label>` : ""}
          <button class="pill-btn danger" data-do="delete"><ha-icon icon="mdi:delete-outline"></ha-icon>Supprimer</button>`;
      }
    } else if (s?.kind === "light") {
      const l = (p.lights || []).find((x) => x.id === s.id);
      if (l) {
        const states = this._hass.states;
        const room = p.rooms.find((r) => r.points.length > 2 && pointIn([l.x, l.y], r.points));
        const ents = this._hass.entities || {};
        const devs = this._hass.devices || {};
        const areaOf = (id) => ents[id]?.area_id || devs[ents[id]?.device_id]?.area_id || "";
        const list = Object.keys(states).filter((id) => id.startsWith("light."));
        const rank = (id) => (room?.area_id && areaOf(id) === room.area_id ? 0 : 1);
        list.sort((a, b) => rank(a) - rank(b) || (states[a].attributes.friendly_name || a).localeCompare(states[b].attributes.friendly_name || b));
        html += `<h3>Lampe</h3>
          <label>Lampe Home Assistant<select data-prop="entity"><option value="">— Couleur de la pièce —</option>${list.map((id) => `<option value="${esc(id)}" ${id === l.entity ? "selected" : ""}>${rank(id) ? "" : "★ "}${esc(states[id].attributes.friendly_name || id)}</option>`).join("")}${l.entity && !states[l.entity] ? `<option value="${esc(l.entity)}" selected>${esc(l.entity)} (introuvable)</option>` : ""}</select></label>
          <p class="muted">${room ? `Dans ${esc(room.name || (this._areas || []).find((a) => a.area_id === room.area_id)?.name || "la pièce")}. ★ = lampes de cette pièce.` : "Hors de toute pièce : elle n'éclairera rien."} La lumière suit la couleur et l'intensité réelles de la lampe.</p>
          <button class="pill-btn danger" data-do="delete"><ha-icon icon="mdi:delete-outline"></ha-icon>Supprimer</button>`;
      }
    } else if (s?.kind === "wall") {
      const w = p.walls.find((x) => x.id === s.id);
      if (w) html += `<h3>Mur</h3><p class="muted">Longueur ${Math.round(Math.hypot(w.x2 - w.x1, w.y2 - w.y1))} unités. Glissez ses extrémités pour le modifier.</p>
        <button class="pill-btn danger" data-do="delete"><ha-icon icon="mdi:delete-outline"></ha-icon>Supprimer le mur</button>`;
    } else {
      const linked = p.rooms.filter((r) => r.area_id).length;
      html += `<h3>Étage</h3>
        <label>Nom<input data-floor-name value="${esc(p.name)}"></label>
        ${this._doc.floors.length > 1 ? `<button class="pill-btn danger" data-do="delete-floor"><ha-icon icon="mdi:delete-outline"></ha-icon>Supprimer cet étage</button>` : ""}
        <div class="row2"><label>Largeur<input type="number" data-plan="width" value="${p.width}" min="100" step="100"></label><label>Hauteur<input type="number" data-plan="height" value="${p.height}" min="100" step="100"></label></div>
        <label>Grille<input type="number" data-plan="grid" value="${p.grid}" min="5" step="5"></label>
        <p class="muted">${p.walls.length} murs · ${p.rooms.length} pièces (${linked} reliées) · ${p.openings.length} ouvertures · ${(p.lights || []).length} lampes</p>
        <p class="muted">Sur un tableau : carte <code>custom:avantium-plan-card</code>.</p>`;
    }
    side.innerHTML = html;
  }

  _toast(text) {
    const t = this.shadowRoot.querySelector(".toast");
    if (!t) return;
    t.textContent = text;
    t.classList.add("show");
    clearTimeout(this._toastTimer);
    this._toastTimer = setTimeout(() => t.classList.remove("show"), 2500);
  }

  // ------------------------------------------------------------ pointer
  _pt(ev) {
    const pt = this._svg.createSVGPoint();
    pt.x = ev.clientX; pt.y = ev.clientY;
    const m = pt.matrixTransform(this._svg.getScreenCTM().inverse());
    return [m.x, m.y];
  }

  _snap([x, y], ev) {
    if (ev?.altKey) return [Math.round(x), Math.round(y)];
    const g = this._plan.grid;
    return [Math.round(x / g) * g, Math.round(y / g) * g];
  }

  _nearestWall(x, y) {
    let best = null;
    for (const w of this._plan.walls) {
      const pr = project(x, y, w.x1, w.y1, w.x2, w.y2);
      if (!best || pr.d < best.d) best = { ...pr, wall: w };
    }
    return best && best.d <= Math.max(20, this._plan.grid * 1.5) ? best : null;
  }

  _down(ev) {
    if (ev.button !== 0) return;
    const raw = this._pt(ev);
    const pos = this._snap(raw, ev);
    const tool = this._tool;
    if (tool === "wall") {
      if (!this._draft) this._draft = { kind: "wall", points: [pos] };
      else {
        const last = this._draft.points[this._draft.points.length - 1];
        if (last[0] !== pos[0] || last[1] !== pos[1]) {
          this._commit(() => this._plan.walls.push({ id: uid("wall"), x1: last[0], y1: last[1], x2: pos[0], y2: pos[1] }));
          this._draft.points.push(pos);
        }
      }
      this._renderCanvas();
      return;
    }
    if (tool === "room") {
      const d = this._draft;
      if (d?.points?.length >= 3 && d.points[0][0] === pos[0] && d.points[0][1] === pos[1]) {
        this._finishDraft();
        return;
      }
      this._press = { pos, raw, moved: false };
      this._svg.setPointerCapture(ev.pointerId);
      return;
    }
    if (tool === "window" || tool === "door") {
      const near = this._nearestWall(raw[0], raw[1]);
      if (!near) { this._toast("Cliquez sur un mur."); return; }
      const g = this._plan.grid / 2;
      const o = { id: uid(tool), type: tool, x: Math.round(near.x / g) * g, y: Math.round(near.y / g) * g, length: tool === "window" ? 100 : 40, angle: Math.round(near.angle) };
      this._commit(() => this._plan.openings.push(o));
      this._sel = { kind: "opening", id: o.id };
      this._tool = "select";
      this._renderAll();
      return;
    }
    if (tool === "light") {
      const l = { id: uid("light"), x: pos[0], y: pos[1] };
      this._commit(() => { (this._plan.lights ||= []).push(l); });
      this._sel = { kind: "light", id: l.id };
      this._tool = "select";
      this._renderAll();
      return;
    }
    // Sélection
    const t = ev.target;
    const handle = t.closest?.("[data-handle]")?.dataset.handle;
    if (handle && this._sel) {
      this._drag = { mode: "handle", handle, start: pos, before: JSON.stringify(this._doc) };
    } else {
      const lamp = t.closest?.("[data-light]")?.dataset.light;
      const op = t.closest?.("[data-opening]")?.dataset.opening;
      const wall = t.closest?.("[data-wall]")?.dataset.wall;
      const room = t.closest?.("[data-room]")?.dataset.room;
      this._sel = lamp ? { kind: "light", id: lamp } : op ? { kind: "opening", id: op } : wall ? { kind: "wall", id: wall } : room ? { kind: "room", id: room } : null;
      this._drag = this._sel ? { mode: "move", start: pos, last: pos, before: JSON.stringify(this._doc) } : null;
      this._renderToolbar();
      this._renderSide();
      this._renderCanvas();
    }
    if (this._drag) this._svg.setPointerCapture(ev.pointerId);
  }

  _move(ev) {
    const raw = this._pt(ev);
    const pos = this._snap(raw, ev);
    if (this._tool === "wall" && this._draft) {
      this._draft.cursor = pos;
      this._renderCanvas();
      return;
    }
    if (this._tool === "room") {
      if (this._press) {
        const [x0, y0] = this._press.pos;
        if (Math.abs(pos[0] - x0) >= this._plan.grid || Math.abs(pos[1] - y0) >= this._plan.grid) this._press.moved = true;
        if (this._press.moved) { this._draft = { kind: "room", rect: [x0, y0, pos[0], pos[1]] }; this._renderCanvas(); }
      } else if (this._draft?.points) {
        this._draft.cursor = pos;
        this._renderCanvas();
      }
      return;
    }
    if (this._tool === "window" || this._tool === "door") {
      const near = this._nearestWall(raw[0], raw[1]);
      this._hover = near ? { x: near.x, y: near.y } : null;
      this._renderCanvas();
      return;
    }
    const d = this._drag;
    if (!d) return;
    const p = this._plan;
    const s = this._sel;
    if (d.mode === "move") {
      const dx = pos[0] - d.last[0], dy = pos[1] - d.last[1];
      if (!dx && !dy) return;
      d.last = pos;
      d.moved = true;
      if (s.kind === "wall") {
        const w = p.walls.find((x) => x.id === s.id);
        w.x1 += dx; w.x2 += dx; w.y1 += dy; w.y2 += dy;
      } else if (s.kind === "room") {
        const r = p.rooms.find((x) => x.id === s.id);
        r.points = r.points.map(([x, y]) => [x + dx, y + dy]);
      } else if (s.kind === "light") {
        const l = p.lights.find((x) => x.id === s.id);
        l.x += dx; l.y += dy;
      } else if (s.kind === "opening") {
        // An opening slides along the walls.
        const o = p.openings.find((x) => x.id === s.id);
        const near = this._nearestWall(raw[0], raw[1]);
        if (near) { const g = p.grid / 2; o.x = Math.round(near.x / g) * g; o.y = Math.round(near.y / g) * g; o.angle = Math.round(near.angle); }
      }
    } else if (d.mode === "handle") {
      d.moved = true;
      if (s.kind === "wall") {
        const w = p.walls.find((x) => x.id === s.id);
        if (d.handle === "1") { w.x1 = pos[0]; w.y1 = pos[1]; } else { w.x2 = pos[0]; w.y2 = pos[1]; }
      } else if (s.kind === "room") {
        const r = p.rooms.find((x) => x.id === s.id);
        r.points[Number(d.handle)] = pos;
      } else if (s.kind === "opening") {
        // Resize from one end, the other end stays.
        const o = p.openings.find((x) => x.id === s.id);
        const [x1, y1, x2, y2] = openingEnds(o);
        const [fx, fy] = d.handle === "a" ? [x2, y2] : [x1, y1];
        const ux = Math.cos((o.angle * Math.PI) / 180), uy = Math.sin((o.angle * Math.PI) / 180);
        const t = (raw[0] - fx) * ux + (raw[1] - fy) * uy;
        const g = p.grid / 2;
        const len = Math.max(10, Math.round(Math.abs(t) / g) * g);
        const sign = t < 0 ? -1 : 1;
        o.length = len;
        o.x = Math.round((fx + (sign * ux * len) / 2) * 10) / 10;
        o.y = Math.round((fy + (sign * uy * len) / 2) * 10) / 10;
      }
    }
    this._renderCanvas();
  }

  _up(ev) {
    if (this._tool === "room" && this._press) {
      const press = this._press;
      this._press = null;
      if (press.moved && this._draft?.rect) {
        const [x1, y1, x2, y2] = this._draft.rect;
        this._draft = null;
        if (x1 !== x2 && y1 !== y2) this._addRoom([[x1, y1], [x2, y1], [x2, y2], [x1, y2]]);
        else this._renderCanvas();
      } else {
        // A click: one more corner.
        if (!this._draft?.points) this._draft = { kind: "room", points: [] };
        this._draft.points.push(press.pos);
        this._renderCanvas();
      }
      return;
    }
    const d = this._drag;
    this._drag = null;
    if (d?.moved) {
      this._undo.push(d.before);
      this._redo = [];
      this._renderToolbar();
      this._renderSide();
    }
  }

  _addRoom(points) {
    // Guess the area: the HA area whose name is written nowhere yet is unknown,
    // so the new room starts unlinked and selected, ready to pick one.
    const room = { id: uid("room"), area_id: "", points };
    this._commit(() => this._plan.rooms.push(room));
    this._sel = { kind: "room", id: room.id };
    this._tool = "select";
    this._renderAll();
  }

  _finishDraft() {
    const d = this._draft;
    this._draft = null;
    if (d?.kind === "room" && d.points?.length >= 3) {
      this._addRoom(d.points);
      return;
    }
    this._renderCanvas();
  }

  _key(ev) {
    if (!this.isConnected || !this._plan) return;
    const typing = ["INPUT", "SELECT", "TEXTAREA"].includes(ev.composedPath()[0]?.tagName);
    if (ev.key === "Escape") {
      if (this._draft) { this._draft = null; this._renderCanvas(); }
      else if (this._sel) { this._sel = null; this._renderAll(); }
      else if (this._fs) { this._fs = false; this._renderAll(); }
      return;
    }
    if (typing) return;
    if (ev.key === "Enter" && this._draft) this._finishDraft();
    else if ((ev.key === "Delete" || ev.key === "Backspace") && this._sel) this._delete();
    else if ((ev.ctrlKey || ev.metaKey) && ev.key.toLowerCase() === "z") { ev.preventDefault(); this._history(!ev.shiftKey); }
    else if ((ev.ctrlKey || ev.metaKey) && ev.key.toLowerCase() === "y") { ev.preventDefault(); this._history(false); }
  }

  _delete() {
    const s = this._sel;
    if (!s) return;
    const key = { wall: "walls", room: "rooms", opening: "openings", light: "lights" }[s.kind];
    this._commit(() => { this._plan[key] = this._plan[key].filter((x) => x.id !== s.id); });
    this._sel = null;
    this._renderAll();
  }

  // ------------------------------------------------------------- actions
  async _onClick(ev) {
    const el = ev.target.closest("[data-do]");
    if (!el || el.disabled) return;
    switch (el.dataset.do) {
      case "tool":
        this._tool = el.dataset.tool;
        this._draft = null;
        this._hover = null;
        if (this._tool !== "select") this._sel = null;
        this._renderAll();
        break;
      case "floor":
        this._fi = Number(el.dataset.index);
        this._sel = null;
        this._draft = null;
        this._renderAll();
        break;
      case "add-floor": {
        const n = this._doc.floors.length;
        const base = this._plan;
        this._commit(() => this._doc.floors.push({ id: uid("floor"), name: n === 1 ? "Étage" : `Étage ${n}`, width: base.width, height: base.height, grid: base.grid, walls: [], rooms: [], openings: [], lights: [] }));
        this._fi = n;
        this._sel = null;
        this._renderAll();
        break;
      }
      case "delete-floor":
        if (this._doc.floors.length < 2 || !confirm(`Supprimer l'étage « ${this._plan.name} » et tout son dessin ?`)) break;
        this._commit(() => this._doc.floors.splice(this._fi, 1));
        this._fi = 0;
        this._renderAll();
        break;
      case "undo": this._history(true); break;
      case "redo": this._history(false); break;
      case "fs": this._fs = !this._fs; this._renderAll(); break;
      case "delete": this._delete(); break;
      case "save": await this._save(); break;
      case "import": this._openIo("import"); break;
      case "export": this._openIo("export"); break;
      case "io-close": this.shadowRoot.querySelector("dialog.io").close(); break;
      case "io-copy": {
        const ta = this.shadowRoot.querySelector("dialog.io textarea");
        ta.select();
        try { await navigator.clipboard.writeText(ta.value); } catch (_e) { document.execCommand?.("copy"); }
        this._toast("Copié.");
        break;
      }
      case "io-import": {
        const text = this.shadowRoot.querySelector("dialog.io textarea").value;
        try {
          const d = await this._hass.callWS({ type: "avantium/module/update", module: "plan", changes: { action: "import_plan", text } });
          this.shadowRoot.querySelector("dialog.io").close();
          this._take(d);
          this._toast("Plan importé et enregistré.");
        } catch (err) {
          this.shadowRoot.querySelector("dialog.io .err").textContent = err.message || String(err);
        }
        break;
      }
    }
  }

  _openIo(kind) {
    const dlg = this.shadowRoot.querySelector("dialog.io");
    const text = kind === "export" ? JSON.stringify(this._doc, null, 1) : "";
    dlg.innerHTML = `<div class="io-box">
      <h3>${kind === "export" ? "Exporter le plan" : "Importer un plan"}</h3>
      <p class="muted">${kind === "export" ? "Le plan en JSON (tous les étages) : gardez-le comme sauvegarde, ou recollez-le avec Importer." : "Collez un plan Avantium (YAML ou JSON, un ou plusieurs étages). Il remplace tout le plan actuel et il est enregistré aussitôt."}</p>
      <textarea spellcheck="false" ${kind === "export" ? "readonly" : ""}>${esc(text)}</textarea>
      <p class="err"></p>
      <div class="io-actions"><button class="pill-btn" data-do="io-close">Fermer</button>
      ${kind === "export" ? `<button class="pill-btn primary" data-do="io-copy"><ha-icon icon="mdi:content-copy"></ha-icon>Copier</button>` : `<button class="pill-btn primary" data-do="io-import"><ha-icon icon="mdi:import"></ha-icon>Importer</button>`}</div></div>`;
    dlg.showModal();
  }

  async _save() {
    try {
      const d = await this._hass.callWS({ type: "avantium/module/update", module: "plan", changes: { action: "set_plan", plan: this._doc } });
      this._saved = JSON.stringify(d.plan);
      this._doc = clone(d.plan);
      this._fi = Math.min(this._fi, this._doc.floors.length - 1);
      setPlanData(d);
      this._renderAll();
      this._toast("Plan enregistré.");
    } catch (err) {
      this._toast(err.message || String(err));
    }
  }

  _onChange(ev) {
    const el = ev.target;
    const p = this._plan;
    if (el.dataset.floorName !== undefined) {
      const name = el.value.trim();
      if (name) this._commit(() => { p.name = name; });
      return;
    }
    if (el.dataset.plan) {
      const v = Number(el.value);
      if (!Number.isFinite(v) || v <= 0) return;
      this._commit(() => { p[el.dataset.plan] = v; });
      return;
    }
    const prop = el.dataset.prop;
    const s = this._sel;
    if (!prop || !s) return;
    const item = (s.kind === "room" ? p.rooms : s.kind === "light" ? p.lights || [] : p.openings).find((x) => x.id === s.id);
    if (!item) return;
    this._commit(() => {
      let v = el.type === "checkbox" ? el.checked : el.value;
      if (["length", "angle", "label_gap"].includes(prop)) v = Number(v) || 0;
      if (v === "" || v === false || (prop === "label_gap" && v === 0) || (prop === "door" && v === "swing")) delete item[prop];
      else item[prop] = v;
      if (prop === "type") { delete item.entity; delete item.sensor; delete item.flip; delete item.label_flip; delete item.label_gap; delete item.door; }
      if (prop === "door" && v === "open") delete item.flip;
    });
  }
}

const STYLES = `
  select option, select optgroup { background-color: var(--card-background-color, #1c1f26); color: var(--primary-text-color, #e8eaed); }
  select option:checked { background-color: var(--primary-color, #03a9f4); color: #fff; }
  select option:disabled { color: var(--secondary-text-color, #9aa0a6); }
  :host { display: block; }
  .msg { text-align: center; color: var(--secondary-text-color); }
  .editor { display: flex; flex-direction: column; gap: 12px; }
  .editor.fs { position: fixed; inset: 0; z-index: 20; background: var(--primary-background-color, #111); padding: 14px; }
  .toolbar { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
  .grow { flex: 1; }
  .seg { display: inline-flex; gap: 4px; background: rgba(255,255,255,.04); border-radius: 999px; padding: 4px; }
  .seg button { all: unset; cursor: pointer; display: inline-flex; align-items: center; gap: 6px; padding: 7px 14px; border-radius: 999px; font-size: 13px; color: var(--secondary-text-color); }
  .seg button.active { background: color-mix(in srgb, var(--avantium-selection, #90caf9) 16%, transparent); color: var(--avantium-selection, #90caf9); }
  .seg ha-icon, .pill-btn ha-icon, .icon-btn ha-icon { --mdc-icon-size: 18px; }
  .pill-btn { all: unset; cursor: pointer; display: inline-flex; align-items: center; gap: 6px; padding: 8px 14px; border-radius: 999px; background: rgba(255,255,255,.06); font-size: 13px; }
  .pill-btn.primary { background: var(--av-accent, #ffb547); color: var(--av-on-accent, #1b1407); font-weight: 600; }
  .pill-btn.danger { color: var(--avantium-danger-text, #ef9a9a); margin-top: 8px; }
  .pill-btn[disabled], .icon-btn[disabled] { opacity: .4; cursor: default; }
  .icon-btn { all: unset; cursor: pointer; width: 36px; height: 36px; border-radius: 50%; display: grid; place-items: center; background: rgba(255,255,255,.06); }
  .body { display: grid; grid-template-columns: minmax(0, 1fr) 280px; gap: 12px; min-height: 0; }
  .editor.fs .body { flex: 1; }
  .stage { background: #12151b; border-radius: 18px; overflow: hidden; display: flex; align-items: center; justify-content: center; }
  .editor:not(.fs) .stage { height: 72vh; }
  .editor.fs .stage { height: 100%; }
  svg.canvas { width: 100%; height: 100%; touch-action: none; user-select: none; font-family: var(--paper-font-body1_-_font-family, inherit); }
  svg.canvas[data-tool="wall"], svg.canvas[data-tool="room"], svg.canvas[data-tool="window"], svg.canvas[data-tool="door"], svg.canvas[data-tool="light"] { cursor: crosshair; }
  svg.canvas[data-tool="select"] [data-room], svg.canvas[data-tool="select"] [data-wall], svg.canvas[data-tool="select"] [data-opening], svg.canvas[data-tool="select"] [data-light] { cursor: move; }
  .handle { fill: var(--avantium-selection, #90caf9); stroke: #12151b; stroke-width: 2; cursor: grab; }
  .draft { fill: none; stroke: var(--avantium-selection, #90caf9); stroke-width: 4; stroke-dasharray: 10 6; }
  .room-draft { fill: color-mix(in srgb, var(--avantium-selection, #90caf9) 12%, transparent); stroke-width: 2; }
  .snap { fill: var(--avantium-selection, #90caf9); }
  .side { background: var(--card-background-color); border-radius: 18px; padding: 16px; display: flex; flex-direction: column; gap: 10px; overflow: auto; }
  .side h3 { margin: 4px 0 0; font-size: 15px; font-weight: 500; }
  .side label { display: flex; flex-direction: column; gap: 4px; font-size: 12px; color: var(--secondary-text-color); }
  .side label.check { flex-direction: row; align-items: center; gap: 8px; font-size: 13px; color: var(--primary-text-color); }
  .side input:not([type=checkbox]), .side select { width: 100%; min-width: 0; box-sizing: border-box; background: rgba(255,255,255,.05); border: none; border-radius: 10px; color: var(--primary-text-color); padding: 9px 10px; font: inherit; font-size: 14px; }
  .row2 { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; }
  .help { display: flex; gap: 8px; font-size: 13px; color: var(--secondary-text-color); background: rgba(255,255,255,.03); border-radius: 12px; padding: 10px; }
  .help ha-icon { --mdc-icon-size: 18px; flex: none; }
  .muted { color: var(--secondary-text-color); font-size: 12px; margin: 0; }
  .warn { color: var(--avantium-warning, #ffb74d); font-size: 12px; margin: 0; }
  code { font-size: 12px; }
  dialog.io { border: none; padding: 0; background: transparent; color: var(--primary-text-color); width: min(720px, calc(100vw - 24px)); }
  dialog.io::backdrop { background: rgba(0,0,0,.55); backdrop-filter: blur(3px); }
  .io-box { background: var(--card-background-color, #1c1f26); border-radius: 22px; padding: 18px; display: flex; flex-direction: column; gap: 10px; }
  .io-box h3 { margin: 0; font-weight: 500; }
  .io-box textarea { min-height: 320px; background: rgba(255,255,255,.04); color: var(--primary-text-color); border: none; border-radius: 12px; padding: 12px; font-family: monospace; font-size: 12px; }
  .io-actions { display: flex; justify-content: flex-end; gap: 8px; }
  .err { color: var(--avantium-danger-text, #ef9a9a); font-size: 13px; margin: 0; min-height: 1em; }
  .toast { position: fixed; left: 50%; bottom: 24px; transform: translateX(-50%) translateY(20px); opacity: 0; transition: .2s; background: #2a2f3a; padding: 10px 18px; border-radius: 999px; font-size: 13px; pointer-events: none; z-index: 30; }
  .toast.show { opacity: 1; transform: translateX(-50%); }
  @media (max-width: 900px) { .body { grid-template-columns: 1fr; } .seg span { display: none; } }
`;

if (!customElements.get("avantium-tab-plan")) customElements.define("avantium-tab-plan", AvantiumTabPlan);
