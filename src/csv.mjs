// One parser for pasted text, uploaded files and the CLI. No type inference.
const csvLimits = { bytes: 8 * 1024 * 1024, records: 100001, columns: 256, cells: 400000 };
const csvDelimiters = [',', '\t', ';', '|'];
const csvEncodings = ['utf-8', 'gb18030', 'utf-16le', 'utf-16be', 'windows-1252'];

function csvFail(code, message, line = 1) {
  // Messages may be copied into issues. Never interpolate a field or an option.
  const error = new Error(message);
  error.name = 'CSVError';
  error.code = code;
  error.line = line;
  throw error;
}

function csvCheckSize(bytes) {
  if (bytes > csvLimits.bytes) csvFail('TOO_LARGE', 'CSV exceeds the 8 MiB limit.');
}

function csvBOM(bytes) {
  const [a, b, c, d] = bytes;
  if ((a === 0xff && b === 0xfe && c === 0 && d === 0) ||
      (a === 0 && b === 0 && c === 0xfe && d === 0xff)) {
    csvFail('UNSUPPORTED_ENCODING', 'UTF-32 is unsupported. Save the file as UTF-8.');
  }
  if (a === 0xef && b === 0xbb && c === 0xbf) return 'utf-8';
  if (a === 0xff && b === 0xfe) return 'utf-16le';
  if (a === 0xfe && b === 0xff) return 'utf-16be';
  return null;
}

// Count CRLF as one physical line, including within quoted fields.
function csvNextLine(text, index) {
  return index + (text[index] === '\r' && text[index + 1] === '\n' ? 2 : 1);
}

function csvCheckText(text) {
  const index = text.search(/[\0\uD800-\uDFFF]/u);
  if (index < 0) return;
  let line = 1;
  for (let i = 0; i < index;) {
    if (text[i] === '\r' || text[i] === '\n') {
      line++;
      i = csvNextLine(text, i);
    } else {
      i++;
    }
  }
  if (text[index] === '\0') {
    csvFail('NUL_CHARACTER', `Unexpected NUL at line ${line}. Check the encoding or select UTF-16LE/BE.`, line);
  }
  csvFail('INVALID_UNICODE', `Invalid Unicode at line ${line}. Save the file as UTF-8.`, line);
}

// Some Node 20 builds decode the C1 range as ISO-8859-1. Use the same mapping
// on every runtime. See https://encoding.spec.whatwg.org/index-windows-1252.txt
function csvWindows1252(bytes) {
  const mapping = [
    0x20ac,0x81,0x201a,0x192,0x201e,0x2026,0x2020,0x2021,
    0x2c6,0x2030,0x160,0x2039,0x152,0x8d,0x17d,0x8f,
    0x90,0x2018,0x2019,0x201c,0x201d,0x2022,0x2013,0x2014,
    0x2dc,0x2122,0x161,0x203a,0x153,0x9d,0x17e,0x178,
  ];
  const buffer = new Uint16Array(8192);
  const parts = [];
  for (let offset=0; offset<bytes.length; offset+=buffer.length) {
    const len = Math.min(bytes.length-offset,buffer.length);
    for (let i=0; i<len; i++) {
      const value=bytes[offset+i];
      buffer[i]=value>=128 && value<160 ? mapping[value-128] : value;
    }
    parts.push(String.fromCharCode(...buffer.subarray(0,len)));
  }
  return parts.join('');
}

/** Decode a file without silently substituting malformed bytes or guessing a legacy encoding. */
export function decodeCSV(bytes, options = {}) {
  if (!(bytes instanceof Uint8Array)) csvFail('INPUT_TYPE', 'CSV bytes must be a Uint8Array.');
  csvCheckSize(bytes.byteLength);
  const { encoding = 'auto' } = options ?? {};
  if (encoding !== 'auto' && !csvEncodings.includes(encoding)) {
    csvFail('INVALID_ENCODING', 'Select a supported CSV encoding.');
  }
  const bom = csvBOM(bytes);
  if (bom && encoding !== 'auto' && bom !== encoding) {
    csvFail('ENCODING_MISMATCH', 'The selected encoding conflicts with the file BOM. Select Auto.');
  }
  const selected = encoding === 'auto' ? (bom ?? 'utf-8') : encoding;
  if (selected === 'windows-1252') {
    const text = csvWindows1252(bytes);
    csvCheckText(text);
    return { text, encoding: selected };
  }
  let decoder;
  try {
    decoder = new TextDecoder(selected, { fatal: true });
  } catch {
    csvFail('UNSUPPORTED_ENCODING', 'This runtime lacks the selected decoder. Save the file as UTF-8.');
  }
  let text;
  try {
    text = decoder.decode(bytes);
  } catch {
    const hint = encoding === 'auto' && !bom
      ? 'Not valid UTF-8. Select GB18030 or another encoding manually.'
      : 'Invalid bytes for the selected encoding. Check the file or save it as UTF-8.';
    csvFail('DECODE_ERROR', hint);
  }
  csvCheckText(text);
  return { text, encoding: selected };
}

