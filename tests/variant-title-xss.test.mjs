/**
 * Spec for stored XSS in the product add-to-cart label.
 *
 * These tests fail while the vulnerability is present and pass once the
 * variant title is written as text (textContent or HTML-encoded before it
 * is concatenated into markup). They drive resources/scripts/pages/product/main.ts
 * the way the product page does: product JSON parsed from the script tag,
 * inventory from data-product-inventory, cart lines from window.theme.cart,
 * then the option selector's initial selection and the cart:updated event.
 *
 * Run:
 *   node --test tests/variant-title-xss.test.mjs
 *
 * Requires Google Chrome (or CHROME_PATH) and network access on the first run
 * so esbuild and lodash-es can be installed under /tmp/variant-title-xss-tools.
 */

import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { before, test } from 'node:test';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const TOOLS = '/tmp/variant-title-xss-tools';
const VARIANT_ID = 1001;
const PRODUCT_ID = 500;
const LIMIT_LABEL = 'All {{ variant }} are already in your cart';
// Markup a product editor can store as the option value. Shopify's variant
// title is that value (single option) and is what the button interpolates.
const PAYLOAD = '<img src=x data-xss=variant-title onerror=this.dataset.ran=1>';

async function ensureTools() {
  const esbuildPath = path.join(TOOLS, 'node_modules/esbuild/package.json');
  if (!existsSync(esbuildPath)) {
    await spawnSyncOrThrow('npm', [
      'install',
      '--prefix',
      TOOLS,
      'esbuild@0.24.2',
      'lodash-es@4.17.21',
    ]);
  }
}

function spawnSyncOrThrow(command, args) {
  const result = spawn(command, args, { stdio: 'inherit' });
  return new Promise((resolve, reject) => {
    result.on('error', reject);
    result.on('close', (code) => {
      if (code === 0) resolve();
      else reject(new Error(`${command} exited ${code}`));
    });
  });
}

function shopifyJson(value) {
  // Shopify's json filter emits <, >, and & as unicode escapes. JSON.parse
  // restores them. See the published filter example that renders "<" as \u003c.
  return JSON.stringify(value)
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e')
    .replace(/&/g, '\\u0026');
}

