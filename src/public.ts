export const VERSION = '2.1.0';
type Mode = 'managed' | 'legacy' | 'invalid';

/** Public configuration only. Never read a team, the URL fragment or a member record here. */
export function publicPage(mode: Mode, help: boolean) {
    const managed = mode === 'managed';
    const status = managed ? '邀请制已配置' : mode === 'legacy' ? '旧版排队模式' : '配置待修复';
    const actions = managed ? '<a class="primary" href="/admin">进入管理员控制台 <span aria-hidden="true">↗</span></a>' : '';
    const guide = managed ?         '<p>管理员首次加入时，请先确认共用的 NAI 档案。首次成功加入会将车队绑定到该档案的密钥指纹。</p>' :
        '<p>在 Cloudflare 的 Worker 设置中检查 QUEUE 存储绑定。添加名为 ADMIN_TOKEN 的密钥，使用密码管理器生成并保存至少 24 位的随机字符串，部署后刷新本页。</p>';
    const title = help ? '使用帮助' : 'NAI 云端排队';
    const html = `<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${title} · NAI Queue</title><style>
*{box-sizing:border-box}body{margin:0;background:#f6f7f3;color:#163c36;font:16px/1.75 system-ui,sans-serif}main{max-width:810px;padding:4vh 20px;margin:auto}
header,footer,nav,.brand{display:flex;align-items:center;gap:14px;flex-wrap:wrap}header,footer{justify-content:space-between}header{padding-bottom:32px}.brand{gap:9px;font-size:19px;font-weight:750;color:#163c36;text-decoration:none}
svg{background:#007966;border-radius:10px}small{border:1px solid #d6e4de;border-radius:24px;padding:4px 12px;color:#235448;background:${managed ? '#e5f4ec' : '#f8edce'}}
section{border:1px solid #dfe6df;border-radius:22px;padding:clamp(20px,5vw,42px);background:white;margin-bottom:20px}h1,h2,p{margin:0}h1{font-size:clamp(29px,5vw,42px);line-height:1.3;letter-spacing:-.02em}h2{font-size:19px}p,ol{color:#405d57;margin:12px 0 0}ol{padding-left:24px}li+li{margin-top:10px}nav{margin-top:24px}a{color:#006b59;text-underline-offset:4px}a:focus-visible{outline:3px solid #e9ac32;outline-offset:4px}.primary{background:#007966;color:white;border-radius:11px;text-decoration:none;padding:10px 18px;font-weight:600}.primary span{margin-left:10px}footer{color:#4f655f;font-size:14px;padding:4px}details{padding:14px 0;border-bottom:1px solid #e2e8e3}summary{font-weight:600;cursor:pointer}details:last-child{border:0;padding-bottom:0}code{overflow-wrap:anywhere}
</style></head><body><main>
<header><a href="/" class="brand"><svg aria-hidden="true" width="36" height="36" viewBox="0 0 36 36" fill="none" stroke="white" stroke-linecap="round" stroke-width="2.6"><path d="M9 11h11m-5 7h12M9 25h11M26 11h.2M9 18h.2M26 25h.2"/></svg>NAI Queue</a><small>${status}</small></header>
<section><h1>${title}</h1>${managed ? '<p>成员按张轮流生成。管理员可分发邀请链接，查看队列和 V5 用量估算。</p>' : guide}
<nav>${actions}<a href="${help ? '/' : '/help'}">${help ? '返回首页' : '使用帮助'}</a></nav></section>
<section><h2>${mode === 'legacy' ? '使用旧版排队' : '收到邀请链接？'}</h2>
${mode === 'legacy' ? '<p>在兼容客户端中填写服务地址。启用邀请制前，请等现有任务结束并更新所有客户端。</p>' :
'<ol><li>复制管理员发来的完整链接，保留 <code>#invite=</code> 后的内容。</li><li>在拟绘选择共用 NAI 档案，打开「排队协调」，粘贴链接并核对域名。</li><li>填写昵称，选择「加入车队」。链接仅限一人使用一次，24 小时内有效。</li></ol>'}
</section>
${help ? `<section><h2>常见问题</h2><details open><summary>管理员如何开始？</summary>${guide}<p>进入控制台，先为自己生成邀请链接并加入，再给每位成员分别发一条链接。请私下保存管理员密钥。</p></details>
<details><summary>换设备或链接失效怎么办？</summary><p>请管理员在原成员记录下补发链接，保留编号和用量。补发后旧链接失效。</p></details>
<details><summary>为什么后台生成连接失败？</summary><p>请酒馆管理员将排队服务的来源加入 NAI_GENERATION_ALLOWED_QUEUE_ORIGINS 后重启酒馆。浏览器直连无需此配置。</p></details>
<details><summary>V5 用量如何统计？</summary><p>客户端估算单张消耗，成功上报完成后计入。直接使用共用密钥的请求无法归属。首次使用建议先选「仅统计」。</p></details>
<details><summary>如何更新？</summary><p>核对新版本说明，等队列清空，在原 Worker 发布新版，保留名称、域名、密钥和 QueueDO 存储。更新后核对版本与成员记录。</p></details></section>` : ''}
<footer><span>NAI Queue · v${VERSION}</span><a href="/health">配置检查 JSON</a></footer>
</main></body></html>`;
    return new Response(html, { headers: {
        'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer',
        'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
        'X-Content-Type-Options': 'nosniff',
    } });
}
