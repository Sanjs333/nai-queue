import queue from '../src/index.ts';
export { QueueDO } from '../src/index.ts';

// A fresh claim has no secret yet. Never open an anonymous queue during setup.
export default {
    fetch(request, env) {
        return queue.fetch(request, env.ADMIN_TOKEN === undefined ? { QUEUE: env.QUEUE, ADMIN_TOKEN: '' } : env);
    },
};
