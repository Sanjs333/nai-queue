const UPSTREAM = 'sanjs333/nai-queue';
const WORKFLOW = 'sync-upstream.yml';
const REPOSITORY = /^[a-z0-9](?:[a-z0-9-]{0,37}[a-z0-9])?\/[a-z0-9_][a-z0-9_.-]{0,99}$/i;

export interface UpdateEnv { QUEUE_DEPLOYMENT?: string; UPDATE_REPO?: string; UPDATE_TOKEN?: string }

/** Called only after the Worker verifies the administrator password. */
export async function updateService(env: UpdateEnv, dispatch: boolean): Promise<{ status: number; body: object }> {
    if (!dispatch && env.QUEUE_DEPLOYMENT) return { status: 200, body: { oauth: true } };
    const repo = env.UPDATE_REPO?.trim() || '';
    const valid = REPOSITORY.test(repo) && repo.toLowerCase() !== UPSTREAM;
    const token = env.UPDATE_TOKEN?.trim();
    if (!dispatch) return { status: 200, body: { repo: valid ? repo : '', enabled: valid && Boolean(token) } };
    const fail = (error: string, status = 502) => ({ status, body: { error } });
    if (!valid || !token) return fail('NOT_CONFIGURED', 409);

    // Neither the destination nor the branch can be supplied by the browser.
    const url = 'https://api.github.com/repos/' + repo;
    const headers = {
        Accept: 'application/vnd.github+json', 'User-Agent': 'NAI-Queue',
        Authorization: 'Bearer ' + token, 'X-GitHub-Api-Version': '2022-11-28',
    };
    const options = { headers, redirect: 'manual' as const, signal: AbortSignal.timeout(12000) };
    const denied = (status: number) => status === 429 ? fail('RATE_LIMITED', 429)
        : [401, 403, 404, 422].includes(status) ? fail('CHECK_GITHUB', 409) : fail('GITHUB_UNAVAILABLE');
    let submitted = false;
    try {
        const response = await fetch(url, options);
        if (!response.ok) return denied(response.status);
        const info = await response.json<{ full_name: string; fork: boolean; default_branch: string; parent?: { full_name: string } }>();
        if (info.full_name?.toLowerCase() !== repo.toLowerCase() || !info.fork || info.default_branch !== 'main'
            || info.parent?.full_name?.toLowerCase() !== UPSTREAM) return fail('WRONG_FORK', 409);
        // The original v1.0 job replaced fork-specific files. Never request that job.
        const workflowUrl = url + '/actions/workflows/' + WORKFLOW;
        const lookup = await fetch(workflowUrl, options);
        if (!lookup.ok) return denied(lookup.status);
        const workflow = await lookup.json<{ name: string; path: string; state: string }>();
        if (workflow.name !== '同步上游更新（仅快进）' || workflow.path !== '.github/workflows/' + WORKFLOW) {
            return fail('CHECK_WORKFLOW', 409);
        }
        if (workflow.state !== 'active') return fail('CHECK_GITHUB', 409);
        submitted = true;
        const result = await fetch(workflowUrl + '/dispatches', {
            ...options, method: 'POST', headers: { ...headers, 'Content-Type': 'application/json' },
            body: JSON.stringify({ ref: 'main' }),
        });
        if (result.status >= 500) return fail('UNCONFIRMED');
        return result.ok ? { status: 202, body: { accepted: true } } : denied(result.status);
    } catch {
        return fail(submitted ? 'UNCONFIRMED' : 'GITHUB_UNAVAILABLE');
    }
}
