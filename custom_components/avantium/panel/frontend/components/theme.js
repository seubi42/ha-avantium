/** Shared styles of the Avantium panel, built on Home Assistant theme variables. */
export const cardStyles = `
  :host { --av-soft: color-mix(in srgb, var(--primary-text-color, #fff) 8%, transparent); --av-soft2: color-mix(in srgb, var(--primary-text-color, #fff) 13%, transparent);
    --av-accent: var(--avantium-accent-strong, #ffb547); --av-on-accent: #1b1407; --av-fill: color-mix(in srgb, var(--av-accent) 55%, transparent); }
  .card { background: var(--card-background-color); border-radius: 20px; box-shadow: none; border: none; padding: 20px; margin-bottom: 16px; }
  .card h2 { margin: 0 0 4px; font-size: 18px; font-weight: 500; }
  .card .subtitle { margin: 0 0 16px; color: var(--secondary-text-color); font-size: 13px; }
  .badge { display: inline-block; padding: 2px 10px; border-radius: 999px; font-size: 12px; font-weight: 500; }
  .badge.actif { background: color-mix(in srgb, var(--avantium-ok, #4caf50) 18%, transparent); color: var(--avantium-ok, #66bb6a); }
  .badge.fige { background: color-mix(in srgb, var(--avantium-manual, #2196f3) 18%, transparent); color: var(--avantium-manual, #64b5f6); }
  .badge.degrade { background: color-mix(in srgb, var(--avantium-danger, #f44336) 18%, transparent); color: var(--avantium-danger, #ef5350); }
  .muted { color: var(--secondary-text-color); }
  .error { color: var(--avantium-danger, var(--error-color, #ef5350)); font-size: 13px; min-height: 18px; }
  /* Buttons, three levels: one primary (amber), soft, text only. */
  .btn { all: unset; cursor: pointer; box-sizing: border-box; display: inline-flex; align-items: center; justify-content: center; gap: 8px; height: 38px; padding: 0 16px; border-radius: 19px; font-size: 13px; font-weight: 500; background: var(--av-soft); color: var(--primary-text-color); white-space: nowrap; transition: filter .15s, background .15s; }
  .btn:hover { background: var(--av-soft2); }
  .btn.primary { background: var(--av-accent); color: var(--av-on-accent); font-weight: 600; }
  .btn.primary:hover { background: var(--av-accent); filter: brightness(1.08); }
  .btn.ghost { background: transparent; border: none; color: var(--secondary-text-color); padding: 0 10px; }
  .btn.ghost:hover { color: var(--primary-text-color); background: var(--av-soft); }
  .btn.danger { background: transparent; color: var(--avantium-danger-text, #ef9a9a); padding: 0 10px; }
  .btn.danger:hover { background: color-mix(in srgb, var(--avantium-danger, #ef5350) 14%, transparent); }
  .btn[disabled] { opacity: .4; cursor: default; filter: none; }
  .btn ha-icon { --mdc-icon-size: 18px; }
  /* Sliders, one look everywhere: a full bar that fills, white thumb inside (see paintRanges). */
  input[type=range] { -webkit-appearance: none; appearance: none; width: 100%; height: 22px; border-radius: 11px; margin: 8px 0 4px; outline: none; cursor: pointer;
    background: linear-gradient(90deg, var(--av-fill) 0, var(--av-fill) calc(var(--p, 0) * 1% + (11px - var(--p, 0) * .22px)), var(--av-soft) 0); }
  input[type=range][style*="--track"] { background: var(--track); }
  input[type=range]::-webkit-slider-thumb { -webkit-appearance: none; width: 18px; height: 18px; border-radius: 50%; background: #fff; border: none; box-shadow: 0 1px 4px rgba(0,0,0,.45); cursor: grab; }
  input[type=range]::-moz-range-thumb { width: 18px; height: 18px; border-radius: 50%; background: #fff; border: none; box-shadow: 0 1px 4px rgba(0,0,0,.45); cursor: grab; }
  input[type=range]:focus-visible { box-shadow: 0 0 0 2px var(--av-accent); }
  input[type=range][disabled] { opacity: .4; cursor: default; }
  /* Help text: one sentence, the rest behind "En savoir plus". */
  details.more { display: inline; }
  details.more > summary { display: inline; list-style: none; cursor: pointer; color: var(--av-accent); font-weight: 500; white-space: nowrap; }
  details.more > summary::-webkit-details-marker { display: none; }
  details.more[open] > summary { display: none; }
  /* Toast: one shared look, bottom centre. */
  .toast { position: fixed; left: 50%; bottom: 24px; transform: translate(-50%, 20px); opacity: 0; display: inline-flex; align-items: center; gap: 8px; max-width: min(520px, calc(100vw - 32px)); padding: 10px 18px 10px 14px; border-radius: 22px; background: #2a2b30; color: #fff; font-size: 13px; box-shadow: 0 10px 30px rgba(0,0,0,.5); transition: opacity .2s, transform .2s; pointer-events: none; z-index: 10; }
  .toast::before { content: ""; flex: none; width: 18px; height: 18px; border-radius: 50%; background: #34c38f url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24'%3E%3Cpath fill='%23fff' d='M9 16.2 4.8 12l-1.4 1.4L9 19 21 7l-1.4-1.4z'/%3E%3C/svg%3E") center/14px no-repeat; }
  .toast.show { opacity: 1; transform: translate(-50%, 0); }
  .toast.error-toast { background: #3a2224; color: #ffcdd2; }
  .toast.error-toast::before { background: var(--avantium-danger, #ef5350) url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24'%3E%3Cpath fill='%23fff' d='M11 7h2v7h-2zm0 9h2v2h-2z'/%3E%3C/svg%3E") center/16px no-repeat; }
  /* Empty states and skeletons. */
  .empty-state { display: flex; flex-direction: column; align-items: center; text-align: center; gap: 8px; padding: 32px 20px; border-radius: 20px; background: var(--card-background-color); color: var(--secondary-text-color); font-size: 13px; }
  .empty-state .es-icon { width: 56px; height: 56px; border-radius: 50%; display: grid; place-items: center; background: color-mix(in srgb, var(--av-accent) 14%, transparent); color: var(--av-accent); --mdc-icon-size: 28px; margin-bottom: 4px; }
  .empty-state b { font-size: 15px; font-weight: 600; color: var(--primary-text-color); }
  .empty-state span { max-width: 420px; }
  .empty-state .btn { margin-top: 6px; }
  .sk { display: block; border-radius: 10px; background: linear-gradient(90deg, var(--av-soft) 0, var(--av-soft2) 40%, var(--av-soft) 80%); background-size: 300% 100%; animation: av-sk 1.6s infinite linear; }
  .sk-card { display: flex; align-items: center; gap: 12px; min-height: 64px; padding: 10px 12px; border-radius: 22px; background: var(--card-background-color); }
  .sk-card .sk-dot { width: 42px; height: 42px; border-radius: 50%; flex: none; }
  .sk-card .sk-lines { flex: 1; display: flex; flex-direction: column; gap: 8px; }
  .sk-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(270px, 1fr)); gap: 10px; }
  @keyframes av-sk { from { background-position: 100% 0; } to { background-position: -100% 0; } }
  @media (prefers-reduced-motion: reduce) { .sk { animation: none; } }
`;

