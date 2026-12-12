const fs = require('node:fs');
const path = require('node:path');
const { spawn } = require('node:child_process');

const EMB_PORT = 1235;
const RERANK_PORT = 1236;
const IDLE_MS = 5 * 60 * 1000;
const KB_EXTS = new Set(['.md', '.txt', '.py', '.js', '.cjs', '.mjs', '.ts', '.tsx', '.jsx', '.json', '.csv', '.html', '.css', '.yml', '.yaml', '.ini', '.toml', '.sql']);
const IGNORE_DIRS = new Set(['node_modules', '.git', '.venv', 'venv', '__pycache__', 'dist', 'build', '.next', '.cache', 'tmp', 'temp']);

let embProc = null;
let embModelPath = '';
let embReadyPromise = null;
// A caller may stop waiting without cancelling another caller's server startup.
function waitReady(ready,signal){
  if(!signal)return ready;
  if(signal.aborted)return Promise.resolve(null);
  return new Promise((resolve,reject)=>{
    const abort=()=>resolve(null);
    signal.addEventListener('abort',abort,{once:true});
    ready.then(resolve,reject).finally(()=>signal.removeEventListener('abort',abort));
  });
}
let embIdleTimer = null;
let rerankProc = null;
let rerankModelPath = '';
let rerankReadyPromise = null;
let rerankIdleTimer = null;

function findLlamaServer(root) {
  if (!root) return '';
  const candidates = [
    path.join(root, 'apps', 'llama', 'llama-server.exe'),
    path.join(root, 'apps', 'llama', 'llama-server')
  ];
  return candidates.find(p => fs.existsSync(p)) || '';
}

function findEmbeddingModel(root) {
  if (!root) return '';
  const dirs = [
    path.join(root, 'models', 'embedding'),
    path.join(root, 'models', 'embeddings')
  ];
  for (const dir of dirs) {
    if (!fs.existsSync(dir)) continue;
    const files = fs.readdirSync(dir).filter(f => /\.gguf$/i.test(f));
    if (files.length) {
      const embScore = n => /embeddinggemma[-_]?2/i.test(n) ? 3 : /embeddinggemma/i.test(n) ? 2 : /qwen3.*embed|bge-m3/i.test(n) ? 1 : 0;
      files.sort((a, b) => embScore(b) - embScore(a));
      return path.join(dir, files[0]);
    }
  }
  return '';
}

function findRerankerModel(root) {
  if (!root) return '';
  const dirs = [
    path.join(root, 'models', 'reranker'),
    path.join(root, 'models', 'rerank')
  ];
  for (const dir of dirs) {
    if (!fs.existsSync(dir)) continue;
    const files = fs.readdirSync(dir).filter(f => /\.gguf$/i.test(f));
    if (files.length) {
      files.sort((a, b) => Number(/qwen3.*rerank|bge-rerank/i.test(b)) - Number(/qwen3.*rerank|bge-rerank/i.test(a)));
      return path.join(dir, files[0]);
    }
  }
  return '';
}

function stopRerankerServer() {
  if (rerankIdleTimer) { clearTimeout(rerankIdleTimer); rerankIdleTimer = null; }
  rerankReadyPromise = null;
  rerankModelPath = '';
  const p = rerankProc;
  rerankProc = null;
  if (!p) return;
  try {
    if (process.platform === 'win32' && p.pid) {
      spawn('taskkill', ['/pid', String(p.pid), '/T', '/F'], { windowsHide: true });
    } else {
      p.kill('SIGTERM');
    }
  } catch {}
}

function touchRerankTimer() {
  if (rerankIdleTimer) clearTimeout(rerankIdleTimer);
  rerankIdleTimer = setTimeout(() => stopRerankerServer(), IDLE_MS); rerankIdleTimer.unref?.();
  if (typeof rerankIdleTimer.unref === 'function') rerankIdleTimer.unref();
}

