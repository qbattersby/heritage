// Run with the built UI and synthetic responses only. No live host, API or account.
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const { chromium, webkit } = require('playwright');
const chromeOptions = process.env.HERITAGE_CHROMIUM === 'chrome' ? {channel:'chrome'} : {};
const dist = require('../preview/server.cjs').previewDist();
const shots = path.resolve(__dirname, '../../.build/browser-checks', path.basename(dist));
fs.mkdirSync(shots, {recursive:true});
const manifest=JSON.parse(fs.readFileSync(path.join(dist,'manifest.webmanifest'),'utf8'));
assert.equal(manifest.id,'/', 'preserve the installed identity');
assert.equal(manifest.start_url,'/trees', 'Heritage shortcut must open the tree library');
assert.equal(manifest.name,'Heritage');
assert.equal(manifest.short_name,'Heritage');
const card=fs.readFileSync(path.join(dist,'og-image.svg'),'utf8');
assert.match(card, /viewBox="0 0 1200 630"/);
assert.match(card, /<title>Heritage<\/title>/);
assert.match(fs.readFileSync(path.join(dist,'index.html'),'utf8'), /<title>Heritage<\/title>/);
assert.deepEqual(manifest.icons.map(({src,sizes,purpose})=>[src,sizes,purpose]),[
  ['/favicon.svg','any','any'],['/icon-192.png','192x192','any'],
  ['/icon-512.png','512x512','any'],['/icon-512.png','512x512','maskable'],
]);
// The OS can request these paths directly, including PNGs absent from the page's link elements.
const installedIcons = {
  "apple-touch-icon.png": "797371bf0ac2f24992b10aae571f5d040fe7d6cab73b0582acfba3f24f76274e",
  "favicon-16.png": "093698245fd8346ad92754c46ba983da9494065aa1aad1fecc32dc40056a2d50",
  "favicon-32.png": "0bb961eae079c2598b8f547e743fa66cb25ec8c2f8a04513230918ed600b9c0b",
  "icon-192.png": "e9be11dc42837e0bfe24e2388706f7d4f79618c6e9d3b3558d3e9c32b63b458e",
  "icon-512.png": "b75da44d011c7519125d3a3154d914a32b79932ef9928ed7e2a4f7abacdd2c34"
};
for(const [file,sha] of Object.entries(installedIcons)) {
  const data=fs.readFileSync(path.join(dist,file));
  const width=file.startsWith('apple-')?180:Number(file.match(/-(\d+)\./)[1]);
  assert.equal(data.readUInt32BE(16),width,file);
  assert.equal(data.readUInt32BE(20),width,file);
  assert.equal(require('node:crypto').createHash('sha256').update(data).digest('hex'),sha,file);
}
for (const asset of fs.readdirSync(path.join(dist,'assets')).filter(file=>file.endsWith('.js'))) {
  assert(!fs.readFileSync(path.join(dist,'assets',asset),'utf8').includes('data.geopf.fr'), 'unexpected geocoder');
}
const person = (id, firstName, lastName, sex, year, photoMediaId = null) => ({
  __typename:'Person', id, firstName, lastName, sex, photoMediaId, birthDate:String(year), deceased:false,
});
const persons = [
  person('a','Arlo','Reed','MALE',1982,'missing'),
  person('b','Noa','Brooks','FEMALE',1984,'image'),
  person('c','Ira','Reed','MALE',2011,'image'),
  person('d','Aya','Reed','FEMALE',2014),
  person('e','Billie','Reed','NON_BINARY',2017),
  person('f','August','Reed','MALE',1960,'image'),
  person('g','Diana','Willow','FEMALE',1962,'image'),
  person('h','August','Reed','MALE',1930),
  person('i','Émilie','Porter','FEMALE',1931),
  person('j','Julia','Willow-Hawthorne','FEMALE',1990,'image'),
  person('k','Frank','Willow','MALE',1930),
  person('l','Elle','Quarry','FEMALE',1933),
  person('m','Jan','Hawthorne-Jones','FEMALE',1961),
  person('n','Emery','Alone','FEMALE',2001),
];
const unions = [
  ['children',['a','b'],['c','d','e']],
  ['parents',['f','g'],['a','j']],
  ['ancestors',['h','i'],['f']],
  ['other',['k','l'],['g']],
  ['alternate',['m'],['f']],
].map(([id,partners,children]) => ({
  __typename:'Union', id, type:'MARRIAGE',dissolved:false,date:null,
  partners:partners.map(id=>({id,__typename:'Person'})),
  children:children.map(id=>({__typename:'ChildInUnion',person:{id,__typename:'Person'}})),
}));
const tree = {__typename:'Tree',id:'sample',name:'Meadow Family',mySelfPersonId:'a',persons,unions,sources:[
  {__typename:'Source',id:'s',title:'Example town register',author:'County archives',publication:'Test edition',repository:'Archive',notes:null},
]};
const mock = async (route, errors, viewer = false) => {
  const req = route.request(), url = new URL(req.url());
  if (url.host === 'heritage.invalid') {
    if (url.pathname === '/api/trees/sample/sources/usage') return route.fulfill({ json: [] });
    if (url.pathname === '/api/auth/status') return route.fulfill({json:{setupRequired:false,passkeysEnabled:false}});
    if (url.pathname === '/api/auth/me')
      return route.fulfill({json:{id:'t',role:viewer?'MEMBER':'ADMIN',...(viewer && {treeRoles:{sample:'VIEWER'}}),email:'tester@example.invalid',displayName:'Tester'}});
    if (url.pathname === '/api/media/missing/file') return route.fulfill({status:404});
    if (url.pathname === '/api/media/image/file') return route.fulfill({contentType:'image/svg+xml',body:'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 80 80"><rect width="80" height="80" fill="#cbe4df"/><g fill="#44736a"><circle cx="40" cy="32" r="16"/><circle cx="40" cy="81" r="31"/></g></svg>'});
    if (url.pathname === '/graphql') {
      const {operationName,variables} = req.postDataJSON();
      if (operationName === 'Trees') return route.fulfill({json:{data:{trees:[{
        ...tree,createdAt:'2021-06-04T12:00:00Z',icon:null,color:null,description:'A synthetic collection for layout review.',
      }]}}});
      if (operationName === 'TreeCanvas' || operationName === 'TreeSources')
        return route.fulfill({json:{data:{tree:viewer?{...tree,mySelfPersonId:null}:tree}}});
      if (operationName === 'UnionDetail') return route.fulfill({json:{data:{union:{
        __typename:'Union',id:variables.id,treeId:tree.id,type:'MARRIAGE',notes:'Fictional union notes',
        partners:persons.slice(0,2),children:[],events:[],
      }}}});
      if (operationName === 'PersonDetail') {
        const p = persons.find(p=>p.id === variables.id);
        const families=viewer ? [{__typename:'Union',id:'children',type:'MARRIAGE',notes:null,partners:persons.slice(0,2),children:[],events:[]}] : [];
        return route.fulfill({json:{data:{person:{...p,treeId:tree.id,birthName:null,namePrefix:null,nameSuffix:null,nickname:null,notes:'Fictional profile',address:null,email:null,phone:null,events:[],media:[],unions:families,parentUnions:[]}}}});
      }
    }
    if (['/','/account','/trees','/trees/sample'].includes(url.pathname))
      return route.fulfill({path:path.join(dist,'index.html'),headers:{
        'content-security-policy':"default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:",
      }});
    const file=path.resolve(dist,'.'+url.pathname);
    if (file.startsWith(dist+path.sep) && fs.existsSync(file) && fs.statSync(file).isFile()) return route.fulfill({path:file});
    if (url.pathname === '/favicon.ico') return route.fulfill({status:404});
  }
  errors.push(req.method()+' '+url.pathname);
  return route.abort();
};

