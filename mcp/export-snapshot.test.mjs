// Heritage Family. AGPL-3.0-only.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { exportSnapshot, isLikelyLiving, writeSnapshotFile } from './export-snapshot.mjs';
import { validate } from './schema.mjs';

function makeDbDump() {
  return {
    tree_id: 'tree-main',
    trees: [{ id: 'tree-main', name: 'Test Family' }],
    tables: {
      Person: [
        // 1. Historical ancestor with ONLY a 1785 BAPTISM (no BIRTH, no DEATH) -> MUST be preserved!
        {
          id: 'p-baptism-1785', treeId: 'tree-main', firstName: 'Thomas', lastName: 'Alder',
          notes: 'SECRET RESEARCH NOTE', address: '123 Lane', email: 'x@y.test', phone: '555-0100',
        },
        // 2. Historical ancestor with ONLY a union MARRIAGE in 1842 -> MUST be preserved!
        { id: 'p-marriage-1842', treeId: 'tree-main', firstName: 'Mary', lastName: '' }, // empty lastName
        // 3. Historical ancestor with ONLY 1881 RESIDENCE / CENSUS -> MUST be preserved!
        { id: 'p-census-1881', treeId: 'tree-main', firstName: 'Arthur', lastName: 'Alder' },
        // 4. Deceased via BURIAL in 1998 (born 1935) -> MUST be preserved!
        { id: 'p-burial-1998', treeId: 'tree-main', firstName: 'Clara', lastName: 'Alder' },
        // 5. Living person born 1985 (no death) -> MUST be redacted!
        {
          id: 'p-living-1985', treeId: 'tree-main', firstName: 'Jordan', lastName: 'Alder',
          nickname: 'Jordy', email: 'jordan@example.test',
        },
        // 6. Person with no events at all -> conservatively redacted!
        { id: 'p-no-events', treeId: 'tree-main', firstName: 'Sam', lastName: 'Alder' },
        // 7. Explicit isLiving: true overrides pre-1926 event
        { id: 'p-explicit-living', treeId: 'tree-main', firstName: 'Pat', lastName: 'Flag', isLiving: true },
        // 8. Explicit isLiving: false overrides lack of death
        { id: 'p-explicit-deceased', treeId: 'tree-main', firstName: 'Robin', lastName: 'Flag', isLiving: false },
      ],
      Union: [
        { id: 'u-hist', treeId: 'tree-main' },
        { id: 'u-living', treeId: 'tree-main' },
        { id: 'u-mixed', treeId: 'tree-main' },
      ],
      UnionPartner: [
        { unionId: 'u-hist', personId: 'p-baptism-1785' },
        { unionId: 'u-hist', personId: 'p-marriage-1842' },
        { unionId: 'u-living', personId: 'p-living-1985' },
        { unionId: 'u-living', personId: 'p-no-events' },
        { unionId: 'u-mixed', personId: 'p-burial-1998' },
        { unionId: 'u-mixed', personId: 'p-living-1985' },
      ],
      ChildInUnion: [
        { unionId: 'u-hist', personId: 'p-census-1881', pedigree: 'BIRTH' },
        { unionId: 'u-mixed', personId: 'p-living-1985', pedigree: 'BIRTH' },
      ],
      Event: [
        {
          id: 'ev-bap', type: 'BAPTISM', personId: 'p-baptism-1785',
          dateValue: '12 May 1785', dateSort: '1785-05-12', place: 'Cork, Ireland',
          notes: 'Strip me',
        },
        {
          id: 'ev-mar', type: 'MARRIAGE', unionId: 'u-hist',
          dateValue: '4 June 1842', place: 'Dublin, Ireland',
        },
        {
          id: 'ev-cen', type: 'CENSUS', personId: 'p-census-1881',
          dateValue: '1881', place: 'Ontario, Canada',
        },
        {
          id: 'ev-bur-birth', type: 'BIRTH', personId: 'p-burial-1998',
          dateValue: '1935', place: 'Toronto',
        },
        {
          id: 'ev-bur', type: 'BURIAL', personId: 'p-burial-1998',
          dateValue: '1998', place: 'Toronto',
        },
        {
          id: 'ev-living-birth', type: 'BIRTH', personId: 'p-living-1985',
          dateValue: '1985-07-04', place: 'Private Home Address',
        },
        {
          id: 'ev-living-mar', type: 'MARRIAGE', unionId: 'u-living',
          dateValue: '2012', place: 'Private Venue',
        },
        {
          id: 'ev-mixed-mar', type: 'MARRIAGE', unionId: 'u-mixed',
          dateValue: '1990', place: 'Mixed Venue',
        },
        {
          id: 'ev-flag-old', type: 'RESIDENCE', personId: 'p-explicit-living',
          dateValue: '1900', place: 'Old Town',
        },
        {
          id: 'ev-flag-recent', type: 'BIRTH', personId: 'p-explicit-deceased',
          dateValue: '1980', place: 'Known Deceased Town',
        },
      ],
      Source: [
        { id: 'src-long', treeId: 'tree-main', title: 'S'.repeat(500) },
        { id: 'src-living-only', treeId: 'tree-main', title: 'Jordan Private Birth Certificate' },
      ],
      Citation: [
        // 500-char page locator on historical baptism
        { id: 'cit-1', eventId: 'ev-bap', sourceId: 'src-long', page: 'P'.repeat(500), quality: 3 },
        // Citation on living event — source should be pruned when living events are stripped
        { id: 'cit-living', eventId: 'ev-living-birth', sourceId: 'src-living-only', page: 'Cert 123', quality: 3 },
      ],
      Media: [{ id: 'm-1', filename: 'private.jpg' }],
      DNA: [{ id: 'dna-1', kit: 'SECRET' }],
    },
  };
}

