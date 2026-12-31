import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmdirSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseCSV } from '../src/csv.mjs';
import { audit } from '../src/audit.mjs';
import { reviewSheets } from '../src/review.mjs';
import { extraPairSheets } from '../src/pairs.mjs';
import { verifyWorkbook, writeWorkbook } from '../src/workbook.mjs';

function source(text, key = 0, header = true) {
  return { ...parseCSV(text, { header }), key };
}

function extraMatches(rows, side) {
  return rows.filter(row => row[0] === side).reduce((sum, row) => sum + Number(row[5]), 0);
}

test('review preserves physical lines, input order and many-to-many counts on each side', () => {
  const a = source('note,id\n"alpha\nbeta",001\n\nfoo,1\nb,001\nc,X\nd,X\ne,-4\nf,\ng,007\nh,Z', 1);
  const b = source('ref\r\n1\r\n1\r\n001\r\n0001\r\nX\r\n""\r\nZ');
  const report = audit(a, b);
  const sheets = reviewSheets([a, b], report);
  const { rows } = sheets[0];
  assert.deepEqual(rows, [
    ['File', 'Source line', 'Original ID', 'Projected ID (Excel)', 'Reason', 'Extra matches'],
    ['A', '2', '001', '1', 'Collision + Changed + Duplicate in file', '3'],
    ['A', '5', '1', '1', 'Collision', '2'],
    ['A', '6', '001', '1', 'Collision + Changed + Duplicate in file', '3'],
    ['A', '7', 'X', 'X', 'Duplicate in file', '0'],
    ['A', '8', 'X', 'X', 'Duplicate in file', '0'],
    ['A', '9', '-4', '-4', 'Kept as text, check manually', '0'],
    ['A', '10', '', '', 'Blank ID', '0'],
    ['A', '11', '007', '7', 'Changed', '0'],
    ['B', '2', '1', '1', 'Collision + Duplicate in file', '2'],
    ['B', '3', '1', '1', 'Collision + Duplicate in file', '2'],
    ['B', '4', '001', '1', 'Collision + Changed', '1'],
    ['B', '5', '0001', '1', 'Collision + Changed', '3'],
    ['B', '7', '', '', 'Blank ID', '0'],
  ]);
  assert.equal(report.summary.extraPairs, 8);
  assert.equal(extraMatches(rows, 'A'), report.summary.extraPairs);
  assert.equal(extraMatches(rows, 'B'), report.summary.extraPairs);
  assert.deepEqual(verifyWorkbook(writeWorkbook(sheets), sheets), { sheets: 1, rows: 14, cells: 84 });
});

test('Chinese headerless review includes changed, merged, repeated, literal and blank keys as text', () => {
  const a = source('9007199254740993\n9007199254740992\n" "\n" "\n""\n=SUM(A1)\n=SUM(A1)\n', 0, false);
  const sheets = reviewSheets([a], audit(a, null, 'js'), 'zh');
  assert.deepEqual(sheets[0].rows, [
    ['文件', '起始行号', '原始编号', '转换值（JS Number）', '原因', '额外匹配行数'],
    ['A', '1', '9007199254740993', '9007199254740992', '编号合并、编号改写', ''],
    ['A', '2', '9007199254740992', '9007199254740992', '编号合并', ''],
    ['A', '3', ' ', ' ', '源文件内重复、保留原文，需人工核对', ''],
    ['A', '4', ' ', ' ', '源文件内重复、保留原文，需人工核对', ''],
    ['A', '5', '', '', '空编号', ''],
    ['A', '6', '=SUM(A1)', '=SUM(A1)', '源文件内重复', ''],
    ['A', '7', '=SUM(A1)', '=SUM(A1)', '源文件内重复', ''],
  ]);
  assert.equal(verifyWorkbook(writeWorkbook(sheets), sheets).cells, 48);
});

test('clean inputs produce exactly one header row, including identical IDs in different files', () => {
  const a = source('id\nA\n0\nC');
  const b = source('ref\n0\nA\nC');
  for (const files of [[a], [a, b]]) {
    const sheets = reviewSheets(files, audit(...files));
    assert.deepEqual(sheets, [{
      name: 'Review', hasHeader: true,
      rows: [['File', 'Source line', 'Original ID', 'Projected ID (Excel)', 'Reason', 'Extra matches']],
    }]);
    assert.equal(verifyWorkbook(writeWorkbook(sheets), sheets).cells, 6);
  }
});

