// Fictional, local-only records. No import, production host or account is used.
const montreal = 'Montréal, Québec, Canada';
const toronto = 'Toronto, Ontario, Canada';
const kingston = 'Kingston, Ontario, Canada';
const quebec = 'Québec, Québec, Canada';
const halifax = 'Halifax, Nova Scotia, Canada';
const ottawa = 'Ottawa, Ontario, Canada';
const london = 'London, England';
const glasgow = 'Glasgow, Scotland';

// IDs a–n follow the synthetic browser checks. The two August Reeds are
// intentionally easy to confuse until you compare their families.
// Positions of invented adult portraits in the three-column demo sheet.
const portraitIds = ['a', 'b', 'j', 'f', 'g', 'm', 'h', 'i', 'k'];
const family = [
  ['a', 'Arlo', 'Reed', 'MALE', '2 JUN 1982', kingston],
  ['b', 'Noa', 'Brooks', 'FEMALE', '1984', ottawa],
  ['c', 'Ira', 'Reed', 'MALE', '2011', kingston],
  ['d', 'Aya', 'Reed', 'FEMALE', '2014', kingston],
  ['e', 'Billie', 'Reed', 'NON_BINARY', '2017', kingston],
  ['f', 'August', 'Reed', 'MALE', '1960', toronto],
  ['g', 'Diana', 'Willow', 'FEMALE', '1962', kingston],
  ['h', 'August', 'Reed', 'MALE', '14 MAR 1930', montreal, '2006', kingston],
  ['i', 'Émilie', 'Porter', 'FEMALE', '1931', quebec, '2018', kingston],
  ['j', 'Julia', 'Willow-Hawthorne', 'FEMALE', '1990', ottawa],
  ['k', 'Frank', 'Willow', 'MALE', '1930', halifax, '2004', ottawa],
  ['l', 'Elle', 'Quarry', 'FEMALE', '1933', kingston, '2010', ottawa],
  ['m', 'Jan', 'Hawthorne-Jones', 'FEMALE', '1961', ottawa],
  ['n', 'Emery', 'Alone', 'FEMALE', '2001', halifax],
  ['o', 'Ellis', 'Reed', 'MALE', '1902', glasgow, '1983', montreal],
  ['p', 'Nell', 'Bell', 'FEMALE', '1905', montreal, '1992', montreal],
  ['q', 'Julien', 'Porter', 'MALE', '1898', quebec, '1962', montreal],
  ['r', 'Rose', 'Gagnon', 'FEMALE', '1906', 'Trois-Rivières, Québec, Canada', '1995', quebec],
  ['s1', 'Everett', 'Willow', 'MALE', '1901', halifax, '1968', kingston],
  ['t', 'Hazel', 'Cove', 'FEMALE', '1907', 'Boston, Massachusetts, USA', '1979', halifax],
  ['u', 'Sol', 'Quarry', 'MALE', 'ABT 1899', london, '1960', kingston],
  ['v', 'Iris', 'Wells', 'FEMALE', '1904', 'Bristol, England', '1982', kingston],
  ['w', 'Peter', 'Brooks', 'MALE', '1957', ottawa],
  ['x', 'June', 'Sato', 'FEMALE', '1960', 'Vancouver, British Columbia, Canada'],
  ['y', 'Simon', 'Hawthorne', 'MALE', '1989', ottawa],
  ['z', 'Bea', 'Hawthorne', 'FEMALE', '2018', kingston],
  ['z1', 'Mina', 'Reed', 'FEMALE', '1958', toronto],
  ['z2', 'Paul', 'Brooks', 'MALE', '1987', 'Gatineau, Québec, Canada'],
];

const households = [
  ['children', ['a', 'b'], ['c', 'd', 'e'], '18 AUG 2007', kingston],
  ['parents', ['f', 'g'], ['a', 'j'], '1981', toronto],
  ['ancestors', ['h', 'i'], ['f', 'z1'], '1956', montreal],
  ['other', ['k', 'l'], ['g'], '1957', ottawa],
  ['reed', ['o', 'p'], ['h'], '1928', montreal],
  ['porter', ['q', 'r'], ['i'], '1929', quebec],
  ['willow', ['s1', 't'], ['k'], '1928', halifax],
  ['quarry', ['u', 'v'], ['l'], '1931', kingston],
  ['brooks', ['w', 'x'], ['b', 'z2'], '1983', ottawa],
  ['hawthorne', ['y', 'j'], ['z'], '2016', ottawa],
  ['jan', ['m'], ['y']],
];

