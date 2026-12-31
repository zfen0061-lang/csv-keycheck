import {parseCSV, decodeCSV} from './csv.mjs';
import {audit} from './audit.mjs';
import {reviewSheets} from './review.mjs';
import {indexExtraPairs, extraPairSheets} from './pairs.mjs';
import {writeWorkbook, verifyWorkbook} from './workbook.mjs';

function sessionFail(code) {
  throw Object.assign(new Error(code), {code});
}
function readInput(input) {
  // A preview may have a stale column number while a user edits the table.
  // Only column indices, never supplied labels or values, belong in metadata.
  if (input.scope != null && !Number.isInteger(input.scope)) sessionFail('BAD_SCOPE');
  const {text, encoding} = input.bytes
    ? decodeCSV(input.bytes, {encoding: input.encoding})
    : {text:input.text, encoding:'utf-8'};
  const data = parseCSV(text, {header:input.header, delimiter:input.delimiter, stripBOM:!input.bytes});
  return {...data, key:input.key ?? 0, scope:input.scope ?? null, encoding};
}

// Keep the complete keys in the worker. Return bounded excerpts to the DOM.
// Middle clipping must never affect identity, search, exports, or arithmetic.
function excerpt(text, limit = 120) {
  if (text.length <= limit) return text;
  const edge = Math.floor((limit - 1) / 2);
  return text.slice(0,edge).replace(/[\uD800-\uDBFF]$/, '') + '…'
    + text.slice(-edge).replace(/^[\uDC00-\uDFFF]/, '');
}
function metadata(file) {
  const offset = Number(file.hasHeader);
  if (file.rows.length === offset) sessionFail('NO_DATA');
  return {
    headers: file.headers.map(s => excerpt(s, 75)),
    key:file.key, scope:file.scope, total:file.rows.length - offset, delimiter:file.delimiter,
    encoding:file.encoding, preview:file.rows.slice(offset, offset + 3).map(row=>row.map(s=>excerpt(s,50)))
  };
}
function limitedMember(m) {
  return { ...m, raw:excerpt(m.raw, 330), clipped:m.raw.length > 330 };
}
function presentGroup(g, index, offset = 0, size = 3) {
  return {
    index, value:excerpt(g.value, 330), clipped:g.value.length > 330,
    ...(g.scope == null ? {} : {scope:excerpt(g.scope, 100), scopeClipped:g.scope.length > 100}),
    extra:g.extra, exact:g.exact, changed:g.changed, duplicates:g.duplicates,
    total:g.members.length, a:g.a, b:g.b, collision:g.collision,
    members:g.members.slice(offset,offset + size).map(limitedMember),
    example:(g.example ?? g.members.slice(0,2)).map(limitedMember),
  };
}
function order(a,b) {
  return b.extra - a.extra || b.members.length - a.members.length ||
    (b.a + b.b) - (a.a + a.b);
}
function filtered(groups) {
  const byType = {collision:[], changed:[], duplicate:[], unsupported:[], all:[]};
  for (const [i,g] of groups.entries()) {
    if (g.collision) byType.collision.push(i);
    if (g.changed) byType.changed.push(i);
    if (g.duplicates) byType.duplicate.push(i);
    if (g.members.some(m=>m.reason === 'unsupported')) byType.unsupported.push(i);
    byType.all.push(i);
  }
  byType.collision.sort((i,j)=>order(groups[i],groups[j]));
  return byType;
}

