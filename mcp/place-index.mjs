// Heritage Family. AGPL-3.0-only. Public-data credits in places/README.md.
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { inflateSync } from 'node:zlib';

// Only public geography is shared between revisions. Keep its decoding and
// the TypeScript resolver off the path for other research and editing tools.
let gazetteer;
function resolve(labels) {
  if (!labels.length) return [];
  const { resolvePlaces } = createRequire(import.meta.url)('./places/geography.ts');
  gazetteer ??= JSON.parse(inflateSync(readFileSync(new URL('./places/gazetteer.bin', import.meta.url)),
    { maxOutputLength: 128 * 1024 * 1024 }));
  return resolvePlaces(labels, gazetteer);
}

export function indexPlaces(events) {
  // Count each event once, including a marriage with multiple partners.
  const counts = new Map();
  let eventsWithoutPlace = 0;
  for (const { place } of events) {
    if (!place) eventsWithoutPlace++;
    else counts.set(place, (counts.get(place) ?? 0) + 1);
  }
  const labels = [...counts.keys()];
  const resolved = resolve(labels);
  const compare = new Intl.Collator('en').compare;
  const items = labels.map((place, i) => {
    const { id: placeId, label, kind, basis } = resolved[i];
    return { placeId, label, place, kind, basis, eventCount: counts.get(place) };
  }).sort((a, b) => compare(a.label, b.label) || compare(a.placeId, b.placeId) || compare(a.place, b.place));

  // A single place can have many variants. Keep responses bounded by
  // paging the original labels themselves, including within one place.
  const groups = new Map();
  const byPlace = new Map();
  for (const item of items) {
    const group = groups.get(item.placeId) ?? { items: [], events: [] };
    if (group.items.length && group.items[0].label !== item.label) throw Error('Conflicting place labels.');
    group.items.push(item);
    groups.set(item.placeId, group);
    byPlace.set(item.place, group);
  }
  // Preserve snapshot order across variants. An inventory can now visit all
  // groups without scanning the whole tree again for every find_events call.
  for (const event of events) if (event.place) byPlace.get(event.place).events.push(event);
  for (const group of groups.values()) {
    for (const item of group.items) {
      item.groupEventCount = group.events.length;
      item.groupLabelCount = group.items.length;
    }
  }
  const totals = { events: events.length, eventsWithoutPlace, recordedLabels: labels.length, placeGroups: groups.size };
  return { totals, items, groups };
}
