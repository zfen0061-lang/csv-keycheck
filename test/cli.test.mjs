import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmdirSync, truncateSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { verifyWorkbook } from '../src/workbook.mjs';

const cli = fileURLToPath(new URL('../bin/keycheck.mjs', import.meta.url));

function fixture(t, files = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'keycheck-private-'));
  t.after(() => {
    for (const name of readdirSync(dir)) unlinkSync(join(dir, name));
    rmdirSync(dir);
  });
  for (const [name, data] of Object.entries(files)) writeFileSync(join(dir, name), data);
  function run(args, status = 0) {
    const result = spawnSync(process.execPath, [cli, ...args], {
      cwd: dir, encoding: 'utf8', timeout: 15000, windowsHide: true,
    });
    assert.ifError(result.error);
    const output = result.stdout + result.stderr;
    assert.equal(result.status, status, output);
    assert.doesNotMatch(output, /private|secret|[\w-]+\.(?:csv|xlsx)|file:\/\/|node:internal/i);
    assert.ok(!output.includes(dir));
    if (status === 1) {
      assert.equal(result.stdout, '');
      assert.ok(result.stderr.trim());
      return result.stderr;
    }
    assert.equal(result.stderr, '');
    assert.ok(result.stdout.trim());
    return result.stdout;
  }
  function errorCode(args) {
    return JSON.parse(run([...args, '--json'], 1)).error.code;
  }
  return { dir, run, errorCode };
}

const shared = {
  'private A.csv': 'private_id,note\n001,secret\n1,=SUM(A1)\n',
  'private B.csv': 'private_ref,tag\n1,secret\n',
};
const leftArgs = ['private A.csv', '--key', 'private_id'];
const pairArgs = [...leftArgs, '--against', 'private B.csv', '--right-key', 'private_ref'];

test('help can be read without a file', () => {
  const result = spawnSync(process.execPath, [cli, '--help'], { encoding: 'utf8', windowsHide: true });
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /--right-key/);
  assert.match(result.stdout, /--scope/);
  assert.match(result.stdout, /--right-scope/);
  assert.match(result.stdout, /--fail-on-collision/);
  assert.match(result.stdout, /--xlsx/);
});

test('scoped audits expose only the grouping flag and count of excluded blank groups', t => {
  const { run } = fixture(t, {
    a: 'private_team,id\nprivate-A,001\nprivate-A,1\nprivate-B,1\n,001\n,\nprivate-B,',
    b: 'ref,secret_group\n1,private-A\n001,private-B\n,private-A\n1,',
  });
  const args = ['a', '--key', 'id', '--scope', 'private_team', '--against', 'b',
    '--right-key', 'ref', '--right-scope', 'secret_group'];
  assert.deepEqual(JSON.parse(run([...args, '--json', '--fail-on-collision'], 2)), {
    model: 'excel', files: 2, rows: 10, blankRows: 3, scoped: true, blankScopeRows: 2,
    distinct: 4, projectedDistinct: 2, changedRows: 2, unsupportedRows: 0, duplicateRows: 0,
    collisionGroups: 2, lostKeys: 2, affectedRows: 5, exactPairs: 1, projectedPairs: 3, extraPairs: 2,
  });
  assert.match(run(args), /Grouping: exact text.*Blank groups with nonempty keys: 2/);
});

test('the default scope selector resolves by name in each file and compares unmodified text', t => {
  const { run } = fixture(t, {
    a: 'id,private_team\n001,01\n001,X\n001,Y \n001, \n001,é\n001,__proto__',
    b: 'private_team,id\n1,1\nx,1\nY,1\n ,001\ne\u0301,1\n__proto__,001',
  });
  const args = ['a', '--key', 'id', '--against', 'b', '--model', 'js', '--fail-on-collision', '--json'];
  assert.equal(JSON.parse(run(args, 2)).collisionGroups, 1);
  const s = JSON.parse(run([...args, '--scope', 'private_team']));
  assert.equal(s.distinct, 10);
  assert.equal(s.projectedDistinct, 10);
  assert.equal(s.exactPairs, 2);
  assert.equal(s.projectedPairs, 2);
  assert.equal(s.duplicateRows, 0);
  assert.equal(s.blankScopeRows, 0);
  assert.equal(s.collisionGroups, 0);
});

