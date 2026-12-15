let projectBatchMode=false,projectBatchSelected=new Set();
function sidebarPreference(key,value){state.preferences[key]=value;api('preferences.save',{[key]:value}).catch(e=>notify(e.message));}
async function openRecycle(){
  const sequence=++settingsSequence;saveDraft();closeQuickPanel();
  settingsTab='recycle';$('#chatView').hidden=true;$('#settingsView').hidden=false;renderHeader();renderSidebar();
  const rows=await api('recycle.list');if(sequence!==settingsSequence)return;
  const loc=isEn()?'en-US':'zh-CN';
  $('#settingsView').innerHTML=`<div class="settings-shell recycle-shell"><div class="recycle-heading"><div><h1>${esc(t('回收仓'))}</h1><p class="settings-muted">${esc(tr(`${rows.length} 个会话 · 清空时删除工作产物，上传附件独立保留。`,`${rows.length} chats · Emptying removes generated files and keeps uploads.`))}</p></div><button id="emptyRecycle" class="danger" ${rows.length?'':'disabled'}>${esc(t('一键清空'))}</button></div><div class="recycle-list">${rows.map(s=>`<article class="recycle-card"><div class="recycle-card-heading"><div><strong>${esc(s.title)}</strong><p class="item-sub">${esc(tr(`${s.message_count} 条消息 · ${s.attachments.length} 个附件`,`${s.message_count} messages · ${s.attachments.length} attachments`))} · ${new Date(s.deleted_at).toLocaleString(loc)}</p></div><div class="setting-actions"><button data-recycle-preview="${s.id}">${esc(t('查看'))}</button><button data-recycle-restore="${s.id}">${esc(t('恢复'))}</button></div></div>${s.attachments.length?`<div class="recycle-attachments">${s.attachments.map(a=>`<span>${icon('file-text',13)} ${esc(a.name)}</span>`).join('')}</div>`:''}<div class="recycle-preview" data-recycle-content="${s.id}" hidden></div></article>`).join('')||`<div class="empty-state">${esc(t('回收仓为空'))}</div>`}</div></div>`;
  $('#emptyRecycle').onclick=()=>confirmAction(t('清空回收仓'),tr('将永久删除这些会话及其工作产物。上传附件和外部项目文件会保留。','Permanently delete these chats and their generated files? Uploads and external projects are kept.'),async()=>{
    const recycledIds=new Set(rows.map(s=>s.id));
    const result=await api('recycle.empty');
    for(const id of recycledIds){delete drafts[id];delete attachmentDrafts[id];}
    localStorage.setItem('proficiency.drafts',JSON.stringify(drafts));localStorage.setItem('proficiency.attachmentDrafts',JSON.stringify(attachmentDrafts));
    if(current&&recycledIds.has(current.id))current=null;
    await refresh();await openRecycle();notify(tr(`已清空 ${result.sessions} 个会话及其工作产物`,`Cleared ${result.sessions} chats and generated files`));
  });
  document.querySelectorAll('[data-recycle-restore]').forEach(b=>b.onclick=guarded(async()=>{await api('recycle.restore',b.dataset.recycleRestore);await refresh();await openRecycle();notify(t('记录与附件已恢复'));}));
  document.querySelectorAll('[data-recycle-preview]').forEach(b=>b.onclick=guarded(async()=>{
    const target=document.querySelector(`[data-recycle-content="${b.dataset.recyclePreview}"]`);if(!target.hidden){target.hidden=true;b.textContent=t('查看');return;}
    const session=await api('recycle.get',b.dataset.recyclePreview);target.innerHTML=session.messages.map(m=>`<div class="recycle-message"><strong>${esc(m.role==='user'?t('你'):t('助手'))}</strong>${m.reasoning?`<details><summary>${esc(t('思考过程'))}</summary><div>${esc(m.reasoning)}</div></details>`:''}<div>${esc(m.content)}</div>${m.attachments.length?`<small>${m.attachments.map(a=>esc(a.name)).join(isEn()?', ':'、')}</small>`:''}</div>`).join('')||esc(t('暂无消息'));target.hidden=false;b.textContent=t('收起');
  }));
  paintIcons($('#settingsView'));
}
document.getElementById('recycleBin').onclick=()=>guarded(openRecycle)();
function expandedProjects(){return new Set(state.preferences.expandedProjects||[]);}
function expandProject(id){if(id&&state.preferences.projectsCollapsed)sidebarPreference('projectsCollapsed',false);const expanded=expandedProjects();if(id&&!expanded.has(id)){expanded.add(id);sidebarPreference('expandedProjects',[...expanded]);}}
function sessionRow(s){return `<div class="nav-row session-row ${s.id===current?.id&&!settingsTab?'active':''}" data-session="${s.id}" draggable="true" tabindex="0" role="button">${s.pinned?'<span class="row-symbol">'+icon('pin',12)+'</span>':''}<span class="row-name"${String(s.title||'').length>10?` title="${esc(s.title)}"`:''}>${esc(s.title)}</span><button class="icon" data-session-menu="${s.id}" title="${esc(t('会话操作'))}">${icon('ellipsis',16)}</button></div>`;}
function renderSidebar(){
  const sideScroll=document.querySelector('.sidebar-scroll'),sideScrollTop=sideScroll?sideScroll.scrollTop:0;
  const childScrolls=new Map();
  document.querySelectorAll('#projects .project-node[data-project-drop]').forEach(n=>{const c=n.querySelector('.project-children');if(c&&c.scrollTop)childScrolls.set(n.dataset.projectDrop,c.scrollTop);});
  const expanded=expandedProjects(),query=$('#search').value.trim(),visible=s=>!!s.archived===showArchive&&(!searchIds||searchIds.includes(s.id));
  $('#projects').hidden=!!state.preferences.projectsCollapsed;
  $('#projectsToggle').setAttribute('aria-expanded',String(!$('#projects').hidden));$('#projectsToggle .section-chevron').innerHTML=icon($('#projects').hidden?'chevron-right':'chevron-down',13);const capBtn=$('#collapseAllProjects');if(capBtn){capBtn.hidden=!!$('#projects').hidden||expanded.size===0;capBtn.onclick=()=>{sidebarPreference('expandedProjects',[]);renderSidebar();};}
  $('#projects').innerHTML=state.projects.map(p=>{
    const rows=state.sessions.filter(s=>s.project_id===p.id&&!s.archived&&(!searchIds||searchIds.includes(s.id))),open=!showArchive&&(expanded.has(p.id)||!!query&&rows.length>0);
    if(query&&!rows.length&&!p.name.toLowerCase().includes(query.toLowerCase()))return '';
    return `<div class="project-node" data-project-drop="${p.id}"><div class="nav-row project-row ${p.id===projectId&&!settingsTab?'active':''}" data-project="${p.id}" tabindex="0" role="button"><button class="icon project-expander" data-expand-project="${p.id}" aria-label="${esc(tr((open?'收起':'展开')+'项目 '+p.name,(open?'Collapse':'Expand')+' project '+p.name))}" aria-expanded="${open}">${icon(open?'chevron-down':'chevron-right',13)}</button><span class="row-symbol">${projectSymbol(p,15)}</span><span class="row-name"${String(p.name||'').length>10?` title="${esc(p.name)}"`:''}>${esc(p.name)}</span><span class="row-count">${state.sessions.filter(s=>s.project_id===p.id&&!s.archived).length}</span><span class="project-row-actions"><button class="icon" data-project-new="${p.id}" title="${esc(t('在项目中新建对话'))}">${icon('plus',14)}</button><button class="icon" data-project-menu="${p.id}" title="${esc(t('项目操作'))}">${icon('ellipsis',15)}</button></span></div>${open?`<div class="project-children">${rows.map(sessionRow).join('')||`<div class="empty-side">${esc(t('暂无会话'))}</div>`}</div>`:''}</div>`;
  }).join('')||`<div class="empty-side">${esc(t('暂无项目'))}</div>`;
  const collapsed=!!state.preferences.chatsCollapsed;
  $('#sessionHeading').textContent=showArchive?t('已归档聊天'):t('项目外聊天');$('#chatsToggle').setAttribute('aria-expanded',String(!collapsed));$('#chatsToggle .section-chevron').innerHTML=icon(collapsed?'chevron-right':'chevron-down',13);
  $('#customSections').hidden=collapsed;$('#sessions').hidden=collapsed;
  const outside=state.sessions.filter(s=>!s.project_id&&visible(s)),sections=state.sections||[];
  $('#customSections').innerHTML=sections.map(section=>{const rows=outside.filter(s=>s.section_id===section.id),closed=(state.preferences.collapsedSections||[]).includes(section.id);return `<div class="chat-section" data-section-drop="${section.id}"><div class="section-heading sub-section-heading"><button class="section-title" data-toggle-section="${section.id}" aria-expanded="${!closed}">${icon(closed?'chevron-right':'chevron-down',12)}<span>${esc(section.name)}</span></button><button class="icon" data-section-menu="${section.id}" title="${esc(t('分区操作'))}">${icon('ellipsis',14)}</button></div>${closed?'':`<div>${rows.map(sessionRow).join('')||`<div class="empty-side">${esc(t('拖入聊天以归类'))}</div>`}</div>`}</div>`;}).join('');
  const ungrouped=outside.filter(s=>!s.section_id);
  $('#sessions').innerHTML=(sections.length?`<div class="date-group">${esc(t('未分组'))}</div>`:'')+groupChatRows(ungrouped);
  if(showArchive){const archivedProjectChats=state.sessions.filter(s=>s.project_id&&visible(s));if(archivedProjectChats.length)$('#sessions').innerHTML+=`<div class="date-group">${esc(t('项目内已归档'))}</div>`+archivedProjectChats.map(sessionRow).join('');}
  bindSessionRows();
  document.querySelectorAll('[data-project]').forEach(e=>{e.onclick=guarded(()=>openProject(e.dataset.project));e.onkeydown=ev=>{if(ev.key==='Enter'&&ev.target===e)guarded(()=>openProject(e.dataset.project))();};});
  document.querySelectorAll('[data-expand-project]').forEach(b=>b.onclick=e=>{e.stopPropagation();showArchive=false;const ids=expandedProjects();ids.has(b.dataset.expandProject)?ids.delete(b.dataset.expandProject):ids.add(b.dataset.expandProject);sidebarPreference('expandedProjects',[...ids]);renderSidebar();});
  document.querySelectorAll('[data-project-new]').forEach(b=>b.onclick=guarded(async e=>{e.stopPropagation();await newChat({projectId:b.dataset.projectNew});}));
  document.querySelectorAll('[data-project-menu]').forEach(b=>b.onclick=e=>{e.stopPropagation();projectMenu(b.dataset.projectMenu,b);});
  document.querySelectorAll('[data-section-menu]').forEach(b=>b.onclick=e=>{e.stopPropagation();sectionMenu(b.dataset.sectionMenu,b);});
  document.querySelectorAll('[data-toggle-section]').forEach(b=>b.onclick=()=>{const ids=new Set(state.preferences.collapsedSections||[]);ids.has(b.dataset.toggleSection)?ids.delete(b.dataset.toggleSection):ids.add(b.dataset.toggleSection);sidebarPreference('collapsedSections',[...ids]);renderSidebar();});
  document.querySelectorAll('[data-project-drop]').forEach(e=>bindDrop(e,{projectId:e.dataset.projectDrop}));
  document.querySelectorAll('[data-section-drop]').forEach(e=>bindDrop(e,{sectionId:e.dataset.sectionDrop}));
  bindDrop($('#outsideDrop'),{projectId:null,sectionId:null});
  paintIcons();renderNavigation();
  if(childScrolls.size)document.querySelectorAll('#projects .project-node[data-project-drop]').forEach(n=>{const top=childScrolls.get(n.dataset.projectDrop);if(top){const c=n.querySelector('.project-children');if(c)c.scrollTop=top;}});
  if(sideScroll&&sideScrollTop)sideScroll.scrollTop=sideScrollTop;
}
function groupChatRows(rows){
  if(!rows.length)return '<div class="empty-side">'+esc($('#search').value?t('没有匹配的聊天'):t('暂无聊天'))+'</div>';
  const start=new Date();start.setHours(0,0,0,0);const midnight=start.getTime(),groups=[[t('已置顶'),rows.filter(s=>s.pinned)],[t('今天'),rows.filter(s=>!s.pinned&&s.updated>=midnight)],[t('昨天'),rows.filter(s=>!s.pinned&&s.updated<midnight&&s.updated>=midnight-86400000)],[t('过去 7 天'),rows.filter(s=>!s.pinned&&s.updated<midnight-86400000&&s.updated>=midnight-7*86400000)],[t('更早'),rows.filter(s=>!s.pinned&&s.updated<midnight-7*86400000)]];
  return groups.filter(([,items])=>items.length).map(([name,items])=>`<div class="date-group">${esc(name)}</div>${items.map(sessionRow).join('')}`).join('');
}
function bindSessionRows(){document.querySelectorAll('[data-session]').forEach(e=>{e.onclick=guarded(()=>openSession(e.dataset.session));e.onkeydown=ev=>{if(ev.key==='Enter'&&ev.target===e)guarded(()=>openSession(e.dataset.session))();};e.ondragstart=ev=>{ev.dataTransfer.setData('application/x-proficiency-session',e.dataset.session);ev.dataTransfer.effectAllowed='move';};e.ondragend=()=>document.querySelectorAll('.drop-target').forEach(n=>n.classList.remove('drop-target'));});document.querySelectorAll('[data-session-menu]').forEach(b=>b.onclick=e=>{e.stopPropagation();sessionMenu(b.dataset.sessionMenu,b);});}
function bindDrop(element,destination){element.ondragover=e=>{if(e.dataTransfer.types.includes('application/x-proficiency-session')){e.preventDefault();e.stopPropagation();e.dataTransfer.dropEffect='move';element.classList.add('drop-target');}};element.ondragleave=e=>{if(!element.contains(e.relatedTarget))element.classList.remove('drop-target');};element.ondrop=guarded(async e=>{e.preventDefault();e.stopPropagation();element.classList.remove('drop-target');const id=e.dataTransfer.getData('application/x-proficiency-session');if(id)await moveSession(id,destination);});}
async function moveSession(id,destination){await api('session.update',{id,...destination});if(current?.id===id){const s=await api('session.get',id);current.project_id=s.project_id;current.section_id=s.section_id;projectId=s.project_id;await renderRoleplayBar(current.id);}if(destination.projectId)expandProject(destination.projectId);await refresh();renderHeader();notify(destination.projectId?t('已移入项目'):destination.sectionId?t('已移入分区'):t('已移到项目外聊天'));}
async function openProject(id){++settingsSequence;saveDraft();settingsTab=null;if(projectId!==id){projectBatchMode=false;projectBatchSelected.clear();}projectId=id;current=null;showArchive=false;expandProject(id);renderContextStatus({});if($('#scrollBottomBtn'))$('#scrollBottomBtn').hidden=true;$('#settingsView').hidden=true;$('#chatView').hidden=false;$('#prompt').value='';resizePrompt();renderHeader();renderMessages(true);renderSidebar();updateSend();}
function projectLandingHtml(){
  const p=state.projects.find(p=>p.id===projectId);if(!p)return '';
  const rows=state.sessions.filter(s=>s.project_id===p.id&&!s.archived);
  const validIds=new Set(rows.map(s=>s.id));
  for(const id of [...projectBatchSelected]){if(!validIds.has(id))projectBatchSelected.delete(id);}
  if(!rows.length){projectBatchMode=false;projectBatchSelected.clear();}
  const selCount=projectBatchSelected.size,allSel=rows.length>0&&selCount===rows.length;
  const toolbar=rows.length?(projectBatchMode
    ?`<button type="button" id="projectBatchSelectAll">${esc(allSel?t('取消全选'):t('全选'))} (${rows.length})</button><button type="button" class="danger" id="projectBatchDelete" ${selCount?'':'disabled'}>${esc(t('移入回收仓'))}${selCount?` (${selCount})`:''}</button><button type="button" id="projectBatchToggle">${esc(t('完成'))}</button>`
    :`<button type="button" id="projectBatchToggle">${esc(t('批量管理'))}</button>`):'';
  const loc=isEn()?'en-US':'zh-CN';
  return `<div class="project-landing"><div class="project-landing-heading"><span>${projectSymbol(p,26)}</span><h1>${esc(p.name)}</h1><span class="project-landing-count">${esc(tr(`${rows.length} 条对话`,`${rows.length} chats`))}</span><button class="icon" id="projectLandingMenu" title="${esc(t('项目设置'))}">${icon('ellipsis')}</button></div>${p.instructions?`<p class="project-description">${esc(p.instructions.slice(0,240))}</p>`:''}<div class="project-landing-toolbar"><button class="project-start" id="projectStart">${icon('plus',15)}${esc(t('在此项目中新建对话'))}</button><div class="project-batch-ops">${toolbar}</div></div><div class="project-chat-list">${rows.map(s=>{
    const checked=projectBatchSelected.has(s.id);
    return `<div class="project-chat-card ${projectBatchMode?'is-batch':''} ${checked?'is-selected':''}" ${projectBatchMode?`data-batch-row="${s.id}"`:`data-session="${s.id}"`} role="button" tabindex="0">${projectBatchMode?`<input type="checkbox" class="project-card-check" data-batch-check="${s.id}" ${checked?'checked':''} aria-label="${esc(tr('选择 '+s.title,'Select '+s.title))}">`:''}<span class="project-card-title">${esc(s.title)}</span><small class="project-card-date">${new Date(s.updated).toLocaleDateString(loc)}</small>${projectBatchMode?'':`<span class="project-card-actions"><button type="button" class="icon" data-session-menu="${s.id}" title="${esc(t('会话操作'))}">${icon('ellipsis',14)}</button><button type="button" class="icon project-card-trash" data-card-trash="${s.id}" title="${esc(t('移入回收仓'))}">${icon('trash-2',13)}</button></span>`}</div>`;
  }).join('')||`<p class="empty-state">${esc(t('此项目还没有聊天'))}</p>`}</div></div>`;
}
function bindProjectLanding(){
  if($('#projectStart'))$('#projectStart').onclick=guarded(()=>newChat({projectId}));
  if($('#projectLandingMenu'))$('#projectLandingMenu').onclick=e=>{e.stopPropagation();projectMenu(projectId,e.currentTarget);};
  if($('#projectBatchToggle'))$('#projectBatchToggle').onclick=()=>{projectBatchMode=!projectBatchMode;if(!projectBatchMode)projectBatchSelected.clear();renderMessages();};
  if($('#projectBatchSelectAll'))$('#projectBatchSelectAll').onclick=()=>{
    const rows=state.sessions.filter(s=>s.project_id===projectId&&!s.archived);
    if(projectBatchSelected.size===rows.length)projectBatchSelected.clear();
    else rows.forEach(s=>projectBatchSelected.add(s.id));
    renderMessages();
  };
  if($('#projectBatchDelete'))$('#projectBatchDelete').onclick=()=>{
    const ids=[...projectBatchSelected];if(!ids.length)return;
    confirmAction(tr(`移入回收仓（${ids.length} 条）`,`Move to Recycle Bin (${ids.length})`),tr('所选会话将移入回收仓，清空前可恢复。','Move selected chats to the Recycle Bin?'),async()=>{
      for(const id of ids){await api('session.delete',id);}
      projectBatchSelected.clear();projectBatchMode=false;
      await refresh();renderMessages();renderHeader();
      notify(tr(`已将 ${ids.length} 条会话移入回收仓`,`Moved ${ids.length} chats to Recycle Bin`));
    });
  };
  document.querySelectorAll('[data-batch-row]').forEach(row=>{
    row.onclick=e=>{
      const id=row.dataset.batchRow;
      if(e.target.matches('input[type="checkbox"]')){e.target.checked?projectBatchSelected.add(id):projectBatchSelected.delete(id);}
      else{projectBatchSelected.has(id)?projectBatchSelected.delete(id):projectBatchSelected.add(id);}
      renderMessages();
    };
  });
  document.querySelectorAll('[data-card-trash]').forEach(b=>b.onclick=guarded(async e=>{
    e.stopPropagation();
    const id=b.dataset.cardTrash;
    await api('session.delete',id);
    await refresh();renderMessages();renderHeader();
    notify(t('会话已移入回收仓'));
  }));
  bindSessionRows();
}
function sectionForm(section){form(section?t('重命名分区'):t('新建聊天分区'),input('name',t('分区名称'),section?.name),async v=>{await api('section.save',{...v,id:section?.id});if(!section)sidebarPreference('chatsCollapsed',false);});}
function sectionMenu(id,anchor){const s=state.sections.find(s=>s.id===id);menu(anchor,[{label:t('在分区中新建对话'),run:()=>newChat({sectionId:id})},{label:t('重命名分区'),run:()=>sectionForm(s)},'-',{label:t('删除分区'),danger:true,run:()=>confirmAction(t('删除分区'),t('聊天会保留在未分组列表中。'),async()=>{await api('section.delete',id);})}]);}
function sessionMenu(id,anchor){const s=state.sessions.find(s=>s.id===id);if(!s)return;menu(anchor,[{label:t('重命名'),run:()=>form(t('重命名会话'),input('title',t('会话名称'),s.title),async v=>{await api('session.update',{id,title:v.title});if(current?.id===id)current.title=v.title;})},{label:t('移动到项目'),children:[{label:t('项目外聊天'),active:!s.project_id,run:()=>moveSession(id,{projectId:null,sectionId:null})},...state.projects.map(p=>({label:p.name,active:s.project_id===p.id,run:()=>moveSession(id,{projectId:p.id,sectionId:null})}))]},...(s.project_id?[{label:t('移出项目'),run:()=>moveSession(id,{projectId:null,sectionId:null})}]:[]),{label:t('移动到聊天分区'),children:[{label:t('未分组'),active:!s.section_id&&!s.project_id,run:()=>moveSession(id,{sectionId:null,projectId:null})},...state.sections.map(g=>({label:g.name,active:s.section_id===g.id,run:()=>moveSession(id,{sectionId:g.id,projectId:null})}))]},{label:s.pinned?t('取消置顶'):t('置顶'),run:async()=>{await api('session.update',{id,pinned:!s.pinned});await refresh();}},{label:s.archived?t('恢复聊天'):t('归档'),run:async()=>{await api('session.update',{id,archived:!s.archived});await refresh();}},{label:t('导出 Markdown'),run:()=>api('session.export',id)},'-',{label:t('移入回收仓'),danger:true,run:async()=>{if(current?.id===id)saveDraft();await api('session.delete',id);if(current?.id===id){current=null;$('#prompt').value='';draftAttachments=[];renderAttachments();resizePrompt();renderMessages();renderHeader();updateSend();}await refresh();notify(t('会话已移入回收仓'));}}]);}
function projectMenu(id,anchor){const p=state.projects.find(p=>p.id===id);menu(anchor,[{label:t('在项目中新建对话'),run:()=>newChat({projectId:id})},{label:t('图标与项目设置'),run:()=>projectForm(p)},...(p.folder?[{label:t('打开文件夹'),run:()=>api('folder.open',id)}]:[]),'-',{label:t('删除项目'),danger:true,run:()=>confirmAction(t('删除项目'),tr('项目内全部会话将移入回收仓，清空前可恢复。','All project chats will move to the Recycle Bin.'),async()=>{await api('project.delete',id);if(projectId===id)projectId=null;if(current?.project_id===id){current=null;$('#prompt').value='';draftAttachments=[];renderAttachments();resizePrompt();}renderMessages();updateSend();})}]);}

