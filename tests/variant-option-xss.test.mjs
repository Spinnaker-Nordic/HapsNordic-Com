/**
 * Stored markup in product option values must stay text on the product page.
 *
 * These tests fail while option strings are inserted with insertAdjacentHTML
 * or printed with unescaped Liquid output. They pass once each string is
 * assigned with textContent / value, or escaped for its HTML context.
 *
 * Run:
 *   yarn install --legacy-peer-deps
 *   npm install --no-save --legacy-peer-deps esbuild
 *   gem install --user-install liquid -v 5.5.0
 *   node --test tests/variant-option-xss.test.mjs
 *
 * Requires Google Chrome and Ruby.
 */
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import * as esbuild from 'esbuild';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(import.meta.url);

const optionPayload = '<img src=x onerror=window.__markOption()>';
const optionPayloadOther = '<img src=x onerror=window.__markOther()>';
const quotedValue = 'Blue "navy"';
const titlePayload = '<img src=x onerror=window.__markTitle()>';
const namePayload = '<img src=x onerror=window.__markName()>';

function shopifyJson(value) {
  // The json filter encodes <, >, and & so a value cannot close a script
  // element. JSON.parse restores the original characters.
  // https://shopify.dev/docs/apps/build/security/storefront/escape-every-value-for-its-context
  return JSON.stringify(value)
    .replaceAll('<', '\\u003c')
    .replaceAll('>', '\\u003e')
    .replaceAll('&', '\\u0026');
}

function bundleTheme() {
  return esbuild.build({
    absWorkingDir: root,
    entryPoints: {
      product: path.join(root, 'resources/scripts/pages/product/main.ts'),
      selector: path.join(root, 'resources/scripts/utils/option-selector.ts'),
    },
    bundle: true,
    format: 'esm',
    platform: 'browser',
    target: 'es2022',
    write: false,
    outdir: 'tests/.bundle',
    nodePaths: [path.join(root, 'resources/scripts')],
    alias: {
      '@utils': path.join(root, 'resources/scripts/utils'),
      '@ts': path.join(root, 'resources/types'),
      '@components': path.join(root, 'resources/scripts/components'),
      '@pages': path.join(root, 'resources/scripts/pages'),
      utils: path.join(root, 'resources/scripts/utils'),
    },
    plugins: [
      {
        name: 'type-only-micro-components',
        setup(build) {
          build.onResolve({ filter: /^@spinnakernordic\/micro-components$/ }, () => ({
            path: 'micro-components',
            namespace: 'type-stub',
          }));
          build.onLoad({ filter: /.*/, namespace: 'type-stub' }, () => ({
            contents: 'export {};',
            loader: 'js',
          }));
        },
      },
    ],
  });
}

function renderLiquid() {
  return new Promise((resolve, reject) => {
    const child = spawn('ruby', [path.join(root, 'tests/render-option-markup.rb')], {
      env: {
        ...process.env,
        OPTION_MARKUP_PAYLOADS: JSON.stringify({
          option: optionPayload,
          title: titlePayload,
          name: namePayload,
        }),
      },
    });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (chunk) => {
      stdout += chunk;
    });
    child.stderr.on('data', (chunk) => {
      stderr += chunk;
    });
    child.on('close', (code) => {
      if (code !== 0) {
        reject(new Error(`liquid render exited ${code}: ${stderr}`));
        return;
      }
      resolve(JSON.parse(stdout));
    });
  });
}

function productFixture() {
  return {
    id: 42,
    title: 'Hat',
    options: [namePayload, 'Color', 'Material'],
    variants: [
      {
        id: 4201,
        available: true,
        option1: 'Small',
        option2: optionPayload,
        option3: 'Cotton',
        options: ['Small', optionPayload, 'Cotton'],
        title: titlePayload,
        price: 2500,
        compare_at_price: null,
      },
      {
        id: 4202,
        available: true,
        option1: optionPayloadOther,
        option2: 'Azure',
        option3: 'Wool',
        options: [optionPayloadOther, 'Azure', 'Wool'],
        title: 'Other',
        price: 2500,
        compare_at_price: null,
      },
    ],
  };
}

