/* Heritage. AGPL-3.0-only. Suggestions are finding aids, never evidence. */
export type Resource = {
  title: string; url: string; country: string; notes: string;
  languages: string[]; credits: string[]; kind: string;
};
export type Fact = { type: string; place: string; dateValue: string; cited: boolean };
export type Match = { resource: Resource; score: number; reason: string; fact?: Fact };

type Coverage = { areas?: string[]; years?: [number, number] };
const coverage = new Map<string, Coverage>();
function collection(country: string, kind: string, title: string, url: string, notes: string,
  languages = 'English', scope: Coverage = {}): Resource {
  coverage.set(url, scope);
  return { country, kind, title, url, notes, languages: languages.split('/'), credits: [] };
}

const uk = 'United Kingdom', us = 'United States', ca = 'Canada', bilingual = 'English/French';
const englandWales = ['England', 'Wales'], north = ['Northern Ireland'];
// Locally written descriptions. Dates narrow recommendations only. The full
// catalogue remains available even when an event has no reliable location.
export const starter: Resource[] = [
  collection(ca, 'Census', 'Censuses of Canada', 'https://www.canada.ca/en/library-archives/collection/research-help/genealogy-family-history/censuses/general-guide.html',
    'Find the district and year, then read the household on the original return. Early coverage varies by province.', bilingual, { years: [1825, 1931] }),
  collection(ca, 'Census', 'Newfoundland and Labrador enumerations', 'https://www.canada.ca/en/library-archives/collection/research-help/genealogy-family-history/censuses/general-guide/newfoundland-labrador-microfilm.html',
    'Find a community and its microfilm reel for the separate Newfoundland censuses of 1921, 1935 and 1945.', bilingual, { areas: ['Newfoundland'], years: [1921, 1945] }),
  collection(ca, 'Archives', 'The Rooms · Provincial Archives', 'https://www.therooms.ca/collections-research',
    'Trace a Newfoundland or Labrador community through parish records, photographs and family papers.', 'English', { areas: ['Newfoundland'] }),
  collection(ca, 'Archives', 'Archives of Ontario', 'https://www.archives.gov.on.ca/',
    'Check which birth, marriage and death registrations have transferred to the archives. Browse land and estate guides too.', 'English/French', { areas: ['Ontario'] }),
  collection(ca, 'Civil records', 'Ontario birth, marriage and death registrations', 'https://www.archives.gov.on.ca/topic/birth-marriage-and-death/',
    'Ontario began registering vital events in 1869. Check the transfer dates and follow the appropriate index to the registration.', bilingual, { areas: ['Ontario'], years: [1869, 9999] }),
  collection(ca, 'Photographs', 'Library and Archives Canada · Photographic records', 'https://www.canada.ca/en/library-archives/collection/research-help/arts-culture/photographic-records.html',
    'Look for a town, occupation or institution. Read the archival description and restrictions before reusing a photograph.', bilingual),
  collection(ca, 'Newspapers', 'Canadiana', 'https://www.canadiana.ca/',
    'Search digitized publications for a town, institution or occupation. Check the page image for transcription errors.', bilingual),
  collection(uk, 'Church records', 'FreeREG · Parish registers', 'https://www.freereg.org.uk/',
    'Search volunteer transcriptions of parish baptisms, marriages and burials. Confirm the details against the original page.', 'English', { areas: englandWales, years: [1538, 9999] }),
  collection(uk, 'Civil records', 'General Register Office · England and Wales', 'https://www.gov.uk/research-family-history',
    'Use a registration district and year to identify a certificate. Ordering a copy costs money.', 'English', { areas: englandWales, years: [1837, 9999] }),
  collection(uk, 'Census', 'The National Archives · Census records', 'https://www.nationalarchives.gov.uk/help-with-your-research/research-guides/census-records/',
    'Compare neighbours, household members and birthplaces in England and Wales. Links to some returns require a subscription.', 'English', { areas: englandWales, years: [1841, 1921] }),
  collection(uk, 'Migration', 'The National Archives · Passenger lists', 'https://www.nationalarchives.gov.uk/help-with-your-research/research-guides/passengers/',
    'Identify outward and inward passenger lists by port, direction and sailing date. Not every voyage was recorded.'),
  collection(uk, 'Archives', 'Discovery · The National Archives', 'https://discovery.nationalarchives.gov.uk/',
    'Search national and local holdings by regiment, occupation or former place name. Note the repository and reference.'),
  collection(uk, 'Newspapers', 'Welsh Newspapers Online', 'https://newspapers.library.wales/',
    'Look for death notices and reports from the nearest market town. Try both Welsh and English place names.', 'Welsh/English', { areas: ['Wales'], years: [1804, 1910] }),
  collection(uk, 'Church records', 'Scotland’s People · Church registers', 'https://www.scotlandspeople.gov.uk/search-records',
    'Check baptisms and marriages by parish before civil registration. An account is required and some images cost credits.', 'English', { areas: ['Scotland'] }),
  collection(uk, 'Census', 'Scotland’s People · Census returns', 'https://www.scotlandspeople.gov.uk/search-records/census-returns/census',
    'Check the household and nearby families across successive censuses. Sign in to search and check image charges.', 'English', { areas: ['Scotland'], years: [1841, 1921] }),
  collection(uk, 'Civil records', 'Scotland’s People · Statutory registers', 'https://www.scotlandspeople.gov.uk/help-and-support/guides/statutory-registers',
    'Review the details recorded for each event type in Scotland from 1855. Recent records have access restrictions.', 'English', { areas: ['Scotland'], years: [1855, 9999] }),
  collection(uk, 'Archives', 'Scotland’s People · Virtual Volumes', 'https://www.scotlandspeople.gov.uk/search-records?tab=virtual_volumes',
    'Browse kirk session minutes by parish and date. Sign in to read volumes that may have no name index.', 'English', { areas: ['Scotland'] }),
  collection(uk, 'Maps', 'National Library of Scotland · Maps', 'https://maps.nls.uk/',
    'Compare historical maps of Britain with modern roads to locate a former street, mill or farm.', 'English', { areas: ['Scotland', ...englandWales] }),
  collection(uk, 'Archives', 'Public Record Office of Northern Ireland', 'https://www.nidirect.gov.uk/proni',
    'Identify church records, wills and estate papers for a parish or townland. Check the dates before planning a visit.', 'English', { areas: north }),
  collection(uk, 'Civil records', 'General Register Office for Northern Ireland', 'https://www.nidirect.gov.uk/services/go-groni-online',
    'Review registration dates and access limits before searching for a birth, marriage or death. Some searches require credits.', 'English', { areas: north, years: [1845, 9999] }),
  collection('Ireland', 'Church records', 'Church of Ireland · Parish records', 'https://www.churchofireland.org/about/rcb-library/catalogues/parish-records',
    'Check the parish list for surviving baptism, marriage and burial volumes. Identify the custodian before seeking a copy.'),
  collection('Ireland', 'Church records', 'National Library of Ireland · Catholic registers', 'https://registers.nli.ie/',
    'Find a parish on the map and inspect its surviving register images. An index may omit a difficult spelling.', 'English/Irish'),
  collection('Ireland', 'Civil records', 'Irish Genealogy', 'https://www.irishgenealogy.ie/',
    'Compare civil registrations by district. Check the informant and distinguish the date of registration from the event.', 'English/Irish', { years: [1845, 9999] }),
  collection('Ireland', 'Census', 'National Archives of Ireland · Census fragments', 'https://nationalarchives.ie/collections/search-the-census-c19/',
    'Check what survives for a locality in 1821, 1831, 1841 or 1851. Most returns are missing.', 'English', { years: [1821, 1851] }),
  collection(us, 'Archives', 'US National Archives · Genealogy', 'https://www.archives.gov/research/genealogy',
    'Use federal census, immigration, military and land records to distinguish people with similar names.'),
  collection(us, 'Photographs', 'Library of Congress · Prints and photographs', 'https://www.loc.gov/pictures/',
    'Search a street, workplace or town. Check the date, caption and rights statement before using an image.'),
  collection(us, 'Newspapers', 'Chronicling America', 'https://www.loc.gov/collections/chronicling-america/',
    'Search local papers by state and date. Read the full page around a family notice to check the context.'),
  collection('Netherlands', 'Civil records', 'WieWasWie', 'https://www.wiewaswie.nl/en/',
    'Compare civil entries with the parents, ages and municipalities named in the original scans.', 'Dutch/English'),
  collection('Netherlands', 'Archives', 'Open Archives', 'https://www.openarchieven.nl/',
    'Follow a Dutch index entry to the holding archive. Check the image number and names of witnesses.', 'Dutch/English'),
  collection('Germany', 'Church records', 'Archion', 'https://www.archion.de/en/',
    'Identify the Protestant parish and inspect the volume dates. Viewing the digitized pages requires a paid pass.', 'German/English'),
  collection('Germany', 'Archives', 'Deutsche Digitale Bibliothek', 'https://www.deutsche-digitale-bibliothek.de/',
    'Look for a town in regional collections, then follow the item to its contributing institution.', 'German/English'),
  collection('General', 'Church records', 'Matricula Online', 'https://data.matricula-online.eu/en/',
    'Browse European parish books by diocese and parish. Check which dates have images before starting.', 'German/English', { areas: ['Germany', 'Austria', 'Slovenia'] }),
  collection('General', 'Archives', 'FamilySearch Catalog', 'https://www.familysearch.org/en/search/catalog',
    'Look up a place, then inspect the film notes for record types, years and viewing restrictions.'),
  collection('General', 'Archives', 'FamilySearch Historical Records', 'https://www.familysearch.org/en/search/',
    'Compare a name index with its original document. A free account may be needed to view details.'),
];