test('headerless scopes support different column positions without modifying source exports', t => {
  const { run, dir } = fixture(t, { a: 'private,01\nsecret,1', b: '1,private\n1,secret' });
  const left = ['a', '--key', '2', '--scope', '1', '--no-header', '--json'];
  const single = JSON.parse(run(left));
  assert.equal(single.scoped, true);
  assert.equal(single.collisionGroups, 0);
  assert.equal(single.extraPairs, null);
  const s = JSON.parse(run([...left, '--against', 'b', '--right-key', '1',
    '--right-scope', '2', '--xlsx', 'private.xlsx']));
  assert.equal(s.exactPairs, 1);
  assert.equal(s.extraPairs, 1);
  verifyWorkbook(readFileSync(join(dir, 'private.xlsx')), [
    { name: 'File A', hasHeader: false, rows: [['private', '01'], ['secret', '1']] },
    { name: 'File B', hasHeader: false, rows: [['1', 'private'], ['1', 'secret']] },
  ]);
});

test('scope selection rejects missing, ambiguous and overlapping columns before export', t => {
  const { run, errorCode, dir } = fixture(t, {
    a: 'id,private_team\n001,X', b: 'id,other\n1,X', duplicate: 'id,secret,secret\n1,X,Y',
    numeric: 'id,1\n1,X',
  });
  const key = ['--key', 'id'];
  const left = ['a', ...key, '--scope', 'private_team'];
  const pair = [...left, '--against', 'b'];
  assert.equal(errorCode([...left, '--right-scope', 'other']), 'USAGE');
  assert.equal(errorCode(['a', ...key, '--against', 'b', '--right-scope', 'other']), 'USAGE');
  assert.equal(errorCode(['a', ...key, '--scope', 'index:1']), 'SCOPE_CONFLICT');
  assert.equal(errorCode([...pair, '--right-scope', '1', '--review', 'private.xlsx']), 'SCOPE_CONFLICT');
  assert.ok(!existsSync(join(dir, 'private.xlsx')));
  assert.equal(errorCode(pair), 'SCOPE_UNKNOWN');
  assert.equal(errorCode(['duplicate', ...key, '--scope', 'secret']), 'SCOPE_AMBIGUOUS');
  assert.equal(errorCode(['numeric', ...key, '--scope', '1']), 'SCOPE_AMBIGUOUS');
  assert.equal(JSON.parse(run(['numeric', ...key, '--scope', 'name:1', '--json'])).scoped, true);
  assert.equal(errorCode(['a', ...key, '--scope', '0']), 'SCOPE_RANGE');
  assert.equal(errorCode(['a', '--no-header', '--key', '1', '--scope', 'private_team']), 'SCOPE_INDEX');
});

test('JSON is one anonymous, allowlisted summary with explicit null pair counts', t => {
  const { run } = fixture(t, shared);
  const body = run([...leftArgs, '--json']);
  assert.equal(body.trim().split('\n').length, 1);
  const summary = JSON.parse(body);
  assert.deepEqual(Object.keys(summary).sort(), [
    'model', 'files', 'rows', 'blankRows', 'distinct', 'projectedDistinct', 'changedRows',
    'unsupportedRows', 'duplicateRows', 'collisionGroups', 'lostKeys', 'affectedRows',
    'exactPairs', 'projectedPairs', 'extraPairs',
  ].sort());
  assert.equal(summary.model, 'excel');
  assert.equal(summary.files, 1);
  assert.equal(summary.rows, 2);
  assert.equal(summary.collisionGroups, 1);
  assert.equal(summary.exactPairs, null);
  assert.equal(summary.projectedPairs, null);
  assert.equal(summary.extraPairs, null);
  assert.match(run(leftArgs), /Collision groups: 1/);
});

test('two files support different keys, a collision gate and verified text export together', t => {
  const { dir, run } = fixture(t, shared);
  const out = 'private copy.xlsx';
  const summary = JSON.parse(run([...pairArgs, '--model', 'excel', '--json',
    '--fail-on-collision', '--xlsx', out], 2));
  assert.equal(summary.files, 2);
  assert.equal(summary.rows, 3);
  assert.equal(summary.exactPairs, 1);
  assert.equal(summary.projectedPairs, 2);
  assert.equal(summary.extraPairs, 1);
  const sheets = [
    { name: 'File A', rows: [['private_id', 'note'], ['001', 'secret'], ['1', '=SUM(A1)']], hasHeader: true },
    { name: 'File B', rows: [['private_ref', 'tag'], ['1', 'secret']], hasHeader: true },
  ];
  assert.deepEqual(verifyWorkbook(readFileSync(join(dir, out)), sheets), { sheets: 2, rows: 5, cells: 10 });
  assert.match(run(pairArgs), /Extra pairs: 1/);
});

