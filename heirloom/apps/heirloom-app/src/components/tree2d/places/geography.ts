/* Heirloom Family, 2026-12-28. AGPL-3.0-only. Public data credits in README.md. */
export type Point = { x: number; y: number };
export type Match = Point & { area: boolean };
export type Region = Match & { label: string; level: 'region' | 'country' };
export type Outline = [number, number, number, number, number[][]];
export type Caption = [number, 'country' | 'region' | 'city', number, number, string, string];
export type Basemap = [Outline[], Outline[], Outline[], Caption[], Outline[]];
export type Gazetteer = [
  Record<string, string[]>, Record<string, string[]>, Record<string, [number, number]>,
  [string, string, string][], Record<string, [number, number]>,
];
export type PlaceResolution = {
  id: string;
  label: string;
  kind: 'locality' | 'area' | 'address' | 'unresolved';
  match: Match | null;
  region: Region | null;
  basis: string;
};
export type Geography = { basemap: Basemap; resolutions: PlaceResolution[] };

const key = (value: string) => value.toLowerCase().normalize('NFKD').replace(/[^\p{L}\p{N}]/gu, '');
const district = (value: string) => key(value.replace(/^(?:county of|county)\s+|\s+(?:county|co\.?)$/gi, ''));
const homeNations = new Map([
  ['england', 'GB.ENG'], ['angleterre', 'GB.ENG'], ['scotland', 'GB.SCT'], ['ecosse', 'GB.SCT'],
  ['wales', 'GB.WLS'], ['paysdegalles', 'GB.WLS'], ['northernireland', 'GB.NIR'], ['irlandedunord', 'GB.NIR'],
]);

function countryNames(countries: Gazetteer[0]) {
  const names = new Map<string, string>();
  const register = (name: string, code: string) => {
    const alias = key(name);
    names.set(alias, names.has(alias) && names.get(alias) !== code ? '' : code);
  };
  for (const [code, values] of Object.entries(countries)) for (const name of values.slice(0, 4)) register(name, code);
  for (const alias of ['U.S.', 'United States of America', 'États-Unis', 'États-Unis d’Amérique']) register(alias, 'US');
  for (const alias of ['UK', 'Great Britain', 'Royaume-Uni', 'Grande-Bretagne']) register(alias, 'GB');

  return names;
}

// These aliases apply only with an independently identified country.
// In particular, CA on its own cannot distinguish Canada from California.
const regionalNames: Record<string, string[]> = {
  'CA.08': ['Ont'], 'CA.09': ['PEI', 'Île-du-Prince-Édouard'],
  'CA.10': ['Que', 'PQ'], 'CA.11': ['Sask'], 'CA.04': ['Nouveau-Brunswick'],
  'CA.01': ['Alta'], 'CA.03': ['Man'], 'CA.02': ['Colombie-Britannique'],
  'CA.07': ['Nouvelle-Écosse'], 'CA.05': ['Nfld', 'NF', 'Newfoundland', 'Newfoundland & Labrador', 'Terre-Neuve-et-Labrador'],
  'AU.02': ['NSW'], 'AU.04': ['Qld'], 'AU.06': ['Tas'], 'AU.07': ['Vic'], 'AU.01': ['ACT'],
};
const uncertainCountry = new Set(['georgia', 'georgie', 'congo', 'korea', 'coree', 'virginislands']);
const address = /(?:\b(?:street|avenue|boulevard|lane|road|drive|highway|parkway|apartment|suite|rue|chemin|apt|p\.?\s*o\.?\s*box|post office box|boîte postale|calle|avenida|strasse|straße)\b|\s(?:st|rd|ave|blvd|ln|dr|hwy)\.?(?:,|$))/i;
const namedDistrict = /\b(?:county|parish|district|borough)\b/i;