// Sample 32 nonempty records, continuing when multiple delimiters still give
// consistent widths. A decimal comma can otherwise win over the real delimiter.
function csvDetectDelimiter(text) {
  const samples = [];
  let counts = [0, 0, 0, 0];
  let candidates = [0, 1, 2, 3];
  function record() {
    if (samples.length < 32) samples.push(counts);
    candidates = candidates.filter(n => counts[n] > 0 && counts[n] === samples[0][n]);
    counts = [0, 0, 0, 0];
  }
  // A quoted field can touch only a record boundary or its own delimiter.
  function atQuote(ch) {
    if (ch !== undefined && ch !== '\r' && ch !== '\n') {
      candidates = candidates.filter(n => csvDelimiters[n] === ch);
    }
  }
  let quoted = false;
  let start = 0;
  let fieldStart = true;
  let i = 0;
  for (; i < text.length && (samples.length < 32 || candidates.length > 1); i++) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"') {
        if (text[i + 1] === '"') i++;
        else {
          quoted = false;
          atQuote(text[i + 1]);
        }
      }
      continue;
    }
    if (ch === '\r' || ch === '\n') {
      if (i > start) record();
      start = csvNextLine(text, i);
      i = start - 1;
      fieldStart = true;
      continue;
    }
    if (fieldStart && ch === '"') {
      quoted = true;
      atQuote(text[i - 1]);
    }
    const column = csvDelimiters.indexOf(ch);
    if (column >= 0) counts[column]++;
    fieldStart = column >= 0;
  }
  if (i === text.length && start < text.length) record();
  if (candidates.length > 1 && !quoted && samples.length) {
    csvFail('AMBIGUOUS_DELIMITER', 'Multiple delimiters give consistent columns. Select comma, tab, semicolon or pipe explicitly.');
  }
  if (candidates.length === 1) return csvDelimiters[candidates[0]];
  // For ragged or malformed input, keep the best sample so parsing can report
  // a physical line number and a specific error.
  const first = samples.find(row => row.some(count => count > 0));
  if (!first) return ',';
  let best = 0;
  let consistency = 0;
  for (let i = 0; i < first.length; i++) {
    if (!first[i]) continue;
    const matches = samples.filter(row => row[i] === first[i]).length;
    if (matches > consistency || (matches === consistency && first[i] > first[best])) {
      best = i;
      consistency = matches;
    }
  }
  return csvDelimiters[best];
}

function csvDisplayHeaders(first, hasHeader) {
  const used = new Set();
  return first.map((raw, i) => {
    const label = (hasHeader && raw.trim().replace(/\s+/gu, ' ')) || `Column ${i + 1}`;
    let name = label;
    for (let suffix = 2; used.has(name); suffix++) name = `${label} (${suffix})`;
    used.add(name);
    return name;
  });
}

/**
 * rows and lines always include the header when present. Only physically empty
 * lines outside quotes are skipped. A whitespace-only field is real data.
 * Use stripBOM: false after decodeCSV, which already handles the file BOM.
 */
