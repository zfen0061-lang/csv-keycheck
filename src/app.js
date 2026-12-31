const $ = id => document.getElementById(id);
const param = new URLSearchParams(location.search);
let zh = param.get('lang') === 'zh' || (param.get('lang') !== 'en' && navigator.language.toLowerCase().startsWith('zh'));
// In English a count may insert a plural suffix, e.g. "1 row" vs "2 rows".
const t = (key,...args) => (words[key] ?? words.failure)[+zh].replace(
  /\{(\d+)(?::(s|es))?\}/g, (_,i,suffix)=>suffix?(String(args[i])==='1'?'':suffix):String(args[i]));
const n = num => num.toLocaleString(zh?'zh-CN':'en-US');
const el = (tag, cls='', text) => {
  const x = document.createElement(tag);
  if (cls) x.className = cls;
  if (text !== undefined) x.textContent = text;
  return x;
};
const safeView = s => s.replace(/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069\ufeff]/g, c =>
  c==='\n'?'↵':c==='\t'?'⇥':c==='\r'?'␍':'\\u'+c.charCodeAt(0).toString(16).padStart(4,'0'));
const clip = (s,limit=80) => s.length<=limit?s:s.slice(0,limit-1).replace(/[\uD800-\uDBFF]$/, '')+'…';
const codeBox = s => el('code','',safeView(s));
const press = (b,v) => b.setAttribute('aria-pressed',String(v));
const label = (b,v) => { b.setAttribute('aria-label',v); b.title=v; };
function icon(name) {
  const x = document.createElementNS('http://www.w3.org/2000/svg','svg');
  x.setAttribute('class','ic');
  x.setAttribute('aria-hidden','true');
  const use = document.createElementNS(x.namespaceURI,'use');
  use.setAttribute('href','#i-'+name);
  x.append(use);
  return x;
}
function button(title, click, cls='') {
  const b = el('button',cls,title);
  b.type = 'button';
  b.onclick = click;
  return b;
}
function select(options,value) {
  const s = el('select');
  for (const [key,name] of options) s.add(new Option(name,key));
  s.value = value;
  return s;
}
function field(text,input,cls='') {
  const f = el('label','field '+cls,text);
  f.append(input);
  return f;
}
function download(name, body, mime) {
  const a = el('a');
  const url = URL.createObjectURL(new Blob([body],{type:mime}));
  a.href=url; a.download=name; a.rel='noopener';
  document.body.append(a); a.click(); a.remove();
  setTimeout(()=>URL.revokeObjectURL(url),60_000);
}
let toastTimer;
function notifyUser(text) {
  $('toast').textContent=text; $('toast').hidden=false;
  clearTimeout(toastTimer);
  toastTimer=setTimeout(()=>$('toast').hidden=true,5000);
}
function describeError(err) {
  const detail = err.line ? ' · '+t('row',err.line) :
    err.row ? ' · '+t('coordinates',err.sheet,err.row,err.column) : '';
  return t(Object.hasOwn(words,err.code) ? err.code : 'failure')+detail;
}
function fail(err) {
  if (err?.code==='cancelled') return;
  $('status').hidden=false;
  $('status').textContent=describeError(err);
  $('loading').hidden=true;
}
let worker, serial=0;
const pending = new Map();
function startWorker() {
  worker?.terminate();
  for (const request of pending.values()) request.reject({code:'cancelled'});
  pending.clear();
  const url = URL.createObjectURL(new Blob([workerSource],{type:'text/javascript'}));
  worker = new Worker(url);
  URL.revokeObjectURL(url);
  worker.onmessage=({data})=>{
    const request=pending.get(data.id);
    if (!request) return;
    pending.delete(data.id);
    if (data.error) request.reject(data.error);
    else request.resolve(data.result);
  };
  worker.onerror=()=>{
    for (const request of pending.values()) request.reject({code:'unavailable'});
    pending.clear();
    fail({code:'unavailable'});
  };
}
function rpc(type,data={}) {
  const id=++serial;
  return new Promise((resolve,reject)=>{
    pending.set(id,{resolve,reject});
    try { worker.postMessage({id,type,data}); }
    catch(err){pending.delete(id);reject(err);}
  });
}
const state={report:null, inputs:[], demo:true, model:param.get('model')==='js'?'js':'excel',
  filter:'collision', page:0, example:0, selected:null, busy:false, listVersion:0, proofVersion:0};
