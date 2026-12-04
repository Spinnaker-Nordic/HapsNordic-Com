import { Liquid } from 'liquidjs';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

/**
 * Renders theme Liquid the way Shopify Liquid writes output.
 * Shopify/liquid 15a2e32 leaves the global filter unset (context.rb:40, context.rb:81-82)
 * and Variable#render_obj_to_output appends the string as-is (variable.rb:117-126).
 * liquidjs 10.21.1 does the same when outputEscape is unset: Output.render writes the
 * value through SimpleEmitter.stringify, which returns strings unchanged.
 */
export function themeLiquid() {
  const engine = new Liquid({
    strictFilters: true,
    root: [path.join(repoRoot, 'src/snippets')],
    extname: '.liquid',
  });

  const passthrough = (endName) => ({
    parse(tagToken, remainTokens) {
      this.templates = [];
      const stream = this.liquid.parser.parseStream(remainTokens);
      stream
        .on(`tag:${endName}`, () => stream.stop())
        .on('template', (tpl) => this.templates.push(tpl))
        .on('end', () => {
          throw new Error(`${tagToken.name} was not closed`);
        })
        .start();
    },
    *render(ctx, emitter) {
      yield this.liquid.renderer.renderTemplates(this.templates, ctx, emitter);
    },
  });

  engine.registerTag('paginate', passthrough('endpaginate'));
  engine.registerTag('schema', passthrough('endschema'));
  engine.registerFilter('t', (key) => String(key ?? ''));
  engine.registerFilter('where', (arr, prop, expected) => {
    if (!Array.isArray(arr)) return [];
    return arr.filter((item) => item && item[prop] === expected);
  });
  engine.registerFilter('uniq', (arr) => (Array.isArray(arr) ? arr : []));
  engine.registerFilter('image_url', () => '');
  engine.registerFilter('image_tag', () => '');
  engine.registerFilter('json', (value) => JSON.stringify(value));
  engine.registerFilter('append', (value, suffix) => `${value ?? ''}${suffix ?? ''}`);
  return engine;
}

export function retailer(website, countryCode = 'DK') {
  return {
    company: 'Example Retailer',
    address: '1 Main',
    zipcode: '1000',
    city: 'Copenhagen',
    country_code: countryCode,
    latitude: '55.67',
    longitude: '12.56',
    website,
  };
}

async function renderThemeFile(relativePath, scope) {
  const engine = themeLiquid();
  const source = fs.readFileSync(path.join(repoRoot, relativePath), 'utf8');
  return engine.parseAndRender(source, scope);
}

export async function renderStoreLocator(website, countryCode = 'DK') {
  return renderThemeFile('src/sections/store-locator.liquid', {
    section: {
      id: 'store-finder',
      settings: { heading: 'Stores', color_scheme: 'background-1' },
    },
    shop: { metaobjects: { 'horizon-retailer': { values: [retailer(website, countryCode)] } } },
    localization: {
      country: {
        iso_code: 'SE',
        toString() {
          return 'Sweden';
        },
      },
    },
    settings: { country_code: countryCode, google_map_key: 'test-map-key' },
  });
}

export async function renderStorePicker(url) {
  return renderThemeFile('src/snippets/store-picker.liquid', {
    shop: {
      metaobjects: {
        'horizon-store': {
          values: [
            {
              name: 'Example',
              currency: 'DKK',
              country_code: 'DK',
              url,
            },
          ],
        },
      },
    },
  });
}