test('preserves pre-1926 BAPTISM/MARRIAGE/CENSUS ancestors and omits living people & sensitive fields', () => {
  const { snapshot, stats, warnings } = exportSnapshot(makeDbDump(), {
    livingPolicy: 'omit',
    currentYear: 2026,
    asOf: '2026-12-30',
  });

  // Validated by official MCP schema
  const validated = validate(snapshot);
  assert.equal(validated.format, 'heritage-research/v1');

  const ids = new Set(validated.persons.map(p => p.id));
  // Preserved historical/deceased
  assert.ok(ids.has('p-baptism-1785'), '1785 BAPTISM ancestor must be preserved');
  assert.ok(ids.has('p-marriage-1842'), '1842 MARRIAGE ancestor must be preserved');
  assert.ok(ids.has('p-census-1881'), '1881 CENSUS ancestor must be preserved');
  assert.ok(ids.has('p-burial-1998'), '1998 BURIAL ancestor must be preserved');
  assert.ok(ids.has('p-explicit-deceased'), 'explicit isLiving=false must be preserved');

  // Redacted living
  assert.ok(!ids.has('p-living-1985'), '1985 birth without death must be omitted');
  assert.ok(!ids.has('p-no-events'), 'no-event person must be conservatively omitted');
  assert.ok(!ids.has('p-explicit-living'), 'explicit isLiving=true must be omitted');
  assert.equal(stats.livingDetected, 3);

  // Empty lastName omitted cleanly
  const mary = validated.persons.find(p => p.id === 'p-marriage-1842');
  assert.equal(mary.firstName, 'Mary');
  assert.equal('lastName' in mary, false);

  // Sensitive fields stripped
  const rawJson = JSON.stringify(validated);
  assert.ok(!rawJson.includes('SECRET RESEARCH NOTE'));
  assert.ok(!rawJson.includes('jordan@example.test'));
  assert.ok(!rawJson.includes('Private Home Address'));
  assert.ok(!rawJson.includes('Mixed Venue'), 'union event with living partner must be stripped');
  assert.ok(!rawJson.includes('Jordan Private Birth Certificate'), 'living-only source must be pruned');
  assert.ok(!rawJson.includes('private.jpg'));
  assert.ok(!rawJson.includes('dna-1'));

  // 500-char page and 500-char title preserved intact without warnings
  const bap = validated.events.find(e => e.id === 'ev-bap');
  assert.equal(bap.citations[0].page.length, 500);
  const src = validated.sources.find(s => s.id === 'src-long');
  assert.equal(src.title.length, 500);
  assert.equal(warnings.length, 0);

  // CENSUS mapped cleanly to RESIDENCE
  const cen = validated.events.find(e => e.id === 'ev-cen');
  assert.equal(cen.type, 'RESIDENCE');
});

