// Exercise real view changes, private search state and routes through multiple records.
const {chromium, webkit} = require('playwright');
const chromeOptions = process.env.HERITAGE_CHROMIUM === 'chrome' ? {channel:'chrome'} : {};
const assert = require('node:assert/strict');
const { mock, tree, persons, unions } = require('./check.cjs');
const root = 'https://heritage.invalid';
const button = (host, name) => host.getByRole('button', {name, exact: true});
const paint = p => p.evaluate(async () => { await document.fonts.ready; await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))); });
const query = {
  id: tree.id,
  persons: persons.map(({id}) => ({
    id, birthName: id === 'h' ? 'Bernier' : null, nickname: id === 'h' ? 'Gustave' : null,
    events: ['h','f'].includes(id) ? [{id:'e-'+id,type:'BIRTH',dateValue:id==='h'?'1930':'1960',
      place:id==='h'?'Montréal, Québec, Canada':'Toronto, ON, Canada',citations:id==='h'?[{id:'q'}]:[]}] : [],
  })),
  unions: unions.map(({id}) => ({id,events:[]})),
};
async function fullScreen(br, width, height, fallback=false) {
  const page=await br.newPage({viewport:{width,height},hasTouch:width<900,locale:'en-CA',
    colorScheme:width<400?'dark':'light',reducedMotion:'reduce'});
  page.setDefaultTimeout(6500);
  const errors=[];
  page.on('pageerror',error=>errors.push(error.message));
  await page.route('**/*',route=>{
    const req=route.request();
    if(req.url()===root+'/graphql' && req.postDataJSON().operationName==='TreeResearch')
      return route.fulfill({json:{data:{tree:query}}});
    return mock(route,errors,fallback);
  });
  // Exercise the full-tab path with a rejected native request, as on a
  // browser that exposes the API but cannot complete the transition.
  if(fallback) await page.addInitScript(()=>{
    Element.prototype.requestFullscreen=async()=>{throw new DOMException('Unavailable','NotAllowedError');};
  });
  const hit=locator=>width<900?locator.tap():locator.click();
  const click=name=>hit(button(page,name));
  const stage=page.locator('.family-stage');
  const header=page.locator('.family-header');
  const drawer=page.locator('.family-drawer');
  const expanded=page.locator('.family-browser[data-fullscreen]');
  const compact=page.locator('.family-view-select select');
  const switchTo=async name=>{
    if(await compact.isVisible()) await compact.selectOption({label:name});
    else await click(name);
    await page.locator('.family-browser[data-fullscreen][data-view="'+name.toLowerCase()+'"]').waitFor();
    await paint(page);
  };
  const assertLayout=async()=>{
    await paint(page);
    assert(!await header.isVisible());
    assert(await page.locator('.family-screen').evaluate(el=>{
      const r=el.getBoundingClientRect(),stage=document.querySelector('.family-stage').getBoundingClientRect();
      return r.width>=44 && r.height>=44 && r.left>=0 && r.right<=innerWidth &&
        el.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2)) &&
        stage.width===innerWidth && Math.abs(stage.bottom-innerHeight)<=1 &&
        document.documentElement.scrollWidth===innerWidth;
    }),'Full screen boundaries or exit target at '+width);
  };
  await page.goto(root+'/trees/sample');
  await page.locator('.family-close').waitFor();
  const before=await stage.boundingBox();
  await click('Full screen');
  await expanded.waitFor();
  if(!fallback && await page.evaluate(()=>document.fullscreenEnabled))
    await page.waitForFunction(()=>document.fullscreenElement===document.documentElement);
  else assert(!await page.evaluate(()=>!!document.fullscreenElement));
  await assertLayout();
  assert((await stage.boundingBox()).height>before.height+50);
  await switchTo('Tree');
  const card=page.locator('[data-person-id][aria-current]');
  const original=await card.boundingBox();
  await click('Zoom in');
  await page.waitForFunction(w=>document.querySelector('[data-person-id][aria-current]').getBoundingClientRect().width>w,original.width);
  await paint(page);
  const zoomed=await card.boundingBox();
  await click('Exit full screen');
  await header.waitFor();
  await page.waitForFunction(()=>!document.fullscreenElement);
  await paint(page);
  assert(Math.abs((await card.boundingBox()).width-zoomed.width)<2,'Exit lost tree zoom');
  await click('Full screen');
  await expanded.waitFor();
  await paint(page);
  const restored=await card.boundingBox();
  for(const key of ['x','y','width']) assert(Math.abs(restored[key]-zoomed[key])<2,'Full screen lost '+key);
  await switchTo('Family');
  await hit(page.locator('.family-cards button:not([aria-current])').first());
  await page.locator('.family-current[data-preview]').waitFor();
  await switchTo('Pedigree');
  await switchTo('Fan');
  if(width<600) {
    // The automated Chromium window cannot resize while native full screen
    // is active. Rotate between native sessions and keep rotating in place
    // for the full-tab fallback.
    const native=await page.evaluate(()=>!!document.fullscreenElement);
    if(native) {
      await click('Exit full screen');
      await header.waitFor();
      await page.waitForFunction(()=>!document.fullscreenElement);
    }
    await page.setViewportSize({width:height,height:width});
    if(native) {
      await click('Full screen');
      await expanded.waitFor();
      await page.waitForFunction(()=>document.fullscreenElement===document.documentElement);
    }
    await assertLayout();
  }
  await click('Tree menu');
  await click('Tree guide');
  const guide=page.getByRole('dialog',{name:'Tree guide'});
  await guide.waitFor();
  assert.equal(await page.locator('dialog[open]').count(),1);
  await hit(guide.getByText('Switch views and zoom',{exact:true}));
  await guide.locator('details[open]').waitFor();
  assert.equal(await guide.getByText('Add a relative',{exact:true}).count(),fallback?0:1);
  await paint(page);
  assert(await guide.evaluate(el=>{
    const r=el.getBoundingClientRect(), body=el.querySelector('section');
    return r.top>=0&&r.bottom<=innerHeight+1&&r.left>=0&&r.right<=innerWidth+1&&body.scrollWidth<=body.clientWidth;
  }),'Tree guide must fit the screen');
  await page.goBack();
  await guide.waitFor({state:'detached'});
  await expanded.waitFor();
  await page.locator('.family-current[data-preview]').waitFor();
  assert.equal(await page.locator('dialog[open]').count(),0);
  await click('Profile');
  await drawer.waitFor();
  await assertLayout();
  await page.goBack();
  await drawer.waitFor({state:'detached'});
  await click('Find person');
  await page.locator('.people-search[open]').waitFor();
  await page.goBack();
  await page.locator('.people-search[open]').waitFor({state:'detached'});
  if(fallback) {
    assert.equal(await compact.locator('option[value="places"]').count(),0);
    assert.equal(await button(page,'Places').count(),0);
  } else {
    await switchTo('Places');
    await page.locator('.atlas').waitFor();
    await page.goBack();
    await page.locator('.fan-viewport').waitFor();
  }
  await assertLayout();
  await page.keyboard.press('Escape');
  await header.waitFor();
  assert(await page.locator('.fan-viewport').isVisible());
  assert(await page.locator('.family-current[data-preview]').isVisible());
  if(width<600)await page.setViewportSize({width,height});
  await click('Full screen');
  await expanded.waitFor();
  await hit(page.locator('.family-crumb a'));
  await page.locator('.tree-tile').first().waitFor();
  await page.waitForFunction(()=>!document.fullscreenElement);
  assert(await header.isVisible());
  assert.deepEqual(errors,[]);
  await page.close();
  console.log(width,fallback?'viewer denied-native fallback':'owner full screen','view changes, zoom, exit, Escape and navigation passed');
}
async function controls(br) {
  const page=await br.newPage({viewport:{width:1280,height:760},locale:'en-CA',reducedMotion:'reduce'});
  page.setDefaultTimeout(5000);
  const errors=[];
  let switched=false;
  await page.route('**/*', route => mock(route,errors,switched));
  await page.goto(root+'/trees');
  const enter=async()=>{
    await page.locator('.tree-tile a').first().click();
    await page.locator('.family-close').waitFor();
  };
  await enter();
  const drawer=page.locator('.family-drawer');
  await button(page,'Profile').click();
  await button(drawer,'Center here').click();
  await drawer.waitFor({state:'detached'});
  await page.goBack();
  await page.locator('.tree-tile').first().waitFor();
  await enter();
  await button(page,'Profile').click();
  await button(drawer,'Edit').click();
  const editor=page.locator('.person-editor');
  await page.locator('.profile-page[inert]').waitFor();
  await editor.locator('input:visible').first().waitFor();
  for(const [width,height] of [[320,568],[820,385],[1280,760]]){
    await page.setViewportSize({width,height});
    await editor.focus();
    for(const key of [...Array(13).fill('Tab'),...Array(13).fill('Shift+Tab')]){
      await page.keyboard.press(key);
      await paint(page);
      const box=await editor.evaluate(host=>{
        const el=document.activeElement, rect=el.getBoundingClientRect();
        const header=host.querySelector(':scope > .family-row');
        const hit=document.elementFromPoint(rect.x+rect.width/2,rect.y+rect.height/2);
        return {visible:host.contains(el)&&el.contains(hit)&&
          (header.contains(el)||rect.top>=header.getBoundingClientRect().bottom-1),
          element:el.getAttribute('aria-label')||el.tagName};
      });
      assert(box.visible,'Covered keyboard focus '+width+' '+key+' '+box.element);
    }
  }
  await button(editor,'Close').click();
  await editor.waitFor({state:'detached'});
  await page.locator('.profile-page:not([inert]) .profile-return').click();
  await drawer.waitFor({state:'detached'});
  for(const [width,height] of [[340,320],[390,320],[568,320],[570,320],[640,360],[844,390]]){
    await page.setViewportSize({width,height});
    await paint(page);
    assert(await page.evaluate(()=>{
      const back=document.querySelector('.family-crumb a'),r=back.getBoundingClientRect();
      const label=document.querySelector('.family-crumb .tree-identity').getBoundingClientRect();
      return document.documentElement.scrollWidth===innerWidth && r.width>=44 && label.width>55 &&
        back.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2)) &&
        label.right<=innerWidth && label.height>=14;
    }), 'Landscape return link or identity obscured at '+width);
  }
  // Simulate a persisted page restoration with a different principal. A
  // same-origin read must replace the owner view without using its old data.
  switched=true;
  await page.evaluate(()=>window.dispatchEvent(new PageTransitionEvent('pageshow',{persisted:true})));
  await page.locator('.tree-tile').first().waitFor();
  await enter();
  assert.equal(await button(page,'Places').count(),0);
  assert.match(await page.locator('.family-crumb .tree-identity').innerText(),/Read-only/);
  assert.deepEqual(errors,[]);
  await page.close();
  console.log('Sticky editor, reverse keyboard focus, landscape navigation, centered profile and simulated account switch passed');
}
async function exercise(br, width, height, viewer=false, failed=false) {
  const touch=width<900;
  const page=await br.newPage({viewport:{width,height},hasTouch:touch,locale:'en-CA',
    reducedMotion:'reduce',colorScheme:viewer?'dark':'light',serviceWorkers:'block'});
  const errors=[],calls=[],files=[];
  const hit=locator=>touch?locator.tap():locator.click();
  const click=name=>hit(button(page,name));
  const see=selector=>page.locator(selector).first().waitFor();
  const waitHead=async value=>{
    await page.locator('.person-heading strong').filter({hasText:value}).waitFor();
    await paint(page);
  };
  page.setDefaultTimeout(5000);
  page.on('pageerror',error=>errors.push(error.message));
  await page.route('**/*',async route=>{
    const req=route.request(),url=new URL(req.url());
    if(url.origin!==root){ errors.push('External request'); return route.abort(); }
    if(url.pathname.startsWith('/assets/'))files.push(url.pathname);
    if(failed && /\/Places-.*\.js$/.test(url.pathname))return route.abort();
    if(url.pathname==='/graphql'){
      const {operationName:op,variables}=req.postDataJSON();
      calls.push(op);
      if(op==='TreeResearch'){
        assert(!viewer);
        assert.deepEqual(variables,{id:tree.id});
        return route.fulfill({json:{data:{tree:query}}});
      }
    }
    return mock(route,errors,viewer);
  });
  await page.goto(root+'/trees');
  await hit(page.locator('.tree-tile a').first());
  await see('.family-close');
  if(failed) {
    await click('Places');
    await page.getByText(/Places couldn’t load/).waitFor();
    await click('Family');
    await see('.family-close');
    assert.deepEqual(errors,[]);
    await page.close();
    console.log('An unavailable optional bundle leaves the tree usable');
    return;
  }
  if(!viewer){
    await waitHead('Arlo Reed');
    const modal=page.locator('main dialog[open]');
    const dismiss=async name=>{
      await click(name);
      await modal.waitFor();
      await page.goBack();
      await modal.waitFor({state:'detached'});
      await waitHead('Arlo Reed');
      assert.equal(new URL(page.url()).pathname,'/trees/sample');
    };
    await dismiss('Find person');
    await dismiss('Tree menu');
    await page.goForward();
    await modal.waitFor();
    await page.keyboard.press('Escape');
    await modal.waitFor({state:'detached'});
    await hit(page.locator('.family-parents button').filter({hasText:'August'}));
    await waitHead('August Reed');
    await click('Fan');
    await see('.fan-viewport');
    await waitHead('August Reed');
    for(const name of ['Chart options','Ancestor list']){
      await click(name);
      await modal.waitFor();
      await page.goBack();
      await modal.waitFor({state:'detached'});
      await waitHead('August Reed');
      await see('.fan-viewport');
    }
    await click('Pedigree');
    await see('.ancestor-pedigree');
    await waitHead('August Reed');
    await click('Tree');
    await see('[data-person-id="f"][aria-pressed=true]');
    await click('Clear selection');
    await waitHead('Arlo Reed');
    await page.goBack();
    await see('.ancestor-pedigree');
    await waitHead('August Reed');
    await page.goBack();
    await see('.fan-viewport');
    await page.goBack();
    await see('.family-close');
    await page.goBack();
    await waitHead('Arlo Reed');
  }
  assert(!calls.includes('TreeResearch'));
  assert(!files.some(f=>/\.bin$|Places-/.test(f)));
  await click('Find person');
  const input=page.locator('.family-search input[type=search]');
  const rows=page.locator('.family-results .person-result');
  const drawer=page.locator('.family-drawer');
  await input.fill('august reed');
  await paint(page);
  assert.equal(await rows.count(),2);
  const results=(await rows.allInnerTexts()).join(' ');
  for(const info of ['1960','1930','Child of','Partner of'])assert(results.includes(info),info);
  await input.fill('emilie');
  await input.press('ArrowDown');
  assert(await rows.first().evaluate(r=>r===document.activeElement));
  await page.keyboard.press('Enter');
  await waitHead('Émilie Porter');
  if(touch)await click('Profile');
  await hit(button(touch?drawer:page,'Show connection'));
  await see('.connection');
  if(!viewer) {
    const names=await drawer.locator('.connection-person').allInnerTexts();
    assert.equal(names.length,3);
    assert(names[0].includes('Arlo') && names[1].includes('August') && names[2].includes('Émilie'));
    await hit(drawer.locator('.connection-link').first());
    await see('.record-timeline');
    await page.goBack();
    await see('.connection');
    await hit(page.locator('.connection-from'));
    await input.waitFor();
    await page.goBack();
    await input.waitFor({state:'detached'});
    await see('.connection');
  }
  const change=async name=>{
    await hit(page.locator('.connection-from'));
    await input.fill(name);
    await input.press('Enter');
    await page.locator('.people-search').waitFor({state:'detached'});
  };
  await change('Emery Alone');
  await drawer.getByText(/No recorded path/).waitFor();
  await change('Ira Reed');
  await see('.connection-person');
  assert.equal(await page.locator('.connection-person').count(),4);
  await hit(drawer.locator('.connection-person').nth(1));
  await see('.record-timeline');
  await page.goBack();
  await see('.connection-person');
  assert.match(await drawer.locator('.connection-from').innerText(),/Ira Reed/);
  await hit(button(drawer,'Close'));
  await drawer.waitFor({state:'detached'});
  await click('Find person');
  await page.getByText('Recent people',{exact:true}).waitFor();
  assert.equal(await rows.first().innerText().then(s=>s.includes('Arlo')),true);
  if(viewer){
    assert.equal(await page.locator('.search-advanced').count(),0);
    assert.equal(await button(page,'Places').count(),0);
    await page.keyboard.press('Escape');
  } else {
    await hit(page.locator('.search-advanced'));
    const where=page.getByLabel('Personal event place');
    await where.fill('montreal');
    await input.fill('gustave bernier');
    await paint(page);
    assert.equal(await rows.count(),1);
    assert.match(await rows.first().innerText(),/1930/);
    await input.fill('');
    await where.fill('');
    await page.getByLabel('Filter people').selectOption('uncited');
    await paint(page);
    assert.equal(await rows.count(),1);
    assert.match(await rows.first().innerText(),/1960/);
    await hit(rows.first());
    await waitHead('August Reed');
    await click('Places');
    // The full tree includes mapped events. On a phone the map opens first.
    await see('.atlas:not([aria-busy="true"]) .atlas-results[aria-busy="false"], .atlas-map');
    if (touch && await button(page,'List').isVisible()) await click('List');
    await see('.atlas-results');
    await click('Filters');
    await see('.atlas-dialog[open]');
    await page.goBack();
    await page.locator('.atlas-dialog[open]').waitFor({state:'detached'});
    await see('.atlas-results');
    await click('Family');
    await waitHead('August Reed');
  }
  assert.equal(calls.filter(c=>c==='TreeResearch').length,viewer?0:1);
  const state=await page.evaluate(()=>JSON.stringify([history.state,{...sessionStorage},{...localStorage},location.href]));
  assert(!/Gustave|Bernier|Porter|Montr.al|Brooks|Reed/i.test(state),'Sensitive data persisted');
  await page.reload();
  await see('.family-close');
  await click('Find person');
  assert.equal(await page.getByText('Recent people',{exact:true}).count(),0);
  await page.keyboard.press('Escape');
  assert.deepEqual(errors,[]);
  await page.close();
  console.log(width,viewer?'viewer':'owner','cross-view state, links, search, privacy and reload passed');
}
(async()=>{
  for (const [engine,width,height] of [[chromium,1320,830],[webkit,390,844],[chromium,320,568]]){
    const br=await engine.launch(engine===chromium?chromeOptions:{});
    try{
      await fullScreen(br,width,height);
      if(width===320) await fullScreen(br,width,height,true);
      await exercise(br,width,height);
      await exercise(br,width,height,true);
      if(width===1320){
        await exercise(br,width,height,false,true);
        await controls(br);
      }
    }finally{await br.close();}
  }
})().catch(e=>{console.error(e); process.exitCode=1;});
