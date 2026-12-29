// Node 22.23 or newer. Run node check-regions.mjs /path/to/tree2d/places
// Uses public place names and invented examples only, without a browser or network.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { inflateSync } from 'node:zlib';

const source = resolve(process.argv[2] || '.');
const { locate, locateRegions, resolvePlaces } = await import(pathToFileURL(resolve(source, 'geography.ts')));
const data = JSON.parse(inflateSync(readFileSync(resolve(source, 'gazetteer.bin'))));
const [countries, states, centres, rows, points] = data;
const expected = new Map();
function expect(label, ...names) {
  for (const name of names) {
    assert(!expected.has(name), 'Duplicate test case');
    expected.set(name, label);
  }
}
expect('Haiti', 'Haiti', 'Haïti', 'An unlisted settlement, Haiti');
expect('Canada', 'Canada', '  Canada  ', 'CAN', 'Kingston, Canada', 'Toronto, Canada', 'Unknown village, Canada');
expect('Ontario, Canada', 'Ontario, Canada', 'Toronto, ON, CAnaDa', 'London, Ont., Canada',
  'Unlisted village, Middlesex, Ontario, Canada', 'Kingston, Ontario, Canada', ', , Ontario, Canada',
  'Historic parish, a former county, Ontario, Canada');
expect('Quebec, Canada', 'Québec, Canada', 'Montréal, Québec, Canada', 'Montréal, PQ, Canada');
expect('British Columbia, Canada', 'Vancouver, Colombie-Britannique, Canada', 'Victoria, B.C., Canada');
expect('Nova Scotia, Canada', 'Halifax, N.S., Canada');
expect('Newfoundland and Labrador, Canada', 'St. John’s, Newfoundland, Canada');
expect('United States', 'USA', 'U.S.A.', 'United States of America', 'États-Unis', 'Town, Washington County, USA');
expect('Georgia, United States', 'Georgia, USA', 'Atlanta, GA, USA');
expect('New York, United States', 'Manchester, Ontario County, NY, USA', 'New York, USA');
expect('Ontario County, New York, United States', 'County of Ontario, USA', 'Town, Ontario County, USA');
expect('Oregon, United States', 'Portland, OR, United States');
expect('Illinois, United States', 'Springfield, Illinois, USA');
expect('Massachusetts, United States', 'Cambridge, Middlesex, MA, USA');
expect('California, United States', 'Ontario, California, USA', 'Los Angeles, CA, United States');
expect('District of Columbia, United States', 'Washington, D.C., USA');
expect('France', 'Paris, France', 'PARIS, FRANCE', 'FRANCE');
expect('Île-de-France, France', 'Paris, Île-de-France, France');
expect('United Kingdom', 'London, UK', 'United Kingdom', 'Royaume-Uni');
expect('England, United Kingdom', 'England', 'Angleterre', 'London, England', 'London, England, United Kingdom',
  'Unrecorded hamlet, Middlesex, England', 'Unrecorded hamlet, Kent, England, UK');