test('scoped review keeps every reason and match count within its exact source group', () => {
  const a = { ...source('id,team\n001,G\n1,G\n001,G\n1,H\n001,J\n1,Q\n001,\n,\n,G\nX,K\nX,K\nX,L'), scope: 1 };
  const b = { ...source('team,id\nG,1\nH,001\nH,001\nJ,001\nQ,1\n,1\n,\nK,X\nL,X', 1), scope: 0 };
  const report = audit(a, b);
  const sheets = reviewSheets([a, b], report);
  const { rows } = sheets[0];
  assert.deepEqual(rows, [
    ['File', 'Source line', 'Original ID', 'Projected ID (Excel)', 'Reason', 'Extra matches', 'Group'],
    ['A', '2', '001', '1', 'Collision + Changed + Duplicate in file', '1', 'G'],
    ['A', '3', '1', '1', 'Collision', '0', 'G'],
    ['A', '4', '001', '1', 'Collision + Changed + Duplicate in file', '1', 'G'],
    ['A', '5', '1', '1', 'Collision', '2', 'H'],
    ['A', '6', '001', '1', 'Changed', '0', 'J'],
    ['A', '8', '001', '', 'Blank group', '0', ''],
    ['A', '9', '', '', 'Blank ID', '0', ''],
    ['A', '10', '', '', 'Blank ID', '0', 'G'],
    ['A', '11', 'X', 'X', 'Duplicate in file', '0', 'K'],
    ['A', '12', 'X', 'X', 'Duplicate in file', '0', 'K'],
    ['B', '2', '1', '1', 'Collision', '2', 'G'],
    ['B', '3', '001', '1', 'Collision + Changed + Duplicate in file', '1', 'H'],
    ['B', '4', '001', '1', 'Collision + Changed + Duplicate in file', '1', 'H'],
    ['B', '5', '001', '1', 'Changed', '0', 'J'],
    ['B', '7', '1', '', 'Blank group', '0', ''],
    ['B', '8', '', '', 'Blank ID', '0', ''],
  ]);
  assert.equal(extraMatches(rows, 'A'), report.summary.extraPairs);
  assert.equal(extraMatches(rows, 'B'), report.summary.extraPairs);
  assert.deepEqual(verifyWorkbook(writeWorkbook(sheets), sheets), { sheets: 1, rows: 17, cells: 119 });
});

test('raw separator characters, newlines and equation-like group names survive text export', () => {
  const a = {
    ...source('group,id\na,b|c\na|b,c\na,b|c\n"line\nbreak",01\n=SUM(A1),02\n ,03\n,1\n,'),
    key: 1,
    scope: 0,
  };
  const sheets = reviewSheets([a], audit(a), 'zh');
  const { rows } = sheets[0];
  assert.equal(rows[0][6], '分组');
  assert.deepEqual(rows.slice(1), [
    ['A', '2', 'b|c', 'b|c', '源文件内重复', '', 'a'],
    ['A', '4', 'b|c', 'b|c', '源文件内重复', '', 'a'],
    ['A', '5', '01', '1', '编号改写', '', 'line\nbreak'],
    ['A', '7', '02', '2', '编号改写', '', '=SUM(A1)'],
    ['A', '8', '03', '3', '编号改写', '', ' '],
    ['A', '9', '1', '', '空分组', '', ''],
    ['A', '10', '', '', '空编号', '', ''],
  ]);
  verifyWorkbook(writeWorkbook(sheets), sheets);
  const unscoped = { ...a, scope: null };
  assert.equal(reviewSheets([unscoped], audit(unscoped))[0].rows[0].length, 6);
  assert.throws(() => reviewSheets([unscoped], audit(a)), { code: 'BAD_SOURCE' });
});

test('scoped review counts the seventh column when checking the shared cell budget', () => {
  const a = { ...source('id,group\n' + '1,X\n'.repeat(57141)), scope: 1 };
  const b = { ...source('id,group\n1,'), scope: 1 };
  assert.equal(reviewSheets([a], audit(a))[0].rows.length, 57142);
  const guarded = { ...a, get rows() { assert.fail('The limit applies before row expansion.'); } };
  assert.throws(() => reviewSheets([guarded, b], audit(a, b)), { code: 'TOO_MANY_CELLS' });
  const clean = { ...source('id,group\n1,A\n1,B'), scope: 1 };
  const sheets = reviewSheets([clean], audit(clean));
  assert.equal(verifyWorkbook(writeWorkbook(sheets), sheets).cells, 7);
});

test('documented sample has 16 flagged records and six extra pairs on either side', () => {
  const a = source(readFileSync(new URL('../samples/orders.csv', import.meta.url), 'utf8'));
  const b = source(readFileSync(new URL('../samples/shipments.csv', import.meta.url), 'utf8'));
  const sheets = reviewSheets([a, b], audit(a, b));
  const { rows } = sheets[0];
  assert.deepEqual(rows[1], ['A', '2', '00123', '123', 'Collision + Changed', '1']);
  assert.equal(extraMatches(rows, 'A'), 6);
  assert.equal(extraMatches(rows, 'B'), 6);
  assert.deepEqual(verifyWorkbook(writeWorkbook(sheets), sheets), { sheets: 1, rows: 17, cells: 102 });
});