function pageHtml(bundles, liquid) {
  const product = productFixture();
  const productJson = shopifyJson(product);
  assert.equal(productJson.includes('<'), false);
  const inventoryJson = shopifyJson({
    4201: { quantity: 1, policy: 'deny' },
    4202: { quantity: 5, policy: 'deny' },
  });

  const sections = Object.entries(liquid)
    .map(([name, rendered]) => `<section id="liquid-${name}">${rendered.html}</section>`)
    .join('\n');

  return `<!doctype html>
<html>
<head>
  <meta charset="utf-8">
  <script>
    window.__sinks = [];
    window.__markOption = () => window.__sinks.push('option-value');
    window.__markOther = () => window.__sinks.push('option-value-other');
    window.__markTitle = () => window.__sinks.push('variant-title');
    window.__markName = () => window.__sinks.push('option-name');
    window.theme = {
      cart: { items: [{ id: 4201, quantity: 1 }] },
      cart_type: 'drawer',
      moneyFormat: '{{amount}}',
      strings: {
        product: {
          form: {
            addToCart: 'Add to cart',
            soldOut: 'Sold out',
            unavailable: 'Unavailable',
            all_variants_in_cart: 'All {{ variant }} are already in your cart',
            selectOption: 'Select a variant'
          }
        },
        backInStock: { getNotifiedButtonLabel: 'Notify me' }
      }
    };
  </script>
</head>
<body>
  ${sections}
  <div data-component="product" id="product-root">
    <script type="application/json" data-product-json>${productJson}</script>
    <script type="application/json" data-product-inventory>${inventoryJson}</script>
    <div data-product-info>
      <span data-price></span>
      <span data-compare-at-price hidden></span>
      <button type="button" data-add-to-cart>Add</button>
    </div>
    <select name="id" id="product-42" hidden></select>
    <button type="button" data-add-to-cart-button>Add to cart</button>
  </div>
  <div id="null-variant-root">
    <select id="product-99"></select>
  </div>
  <script type="module">
    const productMain = await import('/product.js');
    const selectorMod = await import('/selector.js');
    const root = document.getElementById('product-root');
    const report = { productError: null, nullError: null, rejection: null };
    window.addEventListener('unhandledrejection', (event) => {
      report.rejection = String(event.reason && event.reason.stack || event.reason);
    });
    try {
      productMain.default(root, { emitter: { emit() {} } });
    } catch (error) {
      report.productError = String(error && error.stack || error);
    }
    const deadline = Date.now() + 4000;
    while (!document.getElementById('product-42-option2') && Date.now() < deadline) {
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    await new Promise((resolve) => setTimeout(resolve, 200));

    const describeSelect = (select) => ({
      id: select.id,
      hiddenParent: Boolean(select.parentElement && select.parentElement.hidden),
      label: select.parentElement?.querySelector('label')?.textContent ?? null,
      options: [...select.options].map((option) => ({
        value: option.value,
        text: option.textContent,
      })),
    });
    report.selects = [...document.querySelectorAll('#product-root select')].map(describeSelect);
    report.buttonText = document.querySelector('[data-add-to-cart-button]')?.textContent ?? null;
    report.buttonImages = document.querySelector('[data-add-to-cart-button]')?.querySelectorAll('img').length ?? -1;

    window.theme.strings.product.form.selectOption = 'Choose {{ option }}';
    try {
      selectorMod.default('#product-99', {
        data: {
          id: 99,
          options: [${JSON.stringify(namePayload)}],
          variants: [{
            id: 9901,
            available: false,
            option1: ${JSON.stringify(optionPayload)},
            option2: null,
            option3: null,
            options: [${JSON.stringify(optionPayload)}],
            title: ${JSON.stringify(optionPayload)},
            price: 100,
          }],
        },
        onVariantSelected() {},
        selectFirstAvailableVariant: false,
        showSelectors: false,
        updateHistory: false,
      });
    } catch (error) {
      report.nullError = String(error && error.stack || error);
    }
    const nullDeadline = Date.now() + 4000;
    while (!document.getElementById('product-99-option1') && Date.now() < nullDeadline) {
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    await new Promise((resolve) => setTimeout(resolve, 200));
    const nullSelect = document.getElementById('product-99-option1');
    report.nullSelect = nullSelect ? describeSelect(nullSelect) : null;

    const quoteHost = document.createElement('div');
    quoteHost.innerHTML = '<select id="product-98"></select>';
    document.body.appendChild(quoteHost);
    selectorMod.default('#product-98', {
      data: {
        id: 98,
        options: ['Color'],
        variants: [{
          id: 9801,
          available: true,
          option1: ${JSON.stringify(quotedValue)},
          option2: null,
          option3: null,
          options: [${JSON.stringify(quotedValue)}],
          title: ${JSON.stringify(quotedValue)},
          price: 100,
        }],
      },
      onVariantSelected() {},
      showSelectors: false,
      updateHistory: false,
    });
    const quoteDeadline = Date.now() + 4000;
    while (!document.getElementById('product-98-option1') && Date.now() < quoteDeadline) {
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    const quoteSelect = document.getElementById('product-98-option1');
    report.quoteSelect = quoteSelect ? describeSelect(quoteSelect) : null;
    report.sinks = window.__sinks;
    report.liquid = {};
    for (const section of document.querySelectorAll('body > section')) {
      const swatch = section.querySelector('[data-variant]');
      report.liquid[section.id] = {
        text: section.textContent,
        images: section.querySelectorAll('img[onerror]').length,
        swatchVariant: swatch ? swatch.getAttribute('data-variant') : null,
        swatchText: swatch ? swatch.textContent.trim() : null,
      };
    }
    document.body.dataset.done = '1';
    const encoded = btoa(unescape(encodeURIComponent(JSON.stringify(report))));
    const pre = document.createElement('pre');
    pre.id = 'report';
    pre.textContent = encoded;
    document.body.appendChild(pre);
  </script>
</body>
</html>`;
}

