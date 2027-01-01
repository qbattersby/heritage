// Node 22.23+. The optional argument selects a candidate discovery module.
const assert = require('node:assert/strict');
const { test } = require('node:test');
const { resolve } = require('node:path');
const { starter, parseDirectory, recommend } = require(resolve(process.argv[2] ||
  __dirname + '/../../application/apps/heritage-app/src/components/tree2d/discovery.ts'));

const fact = (place, dateValue = '1891', type = 'BIRTH', cited = false) => ({ type, place, dateValue, cited });
const row = (source, url = 'https://archive.example.org/') => ({ source, url, language: ['English'] });
const titles = (facts, resources = starter) => recommend(resources, facts, false).map(m => m.resource.title).join('\n');

test('a starter collection is distinct, self-contained and ready without an import', () => {
  assert.ok(starter.length >= 24);
  assert.equal(new Set(starter.map(r => r.url)).size, starter.length);
  for (const r of starter) {
    assert.equal(new URL(r.url).protocol, 'https:');
    assert.ok(r.notes && r.kind && r.country && r.title && r.languages.length);
  }
  assert.match(titles([fact('Ontario, Canada', '1911', 'RESIDENCE')]), /Photographic records/);
  assert.match(titles([fact('Frankfurt, Germany')]), /Archion/);
  assert.match(titles([fact('Rotterdam, Netherlands')]), /WieWasWie/);
  assert.match(titles([fact('Ohio, USA', '1890', 'OCCUPATION')]), /Prints and photographs/);
});

test('country, regional and general groups retain provenance by collection', () => {
  const base = 'https://github.com/research/catalogue';
  const one = { ...row('Parish books'), references: [base + '/blob/main/public.md', base + '-other/r'] };
  const input = {
    metadata: { repositories: [{ url: base }, { url: 'https://github.com/research/cat' }] },
    general: [{ ...row('Finding aid'), references: ['https://archive.example.org/help'] }],
    regional_and_community: { Europe: [row('European maps')] },
    countries: { Germany: [one, { ...one, language: ['German'] }], Austria: [row('Austrian volumes')] },
  };
  const original = structuredClone(input);
  const result = parseDirectory(input);
  assert.deepEqual(input, original);
  assert.deepEqual(result.map(r => r.country).sort(), ['Austria', 'Europe', 'General', 'Germany']);
  const germany = result.find(r => r.country === 'Germany');
  assert.deepEqual(germany.credits, [base]);
  assert.deepEqual(germany.languages, ['English', 'German']);
  assert.equal(germany.kind, 'Church records');
  assert.deepEqual(result.find(r => r.country === 'General').credits, ['https://archive.example.org/help']);
});

test('malformed, excessive and unsafe imports cannot create a destination', () => {
  for (const invalid of [null, [], {}, { countries: [] }, { general: [] }, { countries: { Canada: {} } },
    { general: Array(5001).fill(row('A')) }, { general: [row('X'.repeat(201))] }]) {
    assert.throws(() => parseDirectory(invalid));
  }
  const urls = ['http://archive.org', 'data:text/html,hello', 'javascript:void(0)', '//example.org/',
    'https://example.org@intruder.example.org', 'https://localhost/', 'https://127.1/', 'https://[::1]/',
    'https://server.local/', 'https://0x7f000001/', 'https://example.org:81/', 'https://ex\nample.org',
    'https://example.org/' + 'x'.repeat(2049)];
  const result = parseDirectory({ general: [...urls.map(url => row('No', url)), row('Yes')] });
  assert.deepEqual(result.map(r => r.title), ['Yes']);
});

test('ambiguities, incomplete facts and contradictory jurisdictions stay unassigned', () => {
  assert.deepEqual(recommend(starter, [], true), []);
  for (const place of ['', 'London', 'Georgia', 'CA', 'Holland', 'London, Ontario, USA', 'Ontario, Scotland',
    'Ontario, Québec, Canada', 'Wales, England, UK', 'unknown', 'Ireland or Scotland', 'England?']) {
    assert.deepEqual(recommend(starter, [fact(place)], true), [], place);
  }
  assert.match(titles([fact('Upper Canada')]), /Ontario/);
  assert.doesNotMatch(titles([fact('London, Ontario, Canada')]), /England|Scotland/);
  assert.match(titles([fact('Belfast, Northern Ireland, UK')]), /Office for Northern Ireland/);
  assert.doesNotMatch(titles([fact('Belfast, Northern Ireland, UK')]), /Office · England|Scotland/);
});