test('exact duplicates alone do not trip the gate and the second key defaults to the first', t => {
  const { run } = fixture(t, { a: 'id\nA\nA\n', b: 'id\nA\n' });
  const summary = JSON.parse(run(['a', '--key=id', '--against', 'b', '--fail-on-collision', '--json']));
  assert.equal(summary.collisionGroups, 0);
  assert.equal(summary.exactPairs, 2);
  assert.equal(summary.extraPairs, 0);
});

test('headerless JS audit uses 1-based indices, retaining row one as data in the workbook', t => {
  const rows = [['private', '9007199254740992'], ['secret', '9007199254740993']];
  const { run, dir, errorCode } = fixture(t, { a: rows.map(r => r.join('\t')).join('\n') });
  const args = ['a', '--no-header', '--delimiter', 'tab', '--model', 'js'];
  const summary = JSON.parse(run([...args, '--key', '2', '--json', '--xlsx', 'a.xlsx',
    '--fail-on-collision'], 2));
  assert.equal(summary.model, 'js');
  assert.equal(summary.rows, 2);
  assert.equal(summary.collisionGroups, 1);
  verifyWorkbook(readFileSync(join(dir, 'a.xlsx')), [{ name: 'File A', rows, hasHeader: false }]);
  assert.equal(errorCode([...args, '--key', 'private']), 'KEY_INDEX');
});

test('both files accept independent encoding and delimiter overrides', t => {
  const { run, errorCode } = fixture(t, {
    a: Buffer.concat([Buffer.from('id;tag\nA;'), Buffer.from([0xd6, 0xd0, 0xce, 0xc4])]),
    b: Buffer.from('id|tag\nA|🌐', 'utf16le'),
  });
  assert.equal(errorCode(['a', '--key', 'id']), 'DECODE_ERROR');
  const summary = JSON.parse(run(['a', '--key', 'id', '--against', 'b', '--json',
    '--encoding', 'gb18030', '--delimiter', 'semicolon',
    '--right-encoding', 'utf-16le', '--right-delimiter', 'pipe']));
  assert.equal(summary.exactPairs, 1);
});

test('ambiguous or missing headers require explicit disambiguation', t => {
  const { run, errorCode } = fixture(t, {
    duplicate: 'private,private\n1,3\n2,3', numeric: 'x,1\na,b\nc,b', blank: ',x\n1,2',
  });
  assert.equal(errorCode(['duplicate', '--key', 'private']), 'KEY_AMBIGUOUS');
  assert.equal(errorCode(['duplicate', '--key', 'private (2)']), 'KEY_UNKNOWN');
  assert.equal(errorCode(['blank', '--key', 'Column 1']), 'KEY_UNKNOWN');
  assert.equal(errorCode(['numeric', '--key', '1']), 'KEY_AMBIGUOUS');
  assert.equal(JSON.parse(run(['numeric', '--key', 'name:1', '--json'])).distinct, 1);
  assert.equal(JSON.parse(run(['numeric', '--key', 'index:1', '--json'])).distinct, 2);
  assert.equal(JSON.parse(run(['duplicate', '--key', '2', '--json'])).distinct, 1);
  for (const invalid of ['0', '03', '3', 'index:2.5', '12345678901234567890']) {
    assert.equal(errorCode(['duplicate', '--key', invalid]), 'KEY_RANGE');
  }
});

