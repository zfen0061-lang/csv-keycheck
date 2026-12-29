import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {audit} from '../src/audit.mjs';
import {parseCSV} from '../src/csv.mjs';

const html = readFileSync(new URL('../docs/try/index.html', import.meta.url), 'utf8').replaceAll('\r\n', '\n');

test('the practice page permits its own offline code and styles after edits', () => {
  const policy = html.match(/http-equiv="Content-Security-Policy" content="([^"]+)"/)[1];
  assert.ok(policy.includes("connect-src 'none'"));
  for (const tag of ['script', 'style']) {
    const body = html.split('<' + tag + '>')[1].split('</' + tag + '>')[0];
    const digest = createHash('sha256').update(body).digest('base64');
    assert.ok(policy.includes(`${tag}-src 'sha256-${digest}'`), tag);
  }
});

test('the club check-in downloads agree with the visible tables and worked answer', () => {
  // The practice tables contain simple, unquoted ASCII cells only.
  const files = [...html.matchAll(/<article class="sheet"[\s\S]*?<\/article>/g)].map(([sheet]) => {
    const csv = decodeURIComponent(sheet.match(/href="data:text\/csv;charset=utf-8,([^"]+)"/)[1]);
    const rows = [...sheet.matchAll(/<tr>(.*?)<\/tr>/gs)].map(([,row]) =>
      [...row.matchAll(/<t[hd]\b[^>]*>([^<]+)<\/t[hd]>/g)].map(([,cell]) => cell).join(','));
    assert.deepEqual(csv.trimEnd().split(/\r?\n/), rows);
    return {...parseCSV(csv), key: 0};
  });
  assert.equal(files.length, 2);
  const {summary, groups} = audit(...files);
  const pairs = [summary.exactPairs, summary.projectedPairs, summary.extraPairs];
  assert.deepEqual(pairs, [4, 7, 3]);
  assert.deepEqual([...html.matchAll(/<dd>(\+?\d+)<\/dd>/g)].map(m => Number(m[1])), pairs);
  assert.deepEqual(groups.filter(g => g.duplicates).map(g => [g.value, g.extra]), [['K-7', 0]]);
  assert.deepEqual(groups.filter(g => g.extra).map(g => [g.value, g.extra]), [['17', 2], ['42', 1]]);
});
