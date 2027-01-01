// A complete round trip through a fresh child process with fictional data only.
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/client';
import { StdioClientTransport } from '@modelcontextprotocol/client/stdio';

const client = new Client({ name: 'heritage-walkthrough', version: '1.0.0' });
const transport = new StdioClientTransport({
  command: process.execPath,
  args: [fileURLToPath(new URL('./server.mjs', import.meta.url)), '--demo'],
});

async function ask(name, args = {}) {
  const response = await client.callTool({ name, arguments: args });
  if (response.isError) throw Error(response.content[0].text);
  return response.structuredContent;
}

try {
  await client.connect(transport);
  const info = await ask('tree_summary');
  console.log(info.tree.name + ' · fictional practice tree · ' + info.people + ' people');
  console.log('\n1. Which August Reed was Émilie Porter’s partner?');
  const results = await ask('search_people', { query: 'August Reed' });
  for (const match of results.items) {
    console.log('   ' + match.name + ', born ' + match.birth + ' · partner ' + match.partnerExample.name);
  }
  const august = results.items.find(row => row.partnerExample.name === 'Émilie Porter');
  console.log('\n2. What supports his date of birth?');
  const births = await ask('find_events', { personId: august.id, type: 'BIRTH' });
  const { event, items } = await ask('get_event', { eventId: births.items[0].id });
  console.log('   ' + event.dateValue + ' · ' + event.place);
  console.log('   ' + items[0].source.title + ', ' + items[0].page);

  console.log('\n3. How is Arlo Reed connected to him?');
  const [arlo] = (await ask('search_people', { query: 'Arlo Reed' })).items;
  const path = await ask('trace_connection', { fromId: arlo.id, toId: august.id });
  for (const { via, person } of path.items) {
    const step = via ? via[0].toUpperCase() + via.slice(1) : 'Start';
    console.log('   ' + step.padEnd(6) + ' · ' + person.name + ' (' + person.birth + ')');
  }

  console.log('\n4. Which births need a source for Arlo and two generations of ancestors?');
  let offset = 0;
  do {
    const gaps = await ask('research_gaps', { personId: arlo.id, generations: 2, offset });
    for (const { event } of gaps.items) {
      if (event.type === 'BIRTH') console.log('   ' + event.person.name + ' · ' + event.dateValue + ' · ' + event.place);
    }
    offset = gaps.nextOffset;
  } while (offset !== null);

  console.log('\n5. Which events in Montréal cite the Meadow register?');
  const catalogue = await ask('list_places', { query: 'Montreal' });
  const town = catalogue.items.find(row => row.place === 'Montréal, Québec, Canada');
  const evidence = await ask('find_events', { placeId: town.placeId, sourceTitle: 'Meadow register' });
  for (const record of evidence.items) {
    const proof = await ask('get_event', { eventId: record.id });
    const citation = proof.items.find(row => row.source.title === 'Meadow register');
    console.log('   ' + record.type + ' · ' + record.dateValue + ' · ' + record.place + ' · ' + citation.page);
  }
} finally {
  await client.close();
}
