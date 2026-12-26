import { createQueue, estimateV5Cost, invitationService } from '../sdk/index.js';

/** Persist a stable deviceId (crypto.randomUUID()) before calling, then retain queueUrl only. */
export async function enroll({ invitationLink, apiKey, deviceId, nickname, motto }) {
    const queueUrl = invitationService(invitationLink);
    const client = createQueue({ queueUrl, apiKey, deviceId });
    const profile = await client.redeem({ invitationLink, nickname, motto });
    return { queueUrl, profile };
}

/** Supply a callback that forwards its signal to the actual request and rejects on failure. */
export function generateOneV5({ queueUrl, apiKey, deviceId, parameters, generate, signal, onWait, onWarning }) {
    const client = createQueue({ queueUrl, apiKey, deviceId });
    return client.run({ cost: estimateV5Cost(parameters), generate, signal, onWait, onWarning });
}