test('the event, year interval and locality determine collection relevance', () => {
  const england = date => titles([fact('England', date)]);
  assert.doesNotMatch(england('BEF 1837'), /General Register Office/);
  assert.match(england('BET 1835 AND 1838'), /General Register Office/);
  assert.match(england('12 JUN 1891'), /General Register Office/);
  assert.match(england('ABT 1800'), /FreeREG/);
  assert.doesNotMatch(titles([fact('Ireland', '1850')]), /Irish Genealogy/);
  assert.match(titles([fact('Ireland', '1850', 'MARRIAGE')]), /Irish Genealogy/);
  const nf = titles([fact('Newfoundland and Labrador, Canada', '1921', 'RESIDENCE')]);
  assert.match(nf, /Newfoundland and Labrador enumerations/);
  assert.doesNotMatch(nf, /Censuses of Canada/);
  assert.doesNotMatch(titles([fact('Newfoundland', '1911', 'RESIDENCE')]), /enumerations/);
  const scotland = titles([fact('Scotland', '1851', 'RESIDENCE')]);
  assert.match(scotland, /Scotland’s People · Census/);
  assert.doesNotMatch(scotland, /England|National Archives · Census/);
  assert.match(titles([fact('Liverpool, England', '1890', 'EMIGRATION')]), /Passenger lists/);
  assert.doesNotMatch(titles([fact('Liverpool, England', '1890', 'DEATH')]), /Passenger lists/);
});

test('the strongest fact wins, even when an earlier entry is already cited', () => {
  const facts = [fact('Ottawa, Ontario', '1880', 'BIRTH', true), fact('Toronto, Ontario', '1892')];
  const saved = structuredClone(facts);
  const result = recommend(starter, facts, true);
  assert.equal(result[0].fact, facts[1]);
  assert.match(result[0].reason, /Uncited event.*parents/);
  assert.match(recommend(starter, facts, true, 'fr')[0].reason, /Événement sans citation.*parents/);
  assert.ok(result.every((m, i) => m.score > 0 && (!i || result[i - 1].score >= m.score)));
  assert.equal(result.length, new Set(result.map(m => m.resource.url)).size);
  assert.deepEqual(facts, saved);
  assert.deepEqual(recommend(starter, facts, true), result);
});

test('an imported source needs a matching jurisdiction, subject and period', () => {
  const resources = parseDirectory({
    countries: {
      Canada: [row('Ontario census 1881–1911'), row('Ontario birth register', 'https://example.org/birth')],
      France: [row('Civil registers — Lyon'), row('Civil registers — Metz', 'https://example.org/metz')],
    },
    regional_and_community: {
      'Passenger lists, military records and US census searches': [row('Immigrant Ships Transcribers Guild')],
      'North American Quakers': [row('Quaker registers')],
    },
  });
  assert.equal(titles([fact('Montréal, Québec, Canada', '1891', 'RESIDENCE')], resources), '');
  assert.equal(titles([fact('Toronto, Ontario', '1871', 'RESIDENCE')], resources), '');
  assert.equal(titles([fact('Toronto, Ontario', '1891', 'RESIDENCE')], resources), 'Ontario census 1881–1911');
  assert.equal(titles([fact('Metz, France')], resources), 'Civil registers — Metz');
  assert.equal(titles([fact('Toronto, Ontario', '1880', 'IMMIGRATION')], resources), 'Immigrant Ships Transcribers Guild');
});

test('country-specific variants remain browsable without duplicate recommendations', () => {
  const resources = parseDirectory({ countries: { Ireland: [
    row('Church of Ireland registers'), row('Church of Ireland registers', 'https://example.org/duplicates'),
    row('Ireland civil records', 'https://example.org/civil'),
  ] } });
  assert.equal(resources.length, 3);
  assert.equal(titles([fact('Ireland', '1807')], resources), 'Church of Ireland registers');
  assert.equal(titles([fact('Ireland', '1807', 'MARRIAGE')], resources), 'Church of Ireland registers');
  assert.doesNotMatch(titles([fact('Ontario', '1750', 'RESIDENCE')]), /Photographic/);
});

test('a state alone cannot select city certificates or a later vital index', () => {
  const resources = parseDirectory({ countries: { 'United States': [
    row('New York City Municipal Archives — Historical Vital Records'),
    row('New York State Death Index', 'https://example.org/state'),
    row('Pennsylvania State Archives — Vital records', 'https://example.org/vital'),
  ] } });
  const forPlace = (place, year, type = 'BIRTH') => titles([fact(place, year, type)], resources);
  assert.equal(forPlace('Albany, New York, USA', '1910'), '');
  assert.match(forPlace('Albany, New York, USA', '1910', 'DEATH'), /State Death Index/);
  assert.equal(forPlace('New York City, New York, USA', '1730'), '');
  assert.match(forPlace('Brooklyn, New York, USA', '1910'), /Municipal Archives/);
  assert.doesNotMatch(forPlace('Brooklyn, New York, USA', '1910', 'DEATH'), /State Death Index/);
  assert.equal(forPlace('Erie, Pennsylvania', '1775'), '');
  assert.match(forPlace('Erie, Pennsylvania', '1910'), /Vital records/);
});
