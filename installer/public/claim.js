const host = document.getElementById('claim-install');
if (host) setupClaim(host);

function setupClaim(container) {
    container.innerHTML = `
<style>
#claim-install [hidden]{display:none!important}
#claim-install .claim-body{display:grid;gap:12px;overflow-wrap:anywhere;font-size:14px;line-height:1.65}
#claim-install p{margin:0}
#claim-install .claim-consent{display:flex;align-items:center;gap:10px;min-height:44px;cursor:pointer}
#claim-install input{width:18px;height:18px;margin:0;flex-shrink:0;accent-color:var(--ink)}
#claim-install .claim-body a:not(.btn){color:inherit;text-decoration:underline;text-underline-offset:3px}
#claim-install .claim-buttons{display:flex;justify-content:flex-end;align-items:center;gap:8px;flex-wrap:wrap}
#claim-install .claim-buttons .btn{margin:0}
#claim-install .claim-result a{order:1}
#claim-install form{display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;font-size:13px}
#claim-install form .claim-buttons{margin-left:auto}
#claim-install input{width:16px;height:16px}
#claim-install .btn:disabled{cursor:not-allowed;background:var(--soft);color:var(--muted)}
#claim-install progress{width:100%;height:8px;accent-color:var(--ink)}
#claim-install .claim-note{font-size:13px;color:var(--muted)}
#claim-install .claim-error{color:var(--warn-fg,#b45309);background:var(--warn-bg,#fef3c7);padding:10px 12px;border-radius:8px}
#claim-install .claim-result{display:grid;gap:10px;padding:14px;background:var(--soft);border-radius:8px}
#claim-install time{font-variant-numeric:tabular-nums}
</style>
<div class="claim-body">
  <p class="claim-note">首次安装请在 60 分钟内登录 Cloudflare 完成认领。认领后服务可长期使用，后续需手动更新。已有车队请<a href="#updates">更新原服务</a>。</p>
  <form>
    <label class="claim-consent"><input required type="checkbox" autocomplete="off"><span>我同意 Cloudflare <a href="https://www.cloudflare.com/terms/" target="_blank" rel="noopener noreferrer">服务条款</a>与<a href="https://www.cloudflare.com/privacypolicy/" target="_blank" rel="noopener noreferrer">隐私政策</a></span></label>
    <div class="claim-buttons">
      <button type="submit" class="btn primary" disabled>生成认领链接</button>
      <button type="button" class="btn" hidden>取消验证</button>
    </div>
  </form>
  <p role="status"></p>
  <div class="claim-buttons" hidden><a class="btn" href="#deployGit">返回创建副本</a></div>
  <progress hidden aria-label="本机验证进度" max="1"></progress>
  <div class="claim-result" hidden>
    <p>请用自己的 Cloudflare 账号认领。任何拿到链接的人都能认领，请勿分享。刷新页面会丢失链接。</p>
    <div class="claim-buttons">
      <a class="btn primary" rel="noopener noreferrer" target="_blank">前往 Cloudflare 认领 ↗</a>
      <span>剩余 <time></time></span>
    </div>
    <p>认领后，在 Cloudflare 的 Worker 设置中打开「变量和机密」，新增 <code>ADMIN_TOKEN</code>，类型选「机密」，输入至少 15 位的管理员密码并部署。</p>
    <p>请使用 Cloudflare 显示的正式地址。<span></span></p>
  </div>
</div>`;

    const find = selector => container.querySelector(selector);
    const form = find('form');
    const consent = find('input');
    const start = find('[type="submit"]');
    const cancel = find('[type="button"]');
    const status = find('[role="status"]');
    const alternate = find('[role="status"] + .claim-buttons');
    const progress = find('progress');
    const result = find('.claim-result');
    const claim = find('.claim-result a');
    const remaining = find('time');
    const service = find('.claim-result p:last-child span');
    let current;
    let timer;
    let deadline;

    function message(text, error = false) {
        status.className = error ? 'claim-error' : 'claim-note';
        status.textContent = text;
        status.hidden = !text;
    }

    function idle() {
        form.hidden = false;
        consent.disabled = false;
        consent.checked = false;
        start.disabled = true;
        cancel.hidden = true;
        progress.hidden = true;
    }

    function updateCountdown() {
        const seconds = Math.ceil((deadline - Date.now()) / 1000);
        if (seconds > 0) {
            remaining.textContent = Math.floor(seconds / 60) + ':' + String(seconds % 60).padStart(2, '0');
            return;
        }
        clearInterval(timer);
        claim.removeAttribute('href');
        service.textContent = '';
        result.hidden = true;
        idle();
        message('链接已过期。如已认领，请在 Cloudflare 打开原服务。尚未认领可重新生成。');
    }

    function showResult({ claimUrl, serviceUrl, expiresAt }) {
        const link = new URL(claimUrl);
        const site = serviceUrl ? new URL(serviceUrl) : null;
        if (link.origin !== 'https://dash.cloudflare.com' || link.username || link.password ||
            link.pathname !== '/claim-preview' || link.hash || Array.from(link.searchParams).length !== 1 ||
            !link.searchParams.get('claimToken') || (site && !/^https:\/\/nai-queue\.[a-z0-9-]+\.workers\.dev\/$/.test(site.href))) {
            throw new Error('invalid');
        }
        const expiry = typeof expiresAt === 'number'
            ? expiresAt * (expiresAt < 1e12 ? 1000 : 1)
            : Date.parse(expiresAt);
        if (!Number.isFinite(expiry) || expiry <= Date.now()) throw new Error('expired');
        deadline = Math.min(expiry, Date.now() + 3600000);
        service.textContent = site ? '临时地址为 ' + site.hostname + '。' : '';
        claim.href = link.href;
        form.hidden = true;
        result.hidden = false;
        message('临时服务已创建，等待认领。');
        updateCountdown();
        timer = setInterval(updateCountdown, 1000);
        claim.focus();
    }

    async function post(path, data, signal) {
        const response = await fetch(path, {
            method: 'POST', mode: 'same-origin', credentials: 'omit', referrerPolicy: 'no-referrer',
            cache: 'no-store', redirect: 'error', signal,
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ accepted: true, ...data }),
        });
        if (response.status === 429) throw new Error('limit');
        const body = await response.json();
        if (!response.ok || body.error) {
            if (/rate.?limit|too.?many/i.test(body.error)) throw new Error('limit');
            if (/expired/i.test(body.error)) throw new Error('expired');
            const stage = {challenge:'申请验证',account:'创建临时账号',upload:'上传排队服务',subdomain:'获取服务地址'}[body.stage];
            const detail = [body.httpStatus, body.code].filter(Number.isInteger).join(' / ');
            if (body.error === 'PROVISIONING_DENIED') {
                throw Object.assign(new Error('request'), {
                    denied: true,
                    detail: 'Cloudflare 拒绝创建临时账号（' + detail + '）。未生成认领链接。请使用上方的 GitHub 副本部署。',
                });
            }
            const message = stage ? stage + '失败' + (detail ? '（' + detail + '）' : '') + '，请稍后重试。'
                : response.status === 403 ? '请求来源校验失败，请从部署助手首页重新打开。' : '';
            throw Object.assign(new Error('request'), { detail: message });
        }
        return body;
    }

    function compute({ seed, k, g }, signal) {
        const worker = new Worker('/compute.js');
        return new Promise((resolve, reject) => {
            const fail = () => reject(new Error('compute'));
            signal.addEventListener('abort', fail, { once: true });
            worker.onerror = worker.onmessageerror = fail;
            worker.onmessage = ({ data }) => {
                if (data?.error) return fail();
                if (typeof data?.checkpoints === 'string' && data.checkpoints) return resolve(data.checkpoints);
                if (!Number.isFinite(data?.progress)) return fail();
                progress.value = Math.min(1, Math.max(0, data.progress));
            };
            worker.postMessage({ seed, k, g });
        }).finally(() => worker.terminate());
    }

    form.onsubmit = async event => {
        event.preventDefault();
        if (current || !consent.checked || form.hidden) return;
        alternate.hidden = true;
        consent.disabled = start.disabled = true;
        cancel.hidden = false;
        const controller = new AbortController();
        current = controller;
        const timeout = setTimeout(() => controller.abort('timeout'), 300000);
        try {
            message('正在向 Cloudflare 申请验证…');
            const challenge = await post('/api/challenge', {}, controller.signal);
            controller.signal.throwIfAborted();
            progress.hidden = false;
            progress.value = 0;
            message('正在本机计算验证，可能增加耗电，请保持页面打开。');
            const checkpoints = await compute(challenge, controller.signal);
            controller.signal.throwIfAborted();
            progress.hidden = cancel.hidden = true;
            message('正在创建临时服务，请勿刷新。');
            const data = await post('/api/claim', { challengeToken: challenge.challengeToken, checkpoints }, controller.signal);
            controller.signal.throwIfAborted();
            showResult(data);
        } catch (error) {
            idle();
            const reason = controller.signal.aborted ? controller.signal.reason : error.message;
            const errors = {
                cancel: '已取消验证。',
                timeout: '请求超时。请检查网络后重试。',
                limit: '请求过于频繁，请稍后重试，或选择 GitHub 部署。',
                compute: '本机验证失败，请更新浏览器或选择 GitHub 部署。',
                expired: '验证已过期，请重新生成。',
                invalid: '认领地址无效，请重新生成。',
            };
            message(errors[reason] || error.detail || '网络请求失败，请检查连接后重试。', reason !== 'cancel');
            alternate.hidden = !error.denied;
        } finally {
            clearTimeout(timeout);
            current = null;
        }
    };
    consent.onchange = () => { start.disabled = !consent.checked; };
    cancel.onclick = () => current?.abort('cancel');
    claim.onclick = event => {
        if (Date.now() >= deadline) {
            event.preventDefault();
            updateCountdown();
        }
    };
    document.addEventListener('visibilitychange', () => {
        if (!document.hidden && !result.hidden) updateCountdown();
    });
    window.addEventListener('pagehide', () => {
        current?.abort('cancel');
        clearInterval(timer);
        claim.removeAttribute('href');
        service.textContent = '';
        result.hidden = true;
        idle();
        message('');
    });
    idle();
    message('');
}