async function ensureRerankerServer(root, signal) {
  const bin = findLlamaServer(root);
  const model = findRerankerModel(root);
  if (!bin || !model) return null;
  if (rerankProc && rerankModelPath === model && rerankReadyPromise) {
    touchRerankTimer();
    return waitReady(rerankReadyPromise,signal);
  }
  if (rerankProc && rerankModelPath !== model) stopRerankerServer();
  rerankModelPath = model;
  const args = [
    '-m', model,
    '--reranking',
    '--pooling', 'rank',
    '-ngl', '0',
    '-t', '4',
    '-c', '2048',
    '-ub', '512',
    '--host', '127.0.0.1',
    '--port', String(RERANK_PORT)
  ];
  rerankReadyPromise = (async () => {
    const child = spawn(bin, args, { cwd: path.dirname(bin), windowsHide: true, stdio: 'ignore' });
    rerankProc = child;
    child.once('error',()=>{ if (rerankProc===child) stopRerankerServer(); });
    child.on('exit', () => {
      if (rerankProc === child) { rerankProc = null; rerankReadyPromise = null; }
    });
    const deadline = Date.now() + 25000;
    while (Date.now() < deadline) {
      if (rerankProc !== child) return null;
      try {
        const r = await fetch(`http://127.0.0.1:${RERANK_PORT}/health`, { signal: AbortSignal.timeout(1200) });
        if (r.ok) { touchRerankTimer(); return `http://127.0.0.1:${RERANK_PORT}`; }
      } catch {}
      await new Promise(res => setTimeout(res, 350));
    }
    if(rerankProc===child)stopRerankerServer();
    return null;
  })().catch(()=>null);
  return waitReady(rerankReadyPromise,signal);
}

async function rerankTexts(root, query, docs, { topN = 5, signal } = {}) {
  if (!root || !query || !Array.isArray(docs) || docs.length <= 1) return null;
  const baseUrl = await ensureRerankerServer(root, signal);
  if (!baseUrl) return null;
  touchRerankTimer();
  try {
    const r = await fetch(`${baseUrl}/v1/rerank`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        model: 'local-reranker',
        query: String(query).slice(0, 600),
        documents: docs.map(d => String(d || '').slice(0, 1400)),
        top_n: Math.max(1, Math.min(docs.length, topN))
      }),
      signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(25000)]) : AbortSignal.timeout(25000)
    });
    if (!r.ok) return null;
    const data = await r.json();
    const results = Array.isArray(data?.results) ? data.results : null;
    if (!results || !results.length) return null;
    return results.map(x => ({ index: Number(x.index), score: Number(x.relevance_score ?? x.score ?? 0) }))
      .filter(x => Number.isInteger(x.index) && x.index >= 0 && x.index < docs.length)
      .sort((a, b) => b.score - a.score);
  } catch {
    return null;
  }
}

function stopEmbeddingServer() {
  if (embIdleTimer) { clearTimeout(embIdleTimer); embIdleTimer = null; }
  embReadyPromise = null;
  embModelPath = '';
  const p = embProc;
  embProc = null;
  if (!p) return;
  try {
    if (process.platform === 'win32' && p.pid) {
      spawn('taskkill', ['/pid', String(p.pid), '/T', '/F'], { windowsHide: true });
    } else {
      p.kill('SIGTERM');
    }
  } catch {}
}

function touchIdleTimer() {
  if (embIdleTimer) clearTimeout(embIdleTimer);
  embIdleTimer = setTimeout(() => stopEmbeddingServer(), IDLE_MS); embIdleTimer.unref?.();
  if (typeof embIdleTimer.unref === 'function') embIdleTimer.unref();
}

