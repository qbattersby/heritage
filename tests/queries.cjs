// Verify the exact five viewer operations from the Heritage client.
// Run from repo root after reviewing any future upstream UI changes.
const fs=require('node:fs');
const app=require('node:path').resolve(__dirname,'../application/apps/heritage-app');
const {parse,print,visit,stripIgnoredCharacters}=require('../.build/graphql');
const queries={};
for (const file of ['pages/Trees.tsx','components/tree-edit/operations.ts']) {
  const source=fs.readFileSync(app+'/src/'+file,'utf8');
  for (const match of source.matchAll(/graphql\(`(\s*query [^`]+)`\)/g)) {
    const doc=parse(match[1]);
    const op=doc.definitions[0];
    if (doc.definitions.length!==1 || op.operation!=='query') throw Error();
    const copy=visit(doc,{SelectionSet(node,_,parent) {
      if (parent.kind==='OperationDefinition') return;
      return {...node,selections:[...node.selections,{kind:'Field',name:{kind:'Name',value:'__typename'}}]};
    }});
    queries[op.name.value]=stripIgnoredCharacters(print(copy));
  }
}
if (Object.keys(queries).join(',')!=='Trees,TreeCanvas,PersonDetail,UnionDetail,TreeSources') throw Error();
if(process.argv.length!==3 || process.argv[2]!=='--check') throw Error('Run with --check to compare the viewer operations');
require('node:assert/strict').deepEqual(queries,require('../application/apps/heritage-api/src/auth/viewer-queries.json'));
console.log('All five viewer operations matched.');