async function portraits(page) {
  const width=page.viewportSize().width;
  for (const [kind,count] of Object.entries({parents:2,partners:1,children:1,relatives:1})) {
    const images=page.locator('.family-'+kind+' .family-avatar img');
    assert.equal(await images.count(),count,kind+' at '+width);
    for (const image of await images.all()) {
      await image.scrollIntoViewIfNeeded();
      await image.evaluate(img=>img.decode());
      assert(await image.evaluate(img=>{
        const box=img.getBoundingClientRect();
        const card=img.closest('button');
        const target=document.elementFromPoint(box.x+box.width/2,box.y+box.height/2);
        // Hover gently scales the photo within a fixed square frame. The two
        // transformed axes can differ by a fraction of a device pixel.
        return img.naturalWidth>0 && box.width>=32 && img.offsetHeight===img.offsetWidth &&
          Math.abs(box.height-box.width)<.01 &&
          getComputedStyle(img).objectFit==='cover' && card.contains(target) &&
          card.clientHeight>=44 && card.scrollWidth<=card.clientWidth;
      }),kind+' photo must be visible and tappable at '+width);
    }
  }
  assert(await page.locator('.family-close').evaluate(el=>el.scrollWidth<=el.clientWidth &&
    [...el.querySelectorAll('.family-cards button')].every(button=>button.scrollWidth<=button.clientWidth)),
    'Family cards must reflow at '+width);
  await page.locator('.family-close').evaluate(el=>el.scrollTo(0,0));
}

async function checkFooter(page) {
  const footer = page.locator('footer');
  const site = 'https://tools.battersby.ca/heritage/';
  const links = footer.locator('a');
  assert.deepEqual(await links.allTextContents(),['Heritage','Documentation','Source code']);
  assert.deepEqual(await links.evaluateAll(items => items.map(a => a.getAttribute('href'))),
    [site, site + 'docs/', '/heritage-source.tar.gz']);
  const heritage = footer.getByRole('link',{name:'Heritage',exact:true});
  const documentation = footer.getByRole('link',{name:'Documentation',exact:true});
  const source = footer.getByRole('link',{name:'Source code',exact:true});
  assert.equal(await footer.getByRole('navigation',{name:'Heritage resources'}).count(),1);
  for (const link of [heritage, documentation]) {
    assert.equal(await link.getAttribute('target'),'_blank');
    assert.equal(await link.getAttribute('rel'),'noopener noreferrer');
    assert.equal(await link.getAttribute('referrerpolicy'),'no-referrer');
    assert.equal(await link.getAttribute('aria-description'),'Opens in a new tab');
    assert.equal(await link.getAttribute('download'),null);
  }
  assert.equal(await source.getAttribute('href'),'/heritage-source.tar.gz');
  assert.notEqual(await source.getAttribute('download'),null);
  assert.equal(await source.getAttribute('target'),null);
  assert(await source.evaluate(link => {
    const box=link.getBoundingClientRect();
    return box.height>0 && box.left>=0 && box.right<=innerWidth &&
      box.top>=document.querySelector('main').getBoundingClientRect().bottom;
  }), 'The source link should sit below the library and fit the screen');
}

