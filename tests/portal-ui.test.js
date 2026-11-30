/**
 * The public help center in jsdom, over a stubbed fetch to its server.
 */
import { describe, it, expect, vi, afterEach } from 'vitest';
import { mountPortal } from '../src/portal/portal.js';
import { parse } from '../src/ui/router.js';

const tick = (ms = 0) => new Promise((r) => setTimeout(r, ms));
function json(body, status = 200) {
  return { ok: status < 400, status, headers: { get: () => 'application/json' }, json: async () => body };
}
const KEY = 'k'.repeat(24);
const baseInfo = () => ({ desk: 'desk111', name: 'Acme', portal: { enabled: true, title: 'Acme Help' }, kb: { categories: [], sections: [] }, fields: [] });
const ticket = (over = {}) => ({ id: 5, subject: 'Help', status: 'open', createdAt: 1, updatedAt: 1, csat: null, csatEnabled: true, followUp: null, ...over });

let root = null;
let destroyPortal = null;
afterEach(() => {
  destroyPortal?.();
  destroyPortal = null;
  root?.remove();
  root = null;
  localStorage.removeItem('help-desk:portal:hd-a/desk111:customer-session');
  vi.useRealTimers();
});

/** Mount the help center at `hash` with `routes(method, path, body)` answering fetches. */
async function mount(hash, routes, info = baseInfo()) {
  const calls = [];
  const requests = [];
  globalThis.fetch = vi.fn(async (url, init = {}) => {
    const u = new URL(url);
    const method = init.method || 'GET';
    calls.push(`${method} ${u.pathname}`);
    const body = typeof Blob !== 'undefined' && init.body instanceof Blob ? init.body : init.body ? JSON.parse(init.body) : null;
    requests.push({ method, path: u.pathname, headers: init.headers || {}, body });
    if (u.pathname === '/p/desk111') return json(info);
    if (u.pathname === '/p/desk111/articles') return json({ articles: [] });
    const res = await routes?.(method, u.pathname, body, init);
    return res || json({}, 404);
  });
  calls.requests = requests;
  location.hash = hash;
  root = document.createElement('div');
  document.body.append(root);
  destroyPortal = mountPortal(root, parse()).destroy;
  await tick(20);
  return calls;
}

describe('request form', () => {
  it('uploads selected images and includes their upload tokens in the request', async () => {
    let submitted;
    const calls = await mount('#/help/hd-a/desk111/new', (method, path, body) => {
      if (method === 'POST' && path === '/p/desk111/files') {
        expect(body).toBeInstanceOf(Blob);
        return json({ id: 'image12345', name: 'screen.png', size: body.size, type: 'image/png', uploadToken: 't'.repeat(24) });
      }
      if (method === 'POST' && path === '/p/desk111/requests') {
        submitted = body;
        return json({ id: 9, key: KEY });
      }
      return null;
    });
    const imageInput = root.querySelector('input[type=file]');
    const image = new File([new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])], 'screen.png', { type: 'image/png' });
    Object.defineProperty(imageInput, 'files', { configurable: true, value: [image] });
    imageInput.dispatchEvent(new Event('change', { bubbles: true }));
    await tick(20);
    expect(calls).toContain('POST /p/desk111/files');
    expect(root.querySelector('.hc-upload-name')?.textContent).toBe('screen.png');

    root.querySelector('input[type=email]').value = 'pat@example.test';
    root.querySelector('input[autocomplete=name]').value = 'Pat';
    root.querySelector('input[maxlength="200"]').value = 'Cannot open page';
    root.querySelector('textarea').value = 'See attached screenshot';
    root.querySelector('form').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    await tick(20);

    expect(calls).toContain('POST /p/desk111/requests');
    expect(submitted.attachments).toEqual([{ id: 'image12345', uploadToken: 't'.repeat(24) }]);
  });

  it('requires a required checkbox before sending', async () => {
    const info = baseInfo();
    info.fields = [{ id: 'terms', title: 'I accept the terms', type: 'checkbox', required: true }];
    const calls = await mount('#/help/hd-a/desk111/new', () => json({ id: 9, key: KEY }), info);
    const type = (el, v) => { el.value = v; el.dispatchEvent(new Event('input', { bubbles: true })); };
    type(root.querySelector('input[type=email]'), 'ann@x.io');
    for (const el of root.querySelectorAll('input.input:not([type=email]), textarea')) type(el, 'Something');
    const submit = [...root.querySelectorAll('button')].find((b) => /submit request/i.test(b.textContent));
    submit.click();
    await tick(20);
    const box = root.querySelector('input[type=checkbox]');
    expect(calls.some((c) => c.startsWith('POST'))).toBe(false);
    expect(box.getAttribute('aria-invalid')).toBe('true');
    expect(root.textContent).toContain('I accept the terms is required');
    box.checked = true;
    submit.click();
    await tick(20);
    expect(calls.filter((c) => c === 'POST /p/desk111/requests').length).toBe(1);
  });
});

