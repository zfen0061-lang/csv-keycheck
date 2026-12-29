// Key equality is exact, case-sensitive string equality. Only ASCII digit strings
// are projected. Blank means exactly "", never whitespace, "0" or a missing row.
const onlyDigits = /^[0-9]+$/;
const numericLike = /^[+-]?(?:\d[\d,.]*|[.]\d+)(?:[eE][+-]?\d+)?$/;
const models = new Set(['excel', 'js']);

function auditError(code, message) {
  throw Object.assign(new Error(message), { code });
}

function convert(raw, model) {
  if (!onlyDigits.test(raw)) {
    const trimmed = raw.trim();
    const uncertain = raw !== trimmed || numericLike.test(trimmed);
    return { value: raw, reason: uncertain ? 'unsupported' : 'literal' };
  }
  // Removing zeros as text avoids a lossy intermediate Number in the Excel model.
  const digits = raw.replace(/^0+/, '') || '0';
  if (digits.length > 308) return { value: raw, reason: 'unsupported' };
  const leading = digits !== raw;
  let value, loss;
  if (model === 'excel') {
    value = digits.slice(0, 15).padEnd(digits.length, '0');
    loss = 'precision';
  } else {
    // Render the *stored integer*, not the shortest decimal that round-trips.
    // Non-negative integers in our 308-digit range always have finite projections.
    value = BigInt(Number(digits)).toString();
    loss = 'rounding';
  }
  const reason = value !== digits ? (leading ? 'both' : loss) : leading ? 'zeros' : 'same';
  return { value, reason };
}

export function project(raw, model = 'excel') {
  if (!models.has(model)) auditError('BAD_MODEL', 'Select excel or js.');
  if (typeof raw !== 'string') auditError('BAD_KEY', 'A key must be a string.');
  return convert(raw, model);
}

// Find one concrete A × B pair that had different original keys. The first two
// distinct B keys suffice for every possible A. This is linear even for a group
// with hundreds of thousands of keys and billions of implied pairs.
function witness(members) {
  const left = members.find(m => m.a);
  const right = members.find(m => m.b);
  if (left !== right) return [left, right];
  const secondRight = members.find(m => m.b && m !== left);
  if (secondRight) return [left, secondRight];
  return [members.find(m => m.a && m !== right), right];
}

/**
 * a and b are parseCSV results with a zero-based "key" column. An optional
 * second column, "scope", partitions IDs by its exact, unprojected text.
 * summary is a fixed allowlist of counts. groups contain private original data.
 * Products stay exact (at most 100001² pairs, well below MAX_SAFE_INTEGER).
 */
export function audit(a, b = null, model = 'excel') {
  if (!models.has(model)) auditError('BAD_MODEL', 'Select excel or js.');
  const pair = b != null;
  const sources = pair ? [a, b] : [a];
  const scoped = a?.scope != null;
  const summary = {
    model, files: pair ? 2 : 1, rows: 0, blankRows: 0, distinct: 0,
    projectedDistinct: 0, changedRows: 0, unsupportedRows: 0, duplicateRows: 0,
    collisionGroups: 0, lostKeys: 0, affectedRows: 0,
    exactPairs: pair ? 0 : null, projectedPairs: pair ? 0 : null, extraPairs: pair ? 0 : null,
  };
  if (scoped) Object.assign(summary, { scoped: true, blankScopeRows: 0 });
  for (const source of sources) {
    if (!source || !Array.isArray(source.rows) || !Array.isArray(source.lines)
        || source.rows.length !== source.lines.length || source.rows.length > 100001
        || typeof source.hasHeader !== 'boolean') {
      auditError('BAD_SOURCE', 'Use parsed CSV rows with matching source lines.');
    }
    const {rows, hasHeader, key, scope} = source;
    if (!Number.isInteger(key) || key < 0 || key >= (rows[0]?.length ?? 0)) {
      auditError('BAD_COLUMN', 'Select an existing column.');
    }
    if (scope != null && (!Number.isInteger(scope) || scope < 0 || scope >= rows[0].length || scope === key)) {
      auditError('BAD_SCOPE', 'Select a grouping column different from the ID column.');
    }
    if (rows.length <= Number(hasHeader)) auditError('NO_DATA', 'Add at least one data row.');
  }
  if (pair && scoped !== (b.scope != null)) {
    auditError('SCOPE_MISMATCH', 'Choose grouping columns for both files or neither.');
  }

  // Each scope owns its own key map. Arbitrary field contents, including
  // quotes, line breaks and delimiter characters, cannot alias another pair.
  const partitions = new Map();
  const stats = [];
  for (const [side, source] of sources.entries()) {
    const {rows, lines, hasHeader, key} = source;
    const file = { rows: 0, distinct: 0, duplicateRows: 0, blankRows: 0 };
    if (scoped) file.blankScopeRows = 0;
    const countKey = side ? 'b' : 'a';
    const lineKey = side ? 'lb' : 'la';
    for (let i = Number(hasHeader); i < rows.length; i++) {
      const raw = rows[i][key];
      if (typeof raw !== 'string') auditError('BAD_KEY', 'A key must be a string.');
      summary.rows++;
      file.rows++;
      if (raw === '') { summary.blankRows++; file.blankRows++; continue; }
      const scope = scoped ? rows[i][source.scope] : null;
      if (scoped && typeof scope !== 'string') auditError('BAD_SCOPE', 'A grouping value must be a string.');
      if (scope === '') { summary.blankScopeRows++; file.blankScopeRows++; continue; }
      let original = partitions.get(scope);
      if (!original) {
        original = new Map();
        partitions.set(scope, original);
      }
      let entry = original.get(raw);
      if (!entry) {
        entry = { raw, a: 0, b: 0, la: null, lb: null };
        original.set(raw, entry);
      }
      if (!entry[countKey]) {
        entry[lineKey] = lines[i];
        file.distinct++;
      } else {
        file.duplicateRows++;
        summary.duplicateRows++;
      }
      entry[countKey]++;
    }
    stats.push(file);
  }

  const groups = [];
  for (const [scope, original] of partitions) {
    const buckets = new Map();
    summary.distinct += original.size;
    for (const entry of original.values()) {
      const {value, reason} = convert(entry.raw, model);
      const count = entry.a + entry.b;
      entry.reason = reason;
      if (reason === 'unsupported') summary.unsupportedRows += count;
      let group = buckets.get(value);
      if (!group) {
        group = { value, members: [], a: 0, b: 0, exact: 0, extra: 0, changed: 0, duplicates: 0 };
        if (scoped) group.scope = scope;
        buckets.set(value, group);
        groups.push(group);
      }
      group.members.push(entry);
      group.a += entry.a;
      group.b += entry.b;
      group.exact += entry.a * entry.b;
      group.duplicates += Math.max(0, entry.a - 1) + Math.max(0, entry.b - 1);
      if (value !== entry.raw) {
        summary.changedRows += count;
        group.changed += count;
      }
    }
  }
  summary.projectedDistinct = groups.length;
  summary.lostKeys = summary.distinct - summary.projectedDistinct;
  for (const group of groups) {
    group.collision = group.members.length > 1;
    if (group.collision) {
      summary.collisionGroups++;
      summary.affectedRows += group.a + group.b;
    }
    if (pair) {
      group.extra = group.a * group.b - group.exact;
      if (group.extra) group.example = witness(group.members);
      summary.exactPairs += group.exact;
      summary.projectedPairs += group.a * group.b;
      summary.extraPairs += group.extra;
    }
  }
  return { summary, stats, groups };
}