type Row = Record<string, unknown>;
const record = (value: unknown): value is Row => !!value && typeof value === 'object' && !Array.isArray(value);
const clean = (value: unknown, limit: number) => typeof value === 'string' && value.length <= limit
  ? value.replace(/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/g, ' ').trim() : '';
export function link(raw: unknown): string {
  if (typeof raw !== 'string' || raw.length > 2048 || !/^https:\/\//i.test(raw) ||
    /[\s\\\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/u.test(raw)) return '';
  try {
    const url = new URL(raw);
    if (url.username || url.password || url.port || !/^(?:[a-z0-9-]+\.)+(?:[a-z]{2,}|xn--[a-z0-9-]+)$/i.test(url.hostname) ||
      /\.(?:local|localhost|internal|lan|home|arpa)$/i.test(url.hostname)) return '';
    return url.href;
  } catch { return ''; }
}

function classify(title: string) {
  if (/census|recensement|FreeCEN|censuses|enumeration/i.test(title)) return 'Census';
  if (/cemeter|burial|grave|billiongraves/i.test(title)) return 'Burials';
  if (/Archion|church|parish|baptis|kirk session|kirchenb|matricula|FreeREG/i.test(title)) return 'Church records';
  if (/WieWasWie|civil|FreeBMD|GRONI|vital|registrations?|gro\b|register office|birth|marriage|death/i.test(title)) return 'Civil records';
  if (/passenger|Immigrant Ships|immigra|emigra|arrival|naturali[sz]ation|citizenship/i.test(title)) return 'Migration';
  if (/newspaper|obituar|presse|periodical/i.test(title)) return 'Newspapers';
  if (/photograph|pictures|portraits/i.test(title)) return 'Photographs';
  if (/\bmaps?\b|gazetteer|placenames/i.test(title)) return 'Maps';
  if (/\bwills?\b|probate|deeds/i.test(title)) return 'Estates';
  return 'Archives';
}

// Treat all directory text as plain data. Never load a remote catalogue,
// follow a reference or place the person's name in a provider URL.
export function parseDirectory(input: unknown): Resource[] {
  const invalid = () => new Error('Choose a genealogy directory with countries, general or regional collections.');
  if (!record(input)) throw invalid();
  const result = new Map<string, Resource>();
  const repos = record(input.metadata) ? input.metadata.repositories : null;
  const contributors = (Array.isArray(repos) ? repos : []).slice(0, 150)
    .map(r => record(r) ? link(r.url) : '').filter(Boolean);
  let count = 0;
  function add(country: string, rows: unknown) {
    if (!country || !Array.isArray(rows) || (count += rows.length) > 5000) throw invalid();
    for (const row of rows) {
      if (!record(row)) continue;
      const title = clean(row.source, 200), url = link(row.url);
      if (!title || !url) continue;
      const id = country + '\n' + url;
      const notes = [clean(row.notes, 1600), clean(row.url_note, 400)].filter(Boolean).join(' ');
      const languages = (Array.isArray(row.language) ? row.language : [row.language])
        .slice(0, 12).map(s => clean(s, 50)).filter(Boolean);
      const refs = (Array.isArray(row.references) ? row.references : []).slice(0, 150).map(link).filter(Boolean);
      const credits = contributors.filter(base => refs.some(ref => ref === base || ref.startsWith(base.replace(/\/$/, '') + '/')));
      if (!credits.length && refs[0] && refs[0] !== url) credits.push(refs[0]);
      const old = result.get(id);
      if (old) {
        old.credits = [...new Set([...old.credits, ...credits])];
        old.languages = [...new Set([...old.languages, ...languages])].slice(0, 12);
      } else {
        result.set(id, { title, url, country, kind: classify(title), languages, notes, credits });
      }
    }
  }
  if (input.general !== undefined) add('General', input.general);
  for (const groups of [input.countries, input.regional_and_community]) {
    if (groups === undefined) continue;
    if (!record(groups) || Object.keys(groups).length > 400) throw invalid();
    for (const [name, rows] of Object.entries(groups)) add(clean(name, 120), rows);
  }
  if (!result.size) throw invalid();
  return [...result.values()];
}

const fold = (s: string) => s.normalize('NFKD').replace(/\p{M}|\./gu, '').trim().toLowerCase();
const regions = new Map<string, [string, string]>();
function register(country: string, names: string) {
  for (const name of names.split('|')) regions.set(fold(name), [country, name]);
}
register(uk, 'England|Wales|Scotland|Northern Ireland');
register(ca, 'Ontario|Quebec|Manitoba|Nova Scotia|New Brunswick|Newfoundland|Prince Edward Island|Saskatchewan|British Columbia|Yukon|Nunavut|Alberta|Northwest Territories');
register(us, 'Alabama|Alaska|Arizona|Arkansas|California|Colorado|Connecticut|Delaware|Florida|Hawaii|Idaho|Illinois|Indiana|Iowa|Kansas|Kentucky|Louisiana|Maine|Maryland|Massachusetts|Michigan|Minnesota|Mississippi|Missouri|Montana|Nebraska|Nevada|New Hampshire|New Jersey|New Mexico|New York|North Carolina|North Dakota|Ohio|Oklahoma|Oregon|Pennsylvania|Rhode Island|South Carolina|South Dakota|Tennessee|Texas|Utah|Vermont|Virginia|West Virginia|Wisconsin|Wyoming');
for (const name of ['Upper Canada', 'Canada West']) regions.set(fold(name), [ca, 'Ontario']);
for (const name of ['Lower Canada', 'Canada East']) regions.set(fold(name), [ca, 'Quebec']);
for (const name of ['Newfoundland and Labrador', 'Newfoundland & Labrador', 'Terre-Neuve-et-Labrador'])
  regions.set(fold(name), [ca, 'Newfoundland']);
regions.set('ecosse', [uk, 'Scotland']);
regions.set('angleterre', [uk, 'England']);
regions.set('pays de galles', [uk, 'Wales']);
regions.set('irlande du nord', [uk, 'Northern Ireland']);

const countries = new Map<string, string>([
  ['uk', uk], ['great britain', uk], ['royaume-uni', uk], ['us', us], ['usa', us],
  ['united states of america', us], ['etats-unis', us], ['irlande', 'Ireland'], ['republic of ireland', 'Ireland'],
  ['eire', 'Ireland'], ['deutschland', 'Germany'], ['allemagne', 'Germany'], ['nederland', 'Netherlands'],
  ['pays-bas', 'Netherlands'], ['austria', 'Austria'], ['slovenia', 'Slovenia'],
]);
for (const item of starter) if (item.country !== 'General') countries.set(fold(item.country), item.country);

// Read whole, comma-delimited qualifiers only. Neither a familiar town nor
// a two-letter province code is enough to assign a country.
function location(raw: string, known: Map<string, string>) {
  if (!raw || raw.length > 350 || /[?;#<>@/\\|]|\b(?:or|unknown|possibly|probably|maybe)\b/i.test(raw)) return;
  const parts = raw.split(',').map(fold).filter(Boolean);
  const last = parts.pop();
  if (!last || ['georgia', 'congo', 'korea', 'jersey'].includes(last)) return;
  const region = regions.get(last);
  const country = region?.[0] ?? known.get(last);
  if (!country) return;
  let area = region?.[1];
  for (const part of parts) {
    const sub = regions.get(part);
    if (sub) {
      if (sub[0] !== country || (area && sub[1] !== area)) return;
      area = sub[1];
    } else if (known.has(part) && known.get(part) !== country && part !== 'georgia') return;
  }
  return { country, area, parts };
}

function span(dateValue: string) {
  const values = dateValue.match(/\b[1-9]\d{3}\b/g)?.map(Number);
  if (!values || values.length > 2) return;
  if (/^(BEF|BEFORE)\b/i.test(dateValue)) return [0, values[0] - 1];
  if (/^(AFT|AFTER)\b/i.test(dateValue)) return [values[0] + 1, 9999];
  return [Math.min(...values), Math.max(...values)];
}

const types = new Map([
  ['Census', ['RESIDENCE', 'OCCUPATION', 'EDUCATION']],
  ['Church records', ['BAPTISM', 'BIRTH', 'MARRIAGE', 'MARRIAGE_BANNS', 'BURIAL']],
  ['Civil records', ['BIRTH', 'DEATH', 'MARRIAGE']],
  ['Burials', ['BURIAL', 'DEATH', 'CREMATION']],
  ['Migration', ['IMMIGRATION', 'EMIGRATION', 'NATURALIZATION']],
  ['Estates', ['DEATH', 'BURIAL']],
  ['Newspapers', ['DEATH', 'MARRIAGE', 'OCCUPATION', 'ENGAGEMENT']],
  ['Maps', ['RESIDENCE']],
  ['Photographs', ['OCCUPATION', 'RESIDENCE', 'EDUCATION']],
]);

function inferredScope(title: string): Coverage {
  const area = title.match(/\b(?:England|Wales|Scotland|Northern Ireland|Newfoundland|Ontario|Quebec|Québec|Nova Scotia|New Brunswick|Manitoba|British Columbia|New York|California|Pennsylvania)\b/i);
  if (/^(FreeBMD|General Register Office.*England|FamilySearch Wiki . England Civil)/i.test(title)) return { areas: englandWales, years: [1837, 9999] };
  // Statewide certificate indexes are poor leads for earlier church records.
  if (/^Pennsylvania State Archives . Vital records/i.test(title)) return { areas: ['Pennsylvania'], years: [1906, 9999] };
  if (/^New York State Death Index/i.test(title)) return { areas: ['New York'], years: [1880, 9999] };
  if (/^New York City .*Vital Records/i.test(title)) return { areas: ['New York'], years: [1855, 1949] };
  if (/Scotland Statutory Registers/i.test(title)) return { areas: ['Scotland'], years: [1855, 9999] };
  if (/^Archives of Ontario . Vital/i.test(title)) return { areas: ['Ontario'], years: [1869, 9999] };
  if (/^FreeREG/i.test(title)) return { areas: englandWales };
  if (/^FreeCEN/i.test(title)) return { areas: [...englandWales, 'Scotland'], years: [1841, 1911] };
  const years = span(title);
  return {
    areas: /England and Wales/i.test(title) ? englandWales : /PRONI|GRONI|Ulster/i.test(title) ? north :
      /scottish|scotlandspeople/i.test(title) ? ['Scotland'] : /welsh/i.test(title) ? ['Wales'] :
      area ? [regions.get(fold(area[0]))![1]] : undefined,
    years: years ? [years[0], years[1]] : undefined,
  };
}

// A country's directory can include highly specialized collections. Avoid
// suggesting a community, faith, conflict or personal circumstance from
// geography alone. Those resources remain available by browsing the file.
function related(resource: Resource, country: string, area: string | undefined, parts: string[]) {
  const { title, country: group, url } = resource;
  if (group === 'General') return coverage.has(url) || /^(FamilySearch (Catalog|Historical Records)|Find a Grave|BillionGraves)$/i.test(title);
  if (group === 'British Empire and Commonwealth') return country === uk && /^British Library|^Findmypast$/.test(title);
  if (group === 'Passenger lists, military records and US census searches') return /Immigrant Ships/i.test(title);
  if (group === 'Europe and European parish registers') {
    return ['Germany', 'Austria', 'Slovenia', 'Netherlands', 'France', 'Italy', 'Ireland', uk].includes(country) &&
      (/^Archives Portal Europe$|^Europeana$/.test(title) || (country === 'Netherlands' && title === 'Open Archives') ||
        (['Germany', 'Austria', 'Slovenia'].includes(country) && title === 'Matricula Online'));
  }
  if (group !== country && group !== area) return false;
  if (coverage.has(url)) return true;
  // A state is not its largest city. Require an explicit city or borough
  // even when the resource also contains the state name.
  const city = parts.some(p => ['new york city', 'manhattan', 'brooklyn', 'bronx', 'the bronx', 'queens', 'staten island'].includes(p));
  if (/^New York City/i.test(title) && !city) return false;
  if (/New York State Death Index|outside NYC/i.test(title) && city) return false;
  if (/^New York City Health Department/i.test(title)) return false;
  if (/S[aá]mi|Hebrew|Home Children|access and privacy|Veterans|jewish|diaspora|holocaust|adoption|slaver|inuit|orphans?|war |faith|jgs\b|chinese|mormon|DNA|indigenous|genocide|refugee|foundling/i.test(title)) return false;
  if (/Bandon|Fermanagh|Alaskan|business certificates|Irish Petty|telephone directories/i.test(title)) return false;
  // Prefer national guides or collections which repeat a recorded place.
  // A broad country alone cannot connect a family to a city archive.
  if (/^(?:National Archives|Library and Archives Canada|IrishGenealogy|National Library of Ireland|Church of Ireland|General Register Office|US National Archives|Library of Congress|PRONI|GRONI|ScotlandsPeople|FreeBMD|FreeREG|FreeCEN|National Records of Scotland|British Newspaper Archive|Canadiana|Archives of Ontario|National Library of Wales|Welsh Newspapers|Irish \d{4} census|Archion|WieWasWie|Nationaal Archief|German Federal Archives|German National Library|FranceArchives|Gallica|FamilySearch Wiki . [^-–—]+ Civil Registration)/i.test(title)) return true;
  const words = ' ' + fold(title).replace(/[^\p{L}\p{N}]+/gu, ' ') + ' ';
  return [country, area, ...parts].some(part => part && part.length > 3 && words.includes(' ' + fold(part) + ' '));
}

const frenchNames = new Map([[uk, 'Royaume-Uni'], [us, 'États-Unis'], ['England', 'Angleterre'],
  ['Wales', 'Pays de Galles'], ['Scotland', 'Écosse'], ['Northern Ireland', 'Irlande du Nord'],
  ['Ireland', 'Irlande'], ['Germany', 'Allemagne'], ['Netherlands', 'Pays-Bas'], ['Newfoundland', 'Terre-Neuve'],
  ['Quebec', 'Québec'], ['British Columbia', 'Colombie-Britannique'], ['Nova Scotia', 'Nouvelle-Écosse']]);

export function recommend(resources: Resource[], facts: Fact[], missingParents: boolean, lang: 'en' | 'fr' = 'en'): Match[] {
  const french = lang === 'fr';
  const known = new Map(countries);
  for (const { country } of resources) if (country !== 'General') known.set(fold(country), country);
  const events = facts.map(fact => ({ fact, where: location(fact.place, known), years: span(fact.dateValue) }));
  const matches: Match[] = [];
  for (const resource of resources) {
    const { title, country, kind, url } = resource;
    const scope = coverage.get(url) ?? inferredScope(title);
    const specificType = /\b(?:births?|baptisms?|marriages?|deaths?|burials?)\b/ig;
    const mentioned = Array.from(title.matchAll(specificType), m => m[0].toUpperCase().replace(/S$/, ''));
    let best: Match | undefined;
    for (const { fact, where, years } of events) {
      if (!where || !related(resource, where.country, where.area, where.parts)) continue;
      if (scope.areas && !scope.areas.includes(where.area ?? where.country)) continue;
      if (scope.years && years && (years[0] > scope.years[1] || years[1] < scope.years[0])) continue;
      if (where.area === 'Newfoundland' && kind === 'Census' && !scope.areas) continue;
      const type = fact.type.toUpperCase();
      if (kind === 'Civil records' && years && (country === 'Ireland' || where.area === 'Northern Ireland') &&
        years[1] < (type === 'MARRIAGE' ? 1845 : 1864)) continue;
      if (kind === 'Photographs' && years && years[1] < 1839) continue;
      if (mentioned.length && !mentioned.includes(type) && !(type === 'BIRTH' && mentioned.includes('BAPTISM')) &&
        !(type === 'DEATH' && mentioned.includes('BURIAL'))) continue;
      const direct = types.get(kind)?.includes(type);
      const parent = missingParents && ['BIRTH', 'BAPTISM', 'MARRIAGE'].includes(type) &&
        ['Civil records', 'Church records'].includes(kind);
      if (types.has(kind) && !direct && !parent) continue;
      const specific = !!scope.areas;
      const local = country === where.country || country === where.area;
      const score = (local ? 20 : 2) + (specific ? 12 : 0) + (direct ? 16 : 0) +
        (scope.years && years ? 4 : 0) + (fact.cited ? 0 : 6) + (parent ? 8 : 0);
      if (best && best.score >= score) continue;
      const region = specific ? where.area ?? where.country : where.country;
      const label = french ? frenchNames.get(region) ?? region : region;
      const reason = [label, fact.cited ? '' : french ? 'Événement sans citation' : 'Uncited event',
        parent ? french ? 'Vérifier le nom des parents' : 'Check parents’ names' : ''].filter(Boolean).join(' · ');
      best = { resource, score, reason, fact };
    }
    if (best) matches.push(best);
  }
  // Keep local and imported variants in the directory, but avoid presenting the
  // same search twice just because a provider also has a translated landing page.
  const urls = new Set<string>(), titles = new Set<string>();
  return matches.sort((a, b) => b.score - a.score || a.resource.title.localeCompare(b.resource.title, 'en'))
    .filter(({ resource }) => {
      const title = fold(resource.title);
      if (urls.has(resource.url) || titles.has(title)) return false;
      urls.add(resource.url);
      titles.add(title);
      return true;
    });
}
