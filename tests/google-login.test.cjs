const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
const script = html.match(/<script>([\s\S]*?)<\/script>/)[1];

function load(reply) {
  const nodes = {};
  const node = () => ({ style: {}, classList: { add() {}, remove() {}, toggle() {} }, value: '', innerHTML: '', textContent: '', appendChild() {}, addEventListener() {}, remove() {} });
  const store = new Map();
  const storage = { getItem: k => store.get(k) ?? null, setItem: (k, v) => store.set(k, String(v)), removeItem: k => store.delete(k) };
  const sent = [];
  const location = { hash: '#login', pathname: '/spdk/', search: '', reload() {} };
  const window = { location, history: { replaceState() {} }, addEventListener() {} };
  window.window = window;
  const context = {
    console, window, navigator: {}, localStorage: storage, sessionStorage: storage, URLSearchParams, queueMicrotask, clearTimeout,
    setTimeout: () => 0, setInterval() {},
    document: { body: node(), head: node(), createElement: node, addEventListener() {}, getElementById: id => nodes[id] || (nodes[id] = node()) },
    fetch: async (_url, options) => { sent.push(JSON.parse(options.body)); return { ok: true, status: 200, headers: { get: () => 'application/json' }, json: async () => reply }; },
  };
  vm.createContext(context);
  vm.runInContext(script, context);
  return { context, nodes, store, sent, location };
}

test('Google sign-in stores the SPDK session and opens the page for the stored role', async () => {
  for (const [role, hash] of [['superadmin', 'admin'], ['peserta', 'dashboard']]) {
    const h = load({ success: true, token: 'SESI', role, nama: 'Ali' });
    await h.context.doLoginGoogle({ credential: 'a.b.c' });
    assert.deepEqual({ ...h.sent[0] }, { credential: 'a.b.c', action: 'loginGoogle' });
    assert.equal(h.store.get('spdk_token'), 'SESI');
    assert.equal(h.store.get('spdk_role'), role);
    assert.ok(h.location.hash.includes(hash));
  }
});

test('unregistered Google accounts go to registration with the email filled in', async () => {
  const h = load({ success: false, error: 'GOOGLE_NOT_REGISTERED', email: 'baru@gmail.com', message: 'Belum berdaftar' });
  await h.context.doLoginGoogle({ credential: 'a.b.c' });
  assert.equal(h.store.has('spdk_token'), false);
  assert.ok(h.location.hash.includes('daftar'));
  h.context.pgDaftar();
  assert.equal(h.nodes.de.value, 'baru@gmail.com');
});

test('a refused Google sign-in shows an escaped message and stays signed out', async () => {
  const h = load({ success: false, message: '<b>Ditolak</b>' });
  await h.context.doLoginGoogle({ credential: 'a.b.c' });
  assert.equal(h.store.has('spdk_token'), false);
  assert.match(h.nodes.la.innerHTML, /&lt;b&gt;Ditolak/);
});

test('login offers only Google and the page policy allows only the Google sign-in path', () => {
  const login = html.slice(html.indexOf('function pgLogin()'), html.indexOf('let googleLoading'));
  assert.match(login, /id="gb"/);
  assert.doesNotMatch(login, /type="password"|kata laluan|#daftar/i);
  const policy = html.match(/Content-Security-Policy" content="([^"]+)/)[1];
  assert.match(policy, /script-src 'self' 'unsafe-inline' https:\/\/accounts\.google\.com\/gsi\/client;/);
  assert.match(policy, /frame-src https:\/\/accounts\.google\.com\/gsi\/;/);
  assert.match(html, /<meta name="referrer" content="strict-origin">/);
});
