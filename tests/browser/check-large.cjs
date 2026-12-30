// Isolated large-tree regression and timing harness. No requests can reach a real family service.
const { chromium, webkit } = require('playwright');
const chromeOptions = process.env.HERITAGE_CHROMIUM === 'chrome' ? {channel:'chrome'} : {};
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const dist = require('../preview/server.cjs').previewDist();
const shots = path.resolve(__dirname, '../../.build/browser-checks', path.basename(dist));
const mode = process.argv[2] || 'stress';
const origin = 'https://heritage.invalid';
const samples = [[1255,267,620,1008,1492,128,127],[13419,4649,3779,8896,455,953,609]];
const pid = i => '00000000-0000-0000-0000-'+String(i).padStart(12,'0');
const buttons = page => name => page.getByRole('button',{ name, exact:true });
const paint = page => page.evaluate(() => new Promise(resolve =>
  requestAnimationFrame(() => requestAnimationFrame(() => resolve(performance.now())))));
const samplePhoto = '<svg xmlns="http://www.w3.org/2000/svg" width="80" height="80"><rect width="80" height="80" fill="#dcefe9"/><circle cx="40" cy="30" r="16" fill="#48796a"/><circle cx="40" cy="80" r="28" fill="#48796a"/></svg>';
function fixture([n, u, dead, kids, sourcesN, photosN, unique], withPhotos) {
  const persons = Array.from({length:n},(_,i)=>({
    __typename:'Person', id:pid(i), firstName:'Example'+i, lastName:'Sample', sex:i%2?'MALE':'FEMALE',
    birthDate:String(1900+i%112), photoMediaId:withPhotos && (i*73%n)<photosN ? 'img'+((i*73%n)%unique):null,
    deceased:(i*1729%n)<dead,
  }));
  const ref = i=>({id:pid(i),__typename:'Person'});
  const unions = Array.from({length:u},(_,i)=>({
    __typename:'Union', id:'union'+i, type:'MARRIAGE', dissolved:false, date:null,
    partners:[ref(2*i),ref(2*i+1)], children:[],
  }));
  const size = Math.ceil(kids/u)+1;
  for(let i=0;i<kids;i++)
    unions[Math.floor(i/size)].children.push({__typename:'ChildInUnion',person:ref(i+2)});
  const sources=Array.from({length:sourcesN},(_,i)=>({
    __typename:'Source', id:'s'+i, title:i===sourcesN-1?'École du Lac':'Sample '+i,
    author:'Archive', publication:null, repository:null, notes:null,
  }));
  const tree={__typename:'Tree',id:'sample',name:'Meadow Family',mySelfPersonId:pid(50),persons,unions};
  if(withPhotos) {
    persons.at(-1).firstName='Éléonore';
    persons[Math.floor(kids*.72)].firstName='Alexandra';
    persons[Math.floor(kids*.72)].photoMediaId='img2';
  }
  return { tree, sources };
}