async function ensureEmbeddingServer(root, signal) {
  const bin = findLlamaServer(root);
  const model = findEmbeddingModel(root);
  if (!bin || !model) return null;

  if (embProc && embModelPath === model && embReadyPromise) {
    touchIdleTimer();
    return waitReady(embReadyPromise,signal);
  }
  if (embProc && embModelPath !== model) stopEmbeddingServer();

  embModelPath = model;
  const isEmbGemma2 = /embeddinggemma[-_]?2/i.test(path.basename(model));
  const args = [
    '-m', model,
    '--embedding',
    '--pooling', 'mean',
    '-ngl', '0',
    '-t', '4',
    '-c', isEmbGemma2 ? '4096' : '2048',
    ...(isEmbGemma2 ? ['-b', '2048', '-ub', '2048'] : ['-ub', '512']),
    '--host', '127.0.0.1',
    '--port', String(EMB_PORT)
  ];

  embReadyPromise = (async () => {
    const child = spawn(bin, args, { cwd: path.dirname(bin), windowsHide: true, stdio: 'ignore' });
    embProc = child;
    child.once('error',()=>{ if (embProc===child) stopEmbeddingServer(); });
    child.on('exit', () => {
      if (embProc === child) {
        embProc = null;
        embReadyPromise = null;
      }
    });
    const deadline = Date.now() + 25000;
    while (Date.now() < deadline) {
      if (embProc !== child) return null;
      try {
        const r = await fetch(`http://127.0.0.1:${EMB_PORT}/health`, { signal: AbortSignal.timeout(1200) });
        if (r.ok) {
          touchIdleTimer();
          return `http://127.0.0.1:${EMB_PORT}`;
        }
      } catch {}
      await new Promise(res => setTimeout(res, 350));
    }
    if(embProc===child)stopEmbeddingServer();
    return null;
  })().catch(()=>null);

  return waitReady(embReadyPromise,signal);
}

async function embedTexts(root, texts, signal, { role = '' } = {}) {
  if (!Array.isArray(texts) || !texts.length) return null;
  const baseUrl = await ensureEmbeddingServer(root, signal);
  if (!baseUrl) return null;
  touchIdleTimer();
  const isEmbGemma2 = /embeddinggemma[-_]?2/i.test(path.basename(embModelPath || ''));
  const formatItem = (t, idx) => {
    const raw = String(t || '').slice(0, isEmbGemma2 ? 2800 : 1500);
    if (!isEmbGemma2) return raw;
    if (role === 'query' || (role === 'query+docs' && idx === 0)) return 'task: search result | query: ' + raw;
    if (role === 'doc' || (role === 'query+docs' && idx > 0)) return 'title: none | text: ' + raw;
    return raw;
  };
  const out = [];
  const batchSize = 16;
  for (let i = 0; i < texts.length; i += batchSize) {
    signal?.throwIfAborted();
    const batch = texts.slice(i, i + batchSize).map((t, j) => formatItem(t, i + j));
    try {
      const r = await fetch(`${baseUrl}/v1/embeddings`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ model: 'local-embedding', input: batch }),
        signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(20000)]) : AbortSignal.timeout(20000)
      });
      if (!r.ok) return null;
      const data = await r.json();
      const sorted = (data?.data || []).sort((a, b) => (a.index || 0) - (b.index || 0));
      if (sorted.length !== batch.length) return null;
      for (const item of sorted) {
        if (!Array.isArray(item.embedding)) return null;
        out.push(Float32Array.from(item.embedding));
      }
    } catch {
      return null;
    }
  }
  return out;
}

function cosineSim(a, b) {
  if (!a || !b || a.length !== b.length) return 0;
  let dot = 0, na = 0, nb = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i];
    na += a[i] * a[i];
    nb += b[i] * b[i];
  }
  const denom = Math.sqrt(na) * Math.sqrt(nb);
  return denom > 0 ? dot / denom : 0;
}

function tokenize(text) {
  const s = String(text || '').toLowerCase();
  const tokens = [];
  const en = s.match(/[a-z0-9_]{2,}/g) || [];
  for (const w of en) tokens.push(w);
  const zhRuns = s.match(/[\u4e00-\u9fff]{2,}/g) || [];
  for (const run of zhRuns) {
    if (run.length <= 4) tokens.push(run);
    for (let i = 0; i < run.length - 1; i++) tokens.push(run.slice(i, i + 2));
  }
  return tokens;
}

