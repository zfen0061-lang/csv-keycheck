// No network, bundler, dependencies, templates from users, or runtime eval.
// The worker is a single file so a downloaded page works under file://.
import {readFileSync, writeFileSync, mkdirSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {fileURLToPath} from 'node:url';
import {join} from 'node:path';
const root = fileURLToPath(new URL('..',import.meta.url));
const read = name => readFileSync(join(root,name), 'utf8').replace(/\r\n/g,'\n');
const modules = ['csv','audit','workbook','review','pairs','session','worker'];
const combine = name => read('src/'+name+'.mjs')
  .replace(/^import \{[^}\n]+\} from '\.\/[\w.-]+\.mjs';\n/gm,'')
  .replace(/^export (?=function )/gm,'');
const worker = "'use strict'\n" + modules.map(combine).join('\n');
if (/^(import|export)\b/m.test(worker)) throw Error('Unexpected module syntax in worker');
const data = Object.fromEntries(['orders','shipments'].map(n=>[n,read('samples/'+n+'.csv')]));
const stores = Object.keys(data).map(n=>read('samples/store-'+n+'.csv'));
const literal = x => JSON.stringify(x).replaceAll('<','\\u003c');
const js = "\n(()=>{\n'use strict';\nconst workerSource="+literal(worker)
  +";\nconst sampleData="+literal(data)+";\n"
  +"const storeData="+literal(stores)+";\n"
  +['labels','app','dialogs','pair-dialog','start'].map(name=>read('src/'+name+'.js')).join('\n')+"\n})();\n";
if (/<\/script/i.test(js)) throw Error('Unexpected closing script tag');
const hash = createHash('sha256').update(js).digest('base64');
const html = read('src/app.html')
  .replace('{{HASH}}',hash)
  .replace('{{CSS}}',()=>read('src/app.css'))
  .replace('{{SCRIPT}}',()=>js);
if (/<(?:link|script|img)[^>]+\b(?:href|src)=["']https?:/i.test(html)) throw Error('Remote asset');
const out = join(root,'docs/index.html');
mkdirSync(join(root,'docs'),{recursive:true});
if (process.argv.includes('--check')) {
  if (read('docs/index.html')!==html) throw Error('Run node tools/build.mjs to refresh the standalone app');
} else {
  writeFileSync(out,html);
}
console.log('CSV KeyCheck · '+Buffer.byteLength(html)+' bytes · script SHA-256 '+hash);
