import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { applyWash } from '../src/engine/fabric-detail.ts';
import { createServer } from 'vite';
import { fileURLToPath } from 'node:url';

// apparel.ts uses extensionless imports and import.meta.env, so load it through Vite's SSR loader.
const root = fileURLToPath(new URL('..', import.meta.url));
const server = await createServer({ root, configFile: false, appType: 'custom', logLevel: 'silent', server: { middlewareMode: true, hmr: false, watch: null }, optimizeDeps: { noDiscovery: true } });
const { defaultGarmentParams, generateGarmentPlan, getPrintPanels } = await server.ssrLoadModule('/src/engine/apparel.ts');
const { hasImageAdjust, sanitizeArtwork } = await server.ssrLoadModule('/src/engine/artwork.ts');
await server.close();

test('the T-shirt rib collar is a front and a back half, each a printable panel centred on x = 0', () => {
  const params = { ...defaultGarmentParams('tshirt'), fit: 'oversized' };
  const panels = getPrintPanels(params);
  const ids = panels.map((p) => p.id);
  assert.deepEqual(ids, ['front', 'back', 'sleeveL', 'sleeveR', 'neckF', 'neckB']);
  for (const id of ['neckF', 'neckB']) {
    const panel = panels.find((p) => p.id === id);
    assert.ok(panel.bounds.minX < 0 && panel.bounds.maxX > 0, `${id} is centred on its own x = 0`);
    assert.ok(panel.bounds.maxX - panel.bounds.minX > 150, `${id} spans half the neckline`);
    assert.ok(panel.presets.some((pr) => pr.id === 'collar'));
  }
  const names = generateGarmentPlan(params).pieces.map((p) => p.name);
  assert.ok(names.includes('Lemovka výstrihu – predná') && names.includes('Lemovka výstrihu – zadná'));
  // hoodies keep their sewn-in hood rim: no collar prints there
  assert.ok(!getPrintPanels(defaultGarmentParams('hoodie')).some((p) => p.id === 'neckF' || p.id === 'neckB'));
});

test('artwork keeps mirror and image adjustments and drops invalid values', () => {
  const [layer] = sanitizeArtwork([{ kind: 'image', src: '/objects/a', mirror: true, invert: true, halftone: true, hue: 400, saturation: 9, fill: '#abcdef' }]);
  assert.equal(layer.mirror, true);
  assert.equal(layer.invert, true);
  assert.equal(layer.halftone, true);
  assert.equal(layer.hue, 180);
  assert.equal(layer.saturation, 2);
  assert.equal(layer.fill, '#abcdef');
  assert.ok(hasImageAdjust(layer));
  const [plain] = sanitizeArtwork([{ kind: 'image', src: '/objects/a', fill: 'red', hue: 0, saturation: 1 }]);
  assert.equal(plain.fill, undefined);
  assert.equal(plain.hue, undefined);
  assert.ok(!hasImageAdjust(plain));
  const [text] = sanitizeArtwork([{ kind: 'text', text: 'XII', mirror: true, invert: true }]);
  assert.equal(text.mirror, true);
  assert.equal(text.invert, undefined);
});

test('washed fabric keeps its mean colour while faded patches can lighten past it', () => {
  const dark = () => new THREE.MeshPhysicalMaterial({ color: '#26262a' });
  const none = dark();
  const washed = dark();
  applyWash(washed, 0.8);
  assert.ok(washed.map, 'a mottled albedo map is attached');
  assert.ok(washed.color.r > none.color.r, 'base colour is lifted to compensate for the darker map');
  const pixels = washed.map.image.data;
  let min = 255, max = 0, sum = 0, count = 0;
  for (let i = 0; i < pixels.length; i += 4 * 13) { min = Math.min(min, pixels[i]); max = Math.max(max, pixels[i]); sum += (pixels[i] / 255) ** 2.2; count++; }
  assert.ok(max - min > 60, 'patches have visible contrast');
  const mean = (sum / count) * washed.color.r / none.color.r;
  assert.ok(Math.abs(mean - 1) < 0.2, `mean colour stays within 20% (got ${mean.toFixed(2)})`);
  const clean = dark();
  applyWash(clean, 0);
  assert.equal(clean.map, null, 'zero wash changes nothing');
});