async function open(browser, args, { phone=false, viewer=false, photos=false, failWorker=false, deviceScaleFactor=1 }={}) {
  const { tree, sources }=fixture(args,photos);
  const errors=[], calls=[], portraits=new Set(), workers=new Set();
  const page=await browser.newPage({viewport:phone?{width:390,height:809}:{width:1440,height:900},
    locale:'en-CA',hasTouch:phone,reducedMotion:'reduce',deviceScaleFactor});
  const state={page,tree,errors,calls,portraits,workers,denied:false,notes:'Sample notes',changes:[]};
  page.setDefaultTimeout(8500);
  page.on('crash',()=>errors.push('Page crashed'));
  page.on('pageerror',e=>errors.push(e.message));
  page.on('worker',w=>workers.add(w.url().split('/').pop().split('-')[0]));
  await page.route('**/*',async route=>{
    const req=route.request(), url=new URL(req.url()), p=url.pathname;
    if(url.origin!==origin) { errors.push('Unexpected external request'); return route.abort(); }
    if (p === '/api/trees/sample/sources/usage') return route.fulfill({ json: [] });
    if (p === '/api/auth/status') return route.fulfill({ json: { setupRequired: false, passkeysEnabled: false } });
    if(p==='/api/auth/me') return route.fulfill({json:{id:'t',role:viewer?'MEMBER':'ADMIN',...(viewer && {treeRoles:{sample:'VIEWER'}}),
      email:'tester@example.invalid',displayName:'Tester'}});
    if(p.startsWith('/api/media/')) {
      portraits.add(p);
      return route.fulfill({contentType:'image/svg+xml',body:samplePhoto});
    }
    if(p==='/graphql') {
      const {operationName:op,variables:v}=req.postDataJSON();
      calls.push(op);
      if(state.denied && op!=='Trees') return route.fulfill({status:403});
      const send=data=>route.fulfill({json:{data}});
      if(op==='Trees') return send({trees:[{id:tree.id,__typename:'Tree',name:tree.name,icon:null,color:null,
        createdAt:'2021-06-04T12:00:00Z',description:null,persons:tree.persons.map(({id})=>({id,__typename:'Person'}))}]});
      if(op==='TreeCanvas') return send({tree:viewer?{...tree,mySelfPersonId:null}:tree});
      if(op==='TreeSources') return send({tree:{__typename:'Tree',id:tree.id,sources}});
      const person=tree.persons.find(item=>item.id===v.id);
      if(op==='PersonDetail') return send({person:{...person,treeId:tree.id,birthName:null,namePrefix:null,
        nameSuffix:null,nickname:null,notes:'Trial profile',address:null,email:null,phone:null,media:[],unions:[],
        parentUnions:[],events:Array.from({length:12},(_,i)=>({id:'event'+i,__typename:'Event',type:'BIRTH',
          place:null,dateSort:null,dateValue:'1984',description:null,notes:null,citations:[]}))}});
      if(op==='UnionDetail') return send({union:{__typename:'Union',id:v.id,treeId:tree.id,type:'MARRIAGE',
        notes:state.notes,partners:tree.persons.slice(0,2),children:[],events:[]}});
      if(!viewer && (op==='UpdatePerson'||op==='UpdateUnion')) {
        state.changes.push(v.input);
        await new Promise(resolve=>setTimeout(resolve,175)); // let Back/Forward race this write
        if(op==='UpdateUnion') { state.notes=v.input.notes; return send({updateUnion:{__typename:'Union',id:v.id}}); }
        Object.assign(person,v.input);
        return send({updatePerson:{...person,birthName:null,namePrefix:null,nameSuffix:null,nickname:null,
          notes:'Trial profile',address:null,email:null,phone:null}});
      }
      errors.push(op);return route.abort();
    }
    if(p==='/trees/sample'||p==='/trees') return route.fulfill({path:path.join(dist,'index.html'),headers:{
      'content-security-policy':"default-src 'self'; script-src 'self'; worker-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:",
    }});
    if(p.includes('.worker-') && failWorker) return route.abort();
    if(p==='/favicon.ico') return route.fulfill({status:404});
    const file=path.resolve(dist,'.'+p);
    if(file.startsWith(dist+path.sep) && fs.existsSync(file) && fs.statSync(file).isFile())
      return route.fulfill({path:file});
    errors.push(p); return route.abort();
  });
  await page.goto(origin+'/trees/sample',{waitUntil:'domcontentloaded'});
  await page.locator('.family-close').waitFor();
  return state;
}

// Measure to the second consecutive frame containing the expected text in
// the viewport. Browser event timestamps exclude Playwright round trips.
async function latency(page, action, selector, text, run) {
  await page.evaluate(({action,selector,text})=>{
    window.elapsed=new Promise(resolve=>{
      document.addEventListener(action,event=>{
        let seen=false;
        function frame() {
          const el=document.querySelector(selector);
          const rect=el?.getBoundingClientRect();
          const ready=rect?.width && rect.height && rect.left>=0 && rect.top>=0 &&
            rect.bottom<=innerHeight && rect.right<=innerWidth && el.innerText.includes(text) &&
            el.contains(document.elementFromPoint(rect.x+rect.width/2,rect.y+rect.height/2));
          const time=performance.now()-event.timeStamp;
          if(ready && seen) return resolve(time);
          if(time>5000) return resolve(null);
          seen=ready;
          requestAnimationFrame(frame);
        }
        requestAnimationFrame(frame);
      },{capture:true,once:true});
    });
  },{action,selector,text});
  await run();
  const time=await page.evaluate(()=>window.elapsed);
  assert(time>0,'Missing visible result for '+selector);
  return Math.round(time*10)/10;
}