function startServer(files, html) {
  const server = createServer((request, response) => {
    const file = files[request.url.split('?')[0]];
    if (file) {
      response.setHeader('content-type', 'text/javascript');
      response.end(file);
      return;
    }
    response.setHeader('content-type', 'text/html; charset=utf-8');
    response.end(html);
  });
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => resolve(server));
  });
}

function runChrome(url) {
  return new Promise((resolve, reject) => {
    const chrome = spawn('/usr/bin/google-chrome', [
      '--headless=new',
      '--disable-gpu',
      '--no-sandbox',
      '--virtual-time-budget=10000',
      '--dump-dom',
      url,
    ]);
    let stdout = '';
    let stderr = '';
    chrome.stdout.on('data', (chunk) => {
      stdout += chunk;
    });
    chrome.stderr.on('data', (chunk) => {
      stderr += chunk;
    });
    chrome.on('close', (code) => {
      if (code !== 0) {
        reject(new Error(`chrome exited ${code}: ${stderr.slice(0, 1000)}`));
        return;
      }
      const match = stdout.match(/<pre id="report">([^<]*)<\/pre>/);
      if (!match) {
        reject(new Error(`missing report\n${stdout.slice(0, 2000)}\n${stderr.slice(0, 1000)}`));
        return;
      }
      resolve(JSON.parse(decodeURIComponent(escape(Buffer.from(match[1], 'base64').toString('utf8')))));
    });
  });
}

