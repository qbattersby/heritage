// Synthetic Heritage ancestor tests run against browser-local fixtures.
// Usage: node check-ancestors.cjs
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const { chromium, webkit } = require('playwright');
const chromeOptions = process.env.HERITAGE_CHROMIUM === 'chrome' ? {channel:'chrome'} : {};
const dist = require('../preview/server.cjs').previewDist();
const shots = path.resolve(__dirname, '../../.build/browser-checks', path.basename(dist));
const origin = 'https://heritage.invalid';
const button = (p, name) => p.getByRole('button', {name, exact:true});
const paint = p => p.evaluate(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(() => done()))));
const node = (p,n) => p.locator('[data-slot="' + n + '"]');
const snap = async (p, name) => {
  await paint(p);
  await p.screenshot({path:path.join(shots,name+'.png'), animations:'disabled'});
};
function fixture(depth, problem) {
  const total = 2**(depth+1)-1;
  const first = ['Arlo','August','Diana','Simon','Émilie','Walter','Helen','Ira','Sarah','Noah','Mira','Owen','Alice','James','Clara','Frank','Ivy','Paul','Sue','Sam','Sarah','Thomas','Mabel','Marc','Aya','Max','Isobel','William','Rose','Jasper','Mary'];
  const last = ['Reed','Reed','Willow','Reed','Porter','Willow','Linden','Reed','Lake','Porter','Moor','Willow','Vaughn','Linden','Mills'];
  const people = Array.from({length:total},(_,k)=>({
    __typename:'Person',id:String(k+1), firstName:first[k] || 'Rowan',lastName:last[k] || last[Math.floor(k/2)%last.length],
    sex:(k+1)%2===0?'MALE':'FEMALE', photoMediaId: k===0?'bad': k%3===0?'good':null, deceased:false,
    birthDate:k % 12===10 ? null : String(1982 - Math.floor(Math.log2(k+1))*26 + k%5),
  }));
  const rel = id => ({id:String(id),__typename:'Person'});
  const union = (id,parents,child) => ({__typename:'Union',id:String(id),type:'UNKNOWN',date:null,dissolved:false,
    partners:parents.map(rel),children:[{__typename:'ChildInUnion',person:rel(child)}]});
  const unions = Array.from({length:2**depth-1},(_,k)=>union('u'+(k+1),[2*k+2,2*k+3],k+1));
  if (problem) {
    unions[2].partners[0] = rel(4);
    unions[3].partners[0] = rel(2);
    unions.push(union('alternate',[6],2));
    people[7].firstName = 'An extraordinarily long given name';
    people[6].lastName = 'Wallace-MacDonald-Wetherington';
  }
  return { __typename:'Tree', id:'sample',name:'Meadow Family',mySelfPersonId:'1',persons:people,unions };
}
async function open(br, {width=1280,height=820, depth=4, problem=false, viewer=false, fail=false, fr=false}={}) {
  const tree = fixture(depth,problem);
  const p = await br.newPage({viewport:{width,height},locale:fr?'fr-CA':'en-CA', hasTouch:width<900,
    colorScheme:'light', reducedMotion:'reduce', serviceWorkers:'block'});
  p.setDefaultTimeout(4500);
  const calls = [], errors=[];
  p.on('pageerror',e=>errors.push(e.message));
  p.on('crash',()=>errors.push('Crash'));
  await p.route('**/*',async route=>{
    const req=route.request(), url=new URL(req.url()), pathname=url.pathname;
    if (url.origin!==origin) { errors.push('External request'); return route.abort(); }
    if (pathname === '/api/auth/status') return route.fulfill({ json: { setupRequired: false, passkeysEnabled: false } });
    if (pathname==='/api/auth/me') return route.fulfill({json:{id:'test',email:'test@example.invalid',displayName:'Tester',role:viewer?'MEMBER':'ADMIN'}});
    if (pathname==='/api/media/bad/file') return route.fulfill({status:404});
    if (pathname==='/api/media/good/file') return route.fulfill({contentType:'image/svg+xml',body:'<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64"><circle cx="32" cy="32" r="32" fill="#089987"/></svg>'});
    if (pathname==='/graphql') {
      const {operationName}=req.postDataJSON(); calls.push(operationName);
      if (operationName==='TreeCanvas') return route.fulfill({json:{data:{tree:viewer?{...tree,mySelfPersonId:null}:tree}}});
      if (operationName==='TreeResearch' && !viewer) {
        if (fail) { fail=false; return route.fulfill({status:503}); }
        const persons=tree.persons.map((person,i)=>({id:person.id,birthName:null,nickname:null,events:
          i%4===0?[]: Array.from({length:2},(_,j)=>({id:'e'+i+'-'+j,type:j?'DEATH':'BIRTH',dateValue:person.birthDate,
            place:null,citations:j<i%4-1?[{id:'c'+i+'-'+j}]:[]}))}));
        return route.fulfill({json:{data:{tree:{id:'sample',persons,unions:[]}}}});
      }
      errors.push('Unexpected operation '+operationName);return route.abort();
    }
    if (pathname==='/trees/sample') return route.fulfill({path:path.join(dist,'index.html'),headers:{
      'content-security-policy':"default-src 'self'; script-src 'self'; worker-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:",
    }});
    if (pathname==='/favicon.ico') return route.fulfill({status:404});
    const file=path.resolve(dist,'.'+pathname);
    if(file.startsWith(dist+path.sep) && fs.existsSync(file) && fs.statSync(file).isFile())return route.fulfill({path:file});
    errors.push(pathname);return route.abort();
  });
  await p.goto(origin+'/trees/sample');
  await p.locator('.family-close').waitFor();
  await button(p,fr?'Éventail':'Fan').click();
  await p.locator('.fan-viewport').waitFor();
  await paint(p);
  return {p,calls,errors};
}
async function dimensions(p) {
  return p.evaluate(() => {
    const dim=s=>{const r=document.querySelector(s)?.getBoundingClientRect();return r&&[r.x,r.y,r.width,r.height].map(Math.round)};
    return {width:innerWidth,height:innerHeight,document:document.documentElement.scrollWidth,toolbar:dim('.ancestor-toolbar'),
      viewport:dim('.fan-viewport'),svg:dim('.ancestor-paper svg'),legend:dim('.ancestor-footer'),
      tabs:document.querySelectorAll('.ancestor-node[tabindex="0"]').length,
      labels:document.querySelectorAll('.ancestor-paper .ancestor-node text').length};
  });
}
async function gallery(br) {
  for (const [width,height] of [[1280,820],[390,844],[320,568],[844,390]]) {
    const {p,errors}=await open(br,{width,height});
    await snap(p,'fan-'+width);
    console.log('Fan', await dimensions(p));
    await button(p,'Pedigree').click();
    await p.locator('.ancestor-pedigree').waitFor();
    await snap(p,'pedigree-'+width);
    console.log('Pedigree', await dimensions(p));
    assert.deepEqual(errors,[]);
    await p.close();
  }
}
const zoomCoords = p => p.locator('.fan-viewport').evaluate(el=>({
  x:el.scrollLeft,y:el.scrollTop,w:el.scrollWidth,h:el.scrollHeight,width:el.clientWidth,height:el.clientHeight,
}));
const assertSelected = async(p,n,name) => {
  await p.locator('[data-slot="' + n + '"][aria-pressed=true]').waitFor();
  assert.equal(await p.locator('.ancestor-node[aria-pressed=true]').count(),1);
  assert.equal(await button(p,'Profile').count(),1);
  assert.equal(await p.locator('.ancestor-node[tabindex="0"]').count(),1);
  if(name)assert((await p.locator('.family-current').innerText()).includes(name));
};
async function selectLens(p,name) {
  await button(p,'Chart options').click();
  await p.getByRole('radio',{name,exact:true}).check();
  await button(p,'Done').click();
}
async function visibility(p) {
  return p.locator('.ancestor-node').evaluateAll(nodes=>{
    const out=[];
    for(const g of nodes){
      const shape=g.querySelector('.ancestor-shape');
      for(const t of g.querySelectorAll('tspan')){
        const {x,y,width:w,height:h}=t.getBBox();
        const matrix=shape.getCTM().inverse().multiply(t.getCTM());
        const corners=[[x+1,y+2],[x+w-1,y+2],[x+1,y+h-2],[x+w-1,y+h-2]];
        if(corners.some(([a,b])=>!shape.isPointInFill(new DOMPoint(a,b).matrixTransform(matrix))))out.push(g.dataset.slot+' '+t.textContent);
      }
    }
    return out;
  });
}
async function features(br) {
  const {p,calls,errors}=await open(br,{problem:true,fail:true});
  assert.deepEqual(calls,['TreeCanvas']);
  await snap(p,'problem');
  assert.equal(await node(p,8).count(),0,'Loop rendered');
  assert.equal(await p.locator('.ancestor-node[tabindex="0"]').count(),1);
  await node(p,2).focus();
  await p.keyboard.press('ArrowUp');
  assert.equal(await p.locator('.ancestor-node:focus').getAttribute('data-slot'),'4');
  await p.keyboard.press('Space');
  await assertSelected(p,4,'Simon Reed');
  assert.match(await p.locator('.fan-preview').innerText(),/August Reed/);
  await node(p,6).press('Space');
  await assertSelected(p,6,'Simon Reed');
  assert.match(await p.locator('.fan-preview').innerText(),/Diana Willow/);
  await snap(p,'selected');
  await button(p,'Pedigree').click();
  await p.locator('.ancestor-pedigree').waitFor();
  await assertSelected(p,6,'Simon Reed');
  await node(p,6).press('ArrowLeft');
  assert.equal(await p.locator('.ancestor-node:focus').getAttribute('data-slot'),'3');
  await p.keyboard.press('Home');
  assert.equal(await p.locator('.ancestor-node:focus').getAttribute('data-slot'),'1');
  await p.keyboard.press('End');
  assert.equal(await p.locator('.ancestor-node:focus').getAttribute('data-slot'),'31');
  await button(p,'Fan').click();
  await assertSelected(p,6,'Simon Reed');
  await button(p,'Clear selection').click();
  await p.locator('.fan-preview').waitFor({state:'detached'});
  await button(p,'Line of Émilie Porter').press('Enter');
  await assertSelected(p,5);
  await p.locator('[data-slot="5"]:focus').waitFor();
  await p.keyboard.press('Escape');
  await p.locator('.fan-preview').waitFor({state:'detached'});
  await button(p,'Chart options').click();
  await p.getByText(/a loop/).waitFor();
  await snap(p,'options');
  await p.locator('.fan-branch select').selectOption('alternate');
  await button(p,'Done').click();
  await p.locator('[data-slot="4"][aria-label^="Walter Willow"]').waitFor();
  assert.equal(await node(p,5).count(),0,'Invented a second parent');
  await button(p,'Pedigree').click();
  await p.locator('.ancestor-pedigree [data-slot="4"][aria-label^="Walter Willow"]').waitFor();
  await button(p,'Fan').click();
  await button(p,'Chart options').click();
  await p.locator('.fan-branch select').selectOption('u2');
  await button(p,'Done').click();
  await selectLens(p,'Portraits');
  await p.getByText('Has portrait',{exact:true}).waitFor();
  await selectLens(p,'Birth years');
  await p.getByText('Year unknown',{exact:true}).waitFor();
  assert.deepEqual(calls,['TreeCanvas']);
  await selectLens(p,'Citations');
  await button(p,'Retry').click();
  await p.getByText('Some cited',{exact:true}).waitFor();
  await snap(p,'evidence');
  assert.deepEqual(calls,['TreeCanvas','TreeResearch','TreeResearch']);
  await button(p,'Ancestor list').click();
  await p.getByPlaceholder('Name or birth year').fill('emilie');
  await snap(p,'list');
  await p.locator('.ancestor-matches b').first().click();
  await assertSelected(p,5,'Émilie Porter');
  await button(p,'Center').click();
  await p.locator('.ancestor-node[aria-current=true][aria-label^="Émilie Porter"]').waitFor();
  await button(p,'Back').click();
  await p.locator('.ancestor-node[aria-current=true][aria-label^="Arlo Reed"]').waitFor();
  assert.deepEqual(errors,[]);
  await p.close();
  console.log('Repeated and alternate branches, cycle, arrow navigation, evidence retry, list and Center passed');
}
async function visit(br) {
  for (const width of [1280,390]) {
    const {p,calls,errors}=await open(br,{width});
    const root=name=>p.locator('.ancestor-node[aria-current=true][aria-label^="'+name+'"]').waitFor();
    for(const view of ['Fan','Pedigree']){
      if(view==='Pedigree'){
        await button(p,view).click();
        await p.locator('.ancestor-pedigree').waitFor();
      }
      await selectLens(p,'Birth years');
      await root('Arlo Reed');
      await paint(p);
      const old=await zoomCoords(p);
      const parent=node(p,2);
      assert.equal(await parent.getAttribute('data-read-at'),null);
      if(width===1280){
        const r=await parent.boundingBox();
        const x=r.x+r.width/2,y=r.y+r.height/2;
        await p.mouse.move(x,y);
        await p.mouse.down();
        await p.mouse.move(x+22,y,{steps:4});
        await p.mouse.up();
        await paint(p);
        await root('Arlo Reed');
        assert.equal(await p.locator('.fan-preview').count(),0);
        await parent.click();
      }else await parent.tap();
      await root('August Reed');
      await p.getByText('Year unknown',{exact:true}).waitFor();
      assert.equal(await p.locator('.fan-preview').count(),0);
      await snap(p,'centered-'+view+'-'+width);
      await node(p,2).focus();
      await p.keyboard.down('Enter');
      await root('Simon Reed');
      await p.keyboard.down('Enter');
      await p.keyboard.up('Enter');
      await paint(p);
      assert.deepEqual(calls,['TreeCanvas'],'Holding Enter opened a profile');
      await p.locator('.ancestor-root:focus').waitFor();
      await button(p,'Back').click();
      await root('August Reed');
      await button(p,'Back').click();
      await root('Arlo Reed');
      await paint(p);
      assert.deepEqual(await zoomCoords(p),old);
    }
    assert.deepEqual(calls,['TreeCanvas']);
    assert.deepEqual(errors,[]);
    await p.close();
  }
  console.log('Direct click, touch, drag guard, Enter, focus, chart settings and two Back steps passed');
}
async function empty(br) {
  const {p,calls,errors}=await open(br,{depth:0,width:320,height:568});
  for (const view of ['Fan','Pedigree']) {
    if (view==='Pedigree') await button(p,view).click();
    await p.getByText('No parents recorded').waitFor();
    assert(await button(p,'Ancestor list').isDisabled());
    assert.equal(await p.locator('.ancestor-node').count(),0);
    assert.equal(await button(p,'Profile').count(),1);
    const dim=await dimensions(p);
    assert.equal(dim.document,320);
    assert(dim.viewport[3]>160);
  }
  assert.deepEqual(calls,['TreeCanvas']);
  assert.deepEqual(errors,[]);
  await p.close();
  console.log('No recorded parents passed');
}
async function wheel(br) {
  const {p,calls,errors}=await open(br,{depth:8});
  await p.locator('.fan-controls select').selectOption('8');
  await node(p,511).waitFor();
  for(const view of ['Fan','Pedigree']){
    if(view==='Pedigree'){await button(p,view).click();await p.locator('.ancestor-pedigree').waitFor();}
    await button(p,'Fit').click();
    await paint(p);
    const chart=p.locator('.ancestor-paper svg');
    const initial=await chart.boundingBox();
    const scroll=await p.evaluate(()=>scrollY);
    // The Fan can be narrower than its frame. Check the same point on the
    // illustration before and after zoom, including its initial side margins.
    const x=Math.round(initial.x+initial.width*.42), y=Math.round(initial.y+initial.height*.34);
    await p.mouse.move(x,y);
    for(const delta of [-225,-150,150]){
      const before=await chart.boundingBox();
      await p.mouse.wheel(0,delta);
      await p.waitForFunction(({h,delta})=>
        (document.querySelector('.ancestor-paper svg').getBoundingClientRect().height-h)*delta<0,
        {h:before.height,delta});
      await paint(p);
      const after=await chart.boundingBox();
      const dx=after.x+(x-before.x)*after.width/before.width-x;
      const dy=after.y+(y-before.y)*after.height/before.height-y;
      assert(Math.abs(dx)<3&&Math.abs(dy)<3,JSON.stringify({view,delta,dx,dy}));
      assert.equal(await p.evaluate(()=>scrollY),scroll,'Zoom scrolled the page');
    }
    assert.equal(await p.locator('.ancestor-node[aria-pressed=true]').count(),0);
    await button(p,'Fit').click();
    await paint(p);
    assert.deepEqual(await chart.boundingBox(),initial);
    await p.locator('.fan-controls select').selectOption('3');
    await node(p,31).waitFor({state:'detached'});
    await paint(p);
    const readable=await chart.boundingBox();
    assert((await node(p,2).locator('text tspan').allTextContents()).join(' ').includes('August Reed'));
    await node(p,2).click({modifiers:['Shift']});
    await assertSelected(p,2,'August Reed');
    await paint(p);
    assert.deepEqual(await chart.boundingBox(),readable,'Selecting a readable name moved the chart');
    await p.keyboard.press('Escape');
    await p.locator('.fan-preview').waitFor({state:'detached'});
    await p.locator('.fan-controls select').selectOption('8');
    await node(p,511).waitFor();
  }
  // Wheeling over the fixed toolbar should neither zoom the illustration
  // nor uncover a second page of content beneath the viewport.
  const before=await p.locator('.ancestor-paper svg').boundingBox();
  await p.mouse.move(10,100);
  await p.mouse.wheel(0,100);
  await paint(p);
  assert.deepEqual(await p.locator('.ancestor-paper svg').boundingBox(),before);
  assert(await p.evaluate(()=>scrollY===0 && document.documentElement.scrollHeight===innerHeight));
  assert.deepEqual(calls,['TreeCanvas']);
  assert.deepEqual(errors,[]);
  await p.close();
  console.log('Fan and Pedigree wheel zoom, Fit, readable selections and viewport boundaries passed');
}
async function magnify(br) {
  for (const [width,height] of [[1280,820],[390,844]]) {
    const mobile=width<900;
    const {p,calls,errors}=await open(br,{width,height,depth:8,viewer:mobile});
    // In the taller desktop workspace the sixth ring fits initials.
    // Its next generation stays unlabeled on both desktop and mobile.
    for(const [view,slot] of [['Fan',135],['Pedigree',41]]){
      if(view==='Pedigree'){await button(p,view).click();await p.locator('.ancestor-pedigree').waitFor();}
      await p.locator('.fan-controls select').selectOption('8');
      await node(p,511).waitFor();
      await button(p,'Fit').click();
      await paint(p);
      const overview=await zoomCoords(p);
      const target=node(p,slot);
      const name=(await target.getAttribute('aria-label')).replace(/ \d{4}$/,'');
      assert.equal(await target.locator('text').count(),0,'Expected an unlabeled ancestor');
      assert(await target.evaluate(el=>{
        const {x,y,width,height}=el.getBoundingClientRect();
        return document.elementFromPoint(x+width/2,y+height/2)?.closest('[data-slot]')===el;
      }), 'The unlabeled ancestor must be directly selectable');
      if(mobile)await target.tap();else await target.click();
      await assertSelected(p,slot,name);
      await paint(p);
      const selected=await zoomCoords(p);
      assert(selected.h>overview.h,view+' left the selected ancestor at overview size');
      assert.match(await p.locator('.person-heading small').innerText(),/^Selected/);
      assert.equal(await node(p,1).getAttribute('aria-current'),'true');
      assert.match(await node(p,1).getAttribute('aria-label'),/^Arlo Reed/);
      await expectVisibleName(target);
      await snap(p,'magnified-'+view+'-'+width);
      await button(p,'Clear selection').click();
      await p.locator('.fan-preview').waitFor({state:'detached'});
      assert.equal(await p.locator('.ancestor-node[aria-pressed=true]').count(),0);
      assert.equal(await p.locator('.person-heading strong').innerText(),'Arlo Reed');
      assert.equal(await p.locator('.ancestor-node').count(),511);
      await button(p,'Fit').click();
      await paint(p);
      assert.deepEqual(await zoomCoords(p),overview);
      if(mobile){
        // Exercise a shallow Fan and the bottom row of a tall Pedigree.
        // Changing the legend must not push the last name below the frame.
        await p.setViewportSize(view==='Fan'?{width:568,height:320}:{width:320,height:568});
        await paint(p);
        await button(p,'Fit').click();
        await node(p,2).press('End');
        await p.keyboard.press('Enter');
        await assertSelected(p,511);
        await paint(p);
        await expectVisibleName(node(p,511));
        await p.keyboard.press('Escape');
        await p.locator('.fan-preview').waitFor({state:'detached'});
        await p.setViewportSize({width,height});
        await paint(p);
      }
    }
    assert.deepEqual(calls,['TreeCanvas']);
    assert.deepEqual(errors,[]);
    await p.close();
  }
  console.log('Dense Fan and Pedigree click, tap, readable labels and unchanged starting person passed');
}
async function expectVisibleName(target) {
  const text=target.locator('text');
  await text.waitFor();
  const name=(await target.getAttribute('aria-label')).replace(/ \d{4}$/,'');
  assert((await text.locator('tspan').allTextContents()).join(' ').includes(name),
    'Selected name is missing from the chart');
  assert(await text.evaluate(el=>{
    const bounds=el.closest('.fan-viewport').getBoundingClientRect();
    const r=el.getBoundingClientRect();
    return r.left>=bounds.left-1 && r.right<=bounds.right+1 &&
      r.top>=bounds.top-1 && r.bottom<=bounds.bottom+1;
  }),'Selected name is clipped by the viewport');
}
async function dense(br) {
  const {p,calls,errors}=await open(br,{depth:8});
  await p.locator('.fan-controls select').selectOption('8');
  await node(p,511).waitFor();
  await snap(p,'dense');
  console.log('Dense',await dimensions(p));
  assert.equal(await p.locator('.ancestor-node[tabindex="0"]').count(),1);
  await node(p,2).focus();
  await p.keyboard.press('End');
  await p.keyboard.press('Enter');
  await assertSelected(p,511);
  await paint(p);
  await expectVisibleName(node(p,511));
  // A direct reveal can already be at the zoom limit. Exercise the buttons
  // from overview and verify the selection survives the reset.
  await button(p,'Fit').click();
  await assertSelected(p,511);
  await button(p,'Zoom in').click();
  await button(p,'Zoom in').click();
  await paint(p);
  const before=await zoomCoords(p);
  const rect=await p.locator('.fan-viewport').boundingBox();
  await p.mouse.move(rect.x+rect.width/2,rect.y+rect.height/2);
  await p.mouse.down();
  await p.mouse.move(rect.x+rect.width/2+45,rect.y+rect.height/2+45,{steps:6});
  await p.mouse.up();
  await paint(p);
  const panned=await zoomCoords(p);
  assert(Math.abs(panned.x-before.x)>30 || Math.abs(panned.y-before.y)>30,'Pan did not move');
  await assertSelected(p,511);
  await button(p,'Family').click();
  await p.locator('.family-close').waitFor();
  await p.goBack();
  await node(p,511).waitFor();
  await paint(p);
  const after=await zoomCoords(p);
  assert(Math.abs(after.x-panned.x)<2&&Math.abs(after.y-panned.y)<2,JSON.stringify({before,panned,after}));
  await button(p,'Fit').click();
  await paint(p);
  const fit=await zoomCoords(p);
  assert.equal(fit.x,0);assert.equal(fit.y,0);
  await button(p,'Pedigree').click();
  await p.locator('.ancestor-pedigree').waitFor();
  await assertSelected(p,511);
  await snap(p,'dense-pedigree');
  await button(p,'Ancestor list').click();
  await p.locator('.ancestor-matches b').first().waitFor();
  assert.equal(await p.locator('.ancestor-matches b').count(),40);
  await button(p,'Show more').click();
  assert.equal(await p.locator('.ancestor-matches b').count(),80);
  await p.keyboard.press('Escape');
  assert.deepEqual(calls,['TreeCanvas']);
  assert.deepEqual(errors,[]);
  await p.close();
  console.log('Eight generations, one chart tab stop, zoom, pan, Back, Fit and bounded ancestor list passed');
}
async function compact(br) {
  for(const [width,height] of [[320,568],[390,844],[844,390]]) {
    const {p,calls,errors}=await open(br,{width,height,viewer:true,problem:true});
    const dim=await dimensions(p);
    assert(dim.viewport[1]+130<height,'Chart off-screen');
    assert.equal(dim.document,width);
    assert.deepEqual(await visibility(p),[]);
    console.log('Viewport',width,dim.viewport);
    const options = button(p,'Chart options');
    assert.equal(await options.getAttribute('aria-description'),'Parent groups');
    if (width > height) {
      // The landscape tool rail has room for icons only.
      assert(await options.locator('svg').isVisible());
      assert((await options.boundingBox()).width >= 44);
    } else {
      assert.equal((await options.innerText()).trim(),'Parents');
      assert(await options.evaluate(el => el.scrollWidth <= el.clientWidth + 1));
    }
    await options.click();
    await p.locator('.ancestor-dialog[open]').waitFor();
    assert(await p.getByRole('heading',{name:'Parent groups'}).isVisible());
    assert(await p.locator('.fan-branch select').first().isVisible());
    assert.equal(await p.getByRole('radio',{name:'Citations'}).count(),0);
    await snap(p,'viewer-options-'+width);
    await p.keyboard.press('Escape');
    await p.locator('.ancestor-dialog').waitFor({state:'detached'});
    await button(p,'Ancestor list').tap();
    await p.locator('.ancestor-matches b').nth(1).tap();
    await assertSelected(p,3);
    await snap(p,'viewer-selected-'+width);
    await button(p,'Pedigree').click();
    await p.locator('.ancestor-pedigree').waitFor();
    await assertSelected(p,3);
    assert.deepEqual(await visibility(p),[]);
    await snap(p,'viewer-pedigree-'+width);
    await button(p,'Ancestor list').click();
    await snap(p,'viewer-list-'+width);
    await p.locator('.ancestor-matches b').first().click();
    await assertSelected(p,2);
    assert.deepEqual(calls,['TreeCanvas']);
    assert.deepEqual(errors,[]);
    await p.close();
  }
  console.log('Touch, guest boundaries, portrait and landscape passed');
}
async function main() {
  fs.mkdirSync(shots,{recursive:true});
  const br=await (process.env.WEBKIT?webkit.launch():chromium.launch(chromeOptions));
  const cases={features,visit,wheel,magnify,dense,compact,gallery,pinch,language,empty};
  try {
    const checks='features visit wheel magnify dense compact language empty'+(process.env.WEBKIT?'':' pinch');
    for(const test of (process.env.CHECKS||checks).split(' '))await cases[test](br);
  } finally { await br.close(); }
}
async function pinch(br) {
  const {p,calls,errors}=await open(br,{width:390,height:844});
  const cdp=await p.context().newCDPSession(p);
  const touch=(type,touchPoints)=>cdp.send('Input.dispatchTouchEvent',{type,touchPoints});
  for(const view of ['Fan','Pedigree']){
    if(view==='Pedigree') {await button(p,view).click();await p.locator('.ancestor-pedigree').waitFor();}
    const before=await zoomCoords(p);
    const bounds=await p.locator('.fan-viewport').boundingBox();
    const x=bounds.x+bounds.width/2, y=bounds.y+bounds.height/2;
    const points=radius=>[{x:x-radius,y:y-radius,id:1},{x:x+radius,y:y+radius,id:2}];
    await touch('touchStart',points(35));
    for(const r of [42,52,64,79,90,96])await touch('touchMove',points(r));
    await touch('touchEnd',[]); await paint(p);
    const after=await zoomCoords(p);
    console.log('Pinch',view,before,after);
    assert(after.w>before.w*1.8 || after.h>before.h*1.8, 'Pinch was interrupted');
    assert(Math.abs(after.x-(after.w-after.width)/2)<2 && Math.abs(after.y-(after.h-after.height)/2)<2,'Pinch lost the midpoint');
    assert.equal(await p.locator('.ancestor-node[aria-pressed=true]').count(),0);
    await touch('touchStart',[{x,y,id:3}]);
    for(const delta of [6,16,24,37,55])await touch('touchMove',[{x:x-delta,y,id:3}]);
    await touch('touchEnd',[]); await paint(p);
    const moved=await zoomCoords(p);
    console.log('Drag',view,moved);
    assert(moved.x>after.x+30,'Touch pan failed');
    assert.equal(await p.locator('.ancestor-node[aria-pressed=true]').count(),0);
    await button(p,'Fit').click();
    await paint(p);
    assert.equal((await zoomCoords(p)).x,0);
  }
  await cdp.detach();
  assert.deepEqual(calls,['TreeCanvas']);
  assert.deepEqual(errors,[]);
  await p.close();
}
async function language(br) {
  const {p,errors}=await open(br,{width:1280,height:820,problem:true,fr:true});
  await button(p,'Ouvrir le menu').click();
  await p.getByLabel('Apparence').selectOption('dark');
  await p.keyboard.press('Escape');
  assert.equal(await button(p,'Switch to English').count(),0);
  await button(p,'Options du graphique').waitFor();
  await snap(p,'dark-french');
  await p.setViewportSize({width:320,height:568});
  await paint(p);
  await button(p,'Options du graphique').click();
  await snap(p,'dark-french-options');
  await p.getByRole('radio',{name:'Sources citées'}).check();
  await button(p,'Terminé').click();
  await p.getByText('Certains cités').waitFor();
  await snap(p,'dark-french-small');
  console.log('French',await dimensions(p));
  await button(p,'Lignée').click();
  await p.locator('.ancestor-pedigree').waitFor();
  await snap(p,'dark-french-pedigree');
  await button(p,'Liste des ancêtres').click();
  await p.getByPlaceholder('Nom ou année de naissance').fill('Simon');
  await snap(p,'dark-french-list');
  await button(p,'Terminé').click();
  await p.setViewportSize({width:568,height:320});
  await paint(p);
  await snap(p,'dark-french-landscape');
  console.log('Narrow French landscape',await dimensions(p));
  assert.deepEqual(errors,[]);
  await p.close();
}
main().catch(e=>{console.error(e);process.exitCode=1});