async function interactionBudget(browser) {
  const rows=[];
  for(let trial=0;trial<=7;trial++) {
    const {page,tree,calls,errors}=await open(browser,samples[1]);
    try {
      await page.evaluate(()=>document.fonts.ready);
      const button=buttons(page);
      const treeMs=await latency(page,'click','[data-person-id][aria-current]','Example50',
        ()=>button('Tree').click());
      for(const [name,chart] of [['Pedigree','.ancestor-pedigree'],['Fan','.ancestor-fan'],['Tree','[data-person-id][aria-current]']]) {
        await button(name).click();
        await page.locator(chart).first().waitFor();
      }
      await button('Find person').click();
      const field=page.getByRole('searchbox');
      const person=tree.persons[13412];
      await field.fill(person.firstName.slice(0,-1));
      const count=page.locator('.people-search[open] .search-count');
      await count.filter({hasText:'10 matches'}).waitFor();
      const searchMs=await latency(page,'keydown','.people-search[open] .person-result:only-child',
        person.firstName,()=>field.press(person.firstName.at(-1)));
      assert.equal(await count.innerText(),'1 match');
      await field.press('Enter');
      await page.locator('[data-person-id="'+person.id+'"][aria-current]').waitFor();
      assert.deepEqual(calls,['TreeCanvas'],'Browsing must reuse the loaded graph');
      const profileMs=await latency(page,'click','.record-timeline .record-event','Birth',()=>button('Profile').click());
      assert.deepEqual(calls,['TreeCanvas','PersonDetail']);
      assert.deepEqual(errors,[]);
      if(trial) rows.push({treeMs,searchMs,profileMs});
    } finally {await page.close()}
  }
  console.log(JSON.stringify({people:samples[1][0],browser:browser.version(),rows}));
  for(const [key,limit] of Object.entries({treeMs:175,searchMs:40,profileMs:75})) {
    const median=rows.map(row=>row[key]).sort((a,b)=>a-b)[3];
    console.log(key,median,'target',limit);
    assert(median<=limit,key+' exceeded the local benchmark budget. Check competing workloads.');
  }
}

async function metrics(browser, args) {
  const {page,errors,calls}=await open(browser,args);
  const family=Math.round(await paint(page));
  const cdp=await page.context().newCDPSession(page);
  await cdp.send('Performance.enable');
  const read=async()=>Object.fromEntries((await cdp.send('Performance.getMetrics')).metrics
    .map(e=>[e.name,e.value]));
  const box=await buttons(page)('Tree').boundingBox();
  await page.mouse.move(box.x+4,box.y+4);
  await page.evaluate(()=>document.addEventListener('click',()=>{window.opened=performance.now()},{capture:true,once:true}));
  await page.mouse.down(); await page.mouse.up();
  await page.waitForFunction(()=>document.querySelector('[data-person-id][aria-current]')?.getBoundingClientRect().left>0,
    undefined,{timeout:45000});
  await paint(page);
  const initialLeft=await page.locator('[data-person-id][aria-current]').evaluate(el=>el.getBoundingClientRect().left);
  const start=await page.evaluate(()=>({treeMs:Math.round(performance.now()-window.opened),
    elements:document.getElementsByTagName('*').length,cards:document.querySelectorAll('[data-person-id]').length}));
  const before=await read();
  await page.mouse.move(720,555); await page.mouse.down();
  await page.evaluate(()=>{
    window.samples=[];window.running=true;
    let last=performance.now();
    function sample() {
      const now=performance.now();samples.push(now-last);last=now;
      if(window.running)requestAnimationFrame(sample);
    }
    requestAnimationFrame(sample);
  });
  const startDrag=performance.now();
  await page.mouse.move(880,565,{steps:12}); await page.mouse.up();
  await paint(page);
  const dragMs=Math.round(performance.now()-startDrag);
  const frames=await page.evaluate(startLeft=>{
    window.running=false;
    return {longestFrameMs:Math.round(Math.max(...samples)),
      moved:Math.round(document.querySelector('[data-person-id][aria-current]').getBoundingClientRect().left-startLeft)};
  },initialLeft);
  const after=await read();
  const result={people:args[0],familyMs:family,...start,dragMs,...frames,
    jsMs:+((after.ScriptDuration-before.ScriptDuration)*1000).toFixed(2),
    heapMiB:+(before.JSHeapUsedSize/1048576).toFixed(1)};
  console.log(JSON.stringify(result));
  assert.equal(frames.moved,160);
  {
    assert(start.cards<100 && start.elements<2000,'Unbounded DOM');
    assert(!calls.includes('TreeSources'),'Eager sources');
    assert(result.jsMs<22 && frames.longestFrameMs<65,'Slow drag. Check for competing workloads.');
  }
  assert.deepEqual(errors,[]);
  await page.close();
}