function scoreBm25(query, chunks) {
  const qTokens = [...new Set(tokenize(query))];
  if (!qTokens.length || !chunks.length) return chunks.map(() => 0);
  const docTokens = chunks.map(c => tokenize(c));
  const avgLen = docTokens.reduce((s, d) => s + d.length, 0) / Math.max(1, docTokens.length);
  const df = new Map();
  for (const t of qTokens) {
    let count = 0;
    for (const d of docTokens) if (d.includes(t)) count++;
    df.set(t, count);
  }
  const N = chunks.length;
  const k1 = 1.5, b = 0.75;
  const rawScores = docTokens.map(d => {
    if (!d.length) return 0;
    const tfMap = new Map();
    for (const w of d) tfMap.set(w, (tfMap.get(w) || 0) + 1);
    let score = 0;
    for (const t of qTokens) {
      const tf = tfMap.get(t) || 0;
      if (!tf) continue;
      const idf = Math.log(1 + (N - (df.get(t) || 0) + 0.5) / ((df.get(t) || 0) + 0.5));
      score += idf * ((tf * (k1 + 1)) / (tf + k1 * (1 - b + b * (d.length / Math.max(1, avgLen)))));
    }
    return score;
  });
  const maxS = rawScores.reduce((max,s)=>Math.max(max,s),0);
  return maxS > 0 ? rawScores.map(v => v / maxS) : rawScores;
}

function splitChunks(text, chunkSize = 420, overlap = 60) {
  const raw = String(text || '').replace(/\r\n/g, '\n').trim();
  if (!raw) return [];
  if (raw.length <= chunkSize) return [raw];
  const paras = raw.split(/\n{2,}/).map(p => p.trim()).filter(Boolean);
  const chunks = [];
  let buf = '';
  for (const p of paras) {
    if (p.length > chunkSize * 1.4) {
      if (buf) { chunks.push(buf); buf = ''; }
      let step = Math.max(120, chunkSize - overlap);
      for (let i = 0; i < p.length; i += step) {
        const piece = p.slice(i, i + chunkSize).trim();
        if (piece) chunks.push(piece);
      }
      continue;
    }
    if (buf && buf.length + p.length + 2 > chunkSize) {
      chunks.push(buf);
      const tail = overlap > 0 ? buf.slice(-overlap) : '';
      buf = tail ? `${tail}\n${p}` : p;
    } else {
      buf = buf ? `${buf}\n\n${p}` : p;
    }
  }
  if (buf.trim()) chunks.push(buf.trim());
  return chunks;
}

async function rankChunks(root, query, chunks, { topK = 5, signal } = {}) {
  if (!Array.isArray(chunks) || !chunks.length) return { mode: 'empty', ranked: [] };
  const bm25 = scoreBm25(query, chunks);
  let mode = 'bm25';
  let vecSims = null;

  if (root && query && chunks.length <= 160 && findEmbeddingModel(root)) {
    const vecs = await embedTexts(root, [query, ...chunks], signal, { role: 'query+docs' });
    if (vecs && vecs.length === chunks.length + 1) {
      const qVec = vecs[0];
      vecSims = chunks.map((_, i) => Math.max(0, cosineSim(qVec, vecs[i + 1])));
      mode = 'hybrid-embedding';
    }
  }

  const scored = chunks.map((text, idx) => ({
    idx,
    text,
    score: vecSims ? (0.72 * vecSims[idx] + 0.28 * bm25[idx]) : bm25[idx]
  }));
  scored.sort((a, b) => b.score - a.score || a.idx - b.idx);
  const k = Math.max(1, topK);
  if (root && query && scored.length > 1 && findRerankerModel(root)) {
    const cands = scored.slice(0, Math.min(14, scored.length));
    const rr = await rerankTexts(root, query, cands.map(c => c.text), { topN: k, signal });
    if (rr && rr.length) {
      return {
        mode: mode + '+reranker',
        ranked: rr.map(x => ({ ...cands[x.index], score: x.score }))
      };
    }
  }
  return { mode, ranked: scored.slice(0, k) };
}

