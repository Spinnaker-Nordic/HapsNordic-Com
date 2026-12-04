/**
 * Spec for stored XSS in the store finder.
 *
 * Retailer fields are embedded with the Liquid json filter (angle brackets
 * encoded as JSON unicode escapes) and parsed by store-locator.ts. These tests
 * drive that component and require every retailer string to stay text, and
 * every link to be an http(s) URL.
 *
 * They fail while company, address, zipcode, city, or website is inserted as
 * HTML in the filtered list or the map popup.
 *
 * Country codes are not covered. Intl.DisplayNames throws on a non-region
 * code while the option string is still being built, so that value never
 * reaches insertAdjacentHTML.
 */
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const testsDir = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(testsDir, '..');
const chromePath = '/usr/bin/google-chrome';

function ensureDeps() {
  const require = createRequire(path.join(testsDir, 'package.json'));
  try {
    require.resolve('esbuild');
    require.resolve('puppeteer-core');
  } catch {
    const install = spawnSync(
      'npm',
      ['install', '--ignore-scripts', '--prefix', testsDir],
      { stdio: 'inherit' }
    );
    if (install.status !== 0) {
      throw new Error('Could not install test dependencies in tests/');
    }
  }
  return {
    esbuild: require('esbuild'),
    puppeteer: require('puppeteer-core'),
  };
}

/**
 * Shopify's json filter encodes <, >, and & so the value cannot close a
 * script element. JSON.parse restores the original characters. This is the
 * documented encoding from Shopify's storefront escaping guide, applied to
 * JSON.stringify output.
 */
function shopifyJson(value) {
  return JSON.stringify(value)
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e')
    .replace(/&/g, '\\u0026')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');
}

function markup(field) {
  return `<img src="x" data-xss="${field}" alt="" onerror="window.__xss.push('${field}')">`;
}

function retailer(overrides) {
  return {
    company: 'Harbor Books',
    address: '1 Harbor Road',
    zipcode: '1050',
    city: 'Copenhagen',
    website: 'https://example.com/shop',
    country_code: 'DK',
    latitude: '55.6761',
    longitude: '12.5683',
    ...overrides,
  };
}

function pageHtml(stores) {
  const payload = shopifyJson({ stores });
  return `<!DOCTYPE html>
<html>
<body>
  <section data-component="store-locator">
    <select data-country>
      <option value="global">All countries</option>
      <optgroup label="Countries">
        <option value="DK" selected>Denmark</option>
      </optgroup>
    </select>
    <input data-city type="text" value="">
    <button data-filter="offline" type="button">Offline</button>
    <button data-filter="online" type="button">Online</button>
    <div id="retailerMap"></div>
    <div data-store-view></div>
    <div class="country-code-selector">DK</div>
    <script type="application/json" data-stores>${payload}</script>
  </section>
  <div id="map-popup"></div>
  <script>
    window.__xss = [];
    window.__markers = [];
    window.Shopify = { locale: 'en', country: 'DK', routes: { root: '/' } };
    window.theme = {
      strings: {
        storeFinder: {
          storesCount: '{{ count }} stores',
          storeCount: '{{ count }} store',
          noStoresFound: 'No stores found',
        },
      },
      icons: { locationPin: '', arrowFromSquare: '' },
    };

    // Google Maps JavaScript API (build served for v=3.57, reported as 67.3d).
    // InfoWindow.setContent stores the string. qja.internalContent_changed then
    // calls Qh(div, Yj(string)). Yj -> Oh -> Ph does not sanitize: the Trusted
    // Types policy createHTML is the identity function, and without Trusted
    // Types the string is used as-is. Qh assigns that string to innerHTML.
    function mapsYj(value) {
      if (value === null) return 'null';
      if (value === undefined) return 'undefined';
      return value;
    }
    function mapsQh(element, safeHtml) {
      if (element.nodeType === 1 && /^(script|style)$/i.test(element.tagName)) {
        throw new Error('refusing script or style container');
      }
      element.innerHTML = safeHtml;
    }
    class Map {
      constructor() {}
      getBounds() {
        return { contains() { return true; } };
      }
    }
    class InfoWindow {
      setContent(content) {
        this.content = content;
        let rendered = content;
        if (typeof content === 'string') {
          const holder = document.createElement('div');
          mapsQh(holder, mapsYj(content));
          rendered = holder;
        } else if (content && content.nodeType === Node.TEXT_NODE) {
          const holder = document.createElement('div');
          holder.appendChild(content);
          rendered = holder;
        }
        const host = document.getElementById('map-popup');
        host.replaceChildren();
        if (rendered instanceof Node) host.appendChild(rendered);
      }
      close() {}
      open() {}
    }
    class AdvancedMarkerElement {
      constructor() {
        this.listeners = {};
      }
      addListener(name, fn) {
        this.listeners[name] = fn;
        window.__markers.push(this);
      }
    }
    class PinElement {}
    window.google = {
      maps: {
        event: {
          addListener(target, name, fn) {
            target.__listeners = target.__listeners || {};
            target.__listeners[name] = fn;
          },
        },
        importLibrary(name) {
          if (name === 'maps') return Promise.resolve({ Map, InfoWindow });
          if (name === 'marker') {
            return Promise.resolve({ AdvancedMarkerElement, PinElement });
          }
          return Promise.reject(new Error(name));
        },
      },
    };
  </script>
</body>
</html>`;
}