/** Paint the filled part of every range slider of `root`, and keep it in step while one moves. */
export const paintRanges = (root) => {
  if (!root) return;
  const paint = (el) => {
    const min = Number(el.min || 0), max = Number(el.max || 100);
    const p = max > min ? ((Number(el.value) - min) / (max - min)) * 100 : 0;
    el.style.setProperty("--p", Math.max(0, Math.min(100, p)).toFixed(2));
  };
  root.querySelectorAll('input[type="range"]').forEach(paint);
  if (!root._avRanges) {
    root._avRanges = true;
    root.addEventListener("input", (ev) => { if (ev.target?.type === "range") paint(ev.target); }, true);
  }
};

const { esc: escHtml } = await import(`./shared.js${new URL(import.meta.url).search}`);

/** Help text: the first sentence, the rest folded behind "En savoir plus". `text` is plain text. */
export const helpText = (text) => {
  const t = String(text ?? "").trim();
  const m = t.match(/^(.{20,}?[.!?:])\s+(.{40,})$/s);
  if (!m) return escHtml(t);
  return `${escHtml(m[1])} <details class="more"><summary>En savoir plus</summary>${escHtml(m[2])}</details>`;
};

/** Illustrated empty state: icon, title, sentence and an optional action (HTML of a button). */
export const emptyState = (icon, title, text = "", action = "") =>
  `<div class="empty-state"><span class="es-icon"><ha-icon icon="${escHtml(icon)}"></ha-icon></span><b>${escHtml(title)}</b>${text ? `<span>${escHtml(text)}</span>` : ""}${action}</div>`;

/** Loading placeholders shaped like room cards. */
export const skeletonCards = (n = 4) =>
  `<div class="sk-grid">${Array.from({ length: n }, (_, i) => `<div class="sk-card"><span class="sk sk-dot"></span><span class="sk-lines"><span class="sk" style="height:12px;width:${45 + (i % 3) * 10}%"></span><span class="sk" style="height:10px;width:${60 + (i % 2) * 12}%"></span></span></div>`).join("")}</div>`;

export const formatMinute = (minute) => {
  const h = Math.floor(minute / 60) % 24;
  const m = Math.round(minute % 60);
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
};

export const minuteOfDay = (iso) => {
  if (!iso) return null;
  // The server sends local times with their offset: read the wall clock part.
  const [, time] = iso.split("T");
  const [h, m] = time.split(":").map(Number);
  return h * 60 + m;
};

/** Approximate colour of a black body (same fit as core/color.py), for UI only. */
export const kelvinToHex = (kelvin) => {
  const t = Math.max(1000, Math.min(40000, kelvin)) / 100;
  let r;
  let g;
  let b;
  if (t <= 66) {
    r = 255;
    g = 99.4708025861 * Math.log(t) - 161.1195681661;
    b = t <= 19 ? 0 : 138.5177312231 * Math.log(t - 10) - 305.0447927307;
  } else {
    r = 329.698727446 * (t - 60) ** -0.1332047592;
    g = 288.1221695283 * (t - 60) ** -0.0755148492;
    b = 255;
  }
  const c = (v) => Math.round(Math.max(0, Math.min(255, v))).toString(16).padStart(2, "0");
  return `#${c(r)}${c(g)}${c(b)}`;
};