export function parseCSV(text, options = {}) {
  if (typeof text !== 'string') csvFail('INPUT_TYPE', 'CSV input must be text.');
  const { delimiter: requested = 'auto', header = true, stripBOM = true } = options ?? {};
  if (requested !== 'auto' && !csvDelimiters.includes(requested)) {
    csvFail('INVALID_DELIMITER', 'Select comma, tab, semicolon or pipe as the delimiter.');
  }
  if (typeof header !== 'boolean') csvFail('INVALID_HEADER', 'Header must be true or false.');
  if (typeof stripBOM !== 'boolean') csvFail('INVALID_BOM_OPTION', 'stripBOM must be true or false.');
  csvCheckSize(text.length);
  // Each UTF-16 code unit needs at most three UTF-8 bytes.
  if (text.length > csvLimits.bytes / 3) csvCheckSize(new TextEncoder().encode(text).length);
  if (stripBOM && text.charCodeAt(0) === 0xfeff) text = text.slice(1);
  csvCheckText(text);
  if (/^sep=[^\r\n](?:\r\n?|\n|$)/iu.test(text)) {
    csvFail('SEP_DIRECTIVE', 'Remove the first sep= directive from a copy of the file, then select the delimiter explicitly.');
  }
  const delimiter = requested === 'auto' ? csvDetectDelimiter(text) : requested;
  const rows = [];
  const lines = [];
  let line = 1;
  let i = 0;
  let cells = 0;
  while (i < text.length) {
    if (text[i] === '\r' || text[i] === '\n') {
      i = csvNextLine(text, i);
      line++;
      continue;
    }
    if (rows.length >= csvLimits.records) {
      csvFail('TOO_MANY_ROWS', `Line ${line} exceeds the 100,001 record limit, including the header.`, line);
    }
    const rowLine = line;
    const row = [];
    for (;;) {
      if (row.length >= csvLimits.columns) {
        csvFail('TOO_MANY_COLUMNS', `Record starting on line ${rowLine} exceeds 256 columns.`, rowLine);
      }
      if (++cells > csvLimits.cells) {
        csvFail('TOO_MANY_CELLS', `Record starting on line ${rowLine} exceeds the 400,000 cell limit.`, rowLine);
      }
      if (text[i] === '"') {
        const openingLine = line;
        let start = ++i;
        let escaped = false;
        let chunks;
        while (i < text.length) {
          if (text[i] === '"') {
            if (text[i + 1] !== '"') break;
            escaped = true;
            i += 2;
            // Bound temporary allocations and flatten quote-heavy strings.
            // Split only after a complete escape, never inside a quote pair.
            if (i - start >= 65536) {
              chunks ??= [];
              chunks.push(text.slice(start, i).split('""').join('"'));
              start = i;
              escaped = false;
            }
          } else if (text[i] === '\r' || text[i] === '\n') {
            i = csvNextLine(text, i);
            line++;
          } else {
            i++;
          }
        }
        if (i === text.length) {
          csvFail('UNCLOSED_QUOTE', `Unclosed quoted field starting on line ${openingLine}.`, openingLine);
        }
        let value = text.slice(start, i++);
        if (escaped) value = value.replace(/""/g, '"');
        if (chunks) {
          chunks.push(value);
          value = chunks.join('');
        }
        row.push(value);
        if (i < text.length && text[i] !== delimiter && text[i] !== '\r' && text[i] !== '\n') {
          csvFail('AFTER_QUOTE', `Expected a separator or line break after the closing quote on line ${line}.`, line);
        }
      } else {
        const start = i;
        while (i < text.length && text[i] !== delimiter && text[i] !== '\r' && text[i] !== '\n') {
          if (text[i] === '"') {
            csvFail('UNEXPECTED_QUOTE', `Unexpected quote in an unquoted field on line ${line}.`, line);
          }
          i++;
        }
        row.push(text.slice(start, i));
      }
      if (text[i] !== delimiter) break;
      i++; // At EOF, one final empty field still belongs to this row.
    }
    if (rows.length && row.length !== rows[0].length) {
      csvFail('ROW_WIDTH', `Record starting on line ${rowLine} has ${row.length} columns. Expected ${rows[0].length}. Check the delimiter.`, rowLine);
    }
    rows.push(row);
    lines.push(rowLine);
    if (i < text.length) {
      i = csvNextLine(text, i);
      line++;
    }
  }
  if (!rows.length) csvFail('EMPTY_INPUT', 'CSV has no records.');
  return { rows, lines, headers: csvDisplayHeaders(rows[0], header), delimiter, hasHeader: header };
}

/** Lossless fixture serializer. Always quote, even a one-column empty record. */
export function encodeCSV(rows, delimiter = ',') {
  if (!csvDelimiters.includes(delimiter)) csvFail('INVALID_DELIMITER', 'Unsupported CSV delimiter.');
  return rows.map(row => row.map(value => `"${value.replace(/"/g, '""')}"`).join(delimiter)).join('\r\n');
}