const older = [
  ['r1', 'James', 'Reed', 'MALE', '1868', glasgow, '1941', glasgow],
  ['r2', 'Agnes', 'Dunn', 'FEMALE', '1871', 'Edinburgh, Scotland', '1945', glasgow],
  ['r3', 'Colin', 'Bell', 'MALE', '1870', 'Belfast, Northern Ireland', '1951', montreal],
  ['r4', 'Maude', 'Martin', 'FEMALE', '1876', quebec, '1967', montreal],
  ['r5', 'Luc', 'Porter', 'MALE', '1868', 'Rouen, France', '1948', quebec],
  ['r6', 'Marie', 'Demers', 'FEMALE', '1874', quebec, '1953', quebec],
  ['r7', 'Louis', 'Gagnon', 'MALE', 'ABT 1872', montreal, '1936', quebec],
  ['r8', 'Alice', 'Blanc', 'FEMALE', '1876', 'Paris, France', '1940', quebec],
  ['r9', 'Thomas', 'Willow', 'MALE', '1864', halifax, '1945', halifax],
  ['r10', 'Dora', 'Law', 'FEMALE', '1876', 'Portland, Maine, USA', '1948', halifax],
  ['r11', 'John', 'Cove', 'MALE', '1879', 'Boston, Massachusetts, USA', '1956', halifax],
  ['r12', 'Olive', 'Kent', 'FEMALE', '1882', 'Portland, Maine, USA', '1962', halifax],
  ['r13', 'William', 'Quarry', 'MALE', '1869', london, '1937', london],
  ['r14', 'June', 'Oak', 'FEMALE', '1874', 'York, England', '1954', london],
  ['r15', 'Edward', 'Wells', 'MALE', '1874', 'Cardiff, Wales', '1946', 'Bristol, England'],
  ['r16', 'Hilda', 'Green', 'FEMALE', '1880', 'Bristol, England', '1960', 'Bristol, England'],
];

const books = [
  ['s', 'Meadow register', 'A. March, registrar', 'Births and marriages, 1925–1958', 'Meadow municipal archive',
    'Entries are arranged by date. A second hand added the parents’ names in the margin.'],
  ['album', 'Reed family album', 'Émilie Porter', 'Album 2, 1956–1994', 'Family collection',
    'Captions in blue ink are by Émilie. The loose photographs at the back are undated.'],
  ['letters', 'Letters from the lake', 'August Reed', 'Summer correspondence, 1954–1972', 'Porter papers',
    'Place and date taken from the postmark, where legible.'],
  ['directory', 'City directory', null, 'Alphabetical edition, 1959', 'Reference library',
    'Street listings appear separately from the alphabetical index.'],
  ['index', 'Meadow archive index', 'Meadow Historical Society', 'Community notices and registers', 'Reading room',
    ['August Reed · Death notice, 2006 · Kingston · Page 8',
      'Arlo Reed · Bookbinding class, 2001 · Ottawa · Page 24',
      'Émilie Porter · Staff roll, 1954 · Montréal · Page 7'].join('\n')],
];

function blankPerson(id, firstName = null, lastName = null, sex = 'NON_BINARY') {
  return { __typename: 'Person', id, firstName, lastName, sex, nickname: null, birthName: null,
    namePrefix: null, nameSuffix: null, photoMediaId: null, email: null, phone: null, address: null,
    notes: null, events: [], media: [] };
}
function blankEvent(id, type, dateValue = null, place = null) {
  return { __typename: 'Event', id, type, dateValue, place, description: null, notes: null,
    dateSort: null, citations: [] };
}

