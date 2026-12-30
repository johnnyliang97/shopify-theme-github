const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');
const read = file => fs.readFileSync(path.join(__dirname, '..', file), 'utf8');
const capture = read('layout/share-cart.liquid').match(/<script>([\s\S]*?)<\/script>/)[1];
const asset = read('assets/share-cart.js');

async function open(hash, items = [], options = {}) {
  const elements = {};
  const panel = {
    dataset: {},
    querySelector(key) {
      return elements[key] ??= { hidden: true, focus() {}, click() { this.onclick(); } };
    }
  };
  const posts = [];
  const view = panel.querySelector('[data-view]');
  const hiddenDuringRequests = [];
  let redirectFallback;
  const codes = options.codes || [];
  let reads = 0;
  let ready;
  const location = {
    hash, href: 'https://example.com/fr/pages/share-cart?items=1:2' + hash,
    pathname: options.pathname || '/fr/pages/share-cart',
    replace(url) { this.destination = url; }
  };
  const context = vm.createContext({
    location, URLSearchParams, AbortController, clearTimeout, navigator: {},
    setTimeout(callback, delay) {
      if (delay !== 2000) return setTimeout(callback, delay);
      redirectFallback = callback;
    },
    history: { replaceState(_, __, url) { location.href = url; } },
    window: { addEventListener() {}, Shopify: { routes: { root: '/fr/' } } },
    document: { querySelector: () => panel, addEventListener(_, fn) { ready = fn; } },
    async fetch(url, config) {
      hiddenDuringRequests.push(view.hidden);
      if (config.method === 'GET') {
        reads++;
        if (options.failRead === reads) throw Error();
        if (url !== '/fr/cart.js' || config.cache !== 'no-store') throw Error();
        return { ok: true, json: () => ({ items, discount_codes: codes }) };
      }
      const body = JSON.parse(config.body);
      posts.push([url, body]);
      if (body.items) {
        const { id, quantity } = body.items[0];
        items.push({ variant_id: id, quantity: options.partial === id ? 1 : quantity });
        if (options.partial === id || options.lost) throw Error();
      } else codes.push({ code: body.discount, applicable: true });
      return { ok: true, json: () => ({}) };
    }
  });
  vm.runInContext(capture, context);
  if (!options.pathname) assert.ok(!location.href.includes('#'));
  vm.runInContext(asset, context);
  ready?.();
  ready?.();
  const settle = () => new Promise(resolve => setImmediate(resolve));
  await settle();
  return { posts, location, reads, retry: elements['[data-retry]'], discount: elements['[data-discount]'], settle,
    view, hiddenDuringRequests, simulateStalledRedirect: () => redirectFallback() };
}

test('View cart stays hidden through every request and retry until a fallback is needed', async () => {
  assert.match(read('sections/share-cart.liquid'), /data-view hidden/);
  const result = await open('#items=1:2,2:1&discount=VIP', [], { failRead: 2 });
  assert.equal(result.view.hidden, false);
  result.retry.click();
  assert.equal(result.view.hidden, true);
  await result.settle();
  assert.ok(result.hiddenDuringRequests.every(Boolean));
  assert.equal(result.location.destination, '/fr/cart');
  assert.equal(result.view.hidden, true);
  result.simulateStalledRedirect();
  assert.equal(result.view.hidden, false);
  assert.equal(result.view.href, '/fr/cart');
});

test('invalid links and other pages never read or write', async () => {
  for (const hash of ['', '#items=', '#items=1:1,1:2', '#items=1:2&items=2:1', '#items=1:2&price=1',
    '#items=1:1&discount=x&discount=y', '#items=1:1&discount=a%2Cb', '#items=1:1&discount=%zz',
    '#items=1:1&redirect=/checkout', '#items=1:1&properties=x', '#items=1:1,2:0', '#items=1:251',
    '#items=0:1', '#items=1:-1', '#items=1:2.1', '#items=9007199254740992:1', '#items=1:1e2',
    '#items=' + Array.from({ length: 26 }, (_, i) => (i+1) + ':1').join(','), '#' + 'a'.repeat(4096)]) {
    const result = await open(hash);
    assert.equal(result.reads, 0);
    assert.deepEqual(result.posts, []);
  }
  assert.equal((await open('#items=1:1', [], { pathname: '/fr/cart' })).reads, 0);
});

test('sum split lines, preserve above-target and unrelated lines; lost POST response', async () => {
  const lines = [{ variant_id: 1, quantity: 1, properties: { size: 'M' } },
    { variant_id: 1, quantity: 2, selling_plan_allocation: {} }, { variant_id: 2, quantity: 4 },
    { variant_id: 3, quantity: 7 }];
  const before = structuredClone(lines);
  const result = await open('#items=1:5,2:2', lines, { lost: true });
  assert.deepEqual(lines.slice(0, 4), before);
  assert.deepEqual(result.posts, [['/fr/cart/add.js', { items: [{ id: 1, quantity: 2 }] }]]);
  assert.equal(result.location.destination, '/fr/cart');
  assert.deepEqual((await open('#items=1:5,2:2', lines)).posts, []);
});

test('partial add, continue, then double retry only for the remainder', async () => {
  const result = await open('#items=1:3,2:1', [], { partial: 1 });
  assert.equal(result.retry.hidden, false);
  assert.equal(result.location.destination, undefined);
  result.retry.click();
  result.retry.click();
  await result.settle();
  assert.deepEqual(result.posts.map(([, body]) => body.items[0]), [
    { id: 1, quantity: 3 }, { id: 2, quantity: 1 }, { id: 1, quantity: 2 }
  ]);
});

test('failed reads stop writes and retry starts from current cart', async () => {
  for (const failRead of [1, 2]) {
    const result = await open('#items=1:2,2:1', [], { failRead });
    assert.equal(result.posts.length, failRead - 1);
    assert.equal(result.retry.hidden, false);
    result.retry.click();
    await result.settle();
    assert.equal(result.posts.length, 2);
    assert.equal(result.location.destination, '/fr/cart');
  }
});

test('decode once, verify, and never overwrite an existing code', async () => {
  const result = await open('#items=1:1&discount=VIP%2010%2520');
  assert.deepEqual(result.posts[1], ['/fr/cart/update.js', { discount: 'VIP 10%20' }]);
  assert.equal(result.location.destination, '/fr/cart');
  const manual = await open('#items=1:1&discount=VIP%2010', [], { codes: [{ code: 'OTHER' }] });
  assert.equal(manual.posts.length, 1);
  assert.match(manual.discount.textContent, /VIP 10/);
  assert.equal(manual.location.destination, undefined);
});