let browser;
let bundleJs;

async function launch() {
  const { esbuild, puppeteer } = ensureDeps();
  bundleJs = await esbuild.build({
    absWorkingDir: repoRoot,
    entryPoints: ['resources/scripts/components/store-locator.ts'],
    bundle: true,
    format: 'iife',
    globalName: 'StoreLocatorModule',
    platform: 'browser',
    write: false,
    alias: {
      '@utils': path.join(repoRoot, 'resources/scripts/utils'),
    },
  });
  browser = await puppeteer.launch({
    executablePath: chromePath,
    headless: true,
    args: ['--no-sandbox', '--disable-dev-shm-usage'],
  });
}

async function shutdown() {
  if (browser) await browser.close();
}

async function runFinder(stores) {
  const page = await browser.newPage();
  const errors = [];
  page.on('pageerror', (error) => errors.push(String(error)));
  await page.setContent(pageHtml(stores), { waitUntil: 'domcontentloaded' });
  await page.addScriptTag({ content: bundleJs.outputFiles[0].text });
  const result = await page.evaluate(async () => {
    const node = document.querySelector('[data-component="store-locator"]');
    let bootError = null;
    try {
      await window.StoreLocatorModule.default(node);
    } catch (error) {
      bootError = String(error && error.stack ? error.stack : error);
    }
    await new Promise((resolve) => setTimeout(resolve, 50));
    const afterInit = {
      xss: window.__xss.slice(),
      options: document.querySelector('[data-country]').innerHTML,
    };
    const initialMarkers = window.__markers.slice();
    for (const marker of initialMarkers) {
      marker.listeners.click({ domEvent: { target: null }, latLng: null });
    }
    await new Promise((resolve) => setTimeout(resolve, 50));
    const afterMarker = {
      xss: window.__xss.slice(),
      popup: document.getElementById('map-popup').innerHTML,
    };
    const country = document.querySelector('[data-country]');
    country.value = 'global';
    country.dispatchEvent(new Event('input', { bubbles: true }));
    await new Promise((resolve) => setTimeout(resolve, 50));
    const newMarkers = window.__markers.slice(initialMarkers.length);
    for (const marker of newMarkers) {
      marker.listeners.click({ domEvent: { target: null }, latLng: null });
    }
    await new Promise((resolve) => setTimeout(resolve, 50));
    const view = document.querySelector('[data-store-view]');
    return {
      bootError,
      afterInit,
      afterMarker,
      xss: window.__xss.slice(),
      listHtml: view.innerHTML,
      listText: view.textContent,
      popup: document.getElementById('map-popup').innerHTML,
      hrefs: [...document.querySelectorAll('a')].map((anchor) => anchor.getAttribute('href')),
      options: document.querySelector('[data-country]').innerHTML,
    };
  });
  await page.close();
  result.pageErrors = errors;
  return result;
}