expect('Scotland, United Kingdom', 'Écosse', 'Glasgow, Scotland', 'Scotland, UK');
expect('Wales, United Kingdom', 'Pays de Galles', 'Wales, United Kingdom');
expect('Northern Ireland, United Kingdom', 'Belfast, Northern Ireland');
expect('Kent, England, United Kingdom', 'Unrecorded hamlet, Kent, UK');
expect('County Cork, Munster, Ireland', 'County Cork, Ireland', 'Bandon, County Cork, Ireland');
expect('Ireland', 'Cork, Ireland');
expect('New South Wales, Australia', 'Sydney, NSW, Australia');
expect('Bavaria, Germany', 'Unrecorded hamlet, Bavaria, Germany');
expect(null, '', ' ', ',', 'unknown', 'Atlantis', 'London', 'Kingston', 'Georgia', 'Géorgie', 'Congo',
  'Korea', 'USA / Canada', 'Canada or Haiti', 'CA', 'ON', 'Berlin, DE', 'New York', 'York, Atlantis',
  'Savannah, Georgia', 'London, Ontario, USA', 'London, ON, USA', 'London ON, USA', 'Port Hope Ont., USA', 'Ontario, USA', 'London, England, USA',
  'London, Ontario, England', 'Sample, Ontario, France', 'Sample, California, Canada', 'USA, Canada',
  'London, Ontario, USA, Canada', 'Town, Devon, Scotland', 'London, England, Scotland, UK',
  'Town, Quebec, Ontario, Canada', 'London, Canada?', 'Unknown, Canada/USA', '1234', '123, Ontario, Canada',
  '101 High Street, London, England', 'Main Street, Ontario, Canada', 'Rue Principale, Québec, Canada',
  'PO Box, Ontario, Canada', 'P.O. Box, United Kingdom', 'Apartment A, Canada', '# A, Ontario, Canada',
  'sample@example.invalid, Haiti', '12345-6789, Georgia, USA', 'London, Ontario, Unknown', 'A'.repeat(351) + ', Canada');

const inputs = [...expected.keys()];
const regions = locateRegions(inputs, data);
assert.equal(regions.length, inputs.length);
const labels = new Map();
for (const [n, place] of inputs.entries()) {
  const entry = regions[n];
  assert.equal(entry?.label ?? null, expected.get(place), place);
  if (!entry) continue;
  assert.equal(entry.level, entry.label.includes(',') ? 'region' : 'country', place);
  assert.equal(entry.area, true, place);
  assert(entry.x > 0 && entry.x < 100000 && entry.y > 0 && entry.y < 100000);
  if (labels.has(entry.label)) assert.deepEqual(entry, labels.get(entry.label));
  labels.set(entry.label, entry);
}
// A district must not be selected simply because another query requested it.
assert.deepEqual(locateRegions(['Cork, Ireland'], data)[0], labels.get('Ireland'));
assert.deepEqual(locateRegions([...inputs].reverse(), data), [...regions].reverse());

const towns = locate(inputs, data);
const local = place => {
  const n = inputs.indexOf(place);
  assert(n >= 0, place);
  return towns[n];
};
for (const name of ['Haiti','Canada','London','Kingston, Canada','London, Ontario, USA',
  'Unlisted village, Middlesex, Ontario, Canada','Springfield, Virginia, Canada','Avenue, Canada']) {
  const [actual] = locate([name], data);
  assert.equal(actual, null, name);
}
for (const name of ['London, England','London, Ont., Canada','Toronto, ON, CAnaDa',
  'Montréal, PQ, Canada','Sydney, NSW, Australia','Paris, France']) assert.equal(local(name)?.area, false, name);
assert.equal(local('Ontario, Canada').area, true);
assert.notDeepEqual(local('London, England'), local('London, Ont., Canada'));
assert.deepEqual([labels.get('Ontario, Canada').x, labels.get('Ontario, Canada').y], centres['CA.08']);
assert.deepEqual([labels.get('Haiti').x, labels.get('Haiti').y], points.HT);
for (const point of Object.values(points)) {
  assert(point.length === 2 && point.every(value => Number.isInteger(value) && value >= 0 && value <= 100000));
}
const samples = [];
for (const [id, [state]] of Object.entries(states)) {
  const cc = id.slice(0, 2);
  if (!['US', 'CA', 'GB', 'AU'].includes(cc) || !points[id]) continue;
  samples.push([id, state + ', ' + countries[cc][0]]);
}
assert(samples.length >= 76);
const scaled = Array.from({ length: 4167 }, (_, n) => 'Sample village ' + 'x'.repeat(n % 100) + ', ' + samples[n % samples.length][1]);
const start = performance.now();
const mapped = locateRegions(scaled, data);
const elapsed = Math.round(performance.now() - start);
for (const [n, entry] of mapped.entries()) {
  const [id, title] = samples[n % samples.length];
  assert.equal(entry?.label, title, title);
  assert.deepEqual([entry.x, entry.y], points[id]);
}
console.log(JSON.stringify({ cases: inputs.length, regions: samples.length, districts: rows.length,
  points: Object.keys(points).length, syntheticRecords: scaled.length, matchingMs: elapsed }));