test('combined 400,000 cell budget counts blanks and the header before expanding repeated rows', () => {
  const a = source('id\n' + 'A\n'.repeat(66665));
  const b = source('id\n""');
  assert.equal(reviewSheets([a], audit(a))[0].rows.length, 66666);
  const result = audit(a, b);
  const guarded = { ...a, get rows() { assert.fail('Review should stop before expanding the rows.'); } };
  assert.throws(() => reviewSheets([guarded, b], result), { code: 'TOO_MANY_CELLS' });
  const blanks = source('id\n' + '""\n'.repeat(66666));
  assert.throws(() => reviewSheets([blanks], audit(blanks)), { code: 'TOO_MANY_CELLS' });
});

const cli = fileURLToPath(new URL('../bin/keycheck.mjs', import.meta.url));
function fixture(t, inputs) {
  const dir = mkdtempSync(join(tmpdir(), 'keycheck-review-'));
  t.after(() => {
    for (const name of readdirSync(dir)) unlinkSync(join(dir, name));
    rmdirSync(dir);
  });
  for (const [name, contents] of Object.entries(inputs)) writeFileSync(join(dir, name), contents);
  function run(args, status = 0) {
    const result = spawnSync(process.execPath, [cli, ...args], {
      cwd: dir, encoding: 'utf8', timeout: 15000, windowsHide: true,
    });
    assert.ifError(result.error);
    const output = result.stdout + result.stderr;
    assert.equal(result.status, status, output);
    assert.doesNotMatch(output, /private|sensitive|source line \d+|\b(?:row|line) \d+|file:\/\/|node:internal/i);
    assert.ok(!output.includes(dir));
    assert.equal(status === 1 ? result.stdout : result.stderr, '');
    return output;
  }
  return { dir, run };
}

test('CLI exports each additional match once and keeps scoped evidence out of the summary', t => {
  const a = 'id,store\n00123,=1+1\n123,=1+1\n00123,Elsewhere';
  const b = 'id,store\n123,=1+1\n123,=1+1\n00123,=1+1';
  const { dir, run } = fixture(t, { 'private.csv':a, 'other.csv':b });
  const files = [a,b].map(text=>({...source(text),scope:1}));
  const data = audit(...files);
  const sheets = extraPairSheets(files,data,'zh');
  assert.deepEqual(sheets[0].rows, [
    ['A 起始行号','A 原始编号','B 起始行号','B 原始编号','转换值（Excel）','分组'],
    ['2','00123','2','123','123','=1+1'],
    ['2','00123','3','123','123','=1+1'],
    ['3','123','4','00123','123','=1+1'],
  ]);
  const args = ['private.csv','--key','id','--scope','store','--against','other.csv','--json'];
  const result = run([...args,'--pairs','private.xlsx','--review-lang','zh']);
  assert.equal(result,run(args));
  assert.equal(JSON.parse(result).extraPairs,3);
  assert.doesNotMatch(result,/00123|1\+1|Elsewhere|store/);
  const bytes = readFileSync(join(dir,'private.xlsx'));
  assert.equal(verifyWorkbook(bytes,sheets).cells,24);
  assert.equal(JSON.parse(run([...args,'--pairs','private.xlsx'],1)).error.code,'OUTPUT_EXISTS');
  for (const extra of [['--pairs','bad.csv'],['--pairs','x.xlsx','--review','y.xlsx'],
      ['--pairs','x.xlsx','--xlsx','y.xlsx']]) {
    assert.equal(JSON.parse(run([...args,...extra],1)).error.code,'USAGE');
  }
  assert.equal(JSON.parse(run(['private.csv','--key','id','--pairs','single.xlsx','--json'],1)).error.code,'USAGE');
});

test('no extra pairs give only headers, oversized joins cannot write a partial workbook', t => {
  const a=source('id\n1'), b=source('id\n01');
  assert.equal(extraPairSheets([a,a],audit(a,a))[0].rows.length,1);
  assert.equal(extraPairSheets([a,b],audit(a,b,'js'))[0].rows[0][4],'Projected ID (JS Number)');
  const many='id\n'+'01\n'.repeat(20000);
  const full=source(many);
  assert.equal(extraPairSheets([a,full],audit(a,full))[0].rows.length,20001);
  const {dir,run}=fixture(t,{a:'id\n1\n1',b:many});
  const error=run(['a','--key','id','--against','b','--pairs','private.xlsx','--json'],1);
  assert.equal(JSON.parse(error).error.code,'PAIR_LIMIT');
  assert.equal(existsSync(join(dir,'private.xlsx')),false);
  const long=source('id\n'+'0'.repeat(32000)+'1');
  const repeated=source('id\n'+'1\n'.repeat(2200));
  assert.throws(()=>extraPairSheets([long,repeated],audit(long,repeated)),{code:'WORKBOOK_SIZE'});
});

