export const VERSION = '1.0';
export const ADMIN_TOKEN_MIN_LENGTH = 15;
type Mode = 'managed' | 'legacy' | 'invalid';

/** Public configuration only. Never read a team, the URL fragment or a member record here. */
export function publicPage(mode: Mode, help: boolean) {
    const managed = mode === 'managed';
    const status = managed ? '邀请制已就绪' : mode === 'legacy' ? '旧版兼容模式' : '配置待修复';
    const dot = managed ? 'var(--ok)' : 'var(--warn)';
    const adminBtn = managed
        ? '<a class="btn primary" href="/admin">控制台<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12h14"/><path d="m12 5 7 7-7 7"/></svg></a>'
        : '';
    const fixNote = `<div class="notice">请在 Cloudflare Worker 设置中确认 <code>QUEUE</code> 绑定，并配置至少 ${ADMIN_TOKEN_MIN_LENGTH} 位 <code>ADMIN_TOKEN</code> 密钥后刷新。</div>`;
    const memberSteps = mode === 'legacy'
        ? '<p class="desc">在兼容客户端填入当前服务地址即可排队。切换邀请制前请等待当前任务完成并更新客户端。</p>'
        : `<ol class="steps">
<li><span>1</span><div><b>复制完整邀请链接</b><small>保留 <code>#invite=</code> 后的全部字符</small></div></li>
<li><span>2</span><div><b>在客户端粘贴</b><small>选好共用 NAI 档案，进入「排队协调」</small></div></li>
<li><span>3</span><div><b>填写昵称加入</b><small>单次有效，24 小时内使用</small></div></li>
</ol>`;

    const html = `<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>NAI Queue</title><style>
:root{
  color-scheme:light dark;
  --bg:#fafafa;--surface:#ffffff;--surface-2:#f4f4f5;--border:#e4e4e7;--border-strong:#d4d4d8;
  --ink:#18181b;--muted:#71717a;--accent:#18181b;--accent-fg:#fafafa;--accent-hover:#27272a;
  --ok:#10b981;--warn:#f59e0b;--warn-bg:#fef3c7;--warn-fg:#92400e;
}
@media (prefers-color-scheme:dark){
  :root{
    --bg:#09090b;--surface:#111113;--surface-2:#18181b;--border:#27272a;--border-strong:#3f3f46;
    --ink:#f4f4f5;--muted:#a1a1aa;--accent:#fafafa;--accent-fg:#09090b;--accent-hover:#e4e4e7;
    --ok:#34d399;--warn:#fbbf24;--warn-bg:#2e2108;--warn-fg:#fcd34d;
  }
}
*{box-sizing:border-box}
body{margin:0;background:var(--bg);color:var(--ink);font:14px/1.55 -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif;-webkit-font-smoothing:antialiased}
main{max-width:600px;margin:0 auto;padding:36px 16px 56px}
header{display:flex;align-items:center;justify-content:space-between;gap:12px;margin-bottom:24px}
.brand{display:inline-flex;align-items:center;gap:9px;color:var(--ink);text-decoration:none;font-weight:600;font-size:15px;letter-spacing:-.01em}
.brand svg{width:24px;height:24px;flex-shrink:0}
.pill{display:inline-flex;align-items:center;gap:6px;font-size:12px;color:var(--muted);border:1px solid var(--border);background:var(--surface);padding:3px 10px;border-radius:999px}
.pill i{width:7px;height:7px;border-radius:999px;background:${dot};display:inline-block}
.card{background:var(--surface);border:1px solid var(--border);border-radius:10px;padding:18px;margin-bottom:12px}
.hero{display:flex;align-items:center;justify-content:space-between;gap:16px;flex-wrap:wrap}
h1{margin:0;font-size:18px;font-weight:600;letter-spacing:-.02em}
h2{margin:0 0 12px;font-size:13.5px;font-weight:600;color:var(--muted)}
.desc{margin:4px 0 0;font-size:13px;color:var(--muted)}
.btn{display:inline-flex;align-items:center;gap:6px;height:34px;padding:0 14px;border-radius:7px;font-size:13px;font-weight:500;text-decoration:none;white-space:nowrap;transition:background .15s}
.btn svg{width:14px;height:14px}
.primary{background:var(--accent);color:var(--accent-fg)}
.primary:hover{background:var(--accent-hover)}
.notice{margin-top:14px;padding:10px 12px;border-radius:8px;background:var(--warn-bg);color:var(--warn-fg);font-size:12.5px}
.steps{list-style:none;margin:0;padding:0;display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:10px}
.steps li{background:var(--surface-2);border-radius:8px;padding:12px;display:flex;flex-direction:column;gap:8px}
.steps span{width:20px;height:20px;border-radius:999px;background:var(--surface);border:1px solid var(--border-strong);font-size:11.5px;font-weight:600;display:inline-flex;align-items:center;justify-content:center}
.steps b{display:block;font-size:13px;font-weight:600;margin-bottom:2px}
.steps small{display:block;font-size:12px;color:var(--muted);line-height:1.45}
code{font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:12px;background:var(--surface);border:1px solid var(--border);padding:0 4px;border-radius:4px;overflow-wrap:anywhere}
details.faq{border:1px solid var(--border);background:var(--surface);border-radius:10px;padding:0 16px}
details.faq>summary{list-style:none;cursor:pointer;display:flex;align-items:center;justify-content:space-between;padding:13px 0;font-size:13.5px;font-weight:500}
details.faq>summary::-webkit-details-marker{display:none}
details.faq>summary svg{width:15px;height:15px;color:var(--muted);transition:transform .15s}
details.faq[open]>summary svg{transform:rotate(180deg)}
.qa{border-top:1px solid var(--border);padding:12px 0 14px;display:grid;gap:12px}
.qa dt{font-size:13px;font-weight:600;margin:0}
.qa dd{margin:3px 0 0;font-size:12.5px;color:var(--muted)}
footer{margin-top:18px;display:flex;align-items:center;justify-content:space-between;font-size:12px;color:var(--muted);padding:0 2px}
footer a{color:var(--muted);text-decoration:none}
footer a:hover{color:var(--ink)}
@media (max-width:560px){
  main{padding:20px 12px 44px}
  .steps{grid-template-columns:1fr}
  .steps li{flex-direction:row;align-items:flex-start}
  .btn{width:100%;justify-content:center;height:38px}
}
</style></head><body><main>
<header>
  <a href="/" class="brand">
    <svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><rect width="24" height="24" rx="6" fill="currentColor"/><path d="M7 8.5h10M7 12h7M7 15.5h4.5" stroke="var(--bg)" stroke-width="2" stroke-linecap="round"/><circle cx="16.5" cy="15.5" r="1.5" fill="#10b981"/></svg>
    NAI Queue
  </a>
  <span class="pill"><i aria-hidden="true"></i>${status}</span>
</header>
<section class="card">
  <div class="hero">
    <div>
      <h1>云端排队服务</h1>
      <p class="desc">按成员轮流生图 · 邀请制准入 · V5 估算保护</p>
    </div>
    ${adminBtn}
  </div>
  ${managed ? '' : fixNote}
</section>
<section class="card">
  <h2>${mode === 'legacy' ? '旧版接入' : '成员加入'}</h2>
  ${memberSteps}
</section>
<details class="faq"${help ? ' open' : ''}>
  <summary>常见问题<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m6 9 6 6 6-6"/></svg></summary>
  <dl class="qa">
    <div><dt>管理员如何首次启用？</dt><dd>进入控制台，先为自己生成第一条邀请并在客户端加入，即可绑定共用 NAI 档案；之后再私发给其他成员。</dd></div>
    <div><dt>换设备或链接失效怎么办？</dt><dd>在控制台原成员下补发新链接即可，保留原有编号与用量记录，旧链接自动失效。</dd></div>
    <div><dt>后台生成连接失败？</dt><dd>使用酒馆后台生图时，需将本服务域名加入 <code>NAI_GENERATION_ALLOWED_QUEUE_ORIGINS</code> 并重启；浏览器直连无需配置。</dd></div>
    <div><dt>V5 用量如何统计？</dt><dd>由客户端上报单张估算消耗，绕过队列的请求无法归属。默认采用弹性共享。管理员可切换为公平均分或仅统计。</dd></div>
  </dl>
</details>
<footer><span>v${VERSION}</span><a href="/health">/health</a></footer>
</main></body></html>`;
    return new Response(html, { headers: {
        'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer',
        'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
        'X-Content-Type-Options': 'nosniff',
    } });
}
