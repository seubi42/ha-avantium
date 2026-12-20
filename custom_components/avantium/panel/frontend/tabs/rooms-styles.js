/** Styles of the "Pièces" tab (and of the house defaults in Général). */
export const STYLES = `
  select option, select optgroup { background-color: var(--card-background-color, #1c1f26); color: var(--primary-text-color, #e8eaed); }
  select option:checked { background-color: var(--primary-color, #03a9f4); color: #fff; }
  select option:disabled { color: var(--secondary-text-color, #9aa0a6); }
  :host { display: block; }
  /* A block that follows the house: everything stays readable, values in neutral grey. */
  .card.inherited { --av-fill: color-mix(in srgb, var(--secondary-text-color) 45%, transparent); }
  .card.inherited .toggle input:checked { background: color-mix(in srgb, var(--secondary-text-color) 60%, transparent); }
  .card.inherited .pref-head output, .card.inherited .temp-scale b { color: var(--secondary-text-color); }
  .custom-seg { margin-left: auto; }
  .custom-seg button.active.custom { background: color-mix(in srgb, var(--av-accent) 22%, transparent); color: var(--av-accent); }
  .search-box { display: flex; align-items: center; gap: 8px; background: var(--av-soft); border-radius: 14px; padding: 0 12px; margin: 8px 0; }
  .search-box input { flex: 1; border: 0; background: transparent; color: inherit; font: inherit; height: 40px; outline: none; }
  .search-box ha-icon { --mdc-icon-size: 20px; opacity: .6; }
  .hit { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; padding: 8px 0; }
  .hit .eq-name { flex: 1 1 200px; min-width: 0; }
  .hit .sel { width: auto; flex: 0 0 170px; }
  .add-foot { display: flex; align-items: center; justify-content: space-between; gap: 8px; margin-top: 10px; }
  .wiz-room .kind-head .spacer { flex: 1; }
  .wiz-room .kind-head .small-btn { margin-left: 6px; }
  .busy { opacity: .7; pointer-events: none; transition: opacity .2s; }
  .small { font-size: 12px; }
  .btn.wide { width: 100%; box-sizing: border-box; margin-top: 8px; }
  .sub-hint { margin: 14px 0 2px; font-weight: 500; }
  .pref-title { font-size: 14px; font-weight: 500; margin: 18px 0 4px; }
  .prio .order-row { cursor: default; }
  .prio .order-row.unused { opacity: .45; }
  .prio-n { width: 20px; text-align: center; font-weight: 600; color: var(--secondary-text-color); }
  .order-name small { display: block; font-size: 11px; color: var(--secondary-text-color); margin-top: 2px; }
  .card.wide { grid-column: 1 / -1; }
  .pref-select { font: inherit; font-size: 14px; color: var(--primary-text-color); background: var(--av-soft); border: none; border-radius: 10px; padding: 8px 10px; width: 100%; margin: 6px 0 2px; }
  .segmented { display: inline-flex; padding: 3px; border-radius: 14px; background: var(--av-soft); gap: 3px; margin-left: auto; }
  .segmented button { all: unset; cursor: pointer; display: flex; align-items: center; gap: 6px; padding: 7px 12px; border-radius: 11px; font-size: 13px; color: var(--secondary-text-color); white-space: nowrap; }
  .segmented button.active { background: var(--av-soft2); color: var(--primary-text-color); }
  .segmented ha-icon { --mdc-icon-size: 16px; }
  .dimmer-row { display: flex; align-items: baseline; gap: 12px; margin-top: 6px; }
  .big-level { font-size: 34px; font-weight: 300; font-variant-numeric: tabular-nums; }
  .prefs-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(220px, 1fr)); gap: 16px 28px; margin-top: 8px; transition: opacity .2s; }
  .prefs-cols { display: grid; grid-template-columns: repeat(auto-fit, minmax(300px, 1fr)); gap: 16px; align-items: start; }
  .prefs-cols .card { margin-bottom: 0; }
  /* Room preferences (8B): folded blocks, one line each; one open at a time. */
  .pref-families { display: flex; gap: 8px; flex-wrap: wrap; margin: 0 0 12px; }
  .pref-families button { all: unset; cursor: pointer; display: inline-flex; align-items: center; gap: 8px; padding: 9px 16px; border-radius: 999px; font-size: 14px; font-weight: 500; color: var(--secondary-text-color); background: var(--av-soft); transition: background .2s, color .2s; --mdc-icon-size: 18px; }
  .pref-families button.active { background: var(--av-soft2, color-mix(in srgb, var(--primary-text-color) 14%, transparent)); color: var(--primary-text-color); }
  .pref-families button.active ha-icon { color: var(--av-accent); }
  .pref-families button:focus-visible { outline: 2px solid var(--av-accent); outline-offset: 2px; }
  .prefs-fold { display: flex; flex-direction: column; gap: 8px; margin-bottom: 12px; }
  .prefs-fold .card { margin: 0; padding: 12px 14px 12px 18px; transition: padding .2s; }
  .prefs-fold .card.open { padding: 18px 20px 20px; }
  .prefs-fold .card:not(.open) > :not(.kind-head) { display: none; }
  .prefs-fold .kind-head { flex-wrap: wrap; row-gap: 6px; }
  .prefs-fold .kind-head h2 { cursor: pointer; display: flex; flex-direction: column; gap: 2px; flex: 1 1 200px; min-width: 0; outline-offset: 4px; }
  .prefs-fold .card.open .kind-head { margin-bottom: 8px; }
  .fold-sum { font-size: 12.5px; font-weight: 400; color: var(--secondary-text-color); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .card.open .fold-sum { display: none; }
  .fold-btn { all: unset; cursor: pointer; order: 99; flex: none; width: 36px; height: 36px; border-radius: 50%; display: grid; place-items: center; color: var(--secondary-text-color); background: var(--av-soft); --mdc-icon-size: 20px; }
  .fold-btn ha-icon { transition: transform .2s; }
  .card.open .fold-btn ha-icon { transform: rotate(180deg); }
  .fold-btn:focus-visible { outline: 2px solid var(--av-accent); outline-offset: 2px; }
  .prefs-fold .card:not(.open) .kind-head > :is(.reset-btn, .segmented:not(.custom-seg)) { display: none; }
  .dim { opacity: .45; }
  .pref { margin: 12px 0 4px; }
  .pref-head { display: flex; justify-content: space-between; align-items: baseline; gap: 10px; font-size: 14px; }
  .pref-head label { min-width: 0; }
  .pref-head output { flex: none; white-space: nowrap; font-weight: 500; font-variant-numeric: tabular-nums; }
  .pref-toggle { margin: 6px 0 10px; }
  .toggle-row { display: flex; align-items: flex-start; gap: 16px; }
  /* Préférences › Affichage: sections of the room page */
  .sec-list { display: flex; flex-direction: column; gap: 6px; margin: 4px 0 8px; }
  .sec-row { display: flex; align-items: center; gap: 12px; padding: 8px 14px 8px 8px; border-radius: 16px; background: var(--av-soft, rgba(255,255,255,.06)); }
  .sec-row.off .sec-name, .sec-row.off > ha-icon { opacity: .5; }
  .sec-move { display: flex; flex-direction: column; gap: 2px; }
  .mini-round { all: unset; cursor: pointer; width: 26px; height: 20px; border-radius: 8px; display: grid; place-items: center; color: var(--secondary-text-color); }
  .mini-round ha-icon { --mdc-icon-size: 18px; }
  .mini-round:hover:not([disabled]) { background: var(--av-soft2, rgba(255,255,255,.12)); color: var(--primary-text-color); }
  .mini-round[disabled] { opacity: .25; cursor: default; }
  .mini-round:focus-visible { outline: 2px solid var(--av-accent, #ffb547); }
  .sec-name { flex: 1; min-width: 0; font-size: 14px; }
  .sec-name small { font-size: 12px; color: var(--secondary-text-color); }
  .sec-opt { display: inline-flex; align-items: center; gap: 8px; font-size: 12px; color: var(--secondary-text-color); cursor: pointer; }
  .sec-opt.dim { opacity: .45; }
  @media (max-width: 600px) { .sec-row { flex-wrap: wrap; } .sec-name { flex-basis: calc(100% - 80px); } .sec-opt { margin-left: 46px; } .sec-opt + .sec-opt { margin-left: 8px; } }
  .toggle-row .tr-text { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 2px; }
  .toggle-row .tr-title { font-size: 14px; cursor: pointer; }
  .toggle-row small { font-size: 12px; color: var(--secondary-text-color); line-height: 1.45; }
  .toggle-row .toggle { flex: none; margin-top: 2px; }
  .wake-times { display: grid; grid-template-columns: 1fr 1fr; gap: 10px; }
  .wake-time { display: flex; flex-direction: column; gap: 2px; font-size: 12px; color: var(--secondary-text-color); margin-top: 6px; }
  .wake-days { display: grid; grid-template-columns: repeat(auto-fill, minmax(118px, 1fr)); gap: 8px; margin-top: 6px; }
  .wake-day { display: flex; flex-direction: column; gap: 2px; padding: 8px 10px; border-radius: 14px; background: var(--av-soft); }
  .wake-day.off { opacity: .5; }
  .wake-day .time { margin-top: 4px; width: 100%; box-sizing: border-box; background: var(--av-soft2); font-size: 15px; }
  .wd-name { display: flex; align-items: center; gap: 6px; font-size: 13px; font-weight: 600; cursor: pointer; }
  .wd-name input { accent-color: var(--av-accent); margin: 0; }
  .time { margin-top: 8px; height: 38px; border-radius: 12px; border: none; background: var(--av-soft); color: var(--primary-text-color); padding: 0 10px; font-size: 16px; color-scheme: dark; }
  .temp-preview { margin: 14px 0 6px; }
  .temp-bar { position: relative; height: 16px; border-radius: 8px; }
  .wr-chart { display: grid; gap: 8px; margin: 10px 0 14px; }
  .wr-row { display: grid; grid-template-columns: minmax(110px, 180px) 1fr 150px; align-items: center; gap: 12px; font-size: 13px; }
  .wr-name { display: flex; align-items: center; gap: 8px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .wr-name i { flex: none; width: 10px; height: 10px; border-radius: 50%; }
  .wr-name b { font-weight: 500; }
  .wr-track { position: relative; height: 12px; border-radius: 6px; background: color-mix(in srgb, var(--primary-text-color) 8%, transparent); }
  .wr-span { position: absolute; top: 2px; bottom: 2px; border-radius: 4px; background: var(--c); }
  .wr-room { position: absolute; top: -3px; bottom: -3px; border-radius: 7px; border: 2px solid #fff; box-shadow: 0 0 6px rgba(0,0,0,.6); }
  .wsim-inline { display: inline-flex; align-items: center; gap: 6px; cursor: pointer; white-space: nowrap; }
  .wsim-inline input { margin: 0; accent-color: var(--av-accent); }
  .wsim-inline ha-icon { --mdc-icon-size: 15px; opacity: .7; }
  .wsim-led { display: flex; align-items: center; justify-content: flex-end; gap: 8px; margin: -4px 0 2px; font-size: 12px; color: var(--secondary-text-color); }
  .wsim-led select { font: inherit; color: var(--primary-text-color); background: var(--av-soft); border: none; border-radius: 8px; padding: 4px 8px; }
  .wr-val { font-size: 12px; color: var(--secondary-text-color); text-align: right; }
  .wr-presets { display: grid; grid-template-columns: repeat(auto-fit, minmax(240px, 1fr)); gap: 10px; margin-bottom: 6px; }
  .wr-btn { all: unset; cursor: pointer; display: flex; align-items: center; gap: 10px; padding: 10px 12px; border-radius: 12px; background: color-mix(in srgb, var(--primary-text-color) 6%, transparent); }
  .wr-btn span { display: flex; flex-direction: column; gap: 2px; }
  .wr-btn small { font-size: 11px; color: var(--secondary-text-color); }
  .wr-btn.on { background: color-mix(in srgb, var(--av-accent) 18%, transparent); box-shadow: inset 0 0 0 2px color-mix(in srgb, var(--av-accent) 70%, transparent); }
  .wr-btn[disabled] { opacity: .4; cursor: default; }
  .wr-btn:hover:not([disabled]) { background: color-mix(in srgb, var(--primary-text-color) 10%, transparent); }
  .temp-bar i { position: absolute; top: -4px; bottom: -4px; width: 3px; border-radius: 2px; background: #fff; box-shadow: 0 0 6px rgba(0,0,0,.6); transform: translateX(-50%); }
  .temp-preview.off .temp-bar i { display: none; }
  .temp-scale { position: relative; height: 34px; margin-top: 6px; font-size: 11px; color: var(--secondary-text-color); }
  .temp-scale span { position: absolute; top: 0; }
  .temp-scale span:first-child { left: 0; }
  .temp-scale span:nth-child(2) { transform: translateX(-50%); text-align: center; }
  .temp-scale span:last-child { right: 0; }
  .temp-scale b { color: var(--primary-text-color); font-weight: 500; }
  .temp-preview.off .temp-scale span:nth-child(2) { display: none; }
  .dist svg { width: 100%; height: auto; display: block; }
  .dist text { fill: var(--secondary-text-color); font-size: 11px; }
  .dist .g { stroke: var(--divider-color); stroke-width: 1; }
  .dist .now { stroke: var(--primary-color); stroke-dasharray: 4 4; stroke-width: 1.5; }
  .dist .now-t { fill: var(--primary-color); font-size: 10px; }
  .axis-label { text-align: right; font-size: 11px; color: var(--secondary-text-color); margin-top: -2px; }
  .zones { display: flex; flex-direction: column; margin-top: 8px; }
  .zone { display: grid; grid-template-columns: minmax(0, 1.2fr) 1fr 1fr; gap: 24px; align-items: center; padding: 8px 0; }
  @media (max-width: 760px) { .zone { grid-template-columns: 1fr; gap: 0; } }
  .zone-name { display: flex; gap: 10px; align-items: center; }
  .zone-name i { width: 12px; height: 12px; border-radius: 3px; flex: none; }
  .zone-name div { display: flex; flex-direction: column; }
  .zone-name a { color: var(--av-accent); cursor: pointer; }
  .center { text-align: center; margin: 16px 0; }
  .hidden { display: none !important; }
  .config-bar { display: flex; justify-content: flex-end; margin: 0 0 12px; }
  .manual-presence { margin: 6px 0 0; align-self: flex-start; }
  .usage { display: grid; grid-template-columns: repeat(auto-fill, minmax(270px, 1fr)); gap: 10px; }
  .ucard { position: relative; overflow: hidden; display: flex; align-items: center; gap: 12px; min-height: 64px; padding: 10px 12px; border-radius: 22px; cursor: pointer; background: var(--card-background-color); transition: background .3s; }
  .ucard.lit { background: linear-gradient(90deg, color-mix(in srgb, var(--glow) 16%, transparent) calc(var(--lvl) * 1%), transparent calc(var(--lvl) * 1%)), var(--card-background-color); }
  .ucard:hover { background-color: color-mix(in srgb, var(--card-background-color) 92%, white); }
  .uinfo { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 2px; }
  .uinfo b { font-size: 15px; font-weight: 500; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .uinfo span { font-size: 12px; color: var(--secondary-text-color); display: flex; align-items: center; gap: 5px; white-space: nowrap; }
  .uinfo span b { font-size: 12px; color: var(--glow); }
  .pdot { width: 7px; height: 7px; border-radius: 50%; background: var(--disabled-color, #666); display: inline-block; }
  .pdot.on { background: var(--avantium-presence, #66bb6a); box-shadow: 0 0 6px var(--avantium-presence, #66bb6a); }
  .plan-slot avantium-plan-card { --avantium-plan-max-height: 72vh; }
  .view-switch { display: flex; justify-content: flex-end; flex: none; }
  .usage-top { display: flex; align-items: center; gap: 10px; margin: 0 0 12px; }
  .house-sum { flex: 1; display: flex; align-items: center; gap: 12px; flex-wrap: wrap; min-height: 60px; padding: 10px 10px 10px 18px; box-sizing: border-box; border-radius: 24px; background: var(--card-background-color); }
  .hs-text { flex: 1 1 220px; display: flex; flex-direction: column; gap: 2px; min-width: 0; }
  .hs-text b { font-size: 15px; font-weight: 600; }
  .hs-text span { font-size: 12px; color: var(--secondary-text-color); }
  .house-sum .btn { flex: none; }
  .pbadge { position: absolute; top: 1px; right: 1px; width: 9px; height: 9px; border-radius: 50%; background: var(--disabled-color, #6b6c74); box-shadow: 0 0 0 2px var(--card-background-color); }
  .pbadge.on { background: var(--avantium-presence, #34c38f); }
  .view-switch .seg { display: inline-flex; gap: 3px; background: var(--av-soft); border-radius: 14px; padding: 3px; }
  .view-switch button { all: unset; cursor: pointer; display: inline-flex; align-items: center; gap: 6px; padding: 7px 12px; border-radius: 11px; font-size: 13px; color: var(--secondary-text-color); }
  .view-switch button.active { background: var(--av-soft2); color: var(--primary-text-color); }
  .view-switch ha-icon { --mdc-icon-size: 16px; }
  .usage-empty { display: flex; flex-direction: column; align-items: center; gap: 6px; padding: 40px; text-align: center; }
  .usage-empty ha-icon { --mdc-icon-size: 40px; color: var(--av-accent); }
  .order-list { display: flex; flex-direction: column; gap: 6px; margin-top: 8px; }
  .order-row { display: flex; align-items: center; gap: 10px; padding: 6px 8px 6px 4px; border-radius: 14px; background: var(--secondary-background-color, #262a33); user-select: none; }
  .order-row.fav { background: color-mix(in srgb, var(--c) 12%, var(--secondary-background-color, #262a33)); }
  .order-row.dragging { opacity: .85; box-shadow: 0 8px 24px rgba(0,0,0,.45); transform: scale(1.01); }
  .order-row .grip { cursor: grab; touch-action: none; color: var(--secondary-text-color); display: flex; padding: 4px; }
  .order-row.dragging .grip { cursor: grabbing; }
  .order-icon { width: 32px; height: 32px; border-radius: 50%; display: flex; align-items: center; justify-content: center; background: color-mix(in srgb, var(--c) 22%, transparent); color: var(--c); --mdc-icon-size: 18px; }
  .order-name { flex: 1; font-size: 14px; }
  .order-tag { font-size: 11px; color: var(--secondary-text-color); padding: 2px 8px; border-radius: 10px; background: rgba(255,255,255,.06); }
  .order-btn { border: none; background: none; color: var(--secondary-text-color); cursor: pointer; padding: 2px; display: flex; border-radius: 8px; }
  .order-btn:hover:not([disabled]) { background: rgba(255,255,255,.08); color: var(--primary-text-color); }
  .order-btn[disabled] { opacity: .25; cursor: default; }
  .order-row.hidden-amb { background: color-mix(in srgb, var(--secondary-background-color, #262a33) 40%, transparent); }
  .order-row.hidden-amb .order-icon, .order-row.hidden-amb .order-name { opacity: .45; }
  .order-btn.eye { padding: 6px; }
  .order-btn.eye[aria-pressed="true"] { color: var(--avantium-warning, #ffb74d); }
  dialog.yaml-pop { border: none; border-radius: 20px; padding: 18px; width: min(520px, 92vw); background: var(--card-background-color, #1c1f26); color: var(--primary-text-color); box-shadow: 0 20px 60px rgba(0,0,0,.5); }
  dialog.yaml-pop::backdrop, dialog.cmd-pop::backdrop { background: rgba(0,0,0,.55); }
  @media (max-width: 600px) {
    dialog.yaml-pop, dialog.cmd-pop { width: 100vw; max-width: 100vw; margin: auto 0 0; border-radius: 28px 28px 0 0; padding-bottom: calc(18px + env(safe-area-inset-bottom, 0px)); max-height: 90vh; box-sizing: border-box; }
  }
  dialog.cmd-pop { border: none; border-radius: 20px; padding: 18px; width: min(560px, 94vw); background: var(--card-background-color, #1c1f26); color: var(--primary-text-color); box-shadow: 0 20px 60px rgba(0,0,0,.5); }
  .cmd-head { display: flex; gap: 12px; align-items: flex-start; margin-bottom: 12px; }
  .cmd-head ha-icon { color: var(--av-accent); }
  .cmd-title { font-size: 16px; font-weight: 500; margin-bottom: 2px; }
  .learn { display: flex; align-items: center; gap: 10px; padding: 10px 12px; border-radius: 14px; font-size: 13px; background: var(--secondary-background-color); color: var(--secondary-text-color); margin-bottom: 12px; transition: background .3s; }
  .learn.hit { background: color-mix(in srgb, var(--avantium-ok, #66bb6a) 20%, var(--secondary-background-color)); color: var(--primary-text-color); }
  .learn.hit ha-icon { color: var(--avantium-ok, #66bb6a); }
  .gestures { display: flex; flex-direction: column; gap: 8px; max-height: 50vh; overflow: auto; }
  .gesture { display: flex; align-items: center; justify-content: space-between; gap: 12px; padding: 10px 12px; border-radius: 14px; background: var(--secondary-background-color); transition: background .3s, box-shadow .3s; }
  .gesture > div { display: flex; flex-direction: column; min-width: 0; }
  .gesture .eid { font-size: 11px; color: var(--secondary-text-color); }
  .gesture.hit { background: color-mix(in srgb, var(--avantium-ok, #66bb6a) 22%, var(--secondary-background-color)); box-shadow: 0 0 0 2px var(--avantium-ok, #66bb6a) inset; }
  .gesture select { font: inherit; font-size: 13px; color: var(--primary-text-color); background: var(--card-background-color); border: none; border-radius: 10px; padding: 8px 10px; min-width: 200px; }
  .cmd-note { margin-right: auto; align-self: center; }
  .cmd-btn ha-icon { --mdc-icon-size: 16px; }
  .yaml-head { display: flex; gap: 12px; align-items: flex-start; margin-bottom: 12px; }
  .yaml-head ha-icon { color: var(--av-accent); }
  .yaml-title { font-size: 16px; font-weight: 500; margin-bottom: 2px; }
  dialog.yaml-pop textarea { width: 100%; box-sizing: border-box; border: none; border-radius: 12px; padding: 12px; background: var(--secondary-background-color, #262a33); color: var(--primary-text-color); font: 13px/1.5 ui-monospace, Consolas, monospace; resize: vertical; }
  .yaml-actions { display: flex; justify-content: flex-end; gap: 8px; margin-top: 12px; }
  .yaml-actions button { display: inline-flex; align-items: center; gap: 6px; height: 34px; padding: 0 14px; border: none; border-radius: 17px; background: var(--secondary-background-color, #262a33); color: var(--primary-text-color); font: inherit; font-size: 13px; cursor: pointer; }
  .yaml-actions button[data-yaml="copy"] { background: var(--av-accent); color: var(--av-on-accent); font-weight: 600; }
  .yaml-actions ha-icon { --mdc-icon-size: 16px; }
  .pref-title .curve-reset { float: right; font-weight: 400; }
  .reeval-row { display: flex; align-items: center; gap: 12px; margin-top: 16px; flex-wrap: wrap; }
  .reeval-row .hint { flex: 1; min-width: 200px; margin: 0; }
  .reeval-btn { all: unset; cursor: pointer; display: inline-flex; align-items: center; gap: 8px; height: 38px; padding: 0 16px; border-radius: 19px;
    background: var(--av-soft); color: var(--primary-text-color); font-size: 13px; font-weight: 500; }
  .reeval-btn:hover { background: var(--av-soft2); }
  .reeval-btn ha-icon { --mdc-icon-size: 18px; }
  .reset-btn { all: unset; cursor: pointer; margin-left: auto; display: inline-flex; align-items: center; gap: 5px; padding: 5px 10px; border-radius: 14px; font-size: 12px; color: var(--secondary-text-color); background: transparent; }
  .reset-btn:hover:not([disabled]) { background: var(--av-soft); }
  .reset-btn ha-icon { --mdc-icon-size: 15px; }
  .reset-btn:hover:not([disabled]) { color: var(--primary-text-color); }
  .reset-btn[disabled] { opacity: .35; cursor: default; }
  .kind-head .reset-btn + .segmented, .kind-head .reset-btn + * { margin-left: 8px; }
  .subtabs { display: inline-flex; gap: 3px; padding: 3px; margin: 0 0 16px; border-radius: 14px; background: var(--av-soft); max-width: 100%; overflow-x: auto; scrollbar-width: none; box-sizing: border-box; }
  .subtabs button { all: unset; cursor: pointer; flex: none; display: inline-flex; align-items: center; gap: 7px; padding: 8px 14px; border-radius: 11px; font-size: 13px; color: var(--secondary-text-color); white-space: nowrap; }
  .subtabs button.active { background: var(--av-soft2); color: var(--primary-text-color); }
  .subtabs ha-icon { --mdc-icon-size: 17px; }
  .more-equipment { margin: 0 0 16px; }
  .icon-btn.info:hover { color: var(--primary-color); }
  .icon-btn.mini { width: 24px; height: 24px; }
  .icon-btn.mini ha-icon { --mdc-icon-size: 14px; }
  .engine-card { position: relative; overflow: hidden; margin-bottom: 16px; transition: box-shadow .4s, border-color .4s; }
  .engine-card.on { border-color: color-mix(in srgb, var(--glow) 55%, var(--divider-color)); box-shadow: 0 0 40px -14px var(--glow); }
  .engine-card::before { content: ""; position: absolute; inset: -40% auto auto -10%; width: 360px; height: 360px; border-radius: 50%; background: radial-gradient(circle, color-mix(in srgb, var(--glow) 22%, transparent), transparent 70%); pointer-events: none; opacity: 0; transition: opacity .5s; }
  .engine-card.on::before { opacity: 1; }
  .engine-top { position: relative; display: flex; align-items: center; gap: 16px; flex-wrap: wrap; }
  .power { all: unset; cursor: pointer; width: 64px; height: 64px; border-radius: 50%; display: grid; place-items: center; background: var(--secondary-background-color); color: var(--secondary-text-color); transition: all .25s; }
  .power ha-icon { --mdc-icon-size: 30px; }
  .power:hover { filter: brightness(1.2); }
  .power[disabled] { opacity: .4; cursor: default; }
  .engine-card.on .power { background: var(--glow); color: #1a1a1a; border-color: transparent; box-shadow: 0 0 24px -4px var(--glow); }
  .engine-state { flex: 1; min-width: 220px; display: flex; flex-direction: column; gap: 6px; }
  .engine-title { font-size: 24px; font-weight: 300; display: flex; align-items: center; gap: 12px; flex-wrap: wrap; }
  .engine-title .muted { font-size: 20px; }
  .amb-pill { display: inline-flex; align-items: center; gap: 6px; font-size: 12px; font-weight: 500; padding: 4px 10px 4px 8px; border-radius: 999px; background: color-mix(in srgb, var(--c) 18%, transparent); color: var(--c); }
  .amb-pill ha-icon { --mdc-icon-size: 15px; }
  .engine-reason { display: flex; align-items: center; gap: 6px; font-size: 13px; color: var(--secondary-text-color); }
  .engine-reason ha-icon { --mdc-icon-size: 16px; }
  .control-seg { margin-left: auto; }
  .engine-hint { position: relative; margin: 14px 0 4px; }
  .amb-label { position: relative; font-size: 12px; text-transform: uppercase; letter-spacing: .08em; color: var(--secondary-text-color); margin: 16px 0 8px; }
  .ambiances { position: relative; display: flex; flex-wrap: wrap; gap: 8px; }
  .amb { all: unset; cursor: pointer; display: inline-flex; align-items: center; gap: 8px; padding: 6px 14px 6px 6px; border-radius: 999px; font-size: 13px; background: var(--av-soft); transition: all .2s; }
  .amb:hover { background: var(--av-soft2); }
  .amb-dot { width: 26px; height: 26px; border-radius: 50%; display: grid; place-items: center; background: color-mix(in srgb, var(--c) 25%, transparent); color: var(--c); }
  .amb-dot ha-icon { --mdc-icon-size: 15px; }
  .amb.active { background: color-mix(in srgb, var(--c) 14%, var(--card-background-color)); box-shadow: 0 0 18px -6px var(--c); }
  .amb.active .amb-dot { background: var(--c); color: #1a1a1a; }
  .white-pref { position: relative; margin-top: 14px; }
  .effects { position: relative; display: flex; flex-wrap: wrap; gap: 8px; margin-top: 8px; }
  .effect { display: inline-flex; align-items: center; gap: 6px; font-size: 12px; padding: 4px 10px; border-radius: 8px; background: var(--secondary-background-color); color: var(--secondary-text-color); }
  .effect b { color: var(--primary-text-color); font-weight: 500; }
  .effect ha-icon { --mdc-icon-size: 14px; }
  .ufoot { display: flex; align-items: center; gap: 8px; margin-top: 12px; }
  .umode { font-size: 12px; color: var(--secondary-text-color); }
  .upower { all: unset; cursor: pointer; flex: none; width: 42px; height: 42px; border-radius: 50%; position: relative; display: grid; place-items: center; background: rgba(255,255,255,.06); color: var(--secondary-text-color); transition: all .2s; }
  .upower ha-icon { --mdc-icon-size: 20px; }
  .ucover { all: unset; cursor: pointer; flex: none; height: 36px; padding: 0 12px 0 10px; border-radius: 18px; display: inline-flex; align-items: center; gap: 6px; font-size: 12px; font-variant-numeric: tabular-nums; color: var(--avantium-covers-muted, #8a93a3); background: var(--av-soft); transition: all .2s; }
  .ucover ha-icon { --mdc-icon-size: 18px; }
  .ucover.open { color: var(--avantium-covers-open, #4fc3f7); background: color-mix(in srgb, var(--avantium-covers-open, #4fc3f7) 14%, transparent); }
  .ucover.partial span { font-weight: 600; }
  .ulock { flex: none; height: 36px; min-width: 36px; padding: 0 8px; box-sizing: border-box; border-radius: 19px; display: inline-flex; align-items: center; justify-content: center; gap: 3px; font-size: 12px; background: var(--secondary-background-color); color: var(--secondary-text-color); }
  .ulock ha-icon { --mdc-icon-size: 18px; }
  .ulock.open { color: var(--avantium-accent, #ffb74d); background: color-mix(in srgb, var(--avantium-accent, #ffb74d) 14%, var(--secondary-background-color)); }
  .ulock.unknown { opacity: .6; }
  .ubatt { flex: none; height: 36px; min-width: 36px; padding: 0 8px; box-sizing: border-box; border-radius: 19px; display: inline-flex; align-items: center; justify-content: center; gap: 3px; font-size: 12px; color: var(--avantium-battery, #ffb547); background: color-mix(in srgb, var(--avantium-battery, #ffb547) 14%, var(--secondary-background-color)); animation: av-batt-in .4s ease; }
  .ubatt ha-icon { --mdc-icon-size: 18px; }
  .ubatt.vide { color: var(--avantium-battery-empty, #ff6b6b); background: color-mix(in srgb, var(--avantium-battery-empty, #ff6b6b) 14%, var(--secondary-background-color)); }
  @keyframes av-batt-in { from { opacity: 0; transform: scale(.85); } }
  .uair { flex: none; height: 28px; padding: 0 9px 0 6px; box-sizing: border-box; border-radius: 14px; display: inline-flex; align-items: center; gap: 2px; font-size: 12px; font-weight: 600; white-space: nowrap; font-variant-numeric: tabular-nums; color: var(--avantium-air-ok, #66bb6a); background: color-mix(in srgb, var(--avantium-air-ok, #66bb6a) 13%, transparent); }
  .uair ha-icon { --mdc-icon-size: 15px; }
  .uair.dot { width: 10px; height: 10px; padding: 0; border-radius: 50%; background: var(--avantium-air-ok, #66bb6a); box-shadow: 0 0 0 3px color-mix(in srgb, var(--avantium-air-ok, #66bb6a) 22%, transparent); margin: 0 4px; }
  .uair.warn, .rh-air.warn { color: var(--avantium-air-warn, #ffb547); background: color-mix(in srgb, var(--avantium-air-warn, #ffb547) 15%, transparent); }
  .uair.alert, .rh-air.alert { color: var(--avantium-air-alert, #ff6b6b); background: color-mix(in srgb, var(--avantium-air-alert, #ff6b6b) 15%, transparent); }
  .rh-air { display: inline-flex; align-items: center; gap: 3px; height: 22px; padding: 0 9px 0 6px; margin-left: 4px; border: 0; border-radius: 11px; font: inherit; font-size: 12px; font-weight: 600; cursor: pointer; white-space: nowrap; font-variant-numeric: tabular-nums; color: var(--avantium-air-ok, #66bb6a); background: color-mix(in srgb, var(--avantium-air-ok, #66bb6a) 13%, transparent); }
  .rh-air ha-icon { --mdc-icon-size: 15px; }
  .rh-batt { display: inline-flex; align-items: center; gap: 4px; height: 22px; padding: 0 9px 0 6px; margin-left: 4px; border: 0; border-radius: 11px; font: inherit; font-size: 12px; font-weight: 600; cursor: pointer; color: var(--avantium-battery, #ffb547); background: color-mix(in srgb, var(--avantium-battery, #ffb547) 15%, transparent); }
  .rh-batt ha-icon, .rh-leak ha-icon { --mdc-icon-size: 15px; }
  .rh-leak { display: inline-flex; align-items: center; gap: 4px; height: 22px; padding: 0 9px 0 6px; margin-left: 4px; border-radius: 11px; font-size: 12px; font-weight: 600; color: var(--avantium-danger-text, #ff8a80); background: color-mix(in srgb, var(--avantium-danger, #ef5350) 20%, transparent); }
  .ubatt.leak { color: var(--avantium-danger-text, #ff8a80); background: color-mix(in srgb, var(--avantium-danger, #ef5350) 20%, var(--secondary-background-color)); }
  .rh-batt.unreach, .ubatt.unreach { color: var(--avantium-unreachable, #b0b3bb); background: color-mix(in srgb, var(--avantium-unreachable, #b0b3bb) 14%, var(--secondary-background-color)); }
  .rh-batt.vide { color: var(--avantium-battery-empty, #ff6b6b); background: color-mix(in srgb, var(--avantium-battery-empty, #ff6b6b) 15%, transparent); }
  /* Configuration: air quality of the room */
  .air-count { margin-left: auto; font-size: 12px; font-weight: 600; padding: 3px 10px; border-radius: 11px; color: var(--avantium-air-ok, #66bb6a); background: color-mix(in srgb, var(--avantium-air-ok, #66bb6a) 14%, transparent); }
  .air-count.warn { color: var(--avantium-air-warn, #ffb547); background: color-mix(in srgb, var(--avantium-air-warn, #ffb547) 15%, transparent); }
  .air-count.alert { color: var(--avantium-air-alert, #ff6b6b); background: color-mix(in srgb, var(--avantium-air-alert, #ff6b6b) 15%, transparent); }
  .air-list { display: flex; flex-direction: column; gap: 8px; margin-top: 10px; }
  .air-eq { display: flex; align-items: center; flex-wrap: wrap; gap: 12px; padding: 10px 14px; border-radius: 16px; background: var(--av-soft, rgba(127,127,127,.08)); }
  .air-eq.off { opacity: .7; }
  .air-ic { flex: none; width: 36px; height: 36px; border-radius: 50%; display: grid; place-items: center; background: var(--av-soft2, rgba(127,127,127,.14)); color: var(--secondary-text-color); }
  .air-ic ha-icon { --mdc-icon-size: 19px; }
  .air-ic.ok { color: var(--avantium-air-ok, #66bb6a); }
  .air-ic.warn { color: var(--avantium-air-warn, #ffb547); background: color-mix(in srgb, var(--avantium-air-warn, #ffb547) 16%, transparent); }
  .air-ic.alert { color: var(--avantium-air-alert, #ff6b6b); background: color-mix(in srgb, var(--avantium-air-alert, #ff6b6b) 16%, transparent); }
  .air-name { flex: 1 1 160px; min-width: 0; display: flex; flex-direction: column; line-height: 1.3; }
  .air-name b { font-weight: 600; }
  .air-name small { font-size: 12px; color: var(--secondary-text-color); }
  .air-v { min-width: 64px; text-align: right; font-size: 14px; font-weight: 600; white-space: nowrap; font-variant-numeric: tabular-nums; }
  .air-v.warn { color: var(--avantium-air-warn, #ffb547); }
  .air-v.alert { color: var(--avantium-air-alert, #ff6b6b); }
  .air-eq select { flex: 0 1 240px; min-width: 0; height: 32px; padding: 0 10px; border: 0; border-radius: 10px; background: var(--av-soft2, rgba(127,127,127,.14)); color: var(--primary-text-color); font: inherit; font-size: 13px; }
  .air-sync { margin-top: 14px; }
  @media (max-width: 600px) { .air-eq select { flex: 1 1 100%; } }
  /* Configuration: cells and batteries of the room */
  .batt-count { margin-left: auto; font-size: 12px; font-weight: 600; padding: 3px 10px; border-radius: 11px; color: var(--avantium-battery, #ffb547); background: color-mix(in srgb, var(--avantium-battery, #ffb547) 15%, transparent); }
  .batt-count.vide { color: var(--avantium-battery-empty, #ff6b6b); background: color-mix(in srgb, var(--avantium-battery-empty, #ff6b6b) 15%, transparent); }
  .batt-list { display: flex; flex-direction: column; gap: 8px; margin-top: 10px; }
  .batt-eq { padding: 12px 14px; border-radius: 16px; background: var(--av-soft, rgba(127,127,127,.08)); }
  .batt-eq.alert { background: color-mix(in srgb, var(--avantium-battery, #ffb547) 9%, var(--av-soft, rgba(127,127,127,.08))); }
  .batt-eq.ignored { opacity: .62; }
  .batt-top { display: flex; align-items: center; gap: 12px; }
  .batt-ic { flex: none; width: 36px; height: 36px; border-radius: 50%; display: grid; place-items: center; background: var(--av-soft2, rgba(127,127,127,.14)); color: var(--secondary-text-color); }
  .batt-ic ha-icon { --mdc-icon-size: 19px; }
  .batt-ic.ok, .batt-ic.charge { color: var(--avantium-presence, #66bb6a); }
  .batt-ic.bas { color: var(--avantium-battery, #ffb547); background: color-mix(in srgb, var(--avantium-battery, #ffb547) 16%, transparent); }
  .batt-ic.vide { color: var(--avantium-battery-empty, #ff6b6b); background: color-mix(in srgb, var(--avantium-battery-empty, #ff6b6b) 16%, transparent); }
  .batt-name { flex: 1; min-width: 0; display: flex; flex-direction: column; line-height: 1.3; }
  .batt-name b { font-weight: 600; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .batt-name small { font-size: 12px; color: var(--secondary-text-color); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .batt-level { flex: none; display: flex; align-items: center; gap: 8px; }
  .batt-gauge { width: 64px; height: 8px; border-radius: 4px; background: var(--av-soft2, rgba(127,127,127,.18)); overflow: hidden; }
  .batt-gauge i { display: block; height: 100%; border-radius: 4px; background: var(--avantium-presence, #66bb6a); }
  .batt-gauge.bas i { background: var(--avantium-battery, #ffb547); }
  .batt-gauge.vide i { background: var(--avantium-battery-empty, #ff6b6b); }
  .batt-gauge.muted i { background: var(--disabled-color, #777); }
  .batt-val { min-width: 42px; text-align: right; font-size: 13px; font-weight: 600; white-space: nowrap; }
  .batt-val.bas { color: var(--avantium-battery, #ffb547); }
  .batt-val.vide { color: var(--avantium-battery-empty, #ff6b6b); }
  .batt-ctrl { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; margin-top: 10px; padding-left: 48px; }
  .batt-seg { display: inline-flex; gap: 3px; padding: 3px; border-radius: 13px; background: var(--av-soft2, rgba(127,127,127,.14)); }
  .batt-seg button { display: inline-flex; align-items: center; gap: 5px; padding: 6px 10px; border: 0; border-radius: 10px; background: none; color: var(--secondary-text-color); font: inherit; font-size: 12.5px; cursor: pointer; }
  .batt-seg button.active { background: var(--card-background-color, #2a2b2e); color: var(--primary-text-color); }
  .batt-seg ha-icon { --mdc-icon-size: 15px; }
  .batt-ctrl input.batt-ref, .batt-ctrl select, .batt-house select { height: 32px; padding: 0 10px; border: 0; border-radius: 10px; background: var(--av-soft2, rgba(127,127,127,.14)); color: var(--primary-text-color); font: inherit; font-size: 13px; }
  .batt-ctrl input.batt-ref { width: 170px; }
  .batt-facts { margin: 8px 0 0 48px; font-size: 12px; color: var(--secondary-text-color); }
  .batt-foot { margin-top: 12px; }
  .batt-house { display: flex; align-items: center; gap: 12px; }
  .batt-house > span { flex: 1; display: flex; flex-direction: column; line-height: 1.35; }
  .batt-house small { font-size: 12px; color: var(--secondary-text-color); }
  @media (max-width: 600px) { .batt-ctrl, .batt-facts { padding-left: 0; margin-left: 0; } }
  .upower.on { background: var(--glow); color: #1a1a1a; box-shadow: 0 0 16px -4px var(--glow); }
  .sched-card { --pc: var(--avantium-schedule-presence, #4fc3f7); --sc: var(--avantium-schedule-sleep, #9575cd); }
  .sched-tools { display: flex; align-items: center; gap: 12px; flex-wrap: wrap; margin-bottom: 14px; }
  .sched-tools .segmented { margin-left: 0; }
  .sched-tools .spacer { flex: 1; }
  .tpl-label { font-size: 13px; color: var(--secondary-text-color); }
  .sched-tools select { font: inherit; font-size: 13px; color: var(--primary-text-color); background: var(--av-soft); border: none; border-radius: 12px; padding: 7px 10px; }
  .lg { display: inline-block; width: 12px; height: 12px; border-radius: 4px; }
  .lg.presence { background: var(--pc); }
  .lg.sleep { background: var(--sc); }
  .lg.both { background: linear-gradient(135deg, var(--pc) 50%, var(--sc) 50%); }
  .lg.nowlg { background: transparent; box-shadow: inset 0 0 0 2px #fff; }
  .sched { user-select: none; touch-action: none; }
  .sched-hours { position: relative; height: 18px; margin-left: 46px; margin-right: 34px; font-size: 11px; color: var(--secondary-text-color); }
  .sched-hours span { position: absolute; transform: translateX(-50%); }
  .sched-hours span:first-child { display: none; }
  .sched-row { display: flex; align-items: center; gap: 8px; margin-bottom: 4px; }
  .sched-row .day { width: 38px; font-size: 13px; color: var(--secondary-text-color); }
  .sched-row.today .day { color: var(--primary-text-color); font-weight: 600; }
  .cells { flex: 1; display: grid; grid-template-columns: repeat(48, 1fr); gap: 2px; }
  .cell { height: 26px; border-radius: 4px; background: var(--secondary-background-color); cursor: crosshair; transition: background .12s; }
  .cell.h3 { box-shadow: inset 1px 0 0 rgba(255,255,255,.08); }
  .cell:hover { filter: brightness(1.4); }
  .cell.p { background: color-mix(in srgb, var(--pc) 75%, transparent); }
  .cell.s { background: color-mix(in srgb, var(--sc) 75%, transparent); }
  .no-sleep .cell.s:not(.p) { background: var(--secondary-background-color); }
  .no-sleep .cell.p.s { background: color-mix(in srgb, var(--pc) 75%, transparent); }
  .cell.p.s { background: linear-gradient(135deg, color-mix(in srgb, var(--pc) 80%, transparent) 50%, color-mix(in srgb, var(--sc) 80%, transparent) 50%); }
  .cell.now { box-shadow: inset 0 0 0 2px #fff; }
  .sched[data-brush=presence] .cell:hover { outline: 1px solid var(--pc); }
  .sched[data-brush=sleep] .cell:hover { outline: 1px solid var(--sc); }
  .copy-day { opacity: .5; }
  .copy-day:hover { opacity: 1; }
  .sched-legend { display: flex; gap: 18px; flex-wrap: wrap; font-size: 12px; color: var(--secondary-text-color); margin: 12px 0 6px 46px; }
  .sched-legend span { display: inline-flex; align-items: center; gap: 6px; }
  .sched-prefs { margin-top: 12px; }
  .sched-save { display: none; align-items: center; gap: 10px; margin-top: 14px; padding: 10px 14px; border-radius: 16px; background: color-mix(in srgb, var(--av-accent) 12%, transparent); }
  .sched-save.show { display: flex; }
  .sched-save span { flex: 1; font-size: 13px; }
  .ha-ent { display: flex; align-items: center; gap: 10px; padding: 8px 0; }
  .ha-ent > ha-icon { --mdc-icon-size: 20px; color: var(--secondary-text-color); }
  .ha-ent span { flex: 1; display: flex; flex-direction: column; min-width: 0; font-size: 13px; }
  .ha-ent small { color: var(--secondary-text-color); font-size: 11px; overflow: hidden; text-overflow: ellipsis; }
  .pilot-bar { display: flex; align-items: center; gap: 12px; flex-wrap: wrap; margin-bottom: 14px; }
  .pilot-bar .segmented { margin-left: 0; }
  .pilot-bar .hint { flex: 1; display: inline-flex; align-items: center; gap: 4px; }
  .pilot-bar .hint ha-icon { --mdc-icon-size: 14px; }
  .pilot-cards { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 14px; margin-bottom: 16px; }
  .pilot-cards.compact { grid-template-columns: repeat(auto-fill, minmax(260px, 1fr)); }
  .pilot-cards.detaille .slot:first-child, .pilot-cards.detaille .slot:nth-child(2) { grid-column: 1 / -1; }
  .wide-slot { grid-column: 1 / -1; }
  /* One column, centred, on every screen (Seb prefers it to the two-column layout). */
  .pilot-main { max-width: 560px; margin: 0 auto 16px; }
  .pilot-covers { display: flex; flex-direction: column; gap: 10px; }
  .cards-row { display: grid; grid-template-columns: 220px minmax(0, 1fr) minmax(0, 1fr); gap: 20px; align-items: start; padding: 18px 0; }
  .cards-label { display: flex; flex-direction: column; gap: 4px; }
  .cards-label b { font-size: 15px; } .cards-label small { font-size: 12px; color: var(--secondary-text-color); line-height: 1.4; }
  .cards-label code { font-size: 11px; color: var(--secondary-text-color); margin-top: 4px; }
  @media (max-width: 900px) { .cards-row { grid-template-columns: 1fr; } }
  .slot-bar { display: flex; align-items: center; justify-content: space-between; font-size: 11px; text-transform: uppercase; letter-spacing: .08em; color: var(--secondary-text-color); margin: 0 6px 6px; }
  .slot-bar .icon-btn { opacity: .55; }
  .slot:hover .slot-bar .icon-btn { opacity: 1; }
  @media (max-width: 760px) { .pilot-cards { grid-template-columns: 1fr; } }
  .pilot-notice { background: color-mix(in srgb, var(--avantium-simulation, #9c27b0) 10%, transparent); }
  .pilot-notice ha-icon { color: var(--avantium-simulation, #ce93d8); }
  .pilot-top { display: grid; grid-template-columns: repeat(auto-fit, minmax(240px, 1fr)); gap: 14px; margin-bottom: 16px; }
  .tile { background: var(--card-background-color); border-radius: 20px; padding: 16px 18px; display: flex; flex-direction: column; gap: 8px; transition: border-color .3s, box-shadow .3s; }
  .tile-head { display: flex; align-items: center; gap: 8px; font-size: 13px; color: var(--secondary-text-color); }
  .tile-head ha-icon { --mdc-icon-size: 18px; }
  .tile-value { font-size: 26px; font-weight: 300; display: flex; align-items: center; gap: 10px; font-variant-numeric: tabular-nums; }
  .tile-sub { display: flex; flex-direction: column; gap: 4px; font-size: 12px; color: var(--secondary-text-color); }
  .tile[data-live-presence].on { box-shadow: 0 0 24px -8px color-mix(in srgb, var(--avantium-presence, #66bb6a) 60%, transparent); }
  .tile[data-live-presence].on .presence-value { color: var(--avantium-presence-text, #81c784); }
  .sensor-line { display: inline-flex; align-items: center; gap: 6px; }
  .sensor-line .dot { background: var(--disabled-color, #777); }
  .sensor-line.on .dot { background: var(--avantium-presence, #66bb6a); box-shadow: 0 0 8px var(--avantium-presence, #66bb6a); }
  .ref-swatch { width: 22px; height: 22px; border-radius: 50%; display: inline-block; box-shadow: 0 0 14px 2px currentColor; color: transparent; }
  .track { position: relative; margin: 10px 0 6px; }
  .track input.dimmer { height: 28px; border-radius: 14px; }
  .scale { display: flex; justify-content: space-between; font-size: 11px; color: var(--secondary-text-color); }
  .commands { display: flex; flex-direction: column; gap: 6px; margin-top: 14px; padding-top: 6px; }
  .command { display: flex; align-items: center; gap: 10px; font-size: 13px; }
  .command ha-icon { --mdc-icon-size: 18px; color: var(--secondary-text-color); }
  .command .cmd-state { margin-left: auto; }
  .pilot-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(280px, 1fr)); gap: 14px; }
  .ltile { background: var(--card-background-color); border-radius: 20px; padding: 14px 16px; transition: background .3s; }
  .ltile.on { background: color-mix(in srgb, var(--bulb, #ffd54f) 8%, var(--card-background-color)); }
  .ltile.unavailable { opacity: .5; }
  .ltile-head { display: flex; align-items: center; gap: 12px; margin-bottom: 8px; }
  .ltile-name { flex: 1; display: flex; flex-direction: column; min-width: 0; }
  .bulb { all: unset; cursor: pointer; width: 42px; height: 42px; border-radius: 50%; display: grid; place-items: center; background: var(--secondary-background-color); color: var(--secondary-text-color); flex: none; transition: background .3s, color .3s, box-shadow .3s; }
  .ltile.on .bulb { --bulb-c: var(--bulb, #ffd54f); background: color-mix(in srgb, var(--bulb-c) 22%, transparent); color: var(--bulb-c); box-shadow: 0 0 18px -4px var(--bulb-c); }
  .cover-icon { cursor: default; }
  .mini-label { display: flex; justify-content: space-between; font-size: 12px; color: var(--secondary-text-color); }
  .mini-label output { white-space: nowrap; color: var(--primary-text-color); font-variant-numeric: tabular-nums; }
  .cover-btns { display: flex; gap: 6px; }
  .small-btn { height: 30px; padding: 0 12px; font-size: 12px; }
  .kind-foot { margin-top: 12px; }
  .toolbar { display: flex; justify-content: space-between; align-items: center; gap: 12px; flex-wrap: wrap; margin: 0 0 16px; padding: 10px 16px; border-radius: 20px; background: var(--card-background-color); }
  .toolbar b { color: var(--primary-text-color); font-weight: 500; }
  .icon-btn { all: unset; cursor: pointer; width: 32px; height: 32px; display: grid; place-items: center; border-radius: 8px; color: var(--secondary-text-color); }
  .icon-btn:hover { background: var(--secondary-background-color); color: var(--avantium-danger, var(--error-color, #ef5350)); }
  .icon-btn ha-icon { --mdc-icon-size: 18px; }

  .chip { display: inline-flex; align-items: center; padding: 3px 10px; border-radius: 999px; font-size: 12px; font-weight: 500; white-space: nowrap; background: var(--secondary-background-color); color: var(--secondary-text-color); }
  .chip.ok { background: color-mix(in srgb, var(--avantium-ok, #66bb6a) 16%, transparent); color: var(--avantium-ok-text, #81c784); }
  .chip.warn { background: color-mix(in srgb, var(--avantium-warning, #ffb74d) 16%, transparent); color: var(--avantium-warning-text, #ffcc80); }
  .chip.ask { background: color-mix(in srgb, var(--avantium-danger, #ef5350) 14%, transparent); color: var(--avantium-danger-text, #ef9a9a); }
  .chip.info { background: color-mix(in srgb, var(--avantium-info, #64b5f6) 16%, transparent); color: var(--avantium-info-text, #90caf9); }
  .chip.label { background: color-mix(in srgb, var(--avantium-covers-open, #4fc3f7) 14%, transparent); color: #81d4fa; }
  .cap { display: inline-block; padding: 2px 8px; border-radius: 6px; font-size: 11px; background: var(--secondary-background-color); color: var(--secondary-text-color); margin: 0 4px 4px 0; }
  .cap-warn { color: var(--avantium-warning-text, #ffcc80); }

  .hero { display: flex; gap: 20px; align-items: center; flex-wrap: wrap; }
  .hero-icon { width: 56px; height: 56px; border-radius: 50%; display: grid; place-items: center; background: color-mix(in srgb, var(--av-accent) 14%, transparent); color: var(--av-accent); flex: none; }
  .hero-icon ha-icon { --mdc-icon-size: 32px; }
  .hero-text { flex: 1 1 380px; }
  .hero-text .subtitle { margin: 4px 0 0; }
  .title-row { display: flex; gap: 10px; align-items: center; flex-wrap: wrap; }
  .title-row h2 { font-size: 26px; font-weight: 400; margin: 0; }
  .hero-side { display: flex; gap: 16px; align-items: center; flex-wrap: wrap; }

  .stats { display: grid; grid-template-columns: repeat(auto-fit, minmax(160px, 1fr)); gap: 12px; margin-bottom: 16px; }
  .stat { background: var(--card-background-color); border-radius: 20px; padding: 14px 16px; }
  .stat b { display: block; font-size: 28px; font-weight: 500; font-variant-numeric: tabular-nums; }
  .stat span { font-size: 12px; color: var(--secondary-text-color); }
  .stat.ok b { color: var(--avantium-ok-text, #81c784); }
  .stat.warn b { color: var(--avantium-warning-text, #ffcc80); }

  .banner-labels { display: flex; gap: 14px; align-items: center; padding: 14px 18px; margin-bottom: 16px; border-radius: 20px; background: color-mix(in srgb, var(--avantium-accent, #ffb74d) 10%, transparent); flex-wrap: wrap; }
  .banner-labels > ha-icon { color: var(--avantium-light, #ffcc80); }
  .banner-labels div { flex: 1 1 320px; display: flex; flex-direction: column; gap: 2px; font-size: 13px; }
  .banner-labels span { color: var(--secondary-text-color); }
  .notice { display: flex; gap: 10px; align-items: flex-start; padding: 12px 16px; margin-bottom: 16px; border-radius: 16px; font-size: 13px; background: color-mix(in srgb, var(--avantium-info, #64b5f6) 8%, transparent); color: var(--secondary-text-color); }
  .notice ha-icon { color: var(--avantium-info-text, #90caf9); --mdc-icon-size: 18px; flex: none; }
  .notice b { color: var(--primary-text-color); font-weight: 500; }

  .section { display: flex; align-items: baseline; gap: 8px; margin: 24px 0 10px; font-size: 15px; font-weight: 500; }
  .section span { font-size: 12px; color: var(--secondary-text-color); font-weight: 400; }
  .section-help { margin: -4px 0 12px; font-size: 13px; color: var(--secondary-text-color); }
  .rooms { display: grid; grid-template-columns: repeat(auto-fill, minmax(260px, 1fr)); gap: 14px; }
  .room { position: relative; background: var(--card-background-color); border-radius: 20px; padding: 16px 18px; cursor: pointer; transition: background .15s, transform .15s; }
  .room:hover { background: color-mix(in srgb, var(--card-background-color) 92%, white); transform: translateY(-1px); }
  .room.candidate { cursor: default; background: color-mix(in srgb, var(--card-background-color) 55%, transparent); }
  .room.candidate:hover { transform: none; }
  .room-head { display: flex; gap: 8px; align-items: center; flex-wrap: wrap; }
  .room-head h4 { margin: 0 auto 0 0; font-size: 17px; font-weight: 500; }
  .counts { display: flex; gap: 14px; margin: 14px 0 8px; flex-wrap: wrap; }
  .count { display: inline-flex; align-items: center; gap: 4px; font-size: 14px; font-variant-numeric: tabular-nums; }
  .count ha-icon { --mdc-icon-size: 18px; color: var(--secondary-text-color); }
  .warn-text, .ok-text { display: flex; gap: 6px; align-items: center; margin: 6px 0 0; }
  .warn-text { color: var(--avantium-warning-text, #ffcc80); } .ok-text { color: var(--avantium-ok-text, #81c784); }
  .warn-text ha-icon, .ok-text ha-icon { --mdc-icon-size: 16px; }
  .room .open { position: absolute; right: 16px; bottom: 14px; font-size: 12px; color: var(--av-accent); opacity: 0; transition: opacity .15s; }
  .room:hover .open { opacity: 1; }
  .room-actions { display: flex; gap: 8px; margin-top: 12px; }
  .empty { padding: 18px; border-radius: 20px; background: var(--card-background-color); color: var(--secondary-text-color); font-size: 13px; }
  details.others { margin-top: 20px; }
  details.others summary { cursor: pointer; color: var(--secondary-text-color); font-size: 13px; }
  .other-list { display: flex; flex-wrap: wrap; gap: 8px; margin-top: 10px; }
  .other-list span { font-size: 12px; padding: 4px 10px; border-radius: 12px; background: var(--av-soft); color: var(--secondary-text-color); }

  .room-head { display: flex; align-items: center; gap: 12px; margin: 0 0 14px; }
  .rh-btn { all: unset; cursor: pointer; flex: none; width: 40px; height: 40px; border-radius: 50%; display: grid; place-items: center; background: var(--av-soft); color: var(--primary-text-color); --mdc-icon-size: 20px; transition: background .2s; }
  .rh-btn:hover:not([disabled]) { background: var(--av-soft2); }
  .rh-btn.small { width: 36px; height: 36px; color: var(--secondary-text-color); }
  .rh-btn[disabled] { opacity: .3; cursor: default; }
  .rh-btn:focus-visible, .room-pick:focus-within { outline: 2px solid var(--av-accent); outline-offset: 2px; }
  .rh-icon { flex: none; width: 52px; height: 52px; border-radius: 50%; display: grid; place-items: center; background: var(--av-soft); color: var(--secondary-text-color); --mdc-icon-size: 26px; transition: all .4s; }
  .rh-icon.lit { background: color-mix(in srgb, var(--glow) 24%, transparent); color: var(--glow); box-shadow: 0 0 24px -4px var(--glow); }
  .rh-text { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 2px; }
  .room-head { flex-wrap: wrap; position: relative; }
  .rh-text { position: relative; }
  .room-pick { all: unset; position: relative; align-self: flex-start; max-width: 100%; display: inline-flex; align-items: center; gap: 4px; cursor: pointer; border-radius: 12px; padding: 2px 8px 2px 0; transition: background .15s; }
  .room-pick:hover, .room-pick.open { background: var(--av-soft); padding-left: 8px; margin-left: -8px; }
  .room-pick h2 { margin: 0; font-size: 22px; font-weight: 600; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .room-pick ha-icon { --mdc-icon-size: 20px; color: var(--secondary-text-color); flex: none; transition: transform .2s; }
  .room-pick.open ha-icon { transform: rotate(180deg); }
  .room-pick:focus-visible { outline: 2px solid var(--av-accent); outline-offset: 2px; }
  /* Room menu: a floating list under the title; a bottom sheet on a phone. */
  .room-menu-scrim { position: fixed; inset: 0; z-index: 20; background: transparent; }
  .room-menu { position: absolute; top: calc(100% + 8px); left: -8px; z-index: 21; width: min(360px, calc(100vw - 32px)); max-height: min(70vh, 560px); display: flex; flex-direction: column;
    border-radius: 24px; background: var(--card-background-color, #1c1f26); box-shadow: 0 18px 48px rgba(0,0,0,.55); padding: 8px; box-sizing: border-box; animation: rm-in .16s ease-out; }
  @keyframes rm-in { from { opacity: 0; transform: translateY(-6px); } to { opacity: 1; transform: none; } }
  .rm-title { font-size: 12px; font-weight: 600; letter-spacing: .04em; text-transform: uppercase; color: var(--secondary-text-color); padding: 8px 12px 6px; }
  .rm-list { overflow-y: auto; display: flex; flex-direction: column; gap: 2px; overscroll-behavior: contain; }
  .rm-item { all: unset; cursor: pointer; display: flex; align-items: center; gap: 12px; min-height: 56px; padding: 6px 10px; border-radius: 18px; box-sizing: border-box; -webkit-tap-highlight-color: transparent; }
  .rm-item:hover, .rm-item:focus-visible { background: var(--av-soft); }
  .rm-item:active { background: var(--av-soft2); }
  .rm-item.current { background: color-mix(in srgb, var(--av-accent) 12%, transparent); }
  .rm-icon { flex: none; width: 40px; height: 40px; border-radius: 50%; display: grid; place-items: center; background: var(--av-soft); color: var(--secondary-text-color); --mdc-icon-size: 20px; }
  .rm-icon.lit { background: color-mix(in srgb, var(--glow) 24%, transparent); color: var(--glow); box-shadow: 0 0 16px -4px var(--glow); }
  .rm-text { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 1px; }
  .rm-text b { font-size: 15px; font-weight: 600; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .rm-text small { font-size: 12px; color: var(--secondary-text-color); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .rm-text small b { font-size: 12px; color: var(--glow); }
  .rm-check { color: var(--av-accent); --mdc-icon-size: 20px; flex: none; }
  @media (max-width: 600px) {
    .room-menu-scrim { background: rgba(0,0,0,.45); }
    .room-menu { position: fixed; top: auto; left: 0; right: 0; bottom: 0; width: 100%; max-height: 75vh; border-radius: 24px 24px 0 0; padding: 8px 8px calc(12px + env(safe-area-inset-bottom)); animation: rm-up .2s ease-out; }
    .room-menu::before { content: ""; display: block; width: 40px; height: 4px; border-radius: 2px; background: var(--av-soft2); margin: 4px auto 6px; }
    .rm-item { min-height: 60px; }
  }
  @keyframes rm-up { from { transform: translateY(40px); opacity: 0; } to { transform: none; opacity: 1; } }
  /* Sub-tabs in the header, right side; own row when the screen is narrow. */
  .subtabs.in-head { margin: 0; flex: none; }
  .subtabs.in-head button { padding: 9px 14px; }
  @media (max-width: 1280px) { .subtabs.in-head.many button:not(.active) span { display: none; } .subtabs.in-head.many button:not(.active) { padding: 9px 11px; } }
  @media (max-width: 860px) {
    .subtabs.in-head { order: 10; flex: 1 1 100%; display: flex; }
    .subtabs.in-head button { flex: 1 0 auto; justify-content: center; }
    .subtabs.in-head.many button:not(.active) span { display: none; }
  }
  /* Phone: a smaller room icon leaves room for the name. */
  @media (max-width: 600px) {
    .room-head { gap: 8px; }
    .rh-icon { width: 40px; height: 40px; --mdc-icon-size: 22px; }
    .room-pick h2 { font-size: 20px; }
  }
  @media (max-width: 360px) { .rh-icon { display: none; } }
  /* Phone (11A): the room's sub-tabs become a bar at the bottom, under the thumb;
     a swipe changes room, so the arrows go; the live line stays on one line. */
  .bnav-space { display: none; }
  @media (max-width: 600px) {
    .subtabs.in-head { position: fixed; z-index: 15; left: 8px; right: 8px; bottom: calc(8px + env(safe-area-inset-bottom)); margin: 0; padding: 4px; border-radius: 22px; display: flex; gap: 2px;
      background: color-mix(in srgb, var(--card-background-color, #1c1d20) 92%, transparent); backdrop-filter: blur(12px); -webkit-backdrop-filter: blur(12px); box-shadow: 0 8px 28px rgba(0, 0, 0, .45); }
    .subtabs.in-head button, .subtabs.in-head.many button:not(.active) { flex: 1 1 0; min-width: 0; flex-direction: column; gap: 2px; padding: 7px 2px 6px; border-radius: 18px; font-size: 11px; justify-content: center; }
    .subtabs.in-head button span, .subtabs.in-head.many button:not(.active) span { display: block; max-width: 100%; overflow: hidden; text-overflow: ellipsis; }
    .subtabs.in-head ha-icon { --mdc-icon-size: 20px; }
    .subtabs.in-head button.active { background: color-mix(in srgb, var(--av-accent) 18%, transparent); color: var(--av-accent); }
    .room-head .rh-btn.small { display: none; }
    .room-head .rh-line { flex-wrap: nowrap; overflow: hidden; white-space: nowrap; }
    .bnav-space { display: block; height: calc(76px + env(safe-area-inset-bottom)); }
  }
  .rh-line { display: flex; align-items: center; gap: 5px; flex-wrap: wrap; font-size: 13px; color: var(--secondary-text-color); }
  .rh-line b { color: var(--glow, var(--primary-text-color)); font-weight: 600; }
  .room-head:has(.rh-icon.lit) .rh-line b { color: color-mix(in srgb, var(--glow) 80%, #fff); }
  .room-admin { display: flex; align-items: center; gap: 12px 16px; flex-wrap: wrap; justify-content: space-between; padding: 12px 16px; margin: 0 0 14px; border-radius: 20px; background: var(--card-background-color); }
  .back { display: inline-flex; align-items: center; gap: 4px; height: 34px; padding: 0 14px 0 10px; margin: 0 0 12px; border-radius: 17px; font-size: 13px; background: var(--av-soft); color: var(--primary-text-color); cursor: pointer; }
  .back:hover { background: var(--av-soft2); }
  .layout { display: flex; gap: 16px; flex-wrap: wrap; align-items: flex-start; }
  .layout .main { flex: 999 1 600px; min-width: 0; }
  .layout aside { flex: 1 1 280px; position: sticky; top: 16px; }
  .kind-head { display: flex; align-items: center; gap: 10px; }
  .kind-head h2, .kind-head h3 { margin: 0 auto 0 0; }
  .kind-head > ha-icon { flex: none; width: 34px; height: 34px; border-radius: 50%; display: grid; place-items: center; background: var(--av-soft); color: var(--secondary-text-color); --mdc-icon-size: 18px; }
  .kind .subtitle { margin-top: 4px; }
  .eq-list { display: flex; flex-direction: column; }
  .eq { display: grid; grid-template-columns: minmax(0, 1.3fr) minmax(140px, .9fr) minmax(0, 1.4fr) auto; gap: 12px; align-items: center; padding: 12px 0; font-size: 14px; }
  .eq.proposed { background: color-mix(in srgb, var(--avantium-accent, #ffb74d) 6%, transparent); margin: 0 -12px; padding: 12px; border-radius: 16px; }
  .eq.excluded { opacity: .55; }
  @media (max-width: 760px) { .eq { grid-template-columns: 1fr; } }
  .eq-name { display: flex; gap: 10px; align-items: center; min-width: 0; }
  .eq-name > div { min-width: 0; }
  .eid { font-size: 11px; color: var(--secondary-text-color); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .dot { width: 8px; height: 8px; border-radius: 50%; background: var(--avantium-ok, #66bb6a); flex: none; }
  .dot.off { background: var(--disabled-color, #777); }
  .reason { font-size: 12px; color: var(--secondary-text-color); margin-top: 2px; display: flex; gap: 6px; align-items: center; flex-wrap: wrap; }
  .eq-actions { display: flex; gap: 6px; align-items: center; justify-content: flex-end; }
  .sel { height: 36px; border-radius: 12px; border: none; background: var(--av-soft); color: var(--primary-text-color); padding: 0 10px; font-size: 13px; width: 100%; }
  .checks { list-style: none; margin: 0 0 8px; padding: 0; display: flex; flex-direction: column; gap: 10px; }
  .checks li { display: flex; gap: 8px; font-size: 13px; line-height: 1.4; }
  .checks ha-icon { --mdc-icon-size: 18px; flex: none; }
  .checks .bloquant ha-icon { color: var(--avantium-danger, var(--error-color, #ef5350)); }
  .checks .conseil ha-icon { color: var(--avantium-light, #ffcc80); }
  .checks .ok ha-icon { color: var(--avantium-ok-text, #81c784); }
  .how { margin: 0; padding-left: 18px; font-size: 13px; color: var(--secondary-text-color); line-height: 1.5; display: flex; flex-direction: column; gap: 6px; }
  .how b { color: var(--primary-text-color); font-weight: 500; }
  .hint { font-size: 12px; color: var(--secondary-text-color); margin: 8px 0 0; }

  .toggle { display: flex; align-items: center; gap: 10px; font-size: 14px; cursor: pointer; user-select: none; }
  .toggle span { display: flex; flex-direction: column; }
  .toggle small { font-size: 11px; color: var(--secondary-text-color); }
  .toggle input { appearance: none; width: 42px; height: 24px; border-radius: 12px; background: var(--disabled-color, #666); position: relative; cursor: pointer; transition: background .2s; margin: 0; flex: none; }
  .toggle input::after { content: ""; position: absolute; top: 3px; left: 3px; width: 18px; height: 18px; border-radius: 50%; background: #fff; transition: left .2s; }
  .toggle input:checked { background: var(--av-accent); }
  .toggle input:checked::after { left: 21px; }

  .stepper { list-style: none; display: flex; gap: 8px; padding: 0; margin: 8px 0 0; flex-wrap: wrap; }
  .stepper li { flex: 1 1 140px; display: flex; align-items: center; gap: 10px; padding: 10px 12px; border-radius: 16px; background: var(--av-soft); font-size: 13px; color: var(--secondary-text-color); }
  .stepper li span { width: 24px; height: 24px; border-radius: 50%; display: grid; place-items: center; font-size: 12px; background: var(--card-background-color); flex: none; }
  .stepper li.current { color: var(--primary-text-color); background: color-mix(in srgb, var(--av-accent) 16%, transparent); }
  .stepper li.current span { background: var(--av-accent); color: var(--av-on-accent); }
  .stepper li.done { cursor: pointer; color: var(--avantium-ok-text, #81c784); }
  .stepper li.done span { background: color-mix(in srgb, var(--avantium-ok, #66bb6a) 20%, transparent); }
  .labels { display: flex; flex-direction: column; }
  .label-row { display: grid; grid-template-columns: minmax(220px, auto) 1fr auto; gap: 12px; align-items: center; padding: 10px 0; }
  .label-pill { display: inline-flex; align-items: center; gap: 6px; padding: 4px 12px; border-radius: 999px; font-size: 13px; background: color-mix(in srgb, var(--lc) 20%, transparent); color: var(--primary-text-color); justify-self: start; }
  .label-pill ha-icon { --mdc-icon-size: 16px; }
  .wizard-nav { display: flex; justify-content: space-between; margin-top: 20px; }
  .picks { display: grid; grid-template-columns: repeat(auto-fill, minmax(280px, 1fr)); gap: 10px; margin-top: 8px; }
  .pick { display: flex; gap: 12px; align-items: center; padding: 12px 14px; border-radius: 18px; background: var(--av-soft); }
  .pick.on { background: color-mix(in srgb, var(--av-accent) 14%, transparent); }
  .pick-main { flex: 1; display: flex; gap: 12px; align-items: center; cursor: pointer; }
  .pick-main > input { width: 18px; height: 18px; accent-color: var(--av-accent); }
  .pick-text { flex: 1; display: flex; flex-direction: column; gap: 2px; }
  .small-toggle { font-size: 12px; }
  .wiz-room { margin-top: 20px; padding-top: 4px; }
  .wiz-room h3 { font-size: 15px; font-weight: 500; }
  .wiz-eq { display: grid; grid-template-columns: 28px minmax(0, 1.2fr) minmax(150px, .8fr) minmax(0, 1.5fr); gap: 12px; align-items: center; padding: 10px 0; font-size: 14px; }
  .wiz-eq.skipped { opacity: .5; }
  .wiz-eq .check input { width: 18px; height: 18px; accent-color: var(--av-accent); }
  @media (max-width: 760px) { .wiz-eq { grid-template-columns: 28px 1fr; } }
  .summary { padding: 14px 0; }
  .summary-head { display: flex; gap: 8px; align-items: center; flex-wrap: wrap; margin-bottom: 10px; }
  .summary-head h3 { margin: 0; font-size: 16px; font-weight: 500; }
  .spacer { flex: 1; }

`;
