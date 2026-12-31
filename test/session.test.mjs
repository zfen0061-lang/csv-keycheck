import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createSession} from '../src/session.mjs';
import {verifyWorkbook} from '../src/workbook.mjs';

const a={text:'code,id\nA,0001\nB,1\nC,1\nD,02\nE, \nF,\nG,2e5',key:1};
const b={text:'ref\n1\n002\n02\n0001'};
const demo=model=>({type:'run',data:{files:[a,b],model}});

test('pair pages stay bounded, reset on replacement and retain precise comparisons',()=>{
  const rpc=createSession();
  const scope='x'.repeat(400);
  const files=[
    {text:'id,store\n' + ('0001,'+scope+'\n').repeat(21)+'9007199254740992,Z',scope:1},
    {text:'id,store\n1,'+scope+'\n9007199254740993,Z',scope:1},
  ];
  rpc({type:'run',data:{files,model:'excel'}});
  const page=i=>rpc({type:'pairs',data:{page:i}});
  assert.equal(page(0).items.length,20);
  assert.equal(page(0).total,22);
  assert.equal(page(0).items[0].clipped,true);
  assert.ok(page(0).items[0].scope.length<=100);
  assert.equal(page(1).items[1].lineA,23);
  assert.equal(page(1).items[1].value,'9007199254740990');
  assert.throws(()=>page(-1),{code:'BAD_RANGE'});
  assert.throws(()=>page(2),{code:'BAD_RANGE'});
  rpc({type:'switch',data:{model:'js'}});
  assert.equal(page(1).items[1].value,'9007199254740992');
  assert.equal(page(0).limit,20000);
  const workbook=rpc({type:'export',data:{pairs:true,lang:'zh'}});
  assert.deepEqual(workbook.stats,{sheets:1,rows:23,cells:138});
  assert.ok(new TextDecoder().decode(workbook.bytes).includes(scope));
  assert.throws(()=>rpc({type:'export',data:{pairs:true,review:true}}),{code:'BAD_REQUEST'});
  rpc(demo('js'));
  assert.equal(page(0).total,4);
  assert.equal(page(0).items[0].scope,undefined);
  rpc({type:'run',data:{files:[a]}});
  assert.throws(()=>page(0),{code:'BAD_RANGE'});
});

test('preview, commit, model switch and stale draft isolation',()=>{
  const rpc=createSession();
  assert.throws(()=>rpc({type:'list'}),{code:'NO_DATA'});
  const first=rpc({type:'preview',data:a});
  assert.deepEqual(first.preview[0],['A','0001']);
  const info=rpc(demo('excel'));
  assert.equal(info.summary.exactPairs,4);
  assert.equal(info.summary.extraPairs,4);
  assert.equal(info.counts.collision,2);
  assert.equal(info.counts.duplicate,1);
  assert.equal(info.counts.unsupported,2);
  assert.equal(info.summary.blankRows,1);
  assert.equal(info.active,'collision');
  assert.throws(()=>rpc({type:'run',data:{files:[{text:'id\n"a'}]}}),{code:'UNCLOSED_QUOTE'});
  assert.equal(rpc({type:'switch',data:{model:'js'}}).summary.extraPairs,4);
  assert.equal(rpc({type:'list',data:{filter:'all',query:'02'}}).total,1);
  assert.throws(()=>rpc({type:'list',data:{filter:'toString'}}),{code:'BAD_FILTER'});
});

test('example, original key counts, source lines and search all refer to the same full group',()=>{
  const rpc=createSession();
  rpc(demo('excel'));
  const g=rpc({type:'example'}).group;
  assert.deepEqual(g.example.map(m=>m.raw),['0001','1']);
  assert.deepEqual(rpc({type:'sources',data:{index:g.index}}).items.map(r=>[r.side,r.line]),[[0,2],[0,3],[0,4],[1,2],[1,5]]);
  assert.equal(rpc({type:'detail',data:{index:g.index}}).extra,3);
  assert.deepEqual(rpc({type:'list',data:{filter:'duplicate',query:'0001'}}).items[0].index,g.index);
});