function escapeHtml(value) {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function productFixture() {
  return {
    id: PRODUCT_ID,
    title: 'Chair',
    options: ['Style'],
    variants: [
      {
        id: VARIANT_ID,
        title: PAYLOAD,
        option1: PAYLOAD,
        option2: null,
        option3: null,
        options: [PAYLOAD],
        available: true,
        price: 2500,
        compare_at_price: null,
        name: `Chair - ${PAYLOAD}`,
      },
    ],
  };
}

function inventoryJson(quantity) {
  return `{
    "${VARIANT_ID}": {
      "quantity": ${quantity},
      "policy": "deny"
    }
  }`;
}

function pageHtml({ bundle, inventoryQuantity, cartItems }) {
  const productJson = shopifyJson(productFixture());
  const theme = {
    cart: { items: cartItems, total_price: 0 },
    cart_type: 'drawer',
    moneyFormat: '{{amount}}',
    strings: {
      product: {
        form: {
          addToCart: 'Add to cart',
          soldOut: 'Sold out',
          unavailable: 'Unavailable',
          all_variants_in_cart: LIMIT_LABEL,
          selectOption: 'Select a variant',
        },
      },
      backInStock: {
        getNotifiedButtonLabel: 'Get notified',
      },
    },
  };

  return `<!doctype html>
<html>
<body>
  <script>window.theme = ${JSON.stringify(theme)};</script>
  <div data-component="product">
    <script type="application/json" data-product-json>${productJson}</script>
    <script type="application/json" data-product-inventory>${inventoryJson(inventoryQuantity)}</script>
    <div data-product-info></div>
    <span data-price></span>
    <del data-compare-at-price hidden></del>
    <select name="id" id="product-${PRODUCT_ID}" hidden>
      <option value="${VARIANT_ID}" selected>${escapeHtml(PAYLOAD)}</option>
    </select>
    <form class="shopify-product-form">
      <button type="submit" data-add-to-cart data-add-to-cart-button id="main-atc">
        <span>Add to cart</span>
      </button>
    </form>
  </div>
  <button type="button" data-add-to-cart-button id="sticky-atc">
    <span>Add to cart</span>
  </button>
  <script>${bundle}</script>
  <script>
    const payload = ${JSON.stringify(PAYLOAD)};
    const root = document.querySelector('[data-component="product"]');
    const component = window.ProductPage.default || window.ProductPage;
    const snapshot = (label) => {
      const buttons = [...document.querySelectorAll('[data-add-to-cart-button]')].map((button) => ({
        id: button.id,
        disabled: button.disabled,
        text: button.textContent,
        html: button.innerHTML,
        imgCount: button.querySelectorAll('img').length,
        ran: [...button.querySelectorAll('[data-ran]')].map((node) => node.dataset.ran),
      }));
      return {
        label,
        buttons,
        documentImgCount: document.querySelectorAll('img').length,
        anyRan: document.querySelector('[data-ran="1"]') !== null,
        imgs: [...document.querySelectorAll('img')].map((img) => ({
          parent: img.parentElement ? img.parentElement.tagName : null,
          parentId: img.parentElement ? img.parentElement.id : null,
          ran: img.dataset.ran || null,
        })),
        selects: [...document.querySelectorAll('select')].map((select) => ({
          id: select.id,
          text: select.textContent,
          imgCount: select.querySelectorAll('img').length,
        })),
      };
    };

    component(root, { emitter: { emit() {} } });

    const finish = (result) => {
      const pre = document.createElement('pre');
      pre.id = 'result';
      pre.textContent = JSON.stringify(result);
      document.body.appendChild(pre);
    };

    setTimeout(() => {
      const initial = snapshot('initial');
      if (${cartItems.length === 0 ? 'true' : 'false'}) {
        window.theme.cart = {
          items: [
            { id: ${VARIANT_ID}, quantity: 1 },
            { id: ${VARIANT_ID}, quantity: 1 },
          ],
          total_price: 0,
        };
        document.dispatchEvent(new CustomEvent('cart:updated'));
        setTimeout(() => finish({ initial, afterCartUpdate: snapshot('afterCartUpdate') }), 100);
        return;
      }
      finish({ initial });
    }, 100);
  </script>
</body>
</html>`;
}

async function bundleProductPage() {
  await ensureTools();
  const esbuild = (await import(pathToFileURL(path.join(TOOLS, 'node_modules/esbuild/lib/main.js')).href)).default;
  const utils = path.join(ROOT, 'resources/scripts/utils');
  const result = await esbuild.build({
    absWorkingDir: ROOT,
    entryPoints: [path.join(ROOT, 'resources/scripts/pages/product/main.ts')],
    bundle: true,
    format: 'iife',
    globalName: 'ProductPage',
    write: false,
    platform: 'browser',
    target: 'es2022',
    alias: {
      '@utils': utils,
      utils,
      '@ts': path.join(ROOT, 'resources/types'),
    },
    nodePaths: [path.join(TOOLS, 'node_modules')],
  });
  return result.outputFiles[0].text;
}

function chromePath() {
  const candidates = [
    process.env.CHROME_PATH,
    '/usr/local/bin/google-chrome',
    '/opt/google/chrome/chrome',
  ].filter(Boolean);
  const found = candidates.find((candidate) => existsSync(candidate));
  if (!found) {
    throw new Error(`Google Chrome not found. Set CHROME_PATH. Tried ${candidates.join(', ')}`);
  }
  return found;
}

function serve(html) {
  return new Promise((resolve) => {
    const server = createServer((req, res) => {
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      res.end(html);
    });
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      resolve({ server, url: `http://127.0.0.1:${port}/` });
    });
  });
}