async function filterTextByQuery(root, text, query, { maxChars = 2600, chunkSize = 420, overlap = 60, topK = 6, signal } = {}) {
  const clean = String(text || '').trim();
  if (!clean || clean.length <= maxChars || !String(query || '').trim()) {
    return { text: clean.slice(0, maxChars), filtered: false, mode: 'passthrough' };
  }
  const chunks = splitChunks(clean, chunkSize, overlap);
  if (chunks.length <= 2) return { text: clean.slice(0, maxChars), filtered: false, mode: 'passthrough' };
  const { mode, ranked } = await rankChunks(root, query, chunks, { topK, signal });
  const positive = mode.includes('reranker') ? ranked : ranked.filter(r => r.score > 0.01);
  const pool = positive.length ? positive : ranked.slice(0, 2);
  const chosen = [];
  let used = 0;
  for (const item of pool) {
    const cost = item.text.length + 32;
    if (used + cost > maxChars && chosen.length) continue;
    chosen.push(item);
    used += cost;
  }
  chosen.sort((a, b) => a.idx - b.idx);
  const parts = chosen.map(item => `[相关段落 ${item.idx + 1}/${chunks.length}]\n${item.text}`);
  return {
    text: parts.join('\n\n---\n\n'),
    filtered: true,
    mode,
    pickedCount: parts.length,
    totalChunks: chunks.length
  };
}

function parseKbDirs(raw) {
  if (Array.isArray(raw)) return raw.map(s => String(s || '').trim()).filter(Boolean);
  return String(raw || '').split(/[\r\n;；]+/).map(s => s.trim()).filter(Boolean);
}

function collectKbFiles(dirs, maxFiles = 300) {
  const files = [];
  const walk = (dir, depth = 0) => {
    if (depth > 5 || files.length >= maxFiles) return;
    let items;
    try { items = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const item of items) {
      if (files.length >= maxFiles) break;
      if (IGNORE_DIRS.has(item.name)) continue;
      const full = path.join(dir, item.name);
      if (item.isDirectory()) { walk(full, depth + 1); continue; }
      const ext = path.extname(item.name).toLowerCase();
      if (!KB_EXTS.has(ext)) continue;
      try {
        const st = fs.statSync(full);
        if (st.size > 2 * 1024 * 1024 || st.size === 0) continue;
        files.push({ path: full, name: item.name, mtimeMs: st.mtimeMs, size: st.size });
      } catch {}
    }
  };
  for (const d of dirs) {
    if (fs.existsSync(d) && fs.statSync(d).isDirectory()) walk(d, 0);
  }
  return files;
}