test('pseudonymize policy retains living graph nodes without leaking names or events', () => {
  const { snapshot } = exportSnapshot(makeDbDump(), {
    livingPolicy: 'pseudonymize',
    currentYear: 2026,
    asOf: '2026-12-30',
  });
  const validated = validate(snapshot);
  const livingNode = validated.persons.find(p => p.id === 'p-living-1985');
  assert.ok(livingNode);
  assert.equal(livingNode.firstName, 'Living');
  assert.match(livingNode.lastName, /^Person \d+$/);
  assert.equal('nickname' in livingNode, false);

  const rawJson = JSON.stringify(validated);
  assert.ok(!rawJson.includes('Jordan'));
  assert.ok(!rawJson.includes('Jordy'));
  assert.ok(!rawJson.includes('Private Home Address'));
  assert.ok(!rawJson.includes('Private Venue'));
  assert.ok(!rawJson.includes('Mixed Venue'));
});

test('handles 277-citation events without truncation and warns only above 1024 / 512 caps', () => {
  const citations = Array.from({ length: 277 }, (_, i) => ({
    id: `c-${i}`,
    eventId: 'ev-many',
    sourceId: 'src-1',
    page: `Entry ${i + 1}`,
    quality: i % 4,
  }));
  const raw = {
    tree: { id: 'tree-big', name: 'Big Citations' },
    persons: [{ id: 'p1', firstName: 'Jane', lastName: 'Doe' }],
    unions: [],
    events: [
      { id: 'ev-death', type: 'DEATH', personId: 'p1', dateValue: '1900', citations: [] },
      { id: 'ev-many', type: 'OTHER', personId: 'p1', dateValue: '1899', citations },
    ],
    sources: [{ id: 'src-1', title: 'Register Volume' }],
  };
  const { snapshot, warnings } = exportSnapshot(raw, { currentYear: 2026, asOf: '2026-12-30' });
  const validated = validate(snapshot);
  assert.equal(validated.events.find(e => e.id === 'ev-many').citations.length, 277);
  assert.equal(warnings.length, 0);

  // Overflow beyond 512 chars triggers truncation + warning and still validates
  raw.sources[0].title = 'X'.repeat(600);
  const over = exportSnapshot(raw, { currentYear: 2026, asOf: '2026-12-30' });
  const validatedOver = validate(over.snapshot);
  assert.equal(validatedOver.sources[0].title.length, 512);
  assert.ok(over.warnings.some(w => w.includes('Truncated source src-1 title')));
});

test('isLikelyLiving treats CHRISTENING and pre-1926 events as historical', () => {
  assert.equal(isLikelyLiving({ id: 'a' }, [{ type: 'CHRISTENING', dateValue: '1802' }], [], 1926), false);
  assert.equal(isLikelyLiving({ id: 'b' }, [{ type: 'BIRTH', dateValue: '1950' }], [], 1926), true);
  assert.equal(isLikelyLiving({ id: 'c' }, [{ type: 'BIRTH', dateValue: '1950' }, { type: 'CREMATION' }], [], 1926), false);
});

test('writeSnapshotFile writes mode 0600 and passes validate.mjs CLI end-to-end', () => {
  const dir = mkdtempSync(join(tmpdir(), 'heritage-export-test-'));
  try {
    const outPath = join(dir, 'out.json');
    const { snapshot } = exportSnapshot(makeDbDump(), { currentYear: 2026, asOf: '2026-12-30' });
    writeSnapshotFile(outPath, snapshot);
    const mode = statSync(outPath).mode & 0o777;
    assert.equal(mode, 0o600);

    const validateScript = new URL('./validate.mjs', import.meta.url).pathname;
    const stdout = execFileSync(process.execPath, [validateScript, '--snapshot', outPath], { encoding: 'utf8' });
    const result = JSON.parse(stdout);
    assert.equal(result.valid, true);
    assert.equal(result.people, 5);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