describe('sign-in required', () => {
  it('requires an administrator-issued customer account instead of a Puter account', async () => {
    const info = baseInfo();
    info.portal.signInRequired = true;
    await mount('#/help/hd-a/desk111/new', null, info);
    expect(root.querySelector('form')).toBeNull();
    expect(root.querySelector('.hc-card a[href$="/login"]')?.textContent).toBe('Customer sign in');
  });

  it('signs in with an administrator-issued account and loads its requests', async () => {
    const info = baseInfo();
    info.portal.signInRequired = true;
    const calls = await mount('#/help/hd-a/desk111/login', (method, path) => {
      if (method === 'POST' && path.endsWith('/auth/login')) {
        return json({ token: 'c'.repeat(48), customer: { id: 8, name: 'Pat', email: 'pat@example.test' } });
      }
      if (method === 'GET' && path.endsWith('/mine')) return json({ requests: [] });
      return null;
    }, info);
    root.querySelector('input[type=email]').value = 'pat@example.test';
    root.querySelector('input[type=password]').value = 'long-enough-password';
    root.querySelector('form').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    await tick(30);
    expect(calls).toContain('POST /p/desk111/auth/login');
    expect(calls).toContain('GET /p/desk111/mine');
    expect(calls.requests.find((r) => r.path.endsWith('/mine')).headers.Authorization).toBe(`Bearer ${'c'.repeat(48)}`);
    expect(localStorage.getItem('help-desk:portal:hd-a/desk111:customer-session')).toBe('c'.repeat(48));
    expect(root.textContent).toContain('No requests yet');
  });

  it('forces a temporary-password change before loading customer requests', async () => {
    const info = baseInfo();
    info.portal.signInRequired = true;
    const calls = await mount('#/help/hd-a/desk111/login', (method, path) => {
      if (method === 'POST' && path.endsWith('/auth/login')) {
        return json({ token: 'c'.repeat(48), customer: { id: 8, name: 'Pat', email: 'pat@example.test', mustChangePassword: true } });
      }
      if (method === 'POST' && path.endsWith('/auth/change-password')) {
        return json({ token: 'n'.repeat(48), customer: { id: 8, name: 'Pat', mustChangePassword: false } });
      }
      if (method === 'GET' && path.endsWith('/mine')) return json({ requests: [] });
      return null;
    }, info);
    root.querySelector('input[type=email]').value = 'pat@example.test';
    root.querySelector('input[type=password]').value = 'temporary-password';
    root.querySelector('form').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    await tick(30);
    expect(root.querySelector('h1')?.textContent).toBe('Change your temporary password');

    const passwords = root.querySelectorAll('input[type=password]');
    passwords[0].value = 'temporary-password';
    passwords[1].value = 'a-new-secure-password';
    passwords[2].value = 'a-new-secure-password';
    root.querySelector('form').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    await tick(40);
    expect(calls).toContain('POST /p/desk111/auth/change-password');
    expect(calls).toContain('GET /p/desk111/mine');
    expect(root.textContent).toContain('No requests yet');
  });
});

