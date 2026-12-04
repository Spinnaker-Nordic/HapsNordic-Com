import puppeteer from 'puppeteer-core';
import * as esbuild from 'esbuild';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

export const MARKER = 'storeXssMarker';

export function javascriptWebsite(effect = 'click') {
  return (
    `javascript:document.documentElement.setAttribute('data-store-xss','${effect}')` +
    `" target="_self" onfocus="document.documentElement.setAttribute('data-store-xss','${MARKER}')`
  );
}

export async function launchChrome() {
  return puppeteer.launch({
    executablePath: process.env.CHROME_PATH || '/usr/bin/google-chrome',
    headless: true,
    args: ['--no-sandbox', '--disable-gpu', '--disable-dev-shm-usage'],
  });
}

export async function bundleEntry(entry) {
  const result = await esbuild.build({
    absWorkingDir: repoRoot,
    entryPoints: [path.join(repoRoot, entry)],
    bundle: true,
    format: 'iife',
    platform: 'browser',
    write: false,
    alias: {
      '@utils': path.join(repoRoot, 'resources/scripts/utils'),
    },
  });
  return result.outputFiles[0].text;
}

function serveHtml(html) {
  const server = http.createServer((req, res) => {
    res.setHeader('content-type', 'text/html; charset=utf-8');
    res.end(html);
  });
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      resolve({ server, url: `http://127.0.0.1:${port}/` });
    });
  });
}

export async function openHtml(browser, html) {
  const served = await serveHtml(html);
  const page = await browser.newPage();
  page.setDefaultTimeout(4000);
  page._storeFinderServer = served.server;
  const close = page.close.bind(page);
  page.close = async () => {
    served.server.close();
    return close();
  };
  await page.goto(served.url, { waitUntil: 'domcontentloaded' });
  return page;
}

export async function readWebsiteLinks(page) {
  return page.evaluate(() => {
    const anchors = [...document.querySelectorAll('a')].filter((anchor) => {
      const href = anchor.getAttribute('href') || '';
      return !href.includes('maps.google.com');
    });
    return anchors.map((anchor) => {
      const raw = anchor.getAttribute('href') || '';
      let protocol = 'unparseable';
      try {
        protocol = new URL(anchor.href).protocol;
      } catch {
        protocol = 'unparseable';
      }
      return { raw, protocol, outer: anchor.outerHTML };
    });
  });
}

export async function activateWebsiteLinks(page) {
  return page.evaluate(() => {
    document.documentElement.removeAttribute('data-store-xss');
    document.querySelectorAll('[hidden]').forEach((element) => {
      element.hidden = false;
    });
    const anchors = [...document.querySelectorAll('a')].filter((anchor) => {
      const href = anchor.getAttribute('href') || '';
      return !href.includes('maps.google.com');
    });
    for (const anchor of anchors) {
      anchor.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }));
      anchor.focus();
      anchor.click();
    }
    return document.documentElement.getAttribute('data-store-xss');
  });
}

export function assertWebsiteLinksAreHttp(assert, links, html) {
  assert.equal(html.includes(MARKER), false, html);
  for (const link of links) {
    assert.equal(link.outer.includes(MARKER), false, link.outer);
    assert.ok(
      link.protocol === 'http:' || link.protocol === 'https:',
      `website link used ${link.protocol}: ${link.raw}`
    );
    assert.equal(/[\s"'<>]/.test(link.raw), false, link.raw);
    assert.equal(link.raw.toLowerCase().includes('javascript:'), false, link.raw);
    assert.equal(link.raw.toLowerCase().startsWith('data:'), false, link.raw);
  }
}