const demoFiles = () => Object.entries(sampleData).map(([name,text])=>({
  name:name+'.csv',text,key:0,header:true,delimiter:',',encoding:'auto'
}));
function storeFiles() {
  return demoFiles().map((file,i)=>({
    ...file, scope:1, name:'store-'+file.name,
    text:storeData[i]
  }));
}
function renderLanguage() {
  document.documentElement.lang=zh?'zh-CN':'en';
  document.title='CSV KeyCheck · '+t('title');
  for (const x of document.querySelectorAll('[data-i]')) x.textContent=t(x.dataset.i);
  for (const x of document.querySelectorAll('[data-tip]')) label(x,t(x.dataset.tip));
  $('search').placeholder=t('search');
  label(document.querySelector('.privacy'),t('local'));
  press($('en'),!zh);press($('zh'),zh);
}
function showModal(title,wide=false) {
  const d=$('modal');
  d.classList.toggle('wide',wide);
  $('dialogTitle').textContent=title;
  $('content').replaceChildren();
  if (!d.open) d.showModal();
  d.scrollTop=0;
  return $('content');
}
function setBusy(busy) {
  state.busy=busy;
  for (const id of ['open','export','excel','js','clear','edit','share','exDetail','search']) $(id).disabled=busy;
  for (const x of document.querySelectorAll('[data-help]')) x.disabled=busy;
  $('dashboard').inert=busy;
  $('dashboard').setAttribute('aria-busy',String(busy));
}
async function analyze(inputs, demo, model=state.model, changeOnly=false) {
  if (state.busy) return;
  setBusy(true);
  $('status').hidden=true;
  try {
    const report = await rpc(changeOnly?'switch':'run',{model,files:changeOnly?undefined:inputs});
    Object.assign(state,{inputs,demo,model,report,filter:report.active,page:0,example:0});
    $('search').value='';
    $('modal').close();
    await render();
    $('dashboard').hidden=false;
    $('loading').hidden=true;
    $('live').textContent=$('headline').textContent+' · '+$('totals').textContent;
  } finally { setBusy(false); }
}
function newDemo(single=false,stores=false) {
  if (state.busy) return;
  clearTimeout(searchTimer);
  if (state.report) {
    state.report=null; state.inputs=[]; state.selected=null;
    $('dashboard').hidden=true;
    $('loading').hidden=false;
    for (const id of ['sources','diagram','list','content']) $(id).replaceChildren();
    $('search').value='';
    startWorker();
  }
  analyze(stores?storeFiles():demoFiles().slice(0,single?1:2),true).catch(fail);
}
function renderInputs() {
  const grouped=!!state.report.summary.scoped;
  $('origin').textContent=t(!state.demo?'custom':grouped?'groupDemo':'demo');
  $('clear').hidden=state.demo&&!grouped;
  $('shareDemo').hidden=!state.demo;
  $('search').placeholder=t(grouped?'searchGroup':'search');
  label($('search'),$('search').placeholder);
  const s=$('sources'); s.replaceChildren();
  for (const [side,file] of state.report.files.entries()) {
    if (side) s.append(el('span','plus','+'));
    const name=state.demo?t(side?'shipments':'orders'):state.inputs[side].name || t('pasted',side?'B':'A');
    const col=safeView(file.headers[file.key])+(grouped?' · '+t('groupName')+' '+safeView(file.headers[file.scope]):'');
    const x=el('span','source');
    x.append(el('b','',safeView(name)),el('small','',n(file.total)));
    x.title=clip(safeView(name))+' · '+col+' · '+t('rows',n(file.total));
    s.append(x);
  }
  if (!state.demo || grouped) {
    const ids=state.report.files.map(f=>clip(safeView(f.headers[f.key]),35));
    const desc=el('span','column-names',ids.join(' ⇄ '));
    s.append(desc);
    if (grouped) {
      const columns=state.report.files.map(f=>clip(safeView(f.headers[f.scope]),24));
      s.append(el('span','scope-label',t('groupName')+' · '+columns.join(' ⇄ ')));
    }
  }
  press($('excel'),state.model==='excel');press($('js'),state.model==='js');
}
function renderImpact() {
  const s=state.report.summary;
  const pair=s.files===2;
  const from=pair?s.exactPairs:s.distinct, to=pair?s.projectedPairs:s.projectedDistinct;
  const diff=Math.abs(from-to);
  $('big').textContent=diff?(pair?'+':'−')+n(diff):'0';
  $('big').classList.toggle('wide',diff>=1000);
  $('big').classList.toggle('good',!diff);
  $('headline').textContent=t(pair?(diff?'more':'noExtra'):(diff?'fewer':'noLost'),diff);
  $('totals').textContent=t(pair?'sPairs':s.scoped?'scopedSummary':'sIDs',n(from),n(to));
  $('viewPairs').hidden=!pair || !diff;
  $('before').textContent=n(from); $('after').textContent=n(to);
  $('afterLabel').textContent=t(state.model==='excel'?'afterExcel':'afterJS');
  const pct=v=>(100*v/Math.max(1,from,to))+'%';
  $('original').style.width=pct(from);
  $('afterBase').style.width=pct(Math.min(from,to));
  $('delta').style.width=pct(Math.max(0,to-from));
  $('reduced').textContent=pair?t(s.scoped?'scopedSummary':'reduced',n(s.distinct),n(s.projectedDistinct)):t('rows',n(s.rows));
  const messages=[];
  if (s.blankRows) messages.push(t('blankNote',n(s.blankRows)));
  if (s.blankScopeRows) messages.push(t('blankScopeNote',n(s.blankScopeRows)));
  if (s.unsupportedRows) messages.push(t('manualNote',n(s.unsupportedRows)));
  if (s.collisionGroups && pair && !s.extraPairs) messages.push(t('nocross'));
  if (!s.collisionGroups && s.changedRows) messages.push(t('changedOnly',n(s.changedRows)));
  $('notes').hidden=!messages.length;
  $('notes').textContent=messages.join(' ');
}
function highlight(raw, value) {
  if (raw===value || !/^[0-9]+$/.test(raw)) return codeBox(raw);
  const x=el('code');
  const zeros=/^0+(?=[0-9])/.exec(raw)?.[0] ?? '';
  if (zeros.length) x.append(el('mark','',zeros));
  const rest=raw.slice(zeros.length);
  let offset=0;
  while (offset<rest.length && rest[offset]===value[offset]) offset++;
  x.append(rest.slice(0,offset));
  if (offset<rest.length) x.append(el('mark','',rest.slice(offset)));
  return x;
}
function reason(g) {
  const reasons=g.members.concat(g.example).map(m=>m.reason);
  if (reasons.includes('both') || (reasons.includes('zeros')&&reasons.some(r=>r==='precision'||r==='rounding'))) return 'both';
  if (reasons.includes('unsupported')) return 'manual';
  if (reasons.includes('precision')) return 'precision';
  if (reasons.includes('rounding')) return g.collision?'rounding':'roundingOne';
  if (reasons.includes('zeros')) return 'zeros';
  return g.duplicates?'repeatWhy':'literal';
}
function connector(two) {
  const ns='http://www.w3.org/2000/svg';
  const svg=document.createElementNS(ns,'svg');
  svg.setAttribute('viewBox','0 0 84 84');svg.setAttribute('preserveAspectRatio','none');svg.setAttribute('aria-hidden','true');
  const path=document.createElementNS(ns,'path');
  path.setAttribute('d',(two?'M1 18 C38 18 29 42 55 42 M1 66 C38 66 29 42 55 42 M55 42':'M1 42')+' H80 M74 36 L80 42 74 48');
  path.setAttribute('stroke','#668b81');path.setAttribute('stroke-width','1.8');path.setAttribute('fill','none');
  path.setAttribute('vector-effect','non-scaling-stroke');svg.append(path);
  return svg;
}
async function renderProof() {
  const version=++state.proofVersion;
  $('exPrev').disabled=$('exNext').disabled=true;
  const {group:g,count}=await rpc('example',{page:state.example});
  if (version!==state.proofVersion) return;
  state.selected=g;
  const target=$('diagram');
  target.replaceChildren();target.classList.toggle('empty',!g);
  target.classList.toggle('long',!!g && (g.value.length>11 || g.example.some(m=>m.raw.length>11)));
  $('exControls').hidden=count<2;$('exDetail').hidden=!g;
  $('exPage').textContent=n(state.example+1)+' / '+n(count);
  $('exPrev').disabled=state.example===0;$('exNext').disabled=state.example+1>=count;
  $('exampleTitle').textContent=t(g?.extra?'cross':g?.collision?'merged':g?.changed?'changedOne':g?.duplicates?'duplicateOne':'literalOne');
  $('exampleScope').hidden=g?.scope==null;
  $('exampleScope').replaceChildren();
  if (g?.scope!=null) $('exampleScope').append(t('groupName')+' · ',codeBox(g.scope));
  if (!g) {
    target.textContent=t(state.report.summary.scoped?'emptyScope':'empty');$('exNote').textContent='';return;
  }
  const values=el('div','group-inputs');
  for (const [i,m] of g.example.entries()) {
    const left=g.extra?i===0:!!m.a;
    const line=left?m.la:m.lb;
    const input=el('div','input-box'+(m.raw.length>8?' tall':''));
    input.append(el('span','line-no',(left?'A':'B')+' · '+t('row',n(line))),highlight(clip(m.raw,40),g.value));
    values.append(input);
  }
  const output=el('div','output-box'+(g.collision?'':' plain'));
  output.append(el('span','',t(g.collision?'same':'result')),codeBox(clip(g.value,40)));
  target.append(values,connector(g.example.length>1),output);
  $('exNote').textContent=g.scopeClipped||g.example.some(m=>m.raw.length>40)||g.value.length>40?t('clipped'):t(reason(g));
}
function renderTabs() {
  const tabs=$('tabs');tabs.replaceChildren();
  const c=state.report.counts;
  for (const key of ['collision','changed','duplicate','unsupported','all']) {
    if (key==='unsupported'&&!c[key]) continue;
    const b=button(t(key),()=>{
      state.filter=key;state.page=0;
      for (const x of tabs.children) press(x,x===b);
      renderList().catch(fail);
    });
    b.dataset.filter=key;press(b,key===state.filter);b.append(el('span','',n(c[key])));tabs.append(b);
  }
}
async function renderList() {
  const version=++state.listVersion;
  $('prev').disabled=$('next').disabled=true;
  const {items,total}=await rpc('list',{filter:state.filter,query:$('search').value,page:state.page});
  if (version!==state.listVersion) return;
  const target=$('list');
  const pair=state.report.summary.files===2;
  const base='trow'+(pair?'':' one');
  const header=el('div',base+' head');
  for(const h of [t('output'),t('input'),t('file','A'),...(pair?[t('file','B')]:[]),t(pair?'addition':'loss')]) {
    header.append(el('span','',h));
  }
  target.replaceChildren(header);
  if (!total) target.append(el('p','empty',t('noResults')));
  for (const g of items) {
    const row=button('',()=>openDetail(g.index).catch(fail),base);
    row.dataset.group=g.index;
    const dest=codeBox(clip(g.value,60));dest.dataset.label=t('output');
    const keys=el('span','stack');keys.dataset.label=t('input');
    for (const m of g.members) keys.append(highlight(clip(m.raw,60),g.value));
    if (g.total>g.members.length) keys.append(el('small','',t('added',n(g.total-g.members.length))));
    const metric=(letter,num)=>el('span','metric',letter+' · '+t('rows',n(num)));
    if (g.scope!=null) {
      const cell=el('span','stack grouped-output');
      cell.dataset.label=t('output');
      const by=el('small','scope-key',t('groupName')+' · ');
      by.append(codeBox(clip(g.scope,60)));
      cell.append(by,dest);
      row.append(cell);
    } else row.append(dest);
    row.append(keys,metric('A',g.a));
    if (pair) row.append(metric('B',g.b));
    const diff=pair?g.extra:g.total-1;
    const badge=el('span','pill'+(diff?'':' neutral'),(diff?(pair?'+':'−'):'')+n(diff));
    badge.title=t(pair?'addition':'loss');
    row.append(badge,icon('next'));target.append(row);
  }
  $('range').textContent=total?t('showing',n(state.page*10+1),n(state.page*10+items.length),n(total)):t('lineCount');
  $('listControls').hidden=total<=10;
  $('prev').disabled=state.page===0;$('next').disabled=(state.page+1)*10>=total;
}
async function render() {
  renderInputs();renderImpact();renderTabs();
  await Promise.all([renderProof(),renderList()]);
}
