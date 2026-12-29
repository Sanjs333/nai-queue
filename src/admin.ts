/** Standalone management console. No external resources or persistent browser state. */
export function adminPage(): Response {
    const nonce = crypto.randomUUID();
    return new Response(`<!doctype html>
<html lang="zh-CN"><head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<title data-i18n="NAI Queue · Console">NAI Queue · 控制台</title>
<style nonce="${nonce}">
:root{
  color-scheme:light dark;
  --bg:#f4f4f6;--surface:#ffffff;--surface-2:#f7f7f9;--surface-3:#ececf0;
  --border:rgba(24,24,27,.08);--border-strong:rgba(24,24,27,.14);
  --shadow-sm:0 1px 2px rgba(0,0,0,.04),0 1px 1px rgba(0,0,0,.02);
  --shadow-md:0 10px 30px -10px rgba(0,0,0,.12),0 2px 6px rgba(0,0,0,.04);
  --ink:#111113;--ink-2:#3f3f46;--muted:#71717a;
  --accent:#111113;--accent-fg:#fafafa;--accent-hover:#27272a;
  --ok:#10b981;--ok-bg:#e8faf2;--ok-fg:#047857;--ok-ring:rgba(16,185,129,.22);
  --warn:#f59e0b;--warn-bg:#fef6e6;--warn-fg:#a16207;
  --red:#e11d48;--red-bg:#fff1f2;--red-fg:#be123c;
  --radius:14px;--radius-sm:9px;
}
@media (prefers-color-scheme:dark){
  :root{
    --bg:#09090b;--surface:#121215;--surface-2:#18181c;--surface-3:#222228;
    --border:rgba(255,255,255,.08);--border-strong:rgba(255,255,255,.15);
    --shadow-sm:0 1px 0 rgba(255,255,255,.03) inset,0 1px 2px rgba(0,0,0,.35);
    --shadow-md:0 20px 50px -12px rgba(0,0,0,.7);
    --ink:#f4f4f6;--ink-2:#d4d4d8;--muted:#8e8e98;
    --accent:#f4f4f6;--accent-fg:#09090b;--accent-hover:#e4e4e7;
    --ok:#34d399;--ok-bg:rgba(16,185,129,.12);--ok-fg:#6ee7b7;--ok-ring:rgba(52,211,153,.28);
    --warn:#fbbf24;--warn-bg:rgba(245,158,11,.12);--warn-fg:#fcd34d;
    --red:#fb7185;--red-bg:rgba(244,63,94,.14);--red-fg:#fda4af;
  }
}
*{box-sizing:border-box;-webkit-tap-highlight-color:transparent}
html,body{margin:0;overflow-x:hidden}
body{
  color:var(--ink);
  background:radial-gradient(ellipse 80% 40% at 50% -10%,color-mix(in srgb,var(--ok) 6%,transparent),transparent),var(--bg);
  font:13.5px/1.5 -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,"PingFang SC","Hiragino Sans GB",sans-serif;
  font-variant-numeric:tabular-nums;
  -webkit-font-smoothing:antialiased;
  min-height:100svh;
}
main{max-width:1020px;margin:0 auto;padding:0 16px calc(64px + env(safe-area-inset-bottom))}
h1,h2,p{margin:0}
small{color:var(--muted);font-size:12px}
[hidden],#status:empty{display:none !important}
header{
  position:sticky;top:0;z-index:20;
  display:flex;align-items:center;justify-content:space-between;gap:10px;
  height:54px;margin:0 -16px 18px;padding:0 16px;
  background:color-mix(in srgb,var(--bg) 82%,transparent);
  backdrop-filter:saturate(180%) blur(14px);
  -webkit-backdrop-filter:saturate(180%) blur(14px);
  border-bottom:1px solid var(--border);
}
.brand-wrap{display:flex;align-items:center;gap:10px;min-width:0}
.brand{display:inline-flex;align-items:center;gap:9px;text-decoration:none;color:var(--ink);font-weight:650;font-size:14.5px;letter-spacing:-.02em;white-space:nowrap}
.brand svg{width:24px;height:24px;flex-shrink:0;border-radius:7px}
#updated{font-size:11.5px;color:var(--muted);padding-left:10px;border-left:1px solid var(--border);white-space:nowrap}
.row{display:flex;align-items:center;gap:6px;flex-wrap:nowrap}
input,select,button{
  font:inherit;color:inherit;height:34px;border-radius:var(--radius-sm);
  border:1px solid var(--border-strong);background:var(--surface);outline:none;
  transition:background .15s,border-color .15s,box-shadow .15s,color .15s,transform .08s,opacity .15s;
}
input,select{padding:0 11px;min-width:0;width:100%}
select{padding:0 28px 0 11px}
input:focus,select:focus{border-color:var(--ink);box-shadow:0 0 0 3px color-mix(in srgb,var(--ink) 8%,transparent)}
button{display:inline-flex;align-items:center;justify-content:center;gap:5px;padding:0 12px;font-weight:550;font-size:13px;cursor:pointer;white-space:nowrap;box-shadow:var(--shadow-sm)}
button:active:not(:disabled){transform:scale(.97)}
button:hover:not(:disabled){background:var(--surface-2)}
button svg{width:15px;height:15px;flex-shrink:0}
.primary{background:var(--accent);color:var(--accent-fg);border-color:transparent;box-shadow:0 1px 2px rgba(0,0,0,.18)}
.primary:hover:not(:disabled){background:var(--accent-hover);color:var(--accent-fg)}
.icon-btn{width:34px;height:34px;padding:0;border-color:transparent;background:transparent;color:var(--muted);box-shadow:none;border-radius:var(--radius-sm)}
.icon-btn:hover:not(:disabled){background:var(--surface-3);color:var(--ink)}
.icon-btn.danger:hover:not(:disabled){background:var(--red-bg);color:var(--red-fg)}
.icon-btn.active{background:var(--surface-3);color:var(--ink)}
.danger,#status[data-error]{color:var(--red-fg)}
[aria-busy="true"] #refresh svg{animation:spin .8s linear infinite}
@keyframes spin{to{transform:rotate(360deg)}}
@keyframes pulse{0%,100%{opacity:1;transform:scale(1)}50%{opacity:.4;transform:scale(.85)}}
.poll-toggle{
  display:inline-flex;align-items:center;gap:6px;height:30px;padding:0 10px;border-radius:999px;
  border:1px solid var(--border);background:var(--surface);color:var(--muted);font-size:12px;font-weight:550;
  cursor:pointer;user-select:none;transition:all .15s;white-space:nowrap;
}
.poll-toggle:hover{border-color:var(--border-strong);color:var(--ink)}
.poll-toggle input{position:absolute;opacity:0;width:1px;height:1px;pointer-events:none}
.poll-dot{width:6px;height:6px;border-radius:999px;background:var(--border-strong)}
.poll-toggle:has(input:checked){background:var(--ok-bg);color:var(--ok-fg);border-color:var(--ok-ring)}
.poll-toggle:has(input:checked) .poll-dot{background:var(--ok);box-shadow:0 0 0 3px var(--ok-ring);animation:pulse 1.8s ease-in-out infinite}

#login{
  max-width:356px;margin:13vh auto 0;
  background:var(--surface);border:1px solid var(--border);border-radius:18px;
  padding:26px 24px;box-shadow:var(--shadow-md);
}
#login h1{font-size:18px;font-weight:650;letter-spacing:-.02em;margin-bottom:4px}
#login .sub{font-size:12.5px;color:var(--muted);margin-bottom:18px}
.pw-wrap{position:relative}
.pw-wrap input{width:100%;height:40px;padding-right:40px;background:var(--surface-2)}
.pw-wrap .icon-btn{position:absolute;right:3px;top:3px;width:34px;height:34px}
#login .primary{width:100%;height:40px;margin-top:12px;font-size:13.5px}

#intro{
  display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap;
  background:var(--warn-bg);color:var(--warn-fg);border:1px solid color-mix(in srgb,var(--warn) 30%,transparent);
  border-radius:var(--radius);padding:12px 15px;margin-bottom:14px;font-size:13px;
}
#intro a{color:inherit;font-weight:650;text-decoration:underline;text-underline-offset:3px}

.panel{background:var(--surface);border:1px solid var(--border);border-radius:var(--radius);box-shadow:var(--shadow-sm);margin-bottom:14px;overflow:hidden}
.kpi-grid{display:grid;grid-template-columns:1.35fr repeat(3,minmax(0,1fr))}
.kpi-cell{padding:16px 18px;border-right:1px solid var(--border);min-width:0;display:flex;flex-direction:column;justify-content:space-between}
.kpi-cell:last-child{border-right:0}
.kpi-cell.hero{background:linear-gradient(135deg,color-mix(in srgb,var(--ok) 6%,var(--surface)),var(--surface) 70%)}
.kpi-label{font-size:11.5px;font-weight:500;color:var(--muted)}
.kpi-cell strong{display:block;font-size:24px;font-weight:650;letter-spacing:-.03em;margin-top:6px;line-height:1.15}
.kpi-cell.hero strong{font-size:28px}
.kpi-cell meter{display:block;width:100%;height:5px;margin-top:10px;border-radius:999px;overflow:hidden;border:0;background:var(--surface-3);accent-color:var(--ok)}
.kpi-cell meter::-webkit-meter-bar{background:var(--surface-3);border:0;border-radius:999px}
.kpi-cell meter::-webkit-meter-optimum-value{background:linear-gradient(90deg,var(--ok),#34d399);border-radius:999px}
.kpi-foot{display:flex;align-items:center;justify-content:space-between;gap:8px 14px;flex-wrap:wrap;padding:9px 18px;border-top:1px solid var(--border);background:var(--surface-2);font-size:12px;color:var(--muted)}

.queue-bar{padding:14px 18px}
.queue-head{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:8px;margin-bottom:12px}
.queue-head h2{font-size:13px;font-weight:650;display:inline-flex;align-items:center;gap:8px;letter-spacing:-.01em}
.live-dot{width:7px;height:7px;border-radius:999px;background:var(--ok);box-shadow:0 0 0 3px var(--ok-ring);animation:pulse 2s ease-in-out infinite}
.flow{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr) minmax(0,1.6fr);gap:10px}
.flow-cell{background:var(--surface-2);border:1px solid var(--border);border-radius:10px;padding:11px 13px;min-width:0;overflow-wrap:anywhere}
.flow-cell.live{background:var(--ok-bg);border-color:var(--ok-ring)}
.flow-cell small{display:block;font-size:11px;font-weight:500;margin-bottom:6px;letter-spacing:.03em}
.flow-cell b{display:block;font-size:13.5px;font-weight:600;line-height:1.3;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.person-row{display:flex;align-items:center;gap:9px;min-width:0}
.person-row>div{min-width:0;flex:1}
.person-row small{margin:1px 0 0;font-size:11.5px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;text-transform:none;letter-spacing:0}
.wait-list{display:flex;flex-wrap:wrap;gap:6px;margin:0;padding:0;list-style:none}
.wait-chip{display:inline-flex;align-items:center;gap:6px;background:var(--surface);border:1px solid var(--border);border-radius:999px;padding:2px 10px 2px 3px;font-size:12px;font-weight:500;white-space:nowrap}

#settings{padding:14px 18px 16px}
#settings>summary{display:none}
.settings-head{display:flex;align-items:center;justify-content:space-between;margin-bottom:12px}
.settings-head h2{font-size:13.5px;font-weight:650}
#policy{display:flex;flex-direction:column;gap:12px}
.mode-grid{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:8px}
.mode-card{
  display:flex;flex-direction:column;align-items:flex-start;justify-content:flex-start;gap:3px;
  height:auto;padding:10px 12px;text-align:left;white-space:normal;
  background:var(--surface-2);border:1px solid var(--border);border-radius:10px;
  box-shadow:none;color:var(--ink);
}
.mode-card:hover:not(:disabled){border-color:var(--border-strong);background:var(--surface)}
.mode-card:focus-visible{outline:2px solid var(--ok-fg);outline-offset:2px}
.mode-card[aria-pressed="true"]{background:var(--surface);border-color:var(--ink);box-shadow:0 0 0 1px var(--ink)}
.mode-top{display:flex;align-items:center;gap:7px;font-size:13px;font-weight:650}
.mode-dot{width:8px;height:8px;border-radius:999px;border:1.5px solid var(--border-strong);flex-shrink:0;transition:all .15s}
.mode-card[aria-pressed="true"] .mode-dot{border-color:var(--ok);background:var(--ok);box-shadow:0 0 0 3px var(--ok-ring)}
.mode-card small{font-size:11.5px;line-height:1.4;color:var(--muted);font-weight:400}
.policy-fields{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr) auto;gap:10px;align-items:start}
.policy-fields label{display:flex;flex-direction:column;gap:5px;font-size:12px;font-weight:500;color:var(--muted);min-width:0;transition:opacity .15s}
.policy-fields button{margin-top:23px}
.field-head{display:flex;align-items:center;justify-content:space-between;gap:6px}
.field-tag{font-size:11px;color:var(--muted);font-weight:400}
.field-hint{font-size:11px;line-height:1.35;color:var(--muted);font-weight:400}
.policy-fields label.is-muted{opacity:.52}
#policy>small{font-size:12px}

.filter-tabs{display:flex;align-items:center;gap:6px;overflow-x:auto;padding:2px 0 10px;scrollbar-width:none}
.filter-tabs::-webkit-scrollbar{display:none}
.ftab{
  appearance:none;border:1px solid var(--border);background:var(--surface);color:var(--muted);
  height:30px;padding:0 11px;border-radius:999px;font-size:12.5px;font-weight:550;
  box-shadow:none;flex-shrink:0;
}
.ftab:hover{background:var(--surface-2);color:var(--ink)}
.ftab[aria-pressed="true"]{background:var(--accent);color:var(--accent-fg);border-color:transparent}
.toolbar{display:flex;align-items:center;justify-content:space-between;gap:10px;margin:4px 0 12px}
.search-group{display:flex;align-items:center;gap:8px;flex:1 1 240px;min-width:0}
.search-wrap{position:relative;flex:1;min-width:0}
.search-wrap svg{position:absolute;left:10px;top:50%;transform:translateY(-50%);width:14px;height:14px;color:var(--muted);pointer-events:none}
.search-wrap input{width:100%;padding-left:32px}
#matches{font-size:12px;color:var(--muted);white-space:nowrap;flex-shrink:0}
#invite{display:flex;align-items:center;gap:6px;flex:0 1 290px;min-width:0}
#invite input{flex:1;min-width:0}

#members{display:grid;grid-template-columns:repeat(auto-fill,minmax(min(300px,100%),1fr));gap:12px;align-items:start}
.card{
  background:var(--surface);border:1px solid var(--border);border-radius:var(--radius);
  box-shadow:var(--shadow-sm);padding:14px 15px 10px;
  display:flex;flex-direction:column;gap:11px;min-width:0;overflow-wrap:anywhere;
  transition:border-color .15s,opacity .2s;
}
.card:hover{border-color:var(--border-strong)}
.card.paused{opacity:.72}
.card.paused:hover{opacity:1}
.card-head{display:flex;align-items:center;justify-content:space-between;gap:10px}
.card-id-wrap{display:flex;align-items:center;gap:10px;min-width:0;flex:1}
.avatar{
  position:relative;width:36px;height:36px;border-radius:10px;flex-shrink:0;overflow:hidden;
  background:var(--surface-3);color:var(--ink-2);
  font-size:13px;font-weight:700;display:inline-flex;align-items:center;justify-content:center;
  border:1px solid var(--border);user-select:none;
}
.avatar.mini{width:28px;height:28px;border-radius:999px;font-size:11.5px}
.avatar.tiny{width:20px;height:20px;border-radius:999px;font-size:10px;border:0}
.avatar img{position:absolute;inset:0;width:100%;height:100%;object-fit:cover}
.av-0{background:#e0f2fe;color:#0369a1}.av-1{background:#dcfce7;color:#15803d}.av-2{background:#fef3c7;color:#b45309}
.av-3{background:#fce7f3;color:#be185d}.av-4{background:#ede9fe;color:#6d28d9}.av-5{background:#ffedd5;color:#c2410c}
@media (prefers-color-scheme:dark){
  .av-0{background:rgba(56,189,248,.16);color:#7dd3fc}.av-1{background:rgba(74,222,128,.16);color:#86efac}
  .av-2{background:rgba(251,191,36,.16);color:#fde68a}.av-3{background:rgba(244,114,182,.16);color:#f9a8d4}
  .av-4{background:rgba(167,139,250,.16);color:#c4b5fd}.av-5{background:rgba(251,146,60,.16);color:#fdba74}
}
.card-title-box{min-width:0}
.card-name{font-size:14px;font-weight:650;line-height:1.25;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.card-meta{font-size:11.5px;color:var(--muted);margin-top:2px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.card-right{display:flex;align-items:center;gap:8px;flex-shrink:0}
.switch{
  position:relative;width:36px;height:20px;border-radius:999px;border:0;padding:0;
  background:var(--surface-3);box-shadow:inset 0 0 0 1px var(--border-strong);cursor:pointer;
  transition:background .18s;flex-shrink:0;
}
.switch::after{
  content:"";position:absolute;top:2px;left:2px;width:16px;height:16px;border-radius:999px;
  background:#fff;box-shadow:0 1px 2px rgba(0,0,0,.22);transition:transform .18s;
}
.switch[aria-checked="true"]{background:var(--ok);box-shadow:none}
.switch[aria-checked="true"]::after{transform:translateX(16px)}
.pill{display:inline-flex;align-items:center;gap:5px;font-size:11.5px;font-weight:600;padding:2px 8px;border-radius:999px;background:var(--ok-bg);color:var(--ok-fg);white-space:nowrap;flex-shrink:0}
.pill.off{background:var(--surface-3);color:var(--muted)}
.pill.warn{background:var(--warn-bg);color:var(--warn-fg)}
.card-note{font-size:12px;color:var(--ink-2);background:var(--surface-2);border:1px solid var(--border);padding:5px 9px;border-radius:8px;line-height:1.4}
.windows{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:6px;background:var(--surface-2);border:1px solid var(--border);border-radius:10px;padding:9px 10px}
.win-cell{min-width:0;display:flex;flex-direction:column;gap:1px}
.win-cell small{font-size:10.5px;color:var(--muted)}
.win-cell b{font-size:14px;font-weight:650;letter-spacing:-.02em;line-height:1.2}
.win-cell span{font-size:11px;color:var(--muted)}
.card-extra{display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;font-size:11.5px;color:var(--muted);padding:0 2px}
.note-edit{display:flex;align-items:center;gap:5px}
.note-edit input{flex:1;height:32px;font-size:12.5px}
.note-edit .icon-btn{width:32px;height:32px;background:var(--surface-2)}
.card-foot{display:flex;align-items:center;justify-content:space-between;gap:4px;border-top:1px solid var(--border);margin:0 -15px -4px;padding:6px 10px 2px}
.foot-actions{display:flex;align-items:center;gap:2px}
.empty{grid-column:1/-1;text-align:center;padding:40px 16px;color:var(--muted);border:1px dashed var(--border-strong);border-radius:var(--radius);background:var(--surface)}
footer{margin-top:26px;display:flex;align-items:center;justify-content:space-between;font-size:12px;color:var(--muted);padding:0 2px}
footer a{color:var(--muted);text-decoration:none}
footer a:hover{color:var(--ink)}
#status{position:fixed;bottom:calc(18px + env(safe-area-inset-bottom));left:50%;transform:translateX(-50%);padding:8px 16px;border-radius:999px;background:var(--ink);color:var(--bg);font-size:12.5px;font-weight:500;box-shadow:var(--shadow-md);z-index:40;pointer-events:none;max-width:90vw}
#status[data-error]{background:var(--red);color:#fff}
dialog{width:min(410px,92vw);padding:20px;border-radius:16px;border:1px solid var(--border);background:var(--surface);color:var(--ink);box-shadow:var(--shadow-md)}
dialog::backdrop{background:rgba(0,0,0,.48);backdrop-filter:blur(3px)}
.dlg-head{display:flex;align-items:center;justify-content:space-between;margin-bottom:6px}
.dlg-head h2{font-size:15.5px;font-weight:650}
.link-box{display:flex;align-items:center;gap:6px;margin-top:12px}
.link-box input{flex:1;font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:12px;background:var(--surface-2)}
#copyStatus{margin-top:8px;font-size:12px;color:var(--ok-fg);min-height:18px}

/* Mobile-first polish */
@media (max-width:720px){
  main{padding:0 12px calc(52px + env(safe-area-inset-bottom))}
  header{height:50px;margin:0 -12px 12px;padding:0 12px}
  #updated{display:none}
  .poll-toggle{padding:0 8px;height:28px;font-size:11.5px}
  .kpi-grid{grid-template-columns:repeat(3,minmax(0,1fr))}
  .kpi-cell{padding:12px 12px}
  .kpi-cell.hero{grid-column:1/-1;border-right:0;border-bottom:1px solid var(--border);padding:14px 15px}
  .kpi-cell.hero strong{font-size:30px;margin-top:2px}
  .kpi-cell strong{font-size:18px;margin-top:4px}
  .kpi-foot{padding:8px 14px;font-size:11.5px}
  .queue-bar{padding:12px 14px}
  .flow{grid-template-columns:1fr 1fr;gap:8px}
  .flow-cell.wait-cell{grid-column:1/-1}
  .wait-list{flex-wrap:nowrap;overflow-x:auto;padding-bottom:2px;scrollbar-width:none}
  .wait-list::-webkit-scrollbar{display:none}
  #settings{padding:14px}
  .mode-grid,.policy-fields{grid-template-columns:1fr;gap:8px}
  .policy-fields button{width:100%;height:40px;margin-top:4px}
  .toolbar{flex-direction:column;align-items:stretch;gap:8px;margin:4px 0 10px}
  .search-group,#invite{flex:0 0 auto;width:100%}
  input,select,button{height:38px;font-size:14px}
  .ftab{height:32px;font-size:12.5px}
  .card{padding:13px 14px 6px}
  .card-foot{padding:5px 8px 3px;margin:0 -14px -2px}
  .foot-actions .icon-btn{width:38px;height:36px}
}
</style></head><body><main>
<header>
  <div class="brand-wrap">
    <a href="/" class="brand">
      <svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><rect width="24" height="24" rx="6" fill="currentColor"/><path d="M7 8.5h10M7 12h7M7 15.5h4.5" stroke="var(--bg)" stroke-width="2" stroke-linecap="round"/><circle cx="16.5" cy="15.5" r="1.5" fill="#10b981"/></svg>
      <span>NAI Queue</span>
    </a>
    <small id="updated"></small>
  </div>
  <div class="row" id="tools" hidden>
    <label class="poll-toggle" title="每 15 秒自动刷新">
      <input type="checkbox" id="autoRefresh" autocomplete="off">
      <span class="poll-dot" aria-hidden="true"></span>
      <span>15s</span>
    </label>
    <button id="refresh" class="icon-btn" type="button" title="刷新" aria-label="刷新">
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M21 12a9 9 0 0 0-9-9 9.75 9.75 0 0 0-6.74 2.74L3 8"/><path d="M3 3v5h5"/><path d="M3 12a9 9 0 0 0 9 9 9.75 9.75 0 0 0 6.74-2.74L21 16"/><path d="M16 16h5v5"/></svg>
    </button>
    <button id="toggleSettings" class="icon-btn" type="button" title="V5 用量策略" aria-label="V5 用量策略">
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9c.26.6.85 1 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1Z"/></svg>
    </button>
    <button id="logout" class="icon-btn" type="button" title="退出管理" aria-label="退出管理">
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"/><polyline points="16 17 21 12 16 7"/><line x1="21" y1="12" x2="9" y2="12"/></svg>
    </button>
  </div>
</header>

<form id="login" autocomplete="off">
  <h1 data-i18n="Admin Console">管理员登录</h1>
  <p class="sub" data-i18n="Enter your ADMIN_TOKEN to manage this queue.">输入部署时配置的 ADMIN_TOKEN</p>
  <div class="pw-wrap">
    <input type="password" id="secret" required autocomplete="off" placeholder="ADMIN_TOKEN">
    <button type="button" id="toggleSecret" class="icon-btn" title="显示 / 隐藏" aria-label="显示或隐藏密钥">
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7-10-7-10-7Z"/><circle cx="12" cy="12" r="3"/></svg>
    </button>
  </div>
  <button class="primary" data-i18n="Sign in">进入控制台</button>
</form>

<section id="team" hidden>
  <aside id="intro" hidden>
    <span><b data-i18n="Bind team first">尚未绑定车队：</b><span data-i18n="Generate your own link first and join from the shared NAI profile.">先为自己生成首条邀请并在共用 NAI 档案下加入。</span></span>
    <a href="#note" data-i18n="Create now">立即生成</a>
  </aside>

  <details class="panel" id="settings" hidden>
    <summary id="modeTitle"></summary>
    <div class="settings-head">
      <h2 data-i18n="V5 Usage Policy">V5 用量策略</h2>
      <button id="closeSettings" class="icon-btn" type="button" title="收起" aria-label="收起">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M18 6 6 18"/><path d="m6 6 12 12"/></svg>
      </button>
    </div>
    <form id="policy">
      <select id="mode" hidden aria-hidden="true"><option value="protect" selected>protect</option><option value="fair">fair</option><option value="observe">observe</option></select>
      <div class="mode-grid" id="modeCards" role="group" aria-label="管理模式">
        <button type="button" class="mode-card" data-mode="protect" aria-pressed="true">
          <span class="mode-top"><span class="mode-dot" aria-hidden="true"></span><span data-i18n="Flexible sharing">弹性共享</span></span>
          <small data-i18n="Borrow against future credit when the team has enough left. Pause at the limit until credit recovers.">余量充足时可透支，达到上限后暂停，等个人额度恢复。</small>
        </button>
        <button type="button" class="mode-card" data-mode="fair" aria-pressed="false">
          <span class="mode-top"><span class="mode-dot" aria-hidden="true"></span><span data-i18n="Equal shares">公平均分</span></span>
          <small data-i18n="Each member can spend only their own accrued credit.">每人只能用自己的积攒额度，用完后等额度恢复。</small>
        </button>
        <button type="button" class="mode-card" data-mode="observe" aria-pressed="false">
          <span class="mode-top"><span class="mode-dot" aria-hidden="true"></span><span data-i18n="Observe">仅统计</span></span>
          <small data-i18n="Track usage and show warnings without limiting generation.">只记录用量并提醒，不限制生成。</small>
        </button>
      </div>
      <div class="policy-fields">
        <label><span data-i18n="Fallback daily (%)">备用日恢复（%）</span><input id="daily" type="number" min="0" max="100" step="any" required><span class="field-hint" data-i18n="Auto-measured first; only used as fallback (0 = auto only).">系统优先自动测算，仅测不到时兜底（填 0 即可）</span></label>
        <label id="reserveWrap"><span class="field-head"><span data-i18n="Reserve (%)">安全余量（%）</span><span class="field-tag" id="reserveNote" hidden data-i18n="Inactive in this mode">当前模式不生效</span></span><input id="reserve" type="number" min="0" max="50" step="any" required><span class="field-hint" data-i18n="Extra team buffer (default 1%). Set 0 to keep only member reserves.">全队额外留底，默认 1%。填 0 仍保留其他成员的保障份额。</span></label>
        <button class="primary" data-i18n="Save">保存</button>
      </div>
      <small data-i18n="Both limits are advisory if the balance or recovery rate is unknown, or the last sample is at least an hour old.">余量或恢复速度未知，或采样已满 1 小时时，弹性共享和公平均分都只提醒，不拦截。</small>
    </form>
  </details>

  <div class="panel">
    <div class="kpi-grid">
      <div class="kpi-cell hero">
        <span class="kpi-label" data-i18n="Estimated V5 balance">V5 预计余量</span>
        <strong id="balance"></strong>
        <meter id="meter" min="0" max="100" hidden aria-labelledby="balance"></meter>
      </div>
      <div class="kpi-cell">
        <span class="kpi-label" data-i18n="Active">当前参与</span>
        <strong id="count"></strong>
      </div>
      <div class="kpi-cell">
        <span class="kpi-label" data-i18n="Daily recovery">日恢复</span>
        <strong id="rate"></strong>
      </div>
      <div class="kpi-cell">
        <span class="kpi-label" data-i18n="Per member">人均日恢复</span>
        <strong id="share"></strong>
      </div>
    </div>
    <div class="kpi-foot">
      <span id="total"></span>
      <span id="sample"></span>
    </div>
  </div>

  <section id="live" class="panel queue-bar">
    <div class="queue-head">
      <h2><span class="live-dot" aria-hidden="true"></span><span data-i18n="Live queue">实时队列</span><span class="pill off" id="queueSize"></span></h2>
      <small id="modeBadge"></small>
    </div>
    <div class="flow">
      <div class="flow-cell live"><small data-i18n="Generating">正在生成</small><div id="current"></div></div>
      <div class="flow-cell"><small data-i18n="Last success">上次完成</small><div id="previous"></div></div>
      <div class="flow-cell wait-cell"><small data-i18n="Waiting">等待队列</small><div id="waiting"></div></div>
    </div>
  </section>

  <div class="filter-tabs" id="filterTabs" role="group" aria-label="成员筛选"></div>
  <select id="subset" hidden aria-hidden="true">
    <option value="all">all</option>
    <option value="joined">joined</option>
    <option value="off">off</option>
    <option value="pending">pending</option>
    <option value="cooldown">cooldown</option>
  </select>

  <div class="toolbar">
    <div class="search-group">
      <div class="search-wrap">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="11" cy="11" r="8"/><path d="m21 21-4.3-4.3"/></svg>
        <input id="query" type="search" maxlength="80" autocomplete="off" placeholder="搜索昵称、#编号或备注">
      </div>
      <small id="matches" role="status"></small>
    </div>
    <form id="invite">
      <input id="note" maxlength="40" autocomplete="off" placeholder="私密备注（仅管理员可见，选填）">
      <button class="primary" type="submit" title="生成一次性邀请链接">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12h14"/><path d="M12 5v14"/></svg>
        <span data-i18n="Invite">邀请新人</span>
      </button>
    </form>
  </div>

  <div id="members"></div>

  <footer>
    <span id="version"></span>
    <a href="/help" target="_blank" rel="noopener noreferrer" data-i18n="Guide">使用帮助</a>
  </footer>
</section>

<p id="status" role="status"></p>

<dialog id="issued" aria-labelledby="issuedTitle">
  <div class="dlg-head">
    <h2 id="issuedTitle" data-i18n="One-time invitation">一次性邀请链接</h2>
    <button id="close" class="icon-btn" type="button" title="关闭" aria-label="关闭">
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M18 6 6 18"/><path d="m6 6 12 12"/></svg>
    </button>
  </div>
  <small data-i18n="Private, valid once within 24h.">私发给一位成员，24 小时内有效且仅可兑换一次。</small>
  <div class="link-box">
    <input id="link" readonly>
    <button id="copyLink" class="primary icon-btn" type="button" title="复制链接" aria-label="复制链接">
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect width="14" height="14" x="8" y="8" rx="2"/><path d="M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2"/></svg>
    </button>
  </div>
  <p id="copyStatus" role="status"></p>
</dialog>
</main>
<script nonce="${nonce}">
(() => {
    'use strict';
    const $ = id => document.getElementById(id);
    const english = navigator.language.startsWith('en');
    const t = (en, zh) => english ? en : zh;
    if (english) {
        document.documentElement.lang = 'en';
        for (const el of document.querySelectorAll('[data-i18n]')) el.textContent = el.dataset.i18n;
    }
    const NS = 'http://www.w3.org/2000/svg';
    const ICONS = {
        link: ['M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71', 'M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71'],
        edit: ['M12 20h9', 'M16.5 3.5a2.12 2.12 0 1 1 3 3L7 19l-4 1 1-4Z'],
        trash: ['M3 6h18', 'M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6', 'M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2'],
        clearAvatar: ['M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2', 'M12 7a4 4 0 1 0 0-8 4 4 0 0 0 0 8', 'M2 2l20 20'],
        check: ['M20 6 9 17l-5-5'],
        x: ['M18 6 6 18', 'M6 6l12 12'],
    };
    const svgIcon = name => {
        const svg = document.createElementNS(NS, 'svg');
        svg.setAttribute('viewBox', '0 0 24 24');
        svg.setAttribute('fill', 'none');
        svg.setAttribute('stroke', 'currentColor');
        svg.setAttribute('stroke-width', '1.8');
        svg.setAttribute('stroke-linecap', 'round');
        svg.setAttribute('stroke-linejoin', 'round');
        for (const d of ICONS[name]) {
            const p = document.createElementNS(NS, 'path');
            p.setAttribute('d', d);
            svg.append(p);
        }
        return svg;
    };
    const percent = value => Number.isFinite(value) ? Number(value.toFixed(2)) + '%' : '—';
    const stamp = ms => new Date(ms).toLocaleString();
    const add = (parent, tag, text, className = '') => {
        const el = document.createElement(tag);
        if (className) el.className = className;
        if (text) el.textContent = text;
        parent.append(el);
        return el;
    };
    let secret = '', busy = false, timer, members = [], policyDirty = false, revision = 0;
    function notify(message, error = false) {
        clearTimeout(timer);
        $('status').toggleAttribute('data-error', error);
        $('status').textContent = message;
        timer = setTimeout(() => { $('status').textContent = ''; }, error ? 6000 : 2200);
    }
    function iconAction(parent, icon, title, fn, danger = false) {
        const btn = add(parent, 'button', '', danger ? 'icon-btn danger' : 'icon-btn');
        btn.type = 'button';
        btn.title = title;
        btn.setAttribute('aria-label', title);
        btn.append(svgIcon(icon));
        btn.onclick = fn;
        return btn;
    }
    function makeAvatar(id, nickname, avatarVer, extraClass = '') {
        const tone = Number.parseInt(id || '0', 10) % 6;
        const label = (nickname && Array.from(nickname.trim())[0]) || ('#' + (id || '?'));
        const box = document.createElement('span');
        box.className = 'avatar av-' + (Number.isFinite(tone) ? Math.abs(tone) : 0) + (extraClass ? ' ' + extraClass : '');
        box.textContent = label;
        if (id && avatarVer > 0) {
            const img = document.createElement('img');
            img.src = '/avatar/' + encodeURIComponent(id) + '?v=' + avatarVer;
            img.alt = '';
            img.loading = 'lazy';
            img.onerror = () => img.remove();
            box.append(img);
        }
        return box;
    }
    const isFrozen = usage => Number.isFinite(usage.resumeCredit) || usage.until > Date.now();
    function renderFilterTabs() {
        const host = $('filterTabs');
        host.replaceChildren();
        const counts = {
            all: members.length,
            joined: members.filter(m => m.active && m.devices > 0).length,
            off: members.filter(m => !m.active).length,
            pending: members.filter(m => m.pending).length,
            cooldown: members.filter(m => isFrozen(m.usage)).length,
        };
        const tabs = [
            ['all', t('All', '全部')],
            ['joined', t('Participating', '当前参与')],
            ['off', t('Paused', '已暂停')],
            ['pending', t('Pending', '待加入')],
        ];
        if (counts.cooldown) tabs.push(['cooldown', t('Frozen', '冻结中')]);
        else if ($('subset').value === 'cooldown') $('subset').value = 'all';
        const current = $('subset').value || 'all';
        for (const [val, label] of tabs) {
            const btn = add(host, 'button', label + ' ' + counts[val], 'ftab');
            btn.type = 'button';
            btn.setAttribute('aria-pressed', String(current === val));
            btn.onclick = () => {
                $('subset').value = val;
                renderFilterTabs();
                filterMembers();
            };
        }
    }
    function memberCard({ id, nickname, note, active, devices, pending, avatar_ver, usage }, flexible) {
        const card = add($('members'), 'article', '', active ? 'card' : 'card paused');
        card.dataset.id = id;
        const joined = active && devices > 0;
        const head = add(card, 'div', '', 'card-head');
        const idWrap = add(head, 'div', '', 'card-id-wrap');
        idWrap.append(makeAvatar(id, nickname, avatar_ver));
        const info = add(idWrap, 'div', '', 'card-title-box');
        add(info, 'div', nickname || t('Unnamed', '未设置昵称'), 'card-name').dir = 'auto';
        add(info, 'div', '#' + id + ' · ' + devices + t(' devices', ' 台设备') + (pending && devices ? t(' · Link pending', ' · 待兑换') : ''), 'card-meta');
        const right = add(head, 'div', '', 'card-right');
        const sw = add(right, 'button', '', 'switch');
        sw.type = 'button';
        sw.setAttribute('role', 'switch');
        sw.setAttribute('aria-checked', String(active));
        sw.title = active ? t('Pause member (exclude from quota)', '暂停参与（暂不计入平摊）') : t('Enable member', '恢复参与');
        sw.setAttribute('aria-label', sw.title);
        sw.onclick = () => request('update', { id, note, active: !active });
        if (note) add(card, 'div', note, 'card-note').dir = 'auto';
        const windows = add(card, 'div', '', 'windows');
        for (const [label, stat] of [[t('1h', '近 1 小时'), usage.hour], [t('24h', '近 24 小时'), usage.day], [t('7d', '近 7 天'), usage.week]]) {
            const cell = add(windows, 'div', '', 'win-cell');
            add(cell, 'small', label);
            add(cell, 'b', String(stat.count));
            add(cell, 'span', t('Est. ', '约 ') + percent(stat.cost));
        }
        const cooling = isFrozen(usage);
        if (joined || cooling) {
            const extra = add(card, 'div', '', 'card-extra');
            if (joined) {
                const debt = usage.credit < 0;
                add(extra, 'span', (debt ? t('Borrowed ', '已透支 ') : t('Credit ', '积攒额度 ')) + percent(Math.abs(usage.credit)));
                if (flexible && Number.isFinite(usage.borrowLimit)) {
                    add(extra, 'span', t('Borrowing limit ', '透支上限 ') + percent(usage.borrowLimit));
                }
            }
            if (cooling) {
                const target = Number.isFinite(usage.resumeCredit)
                    ? t(' · Credit target ', ' · 个人额度恢复至 ') + percent(usage.resumeCredit) : '';
                const estimate = usage.until > Date.now() ? t('Estimated release ', '预计解冻 ') + stamp(usage.until) : t('Frozen', '冻结中');
                add(extra, 'span', estimate + target, 'danger');
            }
        }
        const editor = add(card, 'div', '', 'note-edit');
        editor.hidden = true;
        const input = add(editor, 'input');
        input.maxLength = 40;
        input.autocomplete = 'off';
        input.placeholder = t('Private note (admin only)', '私密备注（仅管理员可见）');
        input.defaultValue = note;
        input.value = note;
        iconAction(editor, 'check', t('Save note', '保存备注'), () => request('update', { id, note: input.value.trim(), active }));
        iconAction(editor, 'x', t('Cancel', '取消'), () => { input.value = note; editor.hidden = true; });
        const foot = add(card, 'div', '', 'card-foot');
        const statusText = !active ? t('Paused', '已暂停') : joined ? t('Active', '当前参与') : pending ? t('Invited', '待加入') : t('Unbound', '未绑设备');
        add(foot, 'span', statusText, !active ? 'pill off' : joined ? 'pill' : 'pill warn');
        const actions = add(foot, 'div', '', 'foot-actions');
        if (active) iconAction(actions, 'link', t('Reissue link', '补发邀请链接'), () => {
            if (!pending || confirm(t('Reissue link? Previous link expires.', '补发链接？原链接将失效。'))) request('invite', { id });
        });
        iconAction(actions, 'edit', t('Edit note', '编辑备注'), () => {
            editor.hidden = !editor.hidden;
            if (!editor.hidden) input.focus();
        });
        if (avatar_ver > 0) iconAction(actions, 'clearAvatar', t('Clear avatar', '清除头像'), () => {
            if (confirm(t('Reset this member avatar to default?', '清除这位成员的自定义头像？'))) request('clear_avatar', { id });
        });
        iconAction(actions, 'trash', t('Remove member', '移出车队'), () => {
            if (confirm(t('Remove this member and revoke all their devices and links?', '将这位成员彻底移出车队，并失效其所有设备和链接？'))) request('remove', { id });
        }, true);
        return card;
    }
    function showPerson(node, person) {
        node.replaceChildren();
        if (!person) return add(node, 'b', '—');
        const wrap = add(node, 'div', '', 'person-row');
        wrap.append(makeAvatar(person.number, person.nickname, person.avatar_ver, 'mini'));
        const text = add(wrap, 'div');
        add(text, 'b', person.nickname || ('#' + person.number)).dir = 'auto';
        if (person.motto) add(text, 'small', person.motto).dir = 'auto';
    }
    function showQueue(queue) {
        $('queueSize').textContent = queue.size + t(' tasks', ' 项');
        showPerson($('current'), queue.current);
        showPerson($('previous'), queue.previous);
        const waiting = $('waiting');
        waiting.replaceChildren();
        if (!queue.waiting.length) return add(waiting, 'b', t('Empty', '无人等待'));
        const list = add(waiting, 'ol', '', 'wait-list');
        queue.waiting.forEach(person => {
            const chip = add(list, 'li', '', 'wait-chip');
            chip.append(makeAvatar(person.number, person.nickname, person.avatar_ver, 'tiny'));
            add(chip, 'span', person.nickname || ('#' + person.number)).dir = 'auto';
        });
    }
    function filterMembers() {
        const query = $('query').value.trim().toLowerCase();
        const filter = $('subset').value;
        let visible = 0;
        members.forEach((member, index) => {
            const { nickname, note, id, devices, active, pending, usage } = member;
            const matches = filter === 'all' || (filter === 'joined' && active && devices > 0)
                || (filter === 'off' && !active) || (filter === 'pending' && pending)
                || (filter === 'cooldown' && isFrozen(usage));
            const show = matches && [nickname, note, '#' + id].some(text => text.toLowerCase().includes(query));
            $('members').children[index].hidden = !show;
            if (show) visible++;
        });
        $('matches').textContent = members.length ? visible + '/' + members.length : '';
    }
    function display(data, action, fields, background) {
        $('updated').textContent = new Date().toLocaleTimeString();
        $('version').textContent = 'NAI Queue v' + data.version;
        $('intro').hidden = data.bound;
        showQueue(data.queue);
        const meter = $('meter');
        meter.hidden = !Number.isFinite(data.balance);
        if (!meter.hidden) meter.value = data.balance;
        const count = data.members.filter(m => m.active && m.devices > 0).length;
        $('count').textContent = count;
        $('balance').textContent = percent(data.balance);
        $('rate').textContent = percent(data.rate || null);
        $('share').textContent = percent(count && data.rate ? data.rate / count : null);
        const day = data.members.reduce((sum, m) => sum + m.usage.day.cost, 0);
        const week = data.members.reduce((sum, m) => sum + m.usage.week.cost, 0);
        $('total').textContent = t('Team 24h ', '全队 24h ') + percent(day) + t(' · 7d ', ' · 7d ') + percent(week);
        const stale = data.asOf && Date.now() - data.asOf >= 3600000;
        $('sample').classList.toggle('danger', !!stale);
        $('sample').textContent = data.asOf ? t('Sample ', '采样 ') + stamp(data.asOf) + (stale ? t(' (stale)', ' · 已过期') : '') : t('No sample', '暂无采样');
        if (!policyDirty || (action === 'policy' && $('mode').value === fields.mode && $('daily').valueAsNumber === fields.daily && $('reserve').valueAsNumber === fields.reserve)) {
            for (const key of ['mode', 'daily', 'reserve']) $(key).value = data[key];
            syncModeUI(data.mode);
            policyDirty = false;
        }
        const modeLabel = data.mode === 'fair' ? t('Equal shares', '公平均分')
            : data.mode === 'observe' ? t('Observe', '仅统计') : t('Flexible sharing', '弹性共享');
        $('modeTitle').textContent = modeLabel;
        const advisory = stale || !data.asOf || !Number.isFinite(data.balance) || !(data.rate > 0);
        const reduced = data.mode === 'protect' && data.members.some(m => m.usage.draining);
        const detail = data.mode !== 'observe' && advisory ? t(' · Warnings only', ' · 暂仅提醒')
            : reduced ? t(' · Reduced borrowing', ' · 透支上限已下调') : '';
        $('modeBadge').textContent = t('V5 · ', 'V5 · ') + modeLabel + detail;
        const keep = new Map();
        for (const card of $('members').children) {
            const editor = card.querySelector('.note-edit');
            const input = editor && editor.querySelector('input');
            if (!input) continue;
            const dirty = input.value !== input.defaultValue;
            const saved = action === 'update' && fields.id === card.dataset.id && fields.note === input.value.trim();
            if ((dirty && !saved) || !editor.hidden) {
                if (background) return;
                keep.set(card.dataset.id, { value: dirty && !saved ? input.value : null, open: !editor.hidden });
            }
        }
        if (background && $('members').contains(document.activeElement)) return;
        $('members').replaceChildren();
        members = data.members;
        if (!members.length) add($('members'), 'div', t('No members yet. Create an invitation above.', '暂无成员，在上方生成第一条邀请。'), 'empty');
        for (const member of members) {
            const card = memberCard(member, data.mode === 'protect' && !advisory);
            const draft = keep.get(member.id);
            if (draft) {
                const editor = card.querySelector('.note-edit');
                editor.hidden = !draft.open;
                if (draft.value !== null) editor.querySelector('input').value = draft.value;
            }
        }
        renderFilterTabs();
        filterMembers();
        $('login').hidden = true;
        $('tools').hidden = $('team').hidden = false;
        if (data.invite) {
            $('link').value = location.origin + '/#invite=' + encodeURIComponent(data.invite);
            $('copyStatus').textContent = '';
            $('issued').showModal();
        }
    }
    async function request(action, fields = {}, background = false) {
        if (busy) return;
        const id = ++revision;
        if (!background) {
            busy = true;
            document.body.setAttribute('aria-busy', 'true');
            notify(t('Syncing…', '同步中…'));
        }
        try {
            const response = await fetch('/admin', { method: 'POST', redirect: 'error', mode: 'same-origin', credentials: 'omit', cache: 'no-store',
                headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ secret, action, ...fields }), signal: AbortSignal.timeout(15000) });
            const data = await response.json();
            if (!secret || id !== revision) return;
            if (!response.ok) {
                if (data.error === 'DENIED') clearSession();
                if (background) stopPolling();
                const errors = {
                    DENIED: t('Invalid administrator key.', '管理员密钥不正确。'),
                    INVALID: t('Check input or member status.', '请检查输入或成员状态。'),
                    NOT_FOUND: t('Member not found.', '找不到成员，请刷新。'),
                    LIMIT: t('Member or device limit reached.', '已达成员或设备上限。'),
                };
                notify(Object.hasOwn(errors, data.error) ? errors[data.error] : t('Request failed.', '请求失败，请重试。'), true);
                return;
            }
            display(data, action, fields, background);
            if (background) return;
            if (action === 'invite' && !fields.id && fields.note === $('note').value.trim()) $('note').value = '';
            notify(data.invite ? '' : t('Saved', '已更新'));
        } catch {
            if (id !== revision || !secret) return;
            if (background) stopPolling();
            notify(t('Network error. Refresh to verify.', '网络异常，请刷新确认结果。'), true);
        } finally {
            if (!background) {
                if (!$('login').hidden) secret = '';
                busy = false;
                document.body.removeAttribute('aria-busy');
            }
        }
    }
    $('login').onsubmit = event => {
        event.preventDefault();
        if (busy) return;
        secret = $('secret').value;
        $('secret').value = '';
        request('list');
    };
    $('toggleSecret').onclick = () => {
        $('secret').type = $('secret').type === 'password' ? 'text' : 'password';
    };
    const syncModeUI = mode => {
        const val = mode === 'observe' || mode === 'fair' ? mode : 'protect';
        $('mode').value = val;
        for (const btn of document.querySelectorAll?.('.mode-card') || []) btn.setAttribute('aria-pressed', String(btn.dataset.mode === val));
        $('reserveWrap')?.classList?.toggle('is-muted', val === 'observe');
        if ($('reserveNote')) $('reserveNote').hidden = val !== 'observe';
    };
    for (const btn of document.querySelectorAll?.('.mode-card') || []) {
        btn.onclick = () => { policyDirty = true; syncModeUI(btn.dataset.mode); };
    }
    const setSettings = open => {
        const panel = $('settings');
        panel.hidden = !open;
        panel.open = open;
        $('toggleSettings').classList?.toggle('active', open);
    };
    $('toggleSettings').onclick = () => setSettings($('settings').hidden);
    $('closeSettings').onclick = () => setSettings(false);
    $('invite').onsubmit = event => { event.preventDefault(); request('invite', { note: $('note').value.trim() }); };
    $('policy').onsubmit = event => {
        event.preventDefault();
        request('policy', { mode: $('mode').value, daily: $('daily').valueAsNumber, reserve: $('reserve').valueAsNumber });
    };
    $('refresh').onclick = () => request('list');
    $('logout').onclick = clearSession;
    $('close').onclick = () => $('issued').close();
    $('issued').onclose = () => { $('link').value = ''; };
    $('copyLink').onclick = async () => {
        try {
            await navigator.clipboard.writeText($('link').value);
            $('copyStatus').textContent = t('Copied to clipboard.', '已复制到剪贴板。');
        } catch {
            $('link').select();
            $('copyStatus').textContent = t('Press Ctrl/Cmd+C to copy.', '请手动复制已选中内容。');
        }
    };
    $('query').oninput = $('subset').onchange = filterMembers;
    $('policy').oninput = () => { policyDirty = true; };
    let polling;
    function stopPolling() {
        clearInterval(polling);
        $('autoRefresh').checked = false;
    }
    $('autoRefresh').onchange = () => {
        if (!$('autoRefresh').checked) return stopPolling();
        polling = setInterval(() => {
            if (secret && !document.hidden && !$('issued').open && !busy) request('list', {}, true);
        }, 15000);
    };
    function clearSession() {
        revision++;
        stopPolling();
        secret = $('secret').value = $('link').value = $('note').value = $('query').value = '';
        $('subset').value = 'all';
        $('issued').close();
        for (const id of ['members', 'filterTabs', 'current', 'previous', 'waiting', 'status', 'count', 'balance', 'rate', 'share', 'total', 'sample', 'updated', 'matches', 'queueSize', 'version', 'modeTitle', 'modeBadge']) $(id).replaceChildren();
        $('meter').value = 0;
        $('policy').reset();
        syncModeUI('protect');
        setSettings(false);
        members = [];
        policyDirty = false;
        $('team').hidden = $('tools').hidden = true;
        $('login').hidden = false;
    }
    window.addEventListener('pagehide', clearSession);
})();
</script></body></html>`, {
        headers: {
            'Content-Type': 'text/html; charset=utf-8',
            'Cache-Control': 'no-store',
            'Content-Security-Policy': "default-src 'none'; script-src 'nonce-" + nonce + "'; style-src 'nonce-" + nonce + "'; img-src 'self'; connect-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'",
            'Referrer-Policy': 'no-referrer',
            'X-Content-Type-Options': 'nosniff',
        },
    });
}