test('large group pages are bounded and retain physical line numbers',()=>{
  const files=[{text:'id\n'+Array.from({length:80},(_,i)=>'0'.repeat(i)+'1').join('\n')}];
  const rpc=createSession();
  const meta=rpc({type:'run',data:{files}});
  assert.equal(meta.summary.lostKeys,79);
  assert.equal(rpc({type:'list',data:{filter:'collision'}}).items[0].members.length,3);
  assert.equal(rpc({type:'detail',data:{index:0,page:2}}).members.length,20);
  const end=rpc({type:'sources',data:{index:0,page:2}});
  assert.equal(end.items.length,20);
  assert.equal(end.items.at(-1).line,81);
});

test('a custom file with double BOM only loses the file marker, not the first cell character',()=>{
  const bytes=new TextEncoder().encode('\uFEFF\uFEFF001\n001');
  const rpc=createSession();
  const info=rpc({type:'run',data:{files:[{bytes,header:false}]}});
  assert.equal(info.summary.distinct,2);
  const output=rpc({type:'export'});
  verifyWorkbook(output.bytes,[{name:'File A',rows:[['\uFEFF001'],['001']],hasHeader:false}]);
});

test('worker exports source values and review as different files',()=>{
  const rpc=createSession();
  rpc(demo('excel'));
  const source=rpc({type:'export'});
  const check=rpc({type:'export',data:{review:true,lang:'zh'}});
  assert.deepEqual(source.stats,{sheets:2,rows:13,cells:21});
  assert.equal(check.stats.sheets,1);
  assert.ok(new TextDecoder().decode(check.bytes).includes('额外匹配行数'));
});

test('clear cases, changed-only values and empty columns have distinct honest defaults',()=>{
  const rpc=createSession();
  for(const [text,filter] of [['id\nx','all'],['id\n0001','changed'],['id\n1\n1','duplicate'],['id\n" "','unsupported'],['id\n""','all']]){
    assert.equal(rpc({type:'run',data:{files:[{text}]}}).active,filter);
  }
  assert.equal(rpc({type:'example'}).group,null);
});

test('the UI clips long keys but searches and exports using the originals',()=>{
  const rpc=createSession();
  const key='A'.repeat(390)+'needle'+'🌱'.repeat(310);
  rpc({type:'run',data:{files:[{text:'id\n'+key}]}});
  const item=rpc({type:'list',data:{filter:'all',query:'needle'}}).items[0];
  assert.equal(item.clipped,true);
  assert.ok(item.value.length<=330);
  assert.ok(!/[\uD800-\uDFFF]/u.test(item.value));
  verifyWorkbook(rpc({type:'export'}).bytes,[{name:'File A',rows:[['id'],[key]]}]);
});

test('scope columns survive model switches and failed drafts without changing legacy results',()=>{
  const rpc=createSession();
  const left={text:'shop,id\nalpha,1234567890123456\nbeta,1234567890123456',key:1,scope:0};
  const right={bytes:new TextEncoder().encode('1234567890123450,alpha\n1234567890123456,beta'),header:false,key:0,scope:1};
  assert.equal(rpc({type:'preview',data:left}).scope,0);
  assert.equal(rpc({type:'preview',data:right}).scope,1);
  assert.equal(rpc({type:'preview',data:b}).scope,null);
  assert.throws(()=>rpc({type:'preview',data:{...left,scope:'private'}}),{code:'BAD_SCOPE'});
  const run=files=>rpc({type:'run',data:{files,model:'excel'}});
  const initial=run([left,right]);
  assert.deepEqual(initial.files.map(f=>[f.key,f.scope]),[[1,0],[0,1]]);
  assert.equal(initial.summary.scoped,true);
  assert.equal(initial.summary.exactPairs,1);
  assert.equal(initial.summary.extraPairs,1);
  assert.doesNotMatch(JSON.stringify([initial.summary,initial.stats,initial.counts]),/alpha|beta|shop|123456/);
  assert.throws(()=>run([left,{...right,scope:null}]),{code:'SCOPE_MISMATCH'});
  assert.throws(()=>run([{...left,scope:1},right]),{code:'BAD_SCOPE'});
  assert.throws(()=>run([left,{...right,scope:2}]),{code:'BAD_SCOPE'});
  assert.equal(rpc({type:'example'}).group.scope,'alpha');
  const switched=rpc({type:'switch',data:{model:'js'}});
  assert.deepEqual(switched.files.map(f=>[f.key,f.scope]),[[1,0],[0,1]]);
  assert.equal(switched.summary.extraPairs,0);
  assert.equal(switched.summary.exactPairs,1);
  assert.equal(switched.summary.distinct,3);
  assert.deepEqual(rpc({type:'switch',data:{model:'excel'}}).summary,initial.summary);
  const legacy=run([{...left,scope:null}]);
  assert.equal(legacy.files[0].scope,null);
  assert.ok(!Object.hasOwn(legacy.summary,'scoped'));
  assert.ok(!Object.hasOwn(rpc({type:'example'}).group,'scope'));
});

