// This workbook contains private keys and source locations. Build it only on
// explicit request, using the complete audit groups, never truncated previews.
function reviewFail(code, message) {
  throw Object.assign(new Error(message), { name: 'ReviewError', code });
}

function reviewCheckLimit(rows, width) {
  if (rows * width > 400000) {
    reviewFail('TOO_MANY_CELLS', 'The review exceeds 400,000 cells including its header.');
  }
}

/** Return one text-only worksheet, ordered by input file and original record. */
export function reviewSheets(files, report, lang = 'en') {
  const { summary, groups } = report;
  const scoped = summary.scoped === true;
  if (files.length !== summary.files || ![1, 2].includes(files.length) ||
      files.some(f => (f.scope != null) !== scoped || (scoped && f.scope === f.key))) {
    reviewFail('BAD_SOURCE', 'Use the same files that produced the audit.');
  }
  const zh = lang === 'zh';
  const model = summary.model === 'js' ? 'JS Number' : 'Excel';
  const header = zh
    ? ['文件', '起始行号', '原始编号', '转换值（' + model + '）', '原因', '额外匹配行数']
    : ['File', 'Source line', 'Original ID', 'Projected ID (' + model + ')', 'Reason', 'Extra matches'];
  if (scoped) header.push(zh ? '分组' : 'Group');
  const pair = files.length === 2;
  const blank = ['', zh ? '空编号' : 'Blank ID', pair ? '0' : ''];
  const blankGroup = ['', zh ? '空分组' : 'Blank group', pair ? '0' : ''];
  // Never concatenate group and ID. Either may contain the same punctuation,
  // whitespace or even a newline, and IDs can repeat across unrelated groups.
  const lookup = files.map(() => new Map());

  // Count flagged occurrences before expanding repeats into rows. A group can
  // imply billions of pairs, but only two per-ID count differences are needed.
  let size = 1 + summary.blankRows + (scoped ? summary.blankScopeRows : 0);
  reviewCheckLimit(size, header.length);
  for (const group of groups) {
    const scope = scoped ? group.scope : null;
    for (const member of group.members) {
      for (let side = 0; side < files.length; side++) {
        const count = side ? member.b : member.a;
        if (!count) continue;
        const reasons = [];
        if (group.collision) reasons.push(zh ? '编号合并' : 'Collision');
        if (member.raw !== group.value) reasons.push(zh ? '编号改写' : 'Changed');
        if (count > 1) reasons.push(zh ? '源文件内重复' : 'Duplicate in file');
        if (member.reason === 'unsupported') {
          reasons.push(zh ? '保留原文，需人工核对' : 'Kept as text, check manually');
        }
        if (!reasons.length) continue;
        size += count;
        reviewCheckLimit(size, header.length);
        const extra = side ? group.a - member.a : group.b - member.b;
        let byID = lookup[side].get(scope);
        if (!byID) {
          byID = new Map();
          lookup[side].set(scope, byID);
        }
        byID.set(member.raw, [group.value, reasons.join(zh ? '、' : ' + '), pair ? String(extra) : '']);
      }
    }
  }

  const rows = [header];
  for (const [side, file] of files.entries()) {
    for (let i = Number(file.hasHeader); i < file.rows.length; i++) {
      const raw = file.rows[i][file.key];
      const scope = scoped ? file.rows[i][file.scope] : null;
      const detail = raw === '' ? blank : scope === '' ? blankGroup : lookup[side].get(scope)?.get(raw);
      if (!detail) continue;
      const row = [side ? 'B' : 'A', String(file.lines[i]), raw, ...detail];
      if (scoped) row.push(scope);
      rows.push(row);
    }
  }
  return [{ name: 'Review', rows, hasHeader: true }];
}
