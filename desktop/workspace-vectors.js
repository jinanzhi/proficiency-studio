function defaultVectorEnds(name,t){
  const trial=/ - 试用 (\d+)对(?: (\d+))?$/.exec(name);
  const left=t('反向','Reverse');
  const tag=trial?' '+t('试用','Trial')+trial[1]+(trial[2]?'#'+trial[2]:''):'';
  const base=trial?name.slice(0,trial.index):name;
  // Match the input and backend UTF-16 limit without splitting a surrogate pair.
  const short=base.slice(0,Math.max(0,16-tag.length)).replace(/[\uD800-\uDBFF]$/,'').trimEnd();
  const right=short&&tag.length<16?short+tag:t('正向','More');
  return [left,right===left?t('正向','More'):right];
}
const vectorPaneKey='proficiency.vectorPane.v1';
let lastVectorPane='mix';
try{
  const saved=localStorage.getItem(vectorPaneKey);
  if(['mix','create','train','more'].includes(saved))lastVectorPane=saved;
}catch{ /* Keep the session default if storage is unavailable. */ }
const forgeKey='proficiency.vectorDraft.v2';
try{localStorage.removeItem('proficiency.vectorDraft.v1');}catch{}
let forgeDraft=null;
try{
  const saved=JSON.parse(localStorage.getItem(forgeKey));
  if(saved?.values&&typeof saved.values==='object')forgeDraft=saved;
}catch{}
function persistForgeDraft(){
  try{
    if(!forgeDraft)localStorage.removeItem(forgeKey);
    else{
      const {vfQuestions,...values}=forgeDraft.values;
      localStorage.setItem(forgeKey,JSON.stringify({...forgeDraft,values}));
    }
  }catch{ /* A restricted window still keeps in-memory drafts. */ }
}
async function renderVectors(sequence,selectedModel){
  let [status,presetCount]=await Promise.all([api('runtime.status'),api('vectors.presetCount')]);
  if(sequence!==settingsSequence)return;
  const live=()=>sequence===settingsSequence&&settingsTab==='vectors',t=tr;
  const names=s=>s.vectorModels??s.models.map(m=>m.name);
  let models=names(status);
  if(!selectedModel&&forgeDraft&&models.includes(forgeDraft.model))selectedModel=forgeDraft.model;
  let model=models.includes(selectedModel)?selectedModel:models.includes(status.config.model)?status.config.model:models[0];
  const short=n=>n.replace(/(?:-00001-of-\d{5})?\.gguf$/i,'');
  const options=()=>models.map(n=>`<option value="${esc(n)}" ${n===model?'selected':''}>${esc(short(n))}</option>`).join('');
  const labelInput=()=>`<label>${t('正向标签','Positive label')}<input type="text" maxlength="16" id="vfEditRight"></label>`;
  $('#settingsView').innerHTML=settingsFrame('vectors',`
    <div class="vector-lab">
      <section class="setting-panel vf-board">
        <label for="vfModel">${t('目标模型','Target model')}</label>
        <select id="vfModel">${options()}</select>
        <div id="vfStatus" hidden>
          <div class="vf-task"><strong id="vfJobName"></strong><span id="vfRate"></span><button id="vfCancel" hidden>${t('暂停并保存','Pause and save')}</button></div>
          <div id="vfJobModel" class="item-sub" hidden></div>
          <progress id="vfProgress" hidden></progress>
          <div id="vfJob" role="status" class="item-sub"></div>
        </div>
        <div id="vfPending" hidden></div>
        <div class="vf-tabs" role="group" aria-label="${t('向量工具','Vector tools')}">
          ${[['mix',t('调节','Sliders')],['create',t('制作语料','Create corpus')],['train',t('炼制向量','Train vector')],['more',t('更多','More')]].map(([key,title])=>`<button data-tab="${key}" aria-pressed="false">${title}</button>`).join('')}
        </div>
        <section data-pane="mix">
          <div class="vf-bar"><div id="vfSaved" role="status" class="item-sub"></div><div class="vf-save-actions"><button id="vfRemount" hidden disabled></button><button class="primary" id="vfSave" disabled>${t('保存','Save')}</button></div></div>
          <input type="search" id="vfSearch" placeholder="${t('查找向量','Find a vector')}" hidden>
          <div id="vfSingleRow"></div>
          <div id="vfMixer"><div id="vfRows"></div></div>
          <p id="vfEmpty" class="item-sub" hidden>${t('当前模型还没有滑块。先制作语料，或使用已有语料炼制。','No sliders yet. Create a corpus or train from a saved one.')}</p>
        </section>
        <div id="vfMaker">
          <section data-pane="create" id="vfAutoPanel" hidden>
            <label>${t('生成模型','Response model')}<select id="vfAuthor"></select></label>
            <div class="vf-bar">
              <div><strong>${t('① 原回复底稿','① Original replies')}</strong>
              <div class="item-sub" id="vfBaselineInfo"></div></div>
              <button id="vfLocateBaseline" type="button" hidden>${t('打开底稿所在文件夹','Show original replies in folder')}</button>
              <button id="vfBaseline" type="button">${t('生成底稿','Generate replies')}</button>
            </div>
            <strong>${t('② 按方向改写','② Rewrite in a chosen style')}</strong>
            <div class="vf-files">
              <label>${t('语料名称 · 可选','Corpus name · optional')}<input id="vfName" maxlength="64" placeholder="${t('默认使用改写方向','Defaults to the direction')}"></label>
              <label>${t('原回复 · 分层抽取','Original replies · stratified sampling')}<select id="vfCount"><option value="8">${t('8 题 · 试跑','8 · trial')}</option><option value="40">${t('40 题','40 prompts')}</option><option value="80" selected>${t('80 题','80 prompts')}</option><option value="${presetCount}">${t(presetCount+' 题 · 全部打乱',presetCount+' · Shuffle all')}</option><option value="file">${t('自选 JSON · 问题与原回复','Custom JSON · questions and original replies')}</option></select></label>
            </div>
            <input type="file" hidden id="vfQuestions" accept=".json,application/json">
            <div class="item-sub" id="vfPreviousFile"></div>
            <label>${t('改写方向','Rewrite direction')}<textarea id="vfPlus" rows="3" maxlength="500" placeholder="${t('例如 语气自然亲切，主动表达关心','e.g. Use a warm, caring tone')}"></textarea></label>
            <p class="item-sub">${t('每题使用已有原回复，只生成改写版。向右增强，向左反向。','Rewrite each original once. Move right to strengthen the style or left to reverse it.')}</p>
            <div class="vf-actions"><button id="vfBuild" class="primary">${t('制作语料','Build corpus')}</button><button id="vfClear">${t('清空草稿','Clear draft')}</button></div>
          </section>
          <section data-pane="train" hidden>
            <label for="vfBatch">${t('语料库','Corpus library')}</label>
            <div class="vf-bar vf-library">
              <select id="vfBatch"></select>
              <button id="vfExtend" type="button">${t('追加并另存','Mix a copy')}</button>
              <button id="vfCorpusFolder" type="button">${t('打开文件夹','Open folder')}</button>
              <button id="vfReview" type="button">${t('自动评估语料','Review corpus')}</button>
              <button id="vfDelete" class="vf-danger">${t('删除语料','Delete corpus')}</button>
            </div>
            <p id="vfNoBatch" class="item-sub">${t('暂无语料。先到「制作语料」改写原回复。','Create a corpus of paired answers first.')}</p>
            <div id="vfTrainFields">
              <label>${t('向量名称','Vector name')}<input id="vfVectorName" maxlength="64"></label>
              <div class="vf-files">
                <label>${t('采集模式','Capture')}${controlHelp('vfModes')}<select id="vfModes"><option value="auto">${t('自动适配','Auto')}</option><option value="direct">${t('仅直答','Direct only')}</option><option value="thinking">${t('仅思考','Thinking only')}</option><option value="both">${t('直答 + 思考','Direct + thinking')}</option></select></label>
              </div>
              <p class="item-sub">${t('使用顶部的目标模型。新滑块默认归零。','Uses the target model above. New sliders start at zero.')}</p>
              <div class="vf-actions"><button class="primary" id="vfAuto" disabled>${t('开始炼制','Train vector')}</button></div>
            </div>
          </section>
        </div>
        <section id="vfAdvanced" data-pane="more" hidden>
          <div class="vf-files">
            <label>${t('公共向量','Shared vector')}<select id="runtimeControlVector"></select></label>
          </div>
          <p class="item-sub" id="vfStats"></p>
          <div class="vf-bar"><input id="vfImportName" maxlength="64" placeholder="${t('导入向量名称','Imported vector name')}"><button id="vfImport">${t('导入风格 GGUF','Import style GGUF')}</button></div>
          <div class="setting-actions"><button id="importControlVectorInline">${t('导入公共向量','Import shared vector')}</button><button id="vfFolder">${t('打开目录','Open folder')}</button></div>
        </section>
        <button id="vfUnload" type="button" hidden>${t('卸载模型','Unload model')}</button>
      </section>
      <dialog id="vfAddDialog">
        <strong id="vfAddTitle"></strong>
        <p id="vfAddModel" class="item-sub"></p>
        <label>${t('另存名称','Save as')}<input id="vfMixName" maxlength="64"></label>
        <label>${t('本次改写方向','Rewrite direction')}<textarea id="vfMixStyle" rows="3" maxlength="500"></textarea></label>
        <select id="vfTarget" aria-label="${t('补充题量','Corpus target')}"></select>
        <input hidden id="vfAddFile" type="file" accept=".json,application/json">
        <label id="vfMixAmount">${t('处理题数','Questions')}<input type="number" id="vfMixCount" min="1"></label>
        <p>${t('只改所选题，原语料和已有向量不变。','Only selected answers change. The original corpus and vectors stay intact.')}</p>
        <div class="setting-actions"><button id="vfAddCancel">${t('取消','Cancel')}</button><button id="vfAddGo" class="primary">${t('开始追加','Start')}</button></div>
      </dialog>
      <dialog id="vfRenameFile">
        <form>
          <label>${t('向量文件名','Vector filename')}<input id="vfNewName" required maxlength="64" autocomplete="off"></label>
          <p class="item-sub">${t('无需填写 .gguf。共用此向量的量化版本会同步改名，原语料不变。','Omit .gguf. All quantizations sharing this vector will use the new name. The corpus stays unchanged.')}</p>
          <p id="vfNameError" role="alert" hidden></p>
          <div class="setting-actions"><button type="button" id="vfFileCancel">${t('取消','Cancel')}</button><button class="primary" type="submit" id="vfFileSave">${t('改名','Rename')}</button></div>
        </form>
      </dialog>
      <dialog id="vfRename">
        <strong>${t('修改滑块标签','Rename slider labels')}</strong>
        <div class="vf-files">${labelInput()}</div>
        <p id="vfLabelError" role="alert" hidden></p>
        <div class="setting-actions"><button id="vfDismiss">${t('取消','Cancel')}</button><button class="primary" id="vfApply">${t('保存','Save')}</button></div>
      </dialog>

    </div>`);
  const select=$('#vfModel'),rows=$('#vfRows'),save=$('#vfSave'),note=$('#vfSaved');
  const imp=$('#vfImport'),cancel=$('#vfCancel'),progress=$('#vfProgress');
  const file=$('#runtimeControlVector'),one=$('#vfSingleRow'),search=$('#vfSearch');
  const nht=n=>/qwen4-35b-a3b-cvec-nht\.gguf$/i.test(n);
  let dirty=false,revision=0,available=false,valid=false,phase='',saving=false;
  const author=$('#vfAuthor'),batch=$('#vfBatch'),build=$('#vfBuild');
  const unload=$('#vfUnload'),remove=$('#vfDelete'),vectorName=$('#vfVectorName');
  let pane='',deleting=false;
  function showPane(next){
    if(!live())return;
    pane=next;
    if(pane!==lastVectorPane){
      lastVectorPane=pane;
      try{localStorage.setItem(vectorPaneKey,pane);}catch{ /* Keep the in-memory selection. */ }
    }
    for(const el of $('.vector-lab').querySelectorAll('[data-pane]'))el.hidden=el.dataset.pane!==pane;
    for(const btn of $('.vf-tabs').children)btn.setAttribute('aria-pressed',String(btn.dataset.tab===pane));
    const actions=$('[data-pane="'+pane+'"] .vf-actions');
    if(actions)actions.firstElementChild.after(unload);
    unload.hidden=!actions;
  }
  for(const btn of $('.vf-tabs').children)btn.onclick=()=>showPane(btn.dataset.tab);
  showPane(lastVectorPane);
  function libraryState(){
    remove.disabled=!batch.value||deleting||phase==='running';
    $('#vfReview').disabled=remove.disabled;
    $('#vfExtend').disabled=remove.disabled||unloading;
    $('#vfNoBatch').hidden=!!batch.value;
    $('#vfTrainFields').hidden=!batch.value;
  }
  const remount=$('#vfRemount');
  let mounted=status.loadedModel,remounting=false;
  let unloading=false,owned=!!status.owned;
  unload.onclick=guarded(async()=>{
    if(unload.disabled||unloading)return;
    unloading=true;buttons();
    try{
      await api('runtime.stop');
      await pollRuntime();
      if(live()&&!owned)notify(t('本地模型已卸载','Local model unloaded'));
    }finally{unloading=false;if(live())buttons();}
  });
  function authors(){
    const old=author.value;
    author.innerHTML=options();
    author.value=models.includes(old)?old:models.find(x=>/gemma[-_ ]?4.*26b.*uncensored/i.test(x)&&!/dark[-_ ]?craving/i.test(x))||models[0]||'';
  }
  authors();
  let previousFile=forgeDraft?.questionPath||'';
  const questions=$('#vfQuestions');
  questions.onchange=()=>{previousFile=questions.files[0]?workspace.filePath(questions.files[0]):'';$('#vfPreviousFile').textContent='';};
  $('#vfCount').onchange=()=>{
    questions.hidden=$('#vfCount').value!=='file';
    $('#vfPreviousFile').textContent=!questions.hidden&&previousFile&&!questions.files.length?
      t('已选文件 ','Selected file ')+previousFile.replaceAll('\\','/').split('/').pop():'';
  };
  const sourceCount=$('#vfCount');
  const baselineButton=$('#vfBaseline'),locateBaseline=$('#vfLocateBaseline');
  locateBaseline.onclick=guarded(async()=>{
    if(!await api('vectors.locateBaseline')){
      setBaseline(0);
      notify(t('未找到底稿文件','Original replies file not found'));
    }
  });
  function setBaseline(count){
    presetCount=count;
    $('#vfBaselineInfo').textContent=count?t('已有 '+count+' 条原回复，可重复使用。',count+' original replies ready to reuse.'):
      t('用内置题库逐题生成原回复，或在下方自选 JSON。','Answer the bundled questions once, or select your own JSON below.');
    baselineButton.hidden=count>0;
    locateBaseline.hidden=!count;
    const fileOption=sourceCount.querySelector('option[value="file"]');
    sourceCount.replaceChildren();
    for(const n of new Set([8,40,80,count])){
      if(n<1||n>count)continue;
      const text=n===count?t(n+' 题 · 全部打乱',n+' · Shuffle all'):n===8?t('8 题 · 试跑','8 · trial'):t(n+' 题',n+' prompts');
      sourceCount.add(new Option(text,String(n),n===Math.min(80,count),n===Math.min(80,count)));
    }
    sourceCount.add(fileOption);
    sourceCount.value=count?String(Math.min(80,count)):'file';
    sourceCount.onchange();
  }
  setBaseline(presetCount);
  baselineButton.onclick=guarded(async()=>{
    if(baselineButton.disabled)return;
    baselineButton.disabled=true;
    try{
      const job=await api('vectors.start',{auto:true,baseline:true,model:author.value});
      if(live())await watch(job);
    }finally{if(live())buttons();}
  });
  async function batches(prefer){
    const list=await api('vectors.batches');
    if(!live())return;
    const old=prefer||batch.value;
    batch.innerHTML=list.length?list.map(n=>'<option>'+esc(n)+'</option>').join(''):'<option value="">'+t('先制作语料','Build a corpus first')+'</option>';
    if(list.includes(old))batch.value=old;
    if(!vectorName.value||old!==batch.value)vectorName.value=batch.value;
    buttons();
  }
  $('#vfReview').onclick=guarded(async()=>{
    const name=batch.value,ignored=new Set();
    const dialog=document.createElement('dialog');
    dialog.className='corpus-review';
    dialog.innerHTML=`<div class="dialog-heading"><h2>${t('自动评估语料','Review corpus')} · ${esc(name)}</h2><button type="button" data-close>${t('关闭','Close')}</button></div>
      <div class="review-options">
        <label>${t('最多移除','Remove up to')} <input type="number" min="0" step="1" data-limit disabled></label>
        <label><input type="checkbox" checked data-length> ${t('平衡总字数（±20%）','Balance total length (±20%)')}</label>
      </div>
      <div data-summary></div>
      <p>${t('对比每对原文和改写，增加记 1，减少记 −1。净增至少 3 对且占 15% 才列出。点词可豁免，再点恢复。','Each pair votes +1 for an increase or −1 for a decrease. Net gains of at least 3 pairs and 15% appear here. Click to exempt or restore.')}</p>
      <div data-terms></div><details><summary data-count></summary><ol data-list></ol></details>
      <div class="dialog-actions"><input data-output maxlength="64" aria-label="${t('另存名称','Save as')}"><button class="primary" data-save disabled>${t('一键优化并另存','Optimize a copy')}</button></div>`;
    document.body.append(dialog);
    const find=k=>dialog.querySelector('[data-'+k+']');
    const limit=find('limit'),save=find('save'),balance=find('length');
    find('output').value=name.slice(0,50)+t(' - 优化',' - Clean');
    let hash,seq=0,busy=false;
    const pct=x=>(100*x).toFixed(1)+'%';
    const run=guarded(async(write=false)=>{
      if(busy)return;
      const id=++seq;
      save.disabled=true;
      find('terms').inert=true;
      if(write){
        busy=true;
        for(const el of dialog.querySelectorAll('input,button'))el.disabled=true;
      }
      find('summary').textContent=t('正在评估…','Reviewing…');
      try{
        const data=await api('vectors.review',{name,hash,save:write,ignore:[...ignored],length:balance.checked,
          limit:limit.value===''?undefined:Number(limit.value),output:find('output').value.trim()});
        if(write){dialog.close();if(live()){vectorName.value=data;await batches(data);}return;}
        if(id!==seq||!dialog.open)return;
        hash=data.hash;
        const {n,cap,initial,final,terms,removed}=data;
        limit.disabled=false;limit.max=cap;
        limit.value=Math.min(cap,Math.max(0,Math.floor(limit.value===''?Math.ceil(n*.1):Number(limit.value))));
        find('summary').textContent=t('保留 '+(n-removed.length)+' / '+n+' 对 · 改写总长相对原文 ',(n-removed.length)+' / '+n+' pairs kept · Length vs original ')+pct(initial)+' → '+pct(final);
        find('terms').innerHTML=terms.map(({word,net,remaining,up,down})=>
          `<button type="button" data-word="${esc(word)}" aria-pressed="${ignored.has(word)}">${esc(word)} · ${ignored.has(word)?t('已豁免','Exempt'):'↑'+up+' ↓'+down+' · '+pct(net/n)+' → '+pct(remaining/(n-removed.length))}</button>`).join('')||t('没有明显偏高的字词','No marked increases');
        find('count').textContent=t('预计移除 '+removed.length+' 对 · 按影响排序','Removing '+removed.length+' pairs · highest impact first');
        find('list').innerHTML=removed.map(r=>`<li>#${r.i+1} · ${r.b} → ${r.a}　${esc(r.q)}</li>`).join('');
        save.disabled=!removed.length;
      }catch(e){
        if(id===seq){find('summary').textContent=e.message;if(write)save.disabled=false;}
      }finally{
        if(id===seq)find('terms').inert=false;
        if(write){busy=false;for(const el of dialog.querySelectorAll('input,button:not([data-save])'))el.disabled=false;}
      }
    });
    dialog.oncancel=e=>{if(busy)e.preventDefault();};
    dialog.onclose=()=>dialog.remove();
    find('close').onclick=()=>dialog.close();
    find('terms').onclick=e=>{
      const word=e.target.dataset.word;
      if(!word)return;
      if(!ignored.delete(word))ignored.add(word);
      run();
    };
    limit.oninput=()=>{save.disabled=true;seq++;if(limit.value!=='')limit.value=Math.min(+limit.max,Math.max(0,Math.floor(+limit.value)));};
    limit.onchange=balance.onchange=()=>run();
    save.onclick=()=>run(true);
    dialog.showModal();await run();
  });
  batch.onchange=()=>{vectorName.value=batch.value;buttons();};
  const addDialog=$('#vfAddDialog'),target=$('#vfTarget'),extra=$('#vfAddFile');
  target.onchange=()=>{
    extra.hidden=target.value!=='file';
    $('#vfMixAmount').hidden=!extra.hidden;
    const amount=$('#vfMixCount');
    amount.max=target.selectedOptions[0].dataset.max||512;
    amount.value=Math.min(8,+amount.max);
  };
  $('#vfAddCancel').onclick=()=>addDialog.close();
  $('#vfExtend').onclick=guarded(async()=>{
    const name=batch.value;
    const {count,model:source,direction,fresh}=await api('vectors.mixInfo',{name});
    if(!live()||name!==batch.value)return;
    $('#vfAddTitle').textContent=name+t(' · 已有 '+count+' 对',' · '+count+' pairs');
    $('#vfAddModel').textContent=short(source);
    $('#vfMixName').value=name.slice(0,50)+t(' - 混合',' - Mix');
    $('#vfMixStyle').value=direction;
    target.innerHTML=(fresh?`<option value="new" data-max="${fresh}">${t('追加新题','Add new questions')} · ${fresh}</option>`:'')+
      `<option value="replace" data-max="${count}">${t('抽取旧题，用底稿重新改写','Resample existing originals')}</option><option value="file">${t('追加 JSON 全部新题','Add all fresh JSON questions')}</option>`;
    extra.value='';target.onchange();
    const go=$('#vfAddGo');
    go.onclick=guarded(async()=>{
      const custom=target.value==='file';
      if(custom&&!extra.files.length)throw Error(t('请选择原回复 JSON 文件','Choose an original replies JSON file'));
      go.disabled=true;
      try{
        const job=await api('vectors.start',{auto:true,collect:true,mixFrom:name,name:$('#vfMixName').value.trim(),model:source,direction:$('#vfMixStyle').value.trim(),
          ...(custom?{questions:workspace.filePath(extra.files[0])}:target.value==='replace'?{rework:Number($('#vfMixCount').value)}:{target:count+Number($('#vfMixCount').value)})});
        addDialog.close();
        if(live())await watch(job);
      }finally{go.disabled=false;}
    });
    addDialog.showModal();
  });
  remove.onclick=guarded(async()=>{
    if(remove.disabled)return;
    const name=batch.value;
    deleting=true;batch.disabled=true;buttons();
    try{
      if(await api('vectors.deleteBatch',{name})&&live()){
        await batches();
        if(!live())return;
        vectorName.value=batch.value;remember();
        notify(t('语料已移入回收站','Corpus moved to Trash'));
      }
    }finally{deleting=false;batch.disabled=false;if(live())buttons();}
  });
  const slider=row=>row?.querySelector('input[type=range]');
  const maker=$('#vfMaker');
  const fields=()=>maker.querySelectorAll('input[id],select[id],textarea[id]');
  function remember(){
    if(!live())return;
    const values={};
    for(const el of fields())values[el.id]=el.type==='file'?el.files:el.value;
    forgeDraft={model,values,questionPath:previousFile};
    persistForgeDraft();
  }
  function restore(){
    if(!forgeDraft)return;
    const {values}=forgeDraft;
    for(const el of fields()){
      const value=values[el.id];
      if(value===undefined)continue;
      if(el.type==='file'){if(value?.length)el.files=value;}
      else if(!el.options||[...el.options].some(o=>o.value===value))el.value=value;
    }
    $('#vfCount').onchange();
    if(values.vfBatch!==batch.value)vectorName.value=batch.value;
    buttons();
  }
  $('#vfClear').onclick=async()=>{
    if(!await askSettings(t('清空表单草稿？已保存的进度和语料不受影响。','Clear the form? Saved progress and corpora will remain.')))return;
    for(const el of fields()){
      if(el===vectorName||el===batch||el===author)continue;
      if(el.options){el.selectedIndex=[...el.options].findIndex(x=>x.defaultSelected)===-1?0:[...el.options].findIndex(x=>x.defaultSelected);}
      else el.value='';
    }
    previousFile='';$('#vfCount').onchange();
    forgeDraft=null;persistForgeDraft();buttons();
  };
  maker.addEventListener('input',remember);
  maker.addEventListener('change',remember);
  function buttons(){
    unload.disabled=!owned||unloading||phase==='running';
    unload.textContent=unloading?t('卸载中…','Unloading…'):t('卸载模型','Unload model');
    libraryState();
    $('#vfAuto').disabled=deleting||unloading||!available||!valid||phase==='running'||!batch.value;
    build.disabled=unloading||!valid||!author.value||phase==='running';
    baselineButton.disabled=build.disabled;
    $('#vfMaker').hidden=!valid;
    imp.disabled=!valid;
    remount.hidden=!remounting&&(!owned||!model||mounted!==model);
    remount.disabled=!valid||saving||unloading||phase==='running'||remount.hidden;
    remount.textContent=remounting?t('重新挂载中…','Reloading…'):dirty?t('保存并重新挂载','Save and reload'):t('重新挂载','Reload model');
    save.disabled=!valid||!dirty||saving;
    one.inert=rows.inert=file.disabled=saving;
    for(const btn of rows.querySelectorAll('.vf-remove,.vf-rename'))btn.disabled=!valid||saving||phase==='running'||unloading;
    select.disabled=!models.length||saving;
  }
  let sharedFiles=[],editing;
  const renameFile=$('#vfRenameFile'),newName=$('#vfNewName'),nameError=$('#vfNameError');
  $('#vfFileCancel').onclick=()=>renameFile.close();
  renameFile.querySelector('form').onsubmit=async e=>{
    e.preventDefault();
    const {row,model:owner,name}=editing;
    if(saving||!live()||model!==owner)return;
    const next=newName.value.trim().replace(/\.gguf$/i,'').trim();
    if(next===name){renameFile.close();return;}
    saving=true;buttons();$('#vfFileSave').disabled=true;
    try{
      await api('vectors.renameStyle',{model:owner,name,newName:next});
      if(!live())return;
      row.dataset.style=next; // Preserve the unsaved scale when refresh matches rows by name.
      renameFile.close();search.value='';
      await refresh(true);
      if(live())notify(t('已改名为「'+next+'」','Renamed to “'+next+'”'));
    }catch(error){
      if(renameFile.open){nameError.hidden=false;nameError.textContent=error.message;newName.focus();}
      else if(live())notify(error.message);
    }finally{
      saving=false;
      if(live()){$('#vfFileSave').disabled=false;buttons();}
    }
  };
  const dialog=$('#vfRename');
  $('#vfDismiss').onclick=()=>dialog.close();
  $('#vfApply').onclick=guarded(async()=>{
    const labels=['反向',$('#vfEditRight').value.trim()];
    const {row,model:owner,name,shared}=editing;
    const warning=$('#vfLabelError');
    try{
      if(!labels[0]||!labels[1]||labels[0]===labels[1])throw Error(t('请填写两个不同的短标签','Enter two different labels'));
      await api('vectors.rename',{model:owner,name,shared,labels});
    }catch(error){
      warning.textContent=translateDynamic(error.message);warning.hidden=false;return;
    }
    row.querySelector('button.vf-name').textContent=labels[1];
    if(shared){const f=sharedFiles.find(f=>f.name===name);if(f)f.labels=labels;}
    dialog.close();filter();
  });
  function rowHTML(name,value,single=false,labels){
    const high=single&&nht(file.value)?1:2,low=-high;
    const renameTitle=esc(t('修改向量文件名「'+name+'」','Rename vector file “'+name+'”'));
    const deleteTitle=esc(t('删除向量「'+name+'」','Delete vector “'+name+'”'));
    const ends=labels||(single&&nht(file.value)?[t('拒答','Refuse'),t('消融','Ablate')]:defaultVectorEnds(name,t));
    const end=i=>`<button class="vf-name" type="button" title="${esc(name)} · ${t('点击改名','Rename')}">${esc(ends[i])}</button>`;
    return `<div class="vf-row" ${single?'data-single':'data-style="'+esc(name)+'"'}>
      <span class="vf-name vf-reverse">${t('反向','Reverse')}</span>
      <div class="vf-track"><input type="range" ${single?'id="runtimeControlVectorScale"':''} min="${low}" max="${high}" step="0.01" value="${value}" aria-label="${esc(name)}"><span class="vf-mark" style="left:50%"></span></div>
      ${end(1)}<button type="button" class="vf-number" aria-label="${esc(name)} · ${t('归零','Reset to zero')}" title="${t('点击归零','Reset to zero')}"></button>
      ${single?'':'<button class="vf-rename" type="button" title="'+renameTitle+'" aria-label="'+renameTitle+'">'+icon('pen-line',16)+'</button><button class="vf-remove" type="button" title="'+deleteTitle+'" aria-label="'+deleteTitle+'">'+icon('trash-2',16)+'</button>'}
    </div>`;
  }
  function paint(el){
    const row=el.closest('.vf-row'),v=+el.value,min=+el.min,max=+el.max;
    const pos=(v-min)*100/(max-min),zero=-min*100/(max-min);
    el.style.setProperty('--from',Math.min(zero,pos)+'%');
    el.style.setProperty('--to',Math.max(zero,pos)+'%');
    row.classList.toggle('vf-zero',!v);row.classList.toggle('vf-negative',v<0);
    row.querySelector('.vf-number').textContent=v?(v>0?'+':'')+v.toFixed(2):'0';
  }
  function filter(){
    const q=search.value.trim().toLowerCase();
    const entries=$('.vector-lab').querySelectorAll('.vf-row');
    search.hidden=entries.length<6;
    for(const row of entries)row.hidden=!search.hidden&&!((row.dataset.style||'')+row.textContent).toLowerCase().includes(q);
  }
  function values(){
    return [...rows.querySelectorAll('[data-style]')].map(row=>{
      const scale=+slider(row).value;return {name:row.dataset.style,enabled:scale!==0,scale};
    });
  }
  function singleValue(){
    const v=Number(slider(one)?.value||0),isNht=nht(file.value);
    const project=isNht&&v>0;
    return {file:file.value,enabled:v!==0,mode:project?'project':'add',blend:true,
      scale:isNht&&!project&&v?-v:v};
  }
  function drawSingle(scale,operation='add'){
    const value=nht(file.value)&&operation==='add'?-scale:scale;
    one.innerHTML=file.value?rowHTML(nht(file.value)?t('拒答消融','Refusal projection'):short(file.value),value,true,sharedFiles.find(f=>f.name===file.value)?.labels):'';
    if(slider(one))paint(slider(one));
    filter();
  }
  function changed(){
    dirty=true;
    const current=singleValue();
    note.textContent=current.mode==='project'&&values().some(x=>x.enabled)?
      t('风格与投影同时生效 · 尚未保存','Styles + projection · Unsaved'):
      t('尚未保存','Unsaved');
    buttons();
  }
  function adjust(e){
    if(e.target.type!=='range')return;
    paint(e.target);changed();
  }
  for(const box of [one,rows]){
    box.oninput=adjust;
    box.addEventListener('pointerdown',e=>{
      const el=e.target;
      if(el.type!=='range'||e.button!==0)return;
      const b=el.getBoundingClientRect(),x=+el.min===0?b.left+8:b.left+b.width/2;
      if(Math.abs(e.clientX-x)>10)return;
      // Snap a tap to zero, but let the native thumb drag away from zero.
      const up=u=>{
        if(Math.abs(u.clientX-x)<=10){el.value='0';paint(el);changed();}
      };
      el.addEventListener('pointerup',up,{once:true});
      el.onpointercancel=()=>el.removeEventListener('pointerup',up);
    });
    box.onclick=e=>{
      const pencil=e.target.closest('.vf-rename');
      if(pencil){
        if(pencil.disabled)return;
        const row=pencil.closest('[data-style]');
        editing={row,model,name:row.dataset.style};
        newName.value=editing.name;nameError.hidden=true;
        renameFile.showModal();newName.select();return;
      }
      const removeStyle=e.target.closest('.vf-remove');
      if(removeStyle){
        if(!removeStyle.disabled)deleteSlider(removeStyle.closest('[data-style]').dataset.style);
        return;
      }
      if(e.target.closest('button.vf-name')){
        const row=e.target.closest('.vf-row'),shared=one.contains(row);
        editing={row,model,shared,name:shared?file.value:row.dataset.style};
        const ends=row.querySelectorAll('.vf-name');
        $('#vfLabelError').hidden=true;
        $('#vfEditRight').value=ends[1].textContent;
        dialog.showModal();return;
      }
      const b=e.target.closest('.vf-number');if(!b)return;
      const el=slider(b.closest('.vf-row'));el.value='0';paint(el);changed();
    };
  }
  const deleteSlider=guarded(async name=>{
    if(saving||phase==='running'||!valid)return;
    saving=true;buttons();
    try{
      const result=await api('vectors.deleteStyle',{model,name});
      if(!result||!live())return;
      await refresh(true);
      if(!live())return;
      notify(result.loaded?t('已移入回收站，重新挂载后停止生效','Moved to Trash. Reload to clear the active vector.'):
        t('向量已移入回收站','Vector moved to Trash'));
    }finally{saving=false;if(live())buttons();}
  });
  search.oninput=filter;
  file.onchange=()=>{drawSingle(0);changed();};
  $('#importControlVectorInline').onclick=guarded(async()=>{
    await api('runtime.importControlVector');if(live())await refresh(true);
  });
  $('#vfFolder').onclick=guarded(()=>api('vectors.folder',{model}));
  $('#vfCorpusFolder').onclick=guarded(()=>api('vectors.corpusFolder'));
  async function refresh(keep=false){
    const id=++revision,old=keep&&dirty?values():[],oldOne=keep&&dirty?singleValue():null;
    valid=false;buttons();
    if(!model){note.textContent=t('等待本地模型','Waiting for a local model');return;}
    const s=await api('vectors.list',{model});
    if(!live()||id!==revision)return;
    valid=true;
    $('#vfStats').textContent=s.library;
    const active=oldOne||s.single,files=s.single.files.filter(f=>f.compatible);
    sharedFiles=files;
    file.innerHTML='<option value="">'+t('不使用','None')+'</option>'+files.map(x=>
      '<option value="'+esc(x.name)+'">'+esc(x.name)+'</option>').join('');
    file.value=files.some(x=>x.name===active.file)?active.file:!oldOne&&files.length===1?files[0].name:'';
    file.parentElement.hidden=files.length<2;
    const hasStyles=s.rows.some(x=>x.layers>0);
    $('#vfMixer').hidden=!s.rows.length;
    if(!keep)search.value='';
    rows.innerHTML=s.rows.map(x=>{
      if(!x.layers)return `<p class="item-sub">${esc(x.name)} · ${t('不兼容','Incompatible')}</p>`;
      const v=old.find(o=>o.name===x.name)||x;
      return rowHTML(x.name,(!active.enabled||active.blend)&&v.enabled?v.scale:0,false,x.labels);
    }).join('');
    for(const el of rows.querySelectorAll('input[type=range]'))paint(el);
    drawSingle(active.enabled&&file.value===active.file?active.scale:0,active.mode);
    $('#vfEmpty').hidden=hasStyles||!!file.value;
    if(!dirty)note.textContent=t('点击中点归零，点击右端改名。保存后下次加载生效。','Center turns off. Click the right label to rename. Save for next load.');
    buttons();
  }
  async function switchModel(next){
    model=next;dirty=false;search.hidden=true;note.textContent='';one.innerHTML=rows.innerHTML='';
    if(forgeDraft)remember();
    select.value=model||'';
    await refresh();
  }
  select.onchange=guarded(async()=>{
    if(dirty&&!await askSettings(t('放弃尚未保存的修改？','Discard unsaved changes?'))){select.value=model;return;}
    await switchModel(select.value);
  });
  select.syncInventory=async s=>{
    if(!live())return;
    owned=!!s.owned;mounted=s.loadedModel;buttons();
    if(saving)return;
    const next=names(s);
    if(next.length===models.length&&next.every((n,i)=>n===models[i]))return;
    models=next;select.innerHTML=options();authors();
    if(!models.includes(model))await switchModel(models[0]);
    else select.value=model;
  };
  save.onclick=guarded(()=>applySliders(false));
  remount.onclick=guarded(()=>applySliders(true));
  async function applySliders(reload){
    if(saving||(reload?remount.disabled:save.disabled))return;
    const single=singleValue();
    if(dirty&&single.mode==='add'&&nht(single.file)&&single.scale>=0.5&&
      !await askSettings(t('当前加法强度可能引起复读，仍要保存吗？','This additive scale may cause repetition. Save anyway?')))return;
    saving=true;remounting=reload;buttons();
    try{
      if(dirty){
        await api('vectors.save',{model,single,rows:values()});
        dirty=false;
        note.textContent=t('已保存，下次加载自动应用','Saved for the next load');
      }
      if(reload){
        await api('vectors.remount',{model});
        if(live())note.textContent=t('已重新挂载，设置已生效','Reloaded with saved settings');
      }
    }finally{
      saving=remounting=false;
      if(live())buttons();
      if(reload)await pollRuntime().catch(()=>{});
    }
  }
  const name=(id='#vfName')=>{
    const n=$(id).value.trim();
    if(!n)throw Error(id==='#vfName'?t('请填写语料名称','Enter a corpus name'):t('请填写向量名称','Enter a vector name'));
    return n;
  };
  imp.onclick=guarded(async()=>{
    if(await api('vectors.import',{model,name:name('#vfImportName')})&&live()){
      await refresh(true);if(live())showPane('mix');
    }
  });
  build.onclick=guarded(async()=>{
    const direction=$('#vfPlus').value.trim();
    if(!direction)throw Error(t('请填写改写方向','Enter a rewrite direction'));
    if(!$('#vfName').value.trim()){
      const stem=direction.replace(/[^\p{L}\p{N}_ -]+/gu,' ').trim().slice(0,16).trimEnd();
      $('#vfName').value=(!stem||/^(con|prn|aux|nul|com\d|lpt\d)$/i.test(stem))?t('新风格','New style'):stem;
    }
    const count=$('#vfCount').value,file=$('#vfQuestions').files[0];
    if(count==='file'&&!file&&!previousFile)throw Error(t('请选择原回复 JSON 文件','Choose an original replies JSON file'));
    remember();
    forgeDraft.submitted='collect';persistForgeDraft();
    const job=await api('vectors.start',{auto:true,collect:true,model:author.value,name:name(),
      ...(count==='file'?{questions:file?workspace.filePath(file):previousFile}:{count:Number(count)}),
      direction});
    if(live())await watch(job);
  });
  $('#vfAuto').onclick=guarded(async()=>{
    if(!batch.value)return;
    remember();
    forgeDraft.submitted='vector';persistForgeDraft();
    const job=await api('vectors.start',{auto:true,model,name:name('#vfVectorName'),batch:batch.value,
      captureMode:$('#vfModes').value});
    if(live())await watch(job);
  });
  const pending=$('#vfPending');
  async function showPending(){
    const jobs=await api('vectors.pending');
    if(!live())return;
    pending.replaceChildren();
    pending.hidden=!jobs.length;
    for(const j of jobs){
      const line=document.createElement('div');
      line.className='vf-task';
      const caption=document.createElement('span');
      caption.textContent=[j.baseline?t('底稿','Original replies'):j.append?t('追加题目','Add questions'):j.collect?t('语料','Corpus'):t('向量','Vector'),j.name,short(j.model),
        j.done+'/'+j.total+t(' 题已处理',' processed')].filter(Boolean).join(' · ');
      const resume=document.createElement('button'),discard=document.createElement('button');
      resume.textContent=t('继续','Resume');discard.textContent=t('删除进度','Discard');
      resume.disabled=phase==='running'||unloading;
      resume.onclick=guarded(async()=>{
        resume.disabled=true;
        try{
          const status=await api('vectors.start',{auto:true,resume:j.id});
          if(live())await watch(status);
        }finally{resume.disabled=false;}
      });
      discard.onclick=guarded(async()=>{
        if(!await askSettings(t('永久删除这项未完成的进度和其中的配对？','Delete this unfinished job and its saved pairs?')))return;
        await api('vectors.discard',{id:j.id});if(live())await showPending();
      });
      line.append(caption);
      if(!j.collect&&j.done){
        const preview=document.createElement('button');
        preview.textContent=t('生成试用版','Create preview');
        preview.title=t('使用完整配对另存向量，保留原进度','Extract completed pairs without consuming the checkpoint');
        preview.disabled=phase==='running'||unloading;
        preview.onclick=guarded(async()=>{
          preview.disabled=true;
          try{
            const status=await api('vectors.start',{auto:true,resume:j.id,preview:true});
            if(live())await watch(status);
          }finally{preview.disabled=false;}
        });
        line.append(preview);
      }
      if(j.collect&&!j.baseline&&j.done){
        const snapshot=document.createElement('button');
        snapshot.textContent=t('保存已完成配对','Save completed pairs');
        snapshot.disabled=phase==='running';
        snapshot.onclick=guarded(async()=>{
          const count=await api('vectors.snapshot',{id:j.id});
          if(!live())return;
          if(!count)return notify(t('还没有完整配对','No complete pairs yet'));
          await batches(j.name);
          if(live()){vectorName.value=j.name;showPane('train');remember();}
        });
        line.append(snapshot);
      }
      line.append(resume,discard);pending.append(line);
    }
  }
  cancel.onclick=guarded(()=>api('vectors.cancel'));
  async function watch(job){
    if(!live())return;
    const prev=phase;phase=job.phase;available=job.available;buttons();
    const running=phase==='running';
    cancel.hidden=progress.hidden=!running;
    if(running){
      progress.max=job.total;progress.value=job.done;
      if(prev!=='running'){$('#vfStatus').hidden=false;progress.scrollIntoView({block:'nearest'});}
    }
    const stage={baseline:t('生成原回复','Generating original replies'),probe:t('检测支持的模式','Checking modes'),ready:t('准备就绪','Ready'),validate:t('检查配对','Checking pairs'),store:t('保存语料','Saving corpus'),encode:t('套用目标模板','Target template'),neutral:t('原问题思考','Neutral thinking'),loading:t('加载底座','Loading'),draft:t('首稿','Draft'),rewrite:t('改写回复','Rewrite'),extract:t('提取向量','Extracting vector')}[job.stage];
    const mode=job.collect&&job.stage!=='probe'?(job.captureMode==='thinking'?t('思考','Thinking'):''):typeof job.thinking==='boolean'?(job.thinking?t('思考','Thinking'):t('直答','Direct')):'';
    const failure={16:t('无法保存或读取进度，请检查磁盘','Could not read or save progress. Check disk space.'),10:t('临时引擎启动失败','Temporary engine failed'),11:t('本地请求失败','Local request failed'),12:t('模型模板未能保留完整上下文','Template lost required context'),13:t('模型未按所选模式回答，请检查模式或模板','Model response did not match the mode. Check the mode or template.'),17:t('未检测到可用模式，请检查模型输出和对话模板','No mode verified. Check model output and chat template.'),14:t('有效样本不足，两个顺序都需有合格回答。检查截断或重复。','Both orders need valid pairs. Check truncation and duplicates.'),15:t('本批过大，请拆分','Split the batch'),3:t('加载模型失败','Load failed'),6:t('超出 4096 token 上限','Exceeded 4096 tokens'),7:t('未能采集完整层输出','Incomplete layer outputs'),8:t('方向无效','Degenerate direction'),9:t('无法保存，请检查重名与文件格式','Save failed. Check name and format.')}[job.code];
    const msg={idle:'',running:[job.baseline?t('底稿','Baseline'):job.preview?t('提取试用向量','Extracting preview'):job.append?t('追加题目','Adding questions'):job.collect?t('制作语料','Corpus'):t('炼制向量','Vector'),stage,mode,job.attempt>1?t('第 '+job.attempt+'/3 次','Attempt '+job.attempt+'/3'):'',job.done+' / '+job.total].filter(Boolean).join(' · '),complete:job.baseline?t('底稿已保存 · '+job.answers+' 条','Saved '+job.answers+' original replies'):job.preview?t('试用版已入库，原任务可继续','Preview saved. Original job can resume.'):job.collect?t('语料已保存 · '+job.pairs+' 对','Saved '+job.pairs+' pairs'):t('向量已入库','Vector saved'),failed:job.baseline&&job.code===14?t('未生成有效原回复','No valid original replies'):failure||t('任务失败','Job failed'),cancelled:job.collect&&job.pairs?t('已暂停 · 语料库有 '+job.pairs+' 对，可直接炼制','Paused · '+job.pairs+' pairs available for training'):t('已暂停，进度已保存','Paused and saved')}[phase];
    const statusBox=$('#vfStatus');
    statusBox.hidden=!job.name&&available;
    $('#vfJobName').textContent=job.baseline?t('原回复底稿','Original replies'):job.name||t('向量工具未安装','Extractor missing');
    $('#vfJobName').title=job.model||'';
    const base=$('#vfJobModel');
    base.hidden=!job.model;
    base.textContent=job.model?[(job.collect?t('语料模型','Corpus model'):t('炼制基座','Base model')),job.library||short(job.model)].join(' · '):'';
    base.title=job.model||'';
    $('#vfRate').textContent=running?Math.min(99,Math.floor(100*job.done/job.total))+'%':'';
    const reasonLabels={context:t('回放超长','Replay too long'),truncated:t('达到上限截断','Token limit reached'),incomplete:t('不完整','Incomplete'),format:t('格式','Format'),identical:t('重复','Identical'),echo:t('复述指令','Prompt echo')};
    const reasons=Object.entries(job.reasons||{}).map(([key,n])=>(reasonLabels[key]||t('其他','Other'))+' '+n).join(' · ');
    const fallback=job.directFallbacks?t('仅保留直答 '+job.directFallbacks+' 组','Direct only for '+job.directFallbacks+' pairs'):'';
    $('#vfJob').textContent=job.name?[msg,reasons,fallback,job.skipped?t('过滤 '+job.skipped+' 组','Filtered '+job.skipped+' groups'):''].filter(Boolean).join(' · '):t('仍可制作语料','Corpus generation is available.');
    const submitted=forgeDraft?.submitted===(job.collect?'collect':'vector')&&
      (job.collect?forgeDraft.values.vfName:forgeDraft.values.vfVectorName)?.trim()===job.name;
    if(job.baseline&&phase==='complete'&&prev==='running'){
      setBaseline(job.answers);
      previousFile='';questions.value='';remember();
    }
    if(!job.baseline&&(phase==='complete'||(job.collect&&job.pairs&&['cancelled','failed'].includes(phase)))&&(prev==='running'||(!prev&&submitted))){
      if(job.collect){
        await batches(job.name);
        if(!live())return;
        if(submitted||prev){batch.value=job.name;vectorName.value=job.name;if(prev&&pane==='create')showPane('train');remember();}
      }
      else{
        if(submitted){forgeDraft=null;persistForgeDraft();}
        if(prev){
          const owner=model;
          await refresh(true);
          if(live()&&model===owner&&rows.querySelector('[data-style]')){
            search.value='';filter();if(pane==='train')showPane('mix');
          }
        }
      }
    }
    if(prev!==phase)await showPending();
    if(running&&live())setTimeout(guarded(async()=>{if(live())await watch(await api('vectors.status'));}),900);
  }
  await batches();
  if(!live())return;
  restore();
  const job=await api('vectors.status');
  if(!live())return;
  await watch(job);
  if(!live())return;
  await refresh();
}
