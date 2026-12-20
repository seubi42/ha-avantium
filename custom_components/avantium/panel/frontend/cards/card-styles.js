/** Styles of the room cards (shadow DOM). */
export const STYLES = `
  select option, select optgroup { background-color: var(--card-background-color, #1c1f26); color: var(--primary-text-color, #e8eaed); }
  select option:checked { background-color: var(--primary-color, #03a9f4); color: #fff; }
  select option:disabled { color: var(--secondary-text-color, #9aa0a6); }
  :host { display: block; --av-panel: var(--avantium-surface, var(--ha-card-background, var(--card-background-color, #222326))); --av-soft: color-mix(in srgb, var(--primary-text-color, #fff) 8%, transparent); --av-soft2: color-mix(in srgb, var(--primary-text-color, #fff) 13%, transparent); --av-green: var(--avantium-auto, #2f7d5b); --av-blue: var(--avantium-sleep, #1f6fbf); --av-violet: var(--avantium-ambiance, #8b6cff); --av-amber: var(--avantium-amber, #ffb547); }
  ha-card { display: flex; flex-direction: column; gap: 10px; background: none; border: none; box-shadow: none; padding: 0; color: var(--primary-text-color); container-type: inline-size; }
  /* Detailed room card: one column, two from 820 px wide (what you adjust on the left, the ambiances on the right). */
  .cols { display: flex; flex-direction: column; gap: 28px; }
  .col { display: flex; flex-direction: column; gap: 28px; min-width: 0; }
  /* One block per section (title + content); on one column the blocks follow the room's order. */
  .blk { display: flex; flex-direction: column; gap: 12px; min-width: 0; }
  @container (max-width: 819px) { .cols > .col { display: contents; } }
  .fold-btn { all: unset; cursor: pointer; flex: none; width: 30px; height: 30px; margin-right: -4px; border-radius: 50%; display: grid; place-items: center; color: var(--secondary-text-color); transition: transform .2s, background .2s; }
  .fold-btn:hover { background: var(--av-soft); }
  .fold-btn:focus-visible { outline: 2px solid var(--av-amber); }
  .fold-btn.folded { transform: rotate(-90deg); }
  .upcoming { display: grid; grid-template-columns: repeat(var(--n, 3), minmax(0, 1fr)); gap: 8px; padding: 14px 16px; border-radius: 22px; background: var(--av-panel); position: relative; }
  .upcoming::before { content: ""; position: absolute; left: 22px; right: 22px; top: 20px; height: 2px; background: var(--av-soft); }
  .upcoming[style*="--n:1"]::before { display: none; }
  .up-ev { position: relative; display: flex; flex-direction: column; gap: 3px; min-width: 0; }
  .up-ev i { width: 14px; height: 14px; border-radius: 50%; background: var(--c); box-shadow: 0 0 0 3px var(--av-panel); margin-bottom: 4px; }
  .up-ev b { font-size: 13px; font-weight: 600; font-variant-numeric: tabular-nums; }
  .up-ev span { font-size: 11px; color: var(--secondary-text-color); line-height: 1.3; }
  ha-card.shape-doux .upcoming { border-radius: 16px; }
  ha-card.shape-net .upcoming { border-radius: 8px; }
  /* One rhythm: 12 px from a title to its card, 28 px between two sections. */
  :is(.chipbar, .reason-line) + .cols { margin-top: 18px; }
  .col:not(:has(*)) { display: none; }
  @container (min-width: 820px) {
    .cols { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); gap: 14px 22px; align-items: start; }
  }
  ha-icon { --mdc-icon-size: 20px; flex: none; }
  ha-icon.amber { color: var(--av-amber); }
  .msg { display: flex; align-items: center; gap: 12px; padding: 12px 14px; border-radius: 22px; background: var(--av-panel); color: var(--secondary-text-color); font-size: 13px; }
  .msg-icon { flex: none; width: 40px; height: 40px; border-radius: 50%; display: grid; place-items: center; background: color-mix(in srgb, var(--av-amber) 14%, transparent); color: var(--av-amber); }
  .sheet .msg { background: var(--av-soft); }
  .msg.skel .sk-dot { width: 40px; height: 40px; border-radius: 50%; flex: none; }
  .msg.skel .sk-lines { flex: 1; display: flex; flex-direction: column; gap: 8px; }
  .msg.skel .sk-lines .sk { height: 12px; }
  .sk { display: block; border-radius: 8px; background: linear-gradient(90deg, var(--av-soft) 0, var(--av-soft2) 40%, var(--av-soft) 80%); background-size: 300% 100%; animation: av-sk 1.6s infinite linear; }
  @keyframes av-sk { from { background-position: 100% 0; } to { background-position: -100% 0; } }
  @media (prefers-reduced-motion: reduce) { .sk { animation: none; } }
  .err { font-size: 12px; color: var(--avantium-danger, var(--error-color, #ef5350)); padding: 0 6px; }
  button { all: unset; cursor: pointer; box-sizing: border-box; -webkit-tap-highlight-color: transparent; }
  button:focus-visible { outline: 2px solid var(--av-violet); outline-offset: 2px; }
  /* section title with a rule */
  .section { display: flex; align-items: center; gap: 10px; min-height: 30px; margin-top: 16px; padding: 0 4px; font-size: 15px; font-weight: 600; line-height: 1.2; }
  .section:first-child { margin-top: 0; }
  .section ha-icon { --mdc-icon-size: 18px; flex: none; }
  .section .sec-label { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .sec-extra { flex: none; display: inline-flex; align-items: center; gap: 8px; font-weight: 500; }
  /* chips (pills of the top bar) */
  .chipbar { display: flex; flex-wrap: wrap; gap: 6px; justify-content: center; }
  /* Dashboard badge (badges row): size from the content, not the container (inline-size containment collapses it to 0). */
  :host(avantium-room-badges) { display: inline-block; max-width: 100%; }
  ha-card.as-badge { container-type: normal; }
  ha-card.as-badge .reason-line { white-space: nowrap; }
  .chip { white-space: nowrap; display: inline-flex; align-items: center; gap: 6px; height: 36px; padding: 0 12px; border-radius: 18px; background: var(--av-panel); font-size: 13px; font-weight: 500; transition: background .25s; }
  .chip:disabled { opacity: .55; cursor: default; }
  .chip ha-icon { --mdc-icon-size: 17px; }
  .chip.static { cursor: default; padding: 0 12px; }
  .chip.green { background: var(--av-green); color: #fff; }
  .chip.part { background: color-mix(in srgb, var(--av-green) 22%, var(--av-panel)); color: color-mix(in srgb, var(--av-green) 45%, #fff); }
  .auto-badge { padding-left: 8px; }
  .stack { display: flex; }
  .stack i { width: 24px; height: 24px; border-radius: 50%; display: grid; place-items: center; margin-left: -7px; border: 2px solid var(--av-panel); background: var(--av-soft2); color: var(--secondary-text-color); opacity: .75; }
  .stack i:first-child { margin-left: 0; }
  .stack i ha-icon { --mdc-icon-size: 14px; }
  .chip.green .stack i { border-color: var(--av-green); background: color-mix(in srgb, #fff 18%, var(--av-green)); color: #fff; opacity: 1; }
  .chip.part .stack i { border-color: color-mix(in srgb, var(--av-green) 22%, var(--av-panel)); }
  .chip.part .stack i.on { background: color-mix(in srgb, var(--av-green) 70%, var(--av-panel)); color: #fff; opacity: 1; }
  .stack i.paused { background: color-mix(in srgb, var(--av-amber) 35%, var(--av-panel)); color: var(--av-amber); opacity: 1; }
  .auto-pill { all: unset; cursor: pointer; display: inline-flex; align-items: center; gap: 6px; height: 30px; padding: 0 12px 0 5px; border-radius: 15px; font-size: 12px; font-weight: 600; flex: none;
    background: var(--av-soft); color: var(--secondary-text-color); transition: background .25s; }
  .auto-pill .dot { width: 20px; height: 20px; border-radius: 50%; display: grid; place-items: center; background: var(--av-soft2); }
  .auto-pill .dot ha-icon { --mdc-icon-size: 16px; }
  .auto-pill.on { background: color-mix(in srgb, var(--av-green) 22%, transparent); color: color-mix(in srgb, var(--av-green) 45%, #fff); }
  .auto-pill.on .dot { background: var(--av-green); color: #fff; }
  .auto-pill.pause { background: color-mix(in srgb, var(--av-amber) 16%, transparent); color: var(--av-amber); padding-left: 6px; }
  .auto-pill .ring { width: 18px; height: 18px; border-radius: 50%; background: conic-gradient(var(--av-amber) calc(var(--left) * 360deg), var(--av-soft2) 0); display: grid; place-items: center; }
  .auto-pill .ring::after { content: ""; width: 12px; height: 12px; border-radius: 50%; background: var(--av-panel); }
  .card-hint { display: flex; align-items: center; gap: 6px; margin-top: -4px; font-size: 12px; color: var(--secondary-text-color); }
  .card-hint ha-icon { --mdc-icon-size: 15px; }
  .ghost-txt { color: color-mix(in srgb, var(--av-green) 45%, #fff); font-weight: 600; }
  .bar .ghost { position: absolute; top: 3px; bottom: 3px; width: 0; border-left: 2px dashed color-mix(in srgb, var(--av-green) 60%, #fff); pointer-events: none; }
  .covers-head { display: flex; align-items: center; gap: 8px; }
  .covers-head .grow { flex: 1; }
  .win-badge { display: inline-flex; align-items: center; gap: 5px; height: 26px; padding: 0 10px 0 8px; border-radius: 13px; font-size: 12px; font-weight: 600; color: var(--avantium-danger-text, #ff8a80); background: color-mix(in srgb, var(--avantium-danger, #ef5350) 18%, transparent); animation: av-batt-in .4s ease; }
  .win-badge ha-icon { --mdc-icon-size: 15px; }
  b.has-win { display: flex; align-items: center; gap: 6px; min-width: 0; }
  b.has-win .nm { font-style: normal; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  ha-icon.win-open { --mdc-icon-size: 16px; flex: none; display: flex; color: var(--avantium-danger, #ef5350); }
  .win-open-txt { font-style: normal; color: var(--avantium-danger-text, #ff8a80); font-weight: 600; }
  :is(.covers-head, .sec-extra) .mini { display: inline-flex; align-items: center; gap: 6px; font-size: 12px; color: var(--secondary-text-color); }
  :is(.covers-head, .sec-extra) .mini ha-icon { --mdc-icon-size: 15px; }
  .auto-opt .auto-ico { flex: none; width: 40px; height: 40px; border-radius: 50%; display: grid; place-items: center; background: color-mix(in srgb, var(--av-amber) 18%, transparent); color: var(--av-amber); }
  .auto-opt .auto-ico.covers { background: color-mix(in srgb, var(--avantium-covers-open, #4fc3f7) 18%, transparent); color: var(--avantium-covers-open, #4fc3f7); }
  .auto-opt small { display: block; color: var(--secondary-text-color); font-size: 12.5px; }
  .auto-state { font-style: normal; font-size: 12px; font-weight: 600; color: var(--secondary-text-color); }
  .auto-state.pause { color: var(--av-amber); }
  .auto-all { display: flex; gap: 8px; margin-top: 12px; }
  .auto-all button { all: unset; cursor: pointer; flex: 1; display: flex; align-items: center; justify-content: center; gap: 6px; padding: 11px; border-radius: 14px; background: var(--av-soft); font-size: 13px; font-weight: 600; }
  .auto-all button.pri { background: color-mix(in srgb, var(--av-green) 25%, transparent); color: color-mix(in srgb, var(--av-green) 45%, #fff); }
  .auto-all ha-icon { --mdc-icon-size: 18px; }
  .auto-opt .switch.on { background: var(--av-green); }
  .auto-opt:has(.auto-state.pause) .switch.on { background: var(--av-amber); }
  .chip.blue { background: var(--av-blue); color: #fff; }
  .chip.amber { background: var(--avantium-wake, #b7791f); color: #fff; }
  .chip.lit { background: color-mix(in srgb, var(--glow) 35%, var(--av-panel)); }
  .reason-line { display: flex; align-items: center; justify-content: center; gap: 6px; font-size: 12px; color: var(--secondary-text-color); }
  .reason-line ha-icon { --mdc-icon-size: 14px; }
  /* panels */
  .covers { display: flex; flex-direction: column; gap: 8px; }
  .covers + .screens { margin-top: 8px; }
  ha-card > .section + :is(.covers, .panel, .tiles, .pill, .row) { margin-top: 2px; }
  .cover-row { display: flex; align-items: center; gap: 12px; padding: 10px 12px; border-radius: 18px; background: var(--av-panel); }
  .cover-row.off-line { opacity: .5; }
  /* soft fill (Bubble idea, toned down): the level tints the block, fading out at its edge */
  :is(.panel, .pill, .cover-row).soft-fill { --tint: color-mix(in srgb, var(--glow, #ffcc80) 13%, transparent); background: linear-gradient(90deg, var(--tint) 0, var(--tint) max(0%, calc(var(--fill, 0) * 1% - 12%)), transparent calc(var(--fill, 0) * 1%)) , var(--av-panel); }
  ha-card:not(.lit) .panel.soft-fill { --tint: transparent; }
  /* Shutters, one code everywhere: open = sky blue, closed = slate, partial = blue on the open part only. */
  .soft-fill.cover-fill { --tint: color-mix(in srgb, var(--avantium-covers-open, #4fc3f7) 20%, transparent); }
  .cover-ico { width: 40px; height: 40px; border-radius: 50%; display: flex; align-items: center; justify-content: center; color: var(--avantium-covers-muted, #8a93a3);
    background: linear-gradient(0deg, var(--avantium-covers-open, #4fc3f7) 0, var(--avantium-covers-open, #4fc3f7) calc(var(--pos, 0) * 1%), var(--avantium-covers-closed, #3a414e) calc(var(--pos, 0) * 1%)); }
  .cover-ico.is-open { color: #0b2a38; }
  .cover-ico.is-partial { color: #fff; }
  .cover-ico.is-partial ha-icon { filter: drop-shadow(0 0 2px #0008); }
  .cover-row.is-closed .cover-text span, .pill.is-closed .pill-text span { color: var(--avantium-covers-muted, #8a93a3); }
  .cover-row.is-open .cover-text span, .cover-row.is-partial .cover-text span, .pill.is-open .pill-text span, .pill.is-partial .pill-text span { color: var(--avantium-covers-open, #4fc3f7); }
  .cover-text { flex: 1; min-width: 0; display: flex; flex-direction: column; }
  .cover-text span { font-size: 12px; color: var(--secondary-text-color); }
  .cover-btns { display: flex; gap: 6px; flex: none; }
  /* Capsule (house style): ↑ ■ ↓ in one pill, thin separators, same touch size. */
  .cover-btns.capsule { gap: 0; padding: 0 2px; border-radius: 20px; background: var(--av-soft); }
  .cover-btns.capsule .round { position: relative; width: 40px; background: none; }
  .cover-btns.capsule .round + .round::before { content: ""; position: absolute; left: 0; top: 12px; bottom: 12px; width: 1px; background: var(--av-soft2); }
  ha-card.shape-doux .cover-btns.capsule { border-radius: 12px; }
  ha-card.shape-net .cover-btns.capsule { border-radius: 6px; }
  /* Grouped: shutters and screens in one card, a line each (iOS settings style). */
  .covers.grouped { gap: 0; padding: 4px 0; border-radius: 22px; background: var(--av-panel); overflow: hidden; }
  .covers.grouped > .cover-row { --av-panel: transparent; position: relative; border-radius: 0; }
  .covers.grouped > .cover-row + .cover-row::before { content: ""; position: absolute; top: 0; left: 64px; right: 12px; height: 1px; background: var(--av-soft); }
  ha-card.shape-doux .covers.grouped { border-radius: 16px; }
  ha-card.shape-net .covers.grouped { border-radius: 8px; }
  .panel { display: flex; flex-direction: column; gap: 14px; padding: 16px; border-radius: 22px; background: var(--av-panel); }
  .panel-head { display: flex; align-items: center; gap: 12px; }
  .head-icon { width: 40px; height: 40px; border-radius: 50%; display: grid; place-items: center; color: var(--secondary-text-color); background: var(--av-soft); transition: all .3s; }
  .head-icon.on { color: var(--glow); background: color-mix(in srgb, var(--glow) 18%, transparent); }
  .head-text { flex: 1; min-width: 0; display: flex; flex-direction: column; line-height: 1.3; cursor: pointer; }
  .head-text b { font-size: 15px; font-weight: 600; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .head-text span { font-size: 13px; color: var(--secondary-text-color); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .big-level { font-size: 20px; font-weight: 600; font-variant-numeric: tabular-nums; color: var(--secondary-text-color); }
  ha-card.lit .big-level { color: color-mix(in srgb, var(--glow) 80%, #fff); }
  .round { width: 40px; height: 40px; border-radius: 50%; display: grid; place-items: center; background: var(--av-soft); }
  .row { display: flex; align-items: center; gap: 12px; padding: 12px 16px; border-radius: 22px; background: var(--av-panel); }
  .row > ha-icon { color: var(--secondary-text-color); }
  /* level bars (drag or tap) */
  .bar { position: relative; height: 28px; border-radius: 14px; background: var(--av-soft); cursor: ew-resize; touch-action: pan-y; user-select: none; overflow: hidden; }
  .bar.thin { height: 22px; border-radius: 11px; }
  .bar.disabled { opacity: .4; cursor: default; }
  .bar .fill { position: absolute; inset: 0 auto 0 0; border-radius: inherit; background: color-mix(in srgb, var(--glow, #ffcc80) 38%, transparent); transition: width .2s; }
  ha-card:not(.lit) .bar .fill { background: transparent; }
  .bar .lampfill { background: color-mix(in srgb, var(--bulb, #ffcc80) 38%, transparent); }
  .bar .fill { min-width: 28px; }
  .bar.thin .fill { min-width: 22px; }
  .bar .fill::after { content: ""; position: absolute; right: 2px; top: 2px; width: 24px; height: 24px; border-radius: 50%; background: #fff; box-shadow: 0 1px 4px rgba(0,0,0,.4); }
  .bar.thin .fill::after { width: 18px; height: 18px; }
  .bar .knob { display: none; }
  /* ambiance tiles */
  .tiles { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 8px; }
  .tile { height: 84px; border-radius: 20px; background: var(--av-panel); display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 8px; font-size: 13px; font-weight: 500; text-align: center; padding: 0 6px; transition: background .25s; }
  .tile ha-icon { --mdc-icon-size: 26px; color: var(--c); }
  .tile span { display: flex; flex-direction: column; align-items: center; line-height: 1.25; }
  .tile small { font-size: 11px; font-weight: 400; color: var(--secondary-text-color); font-variant-numeric: tabular-nums; }
  .tile.active { background: color-mix(in srgb, var(--av-violet) 32%, var(--av-panel)); font-weight: 600; }
  .tile.more { background: color-mix(in srgb, var(--av-panel) 60%, transparent); color: var(--secondary-text-color); }
  .tile.more ha-icon { color: var(--secondary-text-color); }
  .note { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; font-size: 12px; color: var(--secondary-text-color); padding: 0 6px; }
  .note b { color: var(--primary-text-color); font-weight: 500; }
  .fx-pills { display: flex; flex-wrap: wrap; gap: 6px; }
  .fx-pill { display: inline-flex; align-items: center; gap: 6px; max-width: 100%; height: 28px; padding: 0 11px; border-radius: 14px; background: var(--av-soft); font-size: 12px; color: var(--secondary-text-color); white-space: nowrap; overflow: hidden; }
  .fx-pill > * { overflow: hidden; text-overflow: ellipsis; }
  .fx-pill b { color: var(--primary-text-color); font-weight: 500; }
  .sw { width: 12px; height: 12px; border-radius: 50%; }
  .row-slider { display: flex; align-items: center; gap: 12px; font-size: 13px; padding: 10px 16px; border-radius: 22px; background: var(--av-panel); }
  .row-slider input { flex: 1; }
  output { font-variant-numeric: tabular-nums; color: var(--secondary-text-color); font-size: 13px; min-width: 56px; text-align: right; }
  input[type=range] { -webkit-appearance: none; appearance: none; width: 100%; height: 10px; border-radius: 5px; background: var(--track, var(--av-soft)); outline: none; margin: 6px 0; }
  input[type=range]::-webkit-slider-thumb { -webkit-appearance: none; width: 20px; height: 20px; border-radius: 50%; background: #fff; box-shadow: 0 1px 6px rgba(0,0,0,.5); cursor: grab; }
  input[type=range]::-moz-range-thumb { width: 18px; height: 18px; border: none; border-radius: 50%; background: #fff; cursor: grab; }
  /* compact bubbles */
  .pill { position: relative; display: flex; align-items: center; gap: 10px; height: 56px; padding: 0 8px 0 6px; border-radius: 28px; background: var(--av-panel); overflow: hidden; box-sizing: border-box; cursor: pointer; }
  .pill[data-slide] { cursor: ew-resize; touch-action: pan-y; user-select: none; }
  .pill .fill { position: absolute; inset: 0 auto 0 0; background: linear-gradient(90deg, color-mix(in srgb, var(--glow, #ffcc80) 20%, transparent) 0, color-mix(in srgb, var(--glow, #ffcc80) 16%, transparent) calc(100% - 40px), transparent 100%); transition: width .2s; pointer-events: none; }
  ha-card:not(.lit) .pill .fill { background: transparent; }
  .pill-icon { position: relative; flex: none; width: 44px; height: 44px; border-radius: 50%; display: grid; place-items: center; background: var(--av-soft); color: var(--secondary-text-color); transition: all .3s; }
  .pill-icon.on { background: color-mix(in srgb, var(--glow) 30%, transparent); color: color-mix(in srgb, var(--glow) 85%, #fff); }
  .pill-icon.amb { color: var(--c); }
  .pill-icon.amb.on { background: color-mix(in srgb, var(--c) 28%, transparent); }
  .pill-icon.presence-on { color: var(--av-amber); background: color-mix(in srgb, var(--av-amber) 18%, transparent); }
  .pill-text { position: relative; flex: 1; min-width: 0; display: flex; flex-direction: column; line-height: 1.25; }
  .pill-text.nohit { pointer-events: none; }
  .pill-text b { font-size: 14px; font-weight: 600; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .pill-text span { font-size: 12px; color: var(--secondary-text-color); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; display: flex; align-items: center; gap: 5px; }
  .dot { width: 7px; height: 7px; border-radius: 50%; background: var(--disabled-text-color, #6b6c74); flex: none; }
  .dot.on { background: var(--avantium-presence, #34c38f); }
  .pill-btn { position: relative; flex: none; width: 40px; height: 40px; border-radius: 50%; display: grid; place-items: center; background: var(--av-soft); }
  .switch { position: relative; flex: none; width: 40px; height: 24px; margin-right: 8px; border-radius: 12px; background: var(--av-soft2); transition: background .25s; }
  .switch i { position: absolute; top: 3px; left: 3px; width: 18px; height: 18px; border-radius: 50%; background: #fff; transition: left .25s; }
  .switch.on { background: var(--av-violet); }
  .switch.on i { left: 19px; }
  .lamp-pills { display: flex; flex-wrap: wrap; gap: 6px; }
  .lamp-pill { display: inline-flex; align-items: center; gap: 8px; height: 40px; padding: 0 14px 0 10px; border-radius: 20px; font-size: 13px; background: var(--av-panel); color: var(--secondary-text-color); transition: all .25s; }
  .lamp-pill.on { color: var(--primary-text-color); background: color-mix(in srgb, var(--bulb) 18%, var(--av-panel)); }
  .lamp-pill.on ha-icon { color: var(--bulb); }
  /* popup */
  dialog { border: none; padding: 0; background: transparent; color: var(--primary-text-color); width: min(440px, calc(100vw - 24px)); max-height: calc(100vh - 48px); font-family: var(--paper-font-body1_-_font-family, inherit); }
  dialog::backdrop { background: rgba(0,0,0,.55); backdrop-filter: blur(3px); }
  .sheet:focus { outline: none; }
  .sheet { display: flex; flex-direction: column; gap: 14px; padding: 18px; border-radius: 28px; background: var(--card-background-color, #1c1d20); box-sizing: border-box; }
  .sheet-head { display: flex; align-items: center; gap: 12px; }
  .grabber { display: none; width: 40px; height: 5px; border-radius: 3px; margin: -6px auto 0; background: var(--av-soft2); }
  @media (max-width: 600px) {
    dialog { width: 100vw; max-width: 100vw; margin: auto 0 0; max-height: 90vh; }
    .sheet { border-radius: 28px 28px 0 0; max-height: 90vh; overflow-y: auto; padding-bottom: calc(18px + env(safe-area-inset-bottom, 0px)); animation: av-up .25s ease-out; transition: transform .15s; touch-action: pan-y; }
    .grabber { display: block; }
    .sheet-head { touch-action: none; }
  }
  @keyframes av-up { from { transform: translateY(40px); opacity: .6; } to { transform: none; opacity: 1; } }
  @media (prefers-reduced-motion: reduce) { .sheet { animation: none; } }
  .sheet-icon { width: 44px; height: 44px; border-radius: 50%; display: grid; place-items: center; background: var(--av-soft); }
  .sheet-icon ha-icon { --mdc-icon-size: 24px; }
  .sheet-title { flex: 1; min-width: 0; display: flex; flex-direction: column; line-height: 1.3; }
  .sheet-title b { font-size: 17px; font-weight: 600; }
  .sheet-title span { font-size: 13px; color: var(--secondary-text-color); }
  .sheet .tiles .tile { background: var(--av-soft); }
  .sheet .tiles .tile.active { background: color-mix(in srgb, var(--av-violet) 35%, transparent); }
  .sheet .row-slider { background: var(--av-soft); }
  .options { display: flex; flex-direction: column; gap: 6px; }
  .option { display: flex; align-items: center; gap: 12px; padding: 13px 14px; border-radius: 18px; background: var(--av-soft); }
  .option > span { flex: 1; display: flex; flex-direction: column; line-height: 1.3; }
  .option b { font-size: 15px; font-weight: 600; }
  .option small { font-size: 12px; color: var(--secondary-text-color); }
  .option.active { background: color-mix(in srgb, var(--av-violet) 35%, transparent); }
  .seg { display: flex; padding: 3px; gap: 3px; border-radius: 14px; background: var(--av-soft); }
  .seg button { flex: 1; display: flex; align-items: center; justify-content: center; gap: 6px; padding: 8px 12px; border-radius: 11px; font-size: 13px; color: var(--secondary-text-color); }
  .seg button.active { background: var(--av-soft2); color: var(--primary-text-color); }
  .seg ha-icon { --mdc-icon-size: 16px; }
  .lamps { display: flex; flex-direction: column; gap: 8px; overflow-y: auto; }
  .lamp { display: flex; flex-direction: column; gap: 8px; padding: 12px 14px; border-radius: 18px; background: var(--av-soft); }
  .lamp.off-line { opacity: .5; }
  .lamp-head { display: flex; align-items: center; gap: 10px; }
  .lamp-name { flex: 1; min-width: 0; display: flex; flex-direction: column; line-height: 1.25; }
  .lamp-name b { font-size: 14px; font-weight: 600; }
  .lamp-name span { font-size: 12px; color: var(--secondary-text-color); }
  .lamp-level { font-size: 14px; font-weight: 600; color: var(--secondary-text-color); font-variant-numeric: tabular-nums; }
  .lamp.on .lamp-level { color: color-mix(in srgb, var(--bulb) 80%, #fff); }
  .bulb { width: 34px; height: 34px; border-radius: 50%; display: grid; place-items: center; color: var(--secondary-text-color); background: var(--av-soft); transition: all .3s; }
  .lamp.on .bulb { color: var(--bulb); background: color-mix(in srgb, var(--bulb) 20%, transparent); }
  .wide-btn { display: flex; align-items: center; justify-content: center; gap: 8px; padding: 12px; border-radius: 16px; background: var(--av-soft); font-size: 14px; font-weight: 600; }
  /* ---- v0.35: premium cards ---- */
  /* dimmer pill: sharp edge, big level, auto ghost (dashed) */
  .pill .fill { background: color-mix(in srgb, var(--glow, #ffcc80) 24%, transparent); box-shadow: inset -2px 0 0 color-mix(in srgb, var(--glow, #ffcc80) 65%, #fff); transition: width .45s cubic-bezier(.2, .8, .2, 1); min-width: 0; }
  ha-card:not(.lit) .pill .fill, .pill .fill[style*="width:0%"] { box-shadow: none; }
  .pill-level { position: relative; flex: none; margin: 0 2px; font-size: 19px; font-weight: 500; font-variant-numeric: tabular-nums; color: var(--secondary-text-color); pointer-events: none; }
  ha-card.lit .pill-level { color: color-mix(in srgb, var(--glow) 75%, #fff); }
  .pill .ghost { position: absolute; top: 7px; bottom: 7px; width: 0; border-left: 2px dashed color-mix(in srgb, var(--av-green) 60%, #fff); pointer-events: none; }
  .pill .auto-pill { position: relative; }
  .pill-text .pill-state { display: inline; }
  /* room pill sub-buttons */
  .sub-btn { position: relative; flex: none; width: 36px; height: 36px; border-radius: 50%; display: grid; place-items: center; background: var(--av-soft); color: var(--secondary-text-color); }
  .sub-btn ha-icon { --mdc-icon-size: 18px; }
  .sub-btn.amber { color: var(--av-amber); background: color-mix(in srgb, var(--av-amber) 16%, transparent); }
  .sub-btn.sky { color: var(--avantium-covers-open, #4fc3f7); background: color-mix(in srgb, var(--avantium-covers-open, #4fc3f7) 16%, transparent); }
  .sub-btn.amb { color: var(--c); }
  .sub-btn.green { color: color-mix(in srgb, var(--av-green) 45%, #fff); background: color-mix(in srgb, var(--av-green) 24%, transparent); }
  .sub-btn.blue { color: #fff; background: var(--av-blue); }
  .sub-btn.batt, .chip.batt { color: var(--avantium-battery, #ffb547); background: color-mix(in srgb, var(--avantium-battery, #ffb547) 16%, transparent); }
  .sub-btn.batt.vide, .chip.batt.vide { color: var(--avantium-battery-empty, #ff6b6b); background: color-mix(in srgb, var(--avantium-battery-empty, #ff6b6b) 16%, transparent); }
  .chip.batt { animation: av-batt-in .4s ease; }
  .sub-btn.unreach, .chip.unreach { color: var(--avantium-unreachable, #b0b3bb); background: color-mix(in srgb, var(--avantium-unreachable, #b0b3bb) 14%, transparent); }
  .sub-btn.leak, .chip.leak { color: var(--avantium-danger-text, #ff8a80); background: color-mix(in srgb, var(--avantium-danger, #ef5350) 22%, transparent); animation: av-batt-in .4s ease; }
  /* Air quality: green while fine, orange or red when a measure is out of its recommendations. */
  .chip.air, .sub-btn.air-pill { color: var(--avantium-air-ok, #66bb6a); background: color-mix(in srgb, var(--avantium-air-ok, #66bb6a) 14%, transparent); font-variant-numeric: tabular-nums; }
  .chip.air.warn, .sub-btn.air-pill.warn { color: var(--avantium-air-warn, #ffb547); background: color-mix(in srgb, var(--avantium-air-warn, #ffb547) 16%, transparent); }
  .chip.air.alert, .sub-btn.air-pill.alert { color: var(--avantium-air-alert, #ff6b6b); background: color-mix(in srgb, var(--avantium-air-alert, #ff6b6b) 16%, transparent); }
  .chip.air .air-why { font-weight: 400; opacity: .85; }
  .sub-btn.air-pill { width: auto; min-width: 36px; padding: 0 10px 0 8px; border-radius: 18px; display: inline-flex; align-items: center; gap: 3px; font-size: 12px; font-weight: 600; white-space: nowrap; }
  .sub-btn.air-pill ha-icon { --mdc-icon-size: 16px; }
  .air-row { cursor: pointer; }
  .air-row > ha-icon { color: var(--avantium-air-ok, #66bb6a); }
  .air-row.warn > ha-icon, .air-row.warn .air-val { color: var(--avantium-air-warn, #ffb547); }
  .air-row.alert > ha-icon, .air-row.alert .air-val { color: var(--avantium-air-alert, #ff6b6b); }
  .air-row.off { opacity: .6; }
  .air-val { font-size: 15px; font-weight: 600; white-space: nowrap; font-variant-numeric: tabular-nums; }
  .air-card { display: flex; flex-direction: column; gap: 10px; }
  .air-top { display: flex; align-items: center; gap: 12px; }
  .air-ic { flex: none; width: 42px; height: 42px; border-radius: 50%; display: grid; place-items: center; color: var(--avantium-air-ok, #66bb6a); background: color-mix(in srgb, var(--avantium-air-ok, #66bb6a) 16%, transparent); --mdc-icon-size: 22px; }
  .warn .air-ic { color: var(--avantium-air-warn, #ffb547); background: color-mix(in srgb, var(--avantium-air-warn, #ffb547) 16%, transparent); }
  .alert .air-ic { color: var(--avantium-air-alert, #ff6b6b); background: color-mix(in srgb, var(--avantium-air-alert, #ff6b6b) 16%, transparent); }
  .air-t { flex: 1; min-width: 0; display: flex; flex-direction: column; line-height: 1.3; }
  .air-t b { font-size: 15px; font-weight: 600; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .air-t span { font-size: 12.5px; color: var(--secondary-text-color); }
  .air-big { font-size: 24px; font-weight: 600; font-variant-numeric: tabular-nums; }
  .air-hum { font-size: 14px; color: var(--secondary-text-color); font-variant-numeric: tabular-nums; }
  .air-pill-c { cursor: pointer; }
  .air-pill-c .pill-icon { color: var(--avantium-air-ok, #66bb6a); }
  .air-pill-c.warn .pill-icon, .air-pill-c.warn .air-val { color: var(--avantium-air-warn, #ffb547); }
  .air-pill-c.alert .pill-icon, .air-pill-c.alert .air-val { color: var(--avantium-air-alert, #ff6b6b); }
  .air-pill-c .air-val { padding-right: 10px; }
  .air-main { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 6px; }
  .air-gauge { position: relative; display: block; height: 6px; border-radius: 3px; overflow: visible; background: var(--av-soft); }
  .air-gauge i { position: absolute; top: 0; bottom: 0; }
  .air-gauge i:first-child { border-radius: 3px 0 0 3px; }
  .air-gauge i:last-of-type { border-radius: 0 3px 3px 0; }
  .air-gauge i.ok, .air-chart rect.ok { background: var(--avantium-air-ok, #66bb6a); fill: var(--avantium-air-ok, #66bb6a); }
  .air-gauge i.warn, .air-chart rect.warn { background: var(--avantium-air-warn, #ffb547); fill: var(--avantium-air-warn, #ffb547); }
  .air-gauge i.alert, .air-chart rect.alert { background: var(--avantium-air-alert, #ff6b6b); fill: var(--avantium-air-alert, #ff6b6b); }
  .air-gauge i { opacity: .55; }
  .air-gauge em { position: absolute; top: 50%; width: 12px; height: 12px; margin: -6px 0 0 -6px; border-radius: 50%; background: #fff; box-shadow: 0 0 0 3px var(--card-background-color, #1c1d20), 0 1px 3px rgba(0, 0, 0, .5); }
  .air-chev { flex: none; color: var(--secondary-text-color); --mdc-icon-size: 18px; transition: transform .2s; }
  .air-row.open .air-chev { transform: rotate(180deg); }
  .air-row.open { border-radius: 18px 18px 6px 6px; }
  .air-more { margin-top: -6px; padding: 10px 14px 12px; border-radius: 6px 6px 18px 18px; background: var(--av-soft); display: flex; flex-direction: column; gap: 10px; }
  .air-chart svg { display: block; width: 100%; height: 90px; border-radius: 10px; overflow: hidden; }
  .air-chart rect { opacity: .14; }
  .air-chart path { fill: none; stroke: var(--primary-text-color); stroke-width: 2; stroke-linejoin: round; }
  .air-plot { position: relative; touch-action: pan-y; cursor: crosshair; }
  .air-hover { position: absolute; inset: 0; pointer-events: none; }
  .air-line { position: absolute; top: 0; bottom: 0; width: 1px; margin-left: -.5px; background: var(--primary-text-color); opacity: .45; }
  .air-dot { position: absolute; width: 10px; height: 10px; margin: -5px 0 0 -5px; border-radius: 50%; background: #fff; box-shadow: 0 0 0 3px var(--card-background-color, #1c1d20), 0 1px 3px rgba(0, 0, 0, .5); }
  .air-tip { position: absolute; display: flex; align-items: baseline; gap: 6px; padding: 3px 9px; border-radius: 10px; white-space: nowrap; background: var(--card-background-color, #1c1d20); box-shadow: 0 2px 8px rgba(0, 0, 0, .35); font-size: 12px; font-variant-numeric: tabular-nums; }
  .air-tip small { color: var(--secondary-text-color); font-size: 11px; }
  .air-chart.empty { font-size: 12.5px; color: var(--secondary-text-color); padding: 18px 0; text-align: center; }
  .air-axis { display: flex; justify-content: space-between; gap: 8px; margin-top: 4px; font-size: 11px; color: var(--secondary-text-color); font-variant-numeric: tabular-nums; }
  @keyframes av-batt-in { from { opacity: 0; transform: scale(.9); } }
  .batt-row > ha-icon { color: var(--avantium-battery, #ffb547); }
  .batt-row.vide > ha-icon { color: var(--avantium-battery-empty, #ff6b6b); }
  .wide-btn.small { flex: none; padding: 8px 14px; font-size: 13px; background: var(--av-soft2); }
  .batt-hint { margin: 10px 4px 0; font-size: 12px; color: var(--secondary-text-color); line-height: 1.4; }
  /* presence: since when, countdown before switching off */
  .dot.pulse { animation: av-pulse 1.8s infinite; }
  @keyframes av-pulse { 0%, 100% { box-shadow: 0 0 0 0 color-mix(in srgb, var(--avantium-presence, #34c38f) 60%, transparent); } 60% { box-shadow: 0 0 0 6px transparent; } }
  .pill .lux { position: relative; flex: none; display: inline-flex; align-items: center; gap: 5px; height: 32px; padding: 0 11px; margin-right: 4px; border-radius: 16px; background: var(--av-soft); font-size: 12px; font-variant-numeric: tabular-nums; }
  .pill .lux ha-icon { --mdc-icon-size: 15px; color: var(--av-amber); }
  .countdown { position: relative; flex: none; width: 30px; height: 30px; margin-right: 6px; border-radius: 50%; display: grid; place-items: center; background: conic-gradient(var(--av-amber) calc(var(--left) * 360deg), var(--av-soft2) 0); }
  .countdown::after { content: ""; width: 22px; height: 22px; border-radius: 50%; background: var(--av-panel); }
  .chip .since { color: var(--secondary-text-color); font-weight: 400; }
  .chip.amber-soft { background: color-mix(in srgb, var(--av-amber) 16%, var(--av-panel)); color: var(--av-amber); }
  /* ambiance tiles: the active one takes its colour, each shows its palette */
  .tile { position: relative; overflow: hidden; }
  .tile .pal { position: absolute; left: 0; right: 0; bottom: 0; height: 5px; opacity: .9; }
  .tile.active, .sheet .tiles .tile.active { background: color-mix(in srgb, var(--c) 24%, var(--av-panel)); box-shadow: inset 0 0 18px -8px var(--c); }
  /* touch feedback (sober), off when the device asks for less motion */
  :is(.pill-icon, .head-icon, .sub-btn, .tile, .chip, .round, .pill-btn, .auto-pill, .lamp-pill, .option, .bulb, .wide-btn) { transition: transform .12s, background .3s, color .3s, box-shadow .45s; }
  :is(.pill-icon, .head-icon, .sub-btn, .tile, .chip:not(.static), .round, .pill-btn, .auto-pill, .lamp-pill, .option, .bulb, .wide-btn):active { transform: scale(.94); }
  ha-card.lit :is(.pill-icon.on, .head-icon.on) { box-shadow: 0 0 22px -6px var(--glow); }
  @media (prefers-reduced-motion: reduce) {
    ha-card *, ha-card *::after { transition: none !important; animation: none !important; }
    :is(.pill-icon, .head-icon, .sub-btn, .tile, .chip, .round, .pill-btn, .auto-pill, .lamp-pill, .option, .bulb, .wide-btn):active { transform: none; }
  }
  /* Apparence: forme */
  ha-card.shape-doux :is(.pill, .panel, .row, .row-slider, .cover-row, .msg, .tile) { border-radius: 16px; }
  ha-card.shape-doux :is(.pill-icon, .head-icon, .pill-btn, .round, .sub-btn, .chip, .lamp-pill, .auto-pill) { border-radius: 12px; }
  ha-card.shape-doux .bar { border-radius: 10px; }
  ha-card.shape-net :is(.pill, .panel, .row, .row-slider, .cover-row, .msg, .tile) { border-radius: 8px; }
  ha-card.shape-net :is(.pill-icon, .head-icon, .pill-btn, .round, .sub-btn, .chip, .lamp-pill, .auto-pill, .bar) { border-radius: 6px; }
  ha-card.shape-net .bar .fill::after { border-radius: 4px; }
  /* Apparence: fond */
  ha-card.bg-verre { --av-panel: color-mix(in srgb, var(--avantium-surface, var(--ha-card-background, var(--card-background-color, #222326))) 50%, transparent); }
  ha-card.bg-verre :is(.pill, .panel, .row, .row-slider, .cover-row, .msg, .tile, .chip) { -webkit-backdrop-filter: blur(14px); backdrop-filter: blur(14px); }
  ha-card.bg-teinte.lit { --av-panel: color-mix(in srgb, var(--glow) 15%, var(--avantium-surface, var(--ha-card-background, var(--card-background-color, #222326)))); }
  /* Apparence: densité */
  ha-card.dens-compact .pill { height: 44px; gap: 8px; border-radius: 22px; }
  ha-card.dens-compact .pill-icon { width: 34px; height: 34px; }
  ha-card.dens-compact :is(.pill-btn, .sub-btn) { width: 30px; height: 30px; }
  ha-card.dens-compact .pill-level { font-size: 16px; }
  ha-card.dens-compact .auto-pill { height: 26px; }
  ha-card.dens-compact .tile { height: 66px; }
  ha-card.dens-compact .panel { padding: 12px; gap: 10px; }
  ha-card.dens-mural .pill { height: 72px; gap: 14px; padding: 0 12px 0 8px; border-radius: 36px; }
  ha-card.dens-mural .pill-icon { width: 58px; height: 58px; }
  ha-card.dens-mural .pill-icon ha-icon { --mdc-icon-size: 28px; }
  ha-card.dens-mural :is(.pill-btn, .sub-btn) { width: 46px; height: 46px; }
  ha-card.dens-mural :is(.pill-btn, .sub-btn) ha-icon { --mdc-icon-size: 22px; }
  ha-card.dens-mural .pill-text b { font-size: 17px; }
  ha-card.dens-mural .pill-text span { font-size: 14px; }
  ha-card.dens-mural .pill-level { font-size: 26px; }
  ha-card.dens-mural .auto-pill { height: 38px; font-size: 14px; border-radius: 19px; }
  ha-card.dens-mural .tile { height: 104px; font-size: 15px; }
  ha-card.dens-mural .tile ha-icon { --mdc-icon-size: 32px; }
  ha-card.dens-mural .bar { height: 40px; border-radius: 20px; }
  ha-card.dens-mural .bar .fill { min-width: 40px; }
  ha-card.dens-mural .bar .fill::after { width: 36px; height: 36px; }
  ha-card.dens-mural .panel { padding: 20px; gap: 18px; }
  ha-card.dens-mural .chip { height: 44px; padding: 0 16px; font-size: 15px; border-radius: 22px; }
  ha-card.dens-mural :is(.head-icon, .round) { width: 50px; height: 50px; }
  ha-card.dens-mural .big-level { font-size: 26px; }
  ha-card.shape-doux:is(.dens-mural, .dens-compact) .pill { border-radius: 16px; }
  ha-card.shape-net:is(.dens-mural, .dens-compact) .pill { border-radius: 8px; }
`;
