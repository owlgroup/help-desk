import { describe, it, expect, vi } from 'vitest';

describe('mock authentication', () => {
  it('keeps a signed-out state across reloads and clears it on sign-in', async () => {
    localStorage.clear();
    await import('../dev/mock-puter.js');
    await window.puter.auth.signOut();
    expect(window.puter.auth.isSignedIn()).toBe(false);
    expect(new URL(location.href).searchParams.has('signedout')).toBe(true);

    vi.resetModules();
    await import('../dev/mock-puter.js');
    expect(window.puter.auth.isSignedIn()).toBe(false);
    await window.puter.auth.signIn();
    expect(window.puter.auth.isSignedIn()).toBe(true);
    expect(new URL(location.href).searchParams.has('signedout')).toBe(false);
  });
});
