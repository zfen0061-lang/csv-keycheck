async function openPairs() {
  const {extraPairs} = state.report.summary;
  if (!extraPairs || state.busy) return;
  const target = showModal(t('pairsTitle', n(extraPairs), state.model === 'js' ? 'JS Number' : 'Excel'), true);
  const note = el('p', '', t('pairIntro'));
  const body = el('div');
  const actions = el('div','pair-actions');
  const status = el('p','muted');
  status.setAttribute('role','status');
  const save = button(t('pairFile'),savePairs);
  save.id='pairFile';
  save.prepend(icon('download'));
  async function savePairs() {
    if (state.busy) return;
    setBusy(true);
    save.disabled=true;
    status.textContent=t('saving');
    try {
      const {bytes,stats}=await rpc('export',{pairs:true,lang:zh?'zh':'en'});
      download('keycheck-extra-pairs.xlsx',bytes,'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
      status.textContent=t('saved',n(stats.cells),n(stats.sheets));
    } catch(err) {
      status.textContent=describeError(err);
      if (!actions.isConnected) fail(err);
    } finally {
      setBusy(false);
      save.disabled=false;
    }
  }
  const controls = el('div', 'pair-controls');
  const count = el('span');
  count.setAttribute('role','status');
  const form = el('form','pair-jump');
  const page = el('input');
  page.type='text'; page.inputMode='numeric'; page.autocomplete='off'; page.maxLength=9;
  page.id='pairPage'; page.pattern='[1-9][0-9]*'; page.required=true;
  label(page,t('pairPage'));
  let current=0, pages=1, waiting=false;
  const prev=button('',()=>go(current-1),'icon'), next=button('',()=>go(current+1),'icon');
  for (const [btn,name] of [[prev,'prev'],[next,'next']]) {
    label(btn,t(name)); btn.append(icon(name));
  }
  const jump=button(t('pairGo'),null);
  jump.type='submit';
  const last=button(t('pairLast'),()=>go(pages-1));
  last.id='pairLast';
  form.onsubmit=e=>{e.preventDefault();go(Math.min(Number(page.value),pages)-1);};
  form.append(prev,page,jump,next,last);
  controls.append(count,form);
  target.append(note,actions,controls,body);
  function go(to) {
    if (!waiting && to>=0 && to<pages) load(to).catch(fail);
  }
  async function load(to) {
    waiting=true;
    const {total,limit,size,items}=await rpc('pairs',{page:to});
    if (!body.isConnected) return;
    if (!actions.childElementCount) {
      if (total<=limit) {
        status.textContent=t('pairPrivate');
        actions.append(save,status);
      } else {
        actions.append(el('p','muted',t('pairLimitHint',n(limit))));
      }
    }
    current=to; pages=Math.ceil(total/size);
    const start=current*size;
    count.textContent=t('pairRange',n(start+1),n(start+items.length),n(total));
    form.hidden=pages===1;
    page.value=String(current+1);
    label(page,t('pages',n(current+1),n(pages)));
    prev.disabled=!current;
    last.disabled=next.disabled=current===pages-1;
    const table=el('table','detail-table pair-table');
    const head=table.createTHead().insertRow();
    for (const name of [t('pairSource','A'),t('pairSource','B'),t('pairProjected')]) {
      const th=el('th','',name); th.scope='col'; head.append(th);
    }
    const rows=table.createTBody();
    for (const p of items) {
      const row=rows.insertRow();
      for (const [line,id] of [[p.lineA,p.idA],[p.lineB,p.idB]]) {
        row.insertCell().append(el('small','',t('pairLine',n(line))),highlight(id,p.value));
      }
      const out=row.insertCell();
      if (p.scope!=null) out.append(el('small','',t('groupName')+' · '+safeView(p.scope)));
      out.append(codeBox(p.value));
    }
    body.replaceChildren(table);
    if (items.some(p=>p.clipped)) body.prepend(el('p','muted',t('clipped')));
    $('modal').scrollTop=0;
    waiting=false;
  }
  await load(0);
}
