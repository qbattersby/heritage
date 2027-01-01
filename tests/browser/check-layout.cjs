// Synthetic graph check. Node 22.23+, no app build, browser or network.
// Optional argument is the path to the tree2d source directory.
const assert = require('node:assert/strict');
const { once } = require('node:events');
const { registerHooks } = require('node:module');
const { resolve } = require('node:path');
const { test } = require('node:test');
const { Worker, isMainThread, workerData, parentPort } = require('node:worker_threads');

const src = workerData ?? resolve(process.argv[2] || __dirname + '/../../application/apps/heritage-app/src/components/tree2d');
// The app bundler supplies the extension for these two TypeScript imports.
const hooks = registerHooks({ resolve(name, context, next) {
  return next(['./scene', './layout'].includes(name) ? name + '.ts' : name, context);
} });
const { calculate, DETAIL, traceFamily } = require(resolve(src, 'scene.ts'));
const { CARD_H, CARD_W, GAP_X, GEN_GAP } = require(resolve(src, 'layout.ts'));
if (!isMainThread) {
  // Exercise the real worker entry point and its transferable buffers.
  globalThis.self = { postMessage: (value, options) => parentPort.postMessage(value, options?.transfer) };
  require(resolve(src, 'layout.worker.ts'));
  hooks.deregister();
  parentPort.on('message', data => self.onmessage({ data }));
  return;
}
hooks.deregister();

function graph(ids, ...families) {
  const unions = families.map(([partners, children, extra], i) =>
    ({ id: 'u' + i, partnerIds: [...partners], childIds: [...children], ...extra }));
  return { ids: [...ids], unions, collapsed: new Set(), reveal: null };
}

const eps = 1e-6;
const chunks = (array, n = 4) => Array.from({length: array.length / n}, (_, i) => array.subarray(n*i, n*i+n));
function touches(lines, x, y) {
  return lines.some(([x1,y1,x2,y2]) => x >= Math.min(x1,x2)-eps && x <= Math.max(x1,x2)+eps &&
    y >= Math.min(y1,y2)-eps && y <= Math.max(y1,y2)+eps);
}

function check(input) {
  const scene = calculate(input);
  assert.deepEqual(scene, calculate(input), 'deterministic layout');
  const { bounds, cards, anchors, branchSide, lines, elbows } = scene;
  assert(Object.values(bounds).every(Number.isFinite));
  for (const data of [cards, anchors, ...lines, ...elbows]) assert(data.every(Number.isFinite));
  const people = new Map(), joints = new Map();
  let previous;
  for (const [id,x,y] of chunks(cards, 3)) {
    assert(input.ids[id] && !people.has(input.ids[id]));
    assert(x >= bounds.minX && x + CARD_W <= bounds.maxX && y >= bounds.minY && y + CARD_H <= bounds.maxY);
    if (previous) assert(y === previous.y ? x-previous.x+eps >= CARD_W+GAP_X : y-previous.y >= CARD_H+GEN_GAP);
    previous = {x,y};
    people.set(input.ids[id], {x,y});
  }
  const segments = lines.map(list => chunks(list));
  for (const [kind, group] of segments.slice(0,5).entries()) {
    for (const [x1,y1,x2,y2] of group) {
      assert(x1 === x2 || y1 === y2);
      for (const {x,y} of people.values()) assert(Math.max(x1,x2) <= x+eps || Math.min(x1,x2) >= x+CARD_W-eps ||
        Math.max(y1,y2) <= y+eps || Math.min(y1,y2) >= y+CARD_H-eps, 'wire crosses a card');
    }
    for (const [x,y,dx,dy] of chunks(elbows[kind])) {
      assert(dx && Math.abs(dx) === Math.abs(dy));
      assert(touches(group,x+dx,y) && touches(group,x,y+dy), 'unconnected rounded turn');
    }
  }
  for (const [i,x,y,hidden] of chunks(anchors)) {
    const family = input.unions[i];
    assert(family && !joints.has(family.id));
    assert(segments.slice(1,5).some(group => touches(group,x,y)), 'union anchor misses partner stroke');
    joints.set(family.id, {x,y,hidden});
    for (const id of family.childIds) {
      const child = people.get(id);
      if (!child) continue;
      assert(y < child.y && touches(segments[0],child.x+CARD_W/2,child.y), 'child link misses card');
      assert(touches(segments[0],x,y), 'child link misses union');
      for (const p of family.partnerIds) {
        const parent = people.get(p);
        if (parent) assert(parent.y+CARD_H < child.y);
      }
    }
  }
  // Card coordinates scale, but finger targets stay at 44 physical pixels.
  for (const zoom of [DETAIL, .76, 1, 2.4]) {
    const targets = [];
    for (const [i,x,y] of chunks(anchors)) {
      const side = branchSide[i];
      targets.push([x*zoom,y*zoom]);
      if (input.unions[i].childIds.length) targets.push([x*zoom+side*44,y*zoom+(side ? 0 : 44)]);
    }
    for (const [i,[x,y]] of targets.entries()) {
      for (const [a,b] of targets.slice(0,i)) assert(Math.max(Math.abs(x-a), Math.abs(y-b))+eps >= 44, 'overlapping targets');
      for (const p of people.values()) assert(x <= p.x*zoom || x >= (p.x+CARD_W)*zoom ||
        y <= p.y*zoom || y >= (p.y+CARD_H)*zoom, 'control covers a card');
    }
  }
  return { people, joints, scene };
}

