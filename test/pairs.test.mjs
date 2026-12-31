import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {parseCSV} from '../src/csv.mjs';
import {audit, project} from '../src/audit.mjs';
import {indexExtraPairs} from '../src/pairs.mjs';

function csv(text, key = 0, scope = null) {
  return {...parseCSV(text, {header:true}), key, scope};
}

function index(a, b, model = 'excel') {
  return indexExtraPairs([a,b], audit(a,b,model));
}

function sample(name) {
  return csv(readFileSync(new URL('../samples/'+name+'.csv', import.meta.url), 'utf8'));
}

test('both demo models show every extra, excluding legitimate exact repeats', () => {
  const a = sample('orders'), b = sample('shipments');
  for (const [model, lines] of [
    ['excel', [[2,2],[3,3],[4,4],[5,5],[6,6],[12,9]]],
    ['js', [[2,2],[3,3],[6,6],[8,7],[12,9]]],
  ]) {
    const pairs = index(a,b,model);
    assert.deepEqual(pairs.range(0,20).map(p => [p.lineA, p.lineB]), lines);
    assert.equal(pairs.total, lines.length);
    assert.deepEqual(pairs.range(lines.length,1), []);
  }
});

test('source lines survive embedded newlines, blank rows and reversed group columns', () => {
  const a = csv('id,group,notes\n001,=1+1,"a\nb"\n\n1,A,c\n001,A,z\n1,,z\n,X,y', 0, 1);
  const b = csv('group,id\nA,1\nA,001\n=1+1,1\n=1+1,1\nX,0\n,001', 1, 0);
  const pairs = index(a,b);
  assert.deepEqual(pairs.range(0,99), [
    {lineA:2,idA:'001',lineB:4,idB:'1',value:'1',scope:'=1+1'},
    {lineA:2,idA:'001',lineB:5,idB:'1',value:'1',scope:'=1+1'},
    {lineA:5,idA:'1',lineB:3,idB:'001',value:'1',scope:'A'},
    {lineA:6,idA:'001',lineB:2,idB:'1',value:'1',scope:'A'},
  ]);
});

function table(rows, scoped = false) {
  return {rows, hasHeader:false, key:0, scope:scoped ? 1 : null, lines:rows.map((_,i)=>i+1)};
}

test('indexed random pages agree with independent brute-force joins in 320 small cases', () => {
  let seed = 1953;
  const random = n => Math.floor((seed = (Math.imul(seed,1664525) + 1013904223) >>> 0) / 2**32 * n);
  const ids = ['','1','001','001','01','2','002','0','00','x','1.0',' 1',
    '9007199254740992','9007199254740993','1234567890123451','1234567890123459'];
  const scopes = ['','A','a','A','01','1','__proto__','a\nb','x|x'];
  for (let run = 0; run < 320; run++) {
    const model = run % 2 ? 'js' : 'excel';
    const scoped = run % 4 >= 2;
    const file = () => table(Array.from({length:1+random(32)}, () =>
      [ids[random(ids.length)],scopes[random(scopes.length)]]), scoped);
    const a = file(), b = file();
    const expected = [];
    for (const [i,[idA,gA]] of a.rows.entries()) {
      for (const [j,[idB,gB]] of b.rows.entries()) {
        if (!idA || !idB || idA === idB || (scoped && (!gA || gA !== gB))) continue;
        const value = project(idA,model).value;
        if (value !== project(idB,model).value) continue;
        expected.push({lineA:i+1,idA,lineB:j+1,idB,value,...(scoped?{scope:gA}:{})});
      }
    }
    const pairs = index(a,b,model);
    assert.equal(pairs.total, expected.length);
    assert.deepEqual(pairs.range(0,1024), expected);
    for (let k = 0; k < 8; k++) {
      const offset = random(expected.length + 2), size = 1 + random(7);
      assert.deepEqual(pairs.range(offset, size), expected.slice(offset, offset+size));
    }
  }
});

test('seek directly to the ten-billionth match and jump over runs of exact matches', () => {
  const a = table(Array(100000).fill(['01']));
  const b = table(Array(100000).fill(['1']));
  const pairs = index(a,b);
  assert.equal(pairs.total, 10_000_000_000);
  assert.deepEqual(pairs.range(9_999_999_999,20), [
    {lineA:100000,idA:'01',lineB:100000,idB:'1',value:'1'}
  ]);
  const almost = table([...Array(99999).fill(['01']),['1']]);
  const sparse = index(a, almost);
  assert.equal(sparse.total, 100000);
  assert.deepEqual(sparse.range(99999,1), pairs.range(9_999_999_999,1));
});

test('single files have no pair index and paging cannot expand unbounded input', () => {
  const a = csv('id\n01');
  assert.throws(() => indexExtraPairs([a],audit(a)), {code:'BAD_SOURCE'});
  const pairs = index(a,a);
  assert.equal(pairs.total,0);
  for (const [offset,size] of [[-1,1],[0,0],[2,20001],[1.1,2],[NaN,1],[1,Infinity]]) {
    assert.throws(() => pairs.range(offset,size), {code:'BAD_RANGE'});
  }
});
