// Select a page of *new* matches in A-line, B-line order. For one A row,
// the B records with the same unconverted key are exactly the records to skip.
// Keep positions, not copies of the text or a materialized join.
const pairLimit = 20000;
function pairError(code, message = code) {
  throw Object.assign(new Error(message), {name:'PairError', code});
}

// First index for which the monotone predicate becomes true, or length.
function firstPosition(length, test) {
  let lo = 0, hi = length;
  while (lo < hi) {
    const mid = Math.floor((lo + hi) / 2);
    if (test(mid)) hi = mid;
    else lo = mid + 1;
  }
  return lo;
}

export function indexExtraPairs(files, report) {
  if (files.length !== 2 || report.summary.files !== 2) pairError('BAD_SOURCE');
  const [a, b] = files;
  const partitions = new Map();
  for (const group of report.groups) {
    if (!group.extra) continue;
    const scope = group.scope ?? null;
    let ids = partitions.get(scope);
    if (!ids) partitions.set(scope, ids = new Map());
    const bucket = {value:group.value, rows:[]};
    for (const {raw} of group.members) ids.set(raw, {bucket, omit:[]});
  }
  const lookup = (file, row) =>
    partitions.get(file.scope == null ? null : row[file.scope])?.get(row[file.key]);
  for (let i = Number(b.hasHeader); i < b.rows.length; i++) {
    const entry = lookup(b, b.rows[i]);
    if (!entry) continue;
    entry.omit.push(entry.bucket.rows.length);
    entry.bucket.rows.push(i);
  }
  const spans = [];
  let total = 0;
  for (let i = Number(a.hasHeader); i < a.rows.length; i++) {
    const entry = lookup(a, a.rows[i]);
    if (!entry) continue;
    const {bucket, omit} = entry;
    const width = bucket.rows.length - omit.length;
    if (!width) continue;
    total += width;
    spans.push({i, end:total, bucket, omit});
  }
  if (total !== report.summary.extraPairs) pairError('BAD_SOURCE');

  function range(offset, size) {
    if (!Number.isSafeInteger(offset) || offset < 0 ||
        !Number.isSafeInteger(size) || size < 1 || size > pairLimit) pairError('BAD_RANGE');
    const result = [];
    const stop = Math.min(total, offset + size);
    let slot = firstPosition(spans.length, k => spans[k].end > offset);
    while (offset < stop) {
      const {i, end, bucket, omit} = spans[slot];
      const start = slot === 0 ? 0 : spans[slot - 1].end;
      for (; offset < Math.min(end, stop); offset++) {
        const rank = offset - start;
        // Exactly omit[k] - k eligible rows precede excluded position k.
        // Skip even a long run of exact matches with a single binary search.
        const skipped = firstPosition(omit.length, k => omit[k] - k > rank);
        const j = bucket.rows[rank + skipped];
        const pair = {
          lineA:a.lines[i], idA:a.rows[i][a.key], lineB:b.lines[j], idB:b.rows[j][b.key],
          value:bucket.value
        };
        if (a.scope != null) pair.scope = a.rows[i][a.scope];
        result.push(pair);
      }
      slot++;
    }
    return result;
  }
  return {total, range, limit:pairLimit};
}

// Export all pairs or none. A page of matches must never look like the complete set.
export function extraPairSheets(files, report, lang = 'en', index = null) {
  const {summary} = report;
  if (files.length !== 2 || summary.files !== 2) pairError('BAD_SOURCE');
  if (summary.extraPairs > pairLimit) {
    pairError('PAIR_LIMIT', 'More than 20,000 extra pairs. Use --review for per-row counts.');
  }
  const zh = lang === 'zh';
  const model = summary.model === 'js' ? 'JS Number' : 'Excel';
  const header = zh
    ? ['A 起始行号','A 原始编号','B 起始行号','B 原始编号','转换值（'+model+'）']
    : ['A line','A original ID','B line','B original ID','Projected ID ('+model+')'];
  if (summary.scoped) header.push(zh ? '分组' : 'Group');
  const rows = [header];
  const pairs = index ?? indexExtraPairs(files, report);
  if (pairs.total !== summary.extraPairs) pairError('BAD_SOURCE');
  let chars = 0;
  for (const p of pairs.range(0, pairLimit)) {
    const row = [String(p.lineA), p.idA, String(p.lineB), p.idB, p.value];
    if (summary.scoped) row.push(p.scope);
    // A single long ID can repeat thousands of times. Bound even the minimum
    // payload before running the workbook writer's exact UTF-8 and XML checks.
    for (const field of row) chars += field.length;
    if (chars > 64 * 1024 * 1024) pairError('WORKBOOK_SIZE', 'The output workbook exceeds 64 MiB.');
    rows.push(row);
  }
  return [{name:'Extra pairs', rows, hasHeader:true}];
}
