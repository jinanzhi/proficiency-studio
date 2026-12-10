'use strict';
const fs = require('node:fs');
const path = require('node:path');

const _creativeCapCache = new Map();

function findBinaryFast(name, root = '') {
  const envKey = name.toUpperCase() + '_BIN';
  if (process.env[envKey] && fs.existsSync(process.env[envKey])) return true;
  const exes = name === 'forma'
    ? ['forma.exe', 'forma', 'forma-3d.cmd', 'forma-3d']
    : [name + '.exe', name];
  if (root) {
    const toolsDir = path.join(root, 'apps', 'tools');
    for (const exe of exes) {
      if (fs.existsSync(path.join(toolsDir, exe)) || fs.existsSync(path.join(toolsDir, name, exe))) return true;
    }
    if (name === 'forma') {
      const npmBin = path.join(toolsDir, 'forma', 'node_modules', '.bin');
      for (const b of ['forma-3d.cmd', 'forma-3d', 'forma.cmd', 'forma']) {
        if (fs.existsSync(path.join(npmBin, b))) return true;
      }
    }
    if (name === 'godot' && fs.existsSync(toolsDir)) {
      try {
        if (fs.readdirSync(toolsDir).some(f => /^Godot_v.*\.exe$/i.test(f) && !/console/i.test(f))) return true;
      } catch {}
    }
  }
  if (name === 'blender' && process.platform === 'win32') {
    const bases = [
      process.env.ProgramFiles || '',
      process.env['ProgramFiles(x86)'] || '',
      path.join(process.env.LOCALAPPDATA || '', 'Programs')
    ].filter(Boolean);
    for (const b of bases) {
      const bf = path.join(b, 'Blender Foundation');
      if (fs.existsSync(bf)) {
        try {
          if (fs.readdirSync(bf).some(d => fs.existsSync(path.join(bf, d, 'blender.exe')))) return true;
        } catch {}
      }
    }
    if (process.env.LOCALAPPDATA && fs.existsSync(path.join(process.env.LOCALAPPDATA, 'Microsoft', 'WindowsApps', 'blender.exe'))) return true;
  }
  const pathDirs = String(process.env.PATH || '').split(path.delimiter).filter(Boolean);
  for (const dir of pathDirs) {
    for (const exe of exes) {
      if (fs.existsSync(path.join(dir, exe))) return true;
    }
  }
  return false;
}

function detectCreativeCapabilities(root = '') {
  if (!root) return { godot: true, blender: true, forma: true, design: true };
  const now = Date.now();
  const cached = _creativeCapCache.get(root);
  if (cached && now - cached.at < 15000) return cached.val;
  const val = {
    godot: findBinaryFast('godot', root),
    blender: findBinaryFast('blender', root),
    forma: findBinaryFast('forma', root),
    design: findBinaryFast('d2', root) || findBinaryFast('typst', root) || findBinaryFast('vtracer', root)
  };
  _creativeCapCache.set(root, { at: now, val });
  return val;
}

function clearCapabilityCache() {
  _creativeCapCache.clear();
}

module.exports = { findBinaryFast, detectCreativeCapabilities, clearCapabilityCache };
