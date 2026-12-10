const fs = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');

const LEWDNESS_TIERS = Array.from({length:6},(_,value)=>({value,label:' · ',rule:''}));
function describeLewdness(val) {
  const tier = Math.max(0, Math.min(5, Math.round(Number(val) || 0)));
  return LEWDNESS_TIERS[tier];
}

function isPngBuffer(buf) {
  return Buffer.isBuffer(buf) && buf.length >= 8 &&
    buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4E && buf[3] === 0x47 &&
    buf[4] === 0x0D && buf[5] === 0x0A && buf[6] === 0x1A && buf[7] === 0x0A;
}

function parsePngTextChunks(buf) {
  const chunks = {};
  if (!isPngBuffer(buf)) return chunks;
  let offset = 8;
  while (offset + 8 <= buf.length) {
    const len = buf.readUInt32BE(offset);
    const type = buf.subarray(offset + 4, offset + 8).toString('ascii');
    const dataStart = offset + 8;
    const dataEnd = dataStart + len;
    if (dataEnd + 4 > buf.length) break;
    if (type === 'tEXt') {
      const body = buf.subarray(dataStart, dataEnd);
      const sep = body.indexOf(0);
      if (sep > 0) {
        const key = body.subarray(0, sep).toString('latin1').toLowerCase();
        const val = body.subarray(sep + 1).toString('latin1');
        chunks[key] = val;
      }
    } else if (type === 'IEND') break;
    offset = dataEnd + 4;
  }
  return chunks;
}

function normalizeCardObject(raw) {
  const root = (raw && typeof raw === 'object') ? raw : {};
  const d = (root.data && typeof root.data === 'object') ? root.data : root;
  const name = String(d.name || '').trim();
  if (!name) throw Error('角色卡缺少角色名称（name）');
  const tags = Array.isArray(d.tags) ? d.tags.map(t => String(t || '').trim()).filter(Boolean) : [];
  return {
    spec: String(root.spec || 'chara_card_v2'),
    name,
    description: String(d.description || '').trim(),
    personality: String(d.personality || '').trim(),
    first_mes: String(d.first_mes || '').trim(),
    system_prompt: String(d.system_prompt || '').trim(),
    tags
  };
}

function parseCharacterCard(input, filename = '') {
  const buf = Buffer.isBuffer(input) ? input : Buffer.from(String(input || ''), 'utf8');
  let jsonObj = null;
  let isPng = false;
  if (isPngBuffer(buf)) {
    isPng = true;
    const chunks = parsePngTextChunks(buf);
    const b64 = chunks.ccv3 || chunks.chara;
    if (!b64) throw Error(`PNG 图片${filename ? `（${filename}）` : ''}中未检测到 SillyTavern 角色卡元数据（chara / ccv3）`);
    try {
      jsonObj = JSON.parse(Buffer.from(b64, 'base64').toString('utf8'));
    } catch {
      throw Error('PNG 中的角色卡数据解码失败，可能文件已被重新压缩保存');
    }
  } else {
    try {
      jsonObj = JSON.parse(buf.toString('utf8'));
    } catch {
      throw Error('仅支持标准 SillyTavern V2/V3 角色卡（含 chara/ccv3 元数据的 .png 或 .json 文件）');
    }
  }
  return { card: normalizeCardObject(jsonObj), avatarBuffer: isPng ? buf : null };
}

function applyCardMacros(text, charName, userName) {
  return String(text || '')
    .replace(/\{\{char\}\}/gi, charName || '角色')
    .replace(/\{\{user\}\}/gi, userName || '你');
}

