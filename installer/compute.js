import { createSHA256 } from 'hash-wasm';

// Cloudflare's sequential preview challenge runs only after consent, off the UI thread.
self.onmessage = async ({ data: { seed, k, g } }) => {
    try {
        if (!Number.isSafeInteger(k) || !Number.isSafeInteger(g) || k < 1 || g < 1 ||
            k > 24000 || k * g > 64000000 || !/^[\w-]{43}=?$/.test(seed)) throw Error('Invalid challenge');
        const bytes = Uint8Array.from(atob(seed.replaceAll('-', '+').replaceAll('_', '/')), c => c.charCodeAt(0));
        if (bytes.length !== 32) throw Error('Invalid seed');
        const hash = await createSHA256();
        const output = new Uint8Array((k + 1) * 32);
        let value = hash.init().update(bytes).digest('binary');
        output.set(value);
        const step = Math.ceil(k / 100);
        for (let i = 1; i <= k; i++) {
            for (let j = 0; j < g; j++) value = hash.init().update(value).digest('binary');
            output.set(value, i * 32);
            if (i % step === 0) self.postMessage({ progress: i / k });
        }
        let raw = '';
        for (let i = 0; i < output.length; i += 8192) raw += String.fromCharCode(...output.subarray(i, i + 8192));
        self.postMessage({ checkpoints: btoa(raw) });
    } catch {
        self.postMessage({ error: true });
    }
};
