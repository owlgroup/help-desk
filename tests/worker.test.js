import { afterEach, describe, expect, it } from 'vitest';
import { MemoryKV } from '../src/server/memory-kv.js';

describe('Puter worker file upload authentication', () => {
  afterEach(() => {
    delete globalThis.router;
    delete globalThis.me;
  });

  it('only requires a Puter identity for internal agent uploads', async () => {
    const handlers = [];
    globalThis.router = Object.fromEntries(['get', 'post', 'put', 'delete'].map((method) => [
      method,
      (pattern, handler) => handlers.push({ method: method.toUpperCase(), pattern, handler }),
    ]));
    globalThis.me = {
      puter: {
        kv: new MemoryKV(),
        fs: { write: async (path) => ({ path }) },
        email: { sendTransactional: async () => {} },
        auth: { getUser: async () => null },
      },
    };

    await import('../worker/index.js?worker-upload-auth-test');

    const invoke = async (path) => {
      const route = handlers.find(({ method, pattern }) => method === 'POST' && pattern === path.pattern);
      const request = new Request(`https://worker.test${path.url}`, {
        method: 'POST',
        headers: { 'content-type': 'image/png' },
        body: new Uint8Array([0x89, 0x50, 0x4e, 0x47]),
      });
      return route.handler({ request, user: null, params: { desk: 'desk1234' } });
    };

    const portal = await invoke({ pattern: '/p/:desk/files', url: '/p/desk1234/files' });
    expect(portal.status).toBe(404);
    expect(await portal.json()).toMatchObject({ error: 'no_portal' });

    const agent = await invoke({ pattern: '/api/d/:desk/files', url: '/api/d/desk1234/files' });
    expect(agent.status).toBe(401);
    expect(await agent.json()).toMatchObject({ message: 'Sign in with Puter to continue' });
  });
});
