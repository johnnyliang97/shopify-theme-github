(() => {
  'use strict';

  const positive = (value) => Number.isSafeInteger(value) && value > 0;

  function parseLink(params) {
    if (!params || params.getAll('items').length !== 1 || params.getAll('discount').length > 1) return;
    for (const key of params.keys()) {
      if (key !== 'items' && key !== 'discount') return;
    }

    const pairs = params.get('items').split(',');
    if (pairs.length > 25) return;
    const targets = new Map();
    let total = 0;
    for (const pair of pairs) {
      if (!/^[1-9]\d*:[1-9]\d*$/.test(pair)) return;
      const [id, quantity] = pair.split(':').map(Number);
      if (!positive(id) || !positive(quantity) || targets.has(id)) return;
      total += quantity;
      if (total > 250) return;
      targets.set(id, quantity);
    }

    const code = params.get('discount');
    // A comma would submit multiple codes to cart/update.js.
    if (code !== null && (!code || code.length > 255 || code.trim() !== code ||
        /[,\u0000-\u001f\u007f-\u009f\ufffd\u202a-\u202e\u2066-\u2069]/.test(code))) return;
    return { targets, code };
  }

  async function request(path, body) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 15000);
    try {
      const response = await fetch(path, {
        mode: 'same-origin',
        credentials: 'same-origin',
        redirect: 'error',
        cache: 'no-store',
        signal: controller.signal,
        headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
        method: body ? 'POST' : 'GET',
        body: body ? JSON.stringify(body) : undefined
      });
      if (!response.ok) throw new Error('Cart request failed');
      return await response.json();
    } finally {
      clearTimeout(timer);
    }
  }

  async function readCart(root) {
    const cart = await request(root + 'cart.js');
    const quantities = new Map();
    if (!Array.isArray(cart.items)) throw new Error('Invalid cart');
    for (const { variant_id: id, quantity } of cart.items) {
      const sum = (quantities.get(id) || 0) + quantity;
      if (!positive(id) || !positive(quantity) || !positive(sum)) throw new Error('Invalid line');
      quantities.set(id, sum);
    }
    return { quantities, codes: cart.discount_codes };
  }

  async function applyCode(root, cart, code) {
    const matches = (entry) => entry?.code?.toLowerCase() === code.toLowerCase();
    // The discount field replaces the whole list. Never displace an existing
    // code, even if Shopify would consider the two codes incompatible.
    if (Array.isArray(cart.codes) && cart.codes.length === 0) {
      try {
        await request(root + 'cart/update.js', { discount: code });
      } catch {
        // A lost response does not mean the update failed.
      }
      cart = await readCart(root);
    }
    return { cart, verified: Array.isArray(cart.codes) &&
      cart.codes.some((entry) => matches(entry) && entry.applicable === true) };
  }

  window.startLeStyleShareCart = (params) => {
    const panel = document.querySelector('[data-share-cart]');
    if (!panel || panel.dataset.started || window.Shopify?.designMode) return;
    panel.dataset.started = 'true';
    const status = panel.querySelector('[data-status]');
    const discount = panel.querySelector('[data-discount]');
    const view = panel.querySelector('[data-view]');
    const retry = panel.querySelector('[data-retry]');
    retry.hidden = true;
    retry.onclick = null;
    discount.hidden = true;
    const root = window.Shopify?.routes?.root;
    if (!root || !root.startsWith('/') || !root.endsWith('/') ||
        location.pathname.replace(/\/$/, '') !== root + 'pages/share-cart') {
      status.textContent = 'Please open the original Share Cart link.';
      return;
    }
    const cartUrl = root + 'cart';
    view.href = cartUrl;
    const link = parseLink(params);
    if (!link) {
      status.textContent = 'This link is incomplete or invalid. Ask for a new Share Cart link. Your cart was not changed.';
      return;
    }

    const { targets, code } = link;
    async function merge() {
      let cart = await readCart(root);
      for (const [id, target] of targets) {
        const quantity = target - (cart.quantities.get(id) || 0);
        if (quantity <= 0) continue;
        try {
          await request(root + 'cart/add.js', { items: [{ id, quantity }] });
        } catch {
          // Even a 422 can add some stock. Never infer quantities from a POST.
        }
        cart = await readCart(root);
      }

      let verified = !code;
      if (code) {
        ({ cart, verified } = await applyCode(root, cart, code));
        if (!verified) {
          discount.textContent = 'We couldn’t confirm this discount. Check existing codes before entering it manually at checkout: ' + code;
          discount.hidden = false;
        }
      }
      const missing = [];
      for (const [id, target] of targets) {
        const shortfall = target - (cart.quantities.get(id) || 0);
        if (shortfall > 0) missing.push('Variant ' + id + ': ' + shortfall + ' missing');
      }
      if (missing.length) {
        status.textContent = 'Some items may be unavailable. ' + missing.join('; ') + '.';
        retry.hidden = false;
      } else if (!verified) {
        status.textContent = 'All requested items are in your cart. Please review the discount.';
      } else {
        status.textContent = 'Your cart is ready. Opening it now…';
        location.replace(cartUrl);
      }
    }

    async function run() {
      if (panel.dataset.busy) return;
      panel.dataset.busy = 'true';
      retry.hidden = true;
      view.hidden = true;
      discount.hidden = true;
      status.textContent = 'Checking your cart and adding missing items…';
      try {
        // Serialize separate share links in browsers that support Web Locks.
        if (navigator.locks) await navigator.locks.request('lestyle-share-cart', merge);
        else await merge();
      } catch {
        status.textContent = 'We couldn’t verify your cart. Check your connection and review the cart before retrying.';
        if (code) {
          discount.textContent = 'Discount not verified. Keep this code for checkout: ' + code;
          discount.hidden = false;
        }
        retry.hidden = false;
      } finally {
        view.hidden = false;
        delete panel.dataset.busy;
      }
    }

    retry.onclick = () => {
      status.focus();
      run();
    };
    run();
  };
})();
