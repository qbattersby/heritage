// Development only. This reads the fictional preview fixture from the full checkout.
// The server never imports the preview or connects to a running application.
import { writeFileSync } from 'node:fs';
import { validate } from './schema.mjs';

export async function projectedDemo() {
  const { makeTree } = await import('../tests/preview/meadow.cjs');
  const { id, name, persons, unions, sources } = makeTree(false);
  if (id !== 'sample' || name !== 'Meadow Family' || persons.length !== 28)
    throw Error('Review the fictional working tree before updating the demo.');

  // Only name and evidence fields in the snapshot contract cross this boundary.
  // Never spread a person, union, event, source or citation from the preview.
  const project = owner => row => row.events.map(event => ({
    id: event.id, [owner]: row.id, type: event.type,
    dateValue: event.dateValue ?? undefined, place: event.place ?? undefined,
    citations: event.citations.map(({ source, page, quality }) => ({
      sourceId: source.id, page: page ?? undefined, quality: quality ?? undefined,
    })),
  }));
  return validate({
    format: 'heirloom-research/v1',
    tree: { id, name, asOf: '2026-12-01' },
    persons: persons.map(({ id, firstName, lastName, birthName, nickname }) => ({
      id, firstName: firstName ?? undefined, lastName: lastName ?? undefined,
      birthName: birthName ?? undefined, nickname: nickname ?? undefined,
    })),
    unions: unions.map(({ id, partners, children }) => ({
      id, partnerIds: partners, children: children.map(({ personId, pedigree }) => ({ personId, pedigree })),
    })),
    events: [...persons.flatMap(project('personId')), ...unions.flatMap(project('unionId'))],
    sources: sources.map(({ id, title }) => ({ id, title })),
  });
}

if (import.meta.main) {
  const data = await projectedDemo();
  writeFileSync(new URL('./meadow-family.json', import.meta.url), JSON.stringify(data, null, 2) + '\n');
}
