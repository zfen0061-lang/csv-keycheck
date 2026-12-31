$('open').onclick=()=>openInput(false);
$('edit').onclick=()=>openInput(true);
$('clear').onclick=()=>newDemo();
$('export').onclick=()=>exportWorkbook();
$('reviewFile').onclick=()=>exportWorkbook(true);
$('close').onclick=()=>$('modal').close();
$('modal').onclose=()=>{if (!$('modal').open) $('content').replaceChildren();};
$('share').onclick=openReport;
$('shareDemo').onclick=openDemoShare;
$('viewPairs').onclick=()=>openPairs().catch(fail);
for (const x of document.querySelectorAll('[data-help]')) x.onclick=openHelp;
for (const id of ['en','zh']) $(id).onclick=()=>{
  zh=id==='zh';renderLanguage();
  if (state.report) render().catch(fail);
};
for (const id of ['excel','js']) $(id).onclick=()=>{
  if (id!==state.model) analyze(state.inputs,state.demo,id,true).catch(fail);
};
for (const [direction,amount] of [['prev',-1],['next',1]]) {
  $('ex'+direction[0].toUpperCase()+direction.slice(1)).onclick=()=>{
    state.example+=amount;renderProof().catch(fail);
  };
  $(direction).onclick=()=>{
    state.page+=amount;renderList().then(()=>$('tabs').scrollIntoView({block:'nearest'})).catch(fail);
  };
}
$('exDetail').onclick=()=>{if(state.selected)openDetail(state.selected.index).catch(fail);};
let searchTimer;
$('search').oninput=()=>{
  state.page=0;++state.listVersion;
  $('prev').disabled=$('next').disabled=true;
  clearTimeout(searchTimer);
  searchTimer=setTimeout(()=>renderList().catch(fail),100);
};
window.addEventListener('dragover',e=>{
  if (!e.dataTransfer?.types.includes('Files')) return;
  e.preventDefault();
  $('dropHint').hidden=state.busy||$('modal').open;
});
for (const event of ['dragend','blur','dragleave']) window.addEventListener(event,e=>{
  if (event!=='dragleave'||!e.relatedTarget) $('dropHint').hidden=true;
});
window.addEventListener('drop',e=>{
  $('dropHint').hidden=true;
  if (!e.dataTransfer?.types.includes('Files')) return;
  e.preventDefault();
  if (state.busy || $('modal').open || !state.report) return;
  const files=Array.from(e.dataTransfer.files);
  if (files.length>2) { fail({code:'tooManyFiles'});return; }
  if (files.length) { $('status').hidden=true;openInput(false,files); }
});
renderLanguage();
try {startWorker();newDemo(param.get('demo')==='single',param.get('demo')==='stores');}
catch {fail({code:'unavailable'});}
