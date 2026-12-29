import test from 'node:test';
import assert from 'node:assert/strict';
import { decodeCSV, encodeCSV, parseCSV } from '../src/csv.mjs';

const bytes = (...values) => Uint8Array.from(values);
const utf8 = text => new TextEncoder().encode(text);
const sizeLimit = 8 * 1024 * 1024;

test('Windows-1252 punctuation stays consistent across runtime and buffer boundaries', () => {
  const all = new Uint8Array(8191 + 32).fill(65);
  for (let i=0; i<32; i++) all[8191+i]=128+i;
  assert.equal(decodeCSV(all, {encoding:'windows-1252'}).text,
    'A'.repeat(8191) + '€\u0081‚ƒ„…†‡ˆ‰Š‹Œ\u008dŽ\u008f\u0090‘’“”•–—˜™š›œ\u009džŸ');
});

function fails(operation, code, line = 1) {
  assert.throws(operation, error => {
    assert.equal(error.name, 'CSVError');
    assert.equal(error.code, code);
    assert.equal(error.line, line);
    assert.doesNotMatch(error.message, /secret|private/i);
    assert.ok(error.message.length > 10);
    return true;
  });
}

test('keeps original data and header strings with no trimming, typing or normalization', () => {
  const input = '\ufeff  key ,id,emoji,amount,note\n 001 ,12345678901234567890,🌐,1.2000,"e\u0301"\n';
  assert.deepEqual(parseCSV(input), {
    rows: [
      ['  key ', 'id', 'emoji', 'amount', 'note'],
      [' 001 ', '12345678901234567890', '🌐', '1.2000', 'e\u0301'],
    ],
    lines: [1, 2],
    headers: ['key', 'id', 'emoji', 'amount', 'note'],
    delimiter: ',',
    hasHeader: true,
  });
});

test('line numbers refer to physical starts across mixed line breaks and quoted breaks', () => {
  const result = parseCSV('\r\nid,label\r\n\r1,"a\r\nb\nc\rd"\n2,"He said ""yes"""\r\n\n3,');
  assert.deepEqual(result.lines, [2, 4, 8, 10]);
  assert.deepEqual(result.rows, [
    ['id', 'label'],
    ['1', 'a\r\nb\nc\rd'],
    ['2', 'He said "yes"'],
    ['3', ''],
  ]);
});

test('only physically empty lines are skipped, including at EOF', () => {
  const one = parseCSV('\nkey\n \n""\r\n\n" "\n\r\n');
  assert.deepEqual(one.lines, [2, 3, 4, 6]);
  assert.deepEqual(one.rows, [['key'], [' '], [''], [' ']]);
  const many = parseCSV('a,b,c\n,,\n,"",\n,,');
  assert.deepEqual(many.rows.slice(1), Array.from({ length: 3 }, () => ['', '', '']));
  assert.deepEqual(parseCSV('id\n').rows, [['id']]);
  for (const value of ['', '\ufeff', '\r\n\n\r']) fails(() => parseCSV(value), 'EMPTY_INPUT');
});

test('display labels stay unique across duplicates, generated names and suffix collisions', () => {
  const row = ['id', 'id', 'id (2)', '', 'Column 4', ' ', 'a\n b', 'a b', '__proto__'];
  const { headers, rows } = parseCSV(encodeCSV([row]));
  assert.deepEqual(rows[0], row);
  assert.deepEqual(headers, ['id', 'id (2)', 'id (2) (2)', 'Column 4', 'Column 4 (2)',
    'Column 6', 'a b', 'a b (2)', '__proto__']);
  assert.equal(new Set(headers).size, row.length);
});

test('headerless mode uses positional labels without losing the first record', () => {
  const result = parseCSV('A|A\nB|C', { header: false });
  assert.deepEqual(result.headers, ['Column 1', 'Column 2']);
  assert.deepEqual(result.lines, [1, 2]);
  assert.deepEqual(result.rows[0], ['A', 'A']);
  assert.equal(result.hasHeader, false);
  assert.equal(result.delimiter, '|');
});

test('detects all supported separators outside quoted data, including multiline headers', () => {
  for (const delimiter of [',', '\t', ';', '|']) {
    const rows = [['a\nb', 'value'], ['1', ',,;\t|""\r\n'], ['2', '中文']];
    const result = parseCSV(encodeCSV(rows, delimiter));
    assert.equal(result.delimiter, delimiter);
    assert.deepEqual(result.rows, rows);
    assert.deepEqual(result.lines, [1, 3, 5]);
  }
  assert.equal(parseCSV('id;price\n1;9,99\n2;3,50').delimiter, ';');
  assert.equal(parseCSV('code,unit|price\n1|9\n2|3').delimiter, '|');
  assert.equal(parseCSV('"a,b"\n"1;2"').delimiter, ',');
  assert.deepEqual(parseCSV('x,y\n1,2', { delimiter: '\t' }).rows, [['x,y'], ['1,2']]);
});