async function treeAccount(page, fr=false, follow=false) {
  const menu=page.locator('.family-account');
  const open=page.getByRole('button',{name:fr?'Ouvrir le menu':'Open menu',exact:true});
  assert(await page.evaluate(()=>document.documentElement.scrollHeight===innerHeight),
    'The chart should have no second page of footer content');
  await open.press('Enter');
  const link=menu.getByRole('link',{name:fr?'Compte':'Account',exact:true});
  assert.equal(await link.getAttribute('href'),'/account');
  assert.equal(await link.getAttribute('target'),null);
  assert.equal(await menu.getByRole('button',{name:fr?'Déconnexion':'Sign out',exact:true}).count(),1);
  await link.focus();
  assert(await link.evaluate(el=>{
    const r=el.getBoundingClientRect();
    return r.height>=44 && r.left>=0 && r.bottom<=innerHeight && el.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2));
  }));
  if (follow) await link.press('Enter');
  else {await page.keyboard.press('Escape');await menu.waitFor({state:'hidden'});}
}

async function libraryEdges(page, mode, width, height) {
  const sizes = width <= 700 ? [[320,10],[390,16],[700,21.875]] : [[701,21.90625],[1024,32],[1440,40],[2560,600]];
  for (const name of ['dark','light']) {
    await mode.selectOption(name);
    await page.waitForFunction(dark => document.documentElement.classList.contains('dark')===dark,name==='dark');
    for (const [w,inset] of sizes) {
      await page.setViewportSize({width:w,height});
      await page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))));
      const edges=await page.evaluate(()=>{
        const rect=selector=>document.querySelector(selector).getBoundingClientRect();
        const cards=rect('.tree-collection');
        return [cards.left,innerWidth-cards.right,rect('.family-brand').left,innerWidth-rect('.family-header nav').right];
      });
      assert(edges.every(x=>Math.abs(x-inset)<0.6),'Library and header edges at '+w+' '+name+' '+edges);
      if (w===320) {
        const menu=page.getByRole('button',{name:'Open menu',exact:true});
        await menu.tap();
        const box=page.getByRole('dialog',{name:'Heritage',exact:true});
        await box.waitFor();
        assert.equal(await box.getByRole('link',{name:'Family trees'}).getAttribute('href'),'/trees');
        assert.equal(await box.getByRole('link',{name:'Account'}).getAttribute('href'),'/account');
        assert(await box.evaluate(el=>el.scrollWidth<=el.clientWidth && el.getBoundingClientRect().right<=innerWidth));
        await box.getByRole('button',{name:'Close',exact:true}).tap();
        await box.waitFor({state:'hidden'});
      }
    }
  }
  await page.setViewportSize({width,height});
}

async function libraryGuide(page,label,viewer) {
  const open=page.getByRole('button',{name:'Tree guide',exact:true});
  await open.focus();
  await page.keyboard.press('Enter');
  const guide=page.getByRole('dialog',{name:'Tree guide',exact:true});
  await guide.waitFor();
  assert.equal(await page.locator('dialog[open]').count(),1);
  const headings=guide.locator('summary');
  assert.equal(await guide.locator('details[open]').count(),0);
  assert(await guide.locator('.guide-topics').evaluate(el=>el.scrollWidth<=el.clientWidth));
  assert.equal(await guide.getByText('Add a relative',{exact:true}).count(),viewer?0:1);
  if(viewer) {
    assert.doesNotMatch(await guide.textContent(),/Quick relatives|Add a person|Add a source|Retry save|Places|Manage trees and access/);
    assert.match(await guide.innerText(),/read-only access/);
  } else {
    assert.match(await guide.textContent(),/Quick relatives/);
    assert.match(await guide.textContent(),/Add an existing person/);
    assert.match(await guide.textContent(),/Changes saved/);
    assert.match(await guide.textContent(),/Save relationship/);
    assert.match(await guide.textContent(),/Manage trees and access/);
  }
  const checkTopic=async topic=>{
    await page.waitForFunction(()=>document.querySelector('.guide-topics details[open]'));
    await page.evaluate(()=>new Promise(ok=>requestAnimationFrame(()=>requestAnimationFrame(ok))));
    assert.equal(await guide.locator('details[open]').count(),1);
    assert(await topic.evaluate(el=>{
      const body=el.closest('section'), r=el.getBoundingClientRect(), b=body.getBoundingClientRect();
      return el.parentElement.open && r.y>=b.y-1 && r.bottom<=b.bottom+1 && body.scrollWidth<=body.clientWidth+1;
    }),'Guide topic was clipped at '+label+' '+await topic.innerText());
  };
  await headings.first().press('Enter');
  await checkTopic(headings.first());
  await page.screenshot({path:path.join(shots,label+(viewer?'-reader':'')+'-guide.png'),animations:'disabled'});
  for (const topic of (await headings.all()).slice(1)) {
    await topic.click();
    await checkTopic(topic);
    if(!viewer && (await topic.innerText()).trim()==='Add a relative')
      await page.screenshot({path:path.join(shots,label+'-add-relative.png'),animations:'disabled'});
  }
  await page.keyboard.press('Escape');
  await guide.waitFor({state:'detached'});
  await page.waitForFunction(()=>document.activeElement?.classList.contains('guide-open'));
  await page.goForward();
  await guide.waitFor();
  await page.goBack();
  await guide.waitFor({state:'detached'});
  assert.equal(new URL(page.url()).pathname,'/trees');
}

