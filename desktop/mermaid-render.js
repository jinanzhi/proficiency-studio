/* Offline deterministic Mermaid -> SVG layout engine (zero CDN, zero private DSL for LLMs).
 * Supports: flowchart/graph (TD/TB/LR/RL/BT, subgraphs, shapes, edge labels, chained edges)
 * and sequenceDiagram (participants, ->>, -->>, ->, -->).
 */
(function(global){
  function escXml(s){
    return String(s??'').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');
  }
  function estWidth(str,fs){
    let w=0;
    for(const ch of String(str||'')) w+=ch.charCodeAt(0)>127?fs*0.98:fs*0.56;
    return w;
  }
  function wrapLines(text,maxW,fs){
    const rawLines=String(text||'').replace(/<br\s*\/?>/gi,'\n').split('\n');
    const out=[];
    for(const para of rawLines){
      let cur='',cw=0;
      for(const ch of para){
        const w=ch.charCodeAt(0)>127?fs*0.98:fs*0.56;
        if(cw+w>maxW&&cur){out.push(cur);cur=ch;cw=w;}
        else{cur+=ch;cw+=w;}
      }
      if(cur||!out.length)out.push(cur);
    }
    return out.slice(0,4);
  }

  function parseNodeToken(tok){
    const t=String(tok||'').trim();
    if(!t)return null;
    const patterns=[
      [/^([A-Za-z0-9_\u4e00-\u9fa5.-]+)\s*\(\[([\s\S]+?)\]\)$/, 'stadium'],
      [/^([A-Za-z0-9_\u4e00-\u9fa5.-]+)\s*\[\(([\s\S]+?)\)\]$/, 'cylinder'],
      [/^([A-Za-z0-9_\u4e00-\u9fa5.-]+)\s*\(\(([\s\S]+?)\)\)$/, 'circle'],
      [/^([A-Za-z0-9_\u4e00-\u9fa5.-]+)\s*\{\{([\s\S]+?)\}\}$/, 'diamond'],
      [/^([A-Za-z0-9_\u4e00-\u9fa5.-]+)\s*\{([\s\S]+?)\}$/, 'diamond'],
      [/^([A-Za-z0-9_\u4e00-\u9fa5.-]+)\s*\(([\s\S]+?)\)$/, 'round'],
      [/^([A-Za-z0-9_\u4e00-\u9fa5.-]+)\s*\[([\s\S]+?)\]$/, 'rect'],
      [/^([A-Za-z0-9_\u4e00-\u9fa5.-]+)$/, 'bare']
    ];
    for(const [re,shape] of patterns){
      const m=t.match(re);
      if(m){
        const id=m[1];
        const rawLabel=(m[2]!==undefined?m[2]:id).trim().replace(/^["']|["']$/g,'');
        return {id,label:rawLabel,shape};
      }
    }
    return null;
  }

  function renderSequence(src){
    const lines=src.split(/\r?\n/).map(l=>l.trim()).filter(l=>l&&!/^%%/.test(l));
    const actors=[],actorMap=new Map(),msgs=[];
    const ensureActor=(id,label)=>{
      if(!actorMap.has(id)){const a={id,label:label||id};actorMap.set(id,a);actors.push(a);}
      else if(label&&actorMap.get(id).label===id)actorMap.get(id).label=label;
    };
    for(let i=1;i<lines.length;i++){
      const ln=lines[i];
      const pm=ln.match(/^(?:participant|actor)\s+([^\s]+)(?:\s+as\s+(.+))?$/i);
      if(pm){ensureActor(pm[1].trim(),(pm[2]||pm[1]).trim());continue;}
      const mm=ln.match(/^([^\s:-]+)\s*(--?>>|--?>|->>|->)\s*([^\s:]+)\s*:\s*(.*)$/);
      if(mm){
        const from=mm[1].trim(),arrow=mm[2],to=mm[3].trim(),text=mm[4].trim();
        ensureActor(from);ensureActor(to);
        msgs.push({from,to,dashed:arrow.startsWith('--'),text});
      }
    }
    if(actors.length<2||!msgs.length)return '';
    const colGap=190,padX=95,topY=36,boxH=40,rowH=56;
    const width=padX*2+(actors.length-1)*colGap;
    const height=topY+boxH+40+msgs.length*rowH+56;
    const posX=new Map();
    actors.forEach((a,idx)=>posX.set(a.id,padX+idx*colGap));
    const els=[];
    els.push(`<rect x="0" y="0" width="${width}" height="${height}" rx="12" fill="#FAF9F5"/>`);
    actors.forEach(a=>{
      const cx=posX.get(a.id);
      const bw=Math.max(108,Math.min(168,estWidth(a.label,13.5)+28));
      els.push(`<line x1="${cx}" y1="${topY+boxH}" x2="${cx}" y2="${height-32}" stroke="#CBD5E1" stroke-width="1.5" stroke-dasharray="5 5"/>`);
      els.push(`<rect x="${cx-bw/2}" y="${topY}" width="${bw}" height="${boxH}" rx="8" fill="#FFFFFF" stroke="#CBD5E1" stroke-width="1.3" filter="url(#mmShadow)"/>`);
      els.push(`<text x="${cx}" y="${topY+25}" text-anchor="middle" font-size="13.5" font-weight="600" fill="#1E293B">${escXml(a.label)}</text>`);
    });
    msgs.forEach((m,idx)=>{
      const y=topY+boxH+42+idx*rowH;
      const x1=posX.get(m.from),x2=posX.get(m.to);
      const dash=m.dashed?' stroke-dasharray="6 4"':'';
      if(x1===x2){
        els.push(`<path d="M ${x1} ${y-8} L ${x1+44} ${y-8} L ${x1+44} ${y+14} L ${x1+2} ${y+14}" fill="none" stroke="#2563EB" stroke-width="1.8"${dash} marker-end="url(#mmArrow)"/>`);
        els.push(`<text x="${x1+50}" y="${y+6}" font-size="12" fill="#334155">${escXml(m.text)}</text>`);
      }else{
        const dir=x2>x1?1:-1;
        els.push(`<line x1="${x1}" y1="${y}" x2="${x2-dir*4}" y2="${y}" stroke="${m.dashed?'#64748B':'#2563EB'}" stroke-width="1.8"${dash} marker-end="url(#mmArrow)"/>`);
        const mx=(x1+x2)/2;
        const tw=estWidth(m.text,12)+14;
        els.push(`<rect x="${mx-tw/2}" y="${y-22}" width="${tw}" height="19" rx="5" fill="#FAF9F5"/>`);
        els.push(`<text x="${mx}" y="${y-9}" text-anchor="middle" font-size="12" fill="#334155">${escXml(m.text)}</text>`);
      }
    });
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}" font-family="Microsoft YaHei, PingFang SC, system-ui, sans-serif"><defs><filter id="mmShadow" x="-10%" y="-10%" width="124%" height="130%"><feDropShadow dx="0" dy="2" stdDeviation="3" flood-color="#0F172A" flood-opacity="0.07"/></filter><marker id="mmArrow" viewBox="0 0 10 10" refX="8.5" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M 1 1.5 L 9 5 L 1 8.5 z" fill="#2563EB"/></marker></defs>${els.join('')}</svg>`;
  }

  function renderFlowchart(src){
    const rawLines=src.split(/\r?\n/).map(l=>l.trim()).filter(l=>l&&!/^%%/.test(l));
    const head=rawLines[0].match(/^(?:graph|flowchart)\s+(TD|TB|LR|RL|BT)\b/i);
    const dir=(head?head[1]:'TD').toUpperCase();
    const isHoriz=(dir==='LR'||dir==='RL');
    const nodes=new Map();
    const edges=[];
    const subgraphs=[];
    const sgStack=[];
    const ensureNode=(tok)=>{
      const parsed=parseNodeToken(tok);
      if(!parsed)return null;
      if(!nodes.has(parsed.id)){
        nodes.set(parsed.id,{id:parsed.id,label:parsed.label,shape:parsed.shape==='bare'?'round':parsed.shape,sg:sgStack[sgStack.length-1]||null});
      }else{
        const cur=nodes.get(parsed.id);
        if(parsed.shape!=='bare'){cur.label=parsed.label;cur.shape=parsed.shape;}
        if(!cur.sg&&sgStack.length)cur.sg=sgStack[sgStack.length-1];
      }
      return parsed.id;
    };

    const edgeRe=/\s*(?:--+\s*([^-\n>|]+?)\s*-->|-->\|([^|]+)\||-\.->\|([^|]+)\||==>\|([^|]+)\||-->|-\.->|==>|---)\s*/g;
    for(let i=1;i<rawLines.length;i++){
      const ln=rawLines[i].replace(/;+\s*$/,'');
      if(/^(?:classDef|class|style|linkStyle|click|direction)\b/i.test(ln))continue;
      const sgM=ln.match(/^subgraph\s+(?:([A-Za-z0-9_-]+)\s*\[([^\]]+)\]|(.+))$/i);
      if(sgM){
        const sg={id:'sg_'+subgraphs.length,title:(sgM[2]||sgM[3]||sgM[1]||'分组').trim().replace(/^["']|["']$/g,'')};
        subgraphs.push(sg);sgStack.push(sg.id);continue;
      }
      if(/^end$/i.test(ln)){if(sgStack.length)sgStack.pop();continue;}

      // Split chained edges: A -->|lbl| B --> C
      edgeRe.lastIndex=0;
      const parts=[];let lastIdx=0,em;
      while((em=edgeRe.exec(ln))){
        parts.push({tok:ln.slice(lastIdx,em.index).trim(),op:em[0].trim(),label:(em[1]||em[2]||em[3]||em[4]||'').trim()});
        lastIdx=edgeRe.lastIndex;
      }
      if(parts.length){
        parts.push({tok:ln.slice(lastIdx).trim(),op:'',label:''});
        for(let p=0;p<parts.length-1;p++){
          const srcs=parts[p].tok.split('&').map(s=>s.trim()).filter(Boolean);
          const dsts=parts[p+1].tok.split('&').map(s=>s.trim()).filter(Boolean);
          const op=parts[p].op;
          const dashed=op.includes('-.');
          const thick=op.includes('==');
          const arrow=!op.startsWith('---');
          for(const st of srcs)for(const dt of dsts){
            const sId=ensureNode(st),dId=ensureNode(dt);
            if(sId&&dId)edges.push({from:sId,to:dId,label:parts[p].label,dashed,thick,arrow});
          }
        }
      }else{
        ensureNode(ln);
      }
    }
    if(nodes.size===0)return '';

    // 1. Measure each node deterministically
    const fs=13.5,lh=18.5;
    for(const n of nodes.values()){
      const lines=wrapLines(n.label,176,fs);
      n.lines=lines;
      const maxLineW=Math.max(...lines.map(l=>estWidth(l,fs)),40);
      n.w=Math.max(106,Math.min(220,Math.ceil(maxLineW+32)));
      n.h=Math.max(46,Math.ceil(lines.length*lh+22));
      if(n.shape==='diamond'){n.w=Math.max(n.w+28,128);n.h=Math.max(n.h+20,66);}
      else if(n.shape==='circle'){const d=Math.max(n.w,n.h,64);n.w=d;n.h=d;}
    }

    // 2. Assign layers via Kahn / longest-path topological layering (cycle-safe)
    const ids=[...nodes.keys()];
    const inDeg=new Map(ids.map(id=>[id,0]));
    const adj=new Map(ids.map(id=>[id,[]]));
    for(const e of edges){
      if(e.from===e.to)continue;
      adj.get(e.from).push(e.to);
      inDeg.set(e.to,inDeg.get(e.to)+1);
    }
    const layer=new Map(ids.map(id=>[id,0]));
    const q=ids.filter(id=>inDeg.get(id)===0);
    if(!q.length&&ids.length)q.push(ids[0]);
    const visited=new Set();
    let headIdx=0;
    while(headIdx<q.length){
      const u=q[headIdx++];
      if(visited.has(u))continue;
      visited.add(u);
      const lu=layer.get(u);
      for(const v of adj.get(u)){
        if(!visited.has(v))layer.set(v,Math.max(layer.get(v),lu+1));
        inDeg.set(v,inDeg.get(v)-1);
        if(inDeg.get(v)<=0&&!visited.has(v))q.push(v);
      }
    }
    // Any remaining nodes in cycles
    for(const id of ids){
      if(!visited.has(id)){
        const preds=edges.filter(e=>e.to===id&&visited.has(e.from)).map(e=>layer.get(e.from));
        layer.set(id,preds.length?Math.max(...preds)+1:0);
      }
    }

    const maxLayer=Math.max(0,...layer.values());
    const buckets=Array.from({length:maxLayer+1},()=>[]);
    for(const id of ids)buckets[layer.get(id)].push(nodes.get(id));

    // Simple barycenter ordering to reduce crossings
    const posIndex=new Map();
    buckets.forEach(b=>b.forEach((n,i)=>posIndex.set(n.id,i)));
    for(let l=1;l<=maxLayer;l++){
      buckets[l].sort((a,b)=>{
        const avg=id=>{
          const ps=edges.filter(e=>e.to===id).map(e=>posIndex.get(e.from)).filter(v=>v!==undefined);
          return ps.length?ps.reduce((s,v)=>s+v,0)/ps.length:posIndex.get(id);
        };
        return avg(a.id)-avg(b.id);
      });
      buckets[l].forEach((n,i)=>posIndex.set(n.id,i));
    }

    // 3. Compute exact coordinates with generous spacing
    const pad=42,layerGap=isHoriz?84:68,nodeGap=isHoriz?32:36;
    const layerSizes=buckets.map(b=>b.length?Math.max(...b.map(n=>isHoriz?n.w:n.h)):48);
    const crossSizes=buckets.map(b=>b.reduce((s,n)=>s+(isHoriz?n.h:n.w),0)+Math.max(0,b.length-1)*nodeGap);
    const maxCross=Math.max(...crossSizes,140);
    const totalMain=layerSizes.reduce((s,v)=>s+v,0)+Math.max(0,buckets.length-1)*layerGap;

    const width=Math.ceil((isHoriz?totalMain:maxCross)+pad*2);
    const height=Math.ceil((isHoriz?maxCross:totalMain)+pad*2);

    let mainCursor=pad;
    const orderIndices=buckets.map((_,i)=>i);
    if(dir==='RL'||dir==='BT')orderIndices.reverse();
    for(const li of orderIndices){
      const b=buckets[li];
      const lSize=layerSizes[li];
      const cSize=crossSizes[li];
      let crossCursor=pad+(maxCross-cSize)/2;
      for(const n of b){
        if(isHoriz){
          n.x=mainCursor+(lSize-n.w)/2;
          n.y=crossCursor;
          crossCursor+=n.h+nodeGap;
        }else{
          n.x=crossCursor;
          n.y=mainCursor+(lSize-n.h)/2;
          crossCursor+=n.w+nodeGap;
        }
        n.cx=n.x+n.w/2;
        n.cy=n.y+n.h/2;
      }
      mainCursor+=lSize+layerGap;
    }

    // 4. Build crisp SVG
    const els=[];
    els.push(`<rect x="0" y="0" width="${width}" height="${height}" rx="12" fill="#FAF9F5"/>`);

    // Subgraph containers behind edges/nodes
    for(const sg of subgraphs){
      const members=[...nodes.values()].filter(n=>n.sg===sg.id);
      if(!members.length)continue;
      const x1=Math.min(...members.map(n=>n.x))-16;
      const y1=Math.min(...members.map(n=>n.y))-30;
      const x2=Math.max(...members.map(n=>n.x+n.w))+16;
      const y2=Math.max(...members.map(n=>n.y+n.h))+14;
      els.push(`<rect x="${x1}" y="${y1}" width="${x2-x1}" height="${y2-y1}" rx="10" fill="#F1EFE8" fill-opacity="0.72" stroke="#D4CFC2" stroke-width="1.2" stroke-dasharray="5 4"/>`);
      els.push(`<text x="${x1+10}" y="${y1+18}" font-size="11.5" font-weight="600" fill="#64748B">${escXml(sg.title)}</text>`);
    }

    // Edges with smooth Bezier routing
    const edgeLabels=[];
    for(const e of edges){
      const a=nodes.get(e.from),b=nodes.get(e.to);
      if(!a||!b)continue;
      let x1,y1,x2,y2,d,mx,my;
      if(isHoriz){
        const forward=b.cx>=a.cx;
        x1=forward?a.x+a.w:a.x; y1=a.cy;
        x2=forward?b.x:b.x+b.w; y2=b.cy;
        const dx=(x2-x1)*0.5;
        d=`M ${x1} ${y1} C ${x1+dx} ${y1}, ${x2-dx} ${y2}, ${x2} ${y2}`;
        mx=(x1+x2)/2; my=(y1+y2)/2;
      }else{
        const forward=b.cy>=a.cy;
        x1=a.cx; y1=forward?a.y+a.h:a.y;
        x2=b.cx; y2=forward?b.y:b.y+b.h;
        const dy=(y2-y1)*0.5;
        d=`M ${x1} ${y1} C ${x1} ${y1+dy}, ${x2} ${y2-dy}, ${x2} ${y2}`;
        mx=(x1+x2)/2; my=(y1+y2)/2;
      }
      const stroke=e.thick?'#2563EB':'#64748B';
      const sw=e.thick?2.4:1.7;
      const dash=e.dashed?' stroke-dasharray="6 4"':'';
      const marker=e.arrow?` marker-end="url(#${e.thick?'mmArrowAccent':'mmArrow'})"`:'';
      els.push(`<path d="${d}" fill="none" stroke="${stroke}" stroke-width="${sw}" stroke-linecap="round"${dash}${marker}/>`);
      if(e.label){
        edgeLabels.push({mx,my,label:e.label});
      }
    }

    // Nodes
    const accents=['#2563EB','#0F766E','#D97706','#4F46E5'];
    for(const n of nodes.values()){
      const lIdx=layer.get(n.id)||0;
      const ac=accents[lIdx%accents.length];
      if(n.shape==='diamond'){
        const pts=`${n.cx},${n.y} ${n.x+n.w},${n.cy} ${n.cx},${n.y+n.h} ${n.x},${n.cy}`;
        els.push(`<polygon points="${pts}" fill="#FFFBEB" stroke="#D97706" stroke-width="1.5" filter="url(#mmShadow)"/>`);
      }else if(n.shape==='stadium'){
        els.push(`<rect x="${n.x}" y="${n.y}" width="${n.w}" height="${n.h}" rx="${n.h/2}" fill="${ac}" filter="url(#mmShadow)"/>`);
      }else if(n.shape==='circle'){
        els.push(`<circle cx="${n.cx}" cy="${n.cy}" r="${n.w/2}" fill="#FFFFFF" stroke="${ac}" stroke-width="1.8" filter="url(#mmShadow)"/>`);
      }else{
        const rx=n.shape==='rect'?6:11;
        els.push(`<rect x="${n.x}" y="${n.y}" width="${n.w}" height="${n.h}" rx="${rx}" fill="#FFFFFF" stroke="#CBD5E1" stroke-width="1.3" filter="url(#mmShadow)"/>`);
        els.push(`<rect x="${n.x+10}" y="${n.y+5}" width="${Math.min(34,n.w*0.28)}" height="3.2" rx="1.6" fill="${ac}"/>`);
      }
      const textColor=n.shape==='stadium'?'#FFFFFF':'#1E293B';
      const totalTh=n.lines.length*lh;
      const startY=n.cy-totalTh/2+fs*0.92;
      n.lines.forEach((ln,idx)=>{
        els.push(`<text x="${n.cx}" y="${(startY+idx*lh).toFixed(1)}" text-anchor="middle" font-size="${fs}" font-weight="${idx===0?600:400}" fill="${textColor}">${escXml(ln)}</text>`);
      });
    }

    // Edge label pills on top
    for(const el of edgeLabels){
      const lw=estWidth(el.label,11.5)+14;
      els.push(`<rect x="${el.mx-lw/2}" y="${el.my-10.5}" width="${lw}" height="21" rx="6" fill="#FAF9F5" stroke="#D4CFC2" stroke-width="1"/>`);
      els.push(`<text x="${el.mx}" y="${el.my+4}" text-anchor="middle" font-size="11.5" fill="#334155">${escXml(el.label)}</text>`);
    }

    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}" font-family="Microsoft YaHei, PingFang SC, system-ui, sans-serif"><defs><filter id="mmShadow" x="-12%" y="-12%" width="128%" height="132%"><feDropShadow dx="0" dy="3" stdDeviation="4" flood-color="#0F172A" flood-opacity="0.07"/></filter><marker id="mmArrow" viewBox="0 0 10 10" refX="8.5" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M 1 1.5 L 9 5 L 1 8.5 z" fill="#64748B"/></marker><marker id="mmArrowAccent" viewBox="0 0 10 10" refX="8.5" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M 1 1.5 L 9 5 L 1 8.5 z" fill="#2563EB"/></marker></defs>${els.join('')}</svg>`;
  }

  function renderMermaidToSvg(code){
    try{
      const src=String(code||'').trim();
      if(!src)return '';
      const first=(src.split(/\r?\n/).find(l=>l.trim()&&!/^%%/.test(l.trim()))||'').trim();
      if(/^sequenceDiagram\b/i.test(first))return renderSequence(src);
      if(/^(?:graph|flowchart)\b/i.test(first))return renderFlowchart(src);
      return '';
    }catch{return '';}
  }

  global.renderMermaidToSvg=renderMermaidToSvg;
  if(typeof module!=='undefined'&&module.exports)module.exports={renderMermaidToSvg};
})(typeof window!=='undefined'?window:globalThis);
