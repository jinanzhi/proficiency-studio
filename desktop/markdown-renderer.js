// Extracted from workspace.js — Markdown, TeX MathML, CommonMark fence, and streaming incremental renderer
function sanitizeSvgClient(svg){
  return String(svg||'').replace(/<script[\s\S]*?<\/script>/gi,'').replace(/\son[a-z]+\s*=\s*(['"])[\s\S]*?\1/gi,'').trim();
}
const TEX_SYMBOLS={
  alpha:'α',beta:'β',gamma:'γ',delta:'δ',epsilon:'ε',varepsilon:'ε',zeta:'ζ',eta:'η',theta:'θ',vartheta:'ϑ',
  iota:'ι',kappa:'κ',lambda:'λ',mu:'μ',nu:'ν',xi:'ξ',pi:'π',rho:'ρ',sigma:'σ',tau:'τ',upsilon:'υ',phi:'φ',
  varphi:'φ',chi:'χ',psi:'ψ',omega:'ω',Gamma:'Γ',Delta:'Δ',Theta:'Θ',Lambda:'Λ',Xi:'Ξ',Pi:'Π',Sigma:'Σ',
  Phi:'Φ',Psi:'Ψ',Omega:'Ω',infty:'∞',partial:'∂',nabla:'∇',pm:'±',mp:'∓',times:'×',cdot:'·',div:'÷',
  le:'≤',leq:'≤',ge:'≥',geq:'≥',neq:'≠',ne:'≠',approx:'≈',equiv:'≡',sim:'∼',propto:'∝',in:'∈',notin:'∉',
  subset:'⊂',subseteq:'⊆',supset:'⊃',supseteq:'⊇',cup:'∪',cap:'∩',emptyset:'∅',forall:'∀',exists:'∃',
  to:'→',rightarrow:'→',leftarrow:'←',Rightarrow:'⇒',Leftarrow:'⇐',leftrightarrow:'↔',Leftrightarrow:'⇔',
  iff:'⟺',mapsto:'↦',dots:'…',ldots:'…',cdots:'⋯',vdots:'⋮',ddots:'⋱',sum:'∑',prod:'∏',int:'∫',oint:'∮',
  lim:'lim',sin:'sin',cos:'cos',tan:'tan',cot:'cot',sec:'sec',csc:'csc',log:'log',ln:'ln',exp:'exp',
  max:'max',min:'min',arg:'arg',sup:'sup',inf:'inf',det:'det',Pr:'Pr',deg:'°',circ:'∘',star:'⋆',prime:'′'
};
const TEX_BB={R:'ℝ',N:'ℕ',Z:'ℤ',Q:'ℚ',C:'ℂ',E:'𝔼',P:'ℙ',F:'𝔽',I:'𝕀'};
const TEX_BIG=new Set(['sum','prod','int','oint','lim']);
const TEX_ACCENT={hat:'^',bar:'¯',tilde:'~',vec:'→',dot:'˙',ddot:'¨',overline:'¯'};
function texReadGroup(s,i){
  while(i<s.length&&/\s/.test(s[i]))i++;
  if(i>=s.length)return ['',i];
  if(s[i]==='{'){
    let d=1,j=i+1;
    while(j<s.length&&d>0){if(s[j]==='\\'){j+=2;continue;}if(s[j]==='{')d++;else if(s[j]==='}')d--;j++;}
    return [s.slice(i+1,Math.max(i+1,j-1)),j];
  }
  if(s[i]==='\\'){
    const m=s.slice(i).match(/^\\(?:[A-Za-z]+|.)/);
    return m?[m[0],i+m[0].length]:[s[i],i+1];
  }
  return [s[i],i+1];
}
function texToMmlInner(src){
  const s=String(src||'').trim();
  const out=[];
  let i=0;
  while(i<s.length){
    if(/\s/.test(s[i])){i++;continue;}
    let atom='';
    if(s[i]==='\\'){
      const envM=s.slice(i).match(/^\\begin\{(pmatrix|bmatrix|vmatrix|matrix|cases|aligned|align\*?)\}([\s\S]*?)\\end\{\1\}/);
      if(envM){
        const kind=envM[1],body=envM[2];
        const rows=body.split(/\\\\/).map(r=>r.trim()).filter(Boolean).map(r=>'<mtr>'+r.split('&').map(c=>'<mtd>'+texToMmlInner(c)+'</mtd>').join('')+'</mtr>').join('');
        const tbl='<mtable>'+rows+'</mtable>';
        atom=kind==='pmatrix'?`<mo>(</mo>${tbl}<mo>)</mo>`:(kind==='bmatrix'?`<mo>[</mo>${tbl}<mo>]</mo>`:(kind==='vmatrix'?`<mo>|</mo>${tbl}<mo>|</mo>`:(kind==='cases'?`<mo>{</mo>${tbl}`:tbl)));
        i+=envM[0].length;
      }else{
        const cm=s.slice(i).match(/^\\([A-Za-z]+|.)/);
        const cmd=cm?cm[1]:'';
        i+=cm?cm[0].length:1;
        if(cmd==='left'||cmd==='right'){
          const [delim,ni]=texReadGroup(s,i);i=ni;
          if(delim&&delim!=='.'){
            const cleanDelim=delim.replace(/^\\/,'');
            atom=`<mo>${esc(TEX_SYMBOLS[cleanDelim]||cleanDelim)}</mo>`;
          }
        }else
        if(cmd==='frac'||cmd==='dfrac'||cmd==='tfrac'){
          const [a,i1]=texReadGroup(s,i);const [b,i2]=texReadGroup(s,i1);i=i2;
          atom=`<mfrac><mrow>${texToMmlInner(a)}</mrow><mrow>${texToMmlInner(b)}</mrow></mfrac>`;
        }else if(cmd==='sqrt'){
          let idx='';
          if(s[i]==='['){const end=s.indexOf(']',i);if(end>i){idx=s.slice(i+1,end);i=end+1;}}
          const [arg,ni]=texReadGroup(s,i);i=ni;
          atom=idx?`<mroot><mrow>${texToMmlInner(arg)}</mrow><mrow>${texToMmlInner(idx)}</mrow></mroot>`:`<msqrt><mrow>${texToMmlInner(arg)}</mrow></msqrt>`;
        }else if(cmd==='text'||cmd==='textrm'||cmd==='mathrm'||cmd==='operatorname'){
          const [arg,ni]=texReadGroup(s,i);i=ni;
          atom=`<mtext>${esc(arg)}</mtext>`;
        }else if(cmd==='mathbf'||cmd==='boldsymbol'||cmd==='bm'){
          const [arg,ni]=texReadGroup(s,i);i=ni;
          atom=`<mrow mathvariant="bold">${texToMmlInner(arg)}</mrow>`;
        }else if(cmd==='mathbb'){
          const [arg,ni]=texReadGroup(s,i);i=ni;
          atom=`<mi>${esc(TEX_BB[arg.trim()]||arg)}</mi>`;
        }else if(TEX_ACCENT[cmd]){
          const [arg,ni]=texReadGroup(s,i);i=ni;
          atom=`<mover accent="true"><mrow>${texToMmlInner(arg)}</mrow><mo>${TEX_ACCENT[cmd]}</mo></mover>`;
        }else if(cmd==='quad'||cmd==='qquad'||cmd===','||cmd===';'||cmd===':'){
          atom='<mspace width="0.4em"/>';
        }else if(cmd==='{'||cmd==='}'){
          atom=`<mo>${cmd}</mo>`;
        }else if(TEX_SYMBOLS[cmd]){
          const sym=TEX_SYMBOLS[cmd];
          const isOp=/^[=<>≤≥≠≈≡∼∝±∓×·÷∈∉⊂⊆⊃⊇∪∩∀∃→←⇒⇐↔⇔⟺↦∑∏∫∮]$/.test(sym)||TEX_BIG.has(cmd);
          atom=isOp?`<mo>${sym}</mo>`:`<mi>${sym}</mi>`;
        }else if(cmd){
          atom=`<mi>${esc(cmd)}</mi>`;
        }
      }
    }else if(s[i]==='{'){
      const [grp,ni]=texReadGroup(s,i);i=ni;
      atom=`<mrow>${texToMmlInner(grp)}</mrow>`;
    }else if(/[0-9]/.test(s[i])){
      const nm=s.slice(i).match(/^[0-9]+(?:\.[0-9]+)?/);
      atom=`<mn>${nm[0]}</mn>`;i+=nm[0].length;
    }else if(/[A-Za-z]/.test(s[i])){
      atom=`<mi>${s[i]}</mi>`;i++;
    }else if(s[i]==='^'||s[i]==='_'){
      atom='<mrow></mrow>';
    }else{
      atom=`<mo>${esc(s[i])}</mo>`;i++;
    }
    let sub='',sup='';
    while(i<s.length){
      while(i<s.length&&/\s/.test(s[i]))i++;
      if(s[i]==='_'&&!sub){const [g,ni]=texReadGroup(s,i+1);sub=texToMmlInner(g);i=ni;}
      else if(s[i]==='^'&&!sup){const [g,ni]=texReadGroup(s,i+1);sup=texToMmlInner(g);i=ni;}
      else break;
    }
    if(sub&&sup){
      const isBig=/<mo>[∑∏∫∮]|<mo>lim</.test(atom);
      atom=isBig?`<munderover>${atom}<mrow>${sub}</mrow><mrow>${sup}</mrow></munderover>`:`<msubsup>${atom}<mrow>${sub}</mrow><mrow>${sup}</mrow></msubsup>`;
    }else if(sub){
      atom=/<mo>[∑∏∫∮]|<mo>lim</.test(atom)?`<munder>${atom}<mrow>${sub}</mrow></munder>`:`<msub>${atom}<mrow>${sub}</mrow></msub>`;
    }else if(sup){
      atom=`<msup>${atom}<mrow>${sup}</mrow></msup>`;
    }
    if(atom)out.push(atom);
  }
  return out.join('');
}
function renderTexToMathML(tex,display=false){
  const inner=texToMmlInner(tex);
  return display
    ? `<div class="math-display"><math xmlns="http://www.w3.org/1998/Math/MathML" display="block">${inner}</math></div>`
    : `<span class="math-inline"><math xmlns="http://www.w3.org/1998/Math/MathML" display="inline">${inner}</math></span>`;
}

function buildLiveHtmlPreview(partial){
  let s=String(partial||'');
  // Strip any script blocks during streaming so partial JS never throws or stalls rendering
  s=s.replace(/<script\b[\s\S]*?(?:<\/script>|$)/gi,'');
  // Close unclosed <style> if still typing CSS
  const styleOpens=(s.match(/<style\b/gi)||[]).length,styleCloses=(s.match(/<\/style>/gi)||[]).length;
  if(styleOpens>styleCloses)s+='</style>';
  // Close unclosed <svg> so vector shapes render progressively
  const svgOpens=(s.match(/<svg\b/gi)||[]).length,svgCloses=(s.match(/<\/svg>/gi)||[]).length;
  if(svgOpens>svgCloses){
    // Trim any incomplete trailing tag like '<path d="M10'
    s=s.replace(/<[^>]*$/,'')+'</svg>';
  }else{
    s=s.replace(/<[^>]*$/,'');
  }
  return prepareHtmlPreviewSrcdoc(s);
}
function prepareHtmlPreviewSrcdoc(rawHtml){
  let src=String(rawHtml||'').trim();
  if(!/<!doctype\s+html|<html[\s>]/i.test(src))src='<!doctype html><html><head><meta charset="utf-8"></head><body>'+src+'</body></html>';
  const audioShim=`<script id="__prof_audio_unlock">(function(){try{var list=[],Orig=window.AudioContext||window.webkitAudioContext;if(!Orig)return;function resumeAll(){for(var i=0;i<list.length;i++){try{if(list[i]&&list[i].state==='suspended')list[i].resume().catch(function(){});}catch(e){}}}function WrappedAC(opts){var ctx=opts!==undefined?new Orig(opts):new Orig();list.push(ctx);try{if(ctx.state==='suspended')ctx.resume().catch(function(){});}catch(e){}return ctx;}WrappedAC.prototype=Orig.prototype;if(window.AudioContext)window.AudioContext=WrappedAC;if(window.webkitAudioContext)window.webkitAudioContext=WrappedAC;['pointerdown','mousedown','touchstart','keydown','click'].forEach(function(ev){window.addEventListener(ev,resumeAll,{capture:true,passive:true});});}catch(e){}})();<\/script>`;
  if(/<head[^>]*>/i.test(src))src=src.replace(/<head[^>]*>/i,m=>m+audioShim);
  else if(/<html[^>]*>/i.test(src))src=src.replace(/<html[^>]*>/i,m=>m+'<head>'+audioShim+'</head>');
  else src=audioShim+src;
  const fitSnippet=`<style id="__prof_fit_css">html,body{margin:0!important;box-sizing:border-box!important;max-width:100%!important;overflow:auto!important;}svg,canvas,img{max-width:100%!important;height:auto!important;}</style><script id="__prof_fit_js">(function(){function fit(){try{var b=document.body,d=document.documentElement;if(!b||!d)return;b.style.transform='';b.style.transformOrigin='';b.style.width='';b.style.minHeight='';var vw=window.innerWidth||1,vh=window.innerHeight||1;var sw=Math.max(b.scrollWidth,d.scrollWidth),sh=Math.max(b.scrollHeight,d.scrollHeight);if((sw>vw+2||sh>vh+2)&&sh<=vh*2.8&&sw<=vw*2.8){var s=Math.min(vw/sw,vh/sh,1);if(s<0.995){b.style.transformOrigin='top center';b.style.transform='scale('+s.toFixed(4)+')';b.style.width=(vw/s).toFixed(1)+'px';b.style.overflow='hidden';d.style.overflow='hidden';}}}catch(e){}}window.addEventListener('load',function(){fit();setTimeout(fit,120);setTimeout(fit,450);});window.addEventListener('resize',fit);setTimeout(fit,50);})();<\/script>`;
  if(/<\/body>/i.test(src))return src.replace(/<\/body>/i,fitSnippet+'</body>');
  if(/<\/html>/i.test(src))return src.replace(/<\/html>/i,fitSnippet+'</html>');
  return src+fitSnippet;
}
// Normalize local Markdown before rendering or saving. Never interpret code examples as files.
function normalizeLocalCards(text,exists){
  const seen=new Set();
  const links=/```[\s\S]*?(?:```|$)|~~~[\s\S]*?(?:~~~|$)|`[^`\r\n]+`|\[tool-file:([^|\]\r\n]+)\|([^\]\r\n]+)\]|(!?)\[([^\]\r\n]*)\]\(\s*<?((?:local-file:\/\/|file:\/\/|tool-file:|[a-z]:[\\/])(?:[^()<>\r\n]|\([^()\r\n]*\))*)>?\s*\)/gi;
  return String(text||'').replace(links,(match,tag,name,bang,label,href)=>{
    if(!tag&&!href)return match;
    let full=(tag||href).trim().replace(/^(?:local-file:\/\/|file:\/\/|tool-file:)/i,'');
    try{full=decodeURIComponent(full);}catch{}
    full=full.replace(/^\/(?=[a-z]:[\\/])/i,'');
    if(/[\x00-\x1f]/.test(full)||!/^(?:[a-z]:[\\/]|\/(?!\/))/i.test(full))return match;
    const win=/^[a-z]:/i.test(full);
    if(win)full=full.replace(/[\\/]+/g,'\\');
    const key=win?full.toLowerCase():full;
    if(seen.has(key))return '';
    if(exists&&!exists(full))return tag||/^(local-file|tool-file|file):/i.test(href)?'':match;
    seen.add(key);
    const enc=encodeURIComponent(full).replace(/\(/g,'%28').replace(/\)/g,'%29');
    const title=(name||label||full.split(/[\\/]/).pop()).replace(/\]/g,'');
    if(/\.(?:png|jpe?g|gif|webp|bmp|avif)$/i.test(full))return '!['+title+'](local-file://'+enc+')';
    return '[tool-file:'+enc+'|'+title+']';
  });
}
if(typeof module!=='undefined'&&module.exports)module.exports={normalizeLocalCards};

function _markdownFull(text){
  const blocks=[];
  const pushSvgCard=(svgCode)=>{
    const m=String(svgCode||'').match(/<svg[\s\S]*?<\/svg>/i);
    const clean=sanitizeSvgClient(m?m[0]:svgCode).replace(/^<svg\b(?![^>]*\sxmlns\s*=)/i,'<svg xmlns="http://www.w3.org/2000/svg"');
    const b64=btoa(unescape(encodeURIComponent(clean)));
    const i=blocks.length;
    blocks.push(`<div class="svg-card"><div class="svg-canvas"><img alt="SVG" style="max-width:100%;height:auto" src="data:image/svg+xml;base64,${b64}"></div><div class="svg-actions"><button type="button" data-full-svg="${b64}">${esc(t("全屏预览"))}</button><button type="button" data-copy-svg="${b64}">${esc(t("复制 SVG 源码"))}</button><button type="button" data-save-svg="${b64}">${esc(t("保存 .svg"))}</button></div></div>`);
    return `\n\n@@BLOCK${i}@@\n\n`;
  };
  let raw=String(text||'').replace(/```svg\s+([a-zA-Z_:][\s\S]*?>)/gi,'```svg\n<svg $1');
  const emitClosedFence=(lang,code)=>{
    const trimLang=String(lang||'').trim();
    if(/^mermaid$/i.test(trimLang)&&typeof renderMermaidToSvg==='function'){
      const mSvg=renderMermaidToSvg(code);
      if(mSvg)return pushSvgCard(mSvg);
    }
    const isHtmlApp=/<!doctype\s+html|<html[\s>]|<head[\s>]|<body[\s>]|<script[\s>]|<canvas[\s>]|<style[\s>]/i.test(code);
    const svgRoot=/^\s*(?:<\?xml[^>]*>\s*)?<svg[\s>]/i.test(code);
    if((/^(svg|xml|html)?$/i.test(trimLang))&&/<svg[\s>][\s\S]*?<\/svg>/i.test(code)&&(svgRoot||!isHtmlApp)){
      return pushSvgCard(code);
    }
    const i=blocks.length;
    if(/^html-preview$/i.test(trimLang)||(/^html$/i.test(trimLang)&&isHtmlApp)){
      const htmlSrc=code.trim();
      const b64=btoa(unescape(encodeURIComponent(htmlSrc)));
      const titleMatch=htmlSrc.match(/<title[^>]*>([^<]{1,40})<\/title>/i);
      const cardTitle=titleMatch?titleMatch[1].trim():t('交互预览');
      blocks.push(`<div class="html-artifact-card" data-html-b64="${b64}"><div class="html-artifact-bar"><span class="html-artifact-title">${esc(cardTitle)}</span><div class="html-artifact-tabs"><button type="button" class="is-active" data-html-mode="preview">${esc(t("预览"))}</button><button type="button" data-html-mode="code">${esc(t("代码"))}</button></div><div class="html-artifact-ops"><button type="button" data-html-full="${b64}">${esc(t("全屏"))}</button><button type="button" data-html-save="${b64}">${esc(t("导出 .html"))}</button></div></div><div class="html-artifact-body"><iframe class="html-artifact-frame" sandbox="allow-scripts allow-downloads" srcdoc="${esc(prepareHtmlPreviewSrcdoc(htmlSrc))}"></iframe><pre class="html-artifact-code" hidden><code>${esc(htmlSrc)}</code></pre></div></div>`);
    }else{
      blocks.push(`<div class="code-block"><div class="code-block-bar"><span>${esc(trimLang||"code")}</span><button type="button" class="code-copy-btn">${esc(t("复制"))}</button></div><pre><code>${esc(code.trimEnd())}</code></pre></div>`);
    }
    return `\n\n@@BLOCK${i}@@\n\n`;
  };
  const emitOpenFence=(lang,partial)=>{
    const trimLang=String(lang||'').trim();
    const isLiveHtml=/^(?:html|html-preview)$/i.test(trimLang);
    const isLiveSvg=/^svg$/i.test(trimLang);
    if(isLiveHtml||isLiveSvg){
      const i=blocks.length;
      const tm=partial.match(/<title[^>]*>([^<]{1,40})<\/title>/i);
      const cardTitle=tm?tm[1].trim():(isLiveSvg?t('矢量画布'):t('交互画布'));
      const b64=btoa(unescape(encodeURIComponent(partial)));
      const hasBody=isLiveSvg?/<(?:circle|rect|path|ellipse|polygon|polyline|line|text|g)\b/i.test(partial):/<(?:body|svg|canvas|div|h1|main|section)\b/i.test(partial);
      blocks.push(`<div class="html-artifact-card is-live-drawing" data-live-kind="${isLiveSvg?'svg':'html'}" data-live-len="${partial.length}" data-live-b64="${b64}"><div class="html-artifact-bar"><span class="html-artifact-title"><span class="live-dot"></span>${esc(cardTitle)} · <span class="live-meta">${esc(tr(`实时绘制中（${partial.length} 字）`,`Drawing live (${partial.length} chars)`))}</span></span><div class="html-artifact-tabs"><button type="button" data-html-mode="preview" class="is-active">${esc(t("画布"))}</button><button type="button" data-html-mode="code">${esc(t("代码"))}</button></div></div><div class="live-stage" data-has-body="${hasBody?'1':'0'}"><div class="live-canvas-placeholder"><span class="live-dot"></span><span>${esc(t("正在构筑画布与动效，马上呈现…"))}</span></div><iframe class="html-artifact-frame" sandbox="allow-scripts" hidden></iframe><div class="svg-canvas" hidden></div></div><pre class="html-artifact-code" hidden><code>${esc(partial)}</code></pre></div>`);
      return `\n\n@@BLOCK${i}@@\n\n`;
    }
    const i=blocks.length;
    blocks.push(`<div class="code-block is-streaming"><div class="code-block-bar"><span>${esc((trimLang||'code')+tr(' · 生成中…',' · Generating…'))}</span></div><pre><code>${esc(partial)}</code></pre></div>`);
    return `\n\n@@BLOCK${i}@@\n\n`;
  };
  {
    const lines=raw.replace(/\r\n?/g,'\n').split('\n');
    const out=[];
    let inFence=false,fenceChar='',fenceLen=0,fenceLang='',fenceLines=[];
    for(const line of lines){
      if(!inFence){
        const om=line.match(/^[ \t]{0,3}(`{3,}|~{3,})([^\n]*)$/);
        if(om&&!(om[1][0]==='`'&&om[2].includes('`'))){
          inFence=true;fenceChar=om[1][0];fenceLen=om[1].length;fenceLang=om[2];fenceLines=[];
          continue;
        }
        out.push(line);
      }else{
        const cm=line.match(/^[ \t]{0,3}(`{3,}|~{3,})[ \t]*$/);
        if(cm&&cm[1][0]===fenceChar&&cm[1].length>=fenceLen){
          out.push(emitClosedFence(fenceLang,fenceLines.join('\n')));
          inFence=false;fenceChar='';fenceLen=0;fenceLang='';fenceLines=[];
        }else{
          fenceLines.push(line);
        }
      }
    }
    if(inFence&&fenceLines.length)out.push(emitOpenFence(fenceLang,fenceLines.join('\n')));
    else if(inFence)out.push(emitOpenFence(fenceLang,''));
    raw=out.join('\n');
  }
  raw=raw.replace(/(?:<div[^>]*>\s*)?(<svg[\s>][\s\S]*?<\/svg>)(?:\s*<\/div>)?/gi,(_,svg)=>pushSvgCard(svg));
  if(/```svg\s*\n<svg[\s>]/i.test(raw)&&!/<\/svg>/i.test(raw)){
    raw=raw.replace(/```svg\s*\n(<svg[\s>][\s\S]*)$/i,(m,partial)=>{
      if(!/<(?:circle|rect|path|ellipse|polygon|polyline|line|text)\b/i.test(partial))return m;
      return pushSvgCard(partial+'</svg>');
    });
  }
  raw=normalizeLocalCards(raw);
  const shownFiles=new Set();
  const pushFileCard=(full,name)=>{
    const i=blocks.length,cleanPath=String(full||'').replace(/^file:\/\/\/*/i,'');
    const fileKey=/^[a-z]:[\\/]/i.test(cleanPath)?cleanPath.replace(/\\/g,'/').toLowerCase():cleanPath;
    if(shownFiles.has(fileKey))return '';
    shownFiles.add(fileKey);
    const label=String(name||cleanPath.split(/[\\/]/).pop()||t('生成文件')).replace(/\\_/g,'_').trim();
    const audioMatch=(label.match(/\.(wav|mp3|ogg|m4a|flac)$/i)||cleanPath.trim().match(/\.(wav|mp3|ogg|m4a|flac)$/i));
    if(audioMatch){
      const audioSrc='file:///'+cleanPath.replace(/\\/g,'/').replace(/^\/+/,'');
      const ext=audioMatch[1].toUpperCase();
      blocks.push(`<div class="tool-audio-card"><div class="tool-audio-head"><span class="tool-file-name">${esc(label)}</span><span class="model-badge">${esc(ext)}</span></div><audio class="tool-audio-player" controls preload="metadata" src="${esc(audioSrc)}"></audio><div class="tool-file-actions"><button type="button" data-save-file="${esc(cleanPath)}">${esc(t("另存为"))}</button><button type="button" data-open-folder="${esc(cleanPath)}">${esc(t("所在文件夹"))}</button></div></div>`);
      return `\n\n@@BLOCK${i}@@\n\n`;
    }
    const prevRe=/\.(glb|obj|pptx|docx|xlsx|pdf|csv|tsv|md|txt|json|py|js|ts|css|xml|log)$/i;
    const prevMatch=(label.match(prevRe)||cleanPath.trim().match(prevRe));
    const canPrev=!!prevMatch;
    const prevLabel=prevMatch?(prevMatch[1].toLowerCase()==='pptx'?t('预览 PPT'):(prevMatch[1].toLowerCase()==='docx'?t('预览 Word'):(prevMatch[1].toLowerCase()==='xlsx'?t('预览表格'):t('预览')))):t('预览');
    blocks.push(`<div class="tool-file-card"><span class="tool-file-name">${esc(label)}</span><div class="tool-file-actions">${canPrev?`<button type="button" class="primary-mini" data-preview-file="${esc(cleanPath)}" data-preview-name="${esc(label)}">${prevLabel}</button>`:""}${/\.(glb|obj)$/i.test(cleanPath)?'':`<button type="button" class="${canPrev?"":"primary-mini"}" data-open-file="${esc(cleanPath)}">${esc(t("打开文件"))}</button>`}<button type="button" data-save-file="${esc(cleanPath)}">${esc(t("另存为"))}</button><button type="button" data-open-folder="${esc(cleanPath)}">${esc(t("所在文件夹"))}</button></div></div>`);
    return `\n\n@@BLOCK${i}@@\n\n`;
  };
  raw=raw.replace(/!\[([^\]]*)\]\((?:local-file:\/\/|file:\/\/\/)([^)]+)\)/g,(_,alt,enc)=>{
    const i=blocks.length;let full=enc;try{full=decodeURIComponent(enc);}catch{}
    const src='file:///'+full.replace(/\\/g,'/').replace(/^\/+/,'').split('/').map((s,i)=>!i&&/^[a-z]:$/i.test(s)?s:encodeURIComponent(s)).join('/');
    blocks.push(`<div class="tool-image-card"><img src="${esc(src)}" alt="${esc(alt||t("生成图片"))}" data-preview-local="${esc(full)}"><div class="tool-file-actions">${/(?:^|[\\/])gemini_[\da-f-]+\.png$/i.test(full)?'<span>Gemini Web</span>':`<button type="button" data-image-meta="${esc(full)}">${esc(t("生成参数"))}</button>`}${/(?:^|[\\/])sd_[^\\/]+\.png$/i.test(full)?`<button type="button" data-refine-image="${esc(full)}">${esc(t("高清精修"))}</button>`:''}<button type="button" data-save-file="${esc(full)}">${esc(t("另存为"))}</button><button type="button" data-open-folder="${esc(full)}">${esc(t("打开所在文件夹"))}</button></div></div>`);
    return `\n\n@@BLOCK${i}@@\n\n`;
  });
  raw=raw.replace(/\[tool-file:([^|\]]+)\|([^\]]+)\]/g,(_,enc,name)=>{
    let full=enc;try{full=decodeURIComponent(enc);}catch{}
    return pushFileCard(full,name);
  });
  raw=raw.replace(/\[([^\]]+)\]\((?:tool-file:|local-file:\/\/|file:\/\/\/)([^)\s]+)\)/g,(_,label,enc)=>{
    let full=enc;try{full=decodeURIComponent(enc);}catch{}
    return pushFileCard(full,label.replace(/^点击下载[:：]?\s*/,''));
  });
  const inlineMaths=[];
  raw=raw.replace(/\$\$([\s\S]+?)\$\$|\\\[([\s\S]+?)\\\]/g,(_,a,b)=>{
    const i=blocks.length;
    blocks.push(renderTexToMathML(a!==undefined?a:b,true));
    return `\n\n@@BLOCK${i}@@\n\n`;
  });
  raw=raw.replace(/\\\(([^\n]+?)\\\)|(?<!\\)\$(?!\s)([^$\n]+?)(?<!\s)(?<!\\)\$/g,(m,a,b)=>{
    const tex=(a!==undefined?a:b)||'';
    if(a===undefined&&/^\d+(?:[.,]\d+)?$/.test(tex.trim()))return m;
    const i=inlineMaths.length;
    inlineMaths.push(renderTexToMathML(tex,false));
    return `@@IMATH${i}@@`;
  });
  const inlineMd=s=>s
    .replace(/\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)/g,'<a href="$2" target="_blank" rel="noopener noreferrer">$1</a>')
    .replace(/\*\*([^*]+)\*\*/g,'<strong>$1</strong>')
    .replace(/(^|[^\w*])\*([^\s*][^*\n]*?[^\s*]|[^\s*])\*(?!\w)/g,'$1<em>$2</em>')
    .replace(/`([^`\n]+)`/g,'<code>$1</code>');
  const splitRow=line=>line.trim().replace(/^\|/,'').replace(/\|$/,'').split('|').map(c=>inlineMd(c.trim()));
  const isSepRow=line=>/^\|?\s*:?-{3,}:?\s*(\|\s*:?-{3,}:?\s*)+\|?$/.test(line.trim());
  const renderBlock=chunk=>{
    const trimmed=chunk.trim();
    if(!trimmed)return '';
    if(/^@@BLOCK\d+@@$/.test(trimmed))return blocks[+trimmed.match(/\d+/)[0]];
    const lines=trimmed.split('\n');
    if(lines.length>=2&&lines[0].includes('|')&&isSepRow(lines[1])){
      const heads=splitRow(lines[0]);
      const bodyRows=lines.slice(2).filter(l=>l.includes('|')).map(splitRow);
      const thead='<thead><tr>'+heads.map(h=>`<th>${h}</th>`).join('')+'</tr></thead>';
      const tbody=bodyRows.length?'<tbody>'+bodyRows.map(r=>'<tr>'+heads.map((_,ci)=>`<td>${r[ci]??''}</td>`).join('')+'</tr>').join('')+'</tbody>':'';
      return `<div class="md-table-wrap"><table class="md-table">${thead}${tbody}</table></div>`;
    }
    const out=[];let i=0;
    while(i<lines.length){
      const l=lines[i];
      if(/^\s*$/.test(l)){i++;continue;}
      if(/^@@BLOCK\d+@@$/.test(l.trim())){out.push(blocks[+l.trim().match(/\d+/)[0]]);i++;continue;}
      if(i+1<lines.length&&l.includes('|')&&isSepRow(lines[i+1])){
        const heads=splitRow(l);const bodyRows=[];i+=2;
        while(i<lines.length&&lines[i].includes('|')&&!/^\s*$/.test(lines[i])){bodyRows.push(splitRow(lines[i]));i++;}
        const thead='<thead><tr>'+heads.map(h=>`<th>${h}</th>`).join('')+'</tr></thead>';
        const tbody=bodyRows.length?'<tbody>'+bodyRows.map(r=>'<tr>'+heads.map((_,ci)=>`<td>${r[ci]??''}</td>`).join('')+'</tr>').join('')+'</tbody>':'';
        out.push(`<div class="md-table-wrap"><table class="md-table">${thead}${tbody}</table></div>`);
        continue;
      }
      const hm=l.match(/^(#{1,4})\s+(.+)$/);
      if(hm){const lvl=hm[1].length;out.push(`<h${lvl}>${inlineMd(hm[2])}</h${lvl}>`);i++;continue;}
      if(/^\s*(?:---+|\*\*\*+|___+)\s*$/.test(l)){out.push('<hr>');i++;continue;}
      if(/^&gt;\s?/.test(l)){
        const q=[];while(i<lines.length&&/^&gt;\s?/.test(lines[i])){q.push(inlineMd(lines[i].replace(/^&gt;\s?/,'')));i++;}
        out.push(`<blockquote>${q.join('<br>')}</blockquote>`);continue;
      }
      if(/^\s*[-*+]\s+/.test(l)){
        const items=[];while(i<lines.length&&/^\s*[-*+]\s+/.test(lines[i])){items.push(`<li>${inlineMd(lines[i].replace(/^\s*[-*+]\s+/,''))}</li>`);i++;}
        out.push(`<ul>${items.join('')}</ul>`);continue;
      }
      if(/^\s*\d+\.\s+/.test(l)){
        const items=[];while(i<lines.length&&/^\s*\d+\.\s+/.test(lines[i])){items.push(`<li>${inlineMd(lines[i].replace(/^\s*\d+\.\s+/,''))}</li>`);i++;}
        out.push(`<ol>${items.join('')}</ol>`);continue;
      }
      const para=[];
      while(i<lines.length&&!/^\s*$/.test(lines[i])&&!/^@@BLOCK\d+@@$/.test(lines[i].trim())&&!/^#{1,4}\s+/.test(lines[i])&&!/^&gt;\s?/.test(lines[i])&&!/^\s*(?:[-*+]|\d+\.)\s+/.test(lines[i])&&!(i+1<lines.length&&lines[i].includes('|')&&isSepRow(lines[i+1]))){
        para.push(inlineMd(lines[i]));i++;
      }
      if(para.length)out.push(`<p>${para.join('<br>')}</p>`);
    }
    return out.join('');
  };
  const html=esc(raw).split(/\n\n+/).map(renderBlock).join('');
  return html.replace(/@@IMATH(\d+)@@/g,(_,idx)=>inlineMaths[+idx]||'');
}

const _mdLruCache = new Map();
let _mdStreamPrevRaw = '';
let _mdStreamStableLen = 0;
let _mdStreamStableHtml = '';

function _findSafeSplitPoint(text) {
  // Find the last blank line (\n\n) that is NOT inside an open code fence or $$ math block
  let inFence = false, fenceChar = '', fenceLen = 0, inMath = false;
  let safeIdx = 0;
  let pos = 0;
  const lines = text.split('\n');
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (!inFence && !inMath) {
      const om = line.match(/^[ \t]{0,3}(`{3,}|~{3,})([^\n]*)$/);
      if (om) { inFence = true; fenceChar = om[1][0]; fenceLen = om[1].length; }
      else if (/^\s*\$\$\s*$/.test(line)) { inMath = true; }
      else if (line.trim() === '' && i > 0 && lines[i - 1].trim() !== '') {
        safeIdx = pos + line.length + 1;
      }
    } else if (inFence) {
      const cm = line.match(/^[ \t]{0,3}(`{3,}|~{3,})[ \t]*$/);
      if (cm && cm[1][0] === fenceChar && cm[1].length >= fenceLen) {
        inFence = false; fenceChar = ''; fenceLen = 0;
      }
    } else if (inMath && /^\s*\$\$\s*$/.test(line)) {
      inMath = false;
    }
    pos += line.length + 1;
  }
  return safeIdx;
}

function markdown(text) {
  const raw = normalizeLocalCards(text);
  if (!raw) return '';
  const langKey = (typeof getLang === 'function' ? getLang() : 'zh-CN') + '\0' + raw;
  const hit = _mdLruCache.get(langKey);
  if (hit !== undefined) return hit;

  let result;
  if (raw.length > 2400 && _mdStreamPrevRaw && raw.startsWith(_mdStreamPrevRaw.slice(0, _mdStreamStableLen)) && _mdStreamStableLen > 0) {
    const tail = raw.slice(_mdStreamStableLen);
    const tailSafe = _findSafeSplitPoint(tail);
    if (tailSafe > 400) {
      _mdStreamStableHtml += _markdownFull(tail.slice(0, tailSafe));
      _mdStreamStableLen += tailSafe;
      result = _mdStreamStableHtml + _markdownFull(raw.slice(_mdStreamStableLen));
    } else {
      result = _mdStreamStableHtml + _markdownFull(tail);
    }
    _mdStreamPrevRaw = raw;
  } else {
    if (raw.length > 2400) {
      const sp = _findSafeSplitPoint(raw);
      if (sp > 400 && sp < raw.length) {
        _mdStreamStableHtml = _markdownFull(raw.slice(0, sp));
        _mdStreamStableLen = sp;
        _mdStreamPrevRaw = raw;
        result = _mdStreamStableHtml + _markdownFull(raw.slice(sp));
      } else {
        result = _markdownFull(raw);
      }
    } else {
      result = _markdownFull(raw);
    }
  }

  if (_mdLruCache.size >= 64) {
    const oldest = _mdLruCache.keys().next().value;
    _mdLruCache.delete(oldest);
  }
  _mdLruCache.set(langKey, result);
  return result;
}
