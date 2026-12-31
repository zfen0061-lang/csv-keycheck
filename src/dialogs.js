function segments(options, current, change) {
  const row=el('div','segment modes');
  for (const [key,text] of options) {
    const b=button(text,()=>{
      for (const c of row.children) press(c,c===b);
      if (key!==current) { current=key;change(key); }
    });
    press(b,current===key);b.dataset.mode=key;
    row.append(b);
  }
  return row;
}
function openInput(edit=false,incoming=[]) {
  const target=showModal(t('importTitle'),edit && state.inputs.length===2);
  const draftSpecs=edit?state.inputs.map(f=>({...f})):[];
  const block=el('div','drafts');
  const tips=el('p','muted',t('limits'));
  const foot=el('div','dialog-foot');
  const check=button(t('check'),apply,'primary');
  check.id='apply';check.disabled=true;
  const error=el('p','warning');error.hidden=true;error.setAttribute('role','alert');
  const data=[];
  let total=edit?state.inputs.length:1;
  let applying=false;
  const useScope=el('input');
  useScope.type='checkbox'; useScope.id='useScope';
  useScope.checked=draftSpecs[0]?.scope!=null;
  const switcher=el('label','line check scope-check');
  switcher.append(useScope,t('groupToggle'));
  const guide=el('div','scope-guide');
  const illustration=el('a','',t('tryStores'));
  illustration.href='?lang='+(zh?'zh':'en')+'&demo=stores';
  illustration.target='_blank'; illustration.rel='noopener noreferrer';
  guide.append(el('span','',t('groupGuide')),illustration);
  guide.hidden=!useScope.checked;
  useScope.onchange=()=>{
    guide.hidden=!useScope.checked;
    for (const editor of data) editor.scopeMode();
    sync();
  };
  function sync() {
    check.disabled=applying||data.length<total||data.slice(0,total).some(d=>!d.ready||
      (useScope.checked&&(d.spec.scope==null||d.spec.scope===d.spec.key)));
  }
  function mode(next) {
    total=next;
    $('modal').classList.toggle('wide',total===2);
    block.classList.toggle('single',total===1);
    if (total===2 && !data[1]) createEditor(1);
    if (data[1]) data[1].box.hidden=total===1;
    if (data[1]) {
      data[0].box.querySelector('input[type=file]').multiple=false;
      data[0].box.querySelector('textarea').placeholder=t('drop');
    }
    sync();
  }
  const controls=segments([[1,t('single')],[2,t('join')]],total,mode);
  async function apply() {
    if (check.disabled || applying) return;
    applying=true;check.textContent=t('busy');error.hidden=true;sync();
    const inputs=data.slice(0,total).map(x=>({...x.spec,scope:useScope.checked?x.spec.scope:null}));
    const uneditedSample=state.demo&&edit&&!useScope.checked&&inputs.every((f,i)=>f.text===Object.values(sampleData)[i]&&!f.bytes&&f.key===0&&f.header&&f.delimiter===',');
    try { await analyze(inputs,uneditedSample); }
    catch(err){ error.textContent=describeError(err); error.hidden=false; }
    finally { applying=false;check.textContent=t('check');sync(); }
  }
  function createEditor(i) {
    const letter=i?'B':'A';
    const spec=draftSpecs[i]??{key:0,text:'',header:true,delimiter:'auto',encoding:'auto'};
    const previous=draftSpecs[i]?state.report.files[i]:null;
    let anchor=previous?{key:spec.key,header:spec.header,name:previous.headers[spec.key]}:null;
    let groupAnchor=previous&&spec.scope!=null?{key:spec.scope,header:spec.header,name:previous.headers[spec.scope]}:null;
    const box=el('section','draft');
    const editor={spec,box,ready:false,upload};
    data.push(editor);box.dataset.side=letter;
    const labelText=t('file',letter);
    const head=el('div','line spread');
    const filePicker=el('input');
    filePicker.type='file';filePicker.accept='.csv,.tsv,.txt,.psv,.tab';filePicker.hidden=true;
    label(filePicker,labelText);
    const browse=button(t('browse'),()=>filePicker.click(),'browse');
    browse.prepend(icon('upload'));head.append(el('span','name',labelText),browse,filePicker);
    const area=el('textarea');area.placeholder=t('drop');area.value=spec.text??'';
    if (!i && !edit) {
      filePicker.multiple=true;
      area.placeholder=t('dropTwo');
    }
    area.setAttribute('autocomplete','off');area.setAttribute('autocapitalize','off');
    area.setAttribute('autocorrect','off');area.setAttribute('translate','no');
    area.spellcheck=false;label(area,labelText+' · '+t('drop'));
    const fileRow=el('div','selectedfile');
    const del=select([['auto',t('auto')],[',',t('comma')],['\t',t('tab')],[';',t('semi')],['|',t('pipe')]],spec.delimiter);
    del.className='delimiter';
    const enc=select([['auto',t('auto')],...['utf-8','gb18030','utf-16le','utf-16be','windows-1252'].map(e=>[e,e.toUpperCase()])],spec.encoding);
    enc.className='encoding';
    const conf=el('div','settings'); conf.append(field(t('delimiter'),del),field(t('encoding'),enc));
    const header=el('input');header.type='checkbox';header.checked=spec.header;
    const hbox=el('label','line check');hbox.append(header,t('header'));
    const dropdown=el('select');dropdown.disabled=true;
    const keyField=field(t('key'),dropdown,'key');
    const groupSelect=el('select','scope'); groupSelect.disabled=true;
    const groupField=field(t('groupColumn'),groupSelect,'scope-field');
    const peek=el('div','preview');peek.setAttribute('role','status');
    box.append(head,area,fileRow,conf,hbox,keyField,peek);
    block.append(box);
    let timer, meta, revision=0, readRevision=0;
    editor.scopeMode=()=>{
      if (useScope.checked) keyField.after(groupField);
      else groupField.remove();
      if (editor.ready) display();
    };
    editor.scopeMode();
    function resetColumns() {
      anchor=null;groupAnchor=null;spec.key=0;spec.scope=null;
    }
    function paintMode() {
      area.hidden=!!spec.bytes; enc.disabled=!spec.bytes; fileRow.hidden=!spec.bytes;
      if (spec.bytes) {
        const replace=button(t('replace'),()=>{
          ++readRevision;
          delete spec.bytes;delete spec.name;
          resetColumns();spec.text='';area.value='';paintMode();area.focus();schedule();
        },'bare');
        fileRow.replaceChildren(el('span','file-note',safeView(clip(spec.name))),replace);
      }
    }
    function invalidate() {
      ++revision;clearTimeout(timer);
      editor.ready=false;error.hidden=true;
      dropdown.replaceChildren();dropdown.disabled=true;
      groupSelect.replaceChildren();groupSelect.disabled=true;
      peek.className='preview';peek.textContent=t('refresh');sync();
    }
    function problem(text) {
      invalidate();peek.textContent=text;peek.classList.add('warning');
    }
    function display() {
      const d={',':'comma','\t':'tab',';':'semi','|':'pipe'};
      peek.classList.remove('warning');
      peek.replaceChildren(el('div','',t('rows',n(meta.total))+' · '+t(d[meta.delimiter])+' · '+meta.encoding.toUpperCase()));
      if (useScope.checked && (spec.scope==null || spec.scope===spec.key)) {
        peek.classList.add('warning');
        peek.append(t(meta.headers.length<2?'scopeNeedsColumn':spec.scope==null?'pickScope':'BAD_SCOPE'));
        return;
      }
      peek.append(t('peek')+' · ');
      for (const [k,row] of meta.preview.entries()) {
        const value=row[spec.key];
        if (k) peek.append(' / ');
        if (useScope.checked) peek.append(codeBox(row[spec.scope]||'""'),' · ');
        peek.append(codeBox(value===''?'""':value));
      }
    }
    function schedule(ms=0) {
      invalidate();
      if (!spec.bytes && !spec.text) { peek.textContent=t('choose');return; }
      const token=revision;
      timer=setTimeout(async()=>{
        try {
          const preview=await rpc('preview',spec);
          if (revision!==token || !box.isConnected) return;
          meta=preview;
          // Follow a user-selected header only when the preview still identifies it uniquely.
          const locate=(selection,fallback)=>{
            if (!selection?.header||!spec.header) return selection?.key??fallback;
            const found=meta.headers.indexOf(selection.name);
            return found===meta.headers.lastIndexOf(selection.name)?found:-1;
          };
          const chosen=locate(anchor,spec.key);
          const by=locate(groupAnchor,spec.scope);
          spec.scope=Number.isInteger(by)&&by>=0&&by<meta.headers.length?by:null;
          const reset=chosen<0 || chosen>=meta.headers.length;
          if (reset) {
            const placeholder=new Option(t('key')+'…','');placeholder.disabled=true;
            dropdown.add(placeholder);
          }
          const groupPlaceholder=new Option(t('pickGroup'),'');
          groupPlaceholder.disabled=true;groupSelect.add(groupPlaceholder);
          for (const [index,name] of meta.headers.entries()) {
            const column=(index+1)+' · '+safeView(name);
            dropdown.add(new Option(column,index));
            groupSelect.add(new Option(column,index));
          }
          dropdown.disabled=false;
          groupSelect.value=spec.scope==null?'':String(spec.scope);
          groupSelect.disabled=false;
          if (reset) {
            dropdown.value='';peek.textContent=t('chooseColumn');peek.classList.add('warning');sync();return;
          }
          spec.key=chosen;
          dropdown.value=String(spec.key);
          editor.ready=true;display();sync();
        } catch(err) { if (revision===token) problem(describeError(err)); }
      },ms);
    }
    async function upload(files) {
      if (!files?.length) return;
      if (!i && !edit && files.length===2 && total===1 && !data[1] && !spec.bytes && !spec.text) {
        controls.querySelector('[data-mode="2"]').click();
        data[1].upload([files[1]]);
        files=[files[0]];
      }
      const file=files[0];
      const token=++readRevision;
      invalidate();
      // Do not reuse a previous file after a rejected import.
      resetColumns();delete spec.bytes;delete spec.name;spec.text='';area.value='';
      paintMode();
      if (files.length!==1) { problem(t(files.length>2?'tooManyFiles':'onlyOne'));return; }
      if (file.size>8*1024*1024) { problem(t('TOO_LARGE'));return; }
      try {
        const bytes=new Uint8Array(await file.arrayBuffer());
        if (token!==readRevision || !box.isConnected) return;
        spec.bytes=bytes; spec.name=file.name;
        paintMode();schedule();
      } catch { if (token===readRevision) problem(t('failure')); }
    }
    filePicker.onchange=()=>{upload(filePicker.files);filePicker.value='';};
    box.ondragover=e=>{e.preventDefault();box.classList.add('over');};
    box.ondragleave=()=>box.classList.remove('over');
    box.ondrop=e=>{e.preventDefault();box.classList.remove('over');upload(e.dataTransfer.files);};
    area.oninput=()=>{
      ++readRevision; spec.text=area.value;delete spec.name;schedule(160);
    };
    del.onchange=()=>{spec.delimiter=del.value;schedule();};
    enc.onchange=()=>{spec.encoding=enc.value;schedule();};
    header.onchange=()=>{spec.header=header.checked;schedule();};
    dropdown.onchange=()=>{
      spec.key=Number(dropdown.value);
      anchor={key:spec.key,header:spec.header,name:meta.headers[spec.key]};
      peek.classList.remove('warning');editor.ready=true;display();sync();
    };
    groupSelect.onchange=()=>{
      spec.scope=groupSelect.value===''?null:Number(groupSelect.value);
      groupAnchor=spec.scope==null?null:{key:spec.scope,header:spec.header,name:meta.headers[spec.scope]};
      if (editor.ready) display();
      sync();
    };
    paintMode(); schedule();
  }
  createEditor(0);mode(total);
  foot.append(tips,check);
  const tools=el('div','line group-tools');
  tools.append(controls,switcher);
  target.append(tools,guide,block,error,foot);
  if (incoming.length) data[0].upload(incoming);
  else if (!edit) block.querySelector('textarea')?.focus();
}
async function openDetail(index) {
  const target=showModal(t('detail'));
  const lead=el('div','detail-lead');
  const info=el('p','notice');
  const details=el('div');
  let current='detail',page=0,requestNumber=0;
  const control=segments([['detail',t('keyGroup')],['sources',t('rowGroup')]],current,mode=>{
    current=mode;page=0;loadRows().catch(fail);
  });
  target.append(lead,control,details,info);
  async function loadRows() {
    const seq=++requestNumber;
    const lines=current==='sources';
    const g=await rpc(current,{index,page});
    if (seq!==requestNumber || !control.isConnected) return;
    const pair=state.report.summary.files===2;
    const physical=el('table','detail-table');
    const th=physical.createTHead().insertRow();
    for(const text of [t('input'),...(lines?[t('sourceCol'),t('number')]:[t('file','A'),...(pair?[t('file','B')]:[])])]) {
      th.append(el('th','',text));
    }
    if (!lines) {
      lead.replaceChildren(t('output')+' · ',codeBox(g.value));
      if (g.scope!=null) lead.prepend(t('groupName')+' · ',codeBox(g.scope),el('br'));
      info.textContent=pair?t('pairHelp',n(g.a),n(g.b),n(g.exact),n(g.extra)):t('singleHelp',n(g.total));
    }
    const entries=lines?g.items:g.members;
    const b=physical.createTBody();
    function fmt(count,line) {return count?t('counts',n(count),n(line)):'—';}
    for (const entry of entries) {
      const row=b.insertRow();
      row.insertCell().append(lines?codeBox(entry.raw):highlight(entry.raw,g.value));
      if (lines) {
        row.insertCell().textContent=entry.side?'B':'A';
        row.insertCell().textContent=n(entry.line);
      } else {
        row.insertCell().textContent=fmt(entry.a,entry.la);
        if(pair) row.insertCell().textContent=fmt(entry.b,entry.lb);
      }
    }
    details.replaceChildren(physical);
    if (!lines) details.append(el('p','muted',t('countHelp')));
    if (g.clipped||g.scopeClipped||entries.some(e=>e.clipped)) details.append(el('p','muted',t('clipped')));
    const pages=Math.ceil(g.total/(lines?30:20));
    if (pages>1) {
      const bar=el('div','pager');
      bar.append(el('span','',t('pages',n(page+1),n(pages))));
      for(const dir of [-1,1]) {
        const btn=button('',()=>{
          for(const b of bar.querySelectorAll('button')) b.disabled=true;
          page+=dir;loadRows().catch(fail);
        },'icon');
        btn.disabled=page+dir<0 || page+dir>=pages;
        const name=dir<0?'prev':'next';
        label(btn,t(name));btn.append(icon(name));bar.append(btn);
      }
      details.append(bar);
    }
    $('modal').scrollTop=0;
  }
  await loadRows();
}
function openHelp() {
  const target=showModal(t('about'));
  target.append(el('p','',t('whatNext')));
  for(const [a,b] of [['whyTitle','whyText'],['mathTitle','mathText'],['privacyTitle','privacyText']]) {
    target.append(el('h3','',t(a)),el('p','muted',t(b)));
  }
  target.append(el('h3','',t('groupToggle')),el('p','muted',t('groupGuide')));
  target.append(el('h3','',t('reviewFile')),el('p','muted',t('reviewNote')));
  const buttons=el('div','actions');
  for(const [name,raw] of Object.entries(sampleData)) {
    buttons.append(button(name+'.csv',()=>download(name+'.csv',raw,'text/csv;charset=utf-8')));
  }
  for (const file of storeFiles()) {
    buttons.append(button(file.name,()=>download(file.name,file.text,'text/csv;charset=utf-8')));
  }
  target.append(el('h3','',t('sampleFiles')),buttons);
}
// Never reuse the address bar, search, column names, file names or local rows.
function openDemoShare() {
  if (!state.demo || !state.report || state.busy) return;
  const target=showModal(t('shareDemo'));
  const summary=state.report.summary;
  const demo=summary.scoped?'stores':summary.files===1?'single':'join';
  const lang=zh?'zh':'en';
  const model=state.model==='js'?'js':'excel';
  const label=model==='js'?'JS Number':'Excel';
  const base='https://zfen0061-lang.github.io/csv-keycheck/';
  const url=base+'?'+new URLSearchParams({lang,demo,model});
  const question=demo==='join'?t('askJoin',summary.projectedPairs,label):
    t(demo==='stores'?'askStores':'askSingle',label);
  const preview=el('div','notice',question);
  preview.id='demoText';
  const link=el('a','',url);
  link.href=url;link.rel='noopener noreferrer';link.target='_blank';
  preview.append(link);
  const actions=el('div','actions');
  for (const only of [false,true]) {
    const copy=button(t(only?'copyLink':'copyExample'),async()=>{
      try {
        await navigator.clipboard.writeText(only?url:question+'\n'+url);
        copy.textContent=t('copied');
      } catch {
        if (!preview.isConnected) return;
        const range=document.createRange();
        range.selectNodeContents(only?link:preview);
        const selection=window.getSelection();
        selection.removeAllRanges();selection.addRange(range);
        copy.textContent=t('manualCopy');
      }
    },only?'':'primary');
    copy.id=only?'copyExampleLink':'copyExample';
    actions.append(copy);
  }
  const puzzle=el('a','',t('trySix'));
  puzzle.href=base+'six/?lang='+lang;
  puzzle.rel='noopener noreferrer';puzzle.target='_blank';
  actions.append(puzzle);
  target.append(el('p','muted',t('shareHelp')),preview,actions);
}
function openReport() {
  const content=showModal(t('report'));
  const s=state.report.summary;
  // Keep an explicit allowlist. Never serialize the inputs, headers, groups, or examples.
  const keys=['files','rows','blankRows','distinct','projectedDistinct','changedRows','unsupportedRows',
    'duplicateRows','collisionGroups','lostKeys','affectedRows','exactPairs','projectedPairs','extraPairs'];
  const lines=['# CSV KeyCheck 0.3.0','', '- '+t('model')+' · '+(s.model==='js'?'JS Number':'Excel 15')];
  if (s.scoped) {
    lines.push('- '+t('scopedReport'),'- '+t('blankScopeRows')+' · '+s.blankScopeRows);
  }
  for (const k of keys) {
    if (s[k]!==null) lines.push('- '+t(k==='rows'?'totalRows':k)+' · '+s[k]);
  }
  lines.push('',t('disclaimer'),'');
  const body=lines.join('\n');
  const pre=el('pre','',body);pre.id='counts';
  const feedback=document.querySelector('.feedback').cloneNode(false);
  feedback.textContent=t('askFeedback');feedback.append(icon('external'));
  const buttons=el('div','actions');
  const copy=button(t('copy'),async()=>{
    try {
      await navigator.clipboard.writeText(body);
      copy.textContent=t('copied');
    } catch {
      const range=document.createRange();range.selectNodeContents(pre);
      const selection=window.getSelection();selection.removeAllRanges();selection.addRange(range);
      copy.textContent=t('manualCopy');
    }
  });
  const save=button(t('saveReport'),()=>download('keycheck-counts.md',body,'text/markdown;charset=utf-8'),'primary');
  save.id='saveReport';buttons.append(save,copy,feedback);
  content.append(el('p','',t('reportInfo')),pre,buttons,el('p','notice',t('publicNote')));
}
async function exportWorkbook(review=false) {
  if (state.busy) return;
  setBusy(true);
  $('status').hidden=true;
  const key=review?'reviewFile':'export';
  const text=$(key).querySelector('span');
  text.textContent=t('saving');
  try {
    const {bytes,stats}=await rpc('export',{review,lang:zh?'zh':'en'});
    download(review?'keycheck-review.xlsx':'keycheck-originals.xlsx',bytes,'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    notifyUser(t('saved',n(stats.cells),n(stats.sheets)));
  } catch(err) {fail(review&&err.code==='TOO_MANY_CELLS'?
    {code:state.report.summary.scoped?'scopedReviewLimit':'reviewLimit'}:err);}
  finally {text.textContent=t(key);setBusy(false);}
}