test('scope isolates physical source lines including quoted multiline values and excluded rows',()=>{
  const rpc=createSession();
  const text='shop,id\n"east\nshop",01\nwest,01\n"east\nshop",1\n,1\nwest,\n,';
  const info=rpc({type:'run',data:{files:[{text,key:1,scope:0}]}});
  assert.equal(info.summary.blankRows,2);
  assert.equal(info.summary.blankScopeRows,1);
  assert.equal(info.summary.duplicateRows,0);
  const {group}=rpc({type:'example'});
  assert.equal(group.scope,'east\nshop');
  assert.equal(group.scopeClipped,false);
  assert.deepEqual(group.members.map(m=>m.la),[2,5]);
  assert.deepEqual(rpc({type:'sources',data:{index:group.index}}).items.map(r=>r.line),[2,5]);
  const west=rpc({type:'list',data:{filter:'all',query:'west'}}).items[0];
  assert.deepEqual(rpc({type:'sources',data:{index:west.index}}).items.map(r=>r.line),[4]);
  const sheets=[{name:'File A',rows:[
    ['shop','id'],['east\nshop','01'],['west','01'],['east\nshop','1'],['','1'],['west',''],['',''],
  ]}];
  assert.equal(verifyWorkbook(rpc({type:'export'}).bytes,sheets).cells,14);
});

test('identical scope excerpts still search and page by complete private values',()=>{
  const rpc=createSession();
  const edge='🌱'.repeat(32);
  const first=edge+'north-marker'+edge, second=edge+'south-marker'+edge;
  const left={text:'shop,id\n'+(first+',001\n'+second+',001\n').repeat(35),key:1,scope:0};
  const right={text:'1,'+first+'\n1,'+second,header:false,key:0,scope:1};
  const info=rpc({type:'run',data:{files:[left,right]}});
  assert.equal(info.summary.extraPairs,70);
  assert.equal(info.summary.collisionGroups,2);
  const search=query=>rpc({type:'list',data:{filter:'collision',query}});
  const north=search('north-marker'), south=search('south-marker');
  assert.equal(north.total,1);
  assert.equal(south.total,1);
  assert.equal(search('North-marker').total,0);
  const group=north.items[0];
  assert.equal(group.scope,south.items[0].scope);
  assert.notEqual(group.index,south.items[0].index);
  for(const g of [group,rpc({type:'example'}).group,rpc({type:'detail',data:{index:group.index}})]) {
    assert.equal(g.scopeClipped,true);
    assert.ok(g.scope.length<=100);
    assert.doesNotMatch(g.scope,/[\uD800-\uDFFF]|marker/u);
    assert.ok(g.members.every(m=>!Object.hasOwn(m,'scope')));
  }
  const page=rpc({type:'sources',data:{index:group.index,page:1}});
  assert.equal(page.total,36);
  assert.deepEqual(page.items.map(r=>[r.side,r.line]),[[0,62],[0,64],[0,66],[0,68],[0,70],[1,1]]);
  const other=rpc({type:'sources',data:{index:south.items[0].index,page:1}});
  assert.deepEqual(other.items.map(r=>[r.side,r.line]),[[0,63],[0,65],[0,67],[0,69],[0,71],[1,2]]);
  const exact='a'.repeat(100);
  rpc({type:'run',data:{files:[{text:'id,shop\n1,'+exact,key:0,scope:1}]}});
  assert.equal(rpc({type:'example'}).group.scope,exact);
  assert.equal(rpc({type:'example'}).group.scopeClipped,false);
});
