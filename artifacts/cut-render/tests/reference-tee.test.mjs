import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createServer } from 'vite';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const server = await createServer({ root, configFile: false, appType: 'custom', logLevel: 'silent', server: { middlewareMode: true, hmr: false, watch: null }, optimizeDeps: { noDiscovery: true } });
const { parseReferenceTee, REFERENCE_PANELS } = await server.ssrLoadModule('/src/engine/reference-tee.ts');
const { generateGarmentPlan, defaultGarmentParams, getPrintPanels } = await server.ssrLoadModule('/src/engine/apparel.ts');
await server.close();

const load = (file) => {
  const buf = readFileSync(new URL(`../public/models/${file}`, import.meta.url));
  return parseReferenceTee(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength));
};

for (const [file, lastPanel] of [['reference-tee.bin', 6], ['reference-sweatshirt.bin', 6], ['reference-hoodie.bin', 4]]) {
  test(`${file} parses with every panel populated`, () => {
    const model = load(file);
    assert.ok(model.count > 1000);
    assert.equal(model.position.length, model.count * 3);
    let top = 0;
    for (const i of model.index) if (i > top) top = i;
    assert.ok(top < model.count);
    const used = new Set(model.panel);
    for (let i = 1; i <= lastPanel; i++) assert.ok(used.has(i), `panel ${REFERENCE_PANELS[i]} missing`);
    for (const v of model.py) assert.ok(Number.isFinite(v), 'print frame must be finite');
  });
}

test('sweatshirt has a cut plan and print panels without hood or pocket', () => {
  const params = defaultGarmentParams('sweatshirt');
  const plan = generateGarmentPlan(params);
  const names = plan.pieces.map((p) => p.name).join('|');
  assert.ok(!/Kapucňa|Vrecko/i.test(names), names);
  assert.ok(plan.pieces.length >= 5);
  const ids = getPrintPanels(params).map((p) => p.id);
  for (const id of ['front', 'back', 'sleeveL', 'sleeveR', 'neckF', 'neckB']) assert.ok(ids.includes(id), id);
});

test('zip hoodie keeps the hood, pocket and zipper pieces; pullover hoodie shares the cut', () => {
  const zip = generateGarmentPlan(defaultGarmentParams('zipHoodie'));
  const names = zip.pieces.map((p) => p.name).join('|');
  assert.match(names, /Kapucňa/);
  assert.match(names, /vrecko/i);
  assert.match(names, /zips/i);
  const pull = generateGarmentPlan(defaultGarmentParams('hoodie'));
  assert.equal(pull.pieces.length, zip.pieces.length);
  const ids = getPrintPanels(defaultGarmentParams('zipHoodie')).map((p) => p.id);
  for (const id of ['front', 'back', 'sleeveL', 'sleeveR']) assert.ok(ids.includes(id), id);
});
