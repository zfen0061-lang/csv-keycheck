// Small, deliberately narrow OOXML writer. All data, including numeric-looking
// headers, empty cells and formula-like strings, is stored as inline text.
const wbBytesLimit = 64 * 1024 * 1024;
const wbCellLimit = 400000;
const wbEncoder = new TextEncoder();
const wbBadXML = /[\x00-\x08\x0b\x0c\x0e-\x1f\ud800-\udfff\ufffe\uffff]/u;
const wbEscapeLike = /_[xX][0-9A-Fa-f]{4}_/;

function wbFail(code, message, sheet, row, column) {
  let location = sheet ? `Sheet ${sheet}` : '';
  if (row) location += `, row ${row}, column ${column}`;
  const error = new Error(location ? `${location}: ${message}` : message);
  Object.assign(error, { name: 'WorkbookError', code, sheet, row, column });
  throw error;
}

function wbColumn(n) {
  let s = '';
  while (n > 0) {
    n--;
    s = String.fromCharCode(65 + n % 26) + s;
    n = Math.floor(n / 26);
  }
  return s;
}

function wbLayout(sheets) {
  if (!Array.isArray(sheets) || sheets.length < 1 || sheets.length > 3) {
    wbFail('SHEET_COUNT', 'Provide one to three worksheets.');
  }
  const names = new Set();
  let cells = 0;
  return Array.from(sheets, (sheet, i) => {
    const { name, rows, hasHeader = true } = sheet ?? {};
    const index = i + 1;
    if (typeof name !== 'string' || !name.trim() || name.length > 31 ||
        /[\\/?*:[\]\t\n\r]|^'|'$/.test(name) || wbBadXML.test(name) ||
        wbEscapeLike.test(name) || name.toUpperCase() === 'HISTORY' ||
        names.has(name.toUpperCase())) {
      wbFail('SHEET_NAME', 'Choose a valid, unique worksheet name.', index);
    }
    names.add(name.toUpperCase());
    if (typeof hasHeader !== 'boolean') {
      wbFail('SHEET_HEADER', 'hasHeader must be true or false.', index);
    }
    if (!Array.isArray(rows) || !rows.length || rows.length > 1048576) {
      wbFail('ROW_COUNT', 'Expected 1 to 1048576 rows including the header.', index);
    }
    const count = Array.isArray(rows[0]) ? rows[0].length : 0;
    if (!count || count > 16384) {
      wbFail('COLUMN_COUNT', 'Expected 1 to 16384 columns.', index, 1, count ? 16385 : 1);
    }
    cells += count * rows.length;
    if (cells > wbCellLimit) {
      wbFail('TOO_MANY_CELLS', 'The workbook exceeds 400000 cells including headers.', index);
    }
    const columns = Array.from({ length: count }, (_, c) => wbColumn(c + 1));
    const widths = new Array(count).fill(11);
    for (let r = 0; r < rows.length; r++) {
      const row = rows[r];
      if (!Array.isArray(row) || row.length !== count) {
        const badColumn = Array.isArray(row) ? Math.min(count, row.length) + 1 : 1;
        wbFail('ROW_WIDTH', 'All rows must have the same number of cells.', index, r + 1, badColumn);
      }
      for (let c = 0; c < count; c++) {
        const value = row[c];
        if (typeof value !== 'string') {
          wbFail('CELL_TYPE', 'Each cell must be a string.', index, r + 1, c + 1);
        }
        if (value.length > 32767) {
          wbFail('CELL_LENGTH', 'The cell exceeds 32767 UTF-16 code units.', index, r + 1, c + 1);
        }
        if (wbBadXML.test(value)) {
          wbFail('CELL_CHARACTER', 'The cell contains a character unsupported by XML.', index, r + 1, c + 1);
        }
        if (value.includes('\n') && value.split('\n').length > 254) {
          wbFail('CELL_LINES', 'Excel allows at most 253 line feeds per cell.', index, r + 1, c + 1);
        }
        // Approximate the longest visible line, leaving space for filter buttons.
        if (widths[c] >= 50) continue;
        let line = 0;
        for (const ch of value) {
          if (ch === '\r' || ch === '\n') line = 0;
          else line += ch === '\t' ? 4 : ch >= '\u2e80' ? 2 : 1;
          widths[c] = Math.max(widths[c], Math.min(50, line + (hasHeader && !r ? 5 : 2)));
          if (widths[c] >= 50) break;
        }
      }
    }
    return { name, rows, hasHeader, index, columns, widths, range: `A1:${columns.at(-1)}${rows.length}` };
  });
}

