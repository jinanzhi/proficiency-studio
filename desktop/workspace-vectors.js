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
  const help=msg=>controlHelp('',msg);
  const names=s=>s.vectorModels??s.models.map(m=>m.name);
  let models=names(status);
  if(!selectedModel&&forgeDraft&&models.includes(forgeDraft.model))selectedModel=forgeDraft.model;
  let model=models.includes(selectedModel)?selectedModel:models.includes(status.config.model)?status.config.model:models[0];
  const short=n=>n.replace(/(?:-00001-of-\d{5})?\.gguf$/i,'');
  const options=()=>'<button type="button"><selectedcontent></selectedcontent></button>'+models.map(n=>`<option value="${esc(n)}" ${n===model?'selected':''}>${esc(short(n))}</option>`).join('');
  const labelInput=()=>`<label>${t('正向标签','Positive label')}<input type="text" maxlength="16" id="vfEditRight"></label>`;
  $('#settingsView').innerHTML=settingsFrame('vectors',`
    <div class="vector-lab">
      <section class="setting-panel vf-board">
        <div class="vf-model">
          <label for="vfModel">${icon('cpu',17)}${t('目标模型','Target model')}</label>
          <select id="vfModel">${options()}</select>
        </div>
        <div id="vfStatus" hidden>
          <div class="vf-task"><strong id="vfJobName"></strong><button type="button" class="setting-help" id="vfJobModel" hidden>i</button><span id="vfRate"></span><button id="vfCancel" hidden>${t('暂停并保存','Pause and save')}</button></div>
          <progress id="vfProgress" hidden></progress>
          <div id="vfJob" role="status" class="item-sub"></div>
        </div>
        <details id="vfQueue" hidden><summary>${icon('archive',15)}<span id="vfQueueCount"></span>${icon('chevron-down',14)}</summary><div id="vfPending"></div></details>
        <div class="vf-tabs" role="group" aria-label="${t('向量工具','Vector tools')}">
          ${[['mix','sliders-horizontal',t('调节向量','Adjust')],['create','book-open',t('制作语料','Create corpus')],['train','layers',t('炼制向量','Train vector')],['more','settings-2',t('更多','More')]].map(([key,glyph,title])=>`<button data-tab="${key}" aria-pressed="false">${icon(glyph,16)}${title}</button>`).join('')}
        </div>
        <section data-pane="mix">
          <div class="vf-bar">${help(t('向右增强，向左反向。点击数值归零，点击名称改名。','Right strengthens, left reverses. Click the value to reset or the name to rename.'))}<div id="vfSaved" role="status" class="item-sub"></div><div class="vf-save-actions"><button id="vfRemount" hidden disabled></button><button class="primary" id="vfSave" disabled>${t('保存','Save')}</button></div></div>
          <input type="search" id="vfSearch" placeholder="${t('查找向量','Find a vector')}" hidden>
          <div id="vfSingleRow"></div>
          <div id="vfMixer"><div id="vfRows"></div></div>
          <p id="vfEmpty" class="item-sub" hidden>${t('暂无向量','No vectors yet.')}</p>
        </section>
        <div id="vfMaker">
          <section data-pane="create" id="vfAutoPanel" hidden>
            <div class="vf-bar vf-base">
              <div class="vf-base-caption">${icon('database',17)}<strong>${t('原回复底稿','Original replies')}</strong><span class="item-sub" id="vfBaselineInfo"></span></div>
              <button id="vfLocateBaseline" type="button" hidden>${icon('folder',15)}${t('打开目录','Open folder')}</button>
              <button id="vfBaseline" type="button">${t('生成底稿','Generate replies')}</button>
            </div>
            <div class="vf-files vf-author">
              <label>${t('生成模型','Response model')}<select id="vfAuthor"></select></label>
              <label>${t('抽取题数','Question count')}<select id="vfCount"><option value="file">${t('自选 JSON · 问题与原回复','Custom JSON · questions and original replies')}</option></select></label>
            </div>
            <input type="file" hidden id="vfQuestions" accept=".json,application/json">
            <div class="item-sub" id="vfPreviousFile"></div>
            <div class="vf-files">
              <label style="grid-column:1/-1">${t('语料名称','Corpus name')}<input id="vfName" maxlength="96" placeholder="${t('留空则使用改写方向','Defaults to the direction')}"></label>
            </div>
            <label><span id="vfDirectionLabel">${t('改写方向','Rewrite direction')}</span><textarea id="vfPlus" rows="3" maxlength="500" placeholder="${t('例如 语气自然亲切，主动表达关心','e.g. Use a warm, caring tone')}"></textarea></label>
            <button type="button" id="vfKeep" class="text-button"></button>
            <div class="vf-actions"><button id="vfBuild" class="primary">${t('制作语料','Build corpus')}</button><button id="vfClear">${t('清空草稿','Clear draft')}</button></div>
          </section>
          <section data-pane="train" hidden>
            <label for="vfBatch">${t('语料库','Corpus library')}</label>
            <div class="vf-bar vf-library">
              <select id="vfBatch"></select>
              <div class="vf-tools">
                <button id="vfExtend" type="button">${icon('plus',15)}${t('追加并另存','Mix a copy')}</button>
                <button id="vfReview" type="button">${icon('bar-chart',15)}${t('评估语料','Review')}</button>
                <button id="vfCorpusFolder" type="button" title="${t('打开语料文件夹','Open corpus folder')}" aria-label="${t('打开语料文件夹','Open corpus folder')}">${icon('folder',16)}</button>
                <button id="vfDelete" class="vf-danger" type="button" title="${t('删除语料','Delete corpus')}" aria-label="${t('删除语料','Delete corpus')}">${icon('trash-2',16)}</button>
              </div>
            </div>
            <p id="vfNoBatch" class="item-sub">${t('暂无语料','No corpora yet.')}</p>
            <div id="vfTrainFields">
              <input type="hidden" id="vfOperation" value="auto">
              <div class="vf-methods" role="group" aria-label="${t('炼制方式','Operation')}">
                <button type="button" data-operation="auto" aria-pressed="true">${icon('sparkles',17)}${t('新向量','New vector')}</button>
                <button type="button" data-operation="subtract" aria-pressed="false">${icon('scale',17)}${t('已有向量解耦','Decouple vector')}</button>
              </div>
              <div id="vfAxisLabel"><span id="vfAxisTitle"></span><button type="button" class="setting-help" id="vfMethodHint">i</button><div id="vfAxisBatch" role="group" aria-labelledby="vfAxisTitle"></div></div>
              <div class="vf-files vf-train-grid">
                <label id="vfSourceLabel" hidden>${t('待解耦向量','Source vector')}<select id="vfSubtract"><option value="">${t('请选择已有向量','Select a vector')}</option></select></label>
                <label>${t('向量名称','Vector name')}<input id="vfVectorName" maxlength="96"></label>
              </div>
              <div class="vf-actions"><div class="vf-protect"><label><input id="vfProtect" type="checkbox" checked>${t('保护能力','Protect skills')}</label>${help(t('保留手动解耦，限制能力保护对每层风格方向的改动。校准数据按模型复用。','Limit per-layer style drift while respecting manual exclusions. Calibration is reused per model.'))}</div><button class="primary" id="vfAuto" disabled></button></div>
            </div>
          </section>
        </div>
        <section id="vfAdvanced" data-pane="more" hidden>
          <div class="vf-files vf-import">
            <label>${t('公共向量','Shared vector')}<select id="runtimeControlVector"></select></label>
            <button id="importControlVectorInline">${icon('upload',15)}${t('导入公共向量','Import shared vector')}</button>
          </div>
          <div class="vf-files vf-import">
            <label>${t('风格向量','Style vector')}<input id="vfImportName" maxlength="96" placeholder="${t('导入向量名称','Imported vector name')}"></label>
            <button id="vfImport">${icon('upload',15)}${t('导入风格 GGUF','Import style GGUF')}</button>
          </div>
          <div class="vf-bar"><span class="item-sub" id="vfStats"></span><button id="vfFolder">${icon('folder',15)}${t('打开目录','Open folder')}</button></div>
        </section>
        <button id="vfUnload" type="button" hidden>${t('卸载模型','Unload model')}</button>
      </section>
      <dialog id="vfAddDialog">
        <strong id="vfAddTitle"></strong>
        <p id="vfAddModel" class="item-sub"></p>
        <label>${t('另存名称','Save as')}<input id="vfMixName" maxlength="96"></label>
        <label>${t('本次改写方向','Rewrite direction')}<textarea id="vfMixStyle" rows="3" maxlength="500"></textarea></label>
        <select id="vfTarget" aria-label="${t('补充题量','Corpus target')}"></select>
        <input hidden id="vfAddFile" type="file" accept=".json,application/json">
        <label id="vfMixAmount">${t('处理题数','Questions')}<input type="number" id="vfMixCount" min="1"></label>
        <p>${t('只改所选题，原语料和已有向量不变。','Only selected answers change. The original corpus and vectors stay intact.')}</p>
        <div class="setting-actions"><button id="vfAddCancel">${t('取消','Cancel')}</button><button id="vfAddGo" class="primary">${t('开始追加','Start')}</button></div>
      </dialog>
      <dialog id="vfRenameFile">
        <form>
          <label>${t('向量文件名','Vector filename')}${help(t('无需填写 .gguf。共用此向量的量化版本会同步改名，原语料不变。','Omit .gguf. All quantizations sharing this vector will use the new name. The corpus stays unchanged.'))}<input id="vfNewName" required maxlength="96" autocomplete="off"></label>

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
  const protect=$('#vfProtect'),protectKey='proficiency.vectorProtect.v1';
  protect.checked=localStorage.getItem(protectKey)!=='off';
  protect.onchange=()=>localStorage.setItem(protectKey,protect.checked?'on':'off');
  const operation=$('#vfOperation'),sourceVector=$('#vfSubtract');
  const axisBatch=$('#vfAxisBatch');
  const pairingKey=()=>forgeKey+'.reference.'+batch.value;
  const selectedAxes=()=>Array.from(axisBatch.querySelectorAll('input:checked'),el=>el.value);
  const storageKey=()=>forgeKey+'.axes.'+operation.value+'.'+batch.value;
  function syncAxis(){
    const raw=localStorage.getItem(storageKey());
    let saved=[];
    if(raw===null&&operation.value==='auto')saved=[localStorage.getItem(pairingKey())];
    else try{saved=JSON.parse(raw)||[];}catch{}
    axisBatch.replaceChildren();
    for(const o of batch.options)if(o.value&&o.value!==batch.value){
      const label=document.createElement('label'),input=document.createElement('input');
      input.type='checkbox';input.value=o.value;input.checked=Array.isArray(saved)&&saved.includes(o.value);
      label.append(input,document.createTextNode(o.value));axisBatch.append(label);
    }
    $('#vfAxisLabel').hidden=!axisBatch.childElementCount;
  }
  function outputName(){
    return operation.value==='auto'&&selectedAxes().length?batch.value.slice(0,83).replace(/[\uD800-\uDBFF]$/,"").trimEnd()+t(' - 解耦',' - Decoupled'):batch.value;
  }
  axisBatch.onchange=()=>{
    localStorage.setItem(storageKey(),JSON.stringify(selectedAxes()));
    vectorName.value=outputName();describeOperation();remember();
  };
  let restoredSource='';
  function describeOperation(){
    const subtract=operation.value==='subtract';
    operation.value=subtract?'subtract':'auto';
    for(const b of makerButtons)b.setAttribute('aria-pressed',String(b.dataset.operation===operation.value));
    $('#vfSourceLabel').hidden=!subtract;
    $('#vfAxisTitle').textContent=subtract?t('附加参照','Additional references'):t('解耦参照','References');
    $('label[for="vfBatch"]').textContent=subtract?t('第一份参照','First reference'):t('语料库','Corpus library');
    $('#vfAuto').textContent=subtract?t('解耦并另存','Decouple and save'):selectedAxes().length?t('炼制并解耦','Train and decouple'):t('开始炼制','Train vector');
    const tip=$('#vfMethodHint');
    tip.dataset.note=subtract?t('上方语料已作为参照，可在这里追加多份。解耦后恢复整体模长并另存。','The corpus above is included. Add more references here. The result is rescaled and saved separately.'):
      t('可多选。留空直接炼制，选中后去除与参照方向重合的分量。搭配自动保存。','Select any references to project out. Leave empty to train directly. Selections are remembered.');
    tip.setAttribute('aria-label',tip.dataset.note);
  }
  const makerButtons=$('.vf-methods').querySelectorAll('button');
  for(const b of makerButtons)b.onclick=()=>{
    if(operation.value===b.dataset.operation)return;
    operation.value=b.dataset.operation;
    sourceVector.value='';syncAxis();describeOperation();vectorName.value=outputName();remember();
  };
  describeOperation();
  let pane='',deleting=false;
  let unloading=false,owned=!!(status.owned||status.workshopModel);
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
    unload.hidden=!actions||!owned;
  }
  for(const btn of $('.vf-tabs').children)btn.onclick=()=>showPane(btn.dataset.tab);
  showPane(lastVectorPane);
  function libraryState(){
    remove.hidden=$('#vfReview').hidden=$('#vfExtend').hidden=!batch.value;
    remove.disabled=!batch.value||deleting||phase==='running';
    $('#vfReview').disabled=remove.disabled;
    $('#vfExtend').disabled=remove.disabled||unloading;
    $('#vfNoBatch').hidden=!!batch.value;
    $('#vfTrainFields').hidden=!batch.value;
  }
  const remount=$('#vfRemount');
  let configured=status.config.model,mounted=status.loadedModel,remounting=false;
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
  questions.onchange=()=>{keepRanges={};updateKeep();previousFile=questions.files[0]?workspace.filePath(questions.files[0]):'';$('#vfPreviousFile').textContent='';};
  $('#vfCount').onchange=()=>{
    questions.hidden=$('#vfCount').value!=='file';
    $('#vfPreviousFile').textContent=!questions.hidden&&previousFile&&!questions.files.length?
      t('已选文件 ','Selected file ')+previousFile.replaceAll('\\','/').split('/').pop():'';
  };
  const sourceCount=$('#vfCount');
  let keepRanges=forgeDraft?.keepRanges||{};
  const keepButton=$('#vfKeep');
  const updateKeep=()=>{
    const n=Object.keys(keepRanges).length;
    keepButton.textContent=n?t('保留原文 · 已调整 '+n+' 题','Keep text · '+n+' edited'):t('保留原文','Keep text');
  };
  updateKeep();
  keepButton.onclick=guarded(async()=>{
    const custom=sourceCount.value==='file',file=questions.files[0];
    const path=custom?(file?workspace.filePath(file):previousFile):'';
    if(custom&&!path)throw Error(t('请先选择底稿','Choose original replies first'));
    const items=await api('vectors.originalSections',{questions:path});
    if(!live()||!items.length)return;
    const dialog=document.createElement('dialog');
    dialog.className='corpus-review vf-keep';
    dialog.innerHTML=`<div class="dialog-heading"><h2>${t('局部改写','Partial rewrite')}${help(t('选中不想改动的文字，点击「保留选区」。保留段原样拼回。炼制时自动排除两边相同的代码、公式和 JSON。整条保留会跳过这道题。','Select text to keep verbatim. Pooling excludes matching code, math and JSON. Keeping everything skips the question.'))}</h2><button data-cancel>${t('取消','Cancel')}</button></div>

      <select data-picker aria-label="${t('原回复','Original reply')}"></select>
      <textarea data-reply readonly rows="9" aria-label="${t('选取原文','Select original text')}"></textarea>
      <div class="review-options"><button data-add>${t('保留选区','Keep selection')}</button><button data-only>${t('只改选区','Edit selection only')}</button><button data-skip>${t('整条保留','Skip reply')}</button><button data-none>${t('全部可改','Rewrite all')}</button><button data-reset>${t('恢复自动','Reset')}</button></div>
      <div data-details></div><div data-terms></div>
      <div class="dialog-actions"><button class="primary" data-ok>${t('应用','Apply')}</button></div>`;
    const el=k=>dialog.querySelector('[data-'+k+']'),picker=el('picker'),reply=el('reply');
    const draft=Object.fromEntries(items.filter(x=>keepRanges[x.key]).map(x=>[x.key,keepRanges[x.key]]));
    const ranges=x=>draft[x.key]??x.ranges;
    const ids=items.map((x,i)=>i).sort((i,j)=>Number(!!ranges(items[j]).length)-Number(!!ranges(items[i]).length));
    const title=i=>'#'+(i+1)+(ranges(items[i]).length?' · '+t('保留','Keep')+' '+ranges(items[i]).length:'')+'　'+items[i].question.slice(0,75);
    for(const i of ids)picker.add(new Option(title(i),String(i)));
    const current=()=>items[Number(picker.value)];
    function draw(){
      const x=current(),list=ranges(x);
      picker.selectedOptions[0].textContent=title(Number(picker.value));
      reply.value=x.text;
      el('details').textContent=list.length?t('保留 '+list.length+' 段 · 点击下方文字取消保留','Kept '+list.length+' · Click to remove'):t('整条可改写','Entire reply editable');
      el('terms').replaceChildren();
      for(const [k,[i,j]] of list.entries()){
        const button=document.createElement('button'),part=x.text.slice(i,j);
        button.title=part;button.textContent=part.slice(0,46)+(part.length>46?'…':'')+' ×';
        button.onclick=()=>{draft[x.key]=list.filter((_,idx)=>idx!==k);draw();};
        el('terms').append(button);
      }
    }
    picker.onchange=draw;
    function setSelection(only){
      const x=current();
      if(reply.selectionEnd<=reply.selectionStart){reply.focus();return;}
      // Textarea values use LF even when the original answer contains CRLF.
      const offset=n=>{let k=0;while(n-->0){if(x.text.startsWith('\r\n',k))k++;k++;}return k;};
      const left=offset(reply.selectionStart),right=offset(reply.selectionEnd);
      if(only){
        draft[x.key]=[[0,left],[right,x.text.length]].filter(([i,j])=>i<j);
        draw();return;
      }
      const merged=[];
      for(const [i,j] of [...ranges(x),[left,right]].sort((a,b)=>a[0]-b[0])){
        if(merged.length&&merged.at(-1)[1]>=i)merged.at(-1)[1]=Math.max(j,merged.at(-1)[1]);
        else merged.push([i,j]);
      }
      if(merged.length>128){notify(t('每条最多保留128段','At most 128 sections'));return;}
      draft[x.key]=merged;draw();
    };
    el('add').onclick=()=>setSelection(false);
    el('only').onclick=()=>setSelection(true);
    el('none').onclick=()=>{draft[current().key]=[];draw();};
    el('skip').onclick=()=>{draft[current().key]=[[0,current().text.length]];draw();};
    el('reset').onclick=()=>{delete draft[current().key];draw();};
    el('ok').onclick=()=>{keepRanges=draft;updateKeep();remember();dialog.close();};
    el('cancel').onclick=()=>dialog.close();
    dialog.onclose=()=>dialog.remove();
    document.body.append(dialog);draw();dialog.showModal();
  });
  const baselineButton=$('#vfBaseline'),locateBaseline=$('#vfLocateBaseline');
  locateBaseline.onclick=guarded(async()=>{
    if(!await api('vectors.locateBaseline')){
      setBaseline(0);
      notify(t('未找到底稿文件','Original replies file not found'));
    }
  });
  function setBaseline(count){
    presetCount=count;
    $('#vfBaselineInfo').textContent=count?t(count+' 条可用',count+' available'):
      t('暂无底稿','No replies yet.');
    baselineButton.hidden=count>0;
    locateBaseline.hidden=!count;
    const fileOption=sourceCount.querySelector('option[value="file"]');
    sourceCount.replaceChildren();
    for(const n of new Set([8,40,80,count])){
      if(n<1||n>count)continue;
      const text=n===count?t(n+' 题 · 全部 · 覆盖优先',n+' · All · coverage first'):n===8?t('8 题 · 试跑','8 · trial'):t(n+' 题',n+' prompts');
      sourceCount.add(new Option(text,String(n),n===Math.min(80,count),n===Math.min(80,count)));
    }
    sourceCount.add(fileOption);
    sourceCount.value=count?String(Math.min(80,count)):'file';
    sourceCount.onchange();
  }
  let keepCustom=forgeDraft?.values?.vfCount==='file';
  sourceCount.addEventListener('change',()=>{
    const next=sourceCount.value==='file';
    if(next!==keepCustom){keepRanges={};updateKeep();}
    keepCustom=next;
  });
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
    batch.innerHTML=list.length?list.map(n=>'<option value="'+esc(n)+'">'+esc(n)+'</option>').join(''):'<option value="">'+t('先制作语料','Build a corpus first')+'</option>';
    if(list.includes(old))batch.value=old;
    syncAxis();describeOperation();
    if(!vectorName.value||old!==batch.value)vectorName.value=outputName();
    buttons();
  }
  $('#vfReview').onclick=guarded(async()=>{
    const name=batch.value,ignored=new Set(),pinned=new Set();
    const dialog=document.createElement('dialog');
    dialog.className='corpus-review';
    dialog.innerHTML=`<div class="dialog-heading"><h2>${t('自动评估语料','Review corpus')} · ${esc(name)}${help(t('按每百字比较，只在较长改写中删去特征过密的完整句子，原回复不变。省略号表示重复句式。点击词组或句式豁免，再点恢复。','Compare per 100 characters. Trim dense sentences from longer rewrites only. Ellipses show repeated patterns. Click to exempt or restore.'))}</h2><button type="button" data-close>${t('关闭','Close')}</button></div>
      <div class="review-options">
        <label>${t('最多移除','Remove up to')} <input type="number" min="0" step="1" data-limit disabled></label>
        <label><input type="checkbox" checked data-length> ${t('检查单对异常和总字数（±20%）','Check length outliers and total (±20%)')}</label>
      </div>
      <div data-summary></div>

      <div data-terms></div>
      <button type="button" data-more class="text-button" hidden></button>
      <div data-pins></div>
      <details><summary data-count></summary><ol data-list></ol></details>
      <div class="dialog-actions"><input data-output maxlength="96" aria-label="${t('另存名称','Save as')}"><button class="primary" data-save disabled>${t('一键优化并另存','Optimize a copy')}</button></div>`;
    document.body.append(dialog);
    const find=k=>dialog.querySelector('[data-'+k+']');
    const limit=find('limit'),save=find('save'),balance=find('length');
    find('output').value=name.slice(0,83).replace(/[\uD800-\uDBFF]$/,"")+t(' - 优化',' - Clean');
    let hash,seq=0,busy=false,shown=8,latest;
    const labels={
      duplicate:t('重复或近似样本','Duplicate or near match'),
      identical:t('未改写','Unchanged'),cosmetic:t('仅标点或排版变化','Cosmetic change'),
      empty:t('缺少正文','Empty text'),loop:t('句段反复','Repeated passage'),
      extreme:t('单对长度相差超过 2.5 倍','Over 2.5× length difference'),length:t('总字数失衡','Length imbalance')
    };
    function renderTerms(){
      const {n,terms,removed}=latest;
      const visible=terms.filter(({word},i)=>i<shown||ignored.has(word));
      find('terms').innerHTML=visible.map(({word,net,remaining,up,down})=>
        `<button type="button" data-word="${esc(word)}" aria-pressed="${ignored.has(word)}" title="${t('增频','More')} ${up} · ${t('降频','Less')} ${down} · ${pct(net/n)} → ${pct(remaining/(n-removed.length))}">${esc(word)} · ${ignored.has(word)?t('已豁免','Exempt'):t('净增 ','Net +')+net}</button>`).join('')||t('未发现集中重复的词组或句式','No frequent phrases or patterns');
      find('more').hidden=terms.length<=8;
      find('more').textContent=shown>=terms.length?t('收起','Collapse'):t('查看更多','Show more')+' ('+visible.length+'/'+terms.length+')';
    }
    find('more').onclick=()=>{if(latest){shown=shown>=latest.terms.length?8:shown+16;renderTerms();}};
    function pin(e){
      const el=e.target.closest('[data-pin]');
      if(!el||busy)return;
      const i=Number(el.dataset.pin);
      if(!pinned.delete(i))pinned.add(i);
      run();
    }
    find('pins').onclick=find('list').onclick=pin;
    const pct=x=>(100*x).toFixed(1)+'%';
    const run=guarded(async(write=false)=>{
      if(busy)return;
      const id=++seq;
      save.disabled=true;
      for(const key of ['terms','pins','list','more'])find(key).inert=true;
      if(write){
        busy=true;
        for(const el of dialog.querySelectorAll('input,button'))el.disabled=true;
      }
      find('summary').textContent=t('正在评估…','Reviewing…');
      try{
        const data=await api('vectors.review',{name,hash,save:write,ignore:[...ignored],protect:[...pinned],length:balance.checked,
          limit:limit.value===''?undefined:Number(limit.value),output:find('output').value.trim()});
        if(write){dialog.close();if(live()){vectorName.value=data;await batches(data);}return;}
        if(id!==seq||!dialog.open)return;
        hash=data.hash;
        latest=data;
        const {n,cap,suggested,initial,final,removed,cuts}=data;
        limit.disabled=false;limit.max=cap;
        limit.value=Math.min(cap,Math.max(0,Math.floor(limit.value===''?suggested:Number(limit.value))));
        find('summary').textContent=t('保留 '+(n-removed.length)+' / '+n+' 对 · 改写总长相对原文 ',(n-removed.length)+' / '+n+' pairs kept · Length vs original ')+pct(initial)+' → '+pct(final);
        renderTerms();
        find('pins').innerHTML=[...pinned].map(i=>`<button type="button" data-pin="${i}">#${i+1} ${t('已保留 · 撤销','Kept · Undo')}</button>`).join('');
        find('count').textContent=t('预计移除 '+removed.length+' 对 · 删句 '+cuts.length+' 对 · 查看明细','Remove '+removed.length+' · Trim '+cuts.length+' · Details');
        find('list').innerHTML=removed.map(r=>{
          const reasons=r.reasons.map(k=>labels[k]+(k==='duplicate'?' #'+(r.duplicate+1):''));
          if(r.words.length)reasons.push(t('重复倾向','Recurring')+' '+r.words.join(' / '));
          return `<li><button type="button" data-pin="${r.i}">${t('保留','Keep')}</button><b>#${r.i+1} · ${r.b} → ${r.a}</b>　${esc(r.q)}<div>${esc(reasons.join(' · '))}</div></li>`;
        }).join('');
        find('list').insertAdjacentHTML('beforeend',cuts.map(r=>
          `<li><button type="button" data-pin="${r.i}">${t('保持原样','Leave unchanged')}</button><b>#${r.i+1} · ${t('删句','Trim')}</b>　${esc(r.sentence)}</li>`).join(''));
        save.disabled=!removed.length&&!cuts.length&&!data.reset;
      }catch(e){
        if(id===seq){find('summary').textContent=e.message;if(write)save.disabled=false;}
      }finally{
        if(id===seq)for(const key of ['terms','pins','list','more'])find(key).inert=false;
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
  batch.onchange=()=>{$('#vfSubtract').value='';syncAxis();describeOperation();vectorName.value=outputName();buttons();remember();};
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
    $('#vfMixName').value=name.slice(0,83).replace(/[\uD800-\uDBFF]$/,"")+t(' - 混合',' - Mix');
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
  const fields=()=>maker.querySelectorAll('input[id]:not(#vfProtect),select[id],textarea[id]');
  function remember(){
    if(!live())return;
    const values={};
    for(const el of fields())values[el.id]=el.type==='file'?el.files:el.value;
    forgeDraft={model,values,questionPath:previousFile,keepRanges};
    persistForgeDraft();
  }
  function restore(){
    if(!forgeDraft)return;
    const {values}=forgeDraft;
    for(const el of fields()){
      const value=values[el.id];
      if(value===undefined||(el===operation&&!['auto','subtract'].includes(value)))continue;
      if(el.type==='file'){if(value?.length)el.files=value;}
      else if(!el.options||[...el.options].some(o=>o.value===value))el.value=value;
    }
    $('#vfCount').onchange();
    syncAxis();
    if(values.vfBatch!==batch.value)vectorName.value=outputName();
    if(operation.value==='subtract'&&forgeDraft.model===model)restoredSource=values.vfSubtract||'';
    buttons();
  }
  $('#vfClear').onclick=async()=>{
    if(!await askSettings(t('清空表单草稿？已保存的进度和语料不受影响。','Clear the form? Saved progress and corpora will remain.')))return;
    for(const el of fields()){
      if(el===vectorName||el===batch||el===author)continue;
      if(el.options){el.selectedIndex=[...el.options].findIndex(x=>x.defaultSelected)===-1?0:[...el.options].findIndex(x=>x.defaultSelected);}
      else el.value='';
    }
    operation.value='auto';previousFile='';$('#vfCount').onchange();
    describeOperation();keepCustom=sourceCount.value==='file';keepRanges={};updateKeep();forgeDraft=null;persistForgeDraft();buttons();
  };
  maker.addEventListener('input',remember);
  maker.addEventListener('change',remember);
  function buttons(){
    unload.hidden=!owned||!['create','train'].includes(pane);
    unload.disabled=!owned||unloading||phase==='running';
    unload.textContent=unloading?t('卸载中…','Unloading…'):t('卸载模型','Unload model');
    libraryState();
    $('#vfAuto').disabled=deleting||unloading||!available||!valid||phase==='running'||!batch.value;
    build.disabled=unloading||!valid||!author.value||phase==='running';
    baselineButton.disabled=build.disabled;
    $('#vfMaker').hidden=!valid;
    imp.disabled=!valid;
    remount.hidden=!remounting&&(!model||model!==configured||(mounted&&mounted!==model));
    remount.disabled=!valid||saving||unloading||phase==='running'||remount.hidden;
    remount.textContent=remounting?t('应用中…','Applying…'):mounted?(dirty?t('保存并应用','Save and apply'):t('应用向量','Apply vectors')):dirty?t('保存并挂载','Save and load'):t('挂载','Load model');
    save.disabled=!valid||!dirty||saving;
    // Reserve its space so the first slider movement does not shift the controls.
    save.style.visibility=dirty||saving?'':'hidden';
    one.inert=rows.inert=saving;
    file.disabled=saving||!sharedFiles.length;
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
  function rowHTML(name,value,single=false,labels,span){
    const high=single&&nht(file.value)?1:2,low=-high;
    const renameTitle=esc(t('修改向量文件名「'+name+'」','Rename vector file “'+name+'”'));
    const deleteTitle=esc(t('删除向量「'+name+'」','Delete vector “'+name+'”'));
    const ends=labels||(single&&nht(file.value)?[t('拒答','Refuse'),t('消融','Ablate')]:defaultVectorEnds(name,t));
    const end=i=>`<button class="vf-name" type="button" ${span?'data-span="'+span.join('–')+'"':''} title="${esc(name)} · ${t('点击改名','Rename')}">${esc(ends[i])}</button>`;
    return `<div class="vf-row" ${single?'data-single':'data-style="'+esc(name)+'"'}>
      <span class="vf-name vf-reverse">${t('反向','Reverse')}</span>
      <div class="vf-track"><input type="range" ${single?'id="runtimeControlVectorScale"':''} min="${low}" max="${high}" step="0.01" value="${value}" aria-label="${esc(name)}"><span class="vf-mark" style="left:50%"></span></div>
      ${end(1)}<div class="vf-stepper">
        <button type="button" data-step="-1" aria-label="${t('减小','Decrease')} 0.01">−</button>
        <input type="text" inputmode="decimal" class="vf-number" aria-label="${esc(name)}" autocomplete="off" spellcheck="false">
        <button type="button" data-step="1" aria-label="${t('增加','Increase')} 0.01">+</button>
      </div>
      ${single?'':'<button class="vf-rename" type="button" title="'+renameTitle+'" aria-label="'+renameTitle+'">'+icon('pen-line',16)+'</button><button class="vf-remove" type="button" title="'+deleteTitle+'" aria-label="'+deleteTitle+'">'+icon('trash-2',16)+'</button>'}
    </div>`;
  }
  function paint(el){
    const row=el.closest('.vf-row'),v=+el.value,min=+el.min,max=+el.max;
    const pos=(v-min)*100/(max-min),zero=-min*100/(max-min);
    el.style.setProperty('--from',Math.min(zero,pos)+'%');
    el.style.setProperty('--to',Math.max(zero,pos)+'%');
    row.classList.toggle('vf-zero',!v);row.classList.toggle('vf-negative',v<0);
    const num=row.querySelector('.vf-number');
    if(num!==document.activeElement)num.value=v?(v>0?'+':'')+v.toFixed(2):'0';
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
    if(e.target.matches('.vf-number')){
      const el=slider(e.target.closest('.vf-row')),raw=e.target.value.trim();
      if(!/^[+-]?(?:\d+\.?\d*|\.\d+)$/.test(raw))return;
      el.value=String(Number(raw));paint(el);changed();return;
    }
    if(e.target.type!=='range')return;
    paint(e.target);changed();
  }
  for(const box of [one,rows]){
    box.oninput=adjust;
    box.addEventListener('focusout',e=>{
      if(e.target.matches('.vf-number'))paint(slider(e.target.closest('.vf-row')));
    });
    box.addEventListener('focusin',e=>{if(e.target.matches('.vf-number'))e.target.select();});
    box.addEventListener('keydown',e=>{
      if(!e.target.matches('.vf-number'))return;
      if(e.key==='Enter'){e.preventDefault();e.target.blur();return;}
      if(['ArrowUp','ArrowDown'].includes(e.key)){
        e.preventDefault();
        const el=slider(e.target.closest('.vf-row'));
        el.stepUp(e.key==='ArrowUp'?1:-1);
        e.target.value=(+el.value).toFixed(2);paint(el);changed();
      }
    });
    box.addEventListener('pointerdown',e=>{
      const el=e.target;
      if(el.type!=='range'||e.button!==0)return;
      const b=el.getBoundingClientRect(),x=+el.min===0?b.left+8:b.left+b.width/2;
      if(Math.abs(e.clientX-x)>10)return;
      let dragged=false;
      const move=u=>{
        if(u.pointerId===e.pointerId&&(u.clientX!==e.clientX||u.clientY!==e.clientY))dragged=true;
      };
      const finish=u=>{
        if(u.pointerId!==e.pointerId)return;
        move(u);
        for(const type of ['pointerup','pointercancel'])window.removeEventListener(type,finish,true);
        window.removeEventListener('pointermove',move,true);
        if(u.type==='pointerup'&&!dragged){el.value='0';paint(el);changed();}
      };
      window.addEventListener('pointermove',move,true);
      for(const type of ['pointerup','pointercancel'])window.addEventListener(type,finish,true);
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
      const b=e.target.closest('[data-step]');if(!b)return;
      const el=slider(b.closest('.vf-row'));el.stepUp(Number(b.dataset.step));paint(el);changed();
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
    const target=$('#vfSubtract'),prior=target.dataset.owner===model?target.value:restoredSource;
    restoredSource='';
    target.dataset.owner=model;
    target.length=1;
    for(const row of s.rows)if(row.layers){
      const opt=new Option(row.name+(row.span?' · '+row.span.join('–'):''),row.name);
      target.add(opt);
    }
    describeOperation();
    target.value=[...target.options].some(o=>o.value===prior)?prior:'';
    target.onchange=()=>{vectorName.value=target.value?target.value.slice(0,83).replace(/[\uD800-\uDBFF]$/,"").trimEnd()+' - '+t('解耦','Clean'):batch.value;remember();};
    sharedFiles=files;
    file.innerHTML='<option value="">'+t('不使用','None')+'</option>'+files.map(x=>
      '<option value="'+esc(x.name)+'">'+esc(x.name)+'</option>').join('');
    file.value=files.some(x=>x.name===active.file)?active.file:!oldOne&&files.length===1?files[0].name:'';
    if(!files.length)file.options[0].textContent=t('尚未导入公共向量','No shared vector imported');
    const hasStyles=s.rows.some(x=>x.layers>0);
    $('#vfMixer').hidden=!s.rows.length;
    if(!keep)search.value='';
    rows.innerHTML=s.rows.map(x=>{
      if(!x.layers)return `<p class="item-sub">${esc(x.name)} · ${t('不兼容','Incompatible')}</p>`;
      const v=old.find(o=>o.name===x.name)||x;
      return rowHTML(x.name,(!active.enabled||active.blend)&&v.enabled?v.scale:0,false,x.labels,x.span);
    }).join('');
    for(const el of rows.querySelectorAll('input[type=range]'))paint(el);
    drawSingle(active.enabled&&file.value===active.file?active.scale:0,active.mode);
    $('#vfEmpty').hidden=hasStyles||!!file.value;
    if(!dirty)note.textContent='';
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
    owned=!!(s.owned||s.workshopModel);mounted=s.loadedModel;configured=s.config?.model??configured;buttons();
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
        if(live())note.textContent=t('向量已生效','Vectors applied');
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
      const stem=Array.from(direction.replace(/[<>:"/\\|?*\x00-\x1f]+/gu,' ').trim()).slice(0,16).join('').replace(/[. ]+$/u,'');
      $('#vfName').value=(!stem||/^(con|prn|aux|nul|conin\$|conout\$|com[\d¹²³]|lpt[\d¹²³]) *(?:\.|$)/i.test(stem))?t('新风格','New style'):stem;
    }
    const count=$('#vfCount').value,file=$('#vfQuestions').files[0];
    if(count==='file'&&!file&&!previousFile)throw Error(t('请选择原回复 JSON 文件','Choose an original replies JSON file'));
    remember();
    forgeDraft.submitted='collect';persistForgeDraft();
    const job=await api('vectors.start',{auto:true,collect:true,model:author.value,name:name(),
      ...(count==='file'?{questions:file?workspace.filePath(file):previousFile}:{count:Number(count)}),
      keepRanges,direction});
    if(live())await watch(job);
  });
  $('#vfAuto').onclick=guarded(async()=>{
    if(!batch.value)return;
    if(operation.value==='subtract'&&!sourceVector.value){
      sourceVector.focus();throw Error(t('请选择已有向量','Select a source vector'));
    }
    remember();
    forgeDraft.submitted='vector';persistForgeDraft();
    const job=await api('vectors.start',{auto:true,model,name:name('#vfVectorName'),batch:batch.value,
      axisBatches:selectedAxes(),protectSkills:$('#vfProtect').checked,
      subtractFrom:operation.value==='subtract'?sourceVector.value:undefined});
    if(live())await watch(job);
  });
  const pending=$('#vfPending');
  async function showPending(){
    const jobs=await api('vectors.pending');
    if(!live())return;
    pending.replaceChildren();
    $('#vfQueue').hidden=!jobs.length;
    $('#vfQueueCount').textContent=t('未完成的任务','Paused jobs')+' · '+jobs.length;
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
      if(!j.collect&&!j.combined&&j.done){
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
    const training=!job.collect&&!job.baseline&&!!job.stage;
    const fraction=job.done/Math.max(1,job.total);
    const pct=phase==='complete'?100:!training?Math.min(99,100*fraction):
      job.stage==='saving'?99:job.stage==='extract'?5+94*(job.tokenDone||0)/Math.max(1,job.tokenTotal||0):
      job.stage==='validate'?5:Math.min(5,5*fraction);
    const eta=job.eta>0?t('约剩 ','~')+Math.floor(job.eta/60)+':'+String(job.eta%60).padStart(2,'0'):'';
    const position=job.tokenTotal?[job.pairDone+' / '+job.pairTotal+t(' 对',' pairs'),
      job.tokenDone.toLocaleString()+' / '+job.tokenTotal.toLocaleString()+' tokens',eta].filter(Boolean).join(' · '):job.done+' / '+job.total;
    cancel.hidden=progress.hidden=!running;
    if(running){
      progress.max=100;progress.value=pct;
      if(prev!=='running'){$('#vfStatus').hidden=false;progress.scrollIntoView({block:'nearest'});}
    }
    const stage={saving:t('保存向量','Saving vector'),baseline:t('生成原回复','Generating original replies'),probe:t('检测支持的模式','Checking modes'),ready:t('准备就绪','Ready'),validate:t('检查配对','Checking pairs'),store:t('保存语料','Saving corpus'),encode:t('套用目标模板','Target template'),neutral:t('原问题思考','Neutral thinking'),loading:t('加载底座','Loading'),draft:t('首稿','Draft'),rewrite:t('改写回复','Rewrite'),extract:t('提取向量','Extracting vector')}[job.stage];
    const mode=job.collect&&job.stage!=='probe'?(job.captureMode==='thinking'?t('思考','Thinking'):''):typeof job.thinking==='boolean'?(job.thinking?t('思考','Thinking'):t('直答','Direct')):'';
    const failure={18:t('偏好测试未完成，进度已保存','Too few short probes or unsupported model'),16:t('无法保存或读取进度，请检查磁盘','Could not read or save progress. Check disk space.'),10:({memory:t('可用内存不足，请释放内存后继续','Not enough memory. Free memory and resume.'),port:t('本地端口被占用，请继续重试','Local port busy. Resume to retry.'),timeout:t('模型加载超时，请继续重试','Model startup timed out. Resume to retry.'),ENOENT:t('找不到引擎程序','Engine executable missing'),EACCES:t('引擎程序无执行权限','Engine permission denied')})[job.startReason]||t('引擎启动失败','Engine failed to start')+(job.exitCode!=null?' ('+job.exitCode+')':''),11:t('本地请求失败','Local request failed'),12:t('模型模板未能保留完整上下文','Template lost required context'),13:t('模型未按所选模式回答，请检查模式或模板','Model response did not match the mode. Check the mode or template.'),17:t('未检测到可用模式，请检查模型输出和对话模板','No mode verified. Check model output and chat template.'),14:t('有效样本不足，两个顺序都需有合格回答。检查截断或重复。','Both orders need valid pairs. Check truncation and duplicates.'),15:t('本批过大，请拆分','Split the batch'),3:t('加载模型失败','Load failed'),6:t('超出 4096 token 上限','Exceeded 4096 tokens'),7:t('未能采集完整层输出','Incomplete layer outputs'),8:t('方向无效','Degenerate direction'),9:t('无法保存，请检查重名与文件格式','Save failed. Check name and format.')}[job.code];
    const msg={idle:'',running:[job.baseline?t('底稿','Baseline'):job.preview?t('提取试用向量','Extracting preview'):job.append?t('追加题目','Adding questions'):job.collect?t('制作语料','Corpus'):t('炼制向量','Vector'),stage,job.mount==='retry'?t('切换 CPU 重试','Retry on CPU'):job.mount==='reuse'?t('复用已挂载模型','Reusing model'):job.mount==='exclusive'?t('独占提取','Exclusive extraction'):job.mount==='keep'?t('保留挂载','Keeping model'):'',mode,job.attempt>1?t('第 '+job.attempt+'/3 次','Attempt '+job.attempt+'/3'):'',position].filter(Boolean).join(' · '),complete:job.baseline?t('底稿已保存 · '+job.answers+' 条','Saved '+job.answers+' original replies'):job.preview?t('试用版已入库，原任务可继续','Preview saved. Original job can resume.'):job.collect?t('语料已保存 · '+job.pairs+' 对','Saved '+job.pairs+' pairs'):t('向量已入库','Vector saved'),failed:job.baseline&&job.code===14?t('未生成有效原回复','No valid original replies'):failure||t('任务失败','Job failed'),cancelled:job.collect&&job.pairs?t('已暂停 · 语料库有 '+job.pairs+' 对，可直接炼制','Paused · '+job.pairs+' pairs available for training'):t('已暂停，进度已保存','Paused and saved')}[phase];
    const statusBox=$('#vfStatus');
    statusBox.querySelector('[data-layers]')?.remove();
    if(phase==='complete'&&job.layerStats?.length){
      const details=document.createElement('details'),title=document.createElement('summary'),table=document.createElement('div');
      details.dataset.layers='';
      title.textContent=t('逐层模长比与方向一致性','Layer ratios and consistency')+' · '+short(job.model);
      table.className='vf-consistency';
      const line=(values,active=false)=>{
        const row=document.createElement('div');
        if(active)row.className='selected';
        for(const v of values){
          const cell=document.createElement('span');
          cell.textContent=v;row.append(cell);
        }
        table.append(row);
      };
      line(isEn()?['Layer','Ratio','Weight','Norm','Residual','Cosine','LOO']:['层','模长比','全层权重','均值差','残差范数','平均余弦','留一余弦']);
      for(const [i,norm,cos,loo,weight,residual,ratio] of job.layerStats){
        const active=weight>0;
        line([(active?'✓ ':'')+i,ratio.toPrecision(4),weight.toFixed(3),norm.toFixed(3),residual.toFixed(3),cos.toFixed(4),loo.toFixed(4)],active);
      }
      details.append(title,table);statusBox.append(details);
    }
    statusBox.hidden=!job.name&&available;
    $('#vfJobName').textContent=job.baseline?t('原回复底稿','Original replies'):job.name||t('向量工具未安装','Extractor missing');
    $('#vfJobName').title=job.model||'';
    const base=$('#vfJobModel');
    base.hidden=!job.model;
    base.dataset.note=job.model||'';base.setAttribute('aria-label',base.dataset.note);
    $('#vfRate').textContent=running||phase==='complete'?Math.floor(pct)+'%':'';
    const reasonLabels={language:t('回复语言与提问不符','Language mismatch'),context:t('回放超长','Replay too long'),truncated:t('达到上限截断','Token limit reached'),incomplete:t('不完整','Incomplete'),format:t('格式','Format'),identical:t('重复','Identical'),echo:t('复述指令','Prompt echo')};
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
        if(submitted||prev){batch.value=job.name;syncAxis();vectorName.value=outputName();if(prev&&pane==='create')showPane('train');
        $('#vfSubtract').value='';
        operation.value='auto';syncAxis();describeOperation();remember();}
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
  restore();describeOperation();
  const job=await api('vectors.status');
  if(!live())return;
  await watch(job);
  if(!live())return;
  await refresh();
}