test('uneven branches, missing grandparents and disconnected records', () => {
  const { people, joints } = check(graph('abcdefghi', ['ab','c'], ['c','d'], ['e','f'], ['df','g']));
  assert.equal(people.size, 9);
  assert.equal(joints.size, 4);
  assert.equal(people.get('d').y, people.get('f').y);
  assert.equal(people.get('e').y, people.get('c').y);
  assert.equal(joints.get('u3').y, people.get('d').y + CARD_H/2);
  check(graph(''));
});

test('three partnerships, repeated households, single parents and multiple parent links', () => {
  const { scene } = check(graph('abcdefg', ['ab','e'], ['ac','f',{type:'PARTNERSHIP'}], ['ad','g',{dissolved:true}]));
  assert(scene.lines.slice(0,4).every(line => line.length));
  const three = check(graph('abcd', ['abc','d']));
  assert.equal(three.joints.size, 1);
  const partners = chunks(three.scene.lines[1]);
  for (const id of 'abc') {
    const p = three.people.get(id);
    assert(touches(partners,p.x+CARD_W/2,p.y+CARD_H), 'missing partner');
  }
  check(graph('abc', ['a','b'], ['a','c']));
  check(graph('abcdefg', ['ab','c'], ['ab','d'], ['a','e'], ['a','f'], ['a','g']));
  check(graph('abcdefgh', ['ab','c'], ['de','f'], ['cf','g'], ['a','gh']));
});

test('collapsed branch keeps an independent household, reveal restores the target', () => {
  const tree = graph('abcdefghi', ['ab','c'], ['de','f'], ['cf','g'], ['gh','i']);
  tree.collapsed.add('u0');
  const small = check(tree);
  assert.deepEqual([...small.people.keys()].sort(), [...'abdef']);
  assert.equal(small.joints.get('u0').hidden, 4);
  assert.deepEqual([...small.joints.keys()], ['u0','u1'], 'hidden household left an orphan junction');
  assert.equal(small.scene.revealed, false);
  const open = check({...tree, reveal:'i'});
  assert.equal(open.people.size, 9);
  assert.equal(open.scene.revealed, true);
  assert.equal(open.joints.get('u0').hidden, 0);
});