/** CSS gradient going from `from` K to `to` K. */
export const kelvinGradient = (from, to, steps = 12) => {
  const stops = [];
  for (let i = 0; i <= steps; i++) stops.push(kelvinToHex(from + ((to - from) * i) / steps));
  return `linear-gradient(90deg, ${stops.join(", ")})`;
};

/**
 * Targeted update (the way Bubble Card or Lit do it): bring `parent`'s content
 * to `html` while keeping every element that is still there. Only changed
 * texts, attributes and values are touched, so an open popup, a scrolled list,
 * a focused field or a running CSS animation survive a refresh.
 *  - an element is reused when the tag (and its `id` or `data-key`) matches;
 *  - custom elements (avantium-room-card, ha-icon…) keep their own inside;
 *  - `data-keep` on an element: its children are left alone (filled by code);
 *  - an open <dialog> that the new content does not have is kept.
 */
// A `data-keep` box never stands in for an ordinary one (or the reverse):
// the old box would keep its children (e.g. the room cards above the plan).
const keyOf = (n) => (n.nodeType === 1 ? `${n.localName}#${n.id || n.getAttribute("data-key") || ""}${n.hasAttribute("data-keep") ? "!keep" : ""}` : `#${n.nodeType}`);

const syncAttrs = (from, to) => {
  for (const { name } of [...from.attributes]) if (!to.hasAttribute(name)) from.removeAttribute(name);
  for (const { name, value } of [...to.attributes]) if (from.getAttribute(name) !== value) from.setAttribute(name, value);
  const tag = from.localName;
  if (tag === "input" || tag === "textarea" || tag === "select") {
    const active = from.getRootNode()?.activeElement === from;
    if (from.type === "checkbox" || from.type === "radio") from.checked = to.hasAttribute("checked");
    else if (!active) {
      const v = tag === "select" ? to.querySelector("option[selected]")?.value ?? to.value : tag === "textarea" ? to.textContent : to.getAttribute("value") ?? "";
      if (tag !== "select" || to.querySelector("option[selected]")) { if (from.value !== v) from.value = v; }
    }
  }
};

// Existing elements are never moved (moving one would close its open popup):
// unmatched old ones are removed, new ones inserted in place.
const morphChildren = (from, to) => {
  const olds = [...from.childNodes];
  let i = 0;
  const drop = (n) => { if (!(n.localName === "dialog" && n.open)) n.remove(); };
  for (const nn of [...to.childNodes]) {
    const k = keyOf(nn);
    const keyed = nn.nodeType === 1 && !!(nn.id || nn.getAttribute("data-key"));
    let j = i;
    while (j < olds.length && keyOf(olds[j]) !== k && (keyed || j < i + 4)) j++;
    if (j < olds.length && keyOf(olds[j]) === k) {
      for (; i < j; i++) drop(olds[i]);
      morphNode(olds[j], nn);
      i = j + 1;
    } else {
      from.insertBefore(nn, olds.slice(i).find((n) => n.parentNode === from) || null);
    }
  }
  for (; i < olds.length; i++) drop(olds[i]);
};

const morphNode = (from, to) => {
  if (from.nodeType !== 1) {
    if (from.nodeValue !== to.nodeValue) from.nodeValue = to.nodeValue;
    return;
  }
  syncAttrs(from, to);
  // Custom element or code-filled box: never rewrite its inside from here.
  if (from.hasAttribute("data-keep") || from.localName.includes("-")) return;
  if (from.localName === "style") {
    if (from.textContent !== to.textContent) from.textContent = to.textContent;
    return;
  }
  morphChildren(from, to);
};

export const morph = (parent, html) => {
  // Parsed in an inert template: custom elements are only created for real
  // when they are new and get inserted.
  const tpl = document.createElement("template");
  tpl.innerHTML = html;
  if (!parent.firstChild) { parent.appendChild(tpl.content); return; }
  morphChildren(parent, tpl.content);
};

/**
 * Close a popup by a tap or click on its backdrop, but only when the press
 * started there too: a text selection dragged out of the popup, or a slider
 * released beyond its edge, must not close it. `el` is the <dialog> (its own
 * padding counts as inside) or a full-screen overlay element.
 */
export const closeOnBackdrop = (el, close) => {
  const outside = (ev) => {
    if (ev.target !== el) return false;
    if (el.localName !== "dialog") return true;
    const r = el.getBoundingClientRect();
    return ev.clientX < r.left || ev.clientX > r.right || ev.clientY < r.top || ev.clientY > r.bottom;
  };
  let pressedOut = false;
  el.addEventListener("pointerdown", (ev) => { pressedOut = outside(ev); });
  el.addEventListener("click", (ev) => {
    const ok = pressedOut && outside(ev);
    pressedOut = false;
    if (ok) close();
  });
};
