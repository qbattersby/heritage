// Synthetic person and union reading, guide walkthroughs and failed writes. No live requests.
const fs = require('node:fs');
const assert = require('node:assert/strict');
const path = require('node:path');
const { chromium, webkit } = require('playwright');
const chromeOptions = process.env.HERITAGE_CHROMIUM === 'chrome' ? {channel:'chrome'} : {};
const dist = require('../preview/server.cjs').previewDist(process.argv[2]);
const shots = path.resolve(__dirname, '../../.build/browser-checks', path.basename(dist));
const origin = 'https://heritage.invalid';
const portrait = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><rect width="100" height="100" fill="#bddacf"/><g fill="#487268"><circle cx="50" cy="38" r="22"/><circle cx="50" cy="102" r="40"/></g></svg>';
const picture = '<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="800"><rect width="1200" height="800" fill="#b8d9e0"/><circle cx="890" cy="198" r="90" fill="#fcdf82"/><path d="M0 490Q400 190 1200 535V800H0" fill="#52795e"/><path d="M0 605Q800 300 1200 610V800H0" fill="#34594e"/></svg>';
const mixedNotes = [
  'Fictional profile', '', 'Notes on the facts', '• Birth · 1836: East Meadow.', '• Residence · 1850: Elm Street.', '',
  'Family &amp; neighbours appear on the same page. https://archive.example.invalid/find?book=2&amp;page=11',
].join('\n');
const wait = page => page.evaluate(async () => {
  await document.fonts.ready;
  await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
});
async function gallery(page,panel,id,fr,fault,restoreImage){
  const viewer=page.locator('dialog.photo-viewer[open]');
  const action=(en,local)=>viewer.getByRole('button',{name:fr?local:en,exact:true});
  const top=()=>panel.evaluate(el=>el.scrollTop);
  const opened=async file=>{
    const url='/api/media/'+file+'/file';
    const image=viewer.locator('.photo-stage img[src="'+url+'"]');
    await image.waitFor();
    await image.evaluate(el=>el.decode());
    await wait(page);
    assert.equal(await viewer.locator('a[target="_blank"]').getAttribute('href'),url);
    assert.equal(await image.getAttribute('alt'),await viewer.locator('h3').textContent());
    assert.equal(page.context().pages().length,1);
    assert(await viewer.evaluate(el=>{
      const r=el.getBoundingClientRect();
      return r.x>=-1&&r.y>=-1&&r.right<=innerWidth+1&&r.bottom<=innerHeight+1 &&
        el.scrollWidth<=el.clientWidth+1;
    }),'The photo dialog exceeded the viewport');
    const lost=await viewer.evaluate(el=>el.contains(document.activeElement)?null:document.activeElement?.tagName);
    assert.equal(lost,null,'Focus escaped the viewer on '+file+' to '+lost);
    assert(await viewer.locator('button,a').evaluateAll(controls=>controls.every(el=>{
      const r=el.getBoundingClientRect();
      return r.width>=44&&r.height>=44&&r.left>=0&&r.right<=innerWidth+1&&r.top>=0&&r.bottom<=innerHeight+1;
    })),'Small or clipped gallery controls');
    return image;
  };
  const returned=async(opener,scroll)=>{
    await viewer.waitFor({state:'detached'});
    await wait(page);
    assert(await opener.evaluate(el=>document.activeElement===el),'Lost photo trigger focus');
    assert(Math.abs(await top()-scroll)<2,'Lost profile scroll position');
  };
  const doc=panel.locator('.record-media a[target="_blank"]');
  assert.equal(await doc.count(),1,'Only a non-image should link directly to the original');
  assert.equal(await doc.getAttribute('href'),'/api/media/m2/file');
  assert.match(await doc.innerText(),/A history in letters/);
  assert.match(await doc.innerText(),fr?/Ouvrir l’original \(nouvel onglet\)/:/Open original \(new tab\)/);
  assert.match(await doc.getAttribute('rel'),/\bnoopener\b/);
  assert.match(await doc.getAttribute('rel'),/\bnoreferrer\b/);
  assert.equal(await panel.locator('.record-media button').count(),2);
  if(!fault){
    const portrait=panel.locator('button.record-portrait');
    await portrait.scrollIntoViewIfNeeded();
    await portrait.focus();
    const scroll=await top();
    await portrait.press('Enter');await opened('head');
    assert(await action('Close','Fermer').evaluate(el=>document.activeElement===el),'Keyboard should start on Close');
    await page.keyboard.press('Escape');await returned(portrait,scroll);
  }
  const tile=panel.locator('.record-media').getByRole('button',{name:'Garden party',exact:true});
  await doc.scrollIntoViewIfNeeded();
  await wait(page);
  await panel.screenshot({path:path.join(shots,id+'-media.png'),animations:'disabled'});
  await tile.evaluate(el=>el.scrollIntoView({block:'center'}));
  if(id==='desktop')await tile.focus();
  await wait(page);
  const scroll=await top();
  if(id==='desktop')await tile.press('Enter');
  else{
    // A locator tap can re-scroll a short landscape drawer before pointerdown.
    // Tap the already visible tile in place to compare its actual scroll offset.
    const box=await tile.boundingBox();
    await page.touchscreen.tap(box.x+box.width/2,box.y+box.height/2);
  }
  const photo=await opened('m1');
  assert(await action('Close','Fermer').evaluate(el=>document.activeElement===el),'The gallery needs a predictable first control');
  const stage=viewer.locator('.photo-stage');
  const zoom=async()=>Number(await stage.getAttribute('data-zoom'));
  const size=await photo.boundingBox();
  assert.equal(await zoom(),1);
  await page.screenshot({path:path.join(shots,id+'-gallery.png'),animations:'disabled'});
  await action('Zoom in','Agrandir').click();await wait(page);
  const enlarged=await zoom();
  assert(enlarged>1 && (await photo.boundingBox()).width>size.width,'Photo did not enlarge');
  await action('Zoom out','Réduire').click();await wait(page);
  assert(await zoom()<enlarged);
  await action('Zoom in','Agrandir').click();await action('Fit','Ajuster').click();
  await wait(page);assert.equal(await zoom(),1);
  if(id==='desktop'||id==='guest'){
    const bounds=await stage.boundingBox();
    const x=bounds.x+bounds.width/2, y=bounds.y+bounds.height/2;
    if(id==='desktop'){
      await stage.click();await wait(page);
      assert(await zoom()>1,'Clicking a photo should enlarge it');
      await action('Fit','Ajuster').click();await wait(page);
      assert.equal(await zoom(),1);
      // Reaching a limit can disable the focused control. In either case the
      // viewer must retain keyboard events, including its arrow shortcuts.
      const larger=action('Zoom in','Agrandir');
      const smaller=action('Zoom out','Réduire');
      for(const limit of [8,1]){
        await larger.focus();
        if(limit===8){
          for(let i=0;i<6;i++)await page.keyboard.press('Enter');
        }else{
          await page.keyboard.press('=');
          assert(await zoom()>1);
          await smaller.press('Enter');
        }
        await wait(page);assert.equal(await zoom(),limit);
        assert(await viewer.evaluate(el=>el.contains(document.activeElement)),'Focus lost at zoom '+limit);
        await page.keyboard.press('ArrowLeft');await opened('head');
        await page.keyboard.press('ArrowRight');await opened('m1');
      }
      await page.mouse.move(x,y);
      await page.mouse.wheel(0,-200);
      await viewer.locator('.photo-stage:not([data-zoom="1"])').waitFor();
      assert(await zoom()>1);
      await page.mouse.down();
      await page.mouse.move(x,y-50,{steps:4});
      await page.mouse.up();await wait(page);
      const moved=await photo.boundingBox();
      assert(moved.y+moved.height/2<y-30,'Zoomed photo did not pan');
      await page.keyboard.press('0');
    }else{
      const session=await page.context().newCDPSession(page);
      const touch=(type,touchPoints)=>session.send('Input.dispatchTouchEvent',{type,touchPoints});
      const fingers=d=>[{id:1,x:x-d,y},{id:2,x:x+d,y}];
      await touch('touchStart',fingers(36));
      for(const d of [44,58,75,90])await touch('touchMove',fingers(d));
      await touch('touchEnd',[]);await session.detach();await wait(page);
      assert(await zoom()>1.8,'Touch pinch was interrupted');
      await action('Fit','Ajuster').tap();
    }
    await wait(page);assert.equal(await zoom(),1);
  }
  if(id!=='fr-phone'){
    // A missing file keeps the viewer usable. Retrying recovers the same
    // image. Paging between images should still create one Back step.
    const next=action('Next photo','Photo suivante');
    await next.click();
    const retry=action('Try again','Réessayer');
    await retry.waitFor();
    await page.screenshot({path:path.join(shots,id+'-missing-file.png'),animations:'disabled'});
    restoreImage();
    if(id==='desktop')await retry.press('Enter');else await retry.click();
    await opened('m3');
    await action('Previous photo','Photo précédente').click();await opened('m1');
    if(id==='desktop')await page.keyboard.press('ArrowRight');else await next.click();
    await opened('m3');
    if(id==='desktop'||id==='narrow'){
      // A long album visit must not evict the underlying profile from
      // navigation history or hit WebKit's history write rate limit.
      const token=await page.evaluate(()=>history.state.usr.treeBookmark);
      for(let i=0;i<123;i++){
        await page.keyboard.press('ArrowRight');
        const file=['head','m1','m3'][i%3];
        await stage.locator('img[src="/api/media/'+file+'/file"]').waitFor();
      }
      await opened('m3');
      assert.equal(await page.evaluate(()=>history.state.usr.treeBookmark),token);
    }
    await page.goBack();await returned(tile,scroll);
    const recovered=panel.locator('.record-media img[src="/api/media/m3/file"]');
    await recovered.waitFor();
    await recovered.evaluate(el=>el.decode());
    await page.goForward();await opened('m3');
  }
  await action('Close','Fermer').click();await returned(tile,scroll);
  assert.doesNotMatch(await page.evaluate(()=>JSON.stringify([history.state,location.href,sessionStorage,localStorage])),
    /Garden party|Garden at dusk|\/api\/media\/|Fictional profile|archive\.example/);
}
async function profileLayout(panel, guest, width) {
  const controls=panel.locator('.record-more :is(.profile-hints, summary)');
  const rows=await controls.evaluateAll(items=>items.map(el=>{
    const r=el.getBoundingClientRect();
    return r.y+r.height/2;
  }));
  assert.equal(rows.length,guest?2:4);
  assert(Math.abs(rows.at(-1)-rows.at(-2))<=1,width+' Contact wrapped away from Identity');
  if(!guest)assert(Math.abs(rows[0]-rows[1])<=1,width+' split Research and Hints');
  assert(await panel.locator('.record-details summary').evaluateAll(items=>items.every(el=>{
    const after=getComputedStyle(el,'::after');
    return after.content!=='none' && after.display!=='none' && getComputedStyle(el,'::before').content==='none';
  })),width+' disclosures should have a trailing indicator');

  // Measure the text itself. A citation can wrap onto several lines, and
  // the page number can be indented inside a full-width block.
  const issues=await panel.locator('.record-reference').evaluateAll(items=>{
    const firstLine=el=>{
      const range=document.createRange();
      range.selectNodeContents(el);
      return [...range.getClientRects()].find(rect=>rect.width && rect.height);
    };
    const size=el=>parseFloat(getComputedStyle(el).fontSize);
    const issues=[];
    for(const row of items){
      const heading=row.querySelector('.record-citation, .record-source-title');
      const label=heading.querySelector('span'), title=firstLine(label);
      const book=heading.querySelector('svg').getBoundingClientRect();
      if(!book.width || book.right>=title.left || Math.abs(book.y+book.height/2-title.y-title.height/2)>3)
        issues.push('Book position for '+label.innerText);
      for(const page of row.querySelectorAll('.record-page')){
        if(Math.abs(firstLine(page).left-title.left)>1 || size(page)>=size(label) || size(label)-size(page)>3)
          issues.push('Page text for '+label.innerText);
      }
    }
    return issues;
  });
  assert.deepEqual(issues,[],width+' source layout');
}
async function exercise(browser, id, width, height, { guest=false, fr=false, dark=false, fault=false }={}) {
  const page = await browser.newPage({
    viewport: { width,height }, hasTouch: width <= 850, colorScheme: dark ? 'dark' : 'light',
    locale: fr ? 'fr-CA' : 'en-CA', reducedMotion:'reduce', serviceWorkers:'block',
  });
  page.setDefaultTimeout(5000);
  const errors = [], calls = [], changes = [];
  const largeNote = id==='desktop' ? 'First passage. '+'x'.repeat(511)+'𐐷'+'x'.repeat(211389)+' Final evidence.' : '';
  let allowImage=id==='fr-phone';
  const events = [
    ['last','DEATH','BET 1905 AND 1907','1905-01-01',id==='narrow'
      ? 'Harbour Point, Upper Meadow Parish, New Brunswick, Canada' : 'Harbour Point, New Brunswick'],
    ['first','BIRTH','ABT 1836','1836-01-01','East Meadow, Ontario, Canada'],
    ['job','OCCUPATION',null,null,'Rivertown'],
    ['second','BAPTISM','13 MAR 1837','1837-03-13',null],
  ].map(([id,type,dateValue,dateSort,place])=>({
    __typename:'Event',id,type,dateValue,dateSort:dateSort && dateSort+'T00:00:00.000Z',place,
    description:id==='job'?'Boatbuilder':null,notes:id==='first'?'Year estimated from a later census.':null,
    citations:id==='first'?[{__typename:'Citation',id:'c1',page:'Page 12, line 9',quality:0,
      source:{__typename:'Source',id:'s2',title:'Parish register'}},
      {__typename:'Citation',id:'c2',page:'Page 9',quality:3,source:{__typename:'Source',id:'s1',title:'Parish register'}}]:[],
  }));
  const sources = ['s1','s2'].map((id, ix)=>({__typename:'Source',id,title:'Parish register',
    author:ix?'Historical Society':'Local Library',publication:'Volume 3',
    repository:ix?'Cedar Archive':'Other Archive',notes:ix?'Check the handwritten margin.':null}));
  // A source can have a title, a page, a citation-level zero or a missing
  // catalogue entry. Only actual extra information warrants a disclosure.
  for (const [id,title,page,quality] of [
    ['bare','Family recollection',null,null], ['page','Meeting minutes','Page 42',null],
    ['web','Town archive','https://town.example.invalid/index?book=2&amp;page=6',null],
    ['zero','Field register',null,0], ['gone','Unlisted source',null,null],
    ['rated','Interview',null,1],
  ]){
    const source={__typename:'Source',id,title};
    if(id!=='gone'&&id!=='rated')sources.push({...source,author:null,publication:'  ',repository:null,notes:null});
    events.find(e=>e.id==='last').citations.push({__typename:'Citation',id:'cite-'+id,page,quality,source});
  }
  const persons = [
    ['A', 'Rae, Linden','Maple'],['B','Robin','Birch'],['C','Isabel','Maple'],['D','Lee','Stone'],
  ].map(([id,firstName,lastName])=>({
    __typename:'Person',id,firstName,lastName,photoMediaId:id==='A'?(fault?'noimage':'head'):null,sex:id==='A'||id==='C'?'FEMALE':'MALE',
    birthDate:id==='A'?'ABT 1836':null,deceased:true,
  }));
  const person = index=>persons.find(item=>item.id===index);
  const child = {__typename:'UnionChild',personId:'A',pedigree:'ADOPTED',person:person('A')};
  const union = {__typename:'Union',id:'family',treeId:'sample',notes:'Union notes',type:'MARRIAGE',date:'1866',
    partners:[person('A'),person('B')],children:[],dissolved:false,
    events:[{__typename:'Event',id:'union-event',type:'MARRIAGE',description:null,dateValue:'1866',
      dateSort:'1866-01-01T00:00:00.000Z',place:'Juniper City',notes:null,citations:[]}]};
  const parents = {...union,id:'parents',notes:'Parent notes',partners:[person('C'),person('D')],children:[child],events:[]};
  const tree = {id:'sample',__typename:'Tree',name:'Meadow Family',persons,unions:[parents,union],mySelfPersonId:guest?null:'A'};
  const details = {birthName:'Stone',namePrefix:null,nameSuffix:null,nickname:'R',
    notes:mixedNotes+(fault?' <img src=x onerror=alert(1)> javascript:alert(1)':''),
    email:'test@example.invalid',phone:null,address:'Town Square',
    media:[{id:'m1',__typename:'Media',type:'IMAGE',title:'Garden party',filePath:'file.jpg',mimeType:'image/jpeg',links:[]},
      {id:'m3',__typename:'Media',type:'IMAGE',title:'Garden at dusk',filePath:'dusk.jpg',mimeType:'image/jpeg',links:[]},
      {id:'m2',__typename:'Media',type:'DOCUMENT',title:'A history in letters',filePath:'file.pdf',mimeType:'application/pdf',links:[]}],
    events,parentUnions:[parents],unions:[union]};
  // Exercise the searchable pickers on desktop and native lists on the phone.
  const longLists=id==='desktop';
  if (longLists) for(let n=1;n<=30;n++){
    persons.push({...person('B'),id:'extra'+n,firstName:'Alex',lastName:'Sample '+n});
    sources.push({...sources[0],id:'book'+n,title:'Local archive '+n});
  }
  const newEvents = [];
  const parentUnions = id=>tree.unions.filter(u=>u.children.some(c=>c.personId===id));
  const family = id=>tree.unions.find(u=>u.id===id);
  const record = id=>({
    ...(id==='A'?details:{birthName:null,namePrefix:null,nameSuffix:null,nickname:null,phone:null,
      email:null,address:null,notes:id.startsWith('new')?null:(id==='D'&&largeNote)||'Other notes',media:[],events:newEvents.filter(e=>e.personId===id),
      parentUnions:parentUnions(id),unions:tree.unions.filter(u=>u.partners.includes(person(id)))}),
    ...person(id),treeId:tree.id,
  });
  let rejectNext=false, failSource=fault, failRead=false;
  if (dark) await page.addInitScript(()=>localStorage.setItem('heirloom-theme','dark'));
  page.on('pageerror', e => errors.push(e.message));
  page.on('crash',()=>errors.push('page crash'));
  page.context().on('page',()=>errors.push('Unexpected new tab'));
  await page.context().route('**/*', async route => {
    const req = route.request(), url = new URL(req.url()), p = url.pathname;
    if (url.origin!==origin) {errors.push('External request'); return route.abort();}
    if (p === '/api/trees/sample/sources/usage') return route.fulfill({json:[{id:'s2',count:2}]});
    if (p === '/api/trees/sample/sources/s2/citations') return route.fulfill({json:{more:false,
      entries:['Page 12, line 9','Archive-'+'1234567890'.repeat(9)].map((page,i)=>({
        id:'cite'+i,personId:'A',eventId:'first',type:'BIRTH',dateValue:'14 MAR 1836',page,names:[person('A')],
      }))}});
    if (p === '/api/auth/status') return route.fulfill({ json: { setupRequired: false, passkeysEnabled: false } });
    if (p==='/api/auth/me')return route.fulfill({json:{role:guest?'MEMBER':'ADMIN',...(guest && {treeRoles:{sample:'VIEWER'}}),id:'tester',email:'tester@example.invalid',displayName:'Tester'}});
    if (p.startsWith('/api/media/')){
      if(p.includes('/noimage/')||(!allowImage&&p.includes('/m3/'))) return route.fulfill({status:404});
      return route.fulfill({contentType:'image/svg+xml',body:p.includes('/head/')?portrait:picture});
    }
    if (p==='/graphql') {
      const {operationName:op,variables:v} = req.postDataJSON();
      calls.push(op);
      const send = data=>route.fulfill({json:{data}});
      if (op==='TreeCanvas')return send({tree});
      if (op==='PersonDetail') {
        if(failRead) { failRead=false;return route.fulfill({status:403}); }
        return send({person:record(v.id)});
      }
      if (op==='UnionDetail')return send({union:family(v.id)});
      if (op==='TreeSources') {
        assert.equal(v.id,tree.id);
        if(failSource){failSource=false;return route.fulfill({status:503});}
        return send({tree:{__typename:'Tree',id:tree.id,sources}});
      }
      if (!guest && op === 'DeletePerson') {
        const index=persons.findIndex(p=>p.id===v.id);
        assert(index>=0 && v.id.startsWith('new'),'Only remove the synthetic person added in this walkthrough');
        persons.splice(index,1);
        for (const u of tree.unions) u.children=u.children.filter(child=>child.personId!==v.id);
        return send({deletePerson:{__typename:'Person',id:v.id}});
      }
      if (!guest && op === 'LinkRelative') {
        const input = v.input;
        changes.push({op, input});
        if (input.newPerson) persons.push({ __typename: 'Person', id: input.personId, firstName: input.firstName,
          lastName: input.lastName || null, sex: input.sex, deceased: false, photoMediaId: null, birthDate: null });
        if (input.newFamily) tree.unions.push({ __typename: 'Union', id: input.unionId, treeId: tree.id, notes: null,
          date: null, dissolved: false, type: 'UNKNOWN', events: [], partners: [], children: [] });
        const group = family(input.unionId);
        if (input.kind === 'PARENT') group.partners.push(person(input.personId));
        const personId = input.kind === 'CHILD' ? input.personId : input.anchorId;
        group.children.push({ __typename: 'UnionChild', personId, person: person(personId),
          pedigree: input.pedigree ?? input.anchorPedigree });
        return send({linkRelative: input.personId});
      }
      if (!guest && ['CreatePerson','CreateUnion','AddUnionChild','AddUnionPartner','CreateSource','CreateEvent','CreateCitation'].includes(op)) {
        const input = v.input ?? v;
        changes.push({op,input});
        const created = (key,item)=>send({[key]:{__typename:item.__typename,id:item.id}});
        if (op==='CreatePerson'){
          persons.push({__typename:'Person',id:'new'+persons.length,firstName:null,lastName:null,
            deceased:false,photoMediaId:null,birthDate:null,...input});
          return created('createPerson',persons.at(-1));
        }
        if (op==='CreateUnion'){
          tree.unions.push({__typename:'Union',id:'new-family',notes:null,date:null,dissolved:false,
            events:[],partners:[],children:[],...input});
          return created('createUnion',tree.unions.at(-1));
        }
        if (op==='AddUnionChild'){
          const u=family(input.unionId);
          u.children.push({__typename:'UnionChild',personId:input.personId,person:person(input.personId),pedigree:'BIRTH'});
          return created('addUnionChild',u);
        }
        if (op==='AddUnionPartner'){
          const u=family(input.unionId);
          u.partners.push(person(input.personId));
          return created('addUnionPartner',u);
        }
        if (op==='CreateSource'){
          sources.unshift({__typename:'Source',id:'guide-source',...input});
          return created('createSource',sources[0]);
        }
        if (op==='CreateEvent'){
          newEvents.push({__typename:'Event',id:'guide-event',citations:[],...input});
          if (input.type==='BIRTH') person(input.personId).birthDate=input.dateValue;
          return created('createEvent',newEvents.at(-1));
        }
        const {citations}=newEvents.find(e=>e.id===input.eventId);
        citations.push({__typename:'Citation',id:'guide-citation',page:null,quality:null,
          source:sources.find(s=>s.id===input.sourceId)});
        return created('createCitation',citations.at(-1));
      }
      if(!guest && ['UpdatePerson','UpdateUnion','UpdateEvent'].includes(op)){
        const input=v.input;
        changes.push({op,input,id:v.id});
        const fail = rejectNext;
        rejectNext=false;
        await new Promise(r=>setTimeout(r,140));
        if(fail==='abort')return route.abort('connectionfailed');
        if(fail==='deny')return route.fulfill({status:403});
        if(fail==='graph')return route.fulfill({json:{errors:[{message:'Access failed',extensions:{code:'FORBIDDEN'}}]}});
        if(op==='UpdateUnion') {Object.assign(union,input); return send({updateUnion:{__typename:'Union',id:union.id}});}
        if(op==='UpdateEvent') {Object.assign(events.find(e=>e.id===v.id),input);return send({updateEvent:{__typename:'Event',id:v.id}});}
        const selected=person(v.id);
        Object.assign(selected,input);
        return send({updatePerson:record(v.id)});
      }
      errors.push(op);
      return route.abort();
    }
    if(p==='/trees/sample')return route.fulfill({path:path.join(dist,'index.html'),headers:{
      'content-security-policy':"default-src 'self'; style-src 'self' 'unsafe-inline'; script-src 'self'; img-src 'self' data:; worker-src 'self'",
    }});
    if(p==='/favicon.ico')return route.fulfill({status:404});
    const asset=path.resolve(dist,'.'+p);
    if (asset.startsWith(dist+path.sep)&&fs.existsSync(asset)&&fs.statSync(asset).isFile())return route.fulfill({path:asset});
    errors.push(p);
    return route.abort();
  });
  const snapshot = async name=>{
    await wait(page);
    await page.locator('.family-drawer:not([inert])').screenshot({path:path.join(shots,id+'-'+name+'.png'),animations:'disabled'});
  };
  const fits = async () => {
    const result=await page.locator('.family-drawer:not([inert])').evaluate(el=>{
      // Inline URLs wrap within prose. Buttons and standalone links retain
      // the larger touch target. Closed details can retain layout boxes
      // for hidden descendants in Chromium. Only the summary is visible.
      const visible=[...el.querySelectorAll(':scope.profile-page > .family-row button,'+
        '.record-profile :is(button,summary,a:not(.record-note-link)),.record-editor button')]
        .filter(e=>e.getBoundingClientRect().width>0 && (!e.closest('details:not([open])') || e.matches('summary')));
      return {overflow:el.scrollWidth-el.clientWidth, short:visible.filter(n=>n.getBoundingClientRect().height <43.99 || n.getBoundingClientRect().width<43.99).map(n=>n.outerHTML.slice(0,84)),
        unlabeled:visible.filter(n=>!n.innerText.trim()&&!n.getAttribute('aria-label')&&!n.title&&!n.querySelector('img[alt]')).map(n=>n.outerHTML.slice(0,90))};
    });
    assert(result.overflow<=1,id+' overflow '+JSON.stringify(result));
    assert.deepEqual(result.short,[],id+' touch sizes');
    assert.deepEqual(result.unlabeled,[],id+' buttons');
  };
  const byButton=(name)=>page.getByRole('button',{name,exact:true});
  const panel=page.locator('aside:not([inert])');
  const edit=panel.locator('.record-edit');
  const text=(s)=>panel.getByText(s,{exact:true});
  const first=page.getByLabel('Given names (comma-separated)',{exact:true});
  const catalogReads=()=>calls.filter(op=>op==='TreeSources').length;
  await page.goto(origin+'/trees/sample');
  await page.locator('.family-close').waitFor();
  await wait(page);
  assert.equal(catalogReads(),0,'No catalogue while browsing the tree');
  const openProfile=byButton(fr?'Profil':'Profile');
  // The drawer should acknowledge the click by the next frame, even if
  // the authorized record read is still in flight.
  await openProfile.evaluate(button=>button.addEventListener('click',()=>{
    window.firstProfileFrame=new Promise(resolve=>requestAnimationFrame(()=>
      resolve(!!document.querySelector('.profile-page'))));
  },{once:true}));
  await openProfile.click();
  assert.equal(await page.evaluate(()=>window.firstProfileFrame),true,'Profile opening missed its first frame');
  await text('Fictional profile').waitFor();
  assert.equal(await panel.locator('input,select,textarea').count(),0);
  assert.equal(await edit.count(),guest?0:1);
  assert.equal(await panel.locator('.record-event').count(),5);
  assert.equal(await panel.locator('.record-event-head span').nth(1).getAttribute('title'),'13 MAR 1837');
  assert.deepEqual(await panel.locator('.record-event-head span').allTextContents(),['ABT 1836',fr?'13 mars 1837':'13 March 1837','1866','BET 1905 AND 1907',fr?'Date inconnue':'Date unknown']);
  const reference=title=>panel.locator('.record-reference').filter({hasText:title});
  await text('Page 12, line 9').waitFor();
  if(fault){
    const retry=byButton(fr?'Réessayer':'Try again');
    await retry.waitFor();
    assert.equal(await retry.count(),1);
    assert(await reference('Family recollection').isVisible(),'A failed catalogue hid the citation');
    await panel.locator('.record-portrait').filter({hasText:/^RM$/}).waitFor();
    await retry.press('Enter');
  }
  await reference('Unlisted source').getByText(fr?'Source indisponible.':'Source unavailable.').waitFor();
  if(fault){
    if(id==='guest')await page.emulateMedia({forcedColors:'active'});
    assert(await panel.locator('.record-timeline > h3').evaluate(el=>document.activeElement===el &&
      el.matches(':focus-visible') && parseFloat(getComputedStyle(el,'::before').borderInlineStartWidth)>0),
      'Retry lost its visible keyboard focus target');
    if(id==='guest')await page.emulateMedia({forcedColors:'none'});
  }
  assert.equal(catalogReads(),fault?2:1);
  assert.equal(await reference('Parish register').count(),2);
  for(const title of ['Family recollection','Meeting minutes','Town archive','Unlisted source']){
    const row=reference(title);
    assert(await row.isVisible(),title);
    assert.equal(await row.locator('button,summary,[aria-expanded]').count(),0,title+' has an empty disclosure');
  }
  assert.match(await reference('Meeting minutes').innerText(),/Page 42/);
  assert.equal(await reference('Town archive').locator('a').getAttribute('href'),'https://town.example.invalid/index?book=2&page=6');
  assert.doesNotMatch(await panel.innerText(),/No further details recorded|Aucun détail supplémentaire/);
  await wait(page);
  await profileLayout(panel,guest,width);
  await fits();await snapshot('person');
  if(id==='narrow'||id==='fr-phone'){
    for(const testWidth of [320,390].filter(w=>w!==width)){
      await page.setViewportSize({width:testWidth,height});
      await wait(page);
      await profileLayout(panel,guest,testWidth);
      await fits();
    }
    await page.setViewportSize({width,height});
    await wait(page);
  }
  const cites=reference('Parish register').locator('button.record-citation[aria-expanded]');
  assert.equal(await cites.count(),2);
  assert.match(await cites.first().innerText(),/Notes/);
  assert.equal(await text('Cedar Archive').count(),0);
  if(id==='narrow'){
    const place=panel.locator('.profile-vitals .map-lookup').last();
    assert(await place.evaluate(el=>{
      const label=el.querySelector('span'), box=el.getBoundingClientRect();
      return label.offsetHeight>parseFloat(getComputedStyle(label).lineHeight) &&
        label.scrollWidth<=label.clientWidth+1 && el.scrollWidth<=el.clientWidth+1 && box.right<=innerWidth;
    }),'Long place clipped in narrow profile header');
  }
  const hoverLocation=async place=>{
    await place.hover();
    assert(await place.evaluate(el=>{
      const style=getComputedStyle(el);
      return el.getBoundingClientRect().height >=44 &&
        style.backgroundColor==='rgba(0, 0, 0, 0)' && style.textDecorationLine==='none' &&
        getComputedStyle(el.querySelector('span')).textDecorationLine==='underline';
    }),'Location hover should underline only the text and retain the touch target');
  };
  if(id==='desktop'){
    await hoverLocation(panel.locator('.profile-vitals .map-lookup').first());
    await hoverLocation(panel.locator('.record-event .map-lookup').first());
    const hover=async button=>{
      await button.hover();
      assert(await button.evaluate(el=>{
        const css=getComputedStyle(el);
        return parseFloat(css.paddingInlineStart)>=8 && css.paddingInlineStart===css.paddingInlineEnd &&
          css.backgroundColor!=='rgba(0, 0, 0, 0)' && !el.title &&
          [el,...el.querySelectorAll('span, small')].every(n=>getComputedStyle(n).textDecorationLine==='none');
      }),'Expected a padded hover without underlines or duplicate tooltips');
    };
    for(const button of await panel.locator('.record-actions button').all())await hover(button);
    await hover(panel.locator('.profile-relative').first());
    await panel.locator('.profile-sources > div').filter({hasText:'Family recollection'}).locator('button').click();
    assert(await reference('Family recollection').evaluate(el=>el===document.activeElement &&
      getComputedStyle(el).outlineStyle!=='none'),'The plain source jump needs a visible destination');
    await hover(cites.first());
    await snapshot('hover');
  }
  await cites.first().press('Enter');
  await text('Cedar Archive').waitFor();await text('Page 12, line 9').waitFor();await text('0 / 3').waitFor();
  assert.equal(await cites.first().getAttribute('aria-expanded'),'true');
  if(id==='desktop'){
    assert(await cites.first().evaluate(el=>{
      const outer=getComputedStyle(el.closest('.record-reference'));
      return el.matches(':focus-visible') && parseFloat(getComputedStyle(el).outlineWidth)>=2 &&
        outer.outlineStyle==='none' && outer.boxShadow==='none';
    }),'Keyboard focus belongs to the citation button alone');
  }
  assert.equal(await text('Other Archive').count(),0);
  await fits();await wait(page);
  assert(await panel.locator('.record-evidence').evaluate(el=> {
    const rect=el.getBoundingClientRect();
    const drawer=el.closest('aside').getBoundingClientRect();
    return rect.top<drawer.bottom && rect.bottom>drawer.top+66;
  }), 'Opening evidence should reveal the source');
  await snapshot('citation');
  await cites.nth(1).click();await text('Other Archive').waitFor();
  if(id==='desktop')assert(await cites.nth(1).evaluate(el=>
    getComputedStyle(el).outlineStyle==='none' && getComputedStyle(el.closest('.record-reference')).outlineStyle==='none'),
  'Pointer disclosure should not draw keyboard rings');
  assert.equal(await cites.first().getAttribute('aria-expanded'),'false');
  assert.equal(await text('Cedar Archive').count(),0);
  await cites.nth(1).click();await cites.first().click();await text('Cedar Archive').waitFor();
  const quality=reference('Field register');
  const toggle=quality.locator('button.record-citation');
  assert.match(await toggle.innerText(),fr?/Fiabilité/:/Reliability/);
  await toggle.click();
  await quality.getByText('0 / 3',{exact:true}).waitFor();
  await toggle.click();
  assert.equal(await quality.locator('.record-evidence:visible').count(),0);
  const rated=reference('Interview');
  await rated.getByText(fr?'Source indisponible.':'Source unavailable.').waitFor();
  await rated.locator('button.record-citation').click();
  await rated.getByText('1 / 3',{exact:true}).waitFor();
  await rated.locator('button.record-citation').click();
  assert.equal(catalogReads(),fault?2:1,'Toggling references made extra catalogue requests');
  await reference('Meeting minutes').scrollIntoViewIfNeeded();
  await page.locator('.profile-page[data-past-name] .profile-trail').waitFor();
  assert(await panel.locator('.profile-trail').evaluate(el=>{
    const bar=el.parentElement.getBoundingClientRect(), title=el.getBoundingClientRect();
    const name=el.closest('aside').querySelector('.profile-name');
    const back=el.parentElement.querySelector('.profile-return').getBoundingClientRect();
    return (innerWidth>700 || (back.width>=44 && back.width<=48 && back.height>=44)) &&
      el.textContent.includes(name.textContent) && el.scrollWidth<=el.clientWidth+1 && title.width>0 && title.top>=bar.top-1 &&
      title.bottom<=bar.bottom+1 && bar.top>=-1 && bar.bottom<=innerHeight &&
      parseFloat(getComputedStyle(el).fontSize)<parseFloat(getComputedStyle(name).fontSize);
  }),id+' missing compact profile title after scrolling');
  await snapshot('references');
  const notes=panel.locator('.record-notes').filter({hasText:'Fictional profile'});
  assert.equal(await notes.locator('h4').innerText(),'Notes on the facts');
  assert.equal(await notes.locator('ul > li').count(),2);
  assert.match(await notes.locator('.record-note-label').first().innerText(),/Birth · 1836/);
  assert.equal(await notes.locator('p').count(),2);
  assert.match(await notes.innerText(),/Family & neighbours/);
  if(fault)assert.match(await notes.innerText(),/<img src=x onerror=alert\(1\)> javascript:alert\(1\)/);
  assert.equal(await notes.locator('img,script').count(),0);
  const link=notes.locator('a');
  assert.equal(await link.count(),1);
  assert(await link.evaluate(el=>getComputedStyle(el).textDecorationLine.includes('underline')),
    'Inline prose links should remain distinguishable');
  assert.equal(await link.getAttribute('href'),'https://archive.example.invalid/find?book=2&page=11');
  assert.equal(await link.getAttribute('target'),'_blank');
  assert.match(await link.getAttribute('rel'),/\bnoopener\b/);
  assert.match(await link.getAttribute('rel'),/\bnoreferrer\b/);
  assert.equal(await link.getAttribute('referrerpolicy'),'no-referrer');
  await notes.scrollIntoViewIfNeeded();await fits();await snapshot('notes');
  const reads=calls.length;
  await gallery(page,panel,id,fr,fault,()=>{allowImage=true});
  assert.equal(calls.length,reads,'Browsing photos reloaded the profile');
  assert.deepEqual(errors,[]);
  console.log(id,'plain and expandable citations, safe notes, in-app photos, zoom and return passed');
  await panel.locator('.record-timeline .record-union').click();
  await text('Union notes').waitFor();
  await panel.locator('.record-event[aria-current=true]').waitFor();
  if(id==='desktop')await hoverLocation(panel.locator('.record-event .map-lookup'));
  assert.equal(await edit.count(),guest?0:1);
  assert.equal(await panel.locator('input,textarea,select').count(),0);
  await fits();await snapshot('union');
  assert.equal(catalogReads(),fault?2:1,'Opening a family with no citations fetched a catalogue');
  await page.goBack();await text('Fictional profile').waitFor();
  await panel.locator('.record-family .record-union').first().click();
  await text('Parent notes').waitFor();await text(fr?'Adopté·e':'Adopted').waitFor();
  await page.goBack();await text('Fictional profile').waitFor();
  await panel.locator('.record-people button').first().click();await text('Other notes').waitFor();
  await page.goBack();await text('Fictional profile').waitFor();
  if(largeNote){
    // Put the worst-case unbroken text on a separate person, then check
    // that only the visible excerpt is mounted before expansion.
    await panel.locator('.record-people button').filter({hasText:'Lee Stone'}).click();
    const more=panel.locator('.record-note-toggle');
    const long=panel.locator('.record-notes .record-note-body');
    await more.waitFor();
    assert.equal(await more.getAttribute('aria-expanded'),'false');
    assert.equal(await more.innerText(),'Show more');
    assert((await long.textContent()).length<1000);
    await more.press('Enter');
    await panel.locator('.record-note-toggle[aria-expanded=true]').waitFor();
    assert.equal(await more.innerText(),'Show less');
    assert(await long.evaluate((el,original)=>el.textContent===original,largeNote),'Opening the note changed its text');
    await fits();
    await more.press('Enter');
    await panel.locator('.record-note-toggle[aria-expanded=false]').waitFor();
    assert((await long.textContent()).length<1000);
    await page.goBack();await text('Fictional profile').waitFor();
  }
  if (guest || fr){
    await page.keyboard.press('Escape');
    await panel.waitFor({state:'detached'});
    assert.deepEqual(changes,[]);assert.deepEqual(errors,[]);
    console.log(id,'reader, attribution, connections, Back, no writes');await page.close();return;
  }
  assert.deepEqual(changes,[]);
  const profile=page.locator('aside.profile-page');
  const editorLayer=page.locator('.person-editor');
  const scroll=()=>profile.evaluate(el=>el.scrollTop);
  await wait(page); // Let the prior relative's return position settle first.
  await edit.evaluate(el=>el.scrollIntoView({block:'center'}));
  await edit.focus();
  await wait(page);
  const previousTop=await scroll();
  await edit.press('Enter');
  await first.waitFor();
  assert(await profile.evaluate(el=>el.inert && el.querySelector('.profile-name').getClientRects().length>0));
  assert(await page.locator('.family-header').evaluate(el=>el.inert));
  assert.equal(await scroll(),previousTop,'Opening editor moved the profile');
  assert.equal(await page.getByRole('dialog').count(),1,'Only the editor should be accessible');
  const bounds=await editorLayer.boundingBox();
  if (id==='narrow') assert.equal(bounds.y,(await profile.boundingBox()).y,'Editor cuts through the profile toolbar');
  else assert(bounds.x>(await profile.boundingBox()).width/2,'Editor obscures too much of the profile');
  await page.screenshot({path:path.join(shots,id+'-edit-over-profile.png'),animations:'disabled'});
  await page.keyboard.press('Escape');
  await editorLayer.waitFor({state:'detached'});
  await page.locator('.record-edit:focus').waitFor();
  assert(Math.abs((await scroll())-previousTop)<2,'Closing editor moved the profile');
  assert(await page.locator('.family-header').evaluate(el=>!el.inert));
  const originalTitle = person('A').lastName;
  person('A').lastName = 'Lo'.repeat(49);
  await panel.locator('.record-people button').first().click();await text('Other notes').waitFor();
  await page.goBack();await text('Fictional profile').waitFor();await fits();
  person('A').lastName = originalTitle;
  await edit.click();await first.waitFor();await fits();
  assert.equal(await panel.locator('.record-editor textarea[aria-label="Notes"]').inputValue(),mixedNotes);
  await snapshot('editor');
  if(id==='desktop'){
    const attachment=panel.locator('.record-editor').getByRole('button',{name:/Garden party/});
    const saved=await first.inputValue();
    const before=changes.length;
    await attachment.click();
    await page.locator('dialog.photo-viewer[open] img[src="/api/media/m1/file"]').waitFor();
    await page.goBack();
    await page.locator('dialog.photo-viewer[open]').waitFor({state:'detached'});
    assert.equal(await first.inputValue(),saved);
    assert.equal(changes.length,before,'Viewing the attachment changed the record');
  }
  await byButton('Edit Baptism 13 MAR 1837').click();await fits();
  assert.equal(await page.getByLabel('Type',{exact:true}).inputValue(),'BAPTISM');
  assert.equal(await page.getByLabel('Date',{exact:true}).inputValue(),'1837-03-13');
  await page.getByPlaceholder('Place',{exact:true}).fill('Willow County');
  await byButton('Save').click();
  await byButton('Edit Baptism 13 MAR 1837').waitFor();
  assert.equal(changes.at(-1).input.type,'BAPTISM');
  assert.equal('dateSort' in changes.at(-1).input,false);
  await byButton('Edit Birth ABT 1836').click();
  assert.equal(await page.getByLabel('Date',{exact:true}).inputValue(),'');
  await byButton('Cancel').click();
  rejectNext='abort';
  await first.fill('Rowan');await first.blur();
  await byButton('Retry save').waitFor();
  assert.equal(await first.inputValue(),'Rowan');
  assert((await panel.locator('.record-failure').innerText()).includes('connection'));
  await fits();await panel.locator('.record-failure').scrollIntoViewIfNeeded();await snapshot('failed');
  await byButton('Retry save').click();
  await text('Changes saved').waitFor();
  assert.equal(person('A').firstName,'Rowan');
  // A failed first update must not overwrite a newer value in flight.
  rejectNext='abort';
  await first.fill('Older');await first.blur();
  await first.fill('Taylor');await page.goBack();
  await text('Fictional profile').waitFor();
  assert.equal(person('A').firstName,'Taylor');
  assert.equal(await panel.locator('.record-failure').count(),0);
  assert.deepEqual(changes.slice(-2).map(c=>c.input),[{firstName:'Older'},{firstName:'Taylor'}]);
  assert.equal(await panel.locator('h2').innerText(),'Taylor Maple');
  await page.goForward();await first.waitFor();
  assert.equal(await first.inputValue(),'Taylor');
  rejectNext='deny';
  await first.fill('Jamie');await page.goBack();
  await text('Fictional profile').waitFor();
  await panel.locator('.record-failure').waitFor();
  assert.equal(person('A').firstName,'Taylor');
  await edit.click();await byButton('Retry save').waitFor();
  assert.equal(await first.inputValue(),'Jamie');
  assert((await panel.locator('.record-failure').innerText()).includes('permission'));
  await byButton('Discard changes').click();
  assert.equal(await first.inputValue(),'Taylor');
  rejectNext='graph';
  await first.fill('Sam');await first.blur();await byButton('Retry save').waitFor();
  assert((await panel.locator('.record-failure').innerText()).includes('permission'));
  await page.getByLabel('Family name',{exact:true}).fill('');
  await page.goBack();await text('Fictional profile').waitFor();
  assert.deepEqual(changes.at(-1).input,{lastName:null});
  await edit.click();await byButton('Retry save').waitFor();
  assert.equal(await first.inputValue(),'Sam');
  await byButton('Retry save').click();await text('Changes saved').waitFor();
  assert.deepEqual(changes.at(-1).input,{firstName:'Sam'});
  await page.goBack();await text('Fictional profile').waitFor();
  await panel.locator('.record-timeline .record-union').click();await text('Union notes').waitFor();
  await edit.click();
  const unionNotes=panel.locator('textarea').first();
  rejectNext='abort';
  await unionNotes.fill('Revised notes');await page.goBack();
  await text('Union notes').waitFor();await panel.locator('.record-failure').waitFor();
  await edit.click();await byButton('Retry save').waitFor();
  assert.equal(await unionNotes.inputValue(),'Revised notes');
  await byButton('Retry save').click();await text('Changes saved').waitFor();
  await page.goBack();await text('Revised notes').waitFor();
  assert.equal(calls.filter(op=>op==='TreeCanvas').length,1);
  failRead=true;
  await page.goBack();await byButton('Try again').waitFor();
  assert.equal(await panel.locator('.record-portrait').count(),0);
  await byButton('Try again').click();await text('Fictional profile').waitFor();
  await panel.getByRole('button',{name:'Close',exact:true}).click();
  await panel.waitFor({state:'detached'});
  assert.equal((await page.evaluate(()=>JSON.stringify([history.state,localStorage,sessionStorage,location.href]))).match(/Taylor|Rowan|Revised notes|Jamie|Parish register/),null);
  assert.deepEqual(errors,[]);
  console.log(id,'reader, citation, retries, Back/Forward, permissions, date preservation, single roster',changes.length,'edits');

  // A new relative must be named and reviewed before a single write.
  const start=changes.length, initialCount=persons.length;
  const close=async()=>{
    await panel.getByRole('button',{name:'Close',exact:true}).click();
    await panel.waitFor({state:'detached'});
    assert.equal(await page.locator('dialog[open]').count(),0);
  };
  const pick=async(label,query,value)=>{
    const picker=panel.getByLabel(label,{exact:true});
    if(!longLists && label!=='Cite a source')return picker.selectOption(value);
    await picker.click();
    const modal=page.locator('dialog[open]');
    await modal.getByRole('searchbox').fill(query);
    await modal.locator('.family-results button').filter({hasText:query}).click();
    if(label==='Cite a source')await modal.getByRole('button',{name:'Add citation',exact:true}).click();
  };
  await byButton('Profile').click();await edit.click();
  await text('Quick relatives').waitFor();
  await byButton('Parent').click();
  assert(await panel.locator('option[value="parents"]').isDisabled(), 'Do not add a third parent to this family');
  await byButton('Cancel').click();
  assert.equal(await panel.getByLabel('Add an existing person…').count(),0);
  await byButton('Child').click();
  assert.equal(changes.length,start);
  await byButton('Daughter').click();
  assert(await byButton('Save relationship').isDisabled());
  await panel.getByLabel('Relative’s first names', { exact: true }).fill('Estelle');
  await panel.getByRole('combobox', { name: 'Relationship', exact: true }).selectOption('ADOPTED');
  assert.equal(changes.length, start);
  await fits();
  await byButton('Save relationship').click();
  await panel.locator('.record-profile').waitFor();
  const daughter=persons.at(-1);
  assert.equal(persons.length,initialCount+1);
  assert.deepEqual(changes.slice(start),[
    {op:'LinkRelative',input:{treeId:tree.id,anchorId:'A',kind:'CHILD',personId:daughter.id,newPerson:true,
      firstName:'Estelle',lastName:'',sex:'FEMALE',unionId:union.id,newFamily:false,pedigree:'ADOPTED',
      expectedPartners:['A','B'],expectedChildren:[],confirmedShared:false}},
  ]);
  assert.equal(await panel.locator('h2').innerText(),'Estelle');
  await text('Robin Birch').waitFor();await fits();await snapshot('new-relative');
  await edit.click();await first.fill('Estelle Mae');await first.blur();
  await text('Changes saved').waitFor();
  assert.equal(daughter.firstName,'Estelle Mae');
  assert.equal(changes.at(-1).id,daughter.id);
  await panel.getByRole('button',{name:'Close',exact:true}).click();
  await page.locator('.record-edit:focus').waitFor();
  assert.equal(await panel.locator('h2').innerText(),'Estelle Mae','Return to the saved profile');
  await close();

  await byButton('Tree menu').click();await byButton('Sources').click();
  const source=panel.locator('.source-entry').filter({hasText:'Historical Society'});
  await source.getByRole('button',{name:'2 citations · Parish register'}).click();
  await source.getByText('Page 12, line 9',{exact:true}).waitFor();
  assert(await source.evaluate(el=>{
    const book=el.querySelector('.source-heading > svg').getBoundingClientRect();
    const [title,author]=[...el.querySelectorAll('.source-heading p')].map(n=>n.getBoundingClientRect());
    const [short,long]=el.querySelectorAll('.source-record');
    const [event,page]=[...short.querySelectorAll('small')].map(n=>n.getBoundingClientRect());
    const locator=long.querySelector('small:last-child');
    return book.right<title.left && Math.abs(title.left-author.left)<=1 &&
      Math.abs(book.top+book.height/2-title.top-title.height/2)<=3 &&
      page.top>=event.bottom && Math.abs(page.left-event.left)<=1 && page.height<=event.height+1 &&
      locator.offsetHeight>page.height+1 && [el,short,long,locator].every(n=>n.scrollWidth<=n.clientWidth+1);
  }),id+' source heading, author or page locator misaligned');
  await source.scrollIntoViewIfNeeded();
  await snapshot('sources');
  await byButton('Add a source').click();
  const title='School register';
  await panel.getByLabel('Title',{exact:true}).fill(title);
  await byButton('Save').click();await text(title).waitFor();
  assert.equal(changes.at(-1).op,'CreateSource');
  assert.equal(changes.at(-1).input.treeId,tree.id);
  await close();

  // A standalone person has no relationships until an explicit link is made.
  await byButton('Tree menu').click();await byButton('Add a person').click();
  await first.fill('June');await panel.getByLabel('Family name',{exact:true}).fill('Oak');
  await byButton('Female').click();
  await byButton('Create').click();await panel.locator('.record-profile').waitFor();
  await text('June Oak').waitFor();
  const june=persons.at(-1);
  assert.equal(persons.length,initialCount+2);
  assert.equal(june.treeId,tree.id);
  assert.equal(june.sex,'FEMALE');
  assert.deepEqual(parentUnions(june.id),[]);
  assert.equal(await panel.locator('.record-family').count(),0);
  await edit.click();
  const beforeParent=changes.length;
  await pick('Add an existing person…','Isabel Maple','C');
  assert.equal(changes.length,beforeParent);
  await byButton('Add selected parent').click();
  assert.equal(changes.length,beforeParent);
  await panel.getByRole('combobox', { name: 'Relationship', exact: true }).selectOption('UNKNOWN');
  await byButton('Save relationship').click();
  await byButton('Remove Isabel Maple').waitFor();
  assert.deepEqual(changes.slice(beforeParent),[
    {op:'LinkRelative',input:{treeId:tree.id,unionId:tree.unions.at(-1).id,anchorId:june.id,kind:'PARENT',
      newPerson:false,personId:'C',newFamily:true,anchorPedigree:'UNKNOWN',expectedPartners:[],expectedChildren:[],
      confirmedShared:false}},
  ]);
  assert.equal(persons.length,initialCount+2);

  await byButton('Add an event').click();
  await panel.getByLabel('Type',{exact:true}).selectOption('BIRTH');
  await panel.getByLabel('Date',{exact:true}).fill('1850-01-15');
  const raw=panel.getByPlaceholder(/Approximate date/);
  assert.equal(await raw.inputValue(),'15 JAN 1850');
  await raw.fill('ABT 1850');
  await byButton('Save').click();await byButton('Edit Birth ABT 1850').waitFor();
  assert.equal(newEvents[0].personId,june.id);
  assert.equal(newEvents[0].dateValue,'ABT 1850');
  await pick('Cite a source',title,'guide-source');
  await byButton('Remove citation for '+title).waitFor();
  assert.deepEqual(changes.at(-1),{op:'CreateCitation',input:{eventId:'guide-event',sourceId:'guide-source'}});
  await page.goBack();await panel.locator('.record-profile').waitFor();
  await text('Isabel Maple').waitFor();await reference(title).waitFor();
  assert.equal(await reference(title).locator('button').count(),0);
  await fits();await snapshot('linked-parent');
  // A deleted profile cannot be a return destination, including on Forward.
  await edit.click();
  await panel.getByRole('button',{name:'Delete',exact:true}).click();
  const confirm=page.locator('.ant-modal');
  await confirm.getByRole('textbox').fill('delete');
  await confirm.getByRole('button',{name:'Delete',exact:true}).click();
  await page.locator('aside').first().waitFor({state:'detached'});
  assert.equal(person(june.id),undefined);
  await page.goForward();
  await wait(page);
  assert.equal(await page.locator('aside').count(),0,'Forward restored a deleted profile');
  assert(await page.locator('.family-header').evaluate(el=>!el.inert));
  assert.deepEqual(errors,[]);
  console.log(id,'guide: linked daughter, name, source, standalone person, existing parent, approximate birth and citation passed');
  await page.close();
}
(async()=>{
  fs.mkdirSync(shots,{recursive:true});
  for (const [engine,cases] of [
    [chromium, [['desktop',1380,840,{}],['guest',390,844,{guest:true,dark:true,fault:true}]]],
    [webkit, [['narrow',320,568,{dark:true}],['landscape',844,390,{fr:true,guest:true}],['fr-phone',375,735,{fr:true}]]],
  ]) {
    const chosen=cases.filter(([id])=>!process.env.PROFILE_CASE || id===process.env.PROFILE_CASE);
    if (!chosen.length)continue;
    const browser=await engine.launch(engine===chromium?chromeOptions:{});
    try { for(const args of chosen)await exercise(browser,...args); } finally { await browser.close(); }
  }
})().catch(error=>{console.error(error.stack);process.exitCode=1;});
