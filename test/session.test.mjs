import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createSession} from '../src/session.mjs';
import {verifyWorkbook} from '../src/workbook.mjs';

const a={text:'code,id\nA,0001\nB,1\nC,1\nD,02\nE, \nF,\nG,2e5',key:1};
const b={text:'ref\n1\n002\n02\n0001'};
const demo=model=>({type:'run',data:{files:[a,b],model}});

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