async function find(page, text) {
  await buttons(page)('Find person').click();
  const field=page.getByRole('searchbox');
  await field.fill(text);
  await field.press('Enter');
  await page.locator('dialog[open]').waitFor({state:'detached'});
}
async function editors(state) {
  const {page,changes,calls}=state, btn=buttons(page);
  const close=async()=>{await btn('Close').click();await page.locator('aside').waitFor({state:'detached'});};
  await btn('Profile').click();
  await page.locator('aside:not([inert]) .record-profile').waitFor();
  assert(!calls.includes('TreeSources'),'Reading must not open the editor');
  await btn('Edit').click();
  // Alexandra already has two parents in both samples.
  await btn('Parent').click();
  const editor=page.locator('.relative-editor');
  const group=editor.getByRole('combobox',{name:'Family group',exact:true});
  assert.equal(await group.inputValue(),'');
  assert(await group.locator('option').filter({hasText:'Alexandra'}).isDisabled());
  await group.selectOption('new');
  await editor.getByRole('button',{name:'Existing person',exact:true}).click();
  const picker=editor.getByRole('button',{name:/^Add an existing person/});
  await picker.click();
  const dialog=page.locator('dialog[open]'), input=dialog.getByRole('searchbox');
  assert.equal(await dialog.locator('.family-results button').count(),30);
  await input.fill('eleonore');
  await input.press('Escape');
  await dialog.waitFor({state:'detached'});
  assert.equal(await page.locator('aside:not([inert])').count(),1);
  await picker.click();
  await input.fill('eleonore');
  await input.press('Enter');
  await dialog.waitFor({state:'detached'});
  assert.match(await picker.innerText(),/Éléonore/);
  const saveLink=editor.getByRole('button',{name:'Save relationship',exact:true});
  assert(await saveLink.isDisabled());
  await editor.getByRole('combobox',{name:'Relationship',exact:true}).selectOption('UNKNOWN');
  assert(await saveLink.isEnabled());
  await editor.getByRole('button',{name:'Cancel',exact:true}).click();
  await editor.waitFor({state:'detached'});
  assert.equal(changes.length,0);
  assert.equal(await btn('Cite a source').count(),12);
  await btn('Cite a source').first().click();
  await input.fill('ecole du lac');
  await dialog.getByText('École du Lac',{exact:false}).waitFor();
  await input.press('Escape');
  assert(await page.locator('aside option').count()<200);
  // Back unmounts an input without necessarily firing blur.
  const first=page.getByLabel('Given names (comma-separated)',{exact:true});
  await first.fill('Rowan');
  await page.goBack();
  await page.locator('aside:not([inert]) .record-profile').waitFor();
  await page.goForward();
  await first.waitFor();
  assert.equal(await first.inputValue(),'Rowan');
  await page.getByLabel('Family name',{exact:true}).fill('');
  await page.goBack();
  await page.locator('aside:not([inert]) .record-profile').waitFor();
  await close();
  await page.locator('.family-current strong').getByText('Rowan',{exact:true}).waitFor();
  assert.deepEqual(changes,[{firstName:'Rowan'},{lastName:null}]);
  await btn('Tree menu').click();
  await btn('Sources').click();
  const search=page.getByRole('searchbox');
  await search.fill('ecole du lac');
  await page.locator('aside').getByText('École du Lac',{exact:true}).waitFor();
  await close();
  await btn('Center on person').click();
  const region=page.locator('.family-stage [role=region]');
  // Pick the closest visible union, never an offscreen overscan target.
  const tap=await region.evaluate(el=>{
    const rect=el.getBoundingClientRect();
    for(const b of el.querySelectorAll('button[aria-label="Union"]')) {
      const r=b.getBoundingClientRect(),x=r.left+r.width/2,y=r.top+r.height/2;
      if(x>rect.left && x<rect.right && y>rect.top && y<rect.bottom-70 &&
          b.contains(document.elementFromPoint(x,y))) return {x,y};
    }
  });
  assert(tap,'Expected a reachable union');
  await page.mouse.click(tap.x,tap.y);
  await btn('Edit').click();
  const notes=page.locator('aside textarea').first();
  await notes.fill('Trial union edit');
  await page.goBack();
  await page.locator('aside:not([inert]) .record-profile').waitFor();
  await page.goForward();
  await notes.waitFor();
  assert.equal(await notes.inputValue(),'Trial union edit');
  assert.deepEqual(changes.at(-1),{notes:'Trial union edit'});
  await close();
  assert.equal(calls.filter(op=>op==='TreeCanvas').length,1,'Unnecessary whole graph refresh');
}
async function exercise(browser,args,phone) {
  const state=await open(browser,args,{phone,photos:true});
  const {page,portraits,workers,errors,calls}=state;
  const btn=buttons(page), name=(mode==='cross'?'cross-':'')+(phone?'phone':'desktop')+'-'+args[0];
  const snap=async label=>page.screenshot({path:path.join(shots,name+'-'+label+'.png'),animations:'disabled'});
  const stage=page.locator('.family-stage'), card=stage.locator('[data-person-id][aria-current]');
  const count=()=>stage.locator('[data-person-id]').count();
  await page.locator('.family-cards small').filter({hasText:/Father|Mother|Brother|Sister|Wife|Husband/}).first().waitFor();
  await btn('Tree').click();
  await card.waitFor();
  assert(!calls.includes('TreeSources'));
  await find(page,'alexandra');
  await stage.locator('[aria-current] img').evaluate(img=>img.decode());
  assert(await count()<120);
  await snap('dense');
  const box=await stage.boundingBox();
  const toolbar=stage.locator('[data-rail] .tree-toolbar');
  const rail=await toolbar.count() ? await toolbar.boundingBox() : null;
  const middle={x:((rail?rail.x+rail.width:box.x)+box.x+box.width)/2,y:box.y+box.height/2};
  const drag=async (d,steps=12)=>{
    await page.mouse.move(middle.x-d/2,middle.y);
    await page.mouse.down();await page.mouse.move(middle.x+d/2,middle.y,{steps});
    await page.mouse.up();await paint(page);
  };
  const dx=Math.floor(box.width*.64);
  for(let i=0;i<4;i++)await drag(-dx);
  assert.equal(await card.count(),0,'Distant card not recycled');
  for(let i=0;i<4;i++)await drag(dx);
  await card.waitFor();
  const restored=await card.boundingBox();
  assert(Math.abs(restored.x+restored.width/2-middle.x)<2,'Round trip pan drifted');
  await btn('Fit whole tree').click();
  await page.getByText('Select a branch to zoom in').waitFor();
  assert.equal(await count(),0,'Overview must not mount cards');
  assert(await btn('Select (box)').isDisabled());
  await snap('overview');
  await page.keyboard.down('Shift');
  await drag(80);
  await page.keyboard.up('Shift');
  assert.equal(await page.locator('.tree-selection').count(),0);
  await page.mouse.click(middle.x,middle.y);
  await stage.locator('[data-person-id]').first().waitFor();
  await btn('Center on person').click();
  await card.waitFor();
  const initialWidth=(await card.boundingBox()).width;
  await btn('Zoom in').click();
  await page.waitForFunction(w=>document.querySelector('[data-person-id][aria-current]')?.getBoundingClientRect().width>w*1.35,initialWidth);
  await paint(page);
  const zoomed=await card.boundingBox();
  const zoomedWidth=zoomed.width;
  await btn('Fan').click();
  await page.locator('.fan-viewport').waitFor();
  if(phone) await page.setViewportSize({width:809,height:390});
  await page.goBack();
  await card.waitFor();
  // WebKit delivers the orientation resize after the first frame.
  await page.waitForFunction(w=>{
    const a=document.querySelector('[data-person-id][aria-current]')?.getBoundingClientRect();
    const b=document.querySelector('.family-stage').getBoundingClientRect();
    const left=document.querySelector('[data-rail] .tree-toolbar')?.getBoundingClientRect().right??b.left;
    return a && Math.abs(a.width-w)<2 && Math.abs(a.x+a.width/2-(left+b.right)/2)<3 &&
      Math.abs(a.y+a.height/2-b.y-b.height/2)<3;
  },zoomedWidth);
  if(phone) {
    // Returning to portrait restores the room reserved for the bottom
    // toolbar. A round trip must keep the same card in the same place.
    await page.setViewportSize({width:390,height:809});
    await page.waitForFunction(before=>{
      const a=document.querySelector('[data-person-id][aria-current]')?.getBoundingClientRect();
      return a && Math.abs(a.x-before.x)<3 && Math.abs(a.y-before.y)<3 && Math.abs(a.width-before.width)<2;
    },zoomed);
  }
  await btn('Center on person').click();
  for(let j=0;j<6;j++) {
    await btn('Family').click(); await page.locator('.family-close').waitFor();
    await btn('Tree').click(); await card.waitFor();
  }
  assert.equal(calls.filter(op=>op==='TreeCanvas').length,1);
  assert([...workers].some(w=>w.includes('kinship.worker')));
  assert([...workers].some(w=>w.includes('layout.worker')));
  assert(portraits.size<70,'Unexpected number of portraits requested');
  if(!phone) await editors(state);
  assert.equal(await page.evaluate(()=>Object.entries(localStorage).some(([k,v])=>/Éléonore|Alexandra|Rowan|Example/.test(k+v))),false);
  assert.equal(await page.evaluate(()=>/Éléonore|Alexandra|Rowan|Example|00000000-/.test(JSON.stringify(history.state))),false);
  assert.deepEqual(errors,[]);
  console.log(name, 'dense view, overview, pan, zoom, history, 6 remounts, lazy portraits:',portraits.size,phone?'':'and editor saves passed');
  await page.close();
}
async function unavailable(browser) {
  const state=await open(browser,samples[0],{failWorker:true});
  const {page,errors}=state,btn=buttons(page);
  await btn('Tree').click();
  await page.locator('[data-person-id][aria-current]').waitFor();
  await page.locator('[data-person-id][aria-current]').getByText('Me',{exact:true}).waitFor();
  assert.deepEqual(errors,[]);
  await page.close();
  const viewer=await open(browser,samples[0],{viewer:true});
  const v=viewer.page;
  await buttons(v)('Profile').click();
  await v.getByText('Trial profile').waitFor();
  await v.locator('.family-crumb a').click();
  await v.locator('.tree-tile').waitFor();
  viewer.denied=true;
  let resume;
  const hold=new Promise(resolve=>{resume=resolve;});
  await v.route('**/graphql',async route=>{await hold;await route.fallback();},{times:1});
  await v.goBack();
  await v.getByText('Loading people and relationships…').waitFor();
  assert.equal(await v.locator('aside,.family-cards,[data-person-id]').count(),0);
  assert.equal(await buttons(v)('Tree menu').count(),0);
  assert.equal(await v.locator('.family-crumb a').getAttribute('href'),'/trees');
  resume();
  await v.getByText('Could not load this tree.').waitFor();
  assert.equal(await v.locator('aside,.family-cards,[data-person-id]').count(),0);
  viewer.denied=false;
  await buttons(v)('Retry').click();
  await v.getByText('Trial profile').waitFor();
  assert.equal(viewer.calls.filter(op=>op==='PersonDetail').length,2,'Viewer did not revalidate the restored profile');
  assert.deepEqual(viewer.errors,[]);
  await v.close();
  console.log('Blocked workers, denied viewer read, retry and revalidation passed');
}

