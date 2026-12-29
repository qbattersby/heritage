// Heritage Family. AGPL-3.0-only. Check only the bundled public catalogue.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { inflateSync } from 'node:zlib';
import { resolvePlaces } from './places/geography.ts';
import { id } from './schema.mjs';

const atlas = JSON.parse(inflateSync(readFileSync(new URL('./places/gazetteer.bin', import.meta.url))));

test('Every public identity has one label and point and fits the MCP placeId input', () => {
  const identities = new Map();
  const keys = new Set();
  for (const [code, , towns] of atlas[3]) {
    for (const line of towns.split('\n')) {
      if (!line) continue;
      const [key, x, y, placeId, label] = line.split('\t');
      assert.ok(key && label && id.safeParse(placeId).success, placeId);
      assert.ok(x && y && Number.isFinite(Number(x)) && Number.isFinite(Number(y)), placeId);
      const point = [code, x, y, label].join('\t');
      if (identities.has(placeId)) assert.equal(identities.get(placeId), point, placeId);
      else identities.set(placeId, point);
      const variant = placeId + '/' + key;
      assert(!keys.has(variant), 'Duplicate lookup key for ' + placeId);
      keys.add(variant);
    }
  }
  assert(identities.size > 0);
  for (const code of Object.keys(atlas[4])) {
    const placeId = 'area_' + code.replaceAll('.', '_');
    assert(id.safeParse(placeId).success && !identities.has(placeId), placeId);
    identities.set(placeId, code);
  }
});

test('A disambiguated alias keeps the same display label even when the other lookup key is unique', () => {
  const first = resolvePlaces(['Fuerth, Bavaria, Germany'], atlas)[0];
  const second = resolvePlaces(['Fürth, Regierungsbezirk Mittelfranken, Bavaria, Germany'], atlas)[0];
  assert.equal(first.kind, 'locality');
  assert.equal(second.id, first.id);
  assert.equal(second.label, first.label);
  assert.deepEqual(second.match, first.match);
});
