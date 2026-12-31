#!/usr/bin/env node
import { closeSync, constants, fstatSync, openSync, readSync, writeFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { decodeCSV, parseCSV } from '../src/csv.mjs';
import { audit } from '../src/audit.mjs';
import { reviewSheets } from '../src/review.mjs';
import { extraPairSheets } from '../src/pairs.mjs';
import { verifyWorkbook, writeWorkbook } from '../src/workbook.mjs';

const help = [
  'CSV KeyCheck | Offline key collision audit',
  '',
  'Usage: node bin/keycheck.mjs FILE --key COLUMN [options]',
  '',
  '  --key COLUMN           Exact header or 1-based index. Force name:1 or index:1.',
  '  --against FILE         Compare with a second file, using the same key by default.',
  '  --right-key COLUMN     Select a different key for the second file.',
  '  --scope COLUMN         Compare IDs only within identical, nonempty text groups.',
  '  --right-scope COLUMN   Override the group column for the second file.',
  '  --no-header            Treat both first rows as data. Use column indices.',
  '  --model MODEL          excel (default) or js.',
  '  --delimiter FORMAT     auto, comma, tab, semicolon or pipe.',
  '  --encoding ENCODING    auto, utf-8, gb18030, utf-16le, utf-16be or windows-1252.',
  '  --right-delimiter FMT  Override the delimiter for the second file.',
  '  --right-encoding ENC   Override the encoding for the second file.',
  '  --json                 Write an anonymous summary to stdout.',
  '  --fail-on-collision    Exit 2 on projected collisions. Errors exit 1.',
  '  --xlsx FILE.xlsx       Save a verified workbook containing all original cells.',
  '  --review FILE.xlsx     Save flagged IDs, lines, extra matches and any groups.',
  '  --pairs FILE.xlsx      Save both source lines for each extra pair, up to 20,000.',
  '  --review-lang LANG     Choose en (default) or zh for --review or --pairs.',
  '                         Choose one export. Existing files are never overwritten.',
  '  -h, --help             Show this help.',
].join('\n');

const flags = {
  key: { type: 'string' },
  against: { type: 'string' },
  'right-key': { type: 'string' },
  scope: { type: 'string' },
  'right-scope': { type: 'string' },
  'no-header': { type: 'boolean' },
  model: { type: 'string' },
  delimiter: { type: 'string' },
  encoding: { type: 'string' },
  'right-delimiter': { type: 'string' },
  'right-encoding': { type: 'string' },
  json: { type: 'boolean' },
  'fail-on-collision': { type: 'boolean' },
  xlsx: { type: 'string' },
  review: { type: 'string' },
  pairs: { type: 'string' },
  'review-lang': { type: 'string' },
  help: { type: 'boolean', short: 'h' },
};

const delimiters = new Map([
  ['auto', 'auto'], ['comma', ','], ['tab', '\t'], ['semicolon', ';'], ['pipe', '|'],
  [',', ','], ['\t', '\t'], ['\\t', '\t'], [';', ';'], ['|', '|'],
]);

class CliError extends Error {
  constructor(code, message) {
    super(message);
    this.code = code;
  }
}

function options(args) {
  let parsed;
  try {
    parsed = parseArgs({ args, options: flags, allowPositionals: true, tokens: true });
  } catch {
    // Node's parser errors can contain option values and local paths.
    throw new CliError('USAGE', 'Unknown option or missing option value. See --help.');
  }
  const { tokens, positionals, values } = parsed;
  const seen = new Set();
  for (const token of tokens) {
    if (token.kind !== 'option') continue;
    if (seen.has(token.name)) throw new CliError('USAGE', 'Supply each option only once.');
    seen.add(token.name);
    const tab = token.value === '\t' && (token.name === 'delimiter' || token.name === 'right-delimiter');
    if (token.value !== undefined && !token.value.trim() && !tab) {
      throw new CliError('USAGE', 'Option values cannot be empty.');
    }
  }
  if (values.help) {
    if (args.length !== 1) throw new CliError('USAGE', 'Use --help on its own.');
    return values;
  }
  if (positionals.length !== 1 || !positionals[0].trim() || !values.key) {
    throw new CliError('USAGE', 'Supply one input file and --key COLUMN. See --help.');
  }
  if (!values.against && (values['right-key'] || values['right-scope'] ||
      values['right-delimiter'] || values['right-encoding'])) {
    throw new CliError('USAGE', 'Options for the second file require --against FILE.');
  }
  if (values['right-scope'] && !values.scope) {
    throw new CliError('USAGE', 'Use --right-scope together with --scope.');
  }
  values.model ??= 'excel';
  if (!['excel', 'js'].includes(values.model)) {
    throw new CliError('USAGE', 'Choose --model excel or --model js.');
  }
  if ([values.xlsx, values.review, values.pairs].filter(Boolean).length > 1) {
    throw new CliError('USAGE', 'Choose one of --xlsx, --review or --pairs for this run.');
  }
  if (values.pairs && !values.against) {
    throw new CliError('USAGE', 'Use --pairs together with --against FILE.');
  }
  if (values['review-lang'] && (!(values.review || values.pairs) || !['en', 'zh'].includes(values['review-lang']))) {
    throw new CliError('USAGE', 'Use --review-lang en or zh together with --review or --pairs.');
  }
  const output = values.xlsx ?? values.review ?? values.pairs;
  if (output && !/\.xlsx$/i.test(output)) {
    throw new CliError('USAGE', 'The workbook output must have an .xlsx extension.');
  }
  return { ...values, file: positionals[0] };
}

function readInput(path, label) {
  let fd;
  try {
    fd = openSync(path, constants.O_RDONLY | (constants.O_NONBLOCK ?? 0));
    const stats = fstatSync(fd);
    if (!stats.isFile()) throw new CliError('FILE_TYPE', label + ' must be a regular file.');
    if (stats.size > 8 * 1024 * 1024) throw new CliError('TOO_LARGE', label + ' exceeds 8 MiB.');
    // Never allocate an unbounded buffer, even if the file grows during the read.
    const bytes = Buffer.alloc(stats.size + 1);
    let offset = 0;
    while (offset < bytes.length) {
      const n = readSync(fd, bytes, offset, bytes.length - offset, null);
      if (!n) break;
      offset += n;
    }
    if (offset !== stats.size) {
      throw new CliError('FILE_CHANGED', label + ' changed during reading. Retry after saving.');
    }
    return bytes.subarray(0, offset);
  } catch (error) {
    if (error instanceof CliError) throw error;
    throw new CliError('READ_FAILED', 'Could not read ' + label + '. Check the path and permissions.');
  } finally {
    if (fd !== undefined) closeSync(fd);
  }
}

function columnIndex(table, selector, label, kind) {
  const column = kind === 'SCOPE' ? 'group' : 'key';
  const forcedIndex = selector.startsWith('index:');
  const forcedName = selector.startsWith('name:');
  const value = forcedIndex ? selector.slice(6) : forcedName ? selector.slice(5) : selector;
  const match = table.hasHeader ? table.rows[0].indexOf(value) : -1;
  if (forcedIndex || (!forcedName && /^\d+$/.test(value))) {
    if (!forcedIndex && match >= 0) {
      throw new CliError(kind + '_AMBIGUOUS', label + ' has a numeric header. Use name:N or index:N.');
    }
    if (!/^[1-9]\d*$/.test(value) || Number(value) > table.headers.length) {
      throw new CliError(kind + '_RANGE', label + ' needs a valid 1-based ' + column + ' column index.');
    }
    return Number(value) - 1;
  }
  if (!table.hasHeader) throw new CliError(kind + '_INDEX', 'Use a 1-based index with --no-header.');
  if (!value.trim() || match < 0) {
    throw new CliError(kind + '_UNKNOWN', label + ' has no matching nonblank ' + column + ' header. Use an exact name or index.');
  }
  if (table.rows[0].lastIndexOf(value) !== match) {
    throw new CliError(kind + '_AMBIGUOUS', label + ' has a duplicate ' + column + ' header. Use a 1-based index.');
  }
  return match;
}

function loadTable(opts, right) {
  const label = right ? 'File B' : 'File A';
  const selector = right ? (opts['right-key'] ?? opts.key) : opts.key;
  const groupSelector = right ? (opts['right-scope'] ?? opts.scope) : opts.scope;
  const encoding = right ? (opts['right-encoding'] ?? opts.encoding) : opts.encoding;
  const format = right ? (opts['right-delimiter'] ?? opts.delimiter) : opts.delimiter;
  const delimiter = delimiters.get(format ?? 'auto');
  if (!delimiter) throw new CliError('INVALID_DELIMITER', 'Unsupported delimiter. See --help.');
  const bytes = readInput(right ? opts.against : opts.file, label);
  let table;
  try {
    const { text } = decodeCSV(bytes, { encoding });
    table = parseCSV(text, { delimiter, header: !opts['no-header'], stripBOM: false });
  } catch (error) {
    if (error.name === 'CSVError') {
      const message = opts.review || opts.pairs ? error.message.replace(/\bline \d+/gi, 'a source line') : error.message;
      throw new CliError(error.code, label + '. ' + message);
    }
    throw error;
  }
  if (table.hasHeader && table.rows.length === 1) {
    throw new CliError('NO_DATA', label + ' has a header but no data. Check --no-header.');
  }
  const key = columnIndex(table, selector, label, 'KEY');
  if (groupSelector === undefined) return { ...table, key };
  const scope = columnIndex(table, groupSelector, label, 'SCOPE');
  if (scope === key) {
    throw new CliError('SCOPE_CONFLICT', label + ' needs different key and group columns.');
  }
  return { ...table, key, scope };
}

function exportWorkbook(opts, files, result) {
  const path = opts.xlsx ?? opts.review ?? opts.pairs;
  let bytes;
  try {
    const review = opts.pairs ? extraPairSheets : reviewSheets;
    const sheets = opts.review || opts.pairs
      ? review(files, result, opts['review-lang'])
      : files.map((file, i) => ({ name: i ? 'File B' : 'File A', rows: file.rows, hasHeader: file.hasHeader }));
    bytes = writeWorkbook(sheets);
    verifyWorkbook(bytes, sheets);
  } catch (error) {
    if (['ReviewError', 'WorkbookError', 'PairError'].includes(error.name)) {
      const message = opts.review || opts.pairs ? error.message.replace(/^Sheet \d+[^:]*: /, '') : error.message;
      throw new CliError(error.code, message);
    }
    throw new CliError('WORKBOOK_FAILED', 'Could not build and verify the workbook.');
  }
  try {
    // Exclusive create, including when two commands race for the same path.
    writeFileSync(path, bytes, { flag: 'wx', mode: 0o600 });
  } catch (error) {
    if (error.code === 'EEXIST') {
      throw new CliError('OUTPUT_EXISTS', 'Output already exists. Choose a new workbook path.');
    }
    throw new CliError('WRITE_FAILED', 'Could not write the workbook. Check the folder and permissions.');
  }
}

// Whitelist aggregate fields so future detailed audit results never reach stdout.
function publicSummary(summary) {
  const result = { model: summary.model };
  const counts = [
    'files', 'rows', 'blankRows', 'distinct', 'projectedDistinct', 'changedRows',
    'unsupportedRows', 'duplicateRows', 'collisionGroups', 'lostKeys', 'affectedRows',
    'exactPairs', 'projectedPairs', 'extraPairs',
  ];
  if (!['excel', 'js'].includes(result.model)) throw new Error();
  if (summary.scoped === true) {
    result.scoped = true;
    counts.push('blankScopeRows');
  }
  for (const field of counts) {
    const value = summary[field];
    if (!Number.isSafeInteger(value) && !(field.endsWith('Pairs') && value === null)) throw new Error();
    result[field] = value;
  }
  return result;
}

function report(s) {
  const lines = [
    'CSV KeyCheck | ' + s.model + ' projection',
    'Files: ' + s.files + '   Rows: ' + s.rows + '   Blank keys: ' + s.blankRows,
    'Distinct keys: ' + s.distinct + ' -> ' + s.projectedDistinct + '   Lost keys: ' + s.lostKeys,
    'Changed rows: ' + s.changedRows + '   Unsupported rows: ' + s.unsupportedRows,
    'Duplicate rows: ' + s.duplicateRows,
    'Collision groups: ' + s.collisionGroups + '   Affected rows: ' + s.affectedRows,
  ];
  if (s.scoped) lines.push('Grouping: exact text   Blank groups with nonempty keys: ' + s.blankScopeRows);
  if (s.files === 2) {
    lines.push('Join pairs: ' + s.exactPairs + ' -> ' + s.projectedPairs + '   Extra pairs: ' + s.extraPairs);
  }
  return lines.join('\n');
}

function run(args) {
  const opts = options(args);
  if (opts.help) return console.log(help);
  const a = loadTable(opts, false);
  const b = opts.against ? loadTable(opts, true) : null;
  const result = audit(a, b, opts.model);
  const summary = publicSummary(result.summary);
  if (opts.xlsx || opts.review || opts.pairs) exportWorkbook(opts, b ? [a, b] : [a], result);
  console.log(opts.json ? JSON.stringify(summary) : report(summary));
  if (opts['fail-on-collision'] && summary.collisionGroups > 0) process.exitCode = 2;
}

const args = process.argv.slice(2);
try {
  run(args);
} catch (error) {
  const failure = error instanceof CliError
    ? { code: error.code, message: error.message }
    : { code: 'AUDIT_FAILED', message: 'The audit could not be completed.' };
  console.error(args.includes('--json') ? JSON.stringify({ error: failure }) : failure.code + ': ' + failure.message);
  process.exitCode = 1;
}