async function run(browser, label, width, height, colorScheme) {
  const page = await browser.newPage({viewport:{width,height},colorScheme,locale:'en-CA',hasTouch:width<=700});
  page.setDefaultTimeout(4000);
  const errors=[];
  page.on('pageerror',err=>errors.push(err.message));
  await page.route('**/*',route=>mock(route,errors));
  await page.addInitScript(()=>localStorage.setItem('heritage-collapsed-sample','["children"]'));
  const btn=(name,root=page)=>root.getByRole('button',{name,exact:true});
  const navigate=async name=>{
    await btn(name).click();
  };
  const current=(s)=>page.locator('.family-current strong').getByText(s,{exact:true}).waitFor();
  const shot=async name=>{
    assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth), 'viewport overflow at '+name);
    for (const area of await page.locator('.family-stage,.family-close,.family-current,.family-heading,.family-drawer,dialog[open],.tree-tile').all()) {
      assert(await area.evaluate(el=>el.scrollWidth<=el.clientWidth), 'overflow at '+label+' '+name+' '+await area.getAttribute('class'));
    }
    await page.screenshot({path:path.join(shots,label+'-'+name+'.png'),animations:'disabled'});
  };
  const find=async (q)=>{
    await btn('Find person').click();
    const input=page.getByRole('searchbox');
    await input.fill(q);
    await input.press('Enter');
    await page.locator('dialog[open]').waitFor({state:'detached'});
    assert.equal(await page.locator('aside').count(),0,'Search should only center the person');
  };
  await page.goto('https://heritage.invalid/trees');
  await page.locator('.tree-tile a').waitFor();
  const mode={
    async access(action) {
      await btn('Open menu').click();
      const control=page.getByLabel('Appearance');
      const result=await action(control);
      await btn('Close',page.locator('.family-account')).click();
      return result;
    },
    selectOption(name) { return this.access(el=>el.selectOption(name)); },
    inputValue() { return this.access(el=>el.inputValue()); },
  };
  const dark=()=>page.evaluate(()=>document.documentElement.classList.contains('dark'));
  const mark=page.locator('.family-brand img');
  await page.waitForFunction(()=>document.querySelector('.family-brand img')?.naturalWidth>0);
  const checkMark=async mode=>{
    const original=fs.readFileSync(path.join(dist,'favicon.svg'),'utf8');
    await mark.evaluate(img=>img.decode());
    const svg=decodeURIComponent((await mark.getAttribute('src')).split(',')[1]);
    assert.equal(svg,original.replace('<svg ',`<svg class="${mode}" `));
    await page.waitForFunction(() =>
      document.querySelector('link[rel="icon"]').href === document.querySelector('.family-brand img').src);
    assert.equal((await mark.boundingBox()).width,width<=700?32:36);
  };
  await checkMark('light');
  assert.equal(await page.locator('link[rel="apple-touch-icon"][sizes="180x180"][type="image/png"]').getAttribute('href'),'/apple-touch-icon.png');
  assert.equal(await page.locator('link[rel="manifest"]').getAttribute('crossorigin'),'use-credentials');
  const nightLinks=async()=>{
    await checkMark('dark');
    await page.locator('.family-menu').evaluate(el=>Promise.allSettled(el.getAnimations().map(animation=>animation.finished)));
    for(const selector of ['.family-brand','.family-menu','.family-crumb h1']) {
      const colors=await page.locator(selector).evaluateAll(links=>links.map(link=>getComputedStyle(link).color));
      assert(colors.length && colors.every(color=>color===(selector.includes('menu')?'rgb(182, 211, 252)':'rgb(247, 243, 237)')),selector+' in dark mode');
    }
  };
  assert.equal(await mode.inputValue(),'light');
  assert.equal(await dark(),false);
  await libraryEdges(page,mode,width,height);
  await shot('trees');
  await libraryGuide(page,label,false);
  await btn('Edit tree').click();
  await page.locator('.ant-modal input').first().waitFor();
  await page.waitForFunction(()=>{
    const el=document.querySelector('.ant-modal');
    return el && getComputedStyle(el).opacity==='1' && !el.className.includes('zoom-');
  });
  await shot('edit-tree');
  await btn('Cancel').click();
  await page.locator('.ant-modal').waitFor({state:'hidden'});
  await checkFooter(page);
  await page.locator('.tree-tile a').click();
  await current('Arlo Reed');
  assert(!/Meadow|Arlo|Reed/.test(await page.title()));
  assert.equal(await page.locator('.family-crumb a').getAttribute('href'),'/trees');
  assert.equal(await page.locator('.family-brand').getAttribute('href'),'/trees');
  if(width>700){
    await page.setViewportSize({width:2560,height:1140});
    await page.waitForFunction(()=>document.querySelector('.family-stage').clientWidth>1700);
    await page.setViewportSize({width,height});
  }
  await treeAccount(page);
  const group=page.locator('.family-unit :is(.family-partners,.family-children) .family-cards');
  assert.equal(await group.nth(0).locator('button').count(),2);
  assert.equal(await group.nth(1).locator('button').count(),3);
  assert((await group.nth(0).boundingBox()).y < (await group.nth(1).boundingBox()).y);
  await page.locator('[aria-current] .family-avatar').getByText('AR',{exact:true}).waitFor();
  // Exercise both sides of the compact layout boundaries in both browser engines.
  if (label!=='narrow') {
    for (const w of [320,370,371,390,700,701]) {
      await page.setViewportSize({width:w,height:w<=370?640:809});
      await portraits(page);
      if (w===370 || w===701) await shot('portraits-'+w);
    }
    await page.setViewportSize({width,height});
  }
  await portraits(page);
  await shot('family');
  assert(await page.locator('.family-wires path').first().getAttribute('d'));
  await mode.selectOption('system');
  assert.equal(await dark(),colorScheme==='dark');
  await page.emulateMedia({colorScheme:'dark'});
  await page.waitForSelector('html.dark');
  await nightLinks();
  await mode.selectOption('dark');
  await page.emulateMedia({colorScheme:'light'});
  assert.equal(await dark(),true);
  await shot('night');
  await nightLinks();
  await page.reload();
  await current('Arlo Reed');
  assert.equal(await dark(),true);
  assert.equal(await mode.inputValue(),'dark');
  await mode.selectOption('light');
  await checkMark('light');
  if(width<=700) {
    await btn('Open menu').click();
    await page.locator('.family-header dialog').getByRole('link',{name:'Family trees'}).waitFor();
    await page.keyboard.press('Escape');
  }
  await btn('Tree menu').click();
  await shot('tools');
  assert.equal(await page.getByRole('link',{name:'Source code'}).getAttribute('href'),'/heritage-source.tar.gz');
  assert.equal(await page.locator('a[href$="/gedcom"]').count(),1);
  assert.equal(await btn('Members').count(),1);
  await btn('Close').click();
  await group.nth(0).getByRole('button',{name:/Noa Brooks/}).press('Enter');
  await current('Noa Brooks');
  await btn('Center').press('Enter');
  await page.waitForSelector('.family-current .family-primary:focus');
  await page.keyboard.press('Enter');
  await page.locator('aside .record-profile').waitFor();
  assert.equal(await page.locator('aside input').count(),0);
  await btn('Edit').click();
  const editor=page.locator('aside.person-editor');
  const reader=page.locator('aside.profile-page:not([inert])');
  await editor.locator('input:not([type=file])').first().waitFor();
  await editor.locator('button[aria-label] img').evaluate(img=>img.decode());
  await btn('Close',editor).focus();
  await page.keyboard.press('Shift+Tab');
  assert(await editor.evaluate(el=>el.contains(document.activeElement)));
  await page.keyboard.press('Escape');
  await reader.locator('.record-edit:focus').waitFor();
  assert.equal(await reader.locator('.profile-name').innerText(),'Noa Brooks');
  await page.keyboard.press('Escape');
  await page.waitForSelector('.family-current .family-primary:focus');
  await navigate('Back');
  await current('Arlo Reed');
  await group.nth(0).getByText('Noa Brooks').click();
  await btn('Center').click();
  await navigate('Me');
  await navigate('Back');
  await current('Noa Brooks');
  await navigate('Back');
  await current('Arlo Reed');
  await btn('Fan').click();
  await current('Arlo Reed');
  const chart=page.locator('.fan-viewport');
  await chart.locator('svg g[role=button] text').first().waitFor();
  assert((await chart.locator('svg').boundingBox()).height>100);
  assert.equal(await page.locator('.fan-controls select').inputValue(), width < 650 ? '2':'4');
  await shot('fan');
  await btn('Chart options').click();
  await page.locator('.fan-branch select').selectOption('alternate');
  await btn('Done').click();
  await btn('Jan Hawthorne-Jones 1961', chart).waitFor();
  await btn('Chart options').click();
  await page.locator('.fan-branch select').selectOption('ancestors');
  await btn('Done').click();
  await btn('August Reed 1960',chart).press('Space');
  await page.locator('.fan-preview').getByText('August Reed 1960',{exact:true}).waitFor();
  await btn('Center').click();
  await current('August Reed');
  await navigate('Back');
  await current('Arlo Reed');
  await btn('Zoom in').click();
  await btn('Zoom in').click();
  assert(await chart.evaluate(el=>el.scrollHeight>el.clientHeight || el.scrollWidth>el.clientWidth));
  const rect=await chart.boundingBox();
  const coords=()=>chart.evaluate(el=>[el.scrollLeft,el.scrollTop]);
  const before=await coords();
  await page.mouse.move(rect.x+rect.width/2,rect.y+rect.height/2);
  await page.mouse.down();
  await page.mouse.move(rect.x+rect.width/2+45,rect.y+rect.height/2+45,{steps:4});
  await page.mouse.up();
  const panned=await coords();
  assert.notDeepEqual(panned,before);
  await btn('Family').click();
  await page.locator('.family-close').waitFor();
  await page.goBack();
  await chart.waitFor();
  await page.waitForFunction(pos=>{
    const el=document.querySelector('.fan-viewport');
    return el && el.dataset.zoom==='true' && Math.abs(pos[0]-el.scrollLeft)<2 && Math.abs(pos[1]-el.scrollTop)<2;
  },panned);
  await page.goForward();
  await page.locator('.family-close').waitFor();
  await page.goBack();
  await chart.waitFor();
  await btn('Fit').click();
  assert.deepEqual(await coords(),[0,0]);
  await page.locator('.fan-controls select').selectOption('8');
  await btn('Ancestor list').click();
  await page.locator('.fan-directory').getByText('Émilie Porter 1931').click();
  await current('Émilie Porter');
  assert.equal(await btn('Profile').count(),1);
  await btn('Center').click();
  await navigate('Me');
  await current('Arlo Reed');
  await btn('Family').click();
  await group.nth(1).getByText('Ira Reed').click();
  await current('Ira Reed');
  await btn('Center').click();
  await btn('Tree').click();
  const centered=async id=>page.waitForFunction(id=>{
    const card=document.querySelector('[data-person-id="'+id+'"]')?.getBoundingClientRect();
    const stage=document.querySelector('.family-stage').getBoundingClientRect();
    const rail=document.querySelector('[data-rail] .tree-toolbar')?.getBoundingClientRect();
    return card && Math.abs(card.x+card.width/2-((rail?.right??stage.left)+stage.right)/2)<2;
  },id);
  await centered('c');
  await page.locator('[data-person-id="c"] img').evaluate(img=>img.decode());
  await shot('tree');
  const toolbarFits=async()=>assert(await page.locator('.tree-toolbar').evaluate(el=>{
    const stage=document.querySelector('.family-stage').getBoundingClientRect();
    return [el,...el.querySelectorAll('button')].every(button=>{
      const r=button.getBoundingClientRect();
      return r.left>=stage.left && r.right<=stage.right && r.top>=stage.top && r.bottom<=stage.bottom;
    });
  }), 'Tree controls clipped at '+label);
  await toolbarFits();
  assert.equal(await page.evaluate(()=>localStorage.getItem('heritage-collapsed-sample')),'["children"]');
  const card=page.locator('[data-person-id="c"]');
  const pos=await card.boundingBox();
  await page.mouse.move(pos.x+30,pos.y+30);
  await page.mouse.down();
  await page.mouse.move(pos.x+66,pos.y+58,{steps:5});
  await page.mouse.up();
  assert(Math.abs((await card.boundingBox()).x-pos.x)>20);
  assert.equal(await page.locator('aside').count(),0);
  await page.mouse.wheel(0,-96);
  await page.waitForFunction(w=>document.querySelector('[data-person-id="c"]').getBoundingClientRect().width>w,pos.width);
  const zoomed=await card.boundingBox();
  await btn('Fan').click();
  await chart.waitFor();
  await page.goBack();
  await card.waitFor();
  const restored=await card.boundingBox();
  for(const prop of ['x','y','width']) assert(Math.abs(zoomed[prop]-restored[prop])<2,'Back lost '+prop);
  await btn('Center on person').click();
  await centered('c');
  if(label==='desktop') {
    const collapse=page.locator('[data-branch="0"]');
    await collapse.press('Enter');
    await page.waitForSelector('[data-branch="0"]:focus');
    assert.equal(await card.count(),0);
    assert.equal(await collapse.innerText(),'+3');
    await btn('Center on person').click();
    await centered('c');
    assert.equal(await page.evaluate(()=>localStorage.getItem('heritage-collapsed-sample')),'["children"]');
    await card.press('Enter');
    await page.locator('aside h2').getByText('Ira Reed').waitFor();
    await page.goBack();
    await page.locator('aside').waitFor({state:'detached'});
    await page.goForward();
    await page.locator('aside h2').getByText('Ira Reed').waitFor();
    await page.keyboard.press('Escape');
    await page.locator('aside').waitFor({state:'detached'});
  }
  await btn('Select (box)').click();
  await page.mouse.move(pos.x+12,pos.y+6);
  await page.mouse.down();
  await page.mouse.move(pos.x+pos.width-3,pos.y+pos.height-3,{steps:4});
  await page.mouse.up();
  await page.getByText('1 selected',{exact:true}).waitFor();
  assert.equal(await page.locator('.tree-toolbar').count(),0);
  await shot('selection');
  assert(await page.locator('.tree-selection').evaluate(el=>el.scrollWidth<=el.clientWidth &&
    el.querySelector('span').offsetHeight < 30 && el.getBoundingClientRect().height<=100));
  await btn('Deselect').click();
  await btn('Move the view').click();
  if (label==='narrow') {
    const touch=await page.context().newCDPSession(page);
    const touchAt=(type,points)=>touch.send('Input.dispatchTouchEvent',{type,touchPoints:points});
    const x=pos.x+pos.width/2,y=pos.y+pos.height/2;
    await touchAt('touchStart',[{x:x-55,y,id:1}]);
    await touchAt('touchMove',[{x:x-25,y,id:1}]);
    await page.waitForFunction(left=>document.querySelector('[data-person-id="c"]').getBoundingClientRect().x>left+20,pos.x);
    await touchAt('touchStart',[{x:x-25,y,id:1},{x:x+25,y,id:2}]);
    await touchAt('touchMove',[{x:x-38,y,id:1},{x:x+38,y,id:2}]);
    await touchAt('touchEnd',[]);
    await page.waitForFunction(w=>document.querySelector('[data-person-id="c"]').getBoundingClientRect().width>w*1.25,pos.width);
    assert.equal(await page.locator('aside').count(),0);
    const pinched=await card.boundingBox();
    await touchAt('touchStart',[{x,y,id:3}]);
    await touchAt('touchMove',[{x:x-40,y,id:3}]);
    await touchAt('touchEnd',[]);
    await page.waitForFunction(left=>document.querySelector('[data-person-id="c"]').getBoundingClientRect().x<left-32,pinched.x);
    assert.equal(await page.locator('aside').count(),0);
    await touch.detach();
  }
  await find('August 1930');
  await centered('h');
  await find('emilie');
  await centered('i');
  await btn('Fan').click();
  await current('Émilie Porter');
  await find('Alone');
  await page.getByText('No parents recorded').waitFor();
  await navigate('Me');
  await btn('Profile').first().click();
  await page.locator('aside h2').getByText('Arlo Reed').waitFor();
  await page.locator('aside .record-profile').waitFor();
  await shot('reader');
  await btn('Edit').click();
  await editor.locator('input:not([type=file])').first().waitFor();
  await editor.locator('button[aria-label] img').waitFor({state:'detached'});
  await shot('profile');
  await btn('Close',editor).click();
  await reader.locator('.record-edit:focus').waitFor();
  assert.equal(await reader.locator('.profile-name').innerText(),'Arlo Reed');
  await btn('Close',reader).click();
  await reader.waitFor({state:'detached'});
  await btn('Tree menu').click();
  await btn('Sources').click();
  await page.getByText('Example town register').waitFor();
  await shot('sources');
  await btn('Close').click();
  await btn('Tree menu').click();
  await btn('Add a person').click();
  await page.locator('aside summary').filter({hasText:'Contact'}).click();
  await page.locator('aside input[autocomplete=off][aria-label]').last().fill('Fictional testing address');
  await shot('add-person');
  await btn('Close').click();
  if(width<=700) {
    await page.setViewportSize({width:height,height:width});
    await btn('Tree').click();
    await shot('landscape');
    await toolbarFits();
    const tools=await page.locator('.tree-toolbar').boundingBox();
    assert(tools.y+tools.height<=width,'Tree toolbar should fit landscape screen');
    assert(await page.locator('.family-switch button').evaluateAll(buttons=>buttons.every(button=>button.getBoundingClientRect().height>=44 && button.scrollWidth<=button.clientWidth)),
      'Landscape view names must fit on a single line');
    await page.setViewportSize({width,height});
    await btn('Open menu').click();
    const menu=page.getByRole('dialog',{name:'Heritage', exact:true});
    await menu.getByRole('combobox',{name:'Language'}).selectOption('fr');
    await btn('Fermer',menu).click();
    await page.reload();
    await btn('Famille').click();
    await treeAccount(page,true);
    await shot('french');
  }
  await page.locator('.family-crumb a').click();
  await page.locator('.tree-tile a').waitFor();
  assert.equal(new URL(page.url()).pathname,'/trees');
  await page.goBack();
  await page.locator('.family-current strong').waitFor();
  assert.equal(new URL(page.url()).pathname,'/trees/sample');
  await page.locator('.family-brand').click();
  await page.locator('.tree-tile a').waitFor();
  assert.equal(new URL(page.url()).pathname,'/trees');
  assert.deepEqual(errors,[]);
  assert.equal(await page.evaluate(()=>Object.entries(localStorage).some(([k,v])=>/August|Emilie|Alone/i.test(k+v))),false);
  await page.close();
  console.log(label, 'Family, Fan, navigation, search, media and private access checks passed');
}

