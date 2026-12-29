import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {audit, project} from '../src/audit.mjs';
import {parseCSV, encodeCSV} from '../src/csv.mjs';

const input = (keys, key = 0) => ({...parseCSV(encodeCSV([['id'], ...keys.map(x => [x])])), key});
function sample(name) {
  return {...parseCSV(readFileSync(new URL('../samples/' + name + '.csv', import.meta.url), 'utf8')), key: 0};
}

test('the two demo datasets generate exactly the published counts and witnesses', () => {
  const a = sample('orders'), b = sample('shipments');
  const excel = audit(a, b);
  assert.deepEqual(excel.summary, {
    model:'excel', files:2, rows:19, blankRows:0, distinct:11, projectedDistinct:7,
    changedRows:11, unsupportedRows:0, duplicateRows:1, collisionGroups:4,
    lostKeys:4, affectedRows:13, exactPairs:8, projectedPairs:14, extraPairs:6
  });
  assert.deepEqual(excel.groups[0].example.map(m => [m.raw, m.la, m.lb]), [['00123', 2, 3], ['123', 3, 2]]);
  assert.equal(excel.groups[0].extra, 2);
  const js = audit(a, b, 'js');
  assert.deepEqual(js.summary, {...excel.summary, model:'js', changedRows:6, affectedRows:12, projectedPairs:13, extraPairs:5});
  assert.equal(js.groups.filter(g => g.collision && g.value === '1234567890123450').length, 0);
  assert.ok(js.groups.find(g => g.value === '100000000000000000').collision);
});

test('all repeated keys, changed originals and pre-existing duplicates are distinct concepts', () => {
  const a = input(['000', '000', '000', 'x', 'x', '', ' ']);
  const one = audit(a);
  assert.equal(one.summary.exactPairs, null);
  assert.equal(one.summary.duplicateRows, 3);
  assert.equal(one.summary.distinct, 3);
  assert.equal(one.summary.changedRows, 3);
  assert.equal(one.summary.blankRows, 1);
  assert.equal(one.summary.collisionGroups, 0);
  assert.equal(one.summary.unsupportedRows, 1);
  const two = audit(a, input(['0','0','000','',' ']));
  assert.equal(two.summary.extraPairs, 6);
  assert.equal(two.summary.exactPairs, 4);
  assert.equal(two.summary.duplicateRows, 4);
  assert.equal(two.summary.lostKeys, 1);
  assert.equal(two.summary.blankRows, 2);
});

test('distinguish a collision within one source from a false join across files', () => {
  const result = audit(input(['01','1','x','2']), input(['x','0002']));
  assert.equal(result.summary.collisionGroups, 2);
  assert.equal(result.summary.extraPairs, 1);
  assert.equal(result.groups[0].extra, 0);
  assert.equal(result.groups[0].example, undefined);
  assert.equal(result.groups[2].example[1].raw, '0002');
});

test('nonnumeric IDs stay literal, uncommon numeric formats are flagged without guessing', () => {
  const literal = ['A-07','__proto__','constructor','01A','零','１２３','a','A','e\u0301','é','=1+1'];
  const manual = ['+1','-0','1e5',' 9','5 ','1,3','12.00','.001','\n','9'.repeat(309)];
  for (const model of ['excel', 'js']) {
    for (const k of literal) assert.deepEqual(project(k, model), {value:k,reason:'literal'});
    for (const k of manual) assert.deepEqual(project(k, model), {value:k,reason:'unsupported'});
    const re = audit(input([...literal, ...manual]), input([...literal, ...manual]), model);
    assert.equal(re.summary.unsupportedRows, manual.length * 2);
    assert.equal(re.summary.extraPairs, 0);
    assert.equal(re.summary.changedRows, 0);
    assert.equal(re.summary.blankRows, 0);
  }
});

test('integer projections are deterministic and preserve digits up to their stated limits', () => {
  assert.equal(project('0000000000000000000000000000000').value, '0');
  assert.equal(project('000123456789012345').value, '123456789012345');
  assert.equal(project('1234567890123459').value, '1234567890123450');
  assert.equal(project('1234567890123459', 'js').value, '1234567890123459');
  assert.equal(project('9007199254740993', 'js').value, '9007199254740992');
  assert.equal(project('99999999999999999', 'js').value, '100000000000000000');
  assert.equal(project('1000000000000000128', 'js').value, '1000000000000000128');
  assert.equal(project('9'.repeat(308), 'js').value.length, 309);
  assert.equal(project('0'.repeat(10000) + '812').value, '812');
  assert.equal(project('0001234567890123456').reason, 'both');
});