function highlight(scene, person, low = [-Infinity,-Infinity], high = [Infinity,Infinity]) {
  const lines = [], curves = [];
  traceFamily(scene, person, low, high, (kind,...segment) => lines.push({kind,segment}),
    (kind,...turn) => curves.push({kind,turn}));
  return { lines, curves };
}

test('emphasis stops at recorded households and preserves partner styles', () => {
  const input = graph('abcdefghij', ['ab','cd'], ['ce','fg',{type:'PARTNERSHIP'}], ['eh','i']);
  const scene = calculate(input);
  const person = id => highlight(scene,input.ids.indexOf(id));
  const parents = person('a'), own = person('f'), combined = person('c');
  assert.deepEqual(combined.lines, [...parents.lines,...own.lines]);
  assert.deepEqual(combined.curves, [...parents.curves,...own.curves]);
  assert(combined.lines.some(line => line.kind === 1) && combined.lines.some(line => line.kind === 2));
  assert(combined.curves.length && person('e').lines.length > own.lines.length);
  assert.deepEqual(person('j'), {lines:[],curves:[]}, 'unrelated record got an accent');
  const folded = calculate({...input, collapsed:new Set(['u0'])});
  assert.deepEqual(highlight(folded,input.ids.indexOf('c')), {lines:[],curves:[]});
  assert.equal(highlight(folded,0).lines.length,1,'hidden children retained a line');
});

test('the accent leaves an unrelated branch crossing visible', () => {
  const input = graph('abcdefghij', ['ab','cd'], ['e','f'], ['cf','g'], ['dh','i'], ['j','h']);
  const { people, scene } = check(input);
  const x = people.get('f').x + CARD_W/2;
  const bar = chunks(scene.lines[0]).find(([x1,y1,x2,y2]) => y1===y2 && x1<x && x<x2);
  assert(bar, 'fixture requires a crossing');
  const y = bar[1];
  const selected = highlight(scene, 0, [x-20,y-12], [x+20,y+12]).lines.map(line=>line.segment);
  assert(touches(selected,x-10,y) && touches(selected,x+10,y));
  assert(!touches(selected,x,y), 'the unrelated stem was covered');
});

test('valid cross-generation partnership falls back, ancestry cycle fails safely in the worker', async () => {
  const fallback = graph('abcdef', ['ab','c'], ['bc','d'], ['de','f']);
  check(fallback);
  const cycle = graph('ab', ['a','b'], ['b','a']);
  assert.throws(() => calculate(cycle), /Inconsistent ancestry/);
  const worker = new Worker(__filename, {workerData:src});
  async function request(data) {
    const received = once(worker,'message');
    worker.postMessage(data);
    return (await received)[0];
  }
  try {
    assert.equal(await request(cycle), null);
    assert.deepEqual(await request(fallback), calculate(fallback));
    const single = graph('abc', ['a','b'], ['a','c']);
    assert.deepEqual(await request(single), calculate(single));
  } finally { await worker.terminate(); }
});

test('wide generation keeps compact numeric geometry', t => {
  const ids = Array.from({length: 4096}, (_, i) => 'id' + i);
  const tree = graph(ids, ...Array.from({length:1024}, (_, i) => [ids.slice(i*2,i*2+2), ids.slice(2048+i*2,2050+i*2)]));
  const start = performance.now();
  const result = calculate(tree);
  t.diagnostic('4,096 people in ' + Math.round(performance.now()-start) + ' ms');
  const buffers = [result.cards, result.anchors, result.branchSide, result.memberships,
    result.strokes, ...result.crossings, ...result.lines, ...result.elbows];
  assert.equal(result.cards.length, ids.length*3);
  assert(highlight(result,0).lines.length < 10,'an unrelated family was highlighted');
  assert.equal(result.anchors.length, tree.unions.length*4);
  assert(buffers.every(buffer => buffer.every(Number.isFinite)));
  assert(buffers.reduce((sum, a) => sum+a.byteLength,0) < 160*ids.length, 'packed geometry grew unexpectedly');
});