// Resolution must be independent of input order, filtered neighbours and
// other trees. A catalogue ID identifies a place, never an individual event.
const verified = new Map();
const sample = (group, ...variants) => {
  for (const name of variants) {
    assert(!verified.has(name), name);
    verified.set(name, group);
  }
};
sample('ca_FARXE', 'Cobourg, Ontario, Canada', 'Cobourg, ON, Canada', 'Cobourg, Ontario',
  'Cobourg, Northumberland, Ontario, Canada', 'Cobourg, Northumberland County, Ontario, Canada',
  'Cobourg, Northumberland Co., Ontario, Canada', 'Cobourg, Northumberland and Durham, Ontario, Canada',
  'Cobourg, Northumberland West, Ontario, Canada', 'Coburg, Ontario, Canada',
  'Coburg, Northumberland, Ontario, Canada', '19 Archive Street, Cobourg, Ontario, Canada');
sample('ca_DAHFU', 'Coburg, New Brunswick, Canada');
sample('ca_FCHZX', 'Port Hope, Ontario, Canada','Port Hope, Durham County, Canada',
  'Port Hope, Durham East, Ontario, Canada', 'Port Hope, Northumberland, Ontario, Canada');
sample('ca_FDGDT', 'Lindsay, City of Kawartha Lakes, Ontario, Canada');
sample('ca_AAFHH', 'Hare Bay, Fogo, Newfoundland, Canada', 'Deep Bay, Fogo Island, Newfoundland and Labrador, Canada');
sample('ca_AAJNN', 'Hare Bay, Bonavista, Newfoundland, Canada');
sample('ca_ABFCN', 'Indian Island, Fogo, Newfoundland, Canada', 'Indian Islands, Fogo Island, Newfoundland, Canada');
sample('ca_AAKWW', 'Jackson Arm, Newfoundland and Labrador, Canada', "Jackson's Arm, White Bay, Newfoundland");
sample('ca_AAAUP', "Barr’d Island, Fogo, Newfoundland, Canada", "Barr'd Islands, Fogo Island, Newfoundland");
sample('IPN0042891', 'Llanguicke, Glamorgan, Wales', 'Llanguick, Glamorganshire, Wales', 'Llangiwg, Wales');
sample('township_FBOQJ', 'Hope Township, Durham, Ontario, Canada', 'Township of Hope, Ontario, Canada');
sample('township_1807379640', 'Walker, Jasper, Indiana, USA', 'Walker Township, Jasper County, IN, USA');
sample('gn_5391959', 'San Francisco, California, USA', 'San Francisco, San Francisco, California');
sample('area_CA_08_3528', 'Haldimand County, Ontario, Canada', 'County of Haldimand, Ontario, Canada',
  'Haldimand Co., Ontario, Canada');
sample('named_CA_08_northumberlandeast', 'Northumberland East, Ontario', 'Northumberland East, Ontario, Canada');
sample('named_CA_05_lockscove_fogo', "Lock's Cove, Fogo, Newfoundland, Canada",
  'Locks Cove, Fogo Island, Newfoundland and Labrador, Canada');