function makeTree(reference) {
  const key = id => reference ? 'ref-' + id : id;
  const tree = {
    __typename: 'Tree',
    id: reference ? 'ancestry' : 'sample',
    name: reference ? 'Full Ancestry Tree' : 'Meadow Family',
    description: reference
      ? 'A separate fictional collection tracing eight family lines back to the 1860s.'
      : 'Explore the Reed and Willow families from Montréal to the shores of Lake Ontario. Fictional preview.',
    createdAt: reference ? '2025-10-20T12:00:00Z' : '2025-05-14T12:00:00Z',
    icon: reference ? 'book' : null,
    color: reference ? 'amber' : null,
    mySelfPersonId: key('a'),
    sources: books.map(([id, title, author, publication, repository, notes]) =>
      ({ __typename: 'Source', id: key(id), title, author, publication, repository, notes })),
    persons: [], unions: [],
  };

  const cite = (event, book, page, quality = 3) => {
    event.citations.push({ __typename: 'Citation', id: event.id + '-' + book, page, quality,
      source: tree.sources.find(item => item.id === key(book)) });
  };
  for (const [id, first, last, sex, date, place, death, finalPlace] of reference ? family.concat(older) : family) {
    const person = blankPerson(key(id), first, last, sex);
    if (portraitIds.includes(id)) person.photoMediaId = key('portrait-' + id);
    const birth = blankEvent(key('birth-' + id), 'BIRTH', date, place);
    person.events.push(birth);
    if (id === 'h') {
      person.address = '27, rue des Épreuves, app. 4B\nMontréal, Québec, Canada';
      cite(birth, 's', 'Page 12, line 9');
      birth.notes = 'The entry names Ellis Reed and Nell Bell as parents.';
      const post = blankEvent(key('post-' + id), 'OCCUPATION', '1959', toronto);
      post.description = 'Letterpress operator';
      post.notes = 'Listed as a pressman at the lakeside print shop.';
      cite(post, 'directory', 'Page 148', 2);
      const lake = blankEvent(key('lake-' + id), 'RESIDENCE', '1967', kingston);
      cite(lake, 'letters', 'Postcard 4', 2);
      person.events.push(post, lake);
      person.nickname = 'Gus';
      person.notes = 'In the print shop\n\nAugust saved the last sheet from every run. A stack of lake posters turned up between the pages of his atlas.\n\nResearch notes\n\n• Compare the two handwritten dates on the postcard.\n• Check whether Émilie signed the harbour print.';
    }
    if (id === 'i') {
      cite(birth, 's', 'Page 36, line 2');
      const job = blankEvent(key('school-' + id), 'OCCUPATION', '1954', montreal);
      job.description = 'Art teacher';
      person.events.push(job);
      person.notes = 'Émilie painted beside the harbour with her students. She numbered each sketch in the order she made it.';
    }
    if (id === 'a') {
      cite(birth, 'album', 'Inside front cover', 2);
      const study = blankEvent(key('college-' + id), 'EDUCATION', '2001', ottawa);
      study.description = 'Bookbinding apprenticeship';
      study.notes = 'First year in the conservation workshop.';
      const home = blankEvent(key('home-' + id), 'RESIDENCE', '2005', kingston);
      person.events.push(study, home);
      person.notes = 'The family album\n\nArlo learnt to stitch books by repairing Émilie’s album. He found a postcard tucked behind the back cover and matched its shoreline to a print from the old shop.';
    }
    if (id === 'o') {
      const arrival = blankEvent(key('arrival-' + id), 'IMMIGRATION', '1924', halifax);
      arrival.notes = 'The family story places Ellis at the harbour in early spring.';
      person.events.push(arrival);
    }
    if (['o', 'p', 'q', 'r', 's1', 't', 'u', 'v'].includes(id))
      person.notes = 'Research note\n\nThe year in the family index is a starting point. Look for a register entry before treating it as confirmed.';
    if (death) person.events.push(blankEvent(key('death-' + id), 'DEATH', death, finalPlace));
    if (['a', 'h', 'i', 'f', 'g'].includes(id)) {
      person.media = [
        ['harbour', 'IMAGE', 'The harbour at dusk · 1967'],
        ['meadow', 'IMAGE', 'The old barn · 1954'],
        ['letter', 'DOCUMENT', 'Postcard to Émilie · 1967'],
      ].map(([file, type, title]) => ({
        __typename: 'Media', id: key(file), type, filePath: file + (type === 'IMAGE' ? '.webp' : '.svg'),
        mimeType: type === 'IMAGE' ? 'image/webp' : 'image/svg+xml', title,
        links: [{ __typename: 'MediaLink', id: key(file + '-' + id), personId: person.id }],
      }));
    }
    tree.persons.push(person);
  }

  const records = households.slice();
  if (reference) {
    ['o', 'p', 'q', 'r', 's1', 't', 'u', 'v'].forEach((child, i) => {
      records.push(['origin-' + child, ['r' + (2*i + 1), 'r' + (2*i + 2)], [child]]);
    });
  }
  for (const [id, partners, children, date, place] of records) {
    const union = { __typename: 'Union', id: key(id), type: partners.length === 2 ? 'MARRIAGE' : 'UNKNOWN',
      notes: null, partners: partners.map(key), children: children.map(personId => ({
        __typename: 'ChildInUnion', personId: key(personId), pedigree: 'BIRTH',
      })), events: [] };
    if (date) {
      const wedding = blankEvent(key('marriage-' + id), 'MARRIAGE', date, place);
      if (id === 'ancestors') {
        cite(wedding, 's', 'Page 207, line 14');
        cite(wedding, 'album', 'Leaf 1', 2);
        union.notes = 'A pressed fern marks the wedding portrait in the album. The print on the facing page shows the harbour.';
      }
      if (id === 'parents') cite(wedding, 'album', 'Leaf 19', 2);
      union.events.push(wedding);
    }
    tree.unions.push(union);
  }
  return tree;
}
module.exports = { makeTree, blankPerson, blankEvent, portraitIds };