function optionNamed(selects, id) {
  const select = selects.find((entry) => entry.id === id);
  assert.ok(select, `missing select ${id}; got ${selects.map((entry) => entry.id).join(',')}`);
  return select;
}

test('product option markup stays text in the variant picker and Liquid output', async () => {
  require.resolve('lodash-es/uniq');
  const bundled = await bundleTheme();
  const files = {};
  for (const file of bundled.outputFiles) {
    files[`/${path.basename(file.path)}`] = file.text;
  }
  assert.ok(files['/product.js'], `bundle outputs: ${Object.keys(files).join(',')}`);
  assert.ok(files['/selector.js']);

  const liquid = await renderLiquid();
  for (const [name, rendered] of Object.entries(liquid)) {
    assert.deepEqual(rendered.errors, [], `${name} liquid errors: ${rendered.errors.join('; ')}`);
    assert.match(rendered.html, /img/, `${name} did not render the option markup`);
  }

  const server = await startServer(files, pageHtml(files, liquid));
  try {
    const { port } = server.address();
    const report = await runChrome(`http://127.0.0.1:${port}/`);
    assert.equal(report.productError, null);
    assert.equal(report.nullError, null);
    assert.deepEqual(report.sinks, []);

    const color = optionNamed(report.selects, 'product-42-option2');
    assert.equal(color.hiddenParent, true);
    assert.equal(color.label, 'Color');
    assert.deepEqual(
      color.options.map((option) => option.value),
      [optionPayload, 'Azure']
    );
    assert.deepEqual(
      color.options.map((option) => option.text),
      [optionPayload, 'Azure']
    );

    const size = optionNamed(report.selects, 'product-42-option1');
    assert.equal(size.label, namePayload);
    assert.deepEqual(
      size.options.map((option) => option.value),
      ['Small', optionPayloadOther]
    );
    assert.deepEqual(
      size.options.map((option) => option.text),
      ['Small', optionPayloadOther]
    );

    const material = optionNamed(report.selects, 'product-42-option3');
    assert.deepEqual(
      material.options.map((option) => option.value),
      ['Cotton', 'Wool']
    );
    assert.deepEqual(
      material.options.map((option) => option.text),
      ['Cotton', 'Wool']
    );

    assert.equal(report.rejection, null);
    assert.ok(report.quoteSelect, 'quoted option value was not rendered');
    assert.deepEqual(
      report.quoteSelect.options.map((option) => option.value),
      [quotedValue]
    );
    assert.deepEqual(
      report.quoteSelect.options.map((option) => option.text),
      [quotedValue]
    );

    assert.equal(report.buttonImages, 0);
    assert.ok(
      report.buttonText.includes(titlePayload),
      `add-to-cart text did not include the variant title: ${report.buttonText} rejection=${report.rejection}`
    );

    assert.equal(report.nullSelect.hiddenParent, true);
    assert.deepEqual(
      report.nullSelect.options.map((option) => [option.value, option.text]),
      [
        ['', `Choose ${namePayload.toLocaleLowerCase()}`],
        [optionPayload, optionPayload],
      ]
    );

    const swatch = report.liquid['liquid-product-variants'];
    assert.equal(swatch.swatchVariant, optionPayload);
    assert.equal(swatch.swatchText, optionPayload);
    assert.equal(swatch.images, 0);
    assert.ok(swatch.text.includes(namePayload));
    assert.ok(swatch.text.includes(titlePayload));

    for (const name of ['liquid-back-in-stock', 'liquid-cart-items', 'liquid-upsell', 'liquid-customer-order', 'liquid-quick-buy']) {
      const section = report.liquid[name];
      assert.ok(section, `missing rendered section ${name}`);
      assert.equal(section.images, 0, name);
      assert.ok(
        section.text.includes(titlePayload) || section.text.includes(optionPayload),
        `${name} did not keep the product string as text`
      );
    }
  } finally {
    server.close();
  }
});
