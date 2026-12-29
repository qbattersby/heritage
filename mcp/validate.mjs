// Offline preflight. No transport, host settings or model are involved.
import { load, SnapshotError } from './schema.mjs';

try {
  const { persons, unions, events, sources } = load(process.argv.slice(2));
  console.log(JSON.stringify({
    valid: true, people: persons.length, familyGroups: unions.length,
    events: events.length, sources: sources.length,
    citations: events.reduce((count, row) => count + row.citations.length, 0),
  }));
} catch (error) {
  if (error instanceof SnapshotError) console.error(error.message);
  else if (error instanceof SyntaxError) console.error('Malformed JSON.');
  else console.error('Use --demo or --snapshot with an absolute path to a regular UTF-8 JSON file up to 32 MiB.');
  process.exitCode = 1;
}