test('auto delimiter ambiguity cannot silently pass the collision gate', t => {
  const { run, dir, errorCode } = fixture(t, {
    a: '001;3,14\n1;1,15',
    b: 'id\tcity,province\n001\tHangzhou,Zhejiang\n1\tNanjing,Jiangsu',
    c: 'id\n001',
    sep: '\ufeffsep=;\r\nid;note\r\n001;secret\r\n1;private',
  });
  const args = ['a', '--key', '1', '--no-header', '--fail-on-collision'];
  assert.equal(errorCode([...args, '--xlsx', 'never.xlsx']), 'AMBIGUOUS_DELIMITER');
  assert.ok(!existsSync(join(dir, 'never.xlsx')));
  assert.equal(JSON.parse(run([...args, '--delimiter', 'semicolon', '--json'], 2)).collisionGroups, 1);
  assert.equal(errorCode(['c', '--key', '1', '--against', 'b']), 'AMBIGUOUS_DELIMITER');
  for (const value of ['tab', '\\t', '\t']) {
    const paired = ['c', '--key', 'id', '--against', 'b', '--right-delimiter', value, '--json'];
    assert.equal(JSON.parse(run(paired)).extraPairs, 1);
  }
  assert.equal(JSON.parse(run(['b', '--key', '1', '--delimiter', '\t', '--json'])).collisionGroups, 1);
  assert.equal(errorCode(['sep', '--key', '1', '--delimiter', 'semicolon']), 'SEP_DIRECTIVE');
});

test('literal numeric headers and the first U+FEFF after a BOM remain distinguishable', t => {
  const { run, dir, errorCode } = fixture(t, {
    a: '0,01,999\nx,001,y\nz,1,y',
    bom: '\ufeff\ufeff001\n001',
  });
  for (const header of ['0', '01', '999']) {
    assert.equal(errorCode(['a', '--key', header]), 'KEY_AMBIGUOUS');
  }
  assert.equal(JSON.parse(run(['a', '--key', 'name:01', '--json'])).collisionGroups, 1);
  const summary = JSON.parse(run(['bom', '--key', '1', '--no-header', '--xlsx', 'bom.xlsx', '--json']));
  assert.equal(summary.distinct, 2);
  assert.equal(summary.duplicateRows, 0);
  verifyWorkbook(readFileSync(join(dir, 'bom.xlsx')), [
    { name: 'File A', rows: [['\ufeff001'], ['001']], hasHeader: false },
  ]);
});

test('malformed inputs, missing files and oversize files fail without revealing paths or data', t => {
  const { dir, run, errorCode } = fixture(t, {
    empty: '', header: 'private,header', ragged: 'private,header\nsecret',
    huge: '', binary: 'id\nprivate\0secret',
  });
  truncateSync(join(dir, 'huge'), 8 * 1024 * 1024 + 1);
  for (const [name, code] of Object.entries({
    empty: 'EMPTY_INPUT', header: 'NO_DATA', ragged: 'ROW_WIDTH', huge: 'TOO_LARGE',
    binary: 'NUL_CHARACTER', 'private missing.csv': 'READ_FAILED',
  })) {
    assert.equal(errorCode([name, '--key', 'private']), code);
  }
  assert.match(run(['ragged', '--key', 'private'], 1), /line 2/);
  assert.match(run(['private missing.csv', '--key', 'secret'], 1), /READ_FAILED/);
});

test('invalid options and right-only flags are rejected without echoing user values', t => {
  const { errorCode } = fixture(t, shared);
  for (const args of [
    [], ['private A.csv'], [...leftArgs, 'private B.csv'], [...leftArgs, '--key', '2'],
    [...leftArgs, '--private'], [...leftArgs, '--right-key', 'secret'],
    [...leftArgs, '--model', 'secret'], [...leftArgs, '--xlsx', 'private.csv'],
    [...leftArgs, '--right-encoding', 'utf-8'], [...leftArgs, '--against', ''],
  ]) assert.equal(errorCode(args), 'USAGE');
  assert.equal(errorCode([...leftArgs, '--encoding', 'private']), 'INVALID_ENCODING');
  assert.equal(errorCode([...leftArgs, '--delimiter', 'private']), 'INVALID_DELIMITER');
});

test('never overwrite a file and never create output after validation fails', t => {
  const { dir, errorCode } = fixture(t, {
    ...shared, 'private.xlsx': 'original', 'bad.csv': 'id,note\n1,secret\u0001',
  });
  assert.equal(errorCode([...leftArgs, '--xlsx', 'private.xlsx']), 'OUTPUT_EXISTS');
  assert.equal(readFileSync(join(dir, 'private.xlsx'), 'utf8'), 'original');
  assert.equal(errorCode(['bad.csv', '--key', 'id', '--xlsx', 'bad.xlsx']), 'CELL_CHARACTER');
  assert.ok(!existsSync(join(dir, 'bad.xlsx')));
  assert.equal(errorCode([...leftArgs, '--xlsx', join('no-private-folder', 'out.xlsx')]), 'WRITE_FAILED');
});