test('auto mode refuses equally consistent separators including decimal commas', () => {
  for (const text of [
    'id;city,province\n001;Hangzhou,Zhejiang\n1;Nanjing,Jiangsu',
    'id\tcity,province,country\r\n001\tHangzhou,Zhejiang,China\r\n1\tNanjing,Jiangsu,China\r\n',
    '\r\nid|city,province\n\n001|A,B\n1|C,D',
    '001;3,14\n1;1,15',
    'A,B;C|D\tE',
  ]) fails(() => parseCSV(text, { header: false }), 'AMBIGUOUS_DELIMITER');
  const decimal = '001;3,14\n1;1,15';
  assert.deepEqual(parseCSV(decimal, { delimiter: ';', header: false }).rows, [['001', '3,14'], ['1', '1,15']]);
  assert.deepEqual(parseCSV(decimal, { delimiter: ',', header: false }).rows, [['001;3', '14'], ['1;1', '15']]);
});

test('automatic delimiter selection uses later evidence and quoted field boundaries', () => {
  const ambiguous = '001;3,14\r\n'.repeat(1000);
  fails(() => parseCSV(ambiguous), 'AMBIGUOUS_DELIMITER');
  assert.equal(parseCSV(ambiguous + '002;2').delimiter, ';');
  assert.equal(parseCSV(ambiguous + '14,2\r\n').delimiter, ',');
  assert.equal(parseCSV('id;city,province\n"001";A,B\n"1";C,D').delimiter, ';');
  assert.equal(parseCSV('id,city;province\n001;A,"north""west"\n1;B,"city"').delimiter, ',');
  assert.equal(parseCSV('city,province;id\nA,B;"001"\nC,D;"1"').delimiter, ';');
});

test('Excel sep= directives cannot silently become ordinary data or headers', () => {
  for (const prefix of ['sep=;', 'SEP=,', 'Sep=|', '\ufeffsep=\t', 'sep=:']) {
    for (const lineEnd of ['\n', '\r', '\r\n']) {
      const text = prefix + lineEnd + 'id;note\n001;private\n1;secret';
      fails(() => parseCSV(text), 'SEP_DIRECTIVE');
      fails(() => parseCSV(text, { header: false, delimiter: ';' }), 'SEP_DIRECTIVE');
    }
  }
  assert.equal(parseCSV('"sep=;"\nother').rows[0][0], 'sep=;');
  assert.equal(parseCSV('id\nsep=a').rows[1][0], 'sep=a');
  assert.equal(parseCSV('sep=field,value\n1,2').rows[0][0], 'sep=field');
});

test('the file BOM is removed once and another leading U+FEFF stays in the first field', () => {
  const source = '\ufeff\ufeff001\n001';
  const expected = [['\ufeff001'], ['001']];
  assert.deepEqual(parseCSV(source).rows, expected);
  for (const bytes of [utf8(source), Buffer.from(source, 'utf16le'), Buffer.from(source, 'utf16le').swap16()]) {
    const { text } = decodeCSV(bytes);
    assert.deepEqual(parseCSV(text, { stripBOM: false }).rows, expected);
  }
  fails(() => parseCSV('id\n1', { stripBOM: 'no' }), 'INVALID_BOM_OPTION');
});

test('strict errors refer to the correct line and do not copy sensitive cells', () => {
  fails(() => parseCSV('a,b\n"secret\nvalue",y\rprivate'), 'ROW_WIDTH', 4);
  fails(() => parseCSV('id\nsecret,private'), 'ROW_WIDTH', 2);
  fails(() => parseCSV('id\nprivate"secret'), 'UNEXPECTED_QUOTE', 2);
  fails(() => parseCSV('id\n"private\nsecret" '), 'AFTER_QUOTE', 3);
  fails(() => parseCSV('id,label\r"private\nsecret","missing\n'), 'UNCLOSED_QUOTE', 3);
  fails(() => parseCSV('id,label\n"private","secret""'), 'UNCLOSED_QUOTE', 2);
  fails(() => parseCSV('id\r\nprivate\nsecret\0'), 'NUL_CHARACTER', 3);
  fails(() => parseCSV('id\rsecret\ud800'), 'INVALID_UNICODE', 2);
  fails(() => parseCSV('id\r\n\udc00'), 'INVALID_UNICODE', 2);
});

test('unsupported options and inputs produce consistent, private errors', () => {
  fails(() => parseCSV(null), 'INPUT_TYPE');
  fails(() => parseCSV('a', { delimiter: 'secret' }), 'INVALID_DELIMITER');
  fails(() => parseCSV('a', { header: 'private' }), 'INVALID_HEADER');
  fails(() => decodeCSV([0x41]), 'INPUT_TYPE');
  fails(() => decodeCSV(bytes(), { encoding: 'secret' }), 'INVALID_ENCODING');
  fails(() => encodeCSV([['private']], 'secret'), 'INVALID_DELIMITER');
});