describe('navigation', () => {
  it('does not link customers from the help center to agent desk creation', async () => {
    await mount('#/help/hd-a/desk111');
    expect([...root.querySelectorAll('.hc-footer a')].some((a) => a.textContent === 'Agent sign in')).toBe(false);
  });

  it('starts each page at the top', async () => {
    await mount('#/help/hd-a/desk111');
    root.scrollTop = 800;
    location.hash = '#/help/hd-a/desk111/requests';
    await tick(30);
    expect(root.scrollTop).toBe(0);
  });

  it('drops a page that finishes loading after the visitor moved on', async () => {
    const arts = [{ id: 1, title: 'One', section: null, labels: [] }, { id: 2, title: 'Two', section: null, labels: [] }];
    const resolvers = {};
    globalThis.fetch = vi.fn(async (url) => {
      const u = new URL(url);
      if (u.pathname === '/p/desk111') return json(baseInfo());
      if (u.pathname === '/p/desk111/articles') return json({ articles: arts });
      const m = /articles\/(\d)$/.exec(u.pathname);
      if (m) return new Promise((r) => { resolvers[m[1]] = () => r(json({ article: arts[m[1] - 1], body: `<p>Body ${m[1]}</p>` })); });
      return json({}, 404);
    });
    location.hash = '#/help/hd-a/desk111/articles/1';
    root = document.createElement('div');
    document.body.append(root);
    destroyPortal = mountPortal(root, parse()).destroy;
    await tick(10);
    location.hash = '#/help/hd-a/desk111/articles/2';
    await tick(10);
    resolvers['2']();
    await tick(10);
    resolvers['1']();
    await tick(10);
    expect([...root.querySelectorAll('main h1')].map((x) => x.textContent)).toEqual(['Two']);
    expect(document.title).toMatch(/^Two/);
  });
});

