const test=require('node:test'),assert=require('node:assert/strict'),path=require('node:path'),fs=require('node:fs');
const {spawnSync}=require('node:child_process');
const tools=require('./tools.cjs');
test('cutout guide and playable asset pack preserve RGBA and parenting',async t=>{
 const root=path.resolve(__dirname,'..');
 const defs=tools.getToolDefinitions({run_python:true},{root});
 assert.ok(defs.find(x=>x.function.name==='get_tool_guide').function.parameters.properties.topic.enum.includes('cutout'));
 assert.match(tools.getToolGuide('cutout',root).content,/cutout_kit/);
 const py=process.env.PROFICIENCY_PYTHON||path.join(root,'apps/python/tools/python.exe');
 if(!fs.existsSync(py))return t.skip('bundled Python unavailable');
 const out=fs.mkdtempSync(path.join(require('os').tmpdir(),'cutout-'));
 t.after(()=>fs.rmSync(out,{recursive:true,force:true}));
 const r=spawnSync(py,['-B','-c',`
from cutout_kit import *
im=Image.new("RGBA",(24,24))
im.paste((0,100,255,175),(0,0,8,8))
im.paste((220,100,0,255),(12,4,20,12))
im.save("input.png")
from psd_tools import PSDImage
from psd_tools.api.layers import PixelLayer
doc=PSDImage.new("RGBA",(24,24))
PixelLayer.frompil(im.crop((0,0,8,8)),doc,name="base",left=2,top=4)
PixelLayer.frompil(im.crop((12,4,20,12)),doc,name="eye",left=10,top=9)
doc.save("art.psd")
asset=cutout("art.psd",dict(eye=dict(blink=1,parent="base")),"art")
assert [(s["name"],s["x"],s["y"]) for s in asset["layers"]]==[("base",2,4),("eye",10,9)]
assert asset["layers"][1]["blink"]==1
art=Image.new("RGBA",(400,600))
def rect(box):
    out=art.copy()
    out.paste((40,100,180,255),box)
    return out
doc=PSDImage.new("RGBA",art.size)
for key,box in [("paper",(0,0,400,600)),("torso",(90,60,310,570)),("left",(150,120,176,133)),("right",(224,120,250,133)),("strand",(118,86,146,310))]:
    PixelLayer.frompil(rect(box).crop(box),doc,name=key,left=box[0],top=box[1])
doc.save("layers.psd")
bound=cutout("layers.psd",name="bound")["layers"]
assert bound[0]["locked"] and bound[1]["breath"] and bound[4]["bend"]
assert all(l["blink"] and l["parent"]=="torso" for l in bound[2:4])
assert retune("bound.zip",name="relink",tune={"strand":{"parent":None}})["layers"][4]["parent"] is None
try:retune("bound.zip",name="cycle",tune={"torso":{"parent":"left"}})
except ValueError as exc:assert "Cyclic" in str(exc)
else:raise AssertionError("cyclic rig")
# Tilted facial features, a large rear silhouette and a crossing foreground.
doc=PSDImage.new("RGBA",art.size)
for i,box in enumerate([(34,12,366,490),(90,300,310,600),(80,55,320,290),(125,133,167,153),(225,158,267,178),(109,372,335,420)]):
    PixelLayer.frompil(rect(box).crop(box),doc,name=str(i),left=box[0],top=box[1])
doc.save("lean.psd")
lean=cutout("lean.psd",name="lean")["layers"]
assert lean[1]["parent"] is None and lean[1]["breath"]
assert lean[2]["parent"]=="1" and lean[-1]["parent"]=="1"
assert all(l["blink"] and l["parent"]=="2" and abs(l["tilt"]-.245)<.01 for l in lean[3:5])
paper=Image.new("RGB",(256,384),"white")
paper.save("white.jpg")
# Explicitly disabled automation leaves a single static image.
static=cutout("white.jpg",auto=False,name="static")
assert len(static["layers"])==1 and not static["layers"][0]["bend"]
auto=cutout("input.png")
assert len(auto["layers"])==2
with zipfile.ZipFile("rig.zip") as z:
    canvas=Image.new("RGBA",im.size)
    for layer in auto["layers"]:
        canvas.alpha_composite(Image.open(io.BytesIO(z.read(layer["file"]))),(layer["x"],layer["y"]))
    assert canvas.tobytes()==im.tobytes()
parts=[dict(name="root",polygon=[[0,0],[23,0],[23,23],[0,23]]),dict(name="child",polygon=[[10,0],[23,0],[23,15],[10,15]],parent="root",pivot=[14,5],angle=15)]
rig=cutout("input.png",parts,"motion")
assert rig["layers"][1]["parent"]=="root" and rig["layers"][1]["pivot"]==[14,5]
parts[0].update(fill=True,breath=.02)
parts[1].update(blink=1,bend=2,depth=1)
wall=cutout("input.png",parts,"idle")
with zipfile.ZipFile("idle.zip") as z:
    assert b'class="wall"' in z.read("wallpaper/index.html")
    assert wall["layers"][1]["blink"]==1
    assert Image.open(io.BytesIO(z.read(wall["layers"][0]["file"]))).getpixel((14,5))[3]==255
stack=cutout("input.png",[dict(name="a",layer=im),dict(name="b",layer=im,parent="a")],"stack")
assert len(stack["layers"])==2
from cutout_kit import retune
with open("stack.zip","rb") as f: initial=f.read()
rev=retune("stack.zip",effects={"gaze":0,"lights":0},tune={"b":{"pivot":[8,9],"angle":3}},regions=[dict(name="cloth",parent="a",rect=[0,0,8,8],move=[.03,.07])])
assert rev["effects"]["gaze"]==0 and rev["layers"][1]["pivot"]==[8,9]
assert rev["layers"][-1]["joint"]["kind"]=="custom"
with open("stack.zip","rb") as f:assert f.read()==initial
import cutout_kit as kit
base=Image.new("RGBA",(320,400),"white")
base.save("adult.png")
kit._semantic=lambda path:[dict(name="base",layer=base),dict(name="local",layer=base,parent="base",soft=dict(scale=70,weights=[0]*825))]
assert cutout("adult.png",name="neutral")["chest"]==.65
elastic=cutout("adult.png",name="elastic",chest=.65)
assert elastic["chest"]==.65 and len(elastic["layers"][1]["soft"]["weights"])==825
previous_semantic=kit._semantic
frame=dict(width=80,length=150,joints=[[160,180,.7]]*17)
kit._semantic=lambda path:[dict(name="body",layer=base,frame=frame,breath=.007)]
bound=cutout("adult.png",name="skeletal",pose="recline",effects={"arms":0})
assert bound["layers"][0]["frame"]==frame and bound["effects"]["arms"]==0
assert retune("skeletal.zip",name="arm_revision",effects={"arms":1.2})["layers"][0]["frame"]==frame
kit._semantic=previous_semantic
try:cutout("adult.png",name="invalid",chest=1.1)
except ValueError:pass
else:raise AssertionError("invalid strength")
assert wall["layers"][0]["locked"] and not wall["layers"][0]["breath"]
parts[0]["parent"]="child"
try:cutout("input.png",parts,"cycle")
except ValueError:pass
else:raise AssertionError()
`],{cwd:out,encoding:'utf8',env:{...process.env,PYTHONPATH:__dirname}});
 assert.equal(r.status,0,r.stderr);
 let row;
 const {Attachments}=require('./attachments.cjs');
 const manager=new Attachments(out,{attachment:()=>row,db:{prepare:()=>({all:()=>[],get:()=>row,run:(id,name,mime,size,file,text)=>{row={id,name,mime,size,file,text}}})}});
 await manager.import({path:path.join(out,'art.psd')});
 assert.equal(row.mime,'application/vnd.adobe.photoshop');
 assert.match(await manager.content('',[row]),/PSD 24 × 24/);
 assert.deepEqual(fs.readFileSync(row.file),fs.readFileSync(path.join(out,'art.psd')));
 await assert.rejects(manager.import({name:'invalid.psd',base64:'YWJj'}),/PSD/);
 const html=fs.readFileSync(path.join(out,'motion.html'),'utf8');
 new Function(html.split('<script>')[1].split('</script>')[0]);
});
test('standing rig transfers attached arm motion through waist without moving feet',()=>{
 const src=fs.readFileSync(path.join(__dirname,'cutout_kit.py'),'utf8');
 const fn=name=>src.match(new RegExp('function '+name+'\\([^]*?\\n}'))[0];
 const run=new Function('sway',`
 const c={width:600,height:1000},faceX=300,eyeY=140,rootBody={},rig={},anatomy=null,facePlane={span:80,nx:1,ny:0,yaw:{x:0},pitch:{x:0}};
 const fx=()=>sway,limbMotion=()=>[0,0],sideOn=false,reclined=false,seated=false,crouch=false,flying=false;
 const state=()=>({x:0,v:0}),pelvis=state(),spine=state(),shoulders=state(),depthState=state();
 const arms=[{upper:state(),fore:state()}],shinClips=[],thighs=[];
 let rhythm=0,travel=0,lean=0,turn=0,lookAt=0,rollVel=0,chain;
 ${fn('spring')}
 ${src.match(/function smooth\(x\).*/)[0]}
 ${fn('linkTorso')}
 ${fn('updateBody')}
 ${fn('skinPoint')}
 let peak=0;
 for(let i=0;i<360;i++){
  arms[0].upper.x=.03*Math.sin(i/30);
  linkTorso(1/60);updateBody();
  peak=Math.max(peak,Math.abs(skinPoint(300,470)[0]-300));
  if(Math.hypot(chain[0][1]-chain[1][1],chain[0][2]-chain[1][2])>1000*(chain[1][0]-chain[0][0])*.12)throw Error('neck shear');
  if(skinPoint(300,990)[0]!==300) throw Error('foot drift');
 }
 const before=skinPoint(300,140),base=skinPoint(300,500);
 facePlane.yaw.x=.35;
 if(!(skinPoint(300,140)[0]>before[0])||skinPoint(300,500)[0]!==base[0])throw Error("face support");
 return peak;`);
 assert.equal(run(0),0);
 const peak=run(1);
 assert.ok(peak>.2&&peak<10,String(peak));
});