function buildRoleplaySystem({ card, userName = '', lewdness = 2, customPreset = '' } = {}) {
  if (!card) return '';
  const charName = card.name || '角色';
  const uName = String(userName || '').trim() || '你';
  const lw = describeLewdness(lewdness);
  const m = t => applyCardMacros(t, charName, uName).replace(/\{\{(?:tension|lewdness)\}\}/gi, String(lw.value));
  const presetText = String(customPreset || '').trim();

  const parts = [
    presetText
      ? m(presetText)
      : `扮演「${charName}」，完全把自己当成「${charName}」与用户对话，可称呼用户为「${uName}」。`
  ];
  if (card.system_prompt) parts.push(m(card.system_prompt).slice(0, 800));
  const traitBlock = [
    card.personality ? `性格：${m(card.personality)}` : '',
    lw.rule ? m(lw.rule) : ''
  ].filter(Boolean).join('\n');
  if (traitBlock) parts.push(traitBlock);
  if (card.description) parts.push(`设定：${m(card.description).slice(0, 1200)}`);
  if (card.first_mes) parts.push(`语气参考：${m(card.first_mes).slice(0, 400)}`);
  parts.push('保持角色口吻作为ai助手');
  return parts.join('\n\n');
}

class RoleplayStore {
  constructor(root) {
    this.root = root;
    this.dir = path.join(root, 'data', 'roleplay');
    this.avatarsDir = path.join(this.dir, 'avatars');
    this.cardsFile = path.join(this.dir, 'cards.json');
    this.projectsFile = path.join(this.dir, 'projects.json');
  }
  ensure() { fs.mkdirSync(this.avatarsDir, { recursive: true }); }
  readJson(file, fallback) {
    try { if (fs.existsSync(file)) return JSON.parse(fs.readFileSync(file, 'utf8')); } catch {}
    return fallback;
  }
  writeJson(file, data) {
    this.ensure();
    fs.writeFileSync(file, JSON.stringify(data, null, 2), 'utf8');
  }
  listCards() {
    const list = this.readJson(this.cardsFile, []);
    return Array.isArray(list) ? list : [];
  }
  getCard(id) {
    return this.listCards().find(c => c.id === id) || null;
  }
  importCard({ filename, base64, text } = {}) {
    this.ensure();
    const buf = base64 ? Buffer.from(String(base64), 'base64') : Buffer.from(String(text || ''), 'utf8');
    const { card, avatarBuffer } = parseCharacterCard(buf, filename);
    const id = randomUUID().slice(0, 12);
    let avatarPath = '';
    if (avatarBuffer) {
      avatarPath = path.join(this.avatarsDir, id + '.png');
      fs.writeFileSync(avatarPath, avatarBuffer);
    }
    const item = { id, ...card, avatarPath, importedAt: Date.now() };
    const list = this.listCards();
    list.unshift(item);
    this.writeJson(this.cardsFile, list);
    return item;
  }
  deleteCard(id) {
    const list = this.listCards();
    const hit = list.find(c => c.id === id);
    if (hit?.avatarPath && fs.existsSync(hit.avatarPath)) { try { fs.unlinkSync(hit.avatarPath); } catch {} }
    this.writeJson(this.cardsFile, list.filter(c => c.id !== id));
    return true;
  }
  projectsMap() {
    const map = this.readJson(this.projectsFile, {});
    return (map && typeof map === 'object' && !Array.isArray(map)) ? map : {};
  }
  getProject(projectId) {
    if (!projectId) return null;
    const cfg = this.projectsMap()[projectId];
    if (!cfg || !cfg.cardId) return null;
    const card = this.getCard(cfg.cardId);
    return card ? { ...cfg, lewdness: Math.max(0, Math.min(5, Math.round(Number(cfg.lewdness ?? 2) || 0))), customPreset: String(cfg.customPreset || ''), projectId, card } : null;
  }
  saveProject(projectId, { cardId = '', userName = '', lewdness = 2, customPreset = '' } = {}) {
    if (!projectId) return null;
    const map = this.projectsMap();
    if (!cardId) { delete map[projectId]; this.writeJson(this.projectsFile, map); return null; }
    map[projectId] = {
      cardId,
      userName: String(userName || '').trim() || '',
      lewdness: Math.max(0, Math.min(5, Math.round(Number(lewdness) || 0))),
      customPreset: String(customPreset || '').trim()
    };
    this.writeJson(this.projectsFile, map);
    return this.getProject(projectId);
  }
}

module.exports = {
  describeLewdness,
  parseCharacterCard,
  applyCardMacros,
  buildRoleplaySystem,
  RoleplayStore
};