describe('request page', () => {
  function requestRoutes(state) {
    return (method, path) => {
      if (path === '/p/desk111/requests/5' && method === 'GET') {
        if (state.failGet) throw new TypeError('network');
        return json({ ticket: state.ticket, requester: { name: 'Ann' }, events: state.events });
      }
      if (path.endsWith('/comments')) {
        state.posts++;
        state.events = [...state.events, { id: `x${state.events.length}`, at: 2, html: '<p>r</p>', by: { type: 'customer', name: 'Ann' } }];
        return json({ ticket: state.ticket });
      }
      if (path.endsWith('/solve')) return json({ ticket: { ...state.ticket, status: 'solved' } });
      if (path.endsWith('/rate')) return json({ ticket: state.ticket });
      return null;
    };
  }
  const hash = `#/help/hd-a/desk111/requests/5?key=${KEY}`;
  const typeIn = (el, v) => { el.value = v; el.dispatchEvent(new Event('input', { bubbles: true })); };

  it('does not invite sending a reply twice when the refresh after it fails', async () => {
    const state = { posts: 0, ticket: ticket(), events: [{ id: 'a', at: 1, html: '<p>hi</p>', by: { type: 'customer', name: 'Ann' } }] };
    await mount(hash, requestRoutes(state));
    const text = root.querySelector('.hc-reply textarea');
    const send = root.querySelector('.hc-reply .btn-primary');
    typeIn(text, 'My reply');
    state.failGet = true;
    send.click();
    await tick(20);
    expect(text.value).toBe('');
    expect(send.disabled).toBe(true);
    send.click();
    await tick(20);
    expect(state.posts).toBe(1);
  });

  it('lets customers edit an Open request and its portal fields', async () => {
    const info = baseInfo();
    info.fields = [{ id: 'order', title: 'Order number', type: 'text', portal: true, required: true }];
    const state = {
      posts: 0,
      ticket: ticket({ portalDescription: 'Original details', fields: { order: 'A-1' } }),
      events: [{ id: 'a', at: 1, html: '<p>Original details</p>', by: { type: 'customer', name: 'Ann' } }],
    };
    let edited;
    await mount(hash, (method, path, body) => {
      if (path.endsWith('/edit') && method === 'POST') {
        edited = body;
        state.ticket = { ...state.ticket, subject: body.subject, portalDescription: body.description, fields: body.fields };
        state.posts++;
        return json({ ticket: state.ticket, events: [{ id: 'b', at: 2, html: '<p>Updated details</p>', by: { type: 'customer', name: 'Ann' } }] });
      }
      return requestRoutes(state)(method, path, body);
    }, info);

    root.querySelector('.hc-req-status .btn').click();
    const form = root.querySelector('.hc-edit-form');
    const inputs = form.querySelectorAll('input');
    const description = form.querySelector('textarea');
    inputs[0].value = 'Updated subject';
    inputs[1].value = 'B-2';
    description.value = 'Updated details';
    form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    await tick(20);

    expect(edited).toMatchObject({
      key: KEY, subject: 'Updated subject', description: 'Updated details', fields: { order: 'B-2' },
    });
    expect(state.posts).toBe(1);
    expect(root.querySelector('.hc-req-head h1').textContent).toBe('Updated subject');
    expect(root.querySelector('.hc-req-status .btn')).not.toBeNull();
  });

  it('shows InProgress and prevents editing until an admin reopens the request', async () => {
    const state = { posts: 0, ticket: ticket({ status: 'pending' }), events: [] };
    await mount(hash, requestRoutes(state));
    expect(root.querySelector('.hc-pill').textContent).toBe('InProgress');
    expect(root.querySelector('.hc-req-status .btn')).toBeNull();
    expect(root.textContent).toContain('Reply and ask the help desk team');
  });

  it('shows Done and does not offer editing', async () => {
    const state = { posts: 0, ticket: ticket({ status: 'solved' }), events: [] };
    await mount(hash, requestRoutes(state));
    expect(root.querySelector('.hc-pill').textContent).toBe('Done');
    expect(root.querySelector('.hc-req-status .btn')).toBeNull();
    expect(root.textContent).toContain('Replying will not reopen it');
  });

  it('uploads images with a customer reply, including image-only replies', async () => {
    const state = { posts: 0, ticket: ticket(), events: [{ id: 'a', at: 1, html: '<p>hi</p>', by: { type: 'customer', name: 'Ann' } }] };
    let reply;
    const calls = await mount(hash, (method, path, body) => {
      if (method === 'POST' && path.endsWith('/files')) {
        return json({ id: 'image12345', name: 'reply.png', size: body.size, type: 'image/png', uploadToken: 't'.repeat(24) });
      }
      if (method === 'POST' && path.endsWith('/comments')) {
        reply = body;
        state.posts++;
        return json({ ticket: state.ticket });
      }
      return requestRoutes(state)(method, path, body);
    });
    const imageInput = root.querySelector('.hc-reply input[type=file]');
    const image = new File([new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])], 'reply.png', { type: 'image/png' });
    Object.defineProperty(imageInput, 'files', { configurable: true, value: [image] });
    imageInput.dispatchEvent(new Event('change', { bubbles: true }));
    await tick(20);
    expect(calls).toContain('POST /p/desk111/files');
    expect(root.querySelector('.hc-reply .hc-upload-name')?.textContent).toBe('reply.png');
    root.querySelector('.hc-reply .btn-primary').click();
    await tick(20);
    expect(reply).toMatchObject({
      key: KEY, body: '', attachments: [{ id: 'image12345', uploadToken: 't'.repeat(24) }],
    });
    expect(state.posts).toBe(1);
  });

  it('keeps a half-written reply when the page refreshes or is marked solved', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const state = { posts: 0, ticket: ticket(), events: [{ id: 'a', at: 1, html: '<p>hi</p>', by: { type: 'customer', name: 'Ann' } }] };
    await mount(hash, requestRoutes(state));
    typeIn(root.querySelector('.hc-reply textarea'), 'half-written reply');
    root.querySelector('.hc-reply textarea').blur();
    state.ticket = ticket({ updatedAt: 99 });
    state.events = [...state.events, { id: 'b', at: 3, html: '<p>agent</p>', by: { type: 'agent', name: 'Bo' } }];
    await vi.advanceTimersByTimeAsync(30500);
    expect(root.textContent).toContain('agent');
    expect(root.querySelector('.hc-reply textarea').value).toBe('half-written reply');
    expect(root.querySelector('.hc-reply .btn-primary').disabled).toBe(false);
    [...root.querySelectorAll('.hc-reply button')].find((b) => b.textContent.includes('Mark as solved')).click();
    await tick(20);
    expect(root.querySelector('.hc-reply textarea').value).toBe('half-written reply');
  });

  it('keeps keyboard focus after replying, solving and rating', async () => {
    const state = { posts: 0, ticket: ticket(), events: [{ id: 'a', at: 1, html: '<p>hi</p>', by: { type: 'customer', name: 'Ann' } }] };
    await mount(hash, requestRoutes(state));
    const text = root.querySelector('.hc-reply textarea');
    typeIn(text, 'Thanks');
    text.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', ctrlKey: true, bubbles: true }));
    await tick(30);
    expect(document.activeElement).toBe(root.querySelector('.hc-reply textarea'));
    [...root.querySelectorAll('.hc-reply button')].find((b) => b.textContent.includes('Mark as solved')).click();
    await tick(30);
    expect(document.activeElement.classList.contains('hc-rate-btn')).toBe(true);
    document.activeElement.click();
    root.querySelector('.hc-rate .btn-primary').click();
    await tick(30);
    expect(document.activeElement.textContent).toBe('Change rating');
    document.activeElement.click();
    expect(document.activeElement.classList.contains('hc-rate-btn')).toBe(true);
  });

  it('starts a changed rating from the comment already sent', async () => {
    const state = { posts: 0, ticket: ticket({ status: 'solved', csat: { score: 'bad', comment: 'Took three days' } }), events: [] };
    await mount(hash, requestRoutes(state));
    [...root.querySelectorAll('.hc-rate button')].find((b) => b.textContent === 'Change rating').click();
    expect(root.querySelector('.hc-rate textarea').value).toBe('Took three days');
  });

  it('keeps a rating comment when the rating is switched', async () => {
    const state = { posts: 0, ticket: ticket({ status: 'solved' }), events: [] };
    await mount(hash, requestRoutes(state));
    root.querySelector('.hc-rate-btn').click();
    typeIn(root.querySelector('.hc-rate textarea'), 'Quick and kind');
    root.querySelectorAll('.hc-rate-btn')[1].click();
    expect(root.querySelector('.hc-rate textarea').value).toBe('Quick and kind');
  });
});