function assertFieldIsText(result, field, raw) {
  assert.equal(result.bootError, null, `store finder threw: ${result.bootError}`);
  assert.ok(
    !result.xss.includes(field),
    `${field} ran as HTML in the store finder: ${result.xss.join(',')}\n${result.listHtml}`
  );
  assert.equal(
    result.listHtml.includes(`data-xss="${field}"`),
    false,
    `${field} was parsed into an element\n${result.listHtml}`
  );
  assert.ok(
    result.listText.includes(raw),
    `${field} was not kept as text. text=${result.listText}`
  );
}

function assertPopupFieldIsText(result, field, raw) {
  assert.equal(result.bootError, null, `store finder threw: ${result.bootError}`);
  assert.ok(
    !result.xss.includes(field),
    `map popup ran ${field} as HTML: ${result.xss.join(',')}\n${result.popup}`
  );
  assert.equal(result.popup.includes(`data-xss="${field}"`), false, result.popup);
  assert.ok(result.popup.includes(raw) || result.listText.includes(raw), result.popup);
}

test.before(launch);
test.after(shutdown);

test('benign retailer stays text and keeps an https website link', async () => {
  const result = await runFinder([retailer({})]);
  assert.equal(result.bootError, null, result.bootError);
  assert.deepEqual(result.xss, []);
  assert.match(result.listText, /Harbor Books/);
  assert.match(result.listText, /1 Harbor Road/);
  assert.ok(
    result.hrefs.some((href) => href === 'https://example.com/shop'),
    `missing https link in ${result.hrefs.join(' | ')}`
  );
});

test('company is text in the filtered list and the map popup', async () => {
  const raw = `${markup('company')}Acme`;
  const result = await runFinder([retailer({ company: raw })]);
  assertFieldIsText(result, 'company', raw);
  assertPopupFieldIsText(result, 'company', raw);
});

test('address is text in the filtered list and the map popup', async () => {
  const raw = `">${markup('address')}1 Main`;
  const result = await runFinder([retailer({ address: raw })]);
  assertFieldIsText(result, 'address', raw);
  assertPopupFieldIsText(result, 'address', raw);
});

test('zipcode is text in the filtered list and the map popup', async () => {
  const raw = `">${markup('zipcode')}1050`;
  const result = await runFinder([retailer({ zipcode: raw })]);
  assertFieldIsText(result, 'zipcode', raw);
  assertPopupFieldIsText(result, 'zipcode', raw);
});

test('city is text in the filtered list and the map popup', async () => {
  const raw = `">${markup('city')}Copenhagen`;
  const result = await runFinder([retailer({ city: raw })]);
  assertFieldIsText(result, 'city', raw);
  assertPopupFieldIsText(result, 'city', raw);
});

test('website markup is text and only http(s) links are created', async () => {
  const raw = `">${markup('website')}https://example.com/shop`;
  const result = await runFinder([retailer({ website: raw })]);
  assert.equal(result.bootError, null, result.bootError);
  assert.ok(!result.xss.includes('website'), result.listHtml + result.popup);
  assert.equal(result.listHtml.includes('data-xss="website"'), false, result.listHtml);
  assert.equal(result.popup.includes('data-xss="website"'), false, result.popup);
  for (const href of result.hrefs) {
    if (!href) continue;
    const url = new URL(href, 'https://shop.example');
    assert.ok(
      url.protocol === 'http:' || url.protocol === 'https:',
      `rejected scheme was used: ${href}`
    );
  }
});

test('a javascript website URL is not used as a link', async () => {
  const raw = 'javascript:window.__xss.push("website-url")';
  const result = await runFinder([retailer({ website: raw })]);
  assert.equal(result.bootError, null, result.bootError);
  for (const href of result.hrefs) {
    if (!href) continue;
    const url = new URL(href, 'https://shop.example');
    assert.notEqual(url.protocol, 'javascript:', href);
  }
  assert.ok(
    !result.hrefs.includes(raw),
    `javascript URL was written into a link: ${result.hrefs.join(' | ')}`
  );
});