const wbXml = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
const wbMain = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
const wbOffice = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const wbPackage = 'http://schemas.openxmlformats.org/package/2006/relationships';
const wbMime = 'application/vnd.openxmlformats-officedocument.spreadsheetml';
const wbEntities = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;', '\r': '&#13;' };
const wbUnescape = Object.fromEntries(Object.entries(wbEntities).map(([ch, s]) => [s, ch]));
const wbTextTag = '<t xml:space="preserve">';

function wbEscape(value) {
  return value.replace(/[&<>"'\r]/g, ch => wbEntities[ch]);
}

function wbText(value) {
  const text = wbEscape(value);
  if (!wbEscapeLike.test(text)) return wbTextTag + text + '</t>';
  // In an OOXML ST_Xstring, Excel may interpret _x0041_ as "A". An encoded
  // underscore (_x005F_) in inline text is read literally by some readers.
  // Split after the underscore so no individual text run contains an escape.
  const runs = text.split(/(?<=_)(?=[xX][0-9a-fA-F]{4}_)/);
  return runs.map(run => '<r>' + wbTextTag + run + '</t></r>').join('');
}

const wbStyles = wbXml + `<styleSheet xmlns="${wbMain}">
<fonts count="2">
<font><sz val="11"/><color rgb="FF19383B"/><name val="Calibri"/></font>
<font><b/><sz val="11"/><color rgb="FFFFFFFF"/><name val="Calibri"/></font>
</fonts>
<fills count="4">
<fill><patternFill patternType="none"/></fill>
<fill><patternFill patternType="gray125"/></fill>
<fill><patternFill patternType="solid"><fgColor rgb="FF14635F"/><bgColor indexed="64"/></patternFill></fill>
<fill><patternFill patternType="solid"><fgColor rgb="FFF0F8F7"/><bgColor indexed="64"/></patternFill></fill>
</fills>
<borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>
<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>
<cellXfs count="4">
<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>
${[2, 0, 3].map(fill =>
  `<xf numFmtId="49" fontId="${fill === 2 ? 1 : 0}" fillId="${fill}" borderId="0" xfId="0" applyFont="1" applyFill="1" applyNumberFormat="1" applyAlignment="1"><alignment vertical="center" wrapText="1"/></xf>`
).join('\n')}
</cellXfs>
<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>
</styleSheet>`;

function wbEntries(layout) {
  const relation = (id, type, target) =>
    `<Relationship Id="rId${id}" Type="${wbOffice}/${type}" Target="${target}"/>`;
  const relationships = items => wbXml + `<Relationships xmlns="${wbPackage}">${items}</Relationships>`;
  const part = (path, type) => `<Override PartName="/xl/${path}" ContentType="${wbMime}.${type}+xml"/>`;
  const path = s => `worksheets/sheet${s.index}.xml`;
  const types = wbXml + '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
    '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
    '<Default Extension="xml" ContentType="application/xml"/>' +
    part('workbook.xml', 'sheet.main') + part('styles.xml', 'styles') +
    layout.map(s => part(path(s), 'worksheet')).join('') + '</Types>';
  const book = wbXml + `<workbook xmlns="${wbMain}" xmlns:r="${wbOffice}">` +
    '<bookViews><workbookView/></bookViews><sheets>' +
    layout.map(s => `<sheet name="${wbEscape(s.name)}" sheetId="${s.index}" r:id="rId${s.index}"/>`).join('') +
    '</sheets></workbook>';
  const links = layout.map(s => relation(s.index, 'worksheet', path(s))).join('') +
    relation(layout.length + 1, 'styles', 'styles.xml');
  return [
    ['[Content_Types].xml', types],
    ['_rels/.rels', relationships(relation(1, 'officeDocument', 'xl/workbook.xml'))],
    ['xl/workbook.xml', book],
    ['xl/_rels/workbook.xml.rels', relationships(links)],
    ['xl/styles.xml', wbStyles],
    ...layout.map(s => ['xl/' + path(s), s]),
  ];
}

function wbStart(sheet) {
  const cols = sheet.widths.map((w, i) =>
    `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`).join('');
  const view = sheet.hasHeader
    ? '<sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/>' +
      '<selection pane="bottomLeft" activeCell="A2" sqref="A2"/></sheetView></sheetViews>'
    : '';
  return wbXml + `<worksheet xmlns="${wbMain}"><dimension ref="${sheet.range}"/>` +
    view +
    `<sheetFormatPr defaultRowHeight="16"/><cols>${cols}</cols><sheetData>`;
}

function wbEnd(sheet) {
  const filter = sheet.hasHeader && sheet.rows.length > 1 ? `<autoFilter ref="${sheet.range}"/>` : '';
  return '</sheetData>' + filter + '</worksheet>';
}

function wbCellStart(column, row, hasHeader) {
  const style = hasHeader && row === 1 ? 1 : 2 + (hasHeader ? row % 2 : (row - 1) % 2);
  return `<c r="${column}${row}" s="${style}" t="inlineStr"><is>`;
}

// Split only between cells. A large workbook never needs one huge XML string
// and a second complete UTF-8 copy in memory at the same time during writing.
function* wbChunks(sheet) {
  if (typeof sheet === 'string') {
    yield sheet;
    return;
  }
  let xml = wbStart(sheet);
  for (let r = 0; r < sheet.rows.length; r++) {
    xml += `<row r="${r + 1}">`;
    for (let c = 0; c < sheet.columns.length; c++) {
      xml += wbCellStart(sheet.columns[c], r + 1, sheet.hasHeader) + wbText(sheet.rows[r][c]) + '</is></c>';
      if (xml.length >= 65536) {
        yield xml;
        xml = '';
      }
    }
    xml += '</row>';
  }
  yield xml + wbEnd(sheet);
}

// A ZIP with stored (uncompressed) entries, deterministic timestamps, UTF-8
// filenames and no extensions. Sizes and CRCs are present in both headers.
const wbCrcTable = Uint32Array.from({ length: 256 }, (_, n) => {
  for (let k = 0; k < 8; k++) n = (n >>> 1) ^ ((n & 1) ? 0xedb88320 : 0);
  return n;
});

function wbCrc(bytes, start = 0) {
  let n = ~start;
  for (let i = 0; i < bytes.length; i++) n = (n >>> 8) ^ wbCrcTable[(n ^ bytes[i]) & 255];
  return (~n) >>> 0;
}

function wbHeader(name, size, crc, offset, central) {
  const filename = wbEncoder.encode(name);
  const base = central ? 46 : 30;
  const bytes = new Uint8Array(base + filename.length);
  const view = new DataView(bytes.buffer);
  const d = central ? 2 : 0;
  view.setUint32(0, central ? 0x02014b50 : 0x04034b50, true);
  if (central) {
    view.setUint16(4, 20, true);
    view.setUint32(42, offset, true);
  }
  view.setUint16(4 + d, 20, true);
  view.setUint16(6 + d, 0x0800, true);
  view.setUint16(12 + d, 0x0021, true); // 1980-01-01
  view.setUint32(14 + d, crc, true);
  view.setUint32(18 + d, size, true);
  view.setUint32(22 + d, size, true);
  view.setUint16(26 + d, filename.length, true);
  bytes.set(filename, base);
  return bytes;
}

function wbFooter(count, size, offset) {
  const bytes = new Uint8Array(22);
  const view = new DataView(bytes.buffer);
  view.setUint32(0, 0x06054b50, true);
  view.setUint16(8, count, true);
  view.setUint16(10, count, true);
  view.setUint32(12, size, true);
  view.setUint32(16, offset, true);
  return bytes;
}

/** Write 1–3 rectangular sheets of strings. Set hasHeader: false on a sheet
 * to keep row one unstyled as a header, unfrozen and without autofilter. */
export function writeWorkbook(sheets) {
  const entries = wbEntries(wbLayout(sheets));
  const parts = [];
  const directory = [];
  let length = 0;
  let directorySize = 0;
  for (const [path, content] of entries) {
    let size = 0;
    let crc = 0;
    const chunks = [];
    for (const xml of wbChunks(content)) {
      const bytes = wbEncoder.encode(xml);
      size += bytes.length;
      if (length + size + directorySize + 22 > wbBytesLimit) {
        wbFail('WORKBOOK_SIZE', 'The output workbook exceeds 64 MiB. Export fewer rows or columns.');
      }
      chunks.push(bytes);
      crc = wbCrc(bytes, crc);
    }
    const local = wbHeader(path, size, crc, length, false);
    const central = wbHeader(path, size, crc, length, true);
    parts.push(local, ...chunks);
    directory.push(central);
    directorySize += central.length;
    length += local.length + size;
  }
  const total = length + directorySize + 22;
  if (total > wbBytesLimit) wbFail('WORKBOOK_SIZE', 'The output workbook exceeds 64 MiB.');
  const result = new Uint8Array(total);
  let offset = 0;
  for (const part of [...parts, ...directory, wbFooter(entries.length, directorySize, length)]) {
    result.set(part, offset);
    offset += part.length;
  }
  return result;
}

function wbCheckSheet(data, sheet) {
  // Decode incrementally, so a single non-ASCII cell doesn't require a
  // second, UTF-16-sized copy of a potentially 64 MiB sheet.
  const decoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });
  let cursor = 0;
  let xml = '';
  let pos = 0;
  let row = 1;
  let column = 1;
  function invalid() {
    wbFail('WORKBOOK_MISMATCH', 'Stored cell or worksheet layout differs from the source.', sheet.index, row, column);
  }
  function refill() {
    const end = Math.min(cursor + 65536, data.length);
    try {
      xml = xml.slice(pos) + decoder.decode(data.subarray(cursor, end), { stream: end < data.length });
    } catch {
      invalid();
    }
    pos = 0;
    cursor = end;
  }
  function has(tag) {
    while (pos + tag.length > xml.length && cursor < data.length) refill();
    return xml.startsWith(tag, pos);
  }
  function expect(tag) {
    if (!has(tag)) invalid();
    pos += tag.length;
  }
  function readText() {
    expect(wbTextTag);
    let end = xml.indexOf('<', pos);
    while (end < 0) {
      if (cursor >= data.length || xml.length - pos > 32767 * 6) invalid();
      refill();
      end = xml.indexOf('<', pos);
    }
    const raw = xml.slice(pos, end);
    pos = end;
    expect('</t>');
    const value = raw.replace(/&(?:amp|lt|gt|quot|apos|#13);/g, s => wbUnescape[s]);
    if (wbEscapeLike.test(raw) || wbEscape(value) !== raw) invalid();
    return value;
  }

  expect(wbStart(sheet));
  for (let r = 0; r < sheet.rows.length; r++) {
    row = r + 1;
    column = 1;
    expect(`<row r="${row}">`);
    for (let c = 0; c < sheet.columns.length; c++) {
      column = c + 1;
      expect(wbCellStart(sheet.columns[c], row, sheet.hasHeader));
      let value = '';
      if (has('<r>')) {
        do {
          expect('<r>');
          value += readText();
          expect('</r>');
        } while (has('<r>'));
      } else {
        value = readText();
      }
      if (value !== sheet.rows[r][c]) invalid();
      expect('</is></c>');
    }
    expect('</row>');
  }
  expect(wbEnd(sheet));
  if (pos !== xml.length || cursor !== data.length) invalid();
}

/**
 * Read back only this writer's freshly generated bytes. Not an XLSX importer.
 * Never use with third-party or untrusted archives. CRC checks detect accidental
 * corruption. The cell comparison also checks the actual source text and type.
 * Row and cell totals include all headers and explicit empty cells.
 */
export function verifyWorkbook(bytes, sheets) {
  const invalid = () => wbFail('WORKBOOK_INVALID', 'Generated workbook is incomplete or corrupt.');
  if (!(bytes instanceof Uint8Array) || bytes.length > wbBytesLimit || bytes.length < 22) invalid();
  const entries = wbEntries(wbLayout(sheets));
  const counts = { sheets: 0, rows: 0, cells: 0 };
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const directory = [];
  function check(offset, expected) {
    if (offset + expected.length > bytes.length) invalid();
    for (let i = 0; i < expected.length; i++) {
      if (bytes[offset + i] !== expected[i]) invalid();
    }
    return offset + expected.length;
  }

  let offset = 0;
  for (const [name, content] of entries) {
    if (offset + 30 > bytes.length) invalid();
    const crc = view.getUint32(offset + 14, true);
    const size = view.getUint32(offset + 18, true);
    directory.push(wbHeader(name, size, crc, offset, true));
    const start = check(offset, wbHeader(name, size, crc, offset, false));
    offset = start + size;
    if (offset > bytes.length) invalid();
    const data = bytes.subarray(start, offset);
    if (wbCrc(data) !== crc) invalid();
    if (typeof content === 'string') {
      if (check(start, wbEncoder.encode(content)) !== offset) invalid();
    } else {
      wbCheckSheet(data, content);
      counts.sheets++;
      counts.rows += content.rows.length;
      counts.cells += content.rows.length * content.columns.length;
    }
  }
  const start = offset;
  for (const record of directory) offset = check(offset, record);
  offset = check(offset, wbFooter(entries.length, offset - start, start));
  if (offset !== bytes.length) invalid();
  return counts;
}
