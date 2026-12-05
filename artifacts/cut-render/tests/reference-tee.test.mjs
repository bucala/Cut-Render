import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createServer } from 'vite';
import { fileURLToPath } from 'node:url';

test('reference tee asset parses with every panel populated', async () => {
  const root = fileURLToPath(new URL('..', import.meta.url));
  const vite = await createServer({ root, configFile: false, appType: 'custom', logLevel: 'silent', server: { middlewareMode: true, hmr: false, watch: null }, optimizeDeps: { noDiscovery: true } });
  try {
    const { parseReferenceTee, REFERENCE_PANELS } = await vite.ssrLoadModule('/src/engine/reference-tee.ts');
    const buf = readFileSync(new URL('../public/models/reference-tee.bin', import.meta.url));
    const tee = parseReferenceTee(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength));
    assert.ok(tee.count > 1000);
    assert.equal(tee.position.length, tee.count * 3);
    let top = 0; for (const i of tee.index) if (i > top) top = i;
    assert.ok(top < tee.count);
    const used = new Set(tee.panel);
    for (let i = 1; i < REFERENCE_PANELS.length; i++) assert.ok(used.has(i), `panel ${REFERENCE_PANELS[i]} missing`);
  } finally { await vite.close(); }
});