test('witness uses physical line numbers, supports headers off and quoted multiline cells', () => {
  const a = {...parseCSV('desc,key\r\n"two\nlines",1\r\ntext,01'), key:1};
  const b = {...parseCSV('1\tb', {header:false}), key:0};
  const group = audit(a,b).groups[0];
  assert.deepEqual(group.example.map(m => [m.raw, m.la, m.lb]), [['01',4,null], ['1',2,1]]);
  assert.equal(group.exact, 1);
  assert.equal(group.extra, 1);
});

test('counts-only summary has no raw values, filenames, header names or source indices', () => {
  const file = {...parseCSV('private_column,private_person\n000000000901,private_value\n901,secret'), key:0, filename:'private.csv'};
  const result = audit(file,file);
  assert.doesNotMatch(JSON.stringify(result.summary), /private|secret|901/i);
  assert.ok(Object.values(result.summary).every(x => typeof x === 'number' || x === 'excel'));
});

test('invalid input is rejected without echoing private key material', () => {
  const a = input(['sensitive']);
  for (const [run, code] of [
    [() => audit(a, null, 'sensitive'), 'BAD_MODEL'],
    [() => project(42), 'BAD_KEY'],
    [() => audit({...a,key:-1}), 'BAD_COLUMN'],
    [() => audit({...a,key:1}), 'BAD_COLUMN'],
    [() => audit(input([])), 'NO_DATA'],
    [() => audit({...a,lines:[1]}), 'BAD_SOURCE'],
    [() => audit({...a,rows:[['name'],[0]]}), 'BAD_KEY'],
  ]) assert.throws(run, err => err.code === code && !err.message.includes('sensitive'));
});

test('independent Cartesian enumeration agrees on 500 generated pairs of small tables', () => {
  let state = 198711;
  const rand = n => (state = (Math.imul(state, 1664525) + 1013904223) >>> 0) % n;
  const alphabet = ['0','00','-0','1','001','01','','2','02',' 2','2 ','10','1000','1e3',
    '99999999999999999','100000000000000000','1234567890123456','1234567890123450',
    '9007199254740992','9007199254740993','9007199254740994','x','X','constructor'];
  const randomList = () => Array.from({length:1+rand(13)},()=>alphabet[rand(alphabet.length)]);
  function independent(raw, model) {
    if (!/^\d+$/.test(raw)) return raw;
    if (model === 'js') return Number(raw);
    const key = BigInt(raw);
    const unit = 10n ** BigInt(Math.max(0, String(key).length - 15));
    return key / unit * unit;
  }
  for (let trial = 0; trial < 500; trial++) {
    const l = randomList(), r = randomList();
    for (const model of ['excel','js']) {
      let exact = 0, extra = 0;
      for (const x of l) for (const y of r) {
        if (!x || !y) continue;
        if (x === y) exact++;
        else if (independent(x, model) === independent(y, model)) extra++;
      }
      const {summary, groups} = audit(input(l),input(r),model);
      assert.equal(summary.exactPairs, exact);
      assert.equal(summary.projectedPairs, exact + extra);
      assert.equal(summary.extraPairs, extra);
      assert.equal(summary.lostKeys, summary.distinct - summary.projectedDistinct);
      for (const group of groups.filter(g => g.extra)) {
        const [x,y] = group.example;
        assert.notEqual(x.raw, y.raw);
        assert.equal(l[x.la - 2], x.raw);
        assert.equal(r[y.lb - 2], y.raw);
        assert.equal(independent(x.raw, model), independent(y.raw, model));
      }
    }
  }
});

test('ten billion extra pairs are counted without materializing the join or overflowing 32 bits', () => {
  function repeat(value) {
    return { rows:Array(100000).fill([value]), lines:Array.from({length:100000},(_,i)=>i+1), key:0, hasHeader:false };
  }
  const {summary,groups} = audit(repeat('00123'),repeat('123'));
  assert.equal(summary.extraPairs, 10_000_000_000);
  assert.equal(summary.exactPairs, 0);
  assert.equal(summary.duplicateRows, 199998);
  assert.equal(groups.length, 1);
  assert.equal(groups[0].example.length, 2);
});