// Regions are derived independently of a town match. A town by itself
// cannot supply a country, province or county, even when it has one match.
export function locateRegions(input: string[], [countries, states, , rows, points]: Gazetteer): (Region | null)[] {
  const names = countryNames(countries);
  const aliases = new Map<string, string>();
  const divisions = new Set<string>();
  const standalone = new Set(homeNations.keys());
  for (const [state, values] of Object.entries(states)) {
    const cc = state.slice(0, 2);
    if (cc === 'US' || cc === 'CA') standalone.add(key(values[0]));
    for (const name of [...values, ...(regionalNames[state] ?? [])]) {
      if (!name) continue;
      const alias = key(name);
      const lookup = cc + alias;
      aliases.set(lookup, aliases.has(lookup) && aliases.get(lookup) !== state ? '' : state);
      divisions.add(alias);
    }
  }
  for (const [alias, id] of homeNations) { aliases.set('GB' + alias, id); divisions.add(alias); }

  const parsed = input.map(raw => {
    if (raw.length > 350 || /[?;/\\@<>#|&\p{N}]|\s(?:or|ou)\s/iu.test(raw) || address.test(raw)) return null;
    const parts = raw.split(',').map(s => s.trim()).filter(Boolean);
    if (!parts.length || parts.length > 7 || parts.some(s => !key(s))) return null;
    const last = key(parts.pop()!);
    const home = homeNations.get(last);
    const cc = home ? 'GB' : names.get(last);
    if (!cc || uncertainCountry.has(last)) return null;
    const finalPart = parts.at(-1) ?? '';
    const explicit = aliases.get(cc + key(finalPart));
    // A missing comma cannot turn a conflicting province into an
    // asserted region. Preserve locally valid codes such as NT in Australia.
    if (cc !== 'CA' && !explicit && !namedCounty.test(finalPart)) {
      const province = fullProvince.exec(finalPart) ?? shortProvince.exec(finalPart);
      if (province && !aliases.get(cc + key(province[2]))) return null;
    }
    if (home && explicit && explicit !== home) return null;
    if (explicit) parts.pop();
    const state = home ?? explicit;
    return { cc, state, parts };
  });

  // Index only the district names under consideration. A county can appear
  // in many states. Never resolve such a tie by taking the first result.
  const wanted = new Set<string>();
  for (const item of parsed) {
    if (!item?.parts.length) continue;
    const raw = item.parts.at(-1)!;
    if (item.parts.length > 1 || namedDistrict.test(raw)) wanted.add(item.cc + district(raw));
  }
  const districts = new Map<string, { id: string; title: string }[]>();
  if (wanted.size) for (const [id, title] of rows) {
    if (!title || !points[id]) continue;
    const lookup = id.slice(0, 2) + district(title);
    if (!wanted.has(lookup)) continue;
    const choices = districts.get(lookup) ?? [];
    choices.push({ id, title });
    districts.set(lookup, choices);
  }

  return parsed.map(item => {
    if (!item) return null;
    const { cc, state, parts } = item;
    const last = parts.at(-1) ?? '';
    const lookup = key(last);
    const qualified = parts.length > 1 || namedDistrict.test(last);
    const candidates = qualified ? districts.get(cc + district(last)) ?? [] : [];
    const matching = state ? candidates.filter(d => d.id.startsWith(state + '.')) : candidates;
    // A named foreign province cannot be reinterpreted as a same-named
    // county, e.g. "London, Ontario, USA" and Ontario County, New York.
    const foreignCountry = names.get(lookup);
    if (foreignCountry && foreignCountry !== cc) return null;
    if (candidates.length && !matching.length) return null;
    if (qualified && divisions.has(lookup) && (!state || aliases.get(cc + lookup) !== state)) return null;
    if (homeNations.has(lookup) || (!state && standalone.has(lookup))) return null;
    if (parts.slice(1, -1).some(s => names.has(key(s)) || divisions.has(key(s)))) return null;

    // The historic County of Durham extended well beyond today's regional
    // municipality. Its name does not justify a modern Durham marker.
    const formerCounty = cc === 'CA' && district(last) === 'durham';
    const county = !state && !formerCounty && matching.length === 1 ? matching[0] : undefined;
    const region = state ?? county?.id.slice(0, county.id.lastIndexOf('.'));
    const id = county?.id ?? state ?? cc;
    const point = points[id];
    if (!point) return null;
    const label = [county?.title, region && states[region]?.[0], countries[cc][0].trim()].filter(Boolean).join(', ');
    return { x: point[0], y: point[1], label, level: id === cc ? 'country' : 'region', area: true };
  });
}

// Public jurisdictions keyed by catalogue ID. Each is evidence for one
// locality, never a rule that two counties or two settlements are equivalent.
// Provenance and review procedure are in the adjacent README.
const districtsByPlace: Record<string, string[]> = {
  ca_FARXE: ['Northumberland and Durham', 'Northumberland Durham', 'Northumberland West'],
  ca_FCHZX: ['Durham East', 'Durham', 'Northumberland and Durham', 'Northumberland Durham'],
  ca_FCHYI: ['Durham', 'Northumberland and Durham', 'Northumberland Durham'],
  township_FBOQJ: ['Durham East', 'Durham', 'Northumberland and Durham', 'Northumberland Durham'],
  township_FATVK: ['Northumberland East', 'Northumberland and Durham'],
  township_FBUPZ: ['York North'], township_FAPBN: ['Bruce East', 'Bruce South'],
  township_FCYAO: ['Huron East', 'Huron North'], township_FCVGD: ['Simcoe South'],
  ca_FDMOP: ['Ontario County', 'Ontario South'], ca_FDCYE: ['Ontario County', 'Ontario South'],
  ca_FDJFO: ['York North'], gn_2654710: ['Sussex', 'East Sussex'],
  ca_FCWYG: ['Toronto', 'Toronto Municipality', 'Parkdale'],
  ca_FDGDT: ['Kawartha Lakes', 'City of Kawartha Lakes'], ca_FDZCP: ['Algoma West'],
  township_FBLJM: ['Northumberland West'], township_FBLCE: ['Northumberland West'],
  township_FDIUP: ['Wellington Centre', 'Wellington North'], township_FAUWX: ['Bruce East', 'Bruce South'],
  township_FAHAX: ['Peterborough East'], township_FDXIQ: ['Lambton West'],
  township_FDOBA: ['York East', 'York South'], township_FACDO: ['Cardwell'],
  township_FDJBO: ['Ontario West'],
  ca_FEAML: ['Toronto'], ca_FDQBU: ['Toronto', 'Toronto Municipality', 'Metropolitan Toronto'],
  ca_FDQBV: ['Toronto', 'Metropolitan Toronto'], ca_FDHMT: ['Toronto Municipality'],
  ca_FDOCB: ['Simcoe South', 'York North'], ca_FALRI: ['Northumberland East'],
  ca_FBMHE: ['Northumberland', 'Northumberland East', 'Peterborough East'],
  ca_FDGEE: ['Grey North'], ca_FDNFZ: ['York East', 'York South'],
  ca_FDGEJ: ['Peterborough West'], ca_FAOSO: ['Grenville South'],
  township_FCACO: ['Perth North', 'Perth South'], township_FCDDQ: ['Elgin East'],
  township_FDYKI: ['Wellington Centre', 'Wellington North'], township_FCUNX: ['Grey North'],
  ca_FDRCE: ['Wellington North'], ca_FDMMS: ['Durham Regional Municipality'],
  gn_5391959: ['San Francisco'],
  IPN0042891: ['Glamorganshire'],
  ca_AAEXO: ['Twillingate'], ca_AAFKA: ['Humber'], ca_AAKWW: ['White Bay', 'St. Barbe'],
  service_AARNB: ['Twillingate'], service_AALZF: ['Twillingate', 'Grand Falls'],
  ca_ABCBJ: ['Fogo', 'Fogo Island'], ca_AAJKQ: ['Fortune Bay Burgeo and La Poile', 'Fortune Bay Hermitage'],
  service_AACNT: ['Twillingate'],
  ca_AAPRT: ['Carbonear and Bay de Verde', 'Carbonear and Bay de Verdi'],
  ca_AAUJL: ['Carbonear and Bay de Verde', 'Carbonear and Bay de Verdi'],
  ca_AADFL: ['Carbonear and Bay de Verde', 'Carbonear and Bay de Verdi'],
  ca_AACVY: ['Bonavista', 'Bonavista South', 'Bonavista Bay'],
  ca_AARNN: ['Bonavista', 'Bonavista South', 'Bonavista Bay'],
  ca_AAOZT: ['Bonavista', 'Bonavista South', 'Bonavista Bay'],
  ca_AAOAG: ['Humber'], ca_AATYB: ['Harbour Main', 'Harbour Main and Bell Island'],
  service_AACYY: ['Grand Falls'], ca_AAOJM: ['Twillingate', 'Grand Falls'],
  ca_AAEBK: ['Fogo'], ca_ABAIX: ['Fogo'], ca_AAKCV: ['White Bay'],
  ca_ABDZL: ['Twillingate'], ca_AAWSO: ['Twillingate', 'Green Bay'],
  ca_AADPF: ['Fogo'], ca_AAUDB: ['St. Barbe', 'Northern Peninsula', 'Northern Peninsula Census Division'],
  ca_AAPNF: ['Twillingate', 'Exploits'], service_ABTUB: ['Exploits', 'Grand Falls'],
  ca_AAUZK: ['St. Barbe', 'White Bay'], ca_AAALM: ['Twillingate'], ca_AACMK: ['Grand Falls'],
  ca_AAMDG: ['Twillingate', 'Grand Falls'], ca_AAOJL: ['Twillingate', 'Grand Falls'],
  ca_AASZC: ['Fogo', 'Fogo Island'], ca_AACSW: ['Port de Grave'], ca_AADLR: ['Twillingate'],
  ca_AATXU: ['Twillingate'], ca_AAKFX: ['Humber'],
  ca_AABZC: ['Carbonear and Bay de Verde', 'Conception Bay', 'Bay de Verde'],
  ca_AABYM: ["St. John's West"], ca_AACUZ: ['Carbonear and Bay de Verde', 'Blackhead'],
  IPN0023422: ['St Cuthberts', 'St Cuthbert'],
  ca_AAHEG: ['Fogo', 'Fogo Island', 'Notre Dame Bay', 'Notre Dame Bay Census Division'],
  ca_AALCF: ['Fogo', 'Fogo Island'], ca_AAKSD: ['Fogo', 'Fogo Island', 'Notre Dame Bay'], ca_AAKSF: ['Labrador'],
  ca_AAFHH: ['Fogo', 'Fogo Island'], ca_AAJNN: ['Bonavista', 'Bonavista North', 'Bonavista Bay'],
  ca_ABIMC: ['Fogo', 'Fogo Island'], ca_AAAUP: ['Fogo', 'Fogo Island'],
  ca_AAZFH: ['Fogo', 'Fogo Island'], ca_AAUGE: ['Fogo', 'Fogo Island'],
  ca_ABFCN: ['Fogo', 'Fogo Island', 'Notre Dame Bay'],
  service_AAPMC: ['Fogo'], ca_AADVB: ['Fogo'], ca_AABTS: ['Twillingate', 'Lewisporte'],
  ca_AAWUS: ['Avalon Peninsula', 'Avalon Peninsula Census Division', 'Carbonear and Bay de Verdi', 'Conception Bay', 'Carbonear and Bay de Verde', 'Bay de Verde'],
  ca_AAQEA: ['Avalon Peninsula', 'Avalon Peninsula Census Division', 'Carbonear and Bay de Verdi', 'Conception Bay', 'Carbonear and Bay de Verde', 'Bay de Verde'],
  ca_ABEFS: ['Avalon Peninsula', 'Avalon Peninsula Census Division'],
};

// A district here validates a single qualifier only. Two different
// census districts may each contain the town at different dates without
// ever describing the same record together.
const censusDistricts: Record<string, string[]> = {
  ca_AAAMM: ['Twillingate'],
  ca_AABBF: ['Rocky Harbour'],
  ca_AABFT: ['Twillingate'],
  ca_AABTS: ['Notre Dame Bay', 'Notre Dame Bay Census Division'],
  ca_AABVP: ['Twillingate', 'Grand Falls'],
  ca_AACMK: ['Twillingate'],
  ca_AACUZ: ['Bay de Verde'],
  ca_AADPF: ['Notre Dame Bay', 'Notre Dame Bay Census Division'],
  ca_AADVB: ['Notre Dame Bay', 'Notre Dame Bay Census Division'],
  ca_AAEBK: ['Gander Bay', 'Notre Dame Bay', 'Notre Dame Bay Census Division'],
  ca_AAEOU: ['Humber', 'Humber District Census Division'],
  ca_AAFEO: ['Gander Bay', 'Bonavista-Twillingate', 'Notre Dame Bay', 'Notre Dame Bay Census Division'],
  ca_AAFHH: ['Notre Dame Bay', 'Notre Dame Bay Census Division'],
  ca_AAGHO: ['Fogo'],
  ca_AAGMH: ['Grand Falls', 'Twillingate'],
  ca_AAHMO: ['Fogo'],
  ca_AAHSX: ['Fogo'],
  ca_AAHYR: ['Twillingate'],
  ca_AAIIW: ['Twillingate'],
  ca_AAJUJ: ['Trinity South'],
  ca_AAKCV: ['St. Barbe'],
  ca_AAKSD: ['Notre Dame Bay Census Division'],
  ca_AALCF: ['Notre Dame Bay', 'Notre Dame Bay Census Division'],
  ca_AALTG: ['Fogo', 'Notre Dame Bay', 'Notre Dame Bay Census Division'],
  ca_AAMWC: ['St. Barbe'],
  ca_AANPS: ['Gander Bay', 'Notre Dame Bay', 'Notre Dame Bay Census Division'],
  ca_AANXH: ['Grand Falls', 'Twillingate'],
  ca_AAPBP: ['Labrador'],
  ca_AAREO: ['Bonavista', 'Bonavista North'],
  ca_AAROF: ['Trinity', 'Trinity North'],
  ca_AAROR: ['Trinity', 'Trinity North'],
  ca_AASAX: ['White Bay'],
  ca_AASJA: ['Bonavista'],
  ca_AAUKS: ['Carbonear and Bay de Verde', 'Carbonear and Bay de Verdi'],
  ca_AAWMV: ['Gander Bay'],
  ca_AAZQN: ['Twillingate', 'Herring Neck'],
  ca_ABAIC: ['Twillingate'],
  ca_ABAVE: ['Twillingate'],
  ca_ABAYW: ['Harbour Main', 'Harbour Main and Bell Island'],
  ca_ABBYC: ['White Bay'],
  ca_ABCJC: ['Twillingate', 'Herring Neck'],
  ca_ABFRL: ['Gambo', 'Bonavista'],
  ca_ABJYL: ['Notre Dame Bay', 'Notre Dame Bay Census Division'],
  ca_ACCRG: ['St. Barbe'],
  ca_ACCRH: ['St. Barbe'],
  ca_ACGAI: ['Twillingate', 'Grand Falls'],
  ca_ACTKC: ['Notre Dame Bay'],
  ca_CBLGX: ['Cape Breton South and Richmond'],
  ca_CBLHE: ['Cape Breton North and Victoria'],
  ca_CBQFA: ['Cape Breton South and Richmond'],
  ca_CBRFH: ['Cape Breton North and Victoria'],
  ca_EHHUN: ['Montréal'],
  ca_ERCAD: ['Montréal (Urban Agglomeration)'],
  ca_FADTN: ['Renfrew South'],
  ca_FALBQ: ['York Regional Municipality'],
  ca_FAOMO: ['Durham Regional Municipality'],
  ca_FAPHQ: ['Cramahe Township'],
  ca_FAYKJ: ['Toronto'],
  ca_FBLJL: ['Hamilton West', 'Hamilton Municipality'],
  ca_FBTUU: ['Durham Regional Municipality'],
  ca_FBUQL: ['York Regional Municipality'],
  ca_FCKYR: ['York Regional Municipality'],
  ca_FCSTR: ['Hamilton Municipality'],
  ca_FCTOV: ['Nipissing', 'Greater Sudbury'],
  ca_FDCON: ['Toronto'],
  ca_FDDZI: ['Toronto Municipality'],
  ca_FDGDW: ['Durham Regional Municipality'],
  ca_FDGED: ['York Regional Municipality'],
  ca_FDJFK: ['York Regional Municipality'],
  ca_FDLZV: ['Hope Township', 'Durham'],
  ca_FDORQ: ['Durham Regional Municipality'],
  ca_FDQBX: ['Toronto'],
  ca_FDSRQ: ['Parkdale', 'Toronto'],
  ca_FDWQE: ['Cramahe Township'],
  ca_FEDBA: ['Welland'],
  ca_FEEFR: ['York Regional Municipality'],
  ca_FEOLW: ['Ottawa'],
  ca_FEQSX: ['York Regional Municipality'],
  ca_HAEIZ: ['North Battleford'],
  ca_HAIIV: ['North Battleford'],
  ca_IAFFI: ['Wood Buffalo'],
  ca_IAIEV: ['Strathcona'],
  ca_JAEBN: ['Greater Vancouver Regional District'],
  ca_JBRIK: ['Greater Vancouver Regional District'],
  ca_JCCXO: ['Okanagan-Similkameen Regional District'],
  service_AAAHY: ['Notre Dame Bay', 'Notre Dame Bay Census Division'],
  service_AAKFA: ['Fogo'],
  service_AALVL: ['Bell Island'],
  service_AAPMC: ['Notre Dame Bay', 'Notre Dame Bay Census Division'],
  service_AAWBO: ['White Bay', 'St. Barbe'],
  service_ABDHV: ['Twillingate', 'Herring Neck'],
  service_ABOZY: ['Herring Neck'],
  service_ABYQQ: ['Notre Dame Bay'],
  township_FAVKE: ['Durham West'],
  township_FBQGV: ['Simcoe South'],
  township_FDCKG: ['York North'],
  township_FDVII: ['Lennox Addington'],
};

function matchingDistricts(q: Query, id: string) {
  const original = districtsByPlace[id] ?? [];
  if (q.qualifiers.length === 1) return original.concat(censusDistricts[id] ?? []);
  return original;
}

// Conditions here are stronger than a unique hit in today's index. Former
// districts and communities can share a spelling with an unrelated town.
// Library and Archives Canada, Newfoundland census finding aid.
// These names occur in multiple districts during a single census
// (1921, 1935 or 1945). One modern name alone is insufficient.
const repeatedNewfoundlandNames = [
  'anchorpoint', 'arnoldscove', 'aspencove', 'bauline', 'beachycove', 'bearcove', 'birchycove',
  'bishopscove', 'blackduckcove', 'blackhead', 'blackisland', 'blowmedown', 'boatharbour', 'bondstreet',
  'brigus', 'broadcove', 'brownscove', 'bulleystreet', 'burntcove', 'burnthead', 'burntisland',
  'caplincove', 'carnellstreet', 'carpasianroad', 'cartershill', 'catcove', 'centralstreet', 'chapelarm',
  'charlesbrook', 'circularroad', 'colonialstreet', 'corbin', 'coronationstreet', 'countryroad',
  'crossroads', 'darkcove', 'daviscove', 'deadmanscove', 'deerisland', 'doctorsharbour', 'duckworthstreet',
  'empireavenue', 'englishharbour', 'harebay', 'hareharbour', 'hatchetcove', 'hawkebay', 'haycove',
  'indiancove', 'indianharbour', 'indianpoint', 'irishtown', 'islandcove', 'islandharbour', 'kingscove',
  'kingsroad', 'lamanche', 'lancecove', 'littlebay', 'littleharbour', 'littleharboureast', 'lobsterharbour',
  'lockscove', 'locksharbour', 'longbeach', 'longcove', 'longpoint', 'longshill', 'lowercove',
  'mcdougallstreet', 'meadows', 'mercerscove', 'middlearm', 'middlebrook', 'millertown', 'monkstown',
  'mosquito', 'muddyhole', 'murphyslane', 'newharbour', 'newtown', 'northharbour', 'northriver',
  'northside', 'northwestarm', 'oldrailwaytrack', 'otterbury', 'paradise', 'pathend', 'patrickstreet',
  'penguinislands', 'perryscove', 'pinchardsisland', 'pleasantstreet', 'portugalcove', 'poundcove',
  'princesstreet', 'queensroad', 'queenstreet', 'redisland', 'redpoint', 'riverhead', 'roundharbour',
  'rushoon', 'sallyscove', 'salmoncove', 'salmonier', 'saltpond', 'sandycove', 'sandypoint', 'sealcove',
  'shipcove', 'shipharbour', 'shoalbay', 'shoalpoint', 'shoecove', 'sibleyscove', 'smoothcove',
  'southbrook', 'spencerscove', 'spillarscove', 'spoutcove', 'stbernards', 'stbrendans', 'stjosephs',
  'stleonards', 'sunnyside', 'thorburnroad', 'tiltcove', 'topsail', 'topsailroad', 'traytown', 'trinity',
  'valleyroad', 'walshssquare', 'waterstreet', 'westbay', 'wildbight', 'wildcove', 'williamscove',
  'wreckcove',
];
const needsDistrict = new Set([
  ...repeatedNewfoundlandNames.map(name => 'CA.05:' + name),
  'GB.ENG:thorley', 'GB.WLS:llanelly', 'GB.ENG:ilsington', 'CA.05:indianislands', 'CA.08:durham',
  'CA.08:york', 'CA.08:simcoe', 'CA.08:bruce', 'CA.08:grey', 'CA.08:peel',
  'CA.08:wellington', 'CA.08:hastings', 'CA.08:ontario', 'CA.08:huroneast',
]);
// A civic number or an actual suffix is required. "Church End",
// "Chapel Hill" and "Street" can themselves be settlements.
const streetPart = /^(?:#?\d[\p{L}\d -]*\s+\p{L}|(?:p\.?\s*o\.?\s*box|post office box|rue|chemin|calle|avenida)\s+)|\s(?:street|avenue|boulevard|lane|road|drive|highway|parkway|rd|st|ave|blvd|ln|dr|hwy|cemetery|graveyard|church|cathedral|hospital|chapel|crematorium|cimetière|school)\.?$/iu;
const namedCounty = /^(?:county of|county)\s+|\s+(?:county|co\.?)$/i;
const namedTown = /\s+\(town\/ville\)$/i;
const uncertainty = /[?!~;/\\@<>|]|\s(?:or|ou)\s|\b(?:possibly|probably|uncertain|unknown|unidentified|maybe|inconnu|probable|presumed|perhaps)\b/iu;
const qualifier = (v: string) => district(v.replace(/\s+&\s+/g, ' and '));
const townships = /^(?:township of\s+(.+)|(.+?)\s+(?:township|twp\.?|tp\.?))$/i;
const usTowns = /^(?:town of\s+(.+)|(.+?)\s+town)$/i;
const idOf = (value: string) => value.replaceAll('.', '_');
// Identifiable administrative or historic areas without an authoritative
// point in the atlas. Never borrow a nearby modern settlement's point.
const ontarioAreas = new Map([
  'Algoma East', 'Algoma West', 'Brant North', 'Brant South', 'Bruce East', 'Bruce North', 'Bruce South', 'Bruce West',
  'Durham East', 'Durham West', 'Elgin East', 'Elgin West', 'Essex North', 'Essex South', 'Grenville South',
  'Grey East', 'Grey North', 'Grey South', 'Grey South East', 'Hamilton East', 'Hamilton West', 'Hastings East',
  'Hastings North', 'Hastings West', 'Huron North', 'Huron South', 'Huron West', 'Kent East', 'Kent West',
  'Lambton East', 'Lambton West', 'Lanark North', 'Lanark South', 'Leeds South', 'Leeds and Grenville North',
  'Middlesex East', 'Middlesex North', 'Middlesex South', 'Middlesex West', 'Nipissing North', 'Nipissing South',
  'Norfolk North', 'Norfolk South', 'Northumberland East', 'Northumberland West', 'Northumberland and Durham',
  'Ontario North', 'Ontario South', 'Ontario West', 'Oxford North', 'Oxford South', 'Perth North', 'Perth South',
  'Peterborough East', 'Peterborough North', 'Peterborough West', 'Renfrew North', 'Renfrew South', 'Simcoe East',
  'Simcoe North', 'Simcoe South', 'Toronto East', 'Toronto North', 'Toronto South', 'Toronto West', 'Victoria North',
  'Victoria South', 'Waterloo North', 'Waterloo South', 'Wellington North', 'Wellington South', 'Wentworth North',
  'Wentworth South', 'Wentworth and Brant North', 'York East', 'York North', 'York South', 'York West',
].map(name => [key(name), name]));

const civicNames = new Map<string, [string, string]>([
  ['villageofcardinal', ['cardinal', 'ca_FAOSO']], ['cardinalvillage', ['cardinal', 'ca_FAOSO']],
  ['markhamvillage', ['markham', 'ca_FDNFZ']], ['bradfordvillage', ['bradford', 'ca_FDOCB']],
  ['peterborocity', ['peterborough', 'ca_FDGEJ']], ['torontocity', ['toronto', 'ca_FCWYG']],
  ['cityoftoronto', ['toronto', 'ca_FCWYG']], ['saultsaintemarie', ['saultstemarie', 'ca_FDZCP']],
]);

type Query = {
  index: number;
  cc: string;
  state?: string;
  qualifiers: string[];
  name: string;
  township: boolean;
  usTown: boolean;
  town: boolean;
  streetName?: string;
  street: boolean;
  historic: boolean;
  restrict?: string;
};
type Candidate = {
  state: string;
  id: string;
  label: string;
  areas: string[];
  detail: string;
  point: Point;
};

// Opaque, bounded keys for strings with no gazetteer entry. They are not
// secrets or geographic evidence. Check collisions against the exact input
// so unrelated records can never be combined on the strength of a hash.
function textId(s: string) {
  let left = 2166136261, right = 0x9e3779b9;
  for (let i = 0; i < s.length; i++) {
    left = Math.imul(left ^ s.charCodeAt(i), 16777619);
    right = Math.imul(right ^ s.charCodeAt(s.length - i - 1), 0x85ebca6b);
  }
  return 'raw_' + (left >>> 0).toString(36) + '_' + (right >>> 0).toString(36);
}

// Accept a missing country only for an independently reviewed pair.
// Neither a district nor a unique hit in the current gazetteer suffices.
// Warkworth and Harwood both occur in Northumberland on two continents.
const reviewedPairs = new Map<string, string>();
function registerPairs(region: string, context: string, towns: string[]) {
  for (const town of towns) reviewedPairs.set(key(town) + ',' + key(region), town + ', ' + context);
}
registerPairs('Wiltshire', 'Wiltshire, England', [
  'Durrington', 'Enford', 'Figheldean', 'Fittleton', 'Manningford Abbots', 'Manningford Bruce',
  'Netheravon', 'North Newnton', 'Patney', 'Upavon', 'Woodborough',
]);
registerPairs('Hampshire', 'Hampshire, England', ['Alton', 'Petersfield', 'Portsea', 'Portsea Island', 'Portsmouth']);
registerPairs('Norfolk', 'Norfolk, England', ['Castle Acre', 'Castle Rising']);
for (const district of ['Devon', 'Devonshire'])
  registerPairs(district, 'Devon, England', ['Ashcombe', 'Ilsington', 'Milton Abbot', 'Newton Abbot', 'Totnes']);
registerPairs('London', 'London, England', ['Camberwell', 'Fulham', 'Hackney', 'Stepney']);
registerPairs('Greater London', 'Greater London, England', ['Hounslow']);
registerPairs('Middlesex', 'Middlesex, England', ['Brentford', 'Edmonton']);
registerPairs('Somerset', 'Somerset, England', ['Bridgwater']);
registerPairs('Sussex', 'Sussex, England', ['Cuckfield']);
registerPairs('Buckinghamshire', 'Buckinghamshire, England', ['Stony Stratford']);
registerPairs('Selkirkshire', 'Selkirkshire, Scotland', ['Selkirk']);
registerPairs('Kinross-shire', 'Kinross-shire, Scotland', ['Milnathort']);
for (const district of ['Glamorgan', 'Glamorganshire'])
  registerPairs(district, 'Glamorgan, Wales', ['Neath', 'Pontardawe']);
registerPairs('Holland', 'North Holland, Netherlands', ['Amsterdam', 'Haarlem']);
registerPairs('Holland', 'South Holland, Netherlands', ['Delft', 'Leiden']);
registerPairs('Zeeland', 'Zeeland, Netherlands', ['Middelburg']);

// Restore a single unambiguous boundary for lookup. Never write the
// result back to the record or infer a province from the settlement.
const fullProvince = /^(.+?)\s+(Alberta|British Columbia|Manitoba|New Brunswick|Newfoundland(?: and Labrador)?|Northwest Territories|Nova Scotia|Nunavut|Ontario|Prince Edward Island|Qu[eé]bec|Saskatchewan|Yukon)$/iu;
const shortProvince = /^(.+?)\s+(AB|BC|MB|NB|NL|NT|NS|NU|ON|PE|QC|SK|YT|Ont\.?|Nfld\.?)$/i;
function qualifiedInput(value: string): string {
  const raw = value.trim();
  if (/^New Amsterdam \(now New York\)$/i.test(raw)) return 'New Amsterdam, New York, USA';
  if (raw.length > 350 || !/^[\p{L}\p{M} .,’'-]+$/u.test(raw) || uncertainty.test(raw)) return value;
  // Complete reviewed forms with missing separators. Avoid splitting
  // arbitrary town names or accepting only a surname or fragment.
  if (/^Selborne Hampshire$/i.test(raw)) return 'Selborne, Hampshire, England';
  if (/^Portsmouth Hampshire England$/i.test(raw)) return 'Portsmouth, Hampshire, England';
  if (/^Bermondsey Surrey England$/i.test(raw)) return 'Bermondsey, Surrey, England';
  const pair = raw.split(',').map(v => v.trim());
  if (pair.length === 2 && pair.every(Boolean)) {
    const reviewed = reviewedPairs.get(key(pair[0]) + ',' + key(pair[1]));
    if (reviewed) return reviewed;
    const county = pair[1].match(/^([a-z]+shire)\s+(England|Scotland|Wales)$/i);
    if (county) return [pair[0], county[1], county[2]].join(', ');
  }
  const place = raw.replace(/(?:,\s*|\s+)Canada$/i, '');
  if (place.includes(',')) return value;
  const canada = place !== raw;
  const parts = place.match(fullProvince) ?? (canada && place.match(shortProvince));
  if (!parts || streetPart.test(parts[1])) return value;
  return parts[1] + ', ' + parts[2] + (canada ? ', Canada' : '');
}

// Register the *whole* normalized jurisdiction. These are catalogue
// references, not coordinates. Aliases must subsequently pass state,
// catalogue ID, qualifier and feature-type checks in choosePlace.
type HistoricalName = [name: string, id: string, qualifiers?: string];
const historicalNames = new Map<string, HistoricalName>([
  ['CA.05:bishopfalls', ['bishopsfalls', 'ca_AABVP']],
  ['CA.05:bishopfalls,twillingate', ['bishopsfalls', 'ca_AABVP']],
  ['CA.05:botwoodville,twillingate', ['botwood', 'ca_AACMK']],
  ['CA.05:buchans', ['buchans', 'ca_ACGAI']],
  ['CA.05:carmenville', ['carmanville', 'ca_AADPF']],
  ['CA.05:changeisland', ['changeislands', 'ca_AADVB']],
  ['CA.05:chargeislands,fogo', ['changeislands', 'ca_AADVB']],
  ['CA.05:clarkes,beach', ['clarkesbeach', 'ca_AAEBH', '']],
  ['CA.05:davidsville,bonavista,twillingate', ['davidsville', 'ca_AAFEO', 'bonavistatwillingate']],
  ['CA.05:davidsville,mainpoint', ['mainpointdavidsville', 'service_ABTUA', '']],
  ['CA.05:dogbay,fogo', ['horwood', 'service_AAKFA']],
  ['CA.05:gilesport,twillingate', ['gillesport', 'ca_AAHYR']],
  ['CA.05:grandfallsstation,twillingate', ['windsor', 'ca_ABAIC']],
  ['CA.05:hoopingharbor,whitebay', ['hoopingharbour', 'ca_AAKCV']],
  ['CA.05:hoopinghr,whitebay', ['hoopingharbour', 'ca_AAKCV']],
  ['CA.05:joebatharm,fogo', ['joebattsarm', 'ca_AALCF']],
  ['CA.05:littleseldomcomeby', ['littleseldom', 'ca_AAMSI']],
  ['CA.05:mannpoint,ganderbay', ['davidsville', 'ca_AAFEO']],
  ['CA.05:noggin,cove', ['noggincove', 'service_AAPMC', '']],
  ['CA.05:norrisaim,twillingate', ['norrisarm', 'ca_AAPNF']],
  ['CA.05:norrispoint', ['norrispoint', 'ca_ACCRG']],
  ['CA.05:ocherpitcove', ['ochrepitcove', 'ca_AAQEA']],
  ['CA.05:ochrapitcove,carbonearandbaydeverdi', ['ochrepitcove', 'ca_AAQEA']],
  ['CA.05:pouchcove', ['pouchcove', 'ca_ACGAT']],
  ['CA.05:rockyharbour', ['rockyharbour', 'ca_ACCRH']],
  ['CA.05:saintjohns', ['stjohns', 'ca_ABEFS']],
  ['CA.05:saltpond,grandfalls', ['embree', 'ca_AAGMH']],
  ['CA.05:shipislandherringneck,twillingate', ['shipisland', 'ca_ABCJC', 'twillingate']],
  ['CA.05:stanthony,bight', ['stanthonybight', 'service_AAWBO', '']],
  ['CA.05:stjohnscity', ['stjohns', 'ca_ABEFS']],
  ['CA.05:townofbishopfalls', ['bishopsfalls', 'ca_AABVP']],
  ['CA.05:whoopingharbour', ['hoopingharbour', 'ca_AAKCV']],
  ['CA.05:whoopingharbour,stbarbe', ['hoopingharbour', 'ca_AAKCV']],
  ['CA.07:halifaxcity,halifax', ['halifax', 'ca_CAPHL']],
  ['CA.07:springhilltown,cumberland', ['springhill', 'ca_CBKDH']],
  ['CA.07:townofdartmouth,halifax', ['dartmouth', 'ca_CAIYJ']],
  ['CA.07:townofnorthsydney,capebretonnorthandvictoria', ['northsydney', 'ca_CBRFH']],
  ['CA.08:carrick', ['carrick', 'township_FAPBN']],
  ['CA.08:cityofowensoundriverward,greynorth', ['owensound', 'ca_FDGEE']],
  ['CA.08:colborneontario,northumberland', ['colborne', 'ca_FASBL']],
  ['CA.08:colbourne,northumberland', ['colborne', 'ca_FASBL']],
  ['CA.08:cramahe', ['cramahe', 'township_FATVK']],
  ['CA.08:ferguson,parrysounddistrict', ['ferguson', 'township_FEINA', 'parrysound']],
  ['CA.08:fredericksburg,lennoxaddington', ['fredericksburgh', 'township_FDVII', 'lennoxandaddington']],
  ['CA.08:gwillimburyeast,yorknorth', ['eastgwillimbury', 'township_FEEUB', 'york']],
  ['CA.08:gwillimburyeastest,yorknorth', ['eastgwillimbury', 'township_FEEUB', 'york']],
  ['CA.08:gwillimburywest,yorknorth', ['westgwillimbury', 'township_FDCKG', 'simcoe']],
  ['CA.08:gwillimburywestouest,yorknorth', ['westgwillimbury', 'township_FDCKG', 'simcoe']],
  ['CA.08:kingstoncity', ['kingston', 'ca_FBUUF']],
  ['CA.08:morganston,cramahetownship,northumberland', ['morganston', 'ca_FDWQE', 'northumberland']],
  ['CA.08:niagarrafalls,welland', ['niagarafalls', 'ca_FEDBA']],
  ['CA.08:nigarafalls', ['niagarafalls', 'ca_FEDBA']],
  ['CA.08:northwardbowmanville,durham', ['bowmanville', 'ca_FDGDW']],
  ['CA.08:ottawabyward,ottawa', ['ottawa', 'ca_FEOLW']],
  ['CA.08:ottawacapitalward,ottawa', ['ottawa', 'ca_FEOLW']],
  ['CA.08:ottawawellingtonward,ottawa', ['ottawa', 'ca_FEOLW']],
  ['CA.08:parkdale,ont,parkdale', ['parkdale', 'ca_FDSRQ', 'parkdale']],
  ['CA.08:parkdaletoronto,parkdale', ['parkdale', 'ca_FDSRQ']],
  ['CA.08:proton,greyeast', ['proton', 'township_FEJHO', 'grey']],
  ['CA.08:proton,greysoutheast', ['proton', 'township_FEJHO', 'grey']],
  ['CA.08:richmond,lennoxaddington', ['richmond', 'township_FEJIG', 'lennoxandaddington']],
  ['CA.08:stcatherines', ['stcatharines', 'ca_FDJFN']],
  ['CA.08:toronto,torontocentre', ['toronto', 'ca_FCWYG', 'toronto']],
  ['CA.08:toronto,torontoeast', ['toronto', 'ca_FCWYG', 'toronto']],
  ['CA.08:toronto,torontosouth', ['toronto', 'ca_FCWYG', 'toronto']],
  ['CA.08:toronto,torontowest', ['toronto', 'ca_FCWYG', 'toronto']],
  ['CA.08:toronto,yorkeast', ['toronto', 'ca_FCWYG', 'toronto']],
  ['CA.08:toronto,yorkwest', ['toronto', 'ca_FCWYG', 'toronto']],
  ['CA.08:twpsaltfleet,wentworth', ['saltfleet', 'township_FDXSV']],
  ['CA.08:wollaston', ['wollaston', 'township_FDEVI']],
  ['CA.11:nbattlefordradisson,northbattleford', ['radisson', 'ca_HAIIV', 'northbattleford']],
  ['CA.11:reginacity,regina', ['regina', 'ca_HAIMP', '']],
  ['GB.ENG:bridgewater,somerset', ['bridgwater', 'IPN0009159']],
  ['GB.ENG:fareham,farehamborough,hampshire', ['fareham', 'IPN0024774', 'fareham,hampshire']],
  ['GB.ENG:landport,portseaisland,hampshire', ['landport', 'IPN0039904', 'portsmouth,hampshire']],
  ['GB.ENG:newcastleontyne,northumberland', ['newcastleupontyne', 'IPN0050273']],
  ['GB.ENG:portsmouthtown,hampshire', ['portsmouth', 'gn_2639996']],
  ['GB.ENG:pulborough,pulborough,sussex', ['pulborough', 'IPN0057773', 'sussex']],
  ['GB.ENG:toxtethpark,lancashire', ['toxteth', 'IPN0072052']],
  ['GB.NIR:belfast,antrim', ['belfast', 'gn_2655984', 'cityofbelfast']],
  ['GB.NIR:larne,antrim', ['larne', 'gn_2644849', 'midandeastantrim']],
  ['GB.SCT:bonhill,dumbartonshire', ['bonhill', 'IPN0007416', 'dunbartonshire']],
  ['GB.SCT:edinburgh,newington,midlothian', ['edinburgh', 'IPN0023422', 'midlothian']],
  ['GB.SCT:edinburghnewgreyfriars,midlothian', ['edinburgh', 'IPN0023422']],
  ['GB.SCT:edinburghnewington,midlothian', ['edinburgh', 'IPN0023422']],
  ['GB.SCT:edinburghstjohn,midlothian', ['edinburgh', 'IPN0023422']],
  ['GB.WLS:llanelly,carmarthenshire', ['llanelli', 'IPN0105864']],
  ['IE.L:birr,kings', ['birr', 'gn_2966154', 'uibhfhaili']],
  ['IE.L:birr,offaly', ['birr', 'gn_2966154', 'uibhfhaili']],
  ['IE.L:birrcounty,offaly', ['birr', 'gn_2966154', 'uibhfhaili']],
  ['IE.L:birrkingscounty,offaly', ['birr', 'gn_2966154', 'uibhfhaili']],
  ['IE.L:crinkill,birr,kings', ['crinkill', 'gn_2965033', 'uibhfhaili']],
  ['IE.L:crinkle,birr,kings', ['crinkill', 'gn_2965033', 'uibhfhaili']],
  ['IE.L:kingsco,birr', ['birr', 'gn_2966154', 'uibhfhaili']],
  ['IE.L:kingscounty,birr', ['birr', 'gn_2966154', 'uibhfhaili']],
  ['IE.L:kingscounty,birr,offaly', ['birr', 'gn_2966154', 'uibhfhaili']],
  ['IE.L:parsonstown,kings', ['birr', 'gn_2966154', 'uibhfhaili']],
  ['IE.M:queenstown', ['cobh', 'gn_2965260', 'cork']],
  ['US.CA:sanfranciscocity', ['sanfrancisco', 'gn_5391959']],
  ['US.CA:sanfransisco', ['sanfrancisco', 'gn_5391959']],
  ['US.IL:pilot,kankakee', ['pilot', 'township_1709159819']],
  ['US.IL:sumner,kankakee', ['sumner', 'township_1709173690']],
  ['US.IN:lake,newton', ['lake', 'township_1811140968']],
  ['US.IN:pigeon,vanderburgh', ['pigeon', 'township_1816359670']],
  ['US.MA:tisbury,dukes', ['tisbury', 'usTown_2500769940']],
  ['US.ME:vanceboro', ['vanceboro', 'usTown_2302978675']],
  ['US.ME:vanceboro,washington', ['vanceboro', 'usTown_2302978675']],
  ['US.MI:indianfields,tuscola', ['indianfields', 'township_2615740440']],
  ['US.MI:mountforest,bay', ['mountforest', 'township_2601755920']],
  ['US.MI:stclairshores,macomb', ['saintclairshores', 'gn_5010978']],
  ['US.ND:perry,cavalier', ['perry', 'township_3801961740']],
  ['US.NY:bethlehem,albany', ['bethlehem', 'usTown_3600106354']],
  ['US.NY:brooklyn,newyorkcity', ['brooklyn', 'gn_5110302', 'kings']],
  ['US.NY:clarendon,orleans', ['clarendon', 'usTown_3607315880']],
  ['US.NY:fayette,seneca', ['fayette', 'usTown_3609925505']],
  ['US.NY:lenox,madison', ['lenox', 'usTown_3605341905']],
  ['US.NY:marilla,erie', ['marilla', 'usTown_3602945601']],
  ['US.NY:mohawk,montgomery', ['mohawk', 'usTown_3605747834']],
  ['US.NY:newyorkcity,kings', ['brooklyn', 'gn_5110302']],
  ['US.NY:newyorkcity,queens', ['queens', 'gn_5133273']],
  ['US.NY:parma,monroe', ['parma', 'usTown_3605556561']],
  ['US.NY:perinton,monroe', ['perinton', 'usTown_3605557221']],
  ['US.PA:letterkenny,franklin', ['letterkenny', 'township_4205542888']],
  ['US.PA:southampton,franklin', ['southampton', 'township_4205571912']],
  ['US.TN:singalmountain,hamilton', ['signalmountain', 'gn_4657633']],
  ['US.VT:monkton,addison', ['monkton', 'usTown_5000145550']],
  ['US.WA:belingham,whatcom', ['bellingham', 'gn_5786899']],
  ['US.WI:harmony,vernon', ['harmony', 'usTown_5512332725']],
]);

// An electoral district or parish has no single settlement to pin.
// Equivalent wordings share an identifier only within their jurisdiction.
const historicalAreas = new Map<string, [string, string]>();
function registerArea(state: string, code: string, label: string, ...forms: string[]) {
  for (const form of forms) historicalAreas.set(state + ':' + form, [code, label]);
}
registerArea('CA.02', 'matsqui', 'Municipality of Matsqui, British Columbia, Canada',
  'matsquimunicipality,fraservalley', 'municipalityofmatsqui');
registerArea('CA.02', 'southvancouver', 'Municipality of South Vancouver, British Columbia, Canada',
  'municipalitysouthvancouver,vancouversouth', 'southvancouvermunicipality,vancouversouth', 'municipalityofsouthvancouver');
registerArea('CA.03', 'argylelisgar', 'Argyle, Lisgar, Manitoba, Canada',
  'argyle,lisgar');
registerArea('CA.03', 'shoal_lake_rm', 'Rural Municipality of Shoal Lake, Manitoba, Canada',
  'rmofshoallake', 'rmshoallake', 'ruralmunicipalityofshoallake');
registerArea('CA.03', 'shoallake_marquette', 'Shoal Lake, Marquette, Manitoba, Canada',
  'shoallake,marquette');
registerArea('CA.03', 'silvercreekmarquette', 'Silver Creek, Marquette, Manitoba, Canada',
  'silvercreek,marquette');
registerArea('CA.03', 'southcypress', 'South Cypress Rural Municipality, Manitoba, Canada',
  'southcypress,macdonald', 'southcypressmunicipality,macdonald', 'southcypressruralmunicipality');
registerArea('CA.05', 'barrdisland', 'Barr’d Island, Newfoundland and Labrador, Canada',
  'barrdisland');
registerArea('CA.05', 'bonavistanorth', 'Bonavista North, Newfoundland and Labrador, Canada',
  'bonavistanorth');
registerArea('CA.05', 'bonavistasouth', 'Bonavista South, Newfoundland and Labrador, Canada',
  'bonavistasouth');
registerArea('CA.05', 'conceptionbay', 'Conception Bay, Newfoundland and Labrador, Canada',
  'conceptionbay');
registerArea('CA.05', 'cornerbrookwest_humber', 'Corner Brook West, Humber, Newfoundland and Labrador, Canada',
  'cornerbrookwest,humber', 'cornerbrookw,humber');
registerArea('CA.05', 'cow_head_harbour', 'Cow Head Harbour, Newfoundland and Labrador, Canada',
  'cowheadharbour');
registerArea('CA.05', 'curling', 'Curling, Newfoundland and Labrador, Canada',
  'curling', 'curling,stgeorgesportauport', 'curling,humber');
registerArea('CA.05', 'dogbay', 'Dog Bay, Newfoundland and Labrador, Canada',
  'dogbay', 'dogbay,twillingate');
registerArea('CA.05', 'farmersarm_twillingate', 'Farmers Arm, Twillingate, Newfoundland and Labrador, Canada',
  'farmersarm,twillingate');
registerArea('CA.05', 'fogoislandcentre_notredamebay', 'Fogo Island Centre, Notre Dame Bay, Newfoundland and Labrador, Canada',
  'fogoislandcentre,notredamebaycensusdivision', 'fogoislandcentre,notredamebay');
registerArea('CA.05', 'georges_point', 'George’s Point, Fogo, Newfoundland and Labrador, Canada',
  'georgespoint,fogo');
registerArea('CA.05', 'halls_bay', 'Halls Bay, Twillingate, Newfoundland and Labrador, Canada',
  'hallsbay,twillingate');
registerArea('CA.05', 'humber', 'Humber, Newfoundland and Labrador, Canada',
  'humber');
registerArea('CA.05', 'humbermouth', 'Humbermouth, Newfoundland and Labrador, Canada',
  'humbermouth', 'humbermouth,humber', 'humbermouth,stgeorgesportauport');
registerArea('CA.05', 'indianpoint_twillingate', 'Indian Point, Twillingate, Newfoundland and Labrador, Canada',
  'indianpoint,twillingate');
registerArea('CA.05', 'islandcove_fogo', 'Island Cove, Fogo, Newfoundland and Labrador, Canada',
  'islandcove,fogo');
registerArea('CA.05', 'lionsden_fogo', 'Lions Den, Fogo, Newfoundland and Labrador, Canada',
  'lionsden,fogo');
registerArea('CA.05', 'littleharbour_fogo', 'Little Harbour, Fogo, Newfoundland and Labrador, Canada',
  'littleharbour,fogo');
registerArea('CA.05', 'lockscove_fogo', 'Lock’s Cove, Fogo, Newfoundland and Labrador, Canada',
  'lockescove,fogoisland', 'lockescove,fogo');
registerArea('CA.05', 'middlebattery_stjohnseast', 'Middle Battery, St. John\'s East, Newfoundland and Labrador, Canada',
  'middlebattery,stjohnseast');
registerArea('CA.05', 'mulleyscove_baydeverde', 'Mulleys Cove, Bay de Verde, Newfoundland and Labrador, Canada',
  'mulleyscove', 'mulleyscove,baydeverde', 'mulleyscove,carbonearandbaydeverde',
  'mulleyscove,carbonearandbaydeverdi');
registerArea('CA.05', 'northside_twillingate', 'North Side, Twillingate, Newfoundland and Labrador, Canada',
  'northside,twillingate');
registerArea('CA.05', 'notredamebay', 'Notre Dame Bay, Newfoundland and Labrador, Canada',
  'notredamebay', 'notredamebay,fogo', 'notredamebay,fogoisland');
registerArea('CA.05', 'portauxbasques', 'Port aux Basques, Newfoundland and Labrador, Canada',
  'portauxbasques');
registerArea('CA.05', 'salmon_cove_arm', 'Salmon Cove Arm, Port Rexton, Newfoundland and Labrador, Canada',
  'salmoncovearm,portrexton');
registerArea('CA.05', 'saltharbourisland_twillingate', 'Salt Harbour Island, Twillingate, Newfoundland and Labrador, Canada',
  'saltharbourisland,twillingate');
registerArea('CA.05', 'saltisland_ganderbay', 'Salt Island, Gander Bay, Newfoundland and Labrador, Canada',
  'saltisland,ganderbay');
registerArea('CA.05', 'stjohnseast', 'St. John\'s East, Newfoundland and Labrador, Canada',
  'stjohnseast');
registerArea('CA.05', 'stjohnswest', 'St. John\'s West, Newfoundland and Labrador, Canada',
  'stjohnswest');
registerArea('CA.05', 'trinityconception', 'Trinity–Conception, Newfoundland and Labrador, Canada',
  'trinityconception');
registerArea('CA.05', 'trinitysouth', 'Trinity South, Newfoundland and Labrador, Canada',
  'trinitysouth');
registerArea('CA.05', 'troutrivercove', 'Trout River Cove, Newfoundland and Labrador, Canada',
  'troutrivercove');
registerArea('CA.05', 'twillingate_fogo', 'Twillingate and Fogo, Newfoundland and Labrador, Canada',
  'twillingateandfogo', 'twillingate,fogo', 'fogo,twillingate');
registerArea('CA.05', 'westernbaynorth_carbonear', 'Western Bay North, Carbonear, Newfoundland and Labrador, Canada',
  'westernbaynorth', 'westernbaynorth,carbonearandbaydeverde', 'westernbaynorth,carbonear');
registerArea('CA.05', 'westernbaysouth_carbonear', 'Western Bay South, Carbonear, Newfoundland and Labrador, Canada',
  'westernbaysouth', 'westernbaysouthside');
registerArea('CA.05', 'whitebay', 'White Bay, Newfoundland and Labrador, Canada',
  'whitebay');
registerArea('CA.05', 'wildcove_seldom', 'Wild Cove, Seldom, Newfoundland and Labrador, Canada',
  'wildcove,seldom');
registerArea('CA.08', 'caledoncardwell', 'Caledon, Cardwell, Ontario, Canada',
  'caledon,cardwell');
registerArea('CA.08', 'dorchestersouth', 'South Dorchester Township, Ontario, Canada',
  'dorchestersouth,middlesexeast', 'dorchestersouthsud,middlesexeast', 'dorchestersouth,elgineast',
  'southdorchestertownship');
registerArea('CA.08', 'garafraxawest', 'West Garafraxa Township, Ontario, Canada',
  'garafraxawest,wellingtoncentre', 'garafraxawestouest,wellingtoncentre', 'westgarafaxa,wellingtonnorth',
  'garafraxawest,wellingtonnorth', 'westgarafraxa,wellingtonnorth', 'westgarafraxa,wellingtoncentre',
  'westgarafraxatownship');
registerArea('CA.08', 'harcourtdudleydysart', 'Harcourt, Dudley and Dysart, Ontario, Canada',
  'harcourt,dudleyanddysart,peterborougheast', 'harcourt,dudleyanddysart');
registerArea('CA.08', 'markham_york', 'Markham, York, Ontario, Canada',
  'markham,york');
registerArea('CA.08', 'markham_york_east', 'Markham, York East, Ontario, Canada',
  'markham,yorkeast');
registerArea('CA.08', 'torontoeast', 'Toronto East, Ontario, Canada',
  'torontoeast,torontoeast');
registerArea('CA.11', 'bonecreek_rm', 'Rural Municipality of Bone Creek, Saskatchewan, Canada',
  'bonecreekmunicipality,swiftcurrent', 'ruralmunicipalityofbonecreek');
registerArea('CA.11', 'insinger_rm', 'Rural Municipality of Insinger, Saskatchewan, Canada',
  'insingermunicipality,mackenzie', 'ruralmunicipalityofinsinger');
registerArea('CA.11', 'newcombe_rm', 'Rural Municipality of Newcombe, Saskatchewan, Canada',
  'newcombemunicipality,kindersley', 'ruralmunicipalityofnewcombe');
registerArea('GB.ENG', 'bermondsey_st_james', 'St James, Bermondsey, England',
  'bermondseystjames', 'stjames,bermondsey', 'bermondsey,stjames,surrey',
  'bermondseystjames,surrey', 'bermondseystjames,london');
registerArea('GB.ENG', 'bermondsey_st_mary_magdalen', 'St Mary Magdalen, Bermondsey, England',
  'bermondseystmarymagdalen', 'bermondseystmarymagdalen,surrey', 'bermondseystmarymagdalen,london',
  'bermondseystmarymagdalene', 'bermondseystmarymagdalene,surrey', 'bermondseystmarymagdalene,london',
  'stmarymagdalenbermondsey', 'stmarymagdalenbermondsey,surrey', 'stmarymagdalenbermondsey,london',
  'stmarymagdalenebermondsey', 'stmarymagdalenebermondsey,surrey', 'stmarymagdalenebermondsey,london',
  'stmarymagdalen,bermondsey', 'stmarymagdalen,bermondsey,surrey', 'stmarymagdalen,bermondsey,london',
  'stmarymagdalene,bermondsey', 'stmarymagdalene,bermondsey,surrey', 'stmarymagdalene,bermondsey,london');
registerArea('GB.ENG', 'bristol_philip_jacob_in', 'St Philip and St Jacob In, Bristol, England',
  'bristolstphilipandjacobin,gloucestershire', 'bristolstphilipandstjacobin,gloucestershire', 'stphilipandstjacobin,bristol');
registerArea('GB.ENG', 'deptford_st_paul', 'St Paul, Deptford, London, England',
  'stpaul,deptford,london', 'deptfordstpaul,london', 'stpauldeptford,london');
registerArea('GB.ENG', 'dover_st_mary', 'St Mary, Dover, Kent, England',
  'doverstmary,kent', 'stmary,dover,kent');
registerArea('GB.ENG', 'drayton_in_hales', 'Drayton in Hales, Shropshire, England',
  'draytoninhales,shropshire');
registerArea('GB.ENG', 'horselydown_southwark', 'Horselydown, Southwark, England',
  'horselydown,surrey', 'stjohnhorselydown,surrey', 'stjohnhorselydown,london',
  'southwarkstjohnhorselydown,surrey', 'southwarkstjohnhorselydown,london', 'horsleydown,surrey',
  'stjohnhorsleydown,surrey', 'stjohnhorsleydown,london', 'southwarkstjohnhorsleydown,surrey',
  'southwarkstjohnhorsleydown,london', 'horslydown,surrey', 'stjohnhorslydown,surrey',
  'stjohnhorslydown,london', 'southwarkstjohnhorslydown,surrey', 'southwarkstjohnhorslydown,london');
registerArea('GB.ENG', 'mamhead_devon', 'Mamhead, Devon, England',
  'mamhead,devon');
registerArea('GB.ENG', 'newington_st_mary', 'St Mary, Newington, Southwark, England',
  'stmary,newington,surrey', 'stmary,newington,london', 'saintmary,newington,surrey',
  'saintmary,newington,london', 'stmarys,newington,surrey', 'stmarys,newington,london',
  'stmarynewington,surrey', 'stmarynewington,london', 'newingtonstmary,surrey',
  'newingtonstmary,london', 'stmary,newington,southwark');
registerArea('GB.ENG', 'taunton_st_james', 'St James, Taunton, Somerset, England',
  'tauntonstjames,somerset', 'taunton,stjames,somerset', 'stjames,taunton,somerset');
registerArea('GB.ENG', 'thorley_hertfordshire', 'Thorley, Hertfordshire, England',
  'thorley,hertfordshire');
registerArea('GB.SCT', 'selkirkshire', 'Selkirkshire, Scotland',
  'selkirkshire');
registerArea('GB.WLS', 'brecknockshire', 'Brecknockshire, Wales',
  'breconshire', 'brecknockshire');
registerArea('GB.WLS', 'cardiff_st_mary', 'St Mary, Cardiff, Wales',
  'cardiffstmary,glamorgan', 'stmary,cardiff');
registerArea('IE.L', 'birr_rural', 'Birr Rural, Offaly, Ireland',
  'birrrural,kings', 'birrrural,offaly');
registerArea('IE.L', 'birr_urban', 'Birr Urban, Offaly, Ireland',
  'birrurban,kings', 'birrurban,offaly');
registerArea('IE.L', 'kings_county', 'Offaly, Ireland',
  'kingscounty', 'offaly');
registerArea('IE.L', 'queens_county', 'Laois, Ireland',
  'queenscounty', 'laois');
registerArea('IE.M', 'bishopstown_cork', 'Bishopstown, Cork, Ireland',
  'bishopstown,cork');
registerArea('US.NY', 'new_amsterdam', 'New Amsterdam, New York, United States',
  'newamsterdam');

// Demarcations used on the original census returns. Project only the
// named parent locality. The caller retains the complete original text.
const censusDivisions = new Map<string, string>([
  ['charlottetown ward 5 west, queens, prince edward island, ca', 'Charlottetown, Queens'],
  ['glace bay ward 1, cape breton south and richmond, nova scotia, ca', 'Glace Bay, Cape Breton South and Richmond'],
  ['glace bay ward 5, cape breton south and richmond, nova scotia, ca', 'Glace Bay, Cape Breton South and Richmond'],
  ['halifax (city/cité) ward/quartier no 5, halifax (city/cité), nova scotia, ca', 'Halifax, Halifax'],
  ['innisfil township (sub div no 10), simcoe south, ontario, ca', 'Innisfil Township, Simcoe South'],
  ['tecumseth township (sub div 1), simcoe south, ontario, ca', 'Tecumseth Township, Simcoe South'],
  ['tecumseth tp (sub division no 2), simcoe south, ontario, ca', 'Tecumseth Township, Simcoe South'],
  ['toronto (centre) (city/cité) ward/quartier no 3, toronto (centre) (city/cité), ontario, ca', 'Toronto, Toronto'],
  ['toronto ward 4, toronto west, ontario, ca', 'Toronto, Toronto West'],
  ['toronto (west/ouest) (city/cité) ward/quartier no 6, toronto (west/ouest) (city/cité), ontario, ca', 'Toronto, Toronto'],
  ['brooklyn assembly district 12, kings, new york, us', 'Brooklyn, Kings'],
  ['san francisco assembly district 30, san francisco, california, us', 'San Francisco, San Francisco'],
  ['sudbury (town/ville) fournier (ward/quartier), nipissing, ontario, ca', 'Sudbury, Nipissing'],
  ['montréal (city/cité) saint-antoine (ward/quartier), montréal (city/cité), quebec, ca', 'Montréal, Montréal'],
  ['montréal (city/cité) saint-antoine (ward/quartier), montréal (city/cité), québec, ca', 'Montréal, Montréal'],
]);
function censusLocality(parts: string[]) {
  if (parts.length !== 4) return;
  const [place, county, state, country] = parts;
  if (/^(?:US[A]?|United States(?: of America)?)$/i.test(country)) {
    // A numbered ward is not a house number. Only apply this to reviewed
    // cities within their own counties. The atlas must still agree.
    const ward = place.match(/^([a-z .'-]+?) Ward (?:0?[1-9]|[1-9]\d)$/i);
    if (ward && wardCities.has([key(ward[1]), qualifier(county), key(state)].join(','))) {
      parts[0] = ward[1];
      return;
    }
  }
  if (!/^(?:Canada|USA|United States)$/i.test(country)) return;
  const lookup = parts.slice(0, 3).join(', ').toLowerCase();
  const target = censusDivisions.get(lookup + (key(country) === 'canada' ? ', ca' : ', us'));
  if (target) parts.splice(0, 2, ...target.split(', '));
}
const wardCities = new Set([
  'albion,calhoun,michigan', 'bellingham,whatcom,washington', 'bismarck,burleigh,northdakota',
  'boston,suffolk,massachusetts', 'brooklyn,kings,newyork', 'buffalo,erie,newyork',
  'cambridge,middlesex,massachusetts', 'chelsea,suffolk,massachusetts', 'detroit,wayne,michigan',
  'eastcleveland,cuyahoga,ohio', 'everett,middlesex,massachusetts', 'fortwayne,allen,indiana',
  'gloucester,essex,massachusetts', 'hammond,lake,indiana', 'jackson,jackson,michigan',
  'medford,middlesex,massachusetts', 'newton,middlesex,massachusetts', 'rochester,monroe,newyork',
  'somerville,middlesex,massachusetts',
]);


function parsePlaces(input: string[], data: Gazetteer, answer: PlaceResolution[]) {
  const [countries, states, , , points] = data;
  const names = countryNames(countries);
  const divisions = new Map<string, string>();
  const spelledOut = new Map<string, string>();
  for (const [state, values] of Object.entries(states)) {
    const cc = state.slice(0, 2);
    for (const name of [...values, ...(regionalNames[state] ?? [])]) {
      if (!name) continue;
      const lookup = cc + key(name);
      divisions.set(lookup, divisions.has(lookup) && divisions.get(lookup) !== state ? '' : state);
    }
    if (cc === 'CA' || cc === 'US') spelledOut.set(key(values[0]), state);
  }
  for (const [alias, id] of homeNations) divisions.set('GB' + alias, id);
  spelledOut.set('newfoundland', 'CA.05');
  const queries: Query[] = [];
  input.forEach((value, index) => {
    const entry = answer[index];
    const raw = value.trim();
    if (!raw || raw.length > 350) return;
    // Empty interior comma fields carry no geographical assertion. Do
    // not accept an empty lead or tail as a replacement for a country.
    if (/^,|,$/.test(raw)) return;
    // Accept an omitted comma only at a complete province boundary.
    // A town, country code or fragment alone supplies no province.
    const separated = raw.replace(/\s+(canada|united states|usa)$/i, ', $1');
    const withCountry = /,\s*(?:canada|united states|usa)$/i.test(raw) ? raw :
      spelledOut.has(key(separated.split(',').at(-2) ?? '')) ? separated : raw;
    const parts = withCountry.split(',').map(s => s.trim()).filter(Boolean);
    const street = streetPart.test(parts[0]) || (/^#?\d{1,4}[a-z]?$/i.test(parts[0]) && parts.length > 2);
    const streetName = street && !/\d/.test(parts[0]) ? key(parts[0]) : undefined;
    if (street) {
      entry.kind = 'address';
      entry.basis = 'address-only';
      const prefix = parts.shift()!;
      // Some imports use commas inside the civic address. Only consume
      // a short street prefix terminated by an actual street designation.
      if (/^#?\d+[a-z]?$/i.test(prefix)) {
        const end = parts.slice(0, 3).findIndex(p => /^(?:.*\s)?(?:st|rd|street|road|ave|avenue|blvd|boulevard|lane|drive)\.?$/i.test(p));
        if (end !== -1) parts.splice(0, end + 1);
        else return;
      }
    }
    // Examine the municipal name only after extracting the street.
    const before = parts[0];
    censusLocality(parts);
    // Bilingual district modifiers from Canadian census tables.
    const cleaned = (parts[0] === before ? raw : raw.slice(0, raw.lastIndexOf(before)) + parts.join(', ')).replace(/\((east\/est|west\/ouest|north\/nord|south\/sud|town\/ville)\)/gi, '');
    if (uncertainty.test(cleaned)) {
      entry.basis = 'uncertain-text';
      entry.region = null;
      return;
    }
    if (!parts.length || parts.length > 6 || parts.some(p => !key(p) || /[#\p{N}]/u.test(p))) return;
    const tail = key(parts.pop()!);
    const nation = homeNations.get(tail);
    const primary = nation ? 'GB' : names.get(tail);
    // A full province/state in the last position supports a matched
    // town. Bare postal abbreviations and cities do not imply a country.
    const province = !primary && parts.length ? spelledOut.get(tail) : undefined;
    const cc = primary || province?.slice(0, 2);
    if (!cc || uncertainCountry.has(tail)) { entry.basis = 'missing-context'; return; }
    const terminal = key(parts.at(-1) ?? '');
    const explicit = !province && !nation ? divisions.get(cc + terminal) : undefined;
    let state = province ?? nation ?? explicit;
    const historical = cc === 'CA' && ['canadawest', 'uppercanada', 'canadawestontario'].includes(terminal);
    if (historical) state = 'CA.08';
    if (explicit || historical) parts.pop();
    if (state === 'CA.05' && key(parts.at(-1) ?? '') === 'newfoundland' &&
        (parts.length === 1 || key(parts[0]) !== 'newfoundland')) parts.pop();
    if (!parts.length) {
      if (street || historical) return;
      const code = state ?? cc;
      const point = points[code];
      if (!point) return;
      const label = [state && states[state]?.[0], countries[cc]?.[0]].filter(Boolean).join(', ');
      const region: Region = { x: point[0], y: point[1], area: true, level: state ? 'region' : 'country', label };
      answer[index] = { id: 'area_' + idOf(code), label, kind: 'area', region, match: region, basis: region.level };
      return;
    }
    if (cc === 'GB' && !state && parts.length === 2 && key(parts[0]) === 'portseaisland' &&
        key(parts[1]) === 'hampshire') state = 'GB.ENG';
    if (state === 'CA.05' && parts.length === 2 && /^Fogo Dist(?:rict)?\.?$/i.test(parts[0]) &&
        key(parts[1]) === 'islandharbour') parts.splice(0, 2, parts[1], 'Fogo');
    const town = namedTown.test(parts[0]);
    const first = parts.shift()!.replace(namedTown, '');
    if (state?.startsWith('CA.')) {
      for (const [i, part] of parts.entries()) {
        parts[i] = part.replace(/\((east|west|north|south)\/(?:est|ouest|nord|sud)\)$/i, '$1');
      }
    }
    const township = (cc === 'CA' || cc === 'US') && first.match(townships);
    const usTown = cc === 'US' && first.match(usTowns);
    let name = key(township ? township[1] || township[2] : usTown ? usTown[1] || usTown[2] : first);
    // Washington is a Maine county here. The presence of a state
    // namesake must remain a conflict for unreviewed combinations.
    if (state === 'US.ME' && name === 'vanceboro' && parts.length === 1 && /^Washington$/i.test(parts[0]))
      parts[0] = 'Washington County';
    // Never reinterpret a conflicting jurisdiction as a same-named county.
    // A supplied "Ontario County" in New York is distinct from "Ontario".
    if (parts.some(p => {
      const k = key(p);
      const other = spelledOut.get(k) ?? homeNations.get(k);
      return (other && other !== state) || (names.has(k) && names.get(k) !== cc);
    }) || (!state && !parts.length && (spelledOut.has(name) || homeNations.has(name) || names.has(name)))) {
      entry.basis = 'conflicting-context';
      return;
    }
    const qualifiers = parts.map(p => {
      // Only correct a known county spelling in context. The resulting
      // name still has to match the exact settlement's public district.
      if (state === 'CA.08' && /^(Northumberland|Durham) Country$/i.test(p)) return key(p.split(' ')[0]);
      if (state === 'CA.05' && /^Fogo Dist(?:rict)?\.?$/i.test(p)) return 'fogo';
      if (state === 'GB.ENG' && /^Devonshire$/i.test(p)) return 'devon';
      if (state === 'GB.WLS' && /^Glamorganshire$/i.test(p)) return 'glamorgan';
      return qualifier(p);
    });
    if (qualifiers.length > 2 || qualifiers.includes('')) return;
    if (cc === 'US' && name === 'newyork') {
      if (state !== 'US.NY') return;
      name = 'newyorkcity';
    }
    if (cc === 'US' && name === 'washingtondc') {
      if (state && state !== 'US.DC') return;
      state = 'US.DC';
      name = 'washington';
    }
    // Historical Hare Bay on Fogo Island became Deep Bay. The modern
    // municipality Hare Bay is on Bonavista Bay and has its own ID.
    let restrict: string | undefined;
    const form = [name, ...qualifiers].join(',');
    if (cc === 'IE' && !state) {
      // Historical county text sometimes supplies the province. Only
      // reviewed complete Irish forms can use this shortcut.
      const provinces = ['IE.L', 'IE.M', 'IE.C', 'IE.U'].filter(code =>
        historicalNames.has(code + ':' + form) || historicalAreas.has(code + ':' + form));
      if (provinces.length === 1) state = provinces[0];
    }
    const reviewed = state && historicalNames.get(state + ':' + form);
    if (reviewed && !township && !usTown && !town && !historical) {
      [name, restrict] = reviewed;
      if (reviewed[2] !== undefined) qualifiers.splice(0, qualifiers.length, ...(reviewed[2] ? reviewed[2].split(',') : []));
    }
    if (state === 'CA.05' && name === 'harebay' && qualifiers.some(q => ['fogo', 'fogoisland'].includes(q))) {
      name = 'deepbay';
      restrict = 'ca_AAFHH';
    }
    // Coburg is independently registered in New Brunswick and Germany.
    // Only Ontario has an explicit spelling rule. All additional
    // qualifiers must still agree with the town in Northumberland.
    if (state === 'CA.08' && name === 'coburg') {
      name = 'cobourg';
      restrict = 'ca_FARXE';
    }
    if (cc === 'CA' && !state && name === 'coburg' && !qualifiers.length) {
      entry.basis = 'ambiguous';
      return;
    }
    if (state === 'CA.08') {
      // Civic designations only disambiguate the registered community
      // when specifically attested, e.g. Markham Village vs Township.
      const civic = civicNames.get(name);
      if (civic) [name, restrict] = civic;
    }
    if (state === 'CA.05' && name === 'harbourbreton' && qualifiers.length === 2 &&
        ['fortune', 'fortunebay'].includes(qualifiers[0]) && qualifiers[1] === 'burgeoandlapoile') {
      // The 1935 census has a single compound district. Never accept
      // either fragment independently as evidence of a place.
      qualifiers.splice(0, 2, 'fortunebayburgeoandlapoile');
    }
    if (state === 'CA.05' && name === 'millertownjc' && qualifiers.includes('grandfalls')) {
      name = 'millertownjunction';
      restrict = 'ca_AAOJM';
    }
    if (state === 'CA.05' && name === 'cookshr' && qualifiers.includes('whitebay')) {
      name = 'cooksharbour';
      restrict = 'ca_AAUZK';
    }
    if (state === 'GB.ENG' && name === 'portseatown' && qualifiers.includes('hampshire')) {
      name = 'portsea';
      restrict = 'IPN0057131';
    }
    if (state === 'CA.05' && name === 'changeisland' && qualifiers.includes('fogo')) {
      name = 'changeislands';
      restrict = 'ca_AADVB';
    }
    if (state === 'CA.08' && name === 'oshawa' && qualifiers[0] === 'ontarosouth') {
      qualifiers[0] = 'ontariosouth';
      restrict = 'ca_FDMOP';
    }
    if (state === 'CA.05' && name === 'jacksonarm') {
      name = 'jacksonsarm';
      restrict = 'ca_AAKWW';
    }
    if (state === 'CA.05' && qualifiers.some(q => q === 'fogo' || q === 'fogoisland')) {
      if (name === 'indianisland') { name = 'indianislands'; restrict = 'ca_ABFCN'; }
      if (name === 'barrdisland') { name = 'barrdislands'; restrict = 'ca_AAAUP'; }
    }
    if (state === 'GB.WLS' && ['llanguick', 'llanguicke'].includes(name) &&
        qualifiers.some(q => q === 'glamorgan' || q === 'glamorganshire')) {
      name = 'llangiwg';
      restrict = 'IPN0042891';
    }
    if (state === 'CA.05' && name === 'mannpoint' && qualifiers.includes('fogo')) {
      name = 'davidsville';
      restrict = 'ca_AAFEO';
    }
    if (state === 'GB.SCT' && ['edinburghstcuthberts', 'edinburghstcuthbert'].includes(name) && qualifiers.includes('midlothian')) {
      name = 'edinburgh';
      restrict = 'IPN0023422';
    }
    if (cc === 'GB' && qualifiers.includes('hampshire') && (name === 'headley' ||
        (['stmarys', 'saintmarys'].includes(name) && !qualifiers.includes('portsea')))) {
      entry.basis = 'ambiguous';
      return;
    }
    if (historical && !qualifiers.length) return;
    if (state === 'CA.05' && qualifiers.includes('fogoislanddistrict')) {
      qualifiers[qualifiers.indexOf('fogoislanddistrict')] = 'fogoisland';
    }
    queries.push({ index, cc, state, qualifiers, name,
      township: !!township || !!restrict?.startsWith('township_'),
      usTown: !!usTown || !!restrict?.startsWith('usTown_'),
      town, streetName, street, historic: historical, restrict });
  });
  return queries;
}

// Accept only a whole qualified name and independently reviewed equivalents.
function areaWithoutPoint(q: Query) {
  if (!q.state || q.street || q.town || q.usTown || q.restrict) return;
  if (q.township) {
    if (q.qualifiers.length) return;
    const row = historicalAreas.get(q.state + ':' + q.name + 'township');
    return row && { id: 'named_' + idOf(q.state) + '_' + row[0], label: row[1] };
  }
  if (q.historic && !(q.name === 'markham' && q.qualifiers.join(',') === 'york')) return;
  const only = (...parts: string[]) => q.qualifiers.length > 0 && q.qualifiers.every(a => parts.includes(a));
  const named = (code: string, label: string) => ({ id: 'named_' + idOf(q.state!) + '_' + code, label });
  const area = historicalAreas.get(q.state + ':' + [q.name, ...q.qualifiers].join(','));
  if (area) return named(area[0], area[1]);
  if (q.state === 'CA.08' && !q.qualifiers.length) {
    const district = ontarioAreas.get(q.name);
    if (district) return named(q.name, district + ', Ontario, Canada');
  }
  if (q.state === 'CA.05') {
    if (!q.qualifiers.length && ['fogodist', 'fogodistrict'].includes(q.name))
      return named('fogo_district', 'Fogo District, Newfoundland and Labrador, Canada');
    if (q.name === 'westernbaysouth' && only('carbonear', 'carbonearandbaydeverde', 'carbonearandbaydeverdi'))
      return named('westernbaysouth_carbonear', 'Western Bay South, Carbonear, Newfoundland and Labrador, Canada');
    if (q.name === 'horwoodnorth' && only('fogo'))
      return named('horwoodnorth_fogo', 'Horwood North, Fogo, Newfoundland and Labrador, Canada');
    if (q.name === 'dogbaywest' && only('twillingate'))
      return named('dogbaywest_twillingate', 'Dog Bay West, Twillingate, Newfoundland and Labrador, Canada');
    if (q.name === 'petersarm' && only('twillingate'))
      return named('petersarm_twillingate', 'Peters Arm, Twillingate, Newfoundland and Labrador, Canada');
    if (q.name === 'lockscove' && only('fogo', 'fogoisland'))
      return named('lockscove_fogo', "Lock’s Cove, Fogo, Newfoundland and Labrador, Canada");
    if (q.name === 'raggedpoint' && only('twillingate'))
      return named('raggedpoint_twillingate', 'Ragged Point, Twillingate, Newfoundland and Labrador, Canada');
  }
  if (q.state === 'GB.WLS' && !q.qualifiers.length && ['glamorgan', 'glamorganshire'].includes(q.name))
    return named('glamorgan', 'Glamorgan, Wales');
  if (q.state === 'GB.ENG') {
    if (q.name === 'portseaisland' && only('hampshire'))
      return named('portsea_island', 'Portsea Island, Hampshire, England');
    if (['saintmarys', 'stmarys'].includes(q.name) && q.qualifiers.join(',') === 'portsea,hampshire')
      return named('stmarys_portsea', 'St Mary’s, Portsea, Hampshire, England');
    if (!q.qualifiers.length) {
      if (q.name === 'middlesex') return named('middlesex', 'Middlesex, England');
      if (q.name === 'sussex') return named('sussex', 'Sussex, England');
      if (q.name === 'yorkshire') return named('yorkshire', 'Yorkshire, England');
      if (['yorkshirewestriding', 'westridingofyorkshire'].includes(q.name))
        return named('yorkshire_west', 'West Riding of Yorkshire, England');
    }
    if (['tormoham', 'tormohun'].includes(q.name) && only('devon', 'devonshire'))
      return named('tormoham_devon', 'Tormoham, Devon, England');
    if (['horsleydown', 'horselydown', 'horslydown'].includes(q.name) &&
        only('london', 'southwark', 'surrey', 'stjohn') && q.qualifiers.some(a => a === 'london' || a === 'southwark'))
      return named('horselydown_southwark', 'Horselydown, Southwark, England');
    if (q.name === 'ilsington' && only('devon', 'devonshire'))
      return named('ilsington_devon', 'Ilsington, Devon, England');
    if (q.name === 'newington' && only('london', 'southwark') && q.qualifiers.includes('london'))
      return named('newington_london', 'Newington, London, England');
  }
}

// Keep namesakes distinct when a resolved place is displayed on its own.
const censusContext = new Map([
  ['ca_ABFRL', 'Bonavista'], ['ca_AAREO', 'Bonavista'],
  ['ca_AASAX', 'White Bay'], ['ca_AAUKS', 'Carbonear and Bay de Verde'],
]);

function choosePlace(q: Query, options: Candidate[], data: Gazetteer, entry: PlaceResolution) {
  const [countries, states] = data;
  const choices = options.filter(o => !q.state || q.state === o.state);
  const selection = choices.filter(o => {
    if (q.restrict && o.id !== q.restrict) return false;
    // Haldimand is also registered as a municipality. Use the county
    // area for every spelling, including "County of Haldimand".
    if (o.id === 'ca_FEVUB') return false;
    if (q.township && !o.id.startsWith('township_')) return false;
    if (q.usTown && !o.id.startsWith('usTown_')) return false;
    if (o.id.startsWith('usTown_') && !q.usTown) return false;
    if (q.cc === 'US' && o.id.startsWith('township_') && !q.township) {
      // These Jasper County names identify the active townships in the
      // county register. Do not generalize to unrelated counties.
      if (q.state !== 'US.IN' || !q.qualifiers.includes('jasper') ||
          !['township_1807339222', 'township_1807377372', 'township_1807379640'].includes(o.id)) return false;
    }
    if (q.town && /^(township|service)_/.test(o.id)) return false;
    // Omitted 'Township' is acceptable only when an independent county
    // or riding identifies the area, and no same-named town also fits.
    if (!q.township && o.id.startsWith('township_') && !q.qualifiers.length) return false;
    const historic = matchingDistricts(q, o.id).map(qualifier);
    return q.qualifiers.every(a => o.areas.some(b => qualifier(b) === a) || historic.includes(a));
  });
  if (selection.length !== 1) {
    if (selection.length > 1) entry.basis = 'ambiguous';
    else if (options.length) entry.basis = 'conflicting-context';
    return;
  }
  const candidate = selection[0];
  const { state, id, point, areas } = candidate;
  if (!q.qualifiers.length && needsDistrict.has(state + ':' + q.name)) {
    entry.basis = 'ambiguous';
    return;
  }
  const municipality = q.cc === 'CA' && / (?:County|Regional Municipality)$/i.test(candidate.label);
  const area = municipality || /^(township|service|usTown)_/.test(id);
  if (area && q.street) return;
  // The town and its component neighbourhood have separate public
  // IDs. Do not append an inferred census district to the town label.
  const municipalPair = ['ca_ACGAI', 'ca_ACCRH', 'ca_ACCRG', 'ca_ACGAT'].includes(id);
  const homonym = (!municipalPair && candidate.detail === 'district') || (area && q.cc === 'US');
  const distinct = !municipalPair && candidate.detail.startsWith('district:') ? candidate.detail.slice(9) : undefined;
  const historical = matchingDistricts(q, id);
  const context = censusContext.get(id);
  const where = context ?? distinct ?? (homonym ? areas.find(a => key(a) !== key(candidate.label)) || districtsByPlace[id]?.[0]
    || (id.startsWith('township_') && areas[0] ? areas[0] + ' County' : undefined) : undefined);
  const subdivision = state === 'CA.10' ? 'Québec' : states[state]?.[0];
  const fullState = ['US', 'CA', 'AU', 'GB'].includes(q.cc) || !!candidate.detail;
  const country = q.cc !== 'GB' || !subdivision ? countries[q.cc]?.[0] : null;
  const suffix = id.startsWith('township_') ? ' Township' : q.usTown ? ' Town' : '';
  const label = [candidate.label + suffix, where, fullState && subdivision, country].filter(Boolean).join(', ');
  const spelling = ['ca_FDMOP', 'ca_FDZCP', 'ca_FARXE', 'ca_AADVB', 'ca_AAKWW', 'ca_ABFCN', 'ca_AAAUP', 'ca_AAUZK', 'ca_AAOJM'];
  const basis = q.restrict && spelling.includes(q.restrict) ? 'qualified-spelling'
    : q.restrict ? 'historical-name'
    : q.historic || q.qualifiers.some(a => historical?.some(b => qualifier(b) === a)) ? 'historical-district'
    : q.qualifiers.length ? 'district-match' : 'unique-locality';
  const region = entry.region ?? (q.state && data[4][q.state] ? {
    label: [states[q.state][0], countries[q.cc][0]].join(', '), level: 'region' as const, area: true,
    x: data[4][q.state][0], y: data[4][q.state][1],
  } : null);
  const areaBasis = municipality ? 'municipality' : q.usTown ? 'county-subdivision' : id.startsWith('service_') ? 'service-district' : 'township';
  return { id, label, kind: q.street ? 'address' : area ? 'area' : 'locality',
    match: { ...point, area }, region, basis: area ? areaBasis : basis } satisfies PlaceResolution;
}

// Read the catalogue once per batch. Resolve each question independently:
// ordering, filters, another person's labels and tree size cannot affect it.
export function resolvePlaces(input: string[], data: Gazetteer): PlaceResolution[] {
  const [countries, states, , rows, points] = data;
  // Check the recorded name first. Fort Saskatchewan, Canada is
  // in Alberta. Splitting that name would invent a Saskatchewan link.
  // Send the alternatives through exactly the same batch and accept
  // only confirmed results. Discard tentative region guesses as well.
  const batch = input.slice();
  const alternatives = new Map<number, number>();
  for (const [index, value] of input.entries()) {
    const prepared = qualifiedInput(value);
    if (prepared !== value) alternatives.set(index, batch.push(prepared) - 1);
  }
  const regions = locateRegions(batch, data);
  const seen = new Map<string, string>();
  const answer = batch.map((value, i): PlaceResolution => {
    const label = value.trim();
    const id = textId(label);
    if (seen.has(id) && seen.get(id) !== label) throw Error('Place key collision');
    seen.set(id, label);
    return { id, label, kind: 'unresolved', match: null, region: regions[i], basis: 'unverified' };
  });
  const queries = parsePlaces(batch, data, answer);
  const wanted = new Map<string, Map<string, Candidate[]>>();
  const areas = new Map<string, { id: string; title: string }[]>();
  for (const { cc, name, streetName } of queries) {
    const names = wanted.get(cc) ?? new Map<string, Candidate[]>();
    names.set(name, []);
    if (streetName) names.set(streetName, []);
    wanted.set(cc, names);
  }
  for (const [code, county, towns] of rows) {
    const cc = code.slice(0, 2);
    const names = wanted.get(cc);
    if (!names) continue;
    const state = code.slice(0, code.lastIndexOf('.'));
    if (county && points[code]) {
      const k = cc + qualifier(county);
      const ids = areas.get(k) ?? [];
      ids.push({ id: code, title: county });
      areas.set(k, ids);
    }
    for (const line of towns.split('\n')) {
      const end = line.indexOf('\t');
      if (end < 1) continue;
      const options = names.get(line.slice(0, end));
      if (!options) continue;
      const [x, y, id, label, extra, detail = ''] = line.slice(end + 1).split('\t');
      if (!id || !label) throw Error('Missing gazetteer identity');
      options.push({ state, id, label, detail, point: { x: Number(x), y: Number(y) },
        areas: [county, ...(extra?.split('|') ?? [])].filter(Boolean) });
    }
  }
  for (const q of queries) {
    const entry = answer[q.index];
    const options = wanted.get(q.cc)!.get(q.name)!;
    // A place with the same name as a street or facility takes precedence
    // over discarding that field. If it cannot be distinguished, do not pin it.
    if (q.streetName && wanted.get(q.cc)!.get(q.streetName)?.some(c => !q.state || q.state === c.state)) {
      entry.basis = 'ambiguous';
      continue;
    }
    const named = areaWithoutPoint(q);
    if (named) {
      const state = q.state!;
      const centre = points[state];
      const region = entry.region ?? (centre ? {
        label: [states[state][0], countries[q.cc][0]].join(', '), level: 'region' as const, area: true,
        x: centre[0], y: centre[1],
      } : null);
      answer[q.index] = { ...named, kind: 'area', basis: 'named-area', region, match: null };
      continue;
    }
    const result = choosePlace(q, options, data, entry);
    if (result) { answer[q.index] = result; continue; }
    // A bare county name is a usable area only when no town competes
    // and the reference is a county, not a modern replacement for one.
    if (q.street || q.qualifiers.length || q.township || q.town || q.usTown || q.historic || entry.basis === 'ambiguous') continue;
    const first = entry.label.split(',')[0].trim();
    const ids = areas.get(q.cc + qualifier(first))?.filter(({ id, title }) => {
      if (q.state && !id.startsWith(q.state + '.')) return false;
      if (namedCounty.test(title)) return namedCounty.test(first) ||
        (q.state && !options.some(c => c.state === q.state) && key(title.replace(namedCounty, '')) === key(first));
      if (key(title) !== key(first)) return false;
      if (namedDistrict.test(first)) return true;
      return q.cc === 'GB' && !!q.state && !options.some(c => c.state === q.state);
    });
    if (!ids || ids.length !== 1) continue;
    const { id, title } = ids[0];
    const parent = id.slice(0, id.lastIndexOf('.'));
    const [x, y] = points[id];
    const label = [title, states[parent]?.[0], countries[q.cc][0]].filter(Boolean).join(', ');
    answer[q.index] = { id: 'area_' + idOf(id), label, kind: 'area', match: { x, y, area: true },
      region: entry.region, basis: 'district' };
  }
  for (const [index, alt] of alternatives) {
    const original = answer[index], proposed = answer[alt];
    if (original.kind === 'unresolved' && ['unverified', 'missing-context'].includes(original.basis) &&
        (proposed.kind === 'locality' || proposed.kind === 'area')) answer[index] = proposed;
  }
  return answer.slice(0, input.length);
}

// Legacy point-only callers do not expect country-level positions.
export function locate(input: string[], data: Gazetteer): (Match | null)[] {
  return resolvePlaces(input, data).map(r => r.basis === 'country' ? null : r.match);
}
