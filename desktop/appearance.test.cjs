const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),vm=require('node:vm');
const {validatePreferences}=require('./generation-options.cjs');

function appearance(){
  const vars={},root={dataset:{},style:{setProperty(k,v){vars[k]=v;}}};
  const cache=new Map();
  const scope={document:{documentElement:root},matchMedia:()=>({matches:false,addEventListener(){}}),
    addEventListener(){},localStorage:{getItem:k=>cache.get(k),setItem:(k,v)=>cache.set(k,v)}};
  const source=fs.readFileSync(require.resolve('./workspace-controls.js'),'utf8');
  const api=vm.runInNewContext(source+'\n;({applyTheme,themePresets,accentInk})',scope);
  return {...api,root,vars,cache};
}
test('all existing skins apply their light and dark colors and follow system mode',()=>{
  const {themePresets,applyTheme,root,vars}=appearance();
  for(const [id,preset] of Object.entries(themePresets)){
    for(const mode of ['light','dark','system']){
      const p={themeMode:mode,themePreset:id,accentColor:preset.accentLight};
      validatePreferences(p);
      applyTheme(p);
      assert.equal(root.dataset.preset,id);
      assert.equal(vars['--bg'],mode==='light'?preset.light.bg:preset.dark.bg);
      assert.equal(vars['--accent'],mode==='light'?preset.accentLight:preset.accentDark);
    }
  }
});
test('preserve custom accents and old aliases without caching unrelated settings',()=>{
  const {applyTheme,root,vars,cache,accentInk}=appearance();
  applyTheme({themeMode:'dark',themePreset:'studio-dark',accentColor:'#abc123',lastSession:'private'});
  assert.equal(root.dataset.preset,'atelier-paper');
  assert.equal(vars['--accent'],'#abc123');
  assert.equal(accentInk('#ffffff'),'#000000');
  assert.equal(accentInk('#111111'),'#ffffff');
  assert.ok(!cache.get('proficiency.appearance').includes('private'));
});
