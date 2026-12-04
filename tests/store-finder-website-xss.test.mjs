import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  MARKER,
  activateWebsiteLinks,
  assertWebsiteLinksAreHttp,
  bundleEntry,
  javascriptWebsite,
  launchChrome,
  openHtml,
  readWebsiteLinks,
} from './support/browser.mjs';
import { renderStoreLocator, renderStorePicker } from './support/theme-liquid.mjs';

const mapsMock = `
  window.__popups = [];
  window.__markers = [];
  window.google = {
    maps: {
      event: { addListener() {} },
      importLibrary(name) {
        if (name === 'maps') {
          return Promise.resolve({
            Map: class {
              constructor() {}
              getBounds() {
                return { contains() { return true; } };
              }
            },
            InfoWindow: class {
              close() {}
              setContent(html) { window.__popups.push(String(html)); }
              open() {}
            },
          });
        }
        return Promise.resolve({
          AdvancedMarkerElement: class {
            constructor() {}
            addListener(_type, callback) {
              window.__markers.push(callback);
            }
          },
          PinElement: class {},
        });
      },
    },
  };
  window.Shopify = { locale: 'en', country: 'DK', routes: { root: '/' } };
  window.theme = {
    strings: {
      storeFinder: {
        storesCount: '{{ count }} stores',
        storeCount: '{{ count }} store',
        noStoresFound: 'No stores found',
      },
    },
    icons: { locationPin: '<svg></svg>', arrowFromSquare: '<svg></svg>' },
  };
`;

async function assertInactive(page) {
  const links = await readWebsiteLinks(page);
  const ran = await activateWebsiteLinks(page);
  const html = links.map((link) => link.outer).join('\n');
  assert.equal(ran, null);
  assertWebsiteLinksAreHttp(assert, links, html);
}

test('server-rendered store list does not run a javascript website url', async (t) => {
  const browser = await launchChrome();
  t.after(() => browser.close());
  const html = await renderStoreLocator(javascriptWebsite());
  const page = await openHtml(browser, html);
  await assertInactive(page);
});

test('server-rendered store list drops data and mailto website urls', async (t) => {
  const browser = await launchChrome();
  t.after(() => browser.close());
  for (const website of [`data:text/html,${MARKER}`, 'mailto:shop@example.com']) {
    const html = await renderStoreLocator(website);
    const page = await openHtml(browser, html);
    await assertInactive(page);
    await page.close();
  }
});

test('rebuilt store list does not run a javascript website url', async (t) => {
  const browser = await launchChrome();
  t.after(() => browser.close());
  const html = await renderStoreLocator(javascriptWebsite());
  const bundle = await bundleEntry('tests/entries/store-locator-entry.ts');
  const page = await openHtml(browser, html);
  await page.addScriptTag({ content: mapsMock });
  await page.addScriptTag({ content: bundle });
  await page.evaluate(async () => {
    const section = document.querySelector('[data-component="store-locator"]');
    await window.runStoreLocator(section);
    const country = document.querySelector('[data-country]');
    country.value = 'DK';
    country.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await assertInactive(page);
});

test('map popup does not run a javascript website url', async (t) => {
  const browser = await launchChrome();
  t.after(() => browser.close());
  const html = await renderStoreLocator(javascriptWebsite());
  const bundle = await bundleEntry('tests/entries/store-locator-entry.ts');
  const page = await openHtml(browser, html);
  await page.addScriptTag({ content: mapsMock });
  await page.addScriptTag({ content: bundle });
  const popupHtml = await page.evaluate(async () => {
    const section = document.querySelector('[data-component="store-locator"]');
    await window.runStoreLocator(section);
    await new Promise((resolve) => setTimeout(resolve, 50));
    for (const openPopup of window.__markers) {
      openPopup({ domEvent: { target: null }, latLng: null });
    }
    return window.__popups.join('\n');
  });
  const popup = await openHtml(browser, `<div id="popup">${popupHtml}</div>`);
  await assertInactive(popup);
});

test('shop switcher does not run a javascript store url', async (t) => {
  const browser = await launchChrome();
  t.after(() => browser.close());
  const bundle = await bundleEntry('tests/entries/shop-switcher-entry.ts');
  const stores = [
    { name: 'Denmark', currency: 'DKK', country_code: 'DK', url: 'https://dk.example', primary: false },
    {
      name: 'Sweden',
      currency: 'SEK',
      country_code: 'SE',
      url: `javascript:document.documentElement.setAttribute('data-store-xss','${MARKER}')`,
      primary: false,
    },
  ];
  const page = await openHtml(
    browser,
    `<section data-component="shop-switcher">
      <button data-load="store-picker" type="button"></button>
      <ul><li data-current></li><li data-suggestion></li></ul>
      <script type="application/json" data-meta-stores>${JSON.stringify({ metaStores: stores })}</script>
    </section>`
  );
  await page.evaluate(() => {
    window.Shopify = { locale: 'en', country: 'DK', routes: { root: '/' } };
    window.fetch = async () => ({
      json: async () => ({ detected_values: { country: { handle: 'SE' } } }),
    });
  });
  await page.addScriptTag({ content: bundle });
  await page.evaluate(async () => {
    const section = document.querySelector('[data-component="shop-switcher"]');
    await window.runShopSwitcher(section);
  });
  await assertInactive(page);
});

test('store picker does not run a javascript store url', async (t) => {
  const browser = await launchChrome();
  t.after(() => browser.close());
  const html = await renderStorePicker(
    `javascript:document.documentElement.setAttribute('data-store-xss','${MARKER}')`
  );
  const page = await openHtml(browser, html);
  await assertInactive(page);
});

test('http and https retailer websites stay links', async (t) => {
  const browser = await launchChrome();
  t.after(() => browser.close());
  const website = 'https://retailer.example/shop';
  const html = await renderStoreLocator(website);
  const page = await openHtml(browser, html);
  const serverLinks = await readWebsiteLinks(page);
  assert.ok(serverLinks.some((link) => link.raw === website));

  const bundle = await bundleEntry('tests/entries/store-locator-entry.ts');
  await page.addScriptTag({ content: mapsMock });
  await page.addScriptTag({ content: bundle });
  await page.evaluate(async () => {
    const section = document.querySelector('[data-component="store-locator"]');
    await window.runStoreLocator(section);
    const country = document.querySelector('[data-country]');
    country.value = 'DK';
    country.dispatchEvent(new Event('input', { bubbles: true }));
  });
  const rebuilt = await readWebsiteLinks(page);
  assert.ok(rebuilt.some((link) => link.raw === website));
  const ran = await activateWebsiteLinks(page);
  assert.equal(ran, null);
});