sample(null, 'Cobourg', 'Coburg, Canada', 'Cobourg, Ontario, USA', 'Coburg, York, Ontario, Canada',
  'Cobourg, Toronto, Ontario, Canada', 'Cobourg, Northumberland Township, Ontario, Canada',
  'Cobourg, Northumberland Parish, Ontario, Canada', 'Cobourg, Northumberland, New Brunswick, Canada',
  'Cobourg, Ontario, England', 'Cobourg, France, Ontario, Canada', 'Cobourg?, Ontario, Canada',
  'Cobourg, Ontario, Canada or Toronto', 'Headley, Hampshire, England', 'Headley, Hampshire, UK',
  'York, Ontario, Canada', 'Durham, Ontario, Canada', 'Hare Bay, Newfoundland, Canada',
  'Island Harbour, Newfoundland and Labrador, Canada', 'Indian Island, Newfoundland, Canada',
  'Hare Bay, Fogo, Bonavista, Newfoundland and Labrador, Canada',
  'Lindsay, Kenora, Ontario, Canada', 'Lindsay, Huron, Ontario, Canada', 'Ilsington, England',
  '1 Archive Street, Haldimand County, Ontario, Canada', '2 Archive Street, Norfolk County, Ontario, Canada',
  '4 Archive Street, Northern Rockies Regional Municipality, British Columbia, Canada',
  '5 Archive Street, Ontario, Canada', '19 Archive Street', 'Kingston, Canada',
  'Acme, Toronto, Canada', 'London, Ontario, Scotland', 'Walker, Indiana, USA');
// A missing comma cannot override a town's complete registered name.
sample('ca_IAFFM', 'Fort Saskatchewan, Canada', 'Fort Saskatchewan, AB, Canada');
sample('ca_GBEZJ', 'Little Saskatchewan, Canada', 'Little Saskatchewan, Manitoba, Canada');
sample('ca_EJWBF', 'Le Manitoba, Canada', 'Le Manitoba, Québec, Canada');
sample('ca_FARXE', 'Cobourg ON, Canada', 'Cobourg Ontario', 'Coburg Ont., Canada', 'Cobourg Ontario Canada');
sample('ca_FCHZX', 'Port Hope On, Canada', 'Port Hope Ontario, Canada');
sample('ca_FCWYG', 'Toronto Ontario, Canada');
sample('ca_FDGEJ', 'Peterborough Ontario Canada');
sample('ca_EKCIC', 'Lachute Québec, Canada', 'Lachute Quebec, Canada');
sample('ca_ABEFS', 'St Johns NL, Canada', 'St. John’s Newfoundland');
sample('ca_AAQEA', 'Ochre Pit Cove Newfoundland and Labrador');
sample('area_CA_08_3514', 'Northumberland County ON, Canada', 'Northumberland County, Ontario, Canada');
sample('area_CA_08_3528', 'Haldimand County Ontario, Canada');
sample('ca_FDBCR', 'Warkworth, Northumberland, Ontario, Canada');
sample('IPN0122887', 'Warkworth, Northumberland, England');
sample('ca_FBMGF', 'Harwood, Northumberland, Ontario, Canada');
sample('IPN0031968', 'Harwood, Northumberland, England');
sample('IPN0095607', 'Enford, Wiltshire', 'Enford, Wiltshire, England');
sample('IPN0100698', 'Henlow, Bedfordshire England', 'Henlow, Bedfordshire, England');
sample('IPN0110108', 'Newton Abbot, Devon', 'Newton Abbot, Devonshire', 'Newton Abbot, Devonshire, England');
sample('IPN0112939', 'Pontardawe, Glamorganshire', 'Pontardawe, Glamorgan, Wales');
sample('IPN0047854', 'Milnathort, Kinrossshire', 'Milnathort, Kinross-shire, Scotland');
sample('IPN0057131', 'Portsea Town, Hampshire, England', 'Portsea, Hampshire, England');
sample('named_GB_ENG_portsea_island', 'Portsea Island, Hampshire', 'Portsea Island, Hampshire, England',
  'Portsea Island, Hampshire, United Kingdom');