test('CLI review leaves normal and JSON summaries unchanged and verifies the private workbook', t => {
  const text = 'sensitive_id,note\n00123,private\n123,private\nsensitive-77,private\nsensitive-77,private\n';
  const other = 'ref\n123';
  const { dir, run } = fixture(t, { 'private.csv': text, other });
  const args = ['private.csv', '--key', 'sensitive_id', '--against', 'other', '--right-key', 'ref'];
  const a = source(text);
  const b = source(other);
  const result = audit(a, b);
  const normal = run([...args, '--review', 'private.xlsx']);
  assert.equal(normal, run(args));
  assert.doesNotMatch(normal, /00123/);
  const output = run([...args, '--json', '--fail-on-collision', '--review', 'private-zh.xlsx',
    '--review-lang', 'zh'], 2);
  assert.deepEqual(JSON.parse(output), result.summary);
  for (const [file, lang] of [['private.xlsx', 'en'], ['private-zh.xlsx', 'zh']]) {
    const bytes = readFileSync(join(dir, file));
    verifyWorkbook(bytes, reviewSheets([a, b], result, lang));
    assert.ok(!bytes.includes('private'));
    assert.ok(!bytes.includes('sensitive_id'));
    assert.ok(bytes.includes('sensitive-77'));
  }
  const failure = run([...args, '--json', '--review', 'private.xlsx'], 1);
  assert.equal(JSON.parse(failure).error.code, 'OUTPUT_EXISTS');
  verifyWorkbook(readFileSync(join(dir, 'private.xlsx')), reviewSheets([a, b], result));
});

test('scoped CLI reviews include the group values only in the requested local workbook', t => {
  const first = 'sensitive_team,id,private_note\nsensitive-A,01,private\nsensitive-B,1,private\n,1,private';
  const second = 'ref,private_group\n1,sensitive-A\n1,sensitive-B';
  const { dir, run } = fixture(t, { a: first, b: second });
  const args = ['a', '--key', 'id', '--scope', 'sensitive_team', '--against', 'b',
    '--right-key', 'ref', '--right-scope', 'private_group', '--review', 'private.xlsx', '--json'];
  const output = JSON.parse(run(args));
  const a = { ...source(first, 1), scope: 0 };
  const b = { ...source(second), scope: 1 };
  const result = audit(a, b);
  assert.deepEqual(output, result.summary);
  const bytes = readFileSync(join(dir, 'private.xlsx'));
  verifyWorkbook(bytes, reviewSheets([a, b], result));
  assert.ok(bytes.includes('sensitive-A'));
  assert.ok(!bytes.includes('sensitive-B'));
  assert.ok(!bytes.includes('sensitive_team'));
  assert.ok(!bytes.includes('private'));
});

test('review preserves a literal BOM and requires explicit delimiter choices when ambiguous', t => {
  const { dir, run } = fixture(t, { bom: '\ufeff\ufeff001\n001\n1', ambiguous: '001;3,14\n1;2,71' });
  const args = ['--no-header', '--key', '1', '--review', 'private.xlsx', '--json'];
  const rejected = run(['ambiguous', ...args], 1);
  assert.equal(JSON.parse(rejected).error.code, 'AMBIGUOUS_DELIMITER');
  assert.ok(!existsSync(join(dir, 'private.xlsx')));
  run(['bom', ...args]);
  const a = { ...parseCSV('\ufeff001\n001\n1', { header: false, stripBOM: false }), key: 0 };
  assert.equal(a.rows[0][0], '\ufeff001');
  verifyWorkbook(readFileSync(join(dir, 'private.xlsx')), reviewSheets([a], audit(a)));
});

test('review rejects conflicting exports, bad options and invalid inputs before creating files', t => {
  const { dir, run } = fixture(t, {
    bad: 'id\nsensitive\u0001\nsensitive\u0001',
    ragged: 'id,note\nsensitive',
    large: 'id\n' + 'A\n'.repeat(66666),
  });
  const output = ['--review', 'private.xlsx'];
  for (const args of [
    [...output, '--xlsx', 'full.xlsx'], ['--review', 'out.csv'],
    [...output, '--review-lang', 'unsupported'], ['--review-lang', 'zh'],
  ]) assert.equal(JSON.parse(run(['bad', '--key', 'id', '--json', ...args], 1)).error.code, 'USAGE');
  for (const [file, code] of [['bad', 'CELL_CHARACTER'], ['ragged', 'ROW_WIDTH'], ['large', 'TOO_MANY_CELLS']]) {
    const result = run([file, '--key', 'id', '--json', ...output], 1);
    assert.equal(JSON.parse(result).error.code, code);
  }
  assert.deepEqual(readdirSync(dir).sort(), ['bad', 'large', 'ragged']);
});