test('auto selects valid UTF-8 and BOM-indicated UTF-16 LE/BE, including byte views', () => {
  for (const text of ['abc', '中文', '🌐', '']) {
    assert.deepEqual(decodeCSV(utf8(text)), { text, encoding: 'utf-8' });
    assert.deepEqual(decodeCSV(utf8('\ufeff' + text)), { text, encoding: 'utf-8' });
  }
  assert.deepEqual(decodeCSV(bytes(0, 0xff, 0xfe, 0x2d, 0x4e, 0).subarray(1, 5)),
    { text: '中', encoding: 'utf-16le' });
  assert.deepEqual(decodeCSV(bytes(0xfe, 0xff, 0x4e, 0x2d)),
    { text: '中', encoding: 'utf-16be' });
  assert.equal(decodeCSV(bytes(0x41, 0), { encoding: 'utf-16le' }).text, 'A');
  assert.equal(decodeCSV(bytes(0, 0x41), { encoding: 'utf-16be' }).text, 'A');
  assert.equal(decodeCSV(Buffer.from('abc')).text, 'abc');
});

test('legacy encodings require explicit selection and decoding is fatal on malformed sequences', () => {
  const chinese = bytes(0xd6, 0xd0, 0xce, 0xc4);
  fails(() => decodeCSV(chinese), 'DECODE_ERROR');
  assert.throws(() => decodeCSV(chinese), /GB18030/);
  assert.deepEqual(decodeCSV(chinese, { encoding: 'gb18030' }), { text: '中文', encoding: 'gb18030' });
  assert.deepEqual(decodeCSV(bytes(0x80, 0x93, 0x94, 0xe9), { encoding: 'windows-1252' }),
    { text: '€“”é', encoding: 'windows-1252' });
  fails(() => decodeCSV(bytes(0x81), { encoding: 'gb18030' }), 'DECODE_ERROR');
  fails(() => decodeCSV(bytes(0xc0, 0xaf)), 'DECODE_ERROR');
  fails(() => decodeCSV(bytes(0xff, 0xfe, 0x41)), 'DECODE_ERROR');
  fails(() => decodeCSV(bytes(0x00, 0x41)), 'NUL_CHARACTER');
  fails(() => decodeCSV(bytes(0xff, 0xfe, 0x41, 0), { encoding: 'utf-8' }), 'ENCODING_MISMATCH');
  fails(() => decodeCSV(bytes(0xff, 0xfe, 0, 0)), 'UNSUPPORTED_ENCODING');
  fails(() => decodeCSV(bytes(0, 0, 0xfe, 0xff)), 'UNSUPPORTED_ENCODING');
});

test('inclusive file and UTF-8 text byte limit is 8 MiB, including multibyte text', () => {
  fails(() => decodeCSV(new Uint8Array(sizeLimit + 1)), 'TOO_LARGE');
  fails(() => parseCSV('a'.repeat(sizeLimit + 1)), 'TOO_LARGE');
  const text = 'id\n' + 'é'.repeat((sizeLimit - 4) / 2) + 'a';
  assert.equal(parseCSV(decodeCSV(utf8(text)).text).rows[1][0].length, text.length - 3);
  fails(() => parseCSV(text + 'a'), 'TOO_LARGE');
});

test('record, column and cell caps are inclusive and count the header', () => {
  const columns = ','.repeat(255);
  assert.equal(parseCSV(columns).rows[0].length, 256);
  fails(() => parseCSV(columns + ','), 'TOO_MANY_COLUMNS');
  const records = 'a\n'.repeat(100001);
  assert.equal(parseCSV(records).rows.length, 100001);
  fails(() => parseCSV(records + '\nx'), 'TOO_MANY_ROWS', 100003);
  const cells = (','.repeat(249) + '\n').repeat(1600);
  assert.equal(parseCSV(cells).rows.length, 1600);
  fails(() => parseCSV(cells + 'x'), 'TOO_MANY_CELLS', 1601);
});

test('long runs of escaped quotes remain lossless across chunk boundaries', () => {
  const rows = [['id'], ['"'.repeat(32768)], ['a' + '"'.repeat(65537) + '\r\n""中'], ['end']];
  const result = parseCSV(encodeCSV(rows));
  assert.deepEqual(result.rows, rows);
  assert.deepEqual(result.lines, [1, 2, 3, 5]);
});

test('seeded round trips cover quoted punctuation, empty data and all line endings', () => {
  let seed = 12345;
  const choose = max => {
    seed = (Math.imul(1664525, seed) + 1013904223) >>> 0;
    return seed % max;
  };
  const tokens = [' ', ',', ';', '\t', '|', '"', '\n', '\r', '\r\n', '中文', '🌐', '0', '\ufeff', ''];
  for (const delimiter of [',', '\t', ';', '|']) {
    for (let k = 0; k < 25; k++) {
      const width = 1 + choose(8);
      const rows = Array.from({ length: 10 }, () => Array.from({ length: width }, () =>
        Array.from({ length: choose(16) }, () => tokens[choose(tokens.length)]).join('')));
      const text = encodeCSV(rows, delimiter);
      assert.deepEqual(parseCSV(text).rows, rows);
      assert.deepEqual(parseCSV(text, { delimiter, header: false }).rows, rows);
    }
  }
});