sample('named_GB_ENG_stmarys_portsea', 'Saint Marys,Portsea,Hampshire,England', 'St. Mary’s, Portsea, Hampshire, England');
sample('named_GB_ENG_yorkshire_west', 'Yorkshire (West Riding), England', 'West Riding of Yorkshire, England');
sample('named_GB_ENG_yorkshire', 'Yorkshire, England');
sample('named_GB_WLS_glamorgan', 'Glamorganshire, Wales', 'Glamorgan, Wales');
sample('gn_2759794', 'Amsterdam, Holland', 'Amsterdam, Netherlands');
sample('gn_2757345', 'Delft, Holland', 'Delft, Netherlands');
sample('gn_2755003', 'Haarlem, Holland', 'Haarlem, Netherlands');
sample('gn_2751773', 'Leiden, Holland', 'Leiden, Netherlands');
sample('gn_2750896', 'Middelburg, Zeeland', 'Middelburg, Zeeland, Netherlands');
// Same-year namesakes, compound districts and documented sites.
sample('ca_AAKSD', 'Fogo Dist, Island Harbour, Newfoundland', 'Island Harbour, Fogo, Newfoundland');
sample('ca_AAKSF', 'Island Harbour, Labrador, Newfoundland and Labrador, Canada');
sample('ca_AAJKQ', 'Harbour Breton, Fortune, Burgeo and La Poile, Newfoundland, Canada',
  'Harbour Breton, Fortune Bay - Burgeo & La Poile, Newfoundland, Canada');
sample('ca_AAUZK', 'Cooks Hr, White Bay, Newfoundland', 'Cook’s Harbour, St. Barbe, Newfoundland');
sample('ca_AAOJM', 'Millertown Jc, Grand Falls, Newfoundland', 'Millertown Junction, Twillingate, Newfoundland');
sample('ca_AAOJL', 'Millertown, Grand Falls, Newfoundland');
sample('ca_ABCBJ', 'Seldom, Fogo, Newfoundland', 'Seldom, Fogo Island, Newfoundland');
sample('ca_AAUGE', 'Seldom Come By, Fogo Island, Newfoundland');
sample('ca_AABZC', 'Blackhead, Bay de Verde, Newfoundland');
sample('ca_AACSW', 'Brigus, Port de Grave, Newfoundland');
sample('service_AAAHY', 'Aspen Cove, Fogo, Newfoundland');
sample('ca_AAUJL', 'Small Point, Carbonear and Bay de Verdi, Newfoundland');
sample('ca_AAOAG', 'Meadows, Humber, Newfoundland');
sample('named_CA_05_fogo_district', 'Fogo Dist, Newfoundland', 'Fogo District, Newfoundland, Canada');
sample('named_CA_05_westernbaysouth_carbonear', 'Western Bay South, Carbonear, Newfoundland',
  'Western Bay South, Carbonear and Bay de Verde, Newfoundland');
sample('named_CA_05_horwoodnorth_fogo', 'Horwood North, Fogo, Newfoundland');
sample('named_CA_05_dogbaywest_twillingate', 'Dog Bay West, Twillingate, Newfoundland');
sample('named_CA_05_petersarm_twillingate', 'Peters Arm, Twillingate, Newfoundland');
sample(null, 'Harwood, Northumberland', 'Warkworth, Northumberland', 'London, Middlesex', 'Sunderland, Durham',
  'Headley, Hampshire', 'Acre, Lancashire', 'Enford', 'Enford?, Wiltshire', 'Enford, Wiltshire, Canada',
  'Kent, England', 'St Mary’s, Hampshire, England', 'Portsea Island, Devon, England',
  'Utrecht, Holland', 'Holland', 'Amsterdam, Holland, Canada', 'Delft, North Holland, Netherlands',
  'Port Hope ON', 'Port Hope, ON', 'London Ontario, USA', 'London ON, USA', 'Durham ON, Canada',
  'Cobourg ON, England', 'Cobourg? Ontario, Canada', 'Cobourg Ontario or Alberta, Canada',
  '1 Archive Street ON, Canada', 'Fort Saskatchewan', 'Brigus, Newfoundland', 'Aspen Cove Newfoundland',
  'Meadows, Newfoundland', 'Island Cove, Newfoundland', 'Perry’s Cove, Newfoundland', 'Millertown, Newfoundland',
  'Cooks Hr, Fogo, Newfoundland', 'Harbour Breton, Fortune, Newfoundland', 'Harbour Breton, Burgeo and La Poile, Newfoundland',
  'Fogo Dist, Island Harbour, Labrador, Newfoundland', 'Seldom, Come By Chance, Newfoundland');
