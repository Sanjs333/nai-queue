/** Standalone management console. No external resources or persistent browser state. */
export function adminPage(): Response {
    const nonce = crypto.randomUUID();
    return new Response(`<!doctype html>
<html lang="zh-CN"><head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title data-i18n="NAI Queue · Team management">NAI Queue · 车队管理</title>
<style nonce="${nonce}">
* { box-sizing:border-box }
:root { color-scheme:light; --ink:#163c36; --muted:#596f69; --line:#d9e3dc; --green:#007966; --red:#a03836 }
body { margin:0; color:var(--ink); background:#f6f7f3; font:15px/1.55 system-ui,sans-serif; font-variant-numeric:tabular-nums }
main { width:min(1050px,94%); margin:3.5vh auto 12vh }
h1,h2,p { margin:0 }
h1 { font-size:24px; letter-spacing:.04em }
h2 { font-size:18px }
small,summary,label { color:var(--muted); font-size:14px }
header,.row { display:flex; align-items:center; gap:10px; flex-wrap:wrap }
header,.split { justify-content:space-between }
header { margin-bottom:20px }
form,.panel,article,dialog { background:#fff; border:1px solid var(--line); border-radius:17px; padding:20px; color:inherit }
dialog { width:min(410px,96%) }
#login button { width:100%; margin-top:15px }
input,button,select { border:1px solid #b8ccc3; border-radius:10px; background:white; color:var(--ink); padding:9px 12px; min-height:44px; max-width:100%; font:inherit }
input,select { display:block; width:100%; font-size:16px; margin-top:5px }
button,summary { cursor:pointer; font-weight:600 }
button:hover { background:#e8f4ee }
.primary { color:white; background:var(--green); border-color:transparent }
.primary:hover { background:#095343 }
.danger,#status[data-error] { color:var(--red) }
:focus-visible { outline:3px solid #e8983d; outline-offset:3px }
[aria-busy=true] button { opacity:.65; cursor:wait }
#status { position:fixed; bottom:3vh; left:50%; transform:translateX(-50%); width:max-content; max-width:90vw; padding:9px 16px; border:1px solid var(--line); border-radius:14px; background:white; box-shadow:0 4px 18px #092e211f; z-index:1 }
#status { pointer-events:none }
#status:empty,[hidden] { display:none !important }
.grid,.stats { display:grid; gap:14px; grid-template-columns:repeat(4,minmax(0,1fr)) }
.stats { color:white; border-radius:18px; padding:24px }
.stats small { color:#c3dbd0 }
.stats strong { display:block; font-weight:600 }
#total { grid-column:1 / -1; border-top:1px solid #ffffff38; padding-top:12px; overflow-wrap:anywhere }
#sample { display:block; margin:7px 2px 18px }
#policy { margin-top:14px; padding:0; border:0; align-items:end }
#invite { border:0; padding:0; background:transparent; align-items:end }
#invite label { flex:1 1 155px }
#members { margin-top:22px; grid-template-columns:repeat(auto-fit,minmax(min(310px,100%),1fr)) }
article { min-width:0; overflow-wrap:anywhere }
article strong { font-size:18px }
article small { display:block }
.pill { background:#e2f4ea; color:#18634b; padding:3px 10px; border-radius:22px; font-size:13px }
.off { color:#665438; background:#faf0d8 }
.windows { display:grid; grid-template-columns:repeat(3,minmax(0,1fr)); border-block:1px solid var(--line); padding-block:12px; margin-block:14px; gap:6px }
.windows b { display:block }
article label,dialog label,dialog .row,details { display:block; margin-top:12px }
.actions,.row.controls { display:flex; gap:8px; flex-wrap:wrap; margin-top:12px }
summary { color:var(--green) }
.member-bar { margin-top:26px; align-items:end }
dialog::backdrop { background:#0e292680 }
@media (max-width:720px) {
    .grid,.stats { grid-template-columns:repeat(2,minmax(0,1fr)) }
    form,.panel,article,dialog,.stats { padding:15px }
    h1 { font-size:21px }
    #invite { width:100% }
    #policy { grid-template-columns:1fr }
}
a { color:var(--green); text-underline-offset:4px }
a:hover { color:#0c5148 }
button { min-height:44px }
header { padding-block:6px 18px; border-bottom:1px solid var(--line) }
header a { display:inline-flex; align-items:center; min-height:44px }
.brand { font-weight:650; font-size:18px; letter-spacing:.025em; text-decoration:none; color:var(--ink); gap:10px }
.brand svg { width:36px; height:36px; color:var(--green); flex-shrink:0 }
#login { margin:10vh auto 0; width:min(420px,100%); padding:clamp(18px,5vw,32px); box-shadow:0 14px 42px #163c3609 }
#login h1,#login label { display:block; margin-bottom:14px }
#login p { margin-top:16px; font-size:14px; color:var(--muted) }
#intro { background:#f8edce; color:#604b20; padding:16px 20px; border-radius:12px; margin-bottom:16px }
#intro p { margin-top:6px }
#intro a { color:inherit; font-weight:600 }
#team > .row:first-child { margin-block:24px 16px }
.stats { background:radial-gradient(ellipse at 87% 120%,#17665b,transparent 57%),#163c36 }
.stats strong { font-size:clamp(22px,3vw,30px) }
.stats meter { display:block; width:100%; accent-color:#8ce8c9; margin-top:6px; height:10px }
.stats meter::-webkit-meter-optimum-value { background:#8ce8c9 }
.stats meter::-webkit-meter-bar { background:#ffffff26; border:none }
#live { margin-block:14px }
#live label { display:flex; align-items:center; gap:10px; min-height:44px; cursor:pointer }
#autoRefresh { width:20px; height:20px; margin:0; min-height:0; accent-color:var(--green) }
.flow { display:grid; grid-template-columns:1fr 1fr 2fr; gap:12px; margin-top:12px }
.flow > div { background:#f5f7f4; padding:14px 16px; border-radius:10px; overflow-wrap:anywhere; min-width:0 }
.flow > div:first-child { background:#e5f5ed }
.flow b, .flow small { display:block }
.flow b { margin-top:4px }
.flow ol { padding-left:24px; margin:0; max-height:216px; overflow:auto }
.flow li::marker { color:var(--muted) }
summary { display:list-item; min-height:44px; padding-block:10px }
#settings { padding-block:8px }
#policy { margin-block:10px }
#policy > small { grid-column:1/-1 }
#members { align-items:start }
#members:empty { display:none }
#members article { display:flex; flex-direction:column; min-width:0 }
#members details { border-top:1px solid var(--line) }
#filter { margin-block:12px; align-items:flex-end }
#filter label:first-child { flex:1 1 220px }
#filter label:nth-child(2) { flex:0 1 180px }
#filter small { margin-block:auto }
#invite { flex:1 1 390px; max-width:510px }
footer { margin-top:32px; padding-block:20px; border-top:1px solid var(--line); color:var(--muted); font-size:14px }
@media (max-width:720px) {
    .flow { grid-template-columns:1fr 1fr }
    .flow > div:last-child { grid-column:1/-1 }
    .flow > div { padding:12px }
    #filter label:nth-child(2) { flex:1 1 165px }
    #invite { max-width:none }
}
@media (max-width:420px) {
    .flow { grid-template-columns:1fr }
    #invite button { width:100% }
    .stats { column-gap:8px }
    .stats strong { font-size:20px }
}
</style></head><body><main>
<header>
<a href="/" class="brand"><svg viewBox="0 0 36 36" aria-hidden="true"><rect x="0" y="0" width="36" height="36" rx="11" fill="currentColor"/><path d="M9 11h17M9 18h12M9 25h7" fill="none" stroke="#fff" stroke-width="3.6" stroke-linecap="round"/><circle cx="26" cy="25" r="3" fill="#f8d59c"/></svg>NAI Queue</a>
<div class="row"><a href="/help" target="_blank" rel="noopener noreferrer" data-i18n="Help">使用帮助</a>
<div class="row" id="tools" hidden><button id="refresh" data-i18n="Refresh">刷新</button><button id="logout" data-i18n="Sign out">退出管理</button></div></div></header>
<form id="login" autocomplete="off">
<h1 data-i18n="Team administration">车队管理</h1>
<label><span data-i18n="Administrator key">管理员密钥</span><input type="password" id="secret" required autocomplete="off"></label>
<button class="primary" data-i18n="Sign in">进入管理页</button>
<p data-i18n="Use the ADMIN_TOKEN set during deployment.">使用部署时设置的 ADMIN_TOKEN。</p></form>
<section id="team" hidden>
<div class="row split"><h1 data-i18n="Team overview">车队概览</h1><small id="updated"></small></div>
<aside id="intro" hidden><b data-i18n="Create your own invitation first">先为自己生成邀请链接</b>
<p data-i18n="The first member binds the shared NAI account. Select the correct profile in your client before joining.">首次加入会绑定全队的 NAI 账号。请先在客户端选好共用档案。</p>
<a href="#note" data-i18n="Go to invitations">前往邀请</a></aside>
<div class="stats">
<div><small data-i18n="Active members">参与分配人数</small><strong id="count"></strong></div>
<div><small data-i18n="Estimated V5 balance">V5 预计余量</small><strong id="balance"></strong><meter id="meter" min="0" max="100" hidden aria-labelledby="balance"></meter></div>
<div><small data-i18n="Daily recovery">每日恢复</small><strong id="rate"></strong></div>
<div><small data-i18n="Daily recovery per member">人均每日恢复</small><strong id="share"></strong></div>
<div id="total"></div>
</div>
<small id="sample"></small>
<section id="live" class="panel">
<div class="row split"><div class="row"><h2 data-i18n="Live queue">实时队列</h2><span class="pill" id="queueSize"></span></div>
<label><input type="checkbox" id="autoRefresh" autocomplete="off"><span data-i18n="Refresh every 15 seconds">每 15 秒刷新</span></label></div>
<div class="flow">
<div><small data-i18n="Generating">正在生成</small><div id="current"></div></div>
<div><small data-i18n="Last success">上次完成</small><div id="previous"></div></div>
<div><small data-i18n="Waiting members in order">成员等待顺序</small><div id="waiting"></div></div>
</div></section>
<details class="panel" id="settings"><summary id="modeTitle"></summary>
<form class="grid" id="policy">
<label><span data-i18n="Mode">管理模式</span><select id="mode"><option value="observe" data-i18n="Observe">仅统计</option><option value="protect" data-i18n="Protect">启用保护</option></select></label>
<label><span data-i18n="Fallback daily recovery (%, 0 = unknown)">备用每日恢复（%，0 表示未知）</span><input id="daily" type="number" min="0" max="100" step="any" required></label>
<label><span data-i18n="Reserve (%)">公共安全余量（%）</span><input id="reserve" type="number" min="0" max="50" step="any" required></label>
<button class="primary" data-i18n="Save settings">保存设置</button>
<small data-i18n="Protection only warns when the recovery rate is unknown or the last sample is at least an hour old.">恢复速度未知或余量数据已过期时，保护模式只提醒。</small></form></details>
<div class="row split member-bar"><div><h2 data-i18n="Team members">车队成员</h2>
<small data-i18n="Only active members with devices participate in allocation.">按已绑定设备的启用成员数分配额度</small></div>
<form id="invite" class="row"><label><span data-i18n="Private note (optional)">管理员备注（选填）</span><input id="note" maxlength="40" autocomplete="off"></label>
<button class="primary" data-i18n="Create invitation link">生成邀请链接</button></form></div>
<small data-i18n="Reissue a link to add a device to an existing member.">已有成员绑定新设备，请在「管理成员」中补发链接。</small>
<div class="row" id="filter">
<label><span data-i18n="Find by name, number or note">搜索昵称、编号或备注</span><input id="query" type="search" maxlength="80" autocomplete="off"></label>
<label><span data-i18n="Filter by status">成员状态</span><select id="subset"><option value="all" data-i18n="All members">全部成员</option><option value="joined" data-i18n="Active">已加入</option><option value="pending" data-i18n="Pending invitations">邀请未使用</option><option value="off" data-i18n="Disabled">已停用</option><option value="cooldown" data-i18n="Cooling down">冷却中</option></select></label>
<small id="matches" role="status"></small></div>
<div id="members" class="grid"></div>
<footer class="row split"><span id="version"></span><a href="/help" target="_blank" rel="noopener noreferrer" data-i18n="Deployment and updates">部署与更新</a></footer></section>
<p id="status" role="status"></p>
<dialog id="issued" aria-labelledby="issuedTitle">
<h2 id="issuedTitle" data-i18n="One-time invitation">一次性邀请</h2>
<small data-i18n="Send this link privately to one member. Valid once within 24 hours.">请私发给一位成员，链接在 24 小时内可用一次。</small>
<label><span data-i18n="Invitation link">邀请链接</span><input id="link" readonly></label>
<div class="row controls"><button id="copyLink" class="primary" data-i18n="Copy link">复制链接</button><button id="close" data-i18n="Close">关闭</button></div>
<p id="copyStatus" role="status"></p></dialog>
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
    const percent = value => Number.isFinite(value) ? Number(value.toFixed(3)) + '%' : '—';
    const stamp = ms => new Date(ms).toLocaleString();
    const add = (parent, tag, text, className = '') => {
        const el = document.createElement(tag);
        el.className = className;
        if (text) el.textContent = text;
        parent.append(el);
        return el;
    };
    let secret = '', busy = false, timer, members = [], policyDirty = false, revision = 0;
    function notify(message, error = false) {
        clearTimeout(timer);
        $('status').toggleAttribute('data-error', error);
        $('status').textContent = message;
        timer = setTimeout(() => { $('status').textContent = ''; }, error ? 7000 : 2500);
    }
    function memberCard({ id, nickname, note, active, devices, pending, usage }) {
        const card = add($('members'), 'article');
        card.dataset.id = id;
        const title = add(card, 'div', '', 'row split');
        add(title, 'strong', nickname || t('Unnamed', '未设置昵称')).dir = 'auto';
        const joined = active && devices > 0;
        add(title, 'span', !active ? t('Disabled', '已停用') : joined ? t('Active', '已加入') : pending ? t('Invited', '待加入') : t('Unbound', '未绑定'), joined ? 'pill' : 'pill off');
        add(card, 'small', '#' + id + ' · ' + devices + t(' devices', ' 台设备'));
        if (pending && devices) add(card, 'small', t('Pending invitation', '邀请未使用'));
        if (note) add(card, 'p', note).dir = 'auto';
        const windows = add(card, 'div', '', 'windows');
        for (const [label, stat] of [[t('1 hour','近 1 小时'), usage.hour], [t('24 hours','近 24 小时'), usage.day], [t('7 days','近 7 天'), usage.week]]) {
            const block = add(windows, 'div');
            add(block, 'small', label);
            add(block, 'b', stat.count + t(' images', ' 张'));
            add(block, 'small', t('Est. ', '约 ') + percent(stat.cost));
        }
        if (joined) add(card, 'p', t('Accrued V5 quota  ', '个人积攒额度  ') + percent(usage.credit));
        if (usage.until > Date.now()) add(card, 'p', t('Cooling down until ', '冷却至 ') + stamp(usage.until), 'danger');
        const edit = add(card, 'details');
        add(edit, 'summary', t('Manage member', '管理成员'));
        const label = add(edit, 'label', t('Private note', '管理员备注'));
        const input = add(label, 'input');
        input.maxLength = 40;
        input.autocomplete = 'off';
        input.defaultValue = note;
        const actions = add(edit, 'div', '', 'actions');
        const button = (name, fn, danger = false) => {
            add(actions, 'button', name, danger ? 'danger' : '').onclick = fn;
        };
        button(t('Save note', '保存备注'), () => request('update', { id, note:input.value.trim(), active }));
        button(active ? t('Disable', '停用') : t('Enable', '启用'), () => request('update', { id, note, active:!active }));
        if (active) button(t('Reissue link', '补发链接'), () => {
            if (!pending || confirm(t('Reissue the link? The previous link will expire.', '补发链接？原链接将失效。'))) request('invite', { id });
        });
        if (pending || devices) button(t('Revoke access', '撤销授权'), () => {
            if (confirm(t('Disable this member and revoke all their devices and links?', '停用这位成员并撤销其全部设备和邀请链接？'))) request('revoke', { id });
        }, true);
        if (!devices && !nickname) button(t('Remove invitation', '删除邀请'), () => {
            if (confirm(t('Delete this record? The invitation will expire.', '删除这条记录？邀请链接将失效。'))) request('remove', { id });
        }, true);
        return card;
    }
    function showPerson(node, person) {
        node.replaceChildren();
        if (!person) return add(node, 'b', '—');
        add(node, 'b', '#' + person.number + '  ' + person.nickname).dir = 'auto';
        if (person.motto) add(node, 'small', person.motto).dir = 'auto';
    }
    function showQueue(queue) {
        $('queueSize').textContent = queue.size + t(' tasks', ' 项任务');
        showPerson($('current'), queue.current);
        showPerson($('previous'), queue.previous);
        const waiting = $('waiting');
        waiting.replaceChildren();
        if (!queue.waiting.length) return add(waiting, 'b', t('No one waiting', '暂无等待成员'));
        const list = add(waiting, 'ol');
        for (const person of queue.waiting) showPerson(add(list, 'li'), person);
    }
    function filterMembers() {
        const query = $('query').value.trim().toLowerCase();
        const filter = $('subset').value;
        let visible = 0;
        members.forEach((member, index) => {
            const { nickname, note, id, devices, active, pending, usage } = member;
            const matches = filter === 'all' || (filter === 'joined' && active && devices > 0)
                || (filter === 'off' && !active) || (filter === 'pending' && pending)
                || (filter === 'cooldown' && usage.until > Date.now());
            const show = matches && [nickname, note, '#' + id].some(text => text.toLowerCase().includes(query));
            $('members').children[index].hidden = !show;
            if (show) visible++;
        });
        $('matches').textContent = visible + ' / ' + members.length;
    }
    function display(data, action, fields, background) {
        $('updated').textContent = t('Updated ', '更新于 ') + new Date().toLocaleTimeString();
        $('version').textContent = 'NAI Queue · v' + data.version;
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
        $('total').textContent = t('Estimated team use · 24h ', '全队预计消耗 · 近 24 小时 ') + percent(day) + t(' · 7d ', ' · 近 7 天 ') + percent(week);
        const stale = data.asOf && Date.now() - data.asOf >= 3600000;
        $('sample').classList.toggle('danger', !!stale);
        $('sample').textContent = data.asOf ? t('Last balance sample ', '上次采样于 ') + stamp(data.asOf) + (stale ? t(' · Outdated', ' · 数据已过期') : '') : t('No balance sample', '暂无余量数据');
        if (!policyDirty || (action === 'policy' && $('mode').value === fields.mode && $('daily').valueAsNumber === fields.daily && $('reserve').valueAsNumber === fields.reserve)) {
            for (const key of ['mode','daily','reserve']) $(key).value = data[key];
            policyDirty = false;
        }
        $('modeTitle').textContent = t('V5 settings · ', 'V5 用量设置 · ') + (data.mode === 'protect' ? t('Protect', '启用保护') : t('Observe', '仅统计'));
        // A response can arrive after the administrator has started editing a note.
        const keep = new Map();
        for (const card of $('members').children) {
            const input = card.querySelector('input');
            if (!input) continue;
            const dirty = input.value !== input.defaultValue;
            const saved = action === 'update' && fields.id === card.dataset.id && fields.note === input.value.trim();
            if ((dirty && !saved) || card.querySelector('details').open) {
                if (background) return;
                keep.set(card.dataset.id, { value:dirty && !saved ? input.value : null, open:card.querySelector('details').open });
            }
        }
        if (background && $('members').contains(document.activeElement)) return;
        $('members').replaceChildren();
        members = data.members;
        if (!members.length) add($('members'), 'p', t('Create an invitation to add a member.', '生成邀请链接以添加第一位成员。'));
        for (const member of members) {
            const card = memberCard(member);
            const draft = keep.get(member.id);
            if (draft) {
                card.querySelector('details').open = draft.open;
                if (draft.value !== null) card.querySelector('input').value = draft.value;
            }
        }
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
            notify(t('Loading…', '正在更新…'));
        }
        try {
            const response = await fetch('/admin', { method:'POST', redirect:'error', mode:'same-origin', credentials:'omit', cache:'no-store',
                headers:{ 'Content-Type':'application/json' }, body:JSON.stringify({ secret, action, ...fields }), signal:AbortSignal.timeout(15000) });
            const data = await response.json();
            if (!secret || id !== revision) return;
            if (!response.ok) {
                if (data.error === 'DENIED') clearSession();
                if (background) stopPolling();
                const errors = {
                    DENIED:t('Access denied. Check the administrator key.', '访问被拒绝，请检查管理员密钥。'),
                    INVALID:t('Check the input or member status.', '请检查输入内容和成员状态。'),
                    NOT_FOUND:t('Member missing. Refresh the list.', '找不到成员，请刷新列表。'),
                    LIMIT:t('Member or device limit reached.', '成员或设备数已达上限。'),
                };
                notify(Object.hasOwn(errors, data.error) ? errors[data.error] : t('Request failed. Refresh and retry.', '请求失败，请刷新后重试。'), true);
                return;
            }
            display(data, action, fields, background);
            if (background) return;
            if (action === 'invite' && !fields.id && fields.note === $('note').value.trim()) $('note').value = '';
            notify(data.invite ? '' : t('Updated.', '已更新。'));
        } catch {
            if (id !== revision || !secret) return;
            if (background) stopPolling();
            notify(t('Result unknown. Refresh to check the changes.', '未能确认结果，请刷新检查变更。'), true);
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
    $('invite').onsubmit = event => { event.preventDefault(); request('invite', { note:$('note').value.trim() }); };
    $('policy').onsubmit = event => {
        event.preventDefault();
        request('policy', { mode:$('mode').value, daily:$('daily').valueAsNumber, reserve:$('reserve').valueAsNumber });
    };
    $('refresh').onclick = () => request('list');
    $('logout').onclick = clearSession;
    $('close').onclick = () => $('issued').close();
    $('issued').onclose = () => { $('link').value = ''; };
    $('copyLink').onclick = async () => {
        try {
            await navigator.clipboard.writeText($('link').value);
            $('copyStatus').textContent = t('Copied.', '已复制。');
        } catch {
            $('link').select();
            $('copyStatus').textContent = t('Copy the selected text manually.', '请手动复制已选内容。');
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
        for (const id of ['members','current','previous','waiting','status','count','balance','rate','share','total','sample','updated','matches','queueSize','version','modeTitle']) $(id).replaceChildren();
        $('meter').value = 0;
        $('policy').reset();
        $('settings').open = false;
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
            'Content-Security-Policy': "default-src 'none'; script-src 'nonce-" + nonce + "'; style-src 'nonce-" + nonce + "'; connect-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'",
            'Referrer-Policy': 'no-referrer',
            'X-Content-Type-Options': 'nosniff',
        },
    });
}
