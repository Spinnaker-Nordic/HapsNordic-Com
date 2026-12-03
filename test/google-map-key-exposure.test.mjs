import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

// Public format of a Google Maps Platform key string. This is not a credential.
const MAPS_KEY = /^AIza[A-Za-z0-9_-]{35}$/;
const MAPS_KEY_IN_TEXT = /AIza[A-Za-z0-9_-]{35}/;
const SETTING_ID = 'google_map_key';
const SETTING_TOKEN = '{{settings.google_map_key}}';

function read(rel) {
  return readFileSync(path.join(root, rel), 'utf8');
}

function schemaSetting(id) {
  const schema = JSON.parse(read('src/config/settings_schema.json'));
  for (const group of schema) {
    for (const setting of group.settings ?? []) {
      if (setting.id === id) return setting;
    }
  }
  return undefined;
}

function savedCurrent(id) {
  const data = JSON.parse(read('src/config/settings_data.json'));
  return data.current?.[id];
}

function isMapsCredential(value) {
  return typeof value === 'string' && MAPS_KEY.test(value);
}

function walk(dir, acc = []) {
  for (const name of readdirSync(dir)) {
    const full = path.join(dir, name);
    if (statSync(full).isDirectory()) walk(full, acc);
    else acc.push(full);
  }
  return acc;
}

function mapsKeyParameter(settingValue) {
  const snippet = read('src/snippets/store-locator-map.liquid');
  assert.equal(
    snippet.includes(SETTING_TOKEN),
    true,
    'store-locator-map.liquid must place settings.google_map_key in the Maps script URL'
  );
  const rendered = snippet.split(SETTING_TOKEN).join(settingValue);
  const match = rendered.match(/maps\/api\/js\?key=([^&"'\s]*)/);
  assert.equal(match !== null, true, 'map snippet must build a Maps JavaScript URL with a key parameter');
  return match[1];
}

test('schema default for google_map_key is blank', () => {
  const setting = schemaSetting(SETTING_ID);
  assert.equal(setting !== undefined, true, 'google_map_key setting must remain so each store can supply its own key');
  const raw = Object.prototype.hasOwnProperty.call(setting, 'default') ? setting.default : '';
  const value = raw == null ? '' : raw;
  assert.equal(typeof value, 'string', 'google_map_key default must be a string when present');
  const param = mapsKeyParameter(value);
  assert.equal(
    value.length === 0 && param.length === 0 && !isMapsCredential(value) && !isMapsCredential(param),
    true,
    `google_map_key schema default must be empty so a reader of the theme source cannot copy it into a Maps script URL (defaultLength=${value.length}, urlKeyLength=${param.length})`
  );
});

test('theme source does not contain a Maps API key literal', () => {
  const hits = [];
  for (const dir of ['src', 'resources']) {
    for (const file of walk(path.join(root, dir))) {
      const lines = readFileSync(file, 'utf8').split('\n');
      lines.forEach((line, index) => {
        const found = line.match(MAPS_KEY_IN_TEXT);
        if (found) {
          hits.push(`${path.relative(root, file)}:${index + 1} length=${found[0].length}`);
        }
      });
    }
  }
  assert.deepEqual(hits, [], `Maps API key literals must not be committed (${hits.join(', ')})`);
});

test('saved theme setting does not place a credential in the map snippet', () => {
  const saved = savedCurrent(SETTING_ID);
  assert.equal(typeof saved, 'string', 'settings_data current.google_map_key must be a string');
  const param = mapsKeyParameter(saved);
  assert.equal(param === saved, true, 'the map snippet must copy the saved setting into the key parameter and nothing else');
  assert.equal(
    isMapsCredential(saved) || isMapsCredential(param),
    false,
    `the published settings value must not be a Maps credential (savedLength=${saved.length}, urlKeyLength=${param.length})`
  );
});

test('store locator section renders the map snippet that loads Maps', () => {
  const section = read('src/sections/store-locator.liquid');
  assert.match(section, /\{%\s*render\s+'store-locator-map'\s*%\}/);
});