// A census ward is a parent locality, never an individual house pin.
sample('gn_4932879', 'Chelsea Ward 2, Suffolk, Massachusetts, USA',
  '12 Fictional Street, Chelsea Ward 02, Suffolk County, Massachusetts, United States');
sample('gn_5110302', 'Brooklyn Assembly District 12, Kings, New York, USA');
sample('ca_BAARG', 'Charlottetown Ward 5 West, Queens, Prince Edward Island, Canada');
sample('ca_CBQFA', 'Glace Bay Ward 5, Cape Breton South and Richmond, Nova Scotia, Canada');
sample('ca_FCWYG', 'Toronto Ward 4, Toronto West, Ontario, Canada',
  'Toronto (West/Ouest) (City/Cité) Ward/Quartier No 6, Toronto (west/ouest) (city/cité), Ontario, Canada');
sample('ca_CAPHL', 'Halifax (City/Cité) Ward/Quartier No 5, Halifax (city/cité), Nova Scotia, Canada');
sample('township_FCVGD', 'Tecumseth Township (sub Div 1), Simcoe South, Ontario, Canada');
sample('township_FBQGV', 'Innisfil Township (sub Div No 10), Simcoe South, Ontario, Canada');
sample('IPN0009159', 'Bridgewater, Somerset, England');
sample('IPN0105864', 'Llanelly, Carmarthenshire, Wales');
sample('IPN0070547', 'Thorley, Hampshire, England');
sample('named_GB_ENG_thorley_hertfordshire', 'Thorley, Hertfordshire, England');
sample('named_GB_ENG_newington_st_mary', 'St Mary, Newington, Surrey, England');
sample('named_GB_ENG_bermondsey_st_james', 'Bermondsey St James, London, England');
sample('named_IE_L_birr_rural', 'Birr (Rural), King’s Co., Ireland');
sample('named_IE_L_birr_urban', 'Birr Urban, Offaly, Ireland');
sample('gn_2966154', 'Parsonstown, King’s County, Ireland', 'Birr, Offaly, Ireland');
sample(null, 'Chelsea Ward 5, Middlesex, Massachusetts, USA', 'Chelsea Ward 5, Suffolk, England',
  'Chelsea Ward 00, Suffolk, Massachusetts, USA', 'Volney Ward 2, Oswego, New York, USA',
  'Toronto Ward 4, York East, Ontario, Canada', 'Toronto Ward 4, Toronto West, Ontario, USA',
  'Halifax Ward/Quartier No 99, Halifax, Nova Scotia, Canada', 'Bridgewater, Devon, England',
  'St Mary, Newington, Kent, England', 'Parsonstown, King’s County, Munster, Ireland');