export function createSession() {
  let files = [], report = null, filters = null, pairIndex = null;
  function run(nextFiles, model) {
    const result = audit(nextFiles[0], nextFiles[1], model);
    // Commit after success. An invalid draft must never replace a good audit.
    files = nextFiles;
    report = result;
    pairIndex = null;
    filters = filtered(report.groups);
    const counts = Object.fromEntries(Object.entries(filters).map(([k,v]) => [k,v.length]));
    const active = ['collision','changed','unsupported','duplicate','all'].find(k=>counts[k]) ?? 'all';
    return { summary:report.summary, counts, stats:report.stats, files:files.map(metadata), active };
  }
  return function handle({type, data={}}) {
    if (type === 'preview') return metadata(readInput(data));
    if (type === 'run') {
      if (![1,2].includes(data.files?.length)) sessionFail('BAD_SOURCE');
      return run(data.files.map(readInput),data.model);
    }
    if (!report) sessionFail('NO_DATA');
    const {groups} = report;
    if (type === 'switch') return run(files, data.model);
    if (type === 'pairs') {
      const {page = 0} = data;
      const size = 20;
      if (!Number.isSafeInteger(page) || page < 0 || page * size >= report.summary.extraPairs) {
        sessionFail('BAD_RANGE');
      }
      pairIndex ??= indexExtraPairs(files, report);
      const items = pairIndex.range(page * size, size).map(p => ({
        lineA:p.lineA, lineB:p.lineB, idA:excerpt(p.idA,330), idB:excerpt(p.idB,330),
        value:excerpt(p.value,330), ...(p.scope == null ? {} : {scope:excerpt(p.scope,100)}),
        clipped:p.idA.length > 330 || p.idB.length > 330 || p.value.length > 330 || p.scope?.length > 100,
      }));
      return {total:pairIndex.total, limit:pairIndex.limit, size, items};
    }
    if (type === 'list') {
      const {filter, query='', page=0} = data;
      if (!Object.hasOwn(filters,filter)) sessionFail('BAD_FILTER');
      let indexes = filters[filter];
      if (query) indexes = indexes.filter(i => groups[i].value.includes(query)
        || groups[i].scope?.includes(query)
        || groups[i].members.some(m => m.raw.includes(query)));
      const start = page * 10;
      return { total:indexes.length, items:indexes.slice(start,start+10).map(i=>presentGroup(groups[i], i)) };
    }
    if (type === 'example') {
      let set = filters.collision;
      if (!set.length) set = filters.changed;
      if (!set.length) set = filters.duplicate;
      if (!set.length) set = filters.unsupported;
      if (!set.length) set = filters.all;
      const i = set[data.page ?? 0];
      return {count:set.length, group:i == null ? null : presentGroup(groups[i],i)};
    }
    if (type === 'detail') {
      const {index, page=0} = data;
      const group = groups[index];
      if (!group) sessionFail('BAD_GROUP');
      return presentGroup(group,index,page*20,20);
    }
    if (type === 'sources') {
      const {index, page=0} = data;
      const group = groups[index];
      if (!group) sessionFail('BAD_GROUP');
      const keys = new Set(group.members.map(m=>m.raw));
      const result = [];
      let hits = 0;
      for (const [side,f] of files.entries()) {
        for (let row = +f.hasHeader; row < f.rows.length; row++) {
          if (f.scope != null && f.rows[row][f.scope] !== group.scope) continue;
          const key = f.rows[row][f.key];
          if (!keys.has(key)) continue;
          if (hits++ < page * 30) continue;
          result.push({side, line:f.lines[row], raw:excerpt(key, 330), clipped:key.length > 330});
          if (result.length === 30) break;
        }
        if (result.length === 30) break;
      }
      return {items:result, total:group.a+group.b};
    }
    if (type === 'export') {
      if (data.pairs && data.review) sessionFail('BAD_REQUEST');
      const sheets = data.pairs ? extraPairSheets(files,report,data.lang,pairIndex) :
        data.review ? reviewSheets(files,report,data.lang) :
        files.map((f,i)=>({name:i?'File B':'File A',rows:f.rows,hasHeader:f.hasHeader}));
      const bytes = writeWorkbook(sheets);
      const stats = verifyWorkbook(bytes, sheets);
      return {bytes,stats};
    }
    sessionFail('BAD_REQUEST');
  };
}
