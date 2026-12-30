// Playwright regression for the signed-in Places feature. All people and
// events are fictional. Static map names come from the client under test.
// node check-places.cjs [compiled-client-directory]
// node check-places.cjs metrics [runs] [compiled-client-directory]
const fs = require('node:fs');
const path = require('node:path');
const {inflateSync} = require('node:zlib');
const assert = require('node:assert/strict');
const {chromium, webkit} = require('playwright');
const chromeOptions = process.env.HERITAGE_CHROMIUM === 'chrome' ? {channel:'chrome'} : {};
const dist = require('../preview/server.cjs').previewDist(process.argv[2]==='metrics'?process.argv[4]:process.argv[2]);
const shots = path.resolve(__dirname, '../../.build/browser-checks', path.basename(dist));
const origin = 'https://heritage.invalid';
const button = (p,name) => p.getByRole('button',{name,exact:true});
const paint = p => p.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve(performance.now())))));
const person = (id, firstName, deceased = true, birthDate = '1890') => ({
  __typename:'Person', id, firstName, lastName:'Sample', sex:'NON_BINARY', photoMediaId:null, deceased, birthDate,
});
const ref = id => ({id,__typename:'Person'});
const group = (id,partners,children) => ({
  __typename:'Union', id, partners:partners.map(ref), type:'MARRIAGE', date:null, dissolved:false,
  children:children.map(id => ({__typename:'ChildInUnion',person:ref(id)})),
});
const event = (id,type,dateValue,place,cited = true) => ({
  id, type, dateValue, place, citations:cited ? [{id:'ref'+id,source:{id:'book',title:'River register'},page:'Page 6',quality:3}] : [],
});
function sample() {
  const persons = [
    person('f','Jamie'),person('a','Alex'),person('b','Lee'),person('d','Jo',false,'2001'),
    person('y','Ari',false,'ABT 1800'),person('c','Renée',false,'3 MAR 1820'),
  ];
  const unions = [group('parents',['a','b'],['f']),group('later',['f','y'],['d']),group('earlier',['c'],['a'])];
  const rows = {
    f:[event('f1','BIRTH','1 MAY 1890','London, Ontario, Canada'),event('f2','OCCUPATION','BET 1898 AND 1916','Oslo, Norway')],
    a:[event('a1','BIRTH','1860','London, England'),event('a2','DEATH','ABT 1910','Toronto, ON, Canada')],
    b:[event('b1','BIRTH','1856','Paris, France',false),event('b2','BURIAL',null,'Kingston, Canada')],
    c:[event('c1','BIRTH','1820','Montréal, Québec, Canada'),event('c2','BAPTISM','1821','Ontario, Canada'),
       event('c3','DEATH','1870','London, Ontario, USA'),event('c4','IMMIGRATION','1837','London')],
    d:[event('d1','BIRTH','2001','Hidden town, Canada')],
    y:[event('y1','BIRTH','ABT 1800','Approximate birth, Canada')],
    parents:[event('m','MARRIAGE','1885','Toronto, ON, Canada')],
    later:[event('s','MARRIAGE','1999','Private union, Canada')],
  };
  return { persons, unions, rows };
}
function big() {
  const asset = fs.readdirSync(path.join(dist,'assets')).find(name => /^gazetteer-.*\.bin$/.test(name));
  const [countries,regions,,districts] = JSON.parse(inflateSync(fs.readFileSync(path.join(dist,'assets',asset))));
  const locations = new Set();
  for (const [region,,rows] of districts) {
    const [cc,state] = region.split('.');
    if (!['US','CA','GB','FR','DE','AU'].includes(cc)) continue;
    const label = regions[cc+'.'+state]?.[0];
    const town = rows.split('\t')[0];
    if (label && town) locations.add([town,label,countries[cc][0]].join(', '));
    if (locations.size >= 4167) break;
  }
  const pool = [...locations];
  const persons = Array.from({length:13419},(_,i) => person('p'+i,'Example'+i));
  const unions = Array.from({length:4649},(_,i) => group('u'+i,['p'+(2*i),'p'+(2*i+1)],
    i < 4000 ? ['p'+(2*i+2), 'p'+(2*i+3)] : []));
  const rows = {};
  for (let i = 0; i < 29388; i++) {
    const key = i < 1398 ? 'u'+i : 'p'+(i%persons.length);
    (rows[key] ??= []).push(event('e'+i,i<1398?'MARRIAGE':'BIRTH',String(1700+i%200),i<20960?pool[i%pool.length]:null,i%3!==0));
  }
  return {persons,unions,rows,pool:pool.length};
}
async function open(br,w,h,{large=false,dark=false,viewer=false,deny=false,blocked=false,empty=false,
  profileCases=false,aliases=false,familyOnly=false,finder=false,areas=false,indexFailure,sourceGate}={}) {
  const fixture = large ? big() : sample();
  const {persons,unions} = fixture;
  const rows = empty ? {} : fixture.rows;
  if (familyOnly) {
    rows.f[0].place = 'Toronto, ON, Canada';
    rows.a[0].place = 'Cobourg, Northumberland County, Ontario, Canada';
    rows.b[0].place = 'London, Ont., Canada';
    if (finder) rows.a.push(event('a3','OCCUPATION','1891','St. John’s, Newfoundland and Labrador, Canada'));
    rows.d[0].type = 'NATURALIZATION';
    rows.later[0].type = 'DIVORCE';
  }
  if (areas) {
    rows.a = [event('a1','BIRTH','1854','Northumberland East, Ontario')];
    rows.b = [event('b1','BIRTH','1857','Northumberland East, Ontario, Canada')];
  }
  if (aliases) {
    // Invented events and addresses, including a shared event, one conflicting
    // country and two variants only visible after a privacy opt-in.
    persons.find(p=>p.id==='a').birthDate = '1854';
    persons.find(p=>p.id==='b').birthDate = '1857';
    rows.a = [event('a1','BIRTH','1854','Cobourg, Northumberland, Ontario, Canada')];
    rows.b = [event('b1','BIRTH','1857','Cobourg, Ontario, Canada')];
    rows.parents = [event('m','MARRIAGE','1884','Cobourg, Northumberland County, Ontario, Canada')];
    rows.f = [event('f1','BIRTH','1890','Cobourg ON, Canada'),
      event('f2','OCCUPATION','1912','19 Archive Street, Cobourg, Ontario, Canada',false)];
    rows.c = [event('c1','BIRTH','1820','Cobourg, Ontario, USA')];
    rows.d = [event('d1','BIRTH','2001','26 Hidden Road, Cobourg, Ontario, Canada')];
    rows.later = [event('s','MARRIAGE','1999','48 Private Lane, Cobourg, Ontario, Canada')];
    rows.y = [];
  }
  if (profileCases) {
    // Alex has only a shared location with a recent partner. Ari has a
    // contact address, but no location on any personal or shared event.
    rows.a = [];
    Object.assign(persons.find(person=>person.id==='b'),{deceased:false,birthDate:'1970'});
    rows.y[0].place = '   ';
    rows.later[0].place = null;
  }
  const tree = {id:'sample',__typename:'Tree',name:'Trial family',persons,unions,mySelfPersonId:viewer?null:persons[0].id};
  const research = {id:tree.id,persons:persons.map(({id})=>({id,birthName:null,nickname:null,events:rows[id]||[]})),
    unions:unions.map(({id})=>({id,events:rows[id]||[]}))};
  const errors = [], calls = [], requests = [];
  const p = await br.newPage({viewport:{width:w,height:h},locale:'en-CA',hasTouch:w<900,serviceWorkers:'block',reducedMotion:'reduce'});
  p.setDefaultTimeout(6500);
  p.on('pageerror',e=>errors.push(e.message));
  p.on('crash',()=>errors.push('Browser crashed'));
  await p.route('**/*',async route=>{
    const req = route.request(), url = new URL(req.url()), file = url.pathname;
    if (url.origin !== origin || url.search) {errors.push('Unexpected external or parameterized request'); return route.abort();}
    requests.push(file);
    const send = data => route.fulfill({json:{data}});
    if (file === '/api/auth/status') return route.fulfill({ json: { setupRequired: false, passkeysEnabled: false } });
    if (file==='/api/auth/me') return route.fulfill({json:{id:'owner',role:viewer?'MEMBER':'ADMIN',...(viewer && {treeRoles:{sample:'VIEWER'}}),email:'tester@example.invalid',displayName:'Tester'}});
    if (file==='/graphql') {
      const {operationName:op,variables:v}=req.postDataJSON();
      calls.push(op);
      if (op==='TreeCanvas') return send({tree});
      if (op==='TreeResearch' && !viewer) {
        if (deny) {deny = false; return route.fulfill({status:403});}
        return send({tree:research});
      }
      if (op==='PersonDetail') {
        const per = persons.find(a=>a.id===v.id);
        const shared = unions.filter(u=>u.partners.some(p=>p.id===v.id)).map(u=>({
          ...u, partners:persons.filter(person=>u.partners.some(p=>p.id===person.id)), children:[], events:rows[u.id]||[],
        }));
        return send({person:{...per,treeId:tree.id,birthName:null,nickname:null,namePrefix:null,nameSuffix:null,notes:null,
          address:'Do not map, USA',email:null,phone:null,media:[],unions:shared,parentUnions:[],events:rows[v.id]||[]}});
      }
      if (op==='UnionDetail') {
        const earlier=sourceGate?Array.from({length:8},(_,i)=>{
          const e=event('pre'+i,'OCCUPATION',String(1870+i),'Harbour');
          e.citations[0].quality=null;
          return e;
        }):[];
        return send({union:{id:v.id,__typename:'Union',treeId:tree.id,type:'MARRIAGE',notes:null,children:[],
          partners:persons.slice(1,3),events:[...earlier,...(rows[v.id]||[])]}});
      }
      if (op==='TreeSources' && sourceGate) await sourceGate;
      if (op==='TreeSources') return send({tree:{id:tree.id,sources:[{id:'book',title:'River register',author:'Archive',repository:'Trial',notes:null,publication:null}]}});
      errors.push(op);return route.abort();
    }
    if (file==='/trees/sample') return route.fulfill({path:path.join(dist,'index.html'),headers:{
      'content-security-policy':"default-src 'none'; script-src 'self'; connect-src 'self'; worker-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; manifest-src 'self'",
    }});
    if (file.includes('places.worker-') && blocked) {blocked=false;return route.abort();}
    const asset = path.resolve(dist,'.'+file);
    if (/^\/assets\/gazetteer-[\w-]+\.bin$/.test(file)) {
      const failure = indexFailure;
      indexFailure = undefined;
      if (failure === 'fetch') return route.fulfill({status:503});
      if (failure === 'decode') return route.fulfill({body:'Truncated index'});
      return route.fulfill({path:asset,headers:{'cache-control':'private, no-store'}});
    }
    if (asset.startsWith(dist+path.sep) && fs.existsSync(asset) && fs.statSync(asset).isFile()) return route.fulfill({path:asset});
    if(file==='/favicon.ico')return route.fulfill({status:404});
    errors.push(file);return route.abort();
  });
  await p.goto(origin+'/trees/sample');
  await p.locator('.family-close').waitFor();
  assert(!requests.some(r=>r.endsWith('.bin')||r.includes('Places-')||r.includes('places.worker-')),'Eager map load');
  assert(!calls.includes('TreeResearch'),'Eager research read');
  if (dark) {
    await button(p,'Open menu').click();
    await p.getByLabel('Appearance').selectOption('dark');
    await p.keyboard.press('Escape');
  }
  if (viewer) {
    assert.equal(await button(p,'Places').count(),0);
    assert.deepEqual(errors,[]);
  } else if (!familyOnly) {
    await p.evaluate(()=>document.addEventListener('click',()=>{window.mark=performance.now()},{once:true,capture:true}));
    await button(p,'Places').click();
  }
  return {p,requests,calls,errors,pool:fixture.pool};
}
async function metrics(br) {
  const {p,calls,requests,errors,pool}=await open(br,1440,900,{large:true});
  await p.waitForFunction(()=>document.querySelectorAll('.atlas-pin').length>0,undefined,{timeout:30000});
  await paint(p);
  const initial=await p.evaluate(()=>({readyMs:Math.round(performance.now()-window.mark),
    nodes:document.querySelectorAll('*').length,
    pins:document.querySelectorAll('.atlas-pin').length,
    places:document.querySelector('.atlas-tabs').innerText.replace(/\n/g,' '),
    events:document.querySelector('.atlas-summary').innerText,
    heapMiB:Math.round(performance.memory.usedJSHeapSize/1048576)}));
  assert(initial.nodes<2000 && initial.pins<250);
  assert.equal(await p.locator('.atlas-list li').count(),30);
  const rect=await p.locator('.atlas-map').boundingBox();
  const x=rect.x+rect.width*.5, y=rect.y+rect.height*.7;
  await p.mouse.move(x,y);await p.mouse.down();
  await p.evaluate(()=>{
    let last=performance.now();window.readings=[];
    function tick(){const t=performance.now();if(!window.readings)return;window.readings.push(t-last);last=t;requestAnimationFrame(tick)}
    requestAnimationFrame(tick);
  });
  await p.mouse.move(x+150,y+20,{steps:27});await p.mouse.up();
  await paint(p);
  const frames=await p.evaluate(()=>{const a=window.readings.sort((x,y)=>x-y);window.readings=null;return {samples:a.length,
    p95:Math.round(a[Math.floor(a.length*.95)]),max:Math.round(a.at(-1)),stalls:a.filter(v=>v>100).length};});
  assert.equal(requests.filter(r=>r.endsWith('.bin')).length,2);
  assert.equal(calls.filter(op=>op==='TreeResearch').length,1);
  assert.equal(p.workers().length,0);
  assert.deepEqual(errors,[]);
  console.log(JSON.stringify({pool,...initial,...frames}));
  assert(frames.p95<65 && frames.stalls===0);
  await p.close();
}