sample('ca_AAFEO', 'Davidsville, Bonavista, Twillingate, Newfoundland, Canada');
sample('ca_ABAIC', 'Grand Falls Station, Twillingate, Newfoundland, Canada');
sample('ca_AAIIW', 'Grand Falls, Twillingate, Newfoundland, Canada');
sample('ca_AAKSD', 'Island Harbour, Notre Dame Bay Census Division, Newfoundland, Canada');
sample('ca_AAGMH', 'Salt Pond, Grand Falls, Newfoundland, Canada');
sample('named_CA_05_stjohnswest', 'St. John’s West, Newfoundland, Canada');
sample('named_CA_05_dogbay', 'Dog Bay, Newfoundland & Labrador, Canada');
sample('ca_AADVB', 'Charge Islands, Fogo, Newfoundland, Canada');
sample('service_ABTUA', 'Davidsville, Main Point, Newfoundland, Canada');
sample('ca_FDGEE', 'City of Owen Sound River Ward, Grey North, Ontario, Canada');
sample('ca_CAIYJ', 'Town of Dartmouth, Halifax, Nova Scotia, Canada');
sample('ca_FDSRQ', 'Parkdale, Ont, Parkdale, Ontario, Canada');
sample('ca_EHHUN', 'Montréal (City/Cité) Saint-Antoine (Ward/Quartier), Montréal (city/cité), Québec, Canada');
sample('township_4205571912', 'Southampton, Franklin, Pennsylvania, USA');
sample('gn_5133273', 'New York, Queens, New York, USA');
sample('gn_5786899', '123 Example Street, Belingham, Whatcom County, Washington, USA');
sample('usTown_2302978675', 'Vanceboro, Washington, Maine, USA', 'Vanceboro, Maine, USA');
sample('IPN0115775', 'Selborne Hampshire');
sample('named_CA_08_markham_york_east', 'Markham, York East, Ontario, Canada');
sample('township_FATVK', 'Cramahe, Ontario, Canada');
sample('named_CA_11_insinger_rm', 'Insinger Municipality, Mackenzie, Saskatchewan, Canada');
sample('named_CA_02_southvancouver', 'Municipality South Vancouver, Vancouver South, British Columbia, Canada');
sample(null, 'Davidsville, Bonavista, Newfoundland, Canada', 'Davidsville, Twillingate, Newfoundland, Canada',
  'Salt Pond, Newfoundland and Labrador, Canada', 'Grand Falls Station, Fogo, Newfoundland, Canada',
  'Bear Cove, St. Barbe, Newfoundland, Canada', 'Tilt Cove, Notre Dame Bay Census Division, Newfoundland, Canada',
  'City of Owen Sound River Ward, Grey South, Ontario, Canada', 'Town of Dartmouth, Cumberland, Nova Scotia, Canada',
  'Southampton, Somerset, Pennsylvania, USA', 'New York, Queens, Ohio, USA', '123 Example Street, Belingham, King County, Washington, USA',
  'Vanceboro, Washington, Ohio, USA', 'Llanelly, Wales', 'Thorley, England', '12 Sample Avenue, Vanceboro, Maine, USA');
sample('ca_FDNFZ', 'Markham Village, York East, Ontario, Canada', 'Markham (Village), York (east/est), Ontario, Canada');
sample('named_CA_08_markham_york', 'Markham, York County, Canada West (Ontario), Canada');
sample('IPN0105872', 'Llanelly, Brecknockshire, Wales');
sample('ca_CAPHL', '17 Example Street, Halifax (City/Cité) Ward/Quartier No 5, Halifax (city/cité), Nova Scotia, Canada');
sample('named_US_NY_new_amsterdam', 'New Amsterdam (now New York)');
sample('named_IE_L_kings_county', 'Offaly, Ireland', 'King’s County, Ireland');
sample('ca_AAPNF', 'Norris Aim, Twillingate, Newfoundland, Canada');
sample('ca_AACMK', 'Botwoodville, Twillingate, Newfoundland, Canada');
sample('ca_AALCF', 'Joe Bath Arm, Fogo, Newfoundland, Canada');
sample(null, 'Unknown Street, Halifax (City/Cité) Ward/Quartier No 5, Halifax (city/cité), Nova Scotia, Canada',
  'Toronto, York West, York East, Ontario, Canada', 'Toronto, Toronto South, Toronto West, Ontario, Canada',
  'New York, Queens, Kings, New York, USA', 'Marin Point, Fogo, Newfoundland, Canada', 'New Amsterdam (now New York)?');
