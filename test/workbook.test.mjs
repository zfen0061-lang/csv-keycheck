import { test } from 'node:test';
import assert from 'node:assert/strict';
import { writeWorkbook, verifyWorkbook } from '../src/workbook.mjs';

const table = (rows, name = 'File A') => [{ name, rows }];
const bytes = value => Buffer.from(value, 'utf8');

test('preserves blank, literal and formula-like fields with explicit text formats', () => {
  const values = [
    '', ' ', ' 00 ', '00000000000000000012345', '2026-01-10', '1.2E+7',
    '中文🤔', 'a\nb', '\t1\r\n', '=1+1', '+42', '-2', '@SUM(A:A)',
    'https://example.test/', '"\'&<t></t>', '&amp; &lt; &#13;', '</is></c><f>1</f>',
  ];
  const sheets = table([values, values.toReversed()], '表格 "A" & B');
  const result = writeWorkbook(sheets);
  assert.ok(result instanceof Uint8Array);
  assert.deepEqual(writeWorkbook(sheets), result);
  const xml = Buffer.from(result).toString('utf8');
  assert.equal(xml.match(/t="inlineStr"/g).length, values.length * 2);
  assert.match(xml, /<t xml:space="preserve"><\/t>/);
  assert.match(xml, /<t xml:space="preserve">=1\+1<\/t>/);
  assert.match(xml, /numFmtId="49"/);
  assert.match(xml, /&lt;f&gt;1&lt;\/f&gt;/);
  assert.match(xml, /&amp;amp; &amp;lt; &amp;#13;/);
  assert.match(xml, /&#13;\n/);
  assert.doesNotMatch(xml, /<f[ >]|<hyperlink|<externalLink|<drawing|<v>/);
  assert.deepEqual(verifyWorkbook(result, sheets), { sheets: 1, rows: 2, cells: values.length * 2 });
});

test('keeps literal OOXML escapes intact without an escape in any single text run', () => {
  const values = ['_x0041_', '_x005F_', 'x005F_', '_x0000_', '_x000D_', '_X000a_',
    '_x005F_x0041_', '_x0041__x0042_', ' _x0041_x0042_ ', '_xaBcD_', '_xFFF_'];
  const sheets = table([values]);
  const result = writeWorkbook(sheets);
  const xml = Buffer.from(result).toString();
  assert.match(xml, /_<\/t><\/r><r><t xml:space="preserve">x0041_/);
  assert.doesNotMatch(xml, /_x[0-9a-f]{4}_/i);
  assert.equal(verifyWorkbook(result, sheets).cells, values.length);
});

test('checks multiple sheets, wide columns, explicit dimensions, filters and frozen headers', () => {
  const row = Array.from({ length: 28 }, (_, i) => String(i).padStart(20, '0'));
  const sheets = [
    ...table([row, row]), ...table([['id'], ['01'], ['02']], 'File B'), ...table([['header only']], 'IDs'),
  ];
  const result = writeWorkbook(sheets);
  const xml = Buffer.from(result).toString();
  assert.equal(xml.match(/state="frozen"/g).length, 3);
  assert.equal(xml.match(/<autoFilter /g).length, 2);
  assert.match(xml, /<autoFilter ref="A1:AB2"\/>/);
  assert.match(xml, /<dimension ref="A1:A1"\/>/);
  assert.match(xml, /<c r="AA2"/);
  assert.match(xml, /<col min="1" max="1" width="25" customWidth="1"\/>/);
  const padded = Buffer.concat([Buffer.alloc(7), result, Buffer.alloc(12)]);
  assert.deepEqual(verifyWorkbook(padded.subarray(7, -12), sheets), { sheets: 3, rows: 6, cells: 60 });
});

test('a headerless sheet keeps row one as ordinary data with no freeze or filter', () => {
  const raw = { name: 'IDs', rows: [['0001'], ['0002']], hasHeader: false };
  const result = writeWorkbook([raw]);
  const xml = Buffer.from(result).toString();
  assert.doesNotMatch(xml, /<pane |<autoFilter /);
  assert.match(xml, /<c r="A1" s="2" t="inlineStr"><is><t xml:space="preserve">0001<\/t>/);
  assert.match(xml, /<c r="A2" s="3"/);
  assert.deepEqual(verifyWorkbook(result, [raw]), { sheets: 1, rows: 2, cells: 2 });
  assert.throws(() => verifyWorkbook(result, [{ ...raw, hasHeader: true }]), { code: 'WORKBOOK_MISMATCH' });
  assert.throws(() => writeWorkbook([{ ...raw, hasHeader: 'no' }]), { code: 'SHEET_HEADER' });
  const mixed = [...table([['ID'], ['001']]), raw];
  assert.equal(verifyWorkbook(writeWorkbook(mixed), mixed).cells, 4);
});

test('handles Excel column and text boundaries and multi-chunk CRCs', () => {
  const sheets = [
    ...table([['a'.repeat(32767), '\n'.repeat(253), '🌟'.repeat(16383) + '0', '<'.repeat(32767)]]),
    ...table([Array(16384).fill('')], 'File B'),
    ...table([['中'.repeat(32767), '🌟'.repeat(16383), '"'.repeat(32767), '_x0041_'.repeat(4500)]], 'IDs'),
  ];
  const result = writeWorkbook(sheets);
  assert.ok(Buffer.from(result).includes(bytes('<c r="XFD1"')));
  assert.deepEqual(verifyWorkbook(result, sheets), { sheets: 3, rows: 3, cells: 16392 });
});

test('rejects invalid sheet names and dimensions before writing', () => {
  for (const name of ['', '  ', "'name", "name'", 'History', 'a\nb', '0'.repeat(32),
    'a/b', 'a\\b', 'a?', 'a*', 'a:', 'a[', 'a]', 'a\u0000', '_x0041_']) {
    assert.throws(() => writeWorkbook(table([['']], name)), { code: 'SHEET_NAME', sheet: 1 });
  }
  const example = table([['']]);
  for (const bad of [null, [], Array(4).fill(example[0])]) {
    assert.throws(() => writeWorkbook(bad), { code: 'SHEET_COUNT' });
  }
  assert.throws(() => writeWorkbook([...example, ...table([['']], 'fILE A')]), { code: 'SHEET_NAME', sheet: 2 });
  for (const bad of [null, [], Array(1048577)]) {
    assert.throws(() => writeWorkbook(table(bad)), { code: 'ROW_COUNT' });
  }
  for (const bad of [[], Array(16385), null]) {
    assert.throws(() => writeWorkbook(table([bad])), { code: 'COLUMN_COUNT' });
  }
  const many = Array(200001).fill(['']);
  assert.throws(() => writeWorkbook([...table(many), ...table(many, 'B')]), { code: 'TOO_MANY_CELLS', sheet: 2 });
  assert.throws(() => writeWorkbook(table([['a', 'b'], ['c']])), { code: 'ROW_WIDTH', row: 2, column: 2 });
  assert.throws(() => writeWorkbook(table([['a'], ['b', 'c']])), { code: 'ROW_WIDTH', row: 2, column: 2 });
});

test('refuses invalid cells with coordinates, never including the source field in diagnostics', () => {
  const bad = [
    [null, 'CELL_TYPE'], [12, 'CELL_TYPE'], [undefined, 'CELL_TYPE'], [false, 'CELL_TYPE'],
    ['password\u0000', 'CELL_CHARACTER'], ['secret\ud800', 'CELL_CHARACTER'],
    ['secret\udfff', 'CELL_CHARACTER'], ['secret\ufffe', 'CELL_CHARACTER'],
    ['\x0b', 'CELL_CHARACTER'], ['\n'.repeat(254), 'CELL_LINES'],
    ['a'.repeat(32768), 'CELL_LENGTH'], ['😀'.repeat(16384), 'CELL_LENGTH'],
  ];
  for (const [value, code] of bad) {
    const sheets = [...table([['id']]), ...table([['key', 'text'], ['123', value]], 'B')];
    assert.throws(() => writeWorkbook(sheets), error => {
      assert.match(error.message, /Sheet 2, row 2, column 2/);
      assert.doesNotMatch(error.message, /secret|password/);
      return error.code === code && error.sheet === 2 && error.row === 2 && error.column === 2;
    });
  }
});

test('rejects damaged ZIP payloads, headers, offsets, checksums and unexpected bytes', () => {
  const sheets = table([['id'], ['0007']]);
  const data = Buffer.from(writeWorkbook(sheets));
  const directory = data.indexOf(Buffer.from([0x50, 0x4b, 0x01, 0x02]));
  const payload = data.indexOf(bytes('0007'));
  assert.ok(payload > 0 && directory > payload);
  const check = candidate => assert.throws(() => verifyWorkbook(candidate, sheets), { code: 'WORKBOOK_INVALID' });
  for (const position of [0, 8, 14, 18, 25, 33, payload, directory, directory + 16,
    directory + 42, data.length - 22, data.length - 1]) {
    const damaged = Buffer.from(data);
    damaged[position] ^= 0xff;
    check(damaged);
  }
  for (const bad of [null, new Uint8Array(), data.subarray(0, -1), Buffer.concat([data, bytes('!')])]) check(bad);
  assert.throws(() => verifyWorkbook(data, table([['id'], ['0008']])), {
    code: 'WORKBOOK_MISMATCH', sheet: 1, row: 2, column: 1,
  });
  assert.throws(() => verifyWorkbook(data, table([['id'], ['0007']], 'B')), { code: 'WORKBOOK_INVALID' });
});

test('still checks exact values when modified data has valid CRCs', () => {
  const sheets = table([['id'], ['00000123']]);
  const data = Buffer.from(writeWorkbook(sheets));
  const position = data.indexOf(bytes('00000123'));
  const local = data.lastIndexOf(Buffer.from([0x50, 0x4b, 0x03, 0x04]), position);
  const central = data.lastIndexOf(Buffer.from([0x50, 0x4b, 0x01, 0x02]));
  const start = local + 30 + data.readUInt16LE(local + 26);
  const end = start + data.readUInt32LE(local + 18);
  assert.ok(local > 0 && start < position && position < end && end < central);
  data[position + 7] = 52;
  let crc = -1;
  for (const b of data.subarray(start, end)) {
    crc ^= b;
    for (let i = 0; i < 8; i++) crc = (crc >>> 1) ^ ((crc & 1) ? 0xedb88320 : 0);
  }
  data.writeUInt32LE(~crc >>> 0, local + 14);
  data.writeUInt32LE(~crc >>> 0, central + 16);
  assert.throws(() => verifyWorkbook(data, sheets), { code: 'WORKBOOK_MISMATCH', row: 2, column: 1 });
  assert.equal(verifyWorkbook(data, table([['id'], ['00000124']])).cells, 2);
});