// Begin a pinch on a real button. Moving a pointer from a marker to the
// map transfers capture. An early lost-pointer event must not end that pinch.
async function pinch(p) {
  const cdp = await p.context().newCDPSession(p);
  const area = await p.locator('.atlas-map').boundingBox();
  const positions = () => p.locator('.atlas-pin').evaluateAll(nodes => nodes.map(n => {
    const r = n.getBoundingClientRect();
    return {x:r.x+r.width/2,y:r.y+r.height/2};
  }));
  const markers = await positions();
  const middle = area.x + area.width/2;
  const start = markers.filter(pt=>pt.x>area.x+50 && pt.x<area.x+area.width-50)
    .sort((a,b)=>Math.abs(a.x-middle)-Math.abs(b.x-middle))[0];
  assert(start,'Expected a central marker');
  const direction = start.x > middle ? -1 : 1;
  const touch = (type,delta) => cdp.send('Input.dispatchTouchEvent',{type,touchPoints:
    type==='touchEnd'?[]:[0,1].map(id=>({
      x:start.x+direction*(id?66+delta:-delta),y:start.y,force:.8,id,
    }))});
  try {
    await touch('touchStart',0);
    for(let i=1;i<=7;i++) await touch('touchMove',4*i);
    await touch('touchEnd',0);
    await paint(p);
    const end = await positions();
    assert(end.some(m=>Math.abs(m.x-(start.x-28*direction))<2 && Math.abs(m.y-start.y)<2),'Interrupted pinch');
    await button(p,'Fit places').tap();
    await paint(p);
    assert.deepEqual(await positions(),markers);
  } finally { await cdp.detach(); }
}