sample('ca_ABCJC', 'Ship Island Herring Neck, Twillingate, Newfoundland, Canada');
sample('township_FDCKG', 'West Gwillimbury Township, York North, Ontario, Canada', 'West Gwillimbury, York North, Ontario, Canada');
sample('named_CA_05_twillingate_fogo', 'Twillingate, Fogo, Newfoundland, Canada', 'Twillingate and Fogo, Newfoundland, Canada');
sample(null, 'Bishop’s Falls, Twillingate, Grand Falls, Newfoundland, Canada');
sample('service_AAKFA', 'Dog Bay, Fogo, Newfoundland, Canada');
sample('ca_ACGAT', 'Pouch Cove, Newfoundland, Canada');
sample('named_CA_08_dorchestersouth', 'South Dorchester Township, Ontario, Canada');
sample('named_CA_08_garafraxawest', 'West Garafraxa Township, Ontario, Canada');
sample('ca_ABFRL', 'Middle Brook, Bonavista, Newfoundland, Canada');
sample(null, 'Middle Brook, Newfoundland, Canada', 'South Dorchester Township, Grey, Ontario, Canada');

const questions = Object.freeze([...verified.keys()]);
const resolved = resolvePlaces(questions, data);
assert.deepEqual(resolvePlaces([...questions].reverse(), data), [...resolved].reverse());
const titles = new Map(), open = new Set();
for (const [i, raw] of questions.entries()) {
  const result = resolved[i];
  const expectedId = verified.get(raw);
  if (!expectedId) {
    assert.equal(result.match, null, raw);
    assert.equal(result.label, raw, raw);
    assert.match(result.id, /^raw_/);
    assert(!open.has(result.id), raw);
    open.add(result.id);
    continue;
  }
  assert.equal(result.id, expectedId, raw);
  assert.equal(!!result.match, !expectedId.startsWith('named_'), raw);
  if (titles.has(result.id)) assert.equal(titles.get(result.id), result.label, raw);
  titles.set(result.id, result.label);
}
const answer = name => resolved[questions.indexOf(name)];
assert.equal(answer('Fort Saskatchewan, Canada').region.label, 'Canada');
assert.equal(answer('Port Hope On, Canada').region.label, 'Ontario, Canada');
assert.equal(answer('London Ontario, USA').region, null);
assert.equal(answer('London ON, USA').region, null);
assert.equal(answer('Amsterdam, Holland').region.label, 'North Holland, The Netherlands');
assert.equal(answer('Aspen Cove Newfoundland').region, null);
assert.equal(answer('Brigus, Newfoundland').basis, 'ambiguous');
assert.equal(answer('Enford, Wiltshire').region.label, 'England, United Kingdom');
assert.deepEqual(resolvePlaces(['Fort Saskatchewan, Canada'], data)[0], answer('Fort Saskatchewan, Canada'));
assert.equal(titles.get('ca_FARXE'), 'Cobourg, Ontario, Canada');
assert.equal(answer('19 Archive Street, Cobourg, Ontario, Canada').kind, 'address');
assert.equal(answer('19 Archive Street, Cobourg, Ontario, Canada').region.label, 'Ontario, Canada');
assert.equal(answer('Port Hope, Durham County, Canada').region.label, 'Canada');
assert.equal(answer('Northumberland East, Ontario').kind, 'area');
assert.equal(answer('Haldimand County, Ontario, Canada').match.area, true);
assert.equal(answer('Cobourg, Ontario, USA').region, null);
for (const pair of [['Oxford Township, Oxford, Ontario, Canada', 'Oxford Township, Grenville, Ontario, Canada'],
  ['Acre, Oldham, England', 'Acre, Rossendale, England']]) {
  const [a,b] = resolvePlaces(pair, data);
  assert.ok(a.match && b.match);
  assert.notEqual(a.id, b.id);
  assert.notEqual(a.label, b.label);
}
console.log(JSON.stringify({ placeCases: questions.length + 4, distinctMatchedIds: titles.size, heldApart: open.size }));