async function searchKnowledgeBase(root, rawDirs, query, { queries, topK = 5, signal, onStatus, readonly = false } = {}) {
  const dirs = parseKbDirs(rawDirs);
  if (!dirs.length) throw Error('尚未配置本地知识库目录（可在「设置 → 插件与工具」填写本地参考文件夹路径）');
  const qList = [];
  if (Array.isArray(queries)) for (const x of queries) { const s = String(x || '').trim(); if (s) qList.push(s); }
  const qSingle = String(query || '').trim();
  if (qSingle && !qList.includes(qSingle)) qList.unshift(qSingle);
  const uniqQ = [...new Set(qList)].slice(0, 3);
  if (!uniqQ.length) throw Error('检索关键词不能为空');
  const q = uniqQ.join(' ');

  const files = collectKbFiles(dirs);


  const indexDir = path.join(root, 'data');
  const indexFile = path.join(indexDir, 'kb_index.json');
  let cache = { model: '', files: {} };
  try {
    if (fs.existsSync(indexFile)) cache = JSON.parse(fs.readFileSync(indexFile, 'utf8'));
  } catch { cache = { model: '', files: {} }; }

  const activeModel = findEmbeddingModel(root) ? path.basename(findEmbeddingModel(root)) : '';
  if (cache.model !== activeModel || cache.version!==2) cache = { version:2, model: activeModel, files: {} };

  const alivePaths = new Set(files.map(f => f.path));
  let dirty = false;
  for (const p of Object.keys(cache.files || {})) {
    if (!alivePaths.has(p)) { delete cache.files[p]; dirty = true; }
  }

  const toIndex = [];
  for (const f of files) {
    const prev = cache.files[f.path];
    if (!prev || prev.mtimeMs !== f.mtimeMs || prev.size !== f.size || (activeModel && prev.chunks?.length && prev.vectors?.length!==prev.chunks.length)) toIndex.push(f);
  }

  if (toIndex.length) {
    onStatus?.(`正在增量更新本地知识库索引（${toIndex.length} 个文件）…`);
    for (const f of toIndex) {
      signal?.throwIfAborted();
      let raw = '';
      try { raw = fs.readFileSync(f.path, 'utf8'); } catch { continue; }
      const chunks = splitChunks(raw, 480, 60);
      let vectors = null;
      if (activeModel && chunks.length) {
        const embs = await embedTexts(root, chunks, signal, { role: 'doc' });
        if (embs && embs.length === chunks.length) vectors = embs.map(v => Array.from(v));
      }
      cache.files[f.path] = { name: f.name, mtimeMs: f.mtimeMs, size: f.size, chunks, vectors };
      dirty = true;
    }
  }
  signal?.throwIfAborted();
  if (dirty && !readonly) {
      try {
        fs.mkdirSync(indexDir, { recursive: true });
        fs.writeFileSync(indexFile, JSON.stringify(cache), 'utf8');
      } catch {}
  }

  if (!files.length) return { ok: true, mode: 'empty', query: q, matches: [], hint: '配置的知识库目录中未找到可读文本文件（支持 md/txt/代码/csv/json 等）' };
  const allChunks = [];
  for (const [filePath, entry] of Object.entries(cache.files)) {
    const list = entry.chunks || [];
    for (let i = 0; i < list.length; i++) {
      allChunks.push({
        path: filePath,
        name: entry.name || path.basename(filePath),
        chunkIndex: i + 1,
        totalChunks: list.length,
        text: list[i],
        vec: Array.isArray(entry.vectors?.[i]) ? entry.vectors[i] : null
      });
    }
  }
  if (!allChunks.length) return { ok: true, mode: 'empty', query: q, matches: [] };

  const bm25 = scoreBm25(q, allChunks.map(c => c.text));
  let mode = 'bm25';
  let qVec = null;
  if (activeModel && allChunks.some(c => c.vec)) {
    const emb = await embedTexts(root, [q], signal, { role: 'query' });
    if (emb?.[0]) { qVec = emb[0]; mode = 'hybrid-embedding'; }
  }

  const scored = allChunks.map((c, i) => {
    const vSim = (qVec && c.vec) ? Math.max(0, cosineSim(qVec, c.vec)) : 0;
    const score = qVec && c.vec ? (0.72 * vSim + 0.28 * bm25[i]) : bm25[i];
    return { ...c, score };
  });
  scored.sort((a, b) => b.score - a.score);
  const wantK = Math.max(1, Math.min(8, Number(topK) || 5));
  let top = scored.slice(0, Math.min(14, scored.length)).filter(x => x.score > 0.01);
  if (top.length > 1 && findRerankerModel(root)) {
    const rr = await rerankTexts(root, q, top.map(x => x.text), { topN: wantK, signal });
    if (rr && rr.length) {
      top = rr.map(x => ({ ...top[x.index], score: x.score }));
      mode += '+reranker';
    } else {
      top = top.slice(0, wantK);
    }
  } else {
    top = top.slice(0, wantK);
  }
  return {
    ok: true,
    mode,
    queries: uniqQ,
    indexedFiles: files.length,
    matches: top.map(x => ({
      file: x.name,
      path: x.path,
      chunk: `${x.chunkIndex}/${x.totalChunks}`,
      score: Number(x.score.toFixed(3)),
      content: x.text
    })),
    next_step: '若召回片段仍不完整或还有其他角度未查明，请换更精准的关键词再次调用 search_kb。'
  };
}

function dispose() {
  try { stopEmbeddingServer(); } catch {}
  try { stopRerankerServer(); } catch {}
}

module.exports = {
  dispose,
  findEmbeddingModel,
  findRerankerModel,
  stopEmbeddingServer,
  stopRerankerServer,
  splitChunks,
  scoreBm25,
  rankChunks,
  filterTextByQuery,
  parseKbDirs,
  searchKnowledgeBase
};
