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

function answer(h, value) {
  const asked = [];
  h.context.ask = async (message, options) => { asked.push({ message, ...options }); return value; };
  return asked;
}

test('unregistered Google accounts must accept the popup before the registration form opens', async () => {
  const reply = { success: false, error: 'GOOGLE_NOT_REGISTERED', email: 'baru@gmail.com', message: 'Belum berdaftar' };
  const no = load(reply);
  assert.equal(answer(no, false).length, 0);
  await no.context.doLoginGoogle({ credential: 'a.b.c' });
  assert.equal(no.location.hash, '#login');

  const h = load(reply);
  const asked = answer(h, true);
  await h.context.doLoginGoogle({ credential: 'a.b.c' });
  assert.match(asked[0].title, /Daftar SPDK dahulu/);
  assert.equal(h.store.has('spdk_token'), false);
  assert.ok(h.location.hash.includes('daftar'));
  h.context.pgDaftar();
  assert.equal(h.nodes.de.value, 'baru@gmail.com');
  const values = { dn: 'Ali', dic: '901231145678', dt: '0123456789', dj: 'Pegawai Sains', dg: 'G6', db: 'ITU' };
  for (const [id, value] of Object.entries(values)) h.context.document.getElementById(id).value = value;
  await h.context.doDaftar();
  const sent = h.sent.at(-1);
  assert.equal(sent.action, 'daftarAkaun');
  assert.equal(sent.credential, 'a.b.c');
  assert.equal('password' in sent || 'email' in sent, false);
});

test('the registration form is closed to visitors without a Google sign-in', () => {
  const h = load({ success: true });
  h.location.hash = '#daftar';
  h.context.pgDaftar();
  assert.equal(h.location.hash, '#login');
});

test('accounts awaiting approval see a popup and stay signed out', async () => {
  const h = load({ success: false, error: 'ACCOUNT_PENDING', message: 'Menunggu' });
  const asked = answer(h, true);
  await h.context.doLoginGoogle({ credential: 'a.b.c' });
  assert.equal(asked[0].info, true);
  assert.equal(h.store.has('spdk_token'), false);
});

test('no password feature is left in the page', () => {
  assert.doesNotMatch(html, /type="password"|KataLaluan|kata laluan|passwordError/i);
});