describe('loading', () => {
  it('shows progress while a page loads, then only the page', async () => {
    let release;
    globalThis.fetch = vi.fn(async (url) => {
      const u = new URL(url);
      if (u.pathname === '/p/desk111') return json(baseInfo());
      if (u.pathname === '/p/desk111/articles') return json({ articles: [{ id: 1, title: 'One', section: null, labels: [] }] });
      if (u.pathname === '/p/desk111/articles/1') return new Promise((r) => { release = () => r(json({ article: { id: 1, title: 'One', section: null, labels: [] }, body: '<p>Body</p>' })); });
      return json({}, 404);
    });
    location.hash = '#/help/hd-a/desk111/articles/1';
    root = document.createElement('div');
    document.body.append(root);
    destroyPortal = mountPortal(root, parse()).destroy;
    await tick(250);
    const spinner = root.querySelector('main .hc-loading');
    expect(spinner && !spinner.hidden).toBe(true);
    release();
    await tick(20);
    expect(root.querySelector('main .hc-loading')).toBeNull();
    expect(root.querySelector('main h1').textContent).toBe('One');
  });
});

describe('phone menu', () => {
  it('opens Appearance from the menu button and returns there', async () => {
    await mount('#/help/hd-a/desk111');
    const menuBtn = root.querySelector('.hc-menu-btn');
    menuBtn.click();
    [...document.querySelectorAll('.menu-item')].find((b) => b.textContent.includes('Appearance')).click();
    await tick(10);
    expect(menuBtn.getAttribute('aria-expanded')).toBe('true');
    expect(root.querySelector('.hc-theme').getAttribute('aria-expanded')).toBe('false');
    document.querySelector('.popover').dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    expect(document.activeElement).toBe(menuBtn);
  });
});
