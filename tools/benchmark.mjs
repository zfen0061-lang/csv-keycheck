// Reproducible local workload. Times are descriptive, never a CI threshold.
import {parseCSV} from '../src/csv.mjs';
import {audit} from '../src/audit.mjs';
import {writeWorkbook,verifyWorkbook} from '../src/workbook.mjs';
import {strict as assert} from 'node:assert';
import {performance} from 'node:perf_hooks';
const samples=100000;
const measure=(name,job)=>{
  const t=performance.now();
  const x=job();
  console.log(name.padEnd(24),Math.round(performance.now()-t)+' ms');
  return x;
};
console.log(process.version,process.platform,process.arch);
const start=123456789012345000n;
const text=(offset=0)=>'id\n'+Array.from({length:samples},(_,i)=>(start+BigInt(i+offset)).toString()).join('\n');
const get=t=>({...parseCSV(t),key:0});
const left=text(),right=text();
const files=measure('Parse 2 × 100,000',()=>[get(left),get(right)]);
// 100 groups of 1,000 on each side. In each block, 1,000 of 1,000,000 are exact.
const xl=measure('Excel model',()=>audit(...files,'excel').summary);
assert.equal(xl.exactPairs,samples);
assert.equal(xl.projectedPairs,100000000);
assert.equal(xl.extraPairs,99900000);
console.log(xl);
const js=measure('Number model',()=>audit(...files,'js').summary);
const reference=new Map();
for(let i=0;i<samples;i++){
  const v=Number(start+BigInt(i));
  reference.set(v,(reference.get(v)??0)+1);
}
assert.equal(js.projectedPairs,[...reference.values()].reduce((n,c)=>n+c*c,0));
console.log(js);
const sheets=files.map((source,i)=>({name:'File '+(i?'B':'A'),rows:source.rows}));
const book=measure('Write original XLSX',()=>writeWorkbook(sheets));
const checked=measure('Read back XLSX',()=>verifyWorkbook(book,sheets));
assert.equal(checked.cells,2*samples+2);
console.log(checked,book.byteLength,'bytes');
const worst=measure('One projected value',()=>audit(get('id\n'+'0001\n'.repeat(samples)),get('id\n'+'1\n'.repeat(samples))));
assert.equal(worst.groups.length,1);
assert.equal(worst.summary.extraPairs,10000000000);
console.log('Extra pairs',worst.summary.extraPairs);
console.log('Process max RSS',Math.ceil(process.resourceUsage().maxRSS/1024),'MiB');