// Cross the viewport buffer repeatedly on a dense branch with HiDPI rendering.
// Collect after warmup and at the end, with the same camera and mode both times.
async function soak(browser) {
  const {page,errors,calls,portraits}=await open(browser,samples[1],{photos:true,deviceScaleFactor:2});
  const btn=buttons(page), cdp=await page.context().newCDPSession(page);
  await cdp.send('Performance.enable');
  const sample=async()=>{
    await paint(page);
    await cdp.send('HeapProfiler.collectGarbage');
    const metrics=(await cdp.send('Performance.getMetrics')).metrics;
    const {nodes,jsEventListeners}=await cdp.send('Memory.getDOMCounters');
    return {heapMiB:+(metrics.find(m=>m.name==='JSHeapUsedSize').value/1048576).toFixed(1),nodes,jsEventListeners};
  };
  await btn('Tree').click();
  await find(page,'alexandra');
  const current=page.locator('[data-person-id][aria-current]');
  await current.waitFor();
  const box=await page.locator('.family-stage').boundingBox();
  const x=box.x+box.width/2,y=box.y+box.height/2;
  const cycle=async()=>{
    for(const dir of [-1,1]) {
      await page.mouse.move(x-dir*430,y-60);
      await page.mouse.down();
      await page.mouse.move(x+dir*430,y+60,{steps:15});
      await page.mouse.up();
      await page.mouse.move(x,y);
      await page.mouse.wheel(0,dir*110);
      await paint(page);
    }
    await btn('Fit whole tree').click();
    await page.getByText('Select a branch to zoom in').waitFor();
    await btn('Center on person').click();
    await current.waitFor();
    await btn('Family').click();
    await page.locator('.family-close').waitFor();
    await btn('Tree').click();
    await current.waitFor();
  };
  for(let i=0;i<3;i++)await cycle();
  const before=await sample();
  await page.evaluate(()=>{
    window.frameSamples=[];
    let last=performance.now();
    function step(now) {
      if(!window.frameSamples)return;
      window.frameSamples.push(now-last);
      last=now;
      requestAnimationFrame(step);
    }
    requestAnimationFrame(step);
  });
  const cycles=Number(process.argv[3]||24);
  for(let i=0;i<cycles;i++)await cycle();
  const stats=await page.evaluate(()=>{
    const timings=window.frameSamples.sort((a,b)=>a-b);
    window.frameSamples=null;
    return {frames:timings.length,p95:Math.round(timings[Math.floor(timings.length*.95)]),
      max:Math.round(timings.at(-1)),over100:timings.filter(t=>t>100).length};
  });
  const after=await sample();
  console.log(JSON.stringify({cycles,before,after,...stats,portraits:portraits.size}));
  assert.deepEqual(errors,[]);
  assert.equal(calls.filter(op=>op==='TreeCanvas').length,1);
  assert.equal(page.workers().length,0,'Unreleased worker');
  assert(after.heapMiB<before.heapMiB+8 && after.nodes<before.nodes+1500,'Memory growth across remounts');
  assert(stats.p95<50 && stats.over100<3,'Repeated stalls');
  await page.close();
}