async function historicalOnly(p) {
  await button(p,'Filters').click();
  const include=p.getByLabel('Include people who may be living');
  assert(await include.isChecked(),'All accessible people are included by default');
  await include.uncheck();
  await button(p,'Apply filters').click();
  await p.locator('.atlas-dialog[open]').waitFor({state:'detached'});
}

// Small interactions. Event counts on the map and place counts on the tabs
// intentionally differ. A shared marriage is a single event.
async function exercise(br, phone) {
  const {p,calls,requests,errors}=await open(br,phone?320:1280,phone?568:780,{dark:!phone});
  const btn = name => button(p,name);
  const input = p.locator('.atlas-search input');
  const tabs = p.locator('.atlas-tabs button');
  const pin = p.locator('.atlas-pin');
  const showList = async () => { if (phone && await btn('List').isVisible()) await btn('List').click(); };
  const showMap = async () => { if (phone && await btn('Map').isVisible()) await btn('Map').click(); };
  const waitForMap = async () => { await pin.first().waitFor(); await paint(p); };
  const mode = async regional => {
    if (phone) await p.getByRole('combobox',{name:'Map grouping'}).selectOption(regional?'regions':'localities');
    else await btn(regional?'Regions':'Localities').click();
    await paint(p);
  };
  await waitForMap();
  await historicalOnly(p);
  await waitForMap();
  assert.equal(await p.locator('.atlas-pin[tabindex="0"]').count(),1);
  assert((await p.locator('.atlas-total').textContent()).includes('7 places'));
  assert.equal(await p.evaluate(()=>document.documentElement.scrollWidth===innerWidth),true);
  const values = () => pin.evaluateAll(nodes=>nodes.map(n=>[n.getAttribute('aria-label'),n.style.left,n.style.top]));
  const original = await values();
  const map = p.locator('.atlas-map');
  await map.focus();
  await p.keyboard.press('ArrowRight');
  await paint(p);
  assert.notDeepEqual(await values(),original);
  await p.keyboard.press('0');
  await paint(p);
  assert.deepEqual(await values(),original);
  await btn('Zoom in on map').click();
  await paint(p);
  assert.notDeepEqual(await values(),original);
  await btn('Fit places').click();
  await paint(p);
  assert.deepEqual(await values(),original);
  if (phone && br.browserType()===chromium) await pinch(p);
  if (phone && await p.locator('.atlas-pin[data-cluster]').count()) {
    await p.locator('.atlas-pin[data-cluster]').first().tap();
    await btn('Show all places on map').tap();
    await waitForMap();
  }
  await btn('Approximate locations').click();
  const sources = p.locator('.atlas-dialog[open] .atlas-sources');
  await sources.locator('summary').press('Enter');
  assert.match(await sources.innerText(), /GeoNames[\s\S]+Natural Resources Canada[\s\S]+Office for National Statistics/);
  assert(await sources.evaluate(el=>el.scrollWidth<=el.clientWidth+1));
  await p.keyboard.press('Escape');
  await p.locator('.atlas-dialog[open]').waitFor({state:'detached'});
  await mode(true);
  await waitForMap();
  assert((await p.locator('.atlas-total').textContent()).includes('6 regions'));
  assert((await p.locator('.atlas-total').textContent()).includes('9 events'));
  await showList();
  const ontario = p.locator('.atlas-list button').filter({hasText:'Ontario'});
  assert((await ontario.innerText()).includes('4 events'));
  await ontario.click();
  await p.locator('.atlas-timeline').waitFor();
  assert.equal(await p.locator('.atlas-timeline li').count(),4);
  const records = await p.locator('.atlas-timeline').innerText();
  assert(records.includes('Toronto, ON, Canada') && records.includes('London, Ontario, Canada'));
  await p.goBack();
  await ontario.waitFor();
  await p.goForward();
  await p.locator('.atlas-timeline').waitFor();
  await p.locator('.atlas-back').click();
  await p.locator('.atlas-list button').filter({hasText:'CanadaCountry only'}).click();
  await p.locator('.atlas-location').filter({hasText:'Country only'}).waitFor();
  assert((await p.locator('.atlas-timeline').innerText()).includes('Kingston, Canada'));
  await p.goBack();
  await tabs.nth(1).click();
  await require('./section-tabs.cjs')(p.locator('.atlas-tabs'));
  assert.equal(await p.locator('.atlas-list li').count(),2);
  assert((await p.locator('.atlas-list').innerText()).includes('Ontario, USA'));
  await mode(false);
  await showList();
  assert.equal(await p.locator('.atlas-list li').count(),7);
  assert.equal(await p.locator('.atlas-list li').filter({hasText:'London'}).count(),2,'Same name, different places');
  assert((await p.locator('.atlas-list').innerText()).includes('Toronto'));
  assert((await p.locator('.atlas-list li').filter({hasText:'Toronto'}).textContent()).includes('2 events'));
  await tabs.nth(1).click();
  assert.equal(await p.locator('.atlas-list li').count(),3);
  const needReview=await p.locator('.atlas-list').innerText();
  assert(needReview.includes('Kingston') && needReview.includes('Ontario, USA') && !needReview.includes('Hidden'));
  await p.locator('.atlas-list li').filter({hasText:'Kingston'}).locator('button').click();
  assert((await p.locator('.atlas-location').textContent()).includes('Unplaced'));
  assert((await p.locator('.atlas-timeline').innerText()).includes('Date unknown'));
  await p.locator('.atlas-back').click();
  await tabs.first().click();
  await input.fill('renee montreal');
  assert.equal(await p.locator('.atlas-list li').count(),1);
  await p.locator('.atlas-list button').press('Enter');
  const placeTitle=p.locator('.atlas-scroll h2');
  await p.locator('.atlas-names button').first().waitFor();
  assert(await placeTitle.evaluate(el=>el===document.activeElement &&
    getComputedStyle(el).outlineStyle==='none' && parseFloat(getComputedStyle(el,'::before').borderInlineStartWidth)>0));
  const personName=p.locator('.atlas-names button').first();
  const resting=await personName.boundingBox();
  if(!phone)await personName.hover();
  assert.deepEqual(await personName.boundingBox(),resting,'Hover shifted the name');
  assert(await personName.evaluate(el=>{
    const style=getComputedStyle(el);
    return parseFloat(style.paddingInlineStart)>=8 && style.paddingInlineStart===style.paddingInlineEnd &&
      el.offsetHeight>=44 && el.scrollWidth<=el.clientWidth && (!matchMedia('(hover:hover)').matches ||
        style.backgroundColor!=='rgba(0, 0, 0, 0)');
  }),'Name needs a balanced hover and room to wrap');
  // WebKit on macOS uses Option+Tab to include buttons in keyboard navigation.
  const tab = br.browserType()===webkit && process.platform==='darwin'?'Alt+Tab':'Tab';
  await p.keyboard.press(tab);
  const lookup = placeTitle.locator('.map-lookup');
  assert(await lookup.evaluate(el=>document.activeElement===el && el.matches(':focus-visible') &&
    getComputedStyle(el).outlineStyle!=='none'),'Recorded place must have a keyboard focus ring');
  await p.keyboard.press(tab);
  assert(await personName.evaluate(el=>document.activeElement===el && el.matches(':focus-visible') &&
    getComputedStyle(el).outlineStyle!=='none'),'Person must retain a keyboard focus ring');
  await personName.click();
  await p.locator('.family-current[data-preview=true]').filter({hasText:'Renée'}).waitFor();
  await btn('Open event').click();
  await p.locator('.record-event[aria-current=true]').waitFor();
  assert((await p.locator('.record-event[aria-current=true]').textContent()).includes('Montréal'));
  await p.locator('.family-drawer').getByRole('button',{name:'Close',exact:true}).click();
  await p.locator('.family-drawer').waitFor({state:'detached'});
  await btn('Family').click();
  await p.locator('.family-close').waitFor();
  await p.goBack();
  await p.locator('.atlas-timeline').waitFor();
  assert.equal(await input.inputValue(),'renee montreal');
  await input.fill('Toronto');
  await p.locator('.atlas-list button').click();
  await p.locator('.atlas-timeline li').filter({hasText:'Marriage'}).getByRole('button',{name:'Open event'}).click();
  await p.locator('.record-event[aria-current=true]').waitFor();
  assert((await p.locator('.record-event[aria-current=true]').textContent()).includes('1885'));
  await p.keyboard.press('Escape');
  await p.locator('.family-drawer').waitFor({state:'detached'});
  await input.fill('');
  await btn('Filters').click();
  const dialog = p.locator('.atlas-dialog[open]');
  const selects = dialog.locator('select');
  assert(await selects.evaluateAll(nodes=>nodes.every(node=>node.getBoundingClientRect().height>=44)));
  await selects.nth(0).selectOption('person');
  await selects.nth(1).selectOption('OCCUPATION');
  await dialog.getByLabel('From year').fill('1905');
  await dialog.getByLabel('To year').fill('1880');
  assert(await btn('Apply filters').isDisabled());
  await dialog.getByLabel('To year').fill('1906');
  await btn('Apply filters').click();
  await showList();
  assert.equal(await p.locator('.atlas-list li').count(),1);
  await p.locator('.atlas-list button').first().click();
  assert((await p.locator('.atlas-timeline').innerText()).includes('BET 1898 AND 1916'));
  await btn('Clear all').first().click();
  await btn('Filters').click();
  await selects.nth(0).selectOption('ancestors');
  await selects.nth(2).selectOption('uncited');
  await btn('Apply filters').click();
  await showList();
  assert.equal(await p.locator('.atlas-list li').count(),1);
  assert((await p.locator('.atlas-list').textContent()).includes('Paris'));
  await btn('Clear all').first().click();
  await btn('Filters').click();
  assert(await dialog.locator('input[type=checkbox]').isChecked());
  await btn('Apply filters').click();
  await showList();
  await tabs.nth(1).click();
  const visible=await p.locator('.atlas-list').innerText();
  for (const label of ['Hidden town','Approximate birth','Private union']) assert(visible.includes(label), label);
  await showMap();
  await waitForMap();
  assert.equal(requests.filter(r=>r.endsWith('.bin')).length,2);
  assert.equal(calls.filter(op=>op==='TreeResearch').length,1);
  assert.deepEqual(errors,[]);
  await p.close();
}
async function aliases(br,phone) {
  const {p,calls,requests,errors}=await open(br,phone?360:1320,phone?760:860,{aliases:true,dark:phone});
  const btn = name => button(p,name);
  const input = p.locator('.atlas-search input');
  const list = p.locator('.atlas-list button');
  const timeline = p.locator('.atlas-timeline');
  const review = p.locator('.map-review[open]');
  const town = 'Cobourg, Ontario, Canada';
  const hidden = /Hidden Road|Private Lane|Jo Sample|Ari Sample/;
  const back = async () => {
    await p.locator('.atlas-back').click();
    if (phone && await btn('List').isVisible()) await btn('List').tap();
  };
  async function inspect(trigger,original) {
    await trigger.press('Enter');
    await review.waitFor();
    assert.equal(await review.locator('bdi').textContent(),original);
    assert(await button(review,'Cancel').evaluate(el=>el===document.activeElement));
    await p.keyboard.press('Escape');
    await review.waitFor({state:'detached'});
    assert(await trigger.evaluate(el=>el===document.activeElement));
  }
  try {
    await historicalOnly(p);
    const pin = btn(town+' · 5 events');
    await pin.waitFor();
    assert.equal(await p.locator('.atlas-pin').count(),1);
    assert.equal(await pin.getAttribute('data-cluster'),null);
    assert(!hidden.test(await p.locator('.atlas').textContent()));
    await pin.press('Enter');
    await timeline.waitFor();
    const title = p.locator('.atlas-scroll h2 .map-lookup');
    assert.equal(await title.textContent(),town);
    assert.match(await p.locator('.atlas-location').innerText(),/5 events · Approximate locality/);
    assert.equal(await p.locator('.atlas-summary span').textContent(),'6 events total');
    assert.deepEqual(await timeline.locator('.map-lookup').allTextContents(),[
      'Cobourg, Northumberland, Ontario, Canada', town, 'Cobourg, Northumberland County, Ontario, Canada',
      'Cobourg ON, Canada', '19 Archive Street, Cobourg, Ontario, Canada',
    ]);
    assert.equal(await timeline.locator('li').filter({hasText:'Marriage'}).count(),1);
    assert.equal(await timeline.locator('li').filter({hasText:'Marriage'}).locator('.atlas-names button').count(),2);
    assert(!hidden.test(await timeline.innerText()));
    assert(await timeline.evaluate(el=>document.documentElement.scrollWidth===innerWidth &&
      [...el.querySelectorAll('.map-lookup')].every(row=>row.scrollWidth<=row.clientWidth+1 &&
        row.getBoundingClientRect().right<=innerWidth+1 && row.offsetHeight>=44)));
    await p.screenshot({path:path.join(shots,`places-${br.browserType().name()}-${phone?'phone':'desktop'}-variants.png`),
      animations:'disabled'});
    await inspect(title,town);
    await inspect(timeline.locator('.map-lookup').last(),'19 Archive Street, Cobourg, Ontario, Canada');
    await back();
    assert.equal(await list.count(),1);
    assert.match(await list.innerText(),/Ontario, Canada[\s\S]*5 events/);
    await p.locator('.atlas-tabs button').last().click();
    assert.match(await list.innerText(),/Ontario, USA/);
    for (const [query,count] of [[town,5],['Northumberland',2],['County',1],['19 Archive',1],['Lee Cobourg',2]]) {
      await input.fill(query);
      await list.first().waitFor();
      assert.equal(await list.count(),1,query);
      assert.equal(await list.locator('.atlas-count').textContent(),count===1?'1 event':count+' events',query);
      assert.match(await list.innerText(),/Cobourg[\s\S]*Ontario, Canada/);
    }
    if (!phone) {
      await input.fill('19 Archive');
      await btn('Regions').click();
      await list.filter({hasText:'Ontario'}).waitFor();
      assert.doesNotMatch(await list.innerText(),/19 Archive|Cobourg/);
      assert.equal(await list.locator('.atlas-count').textContent(),'1 event');
      await btn('Localities').click();
      await input.fill('Lee Cobourg');
      await list.filter({hasText:town.split(',')[0]}).waitFor();
    }
    await list.press('Enter');
    await timeline.waitFor();
    assert.equal(await timeline.locator('li').count(),2);
    await back();
    for (const query of ['Hidden Road','Private Lane']) {
      await input.fill(query);
      await p.locator('.atlas-empty').waitFor();
      assert.equal(await list.count(),0);
      assert.equal(await p.locator('.atlas-summary span').innerText(),'');
      assert(!hidden.test(await p.locator('.atlas').textContent()));
    }
    await input.fill(town);
    await btn('Filters').click();
    const dialog=p.locator('.atlas-dialog[open]');
    await dialog.getByLabel('Include people who may be living').check();
    await btn('Apply filters').click();
    await list.filter({hasText:'7 events'}).click();
    await timeline.waitFor();
    assert.match(await timeline.innerText(),/48 Private Lane[\s\S]*26 Hidden Road/);
    await back();
    await list.filter({hasText:'7 events'}).waitFor();
    await historicalOnly(p);
    await list.filter({hasText:'5 events'}).waitFor();
    await btn('Clear all').click();
    await list.filter({hasText:'7 events'}).waitFor();
    assert.equal(requests.filter(r=>r.endsWith('.bin')).length,2);
    assert.deepEqual(calls,['TreeCanvas','TreeResearch']);
    assert.deepEqual(errors,[]);
  } finally {await p.close();}
}
async function namedAreas(br) {
  const {p,errors}=await open(br,1320,860,{areas:true});
  try {
    await p.locator('.atlas-pin').first().waitFor();
    await p.getByLabel('Search by place or person').fill('Northumberland East');
    const row=p.locator('.atlas-list button');
    await row.filter({hasText:'2 events'}).waitFor();
    assert.equal(await row.count(),1);
    assert.equal(await p.locator('.atlas-pin').count(),0);
    await row.click();
    assert.match(await p.locator('.atlas-location').innerText(),/Known area/);
    assert.equal(await p.locator('.atlas-scroll h2 .map-lookup').count(),0);
    assert.deepEqual(await p.locator('.atlas-timeline .map-lookup').allTextContents(),
      ['Northumberland East, Ontario','Northumberland East, Ontario, Canada']);
    await p.locator('.atlas-back').click();
    await button(p,'Regions').click();
    await row.filter({hasText:'Ontario'}).waitFor();
    await p.locator('.atlas-pin').first().waitFor();
    assert.equal(await row.locator('.atlas-count').textContent(),'2 events');
    assert.deepEqual(errors,[]);
  } finally { await p.close(); }
}
async function finderPlaces(br) {
  const {p,requests,errors,calls}=await open(br,1320,860,{familyOnly:true,finder:true});
  try {
    await button(p,'Find person').click();
    await button(p,'Other names, places & filters').click();
    const input=p.getByLabel('Personal event place');
    const results=p.locator('.family-results .person-result');
    await input.fill('Cobourg Ontario Canada');
    await results.filter({hasText:'Cobourg, Ontario, Canada'}).waitFor();
    for (const term of ['Northumberland','St Johns','St. John’s','Cobourg Ontario Canada']) {
      await input.fill(term);
      await results.filter({hasText:'Alex Sample'}).waitFor();
      assert.equal(await results.count(),1);
      assert.match(await results.first().innerText(),/Cobourg, Ontario, Canada/);
    }
    // Search terms must belong to a single event.
    await input.fill('Cobourg Newfoundland');
    await results.first().waitFor({state:'detached'});
    assert.deepEqual(calls,['TreeCanvas','TreeResearch']);
    assert.equal(requests.filter(r=>r.endsWith('.bin')).length,1);
    assert.deepEqual(errors,[]);
  } finally {await p.close();}
}
async function profilesFirst(br) {
  const {p,requests,errors,calls}=await open(br,1320,860,{familyOnly:true});
  const assets = name=>requests.filter(url=>url.includes('/'+name+'-') && url.endsWith('.bin')).length;
  const btn=name=>button(p,name);
  const profile=p.locator('.profile-page');
  const enter=async name=>{
    if (name) await p.locator('.family-cards button').filter({hasText:name}).click();
    await button(p.locator('.family-current'),'Profile').click();
    await profile.waitFor();
  };
  try {
    // Each unique detail needs a different translation. Wait for the result
    // to verify the worker completed before moving on to the next profile.
    for (const [name,place] of [[null,'Toronto, Ontario, Canada'],['Alex Sample','Cobourg, Ontario, Canada'],
      ['Lee Sample','London, Ontario, Canada']]) {
      await enter(name);
      await profile.locator('.profile-vitals .map-lookup').filter({hasText:place}).first().waitFor();
      if (name==='Alex Sample') {
        const original = 'Cobourg, Northumberland County, Ontario, Canada';
        const trigger = profile.locator('.profile-vitals .map-lookup').filter({hasText:place});
        assert.equal(await profile.locator('.record-timeline .map-lookup').first().textContent(),original);
        await trigger.press('Enter');
        const review=p.locator('.map-review[open]');
        await review.waitFor();
        assert.match(await review.innerText(),/Shown on map · Cobourg, Ontario, Canada/);
        assert.match(await review.innerText(),/Text to search in Google Maps/);
        assert.equal(await review.locator('bdi').textContent(),original);
        await p.keyboard.press('Escape');
        await review.waitFor({state:'detached'});
        assert(await trigger.evaluate(el=>el===document.activeElement));
      }
      assert.equal(assets('gazetteer'),1,'Public place data should be reused across profiles');
      assert.equal(assets('basemap'),0,'Profiles do not need map geometry');
      assert(!calls.includes('TreeResearch'),'A single profile must not request the entire tree');
      await button(p.locator('.family-drawer'),'Close').click();
      await profile.waitFor({state:'detached'});
    }
    await enter('Jo Sample');
    await button(profile,'View places').click();
    await p.locator('.atlas-list button').filter({hasText:'Hidden town'}).waitFor();
    await historicalOnly(p);
    await p.getByText('Places hidden for privacy').waitFor();
    assert.equal(assets('gazetteer'),1);
    assert.equal(assets('basemap'),1);
    assert.equal(calls.filter(op=>op==='TreeResearch').length,1);
    const dialog=p.locator('.atlas-dialog[open]');
    const type=dialog.getByRole('combobox',{name:'Event',exact:true});
    const include=dialog.getByLabel('Include people who may be living');
    const hiddenTypes=p.locator('.atlas-dialog option:is([value="NATURALIZATION"],[value="DIVORCE"])');
    await btn('Review filters').click();
    assert.equal(await hiddenTypes.count(),0,'Private personal and union event types must stay hidden');
    await include.check();
    assert.equal(await hiddenTypes.count(),2);
    await type.selectOption('NATURALIZATION');
    await include.uncheck();
    assert.equal(await type.inputValue(),'','Opting out must clear a now-private event type');
    assert.equal(await hiddenTypes.count(),0);
    await include.check();
    await type.selectOption('NATURALIZATION');
    await btn('Apply filters').click();
    await p.locator('.atlas-active').filter({hasText:'Naturalization'}).waitFor();
    await btn('Show entire tree').click();
    await p.locator('.atlas-list button').filter({hasText:'Hidden town'}).waitFor();
    await btn('Filters').click();
    assert.equal(await type.inputValue(),'NATURALIZATION');
    assert(await include.isChecked());
    assert.deepEqual(errors,[]);
  } finally {await p.close();}
}
async function resilience(br) {
  for (const options of [{viewer:true},{blocked:true},{indexFailure:'fetch'},{indexFailure:'decode'},{deny:true},{empty:true}]) {
    const {p,errors,calls,requests}=await open(br,1100,780,options);
    if (options.viewer) assert.deepEqual(calls,['TreeCanvas']);
    if (options.blocked || options.indexFailure) {
      await button(p,'Retry map').waitFor();
      assert.equal(await p.locator('.atlas-list li').count(),13,'All locations remain visible during a map failure');
      await button(p,'Retry map').click();
      await p.locator('.atlas-pin').first().waitFor();
      assert.equal(requests.filter(url=>url.includes('/gazetteer-')).length,options.indexFailure?2:1);
    }
    if (options.deny) {
      await button(p,'Retry').click();
      await p.locator('.atlas-pin').first().waitFor();
    }
    if (options.empty) {
      await p.getByText('No event places recorded').waitFor();
      assert.equal(await p.locator('.atlas-pin').count(),0);
    }
    assert.deepEqual(errors,[]);
    await p.close();
  }
}
async function profileFilters(br, phone) {
  const {p,calls,errors}=await open(br,phone?390:1380,800,{profileCases:true,dark:phone});
  const shot=async state=>{
    await paint(p);
    await p.screenshot({path:path.join(shots,`places-${br.browserType().name()}-${phone?'phone':'desktop'}-${state}.png`),
      animations:'disabled'});
  };
  const btn=name=>button(p,name);
  const heading=p.locator('.atlas-empty strong');
  const input=p.locator('.atlas-search input');
  const active=p.locator('.atlas-active');
  const dialog=p.locator('.atlas-dialog[open]');
  const select=name=>dialog.getByRole('combobox',{name,exact:true});
  const people=select('People');
  const include=dialog.getByLabel('Include people who may be living');
  const preview=p.locator('.family-current');
  const view=async name=>{
    await btn('Family').click();
    await p.locator('.family-cards button').filter({hasText:name}).click();
    await button(preview,'Profile').click();
    await button(p.locator('.profile-page'),'View places').click();
    await active.filter({hasText:name}).waitFor();
    if(name!=='Ari Sample') {
      if(name==='Jo Sample') await p.locator('.atlas-list button').filter({hasText:'Hidden town'}).waitFor();
      await historicalOnly(p);
    }
    await heading.waitFor();
  };
  const clear=async()=>{
    await button(preview,'Clear selection').press('Enter');
    await p.locator('.family-current[data-preview]').waitFor({state:'detached'});
  };
  await p.locator('.atlas-pin').first().waitFor();
  await view('Jo Sample');
  assert.equal(await heading.innerText(),'Places hidden for privacy');
  assert.match(await active.innerText(),/Events for Jo Sample · 2001/);
  assert.equal(await p.locator('.atlas-summary').textContent(),'');
  await shot('privacy');
  if (phone) {
    for (const [width,height] of [[320,320],[520,320],[521,320],[559,320],[710,320],[711,320],[1120,720],[1121,720],[390,800]]) {
      await p.setViewportSize({width,height});
      await paint(p);
      assert(await active.evaluate(el=>{
        const [scope,reset]=[...el.querySelectorAll('button')].map(btn=>btn.getBoundingClientRect());
        const search=document.querySelector('.atlas-search input').getBoundingClientRect();
        return scope.width>=44 && scope.height>=44 && scope.right<=reset.left &&
          reset.right<=innerWidth && search.width>=44 && document.documentElement.scrollWidth===innerWidth;
      }), 'Filter controls clipped or overlapping at '+width+'×'+height);
    }
  }
  assert.match(await p.locator('.atlas-empty').innerText(),/Include people who may be living/);
  assert(!/Hidden town|Do not map/.test(await p.locator('.atlas').textContent()));
  assert.equal(await p.locator('.atlas-pin').count(),0);
  for (const term of ['Hidden town','No Such Town']) {
    await input.fill(term);
    assert.equal(await heading.innerText(),'No matching events','Search must not confirm a private location');
  }
  await btn('Clear search').click();
  assert(await input.evaluate(el=>el===document.activeElement));
  await btn('Review filters').click();
  assert.equal(await people.inputValue(),'person');
  assert(!await include.isChecked());
  await include.check();
  await p.keyboard.press('Escape');
  await dialog.waitFor({state:'detached'});
  assert.equal(await heading.innerText(),'Places hidden for privacy');
  await btn('Review filters').press('Enter');
  assert(!await include.isChecked(),'Cancel must leave privacy enabled');
  await include.press('Space');
  await btn('Apply filters').press('Enter');
  await p.locator('.atlas-list button').filter({hasText:'Hidden town'}).waitFor();
  await dialog.waitFor({state:'detached'});
  await p.locator('.atlas-filter:focus').waitFor();
  assert.match(await p.locator('.atlas-tabs button[aria-pressed=true]').textContent(),/^Unplaced\s+1$/);
  await input.fill('Canada');
  await btn('Filters').click();
  await select('Event').selectOption('BIRTH');
  await dialog.getByLabel('From year').fill('1800');
  await select('Evidence').selectOption('cited');
  await btn('Apply filters').click();
  if (phone) {
    await btn('Show entire tree').press('Enter');
    await p.locator('.family-current[data-preview]').waitFor({state:'detached'});
    assert(await btn('Filters').evaluate(el=>el===document.activeElement),'Show entire tree lost keyboard focus');
  } else {
    // Map state survives view changes. Clearing a linked preview in another
    // chart clears the person scope and preserves the selected filters.
    await btn('Fan').click();
    await p.locator('.family-browser[data-view=fan]').waitFor();
    await clear();
    await btn('Places').click();
    await p.locator('.atlas-pin').first().waitFor();
  }
  assert.equal(await input.inputValue(),'Canada');
  assert(!/Jo Sample|Recent profiles included/.test(await active.innerText()));
  await btn('Filters').click();
  assert.equal(await people.inputValue(),'all');
  assert(await include.isChecked(),'Clearing a profile preserves the selected filter');
  assert.equal(await select('Event').inputValue(),'BIRTH');
  assert.equal(await dialog.getByLabel('From year').inputValue(),'1800');
  assert.equal(await select('Evidence').inputValue(),'cited');
  await p.keyboard.press('Escape');
  await dialog.waitFor({state:'detached'});

  await view('Alex Sample');
  assert.equal(await heading.innerText(),'Places hidden for privacy','Shared places require both partners');
  await btn('Review filters').click();
  await people.selectOption('ancestors');
  await btn('Apply filters').click();
  await clear();
  assert.match(await active.innerText(),/Ancestors of Alex Sample/,'An independent branch must stay selected');

  await view('Ari Sample');
  assert.equal(await heading.innerText(),'No event places recorded');
  await shot('missing');
  assert.match(await p.locator('.atlas-empty').innerText(),/Contact/);
  assert(!/Do not map/.test(await p.locator('.atlas').textContent()));
  await btn('View profile').click();
  await p.locator('.profile-page .profile-name').filter({hasText:'Ari Sample'}).waitFor();
  assert.equal(calls.filter(op=>op==='TreeResearch').length,1);
  assert.deepEqual(errors,[]);
  await p.close();
}
async function lateSources(br) {
  for(const moveAway of [false,true]){
    let release;
    const sourceGate=new Promise(resolve=>{release=resolve;});
    const {p,errors}=await open(br,390,800,{sourceGate});
    try {
      await p.locator('.atlas-pane canvas').waitFor();
      if(await button(p,'List').isVisible())await button(p,'List').click();
      await p.locator('.atlas-list button').filter({hasText:'Toronto'}).first().click();
      await p.locator('.atlas-timeline li').filter({hasText:'Marriage'}).getByRole('button',{name:'Open event'}).click();
      const panel=p.locator('.family-drawer');
      await panel.locator('.record-source-status').waitFor();
      const selected=panel.locator('.record-event[aria-current=true]');
      await p.waitForFunction(()=>document.activeElement.matches('.record-event[aria-current=true]'));
      await paint(p);
      if(moveAway){
        await panel.hover();
        await p.mouse.wheel(0,-3500);
        await p.waitForFunction(()=>document.querySelector('.family-drawer').scrollTop===0);
        await paint(p);
      }
      release();
      await panel.locator('.record-source-status').waitFor({state:'detached'});
      await paint(p);
      assert.equal(await panel.locator('.record-citation').count(),9);
      if(moveAway)assert.equal(await panel.evaluate(el=>el.scrollTop),0,'Sources pulled the reader away');
      else assert(await selected.evaluate(el=>{
        const drawer=el.closest('aside'), box=el.getBoundingClientRect();
        return document.activeElement===el && box.top>=drawer.querySelector('.family-row').getBoundingClientRect().bottom &&
          box.bottom<=drawer.getBoundingClientRect().bottom;
      }),'A slow catalogue displaced the selected event');
      assert.deepEqual(errors,[]);
    } finally {release();await p.close();}
  }
}
async function returnFocus(br) {
  const {p,errors}=await open(br,1370,790,{large:true});
  await p.locator('.atlas-pin').first().waitFor({timeout:30000});
  await button(p,'Regions').click();
  const row=p.locator('.atlas-list button').nth(23);
  const offset=()=>p.locator('.atlas-scroll').evaluate(el=>el.scrollTop);
  await row.focus();
  await paint(p);
  const top=await offset();
  assert(top>100);
  await p.keyboard.press('Enter');
  for (const visit of [1,2]) {
    if (visit===2) await p.goForward();
    await p.locator('.atlas-timeline').waitFor();
    await p.goBack();
    await row.waitFor();
    await paint(p);
    assert(await row.evaluate(node=>node===document.activeElement),'Lost place focus on Back');
    assert.equal(await offset(),top);
  }
  for (const width of [340,480,559,560,568,640]) {
    await p.setViewportSize({width,height:320});
    await paint(p);
    if(await button(p,'List').isVisible())await button(p,'List').click();
    assert(await p.locator('.atlas-scroll').evaluate(el=>{
      const tabs=el.querySelector('.atlas-tabs');
      return el.clientHeight>=tabs.clientHeight+44 && document.documentElement.scrollWidth===innerWidth;
    }),'No room for a place below the tabs at '+width);
  }
  assert.deepEqual(errors,[]);
  await p.close();
}
(async()=>{
  fs.mkdirSync(shots,{recursive:true});
  for(const engine of process.argv[2]==='metrics'?[chromium]:[chromium,webkit]) {
    const br=await engine.launch(engine===chromium?chromeOptions:{});
    try {
      if(process.argv[2]==='metrics') {
        for(let i=0;i<Number(process.argv[3]||1);i++) await metrics(br);
      } else {
        await exercise(br,false);
        await exercise(br,true);
        await aliases(br,false);
        await aliases(br,true);
        await profilesFirst(br);
        await finderPlaces(br);
        await namedAreas(br);
        await resilience(br);
        await profileFilters(br,false);
        await profileFilters(br,true);
        await lateSources(br);
        await returnFocus(br);
        console.log(engine.name(),br.version(),'Places desktop, phone, failed loads and viewer pass');
      }
    } finally {await br.close();}
  }
})().catch(error=>{console.error(error);process.exitCode=1;});
