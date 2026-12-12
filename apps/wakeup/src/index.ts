import type { WakeupEnv } from './cloudflare-types';
import { handleRequest } from './worker';

export { Wakeup } from './wakeup';

export default {
  fetch(request: Request, env: WakeupEnv): Promise<Response> {
    return handleRequest(request, env);
  },
};