async function viewerTrial(browser,label,width,height) {
  const page=await browser.newPage({viewport:{width,height},colorScheme:'light',locale:'en-CA'});
  const errors=[];
  page.setDefaultTimeout(4500);
  page.on('pageerror',err=>errors.push(err.message));
  await page.route('**/*',route=>mock(route,errors,true));
  // Stop before React starts to verify the first paint under the tree CSP.
  await page.addInitScript(()=>localStorage.setItem('heritage-theme','dark'));
  let resume;
  const ready=new Promise(resolve=>{resume=resolve});
  await page.route('**/assets/index-*.js',async route=>{await ready; await route.fallback()});
  await page.goto('https://heritage.invalid/trees',{waitUntil:'commit'});
  await page.waitForFunction(()=>document.documentElement.dataset.preference==='dark');
  assert(await page.evaluate(()=>document.documentElement.classList.contains('dark')&&!document.getElementById('root')?.childElementCount));
  assert.equal(await page.locator('link[rel="icon"]').getAttribute('href'),'/favicon.svg');
  resume();
  const btn=name=>page.getByRole('button',{name,exact:true});
  await page.locator('.family-library .family-status').getByText('Read-only',{exact:true}).waitFor();
  assert.equal(await page.locator('.tree-actions, .family-library button:not(.guide-open)').count(),0);
  await libraryGuide(page,label,true);
  await checkFooter(page);
  await page.locator('.tree-tile a').click();
  await page.locator('.family-crumb').getByText('Read-only',{exact:true}).waitFor();
  await btn('Find person').click();
  await page.getByRole('searchbox').fill('Arlo 1982');
  await page.getByRole('searchbox').press('Enter');
  await page.locator('.family-current strong').getByText('Arlo Reed').waitFor();
  await page.locator('[aria-current] .family-avatar').getByText('AR',{exact:true}).waitFor();
  await portraits(page);
  await btn('Tree').click();
  assert.equal(await btn('Select (box)').count(),0);
  await btn('Profile').click();
  await page.getByText('Fictional profile').waitFor();
  assert.equal(await page.locator('aside :is(input,select,textarea)').count(),0);
  await page.screenshot({path:path.join(shots,label+'-viewer.png'),animations:'disabled'});
  await page.locator('.family-reader .record-union').first().click();
  await page.getByText('Fictional union notes').waitFor();
  assert.equal(await page.locator('aside :is(input,select,textarea)').count(),0);
  await page.keyboard.press('Escape');
  await btn('Tree menu').click();
  assert.equal(await page.locator('a[href*="gedcom"],input[type=file]').count(),0);
  for (const name of ['Add a person','Members','Me','Import a GEDCOM file']) assert.equal(await btn(name).count(),0);
  assert.equal(await page.getByRole('link',{name:'Source code'}).getAttribute('href'),'/heritage-source.tar.gz');
  await btn('Sources').click();
  await page.getByText('Example town register').waitFor();
  assert.equal(await page.locator('aside button').count(),1);
  await btn('Close').click();
  await btn('Fan').click();
  await page.locator('.fan-viewport').waitFor();
  await treeAccount(page,false,true);
  await page.getByRole('heading',{name:'Account'}).waitFor();
  await page.getByText('Passkeys are unavailable on this installation.',{exact:true}).waitFor();
  assert.equal(new URL(page.url()).pathname,'/account');
  assert.deepEqual(errors,[]);
  await page.close();
  console.log(label,'pre-React theme and read-only viewer passed');
}
async function emptyTree(browser,label,width,height,viewer) {
  const errors=[];
  const page=await browser.newPage({viewport:{width,height},locale:'en-CA',colorScheme:viewer?'dark':'light'});
  page.setDefaultTimeout(4500);
  page.on('pageerror',err=>errors.push(err.message));
  await page.route('**/*',route=>{
    const req=route.request();
    if(new URL(req.url()).pathname==='/graphql' && req.postDataJSON().operationName==='TreeCanvas')
      return route.fulfill({json:{data:{tree:{...tree,persons:[],unions:[],mySelfPersonId:null}}}});
    return mock(route,errors,viewer);
  });
  await page.goto('https://heritage.invalid/trees/sample');
  await page.getByText('No people in this tree yet.').waitFor();
  const add=page.getByRole('button',{name:'Add a person',exact:true});
  assert.equal(await add.count(),viewer?0:1);
  assert.doesNotMatch(await page.locator('main').innerText(),/Add its first person/);
  await page.screenshot({path:path.join(shots,label+(viewer?'-reader':'')+'-empty.png')});
  if(!viewer){
    await add.click();
    await page.getByRole('dialog',{name:'Add a person'}).getByLabel('Given names (comma-separated)').waitFor();
    await page.goBack();
    await page.locator('.family-drawer').waitFor({state:'detached'});
    assert.equal(new URL(page.url()).pathname,'/trees/sample');
  }
  await page.getByRole('button',{name:'Tree menu',exact:true}).click();
  await page.locator('dialog[open]').getByRole('button',{name:'Tree guide',exact:true}).waitFor();
  assert.equal(await page.locator('dialog[open]').getByRole('button',{name:'Add a person',exact:true}).count(),viewer?0:1);
  await page.getByRole('button',{name:'Tree guide',exact:true}).click();
  await page.getByRole('dialog',{name:'Tree guide'}).waitFor();
  assert.equal(await page.getByText('Start a separate branch',{exact:true}).count(),viewer?0:1);
  assert.deepEqual(errors,[]);
  await page.close();
}
module.exports = { mock, tree, persons, unions };
if (require.main === module) (async()=>{
  if (process.argv[2] && !['desktop','phone','narrow'].includes(process.argv[2])) throw Error('Choose desktop, phone or narrow');
  for(const [browserType,label,width,height,color] of [
    [chromium,'desktop',1040,800,'light'], [webkit,'phone',390,809,'dark'], [chromium,'narrow',320,640,'light'],
  ]){
    if (process.argv[2] && process.argv[2]!==label) continue;
    const browser = await browserType.launch(browserType === chromium ? chromeOptions : {});
    try {
      for(const viewer of [false,true])await emptyTree(browser,label,width,height,viewer);
      await run(browser,label,width,height,color);
      await viewerTrial(browser,label,width,height);
    }
    finally { await browser.close(); }
  }
})().catch(e=>{console.error(e);process.exitCode=1});