async function openAttachmentManager(){
  const seq=++settingsSequence;
  saveDraft();closeQuickPanel();settingsTab='attachments';
  $('#chatView').hidden=true;$('#settingsView').hidden=false;renderHeader();renderSidebar();
  const rows=await api('attachment.list');
  if(seq!==settingsSequence)return;
  const draftsInUse=new Set([...Object.values(attachmentDrafts).flat(),...draftAttachments].map(a=>a.id));
  const size=n=>n<1024?n+' B':n<1048576?Math.ceil(n/1024)+' KB':(n/1048576).toFixed(2)+' MB';
  const view=$('#settingsView');
  view.innerHTML=`<div class="settings-shell recycle-shell"><div class="recycle-heading"><div><h1>${tr('附件管理','Attachments')}</h1>
    <p class="settings-muted">${rows.length} · ${size(rows.reduce((sum,a)=>sum+a.size,0))} · ${tr('相同内容自动复用，清空回收仓不会删除附件。','Identical uploads are reused. Emptying the Recycle Bin keeps attachments.')}</p></div></div>
    <div class="recycle-list">${rows.map(a=>{
      const status=a.refs?tr('消息引用 '+a.refs,a.refs+' message references'):draftsInUse.has(a.id)?tr('草稿中','Draft'):'';
      return `<article class="recycle-card"><div class="recycle-card-heading"><div><strong>${esc(a.name)}</strong><p class="item-sub">${size(a.size)} · ${status||tr('未使用','Unused')}</p></div><div class="setting-actions"><button data-locate="${esc(a.id)}">${tr('所在文件夹','Show in folder')}</button><button class="danger" data-remove="${esc(a.id)}" ${status?'disabled':''}>${tr('删除','Delete')}</button></div></div></article>`;
    }).join('')||tr('暂无附件','No attachments')}</div></div>`;
  view.querySelectorAll('[data-locate]').forEach(b=>b.onclick=guarded(()=>api('attachment.locate',b.dataset.locate)));
  view.querySelectorAll('[data-remove]').forEach(b=>b.onclick=()=>confirmAction(tr('删除附件','Delete attachment'),tr('仅删除工作台中的副本，保留原文件。','Only the imported copy will be deleted.'),async()=>{
    await api('attachment.remove',b.dataset.remove);
    if(settingsTab==='attachments')await openAttachmentManager();
  }));
}
$('#attachmentManager').onclick=guarded(openAttachmentManager);