function runChrome(url) {
  const userDataDir = mkdtempSync(path.join(tmpdir(), 'variant-title-xss-'));
  return new Promise((resolve, reject) => {
    const proc = spawn(
      chromePath(),
      [
        '--headless=new',
        '--no-sandbox',
        '--disable-gpu',
        '--disable-dev-shm-usage',
        `--user-data-dir=${userDataDir}`,
        '--virtual-time-budget=3000',
        '--dump-dom',
        url,
      ],
      { stdio: ['ignore', 'pipe', 'pipe'] }
    );
    let stdout = '';
    let stderr = '';
    proc.stdout.on('data', (chunk) => {
      stdout += chunk;
    });
    proc.stderr.on('data', (chunk) => {
      stderr += chunk;
    });
    const killer = setTimeout(() => proc.kill('SIGKILL'), 20000);
    proc.on('error', (error) => {
      clearTimeout(killer);
      rmSync(userDataDir, { recursive: true, force: true });
      reject(error);
    });
    proc.on('close', () => {
      clearTimeout(killer);
      rmSync(userDataDir, { recursive: true, force: true });
      const match = stdout.match(/<pre id="result">([\s\S]*?)<\/pre>/);
      if (!match) {
        reject(new Error(`Chrome did not render a result.\nSTDERR:\n${stderr}\nSTDOUT:\n${stdout.slice(0, 2000)}`));
        return;
      }
      const decoded = match[1]
        .replace(/&quot;/g, '"')
        .replace(/&lt;/g, '<')
        .replace(/&gt;/g, '>')
        .replace(/&#39;/g, "'")
        .replace(/&amp;/g, '&');
      resolve(JSON.parse(decoded));
    });
  });
}

function collectIssues(state, { limit }) {
  const issues = [];
  assert.equal(state.buttons.length, 2);

  for (const button of state.buttons) {
    if (limit) {
      if (!button.disabled) issues.push(`${button.id} was not disabled at the inventory limit`);
      if (!button.text.includes('are already in your cart')) {
        issues.push(`${button.id} missing limit label: ${button.text}`);
      }
      if (!button.text.includes(PAYLOAD)) {
        issues.push(`${button.id} did not keep the variant title as text: ${button.text}`);
      }
    } else {
      if (button.disabled) issues.push(`${button.id} was disabled before the inventory limit`);
      if (!button.text.includes('Add to cart')) issues.push(`${button.id} missing add-to-cart label`);
      if (button.text.includes(PAYLOAD)) issues.push(`${button.id} showed the variant title before the limit`);
    }
    if (button.imgCount !== 0) issues.push(`${button.id} parsed the variant title as HTML`);
    if (button.ran.length !== 0) issues.push(`${button.id} executed the variant title`);
  }

  const generated = state.selects.find((select) => select.id === `product-${PRODUCT_ID}-option1`);
  if (!generated) {
    issues.push('option selector did not build the option control');
  } else {
    if (generated.imgCount !== 0) issues.push('option selector parsed the variant option value as HTML');
    if (!generated.text.includes(PAYLOAD)) {
      issues.push(`option selector did not keep the option value as text: ${JSON.stringify(generated.text)}`);
    }
  }

  if (state.imgs.some((img) => img.ran === '1')) issues.push('injected markup executed');
  return issues;
}

let bundle;

before(async () => {
  bundle = await bundleProductPage();
});

test('product page does not execute a variant title on load when the cart is already at the limit', async () => {
  const html = pageHtml({
    bundle,
    inventoryQuantity: 1,
    cartItems: [{ id: VARIANT_ID, quantity: 1 }],
  });
  assert.match(html, /\\u003cimg/, 'fixture must use the json-filter encoding, not raw markup in the script tag');
  const { server, url } = await serve(html);
  try {
    const result = await runChrome(url);
    assert.deepEqual(collectIssues(result.initial, { limit: true }), []);
  } finally {
    server.close();
  }
});

test('product page does not execute a variant title when cart:updated reaches the summed inventory limit', async () => {
  const html = pageHtml({
    bundle,
    inventoryQuantity: 2,
    cartItems: [],
  });
  const { server, url } = await serve(html);
  try {
    const result = await runChrome(url);
    assert.deepEqual(
      {
        initial: collectIssues(result.initial, { limit: false }),
        afterCartUpdate: collectIssues(result.afterCartUpdate, { limit: true }),
      },
      { initial: [], afterCartUpdate: [] }
    );
  } finally {
    server.close();
  }
});