(async()=>{
  if (!['stress','desktop','phone','cross','metrics','soak','budget'].includes(mode)) throw Error('Choose stress, desktop, phone, cross, metrics, budget or soak');
  if (process.argv[3] && !/^[1-9][0-9]*$/.test(process.argv[3])) throw Error('Pass a positive number of cycles');
  fs.mkdirSync(shots,{recursive:true});
  if(mode==='metrics'||mode==='soak'||mode==='budget') {
    const browser=await chromium.launch(chromeOptions);
    try {
      console.log('Chrome',browser.version());
      if(mode==='budget')return await interactionBudget(browser);
      if(mode==='soak')return await soak(browser);
      for(let run=0;run<Number(process.argv[3]||1);run++)
        for(const args of samples)await metrics(browser,args);
    } finally {await browser.close();}
    return;
  }
  for(const phone of [false,true]) {
    if(mode==='phone'&&!phone || mode==='desktop'&&phone)continue;
    const useWebKit=mode==='cross'?!phone:phone;
    const browser=await (useWebKit?webkit:chromium).launch(useWebKit?{}:chromeOptions);
    try {
      for(const args of samples)await exercise(browser,args,phone);
      if(!phone)await unavailable(browser);
    } finally {await browser.close();}
  }
})().catch(err=>{console.error(err);process.exitCode=1});
