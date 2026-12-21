"""RGBA cutouts with source-space pivots, parent transforms and offline playback."""
import base64, io, json, math, zipfile
from pathlib import Path
from PIL import Image, ImageDraw, ImageChops, ImageOps
import numpy as np


def _islands(alpha, minimum):
    # Scanline union-find; a transparent gap always separates independent layers.
    runs, roots, prev = [], [], []
    def root(i):
        while roots[i] != i:
            roots[i] = roots[roots[i]]
            i = roots[i]
        return i
    for y, row in enumerate(np.asarray(alpha)):
        edges = np.flatnonzero(np.diff(np.r_[False, row > 0, False]))
        current, j = [], 0
        for a, b in edges.reshape(-1, 2).tolist():
            i = len(roots)
            if i >= 250000:
                raise ValueError("Too many fragments; use explicit polygons")
            roots.append(i)
            runs.append((a,b,y))
            current.append((a,b,i))
            while j<len(prev) and prev[j][1]<a:
                j+=1
            k=j
            while k<len(prev) and prev[k][0]<=b:
                roots[root(prev[k][2])] = root(i)
                k+=1
        prev=current
    groups={}
    for i,line in enumerate(runs):
        groups.setdefault(root(i),[]).append(line)
    valid=[g for g in groups.values() if sum(b-a for a,b,y in g)>=minimum]
    if len(valid)>128:
        raise ValueError("More than 128 layers; increase min_area")
    for g in valid:
        mask=Image.new("L",alpha.size)
        draw=ImageDraw.Draw(mask)
        for a,b,y in g:
            draw.line((a,y,b-1,y),255)
        yield {},mask


def _underpaint(src, visible, mask):
    # Pull-push interpolation of known colours into masked regions.
    levels=[]
    tile=src.convert("RGB").convert("RGBA")
    tile.putalpha(visible)
    while max(tile.size)>1:
        levels.append(tile)
        tile=tile.resize(tuple((s+1)//2 for s in tile.size),Image.Resampling.BOX)
    tile.putalpha(255)
    for detail in reversed(levels):
        tile=tile.resize(detail.size,Image.Resampling.BILINEAR)
        tile.alpha_composite(detail)
    tile.putalpha(ImageChops.multiply(src.getchannel("A"),mask))
    return tile


def psd_layers(image, motion=None):
    from psd_tools import PSDImage
    with Image.open(image) as header:
        if header.width*header.height>16777216:
            raise ValueError("PSD exceeds 16 MP")
    doc=PSDImage.open(image)
    specs=[]
    names=set()
    def visit(group, opacity):
        for layer in group:
            if not layer.is_visible():
                continue
            amount=opacity*layer.opacity/255
            if layer.is_group():
                visit(layer,amount)
                continue
            if not layer.has_pixels() or not amount:
                continue
            tile=layer.topil().convert("RGBA")
            alpha=tile.getchannel("A")
            if layer.has_mask() and not layer.mask.disabled:
                m=layer.mask
                mask=Image.new("L",tile.size,m.background_color)
                mask.paste(m.topil().convert("L"),(m.left-layer.left,m.top-layer.top))
                alpha=ImageChops.multiply(alpha,mask)
            tile.putalpha(alpha.point(lambda a:round(a*amount)))
            base=layer.name or "layer"
            key=base
            n=1
            while key in names:
                n+=1
                key=f"{base}.{n}"
            names.add(key)
            if len(names)>128 or sum(s["tile"].width*s["tile"].height for s in specs)+tile.width*tile.height>64000000:
                raise ValueError("PSD layer budget exceeded")
            specs.append(dict((motion or {}).get(key,{}),name=key,tile=tile,offset=(layer.left,layer.top)))
    visit(doc,1)
    if not specs:
        raise ValueError("No visible pixel layers")
    return specs


def _semantic(image):
    import os, subprocess, tempfile
    home=Path(os.getenv("PROFICIENCY_ROOT",Path(__file__).resolve().parent.parent))/"apps"
    engine=home/"parts2d"
    python=home/"spar3d/env/Scripts/python.exe"
    if not python.is_file() or not all((engine/f).is_file() for f in
        ("parts.py","config.json","anime_seg_mask2former_v4.safetensors","lama_fp32.onnx")):
        return None
    with tempfile.TemporaryDirectory() as tmp:
        subprocess.run([python,"-I","-B",engine/"parts.py",Path(image).resolve(),tmp],
                       check=True,timeout=160,creationflags=getattr(subprocess,"CREATE_NO_WINDOW",0))
        manifest=Path(tmp)/"parts.json"
        if not manifest.exists():return None
        parts=json.loads(manifest.read_text("utf8"))
        for spec in parts:
            with Image.open(Path(tmp)/spec.pop("file")) as im:
                spec["layer"]=im.convert("RGBA")
        return parts


def _flat(image, src):
    import os, subprocess, tempfile
    home=Path(os.getenv("PROFICIENCY_ROOT",Path(__file__).resolve().parent.parent))/"apps"/"spar3d"
    python=home/"env/Scripts/python.exe"
    if not python.exists() or not (home/"matte.py").exists():
        return None
    with tempfile.TemporaryDirectory() as tmp:
        dst=Path(tmp)/"mask.png"
        subprocess.run([python,"-I","-B",home/"matte.py",Path(image).resolve(),dst],
                       timeout=60,check=True,creationflags=getattr(subprocess,"CREATE_NO_WINDOW",0))
        with Image.open(dst) as m:
            mask=m.resize(src.size,Image.Resampling.BILINEAR)
    coverage=np.asarray(mask).mean()/255
    if not .025<coverage<.93:
        return None
    actor=src.copy()
    actor.putalpha(mask)
    # Fill behind the actor, including a small margin around the contour.
    from PIL import ImageFilter
    r=max(2,round(min(src.size)*.007))
    small=mask.resize(tuple(max(1,n//r*2) for n in src.size))
    hole=small.filter(ImageFilter.MaxFilter(5)).resize(src.size)
    plate=_underpaint(src,ImageOps.invert(hole),Image.new("L",src.size,255))
    return [dict(name="底图",layer=plate,locked=True),dict(name="主体",layer=actor,locked=False)]


def _bind(layers,size,images):
    w,h=size
    candidates=[l for l in layers if not l['locked']]
    if not candidates:return
    # Favour a broad central support below the head over a large rear silhouette.
    def root_score(l):
        cx,cy=center(l)
        return math.sqrt(l["area"])*(.25+cy/h)**2/(1+abs(cx/w-.5)*2)
    largest=max(l['area'] for l in candidates)
    def center(l):
        return l['x']+l['width']/2,l['y']+l['height']/2
    masks={}
    def contains(l,pt):
        x,y=round(pt[0]-l['x']),round(pt[1]-l['y'])
        r=max(1,round(min(l['width'],l['height'])*.015))
        if not (0<=x<l['width'] and 0<=y<l['height']):return False
        key=l['file']
        if key not in masks:
            with Image.open(io.BytesIO(images[key])) as im:
                masks[key]=np.asarray(im.convert('RGBA').getchannel('A'))
        return masks[key][max(0,y-r):y+r+1,max(0,x-r):x+r+1].max()>32
    body=max((l for l in candidates if l.get('role')!='eye' and l['area']>=.36*largest and l['height']>=.26*h),
             key=root_score,default=max(candidates,key=lambda l:l['area']))
    body['role']='body'
    for l in candidates:
        x,y=center(l)
        a,b=l['width'],l['height']
        if l is body:
            l.update(pivot=[x,l['y']+b*.94],breath=.005 if len(candidates)==1 else .009)
            continue
        if l.get('role')=='eye':
            l.update(blink=1)
        elif b>a*1.65 and b>h*.15:
            l.update(pivot=[x,l['y']+.06*b],bend=min(w*.012,b*.04),phase=70*x/w)
        # Each nested layer inherits only one larger enclosing part.
        parents=[p for p in candidates if p is not body and p['area']>l['area'] and contains(p,l['pivot'])]
        if parents:
            l['parent']=min(parents,key=lambda p:p['area'])['name']
        elif contains(body,(x,y)) or abs(x-center(body)[0])<body['width']*.65:
            l['parent']=body['name']
    # A constrained pair of small, aligned layers in the upper face.
    eyes=[l for l in candidates if l is not body and 1.25<l['width']/l['height']<4
          and .018*w<l['width']<.15*w and center(l)[1]<.45*h]
    pairs=[]
    for l in eyes:
        for r in eyes:
            x,y=center(l);u,v=center(r)
            if (1.35*l['width']<u-x<4*l['width'] and abs(v-y)<.58*(u-x)
                and abs((u+x)/2-center(body)[0])<.30*w
                and .8<l['width']/r['width']<1.25 and .8<l['height']/r['height']<1.25):
                if abs(v-y)<.22*l['height'] or any(contains(p,(x,y)) and contains(p,(u,v)) and p['area']>4*l['area'] for p in candidates):
                    pairs.append((l,r))
    if len(pairs)==1:
        pair=pairs[0]
        shared=[p for p in candidates if all(p['area']>e['area'] and contains(p,center(e)) for e in pair)]
        parent=min(shared,key=lambda p:p['area'],default=body)
        (x,y),(u,v)=map(center,pair)
        tilt=math.atan2(v-y,u-x)
        for l in pair:l.update(blink=1,role='eye',parent=parent['name'],tilt=tilt)
        # Bind the facial assembly at its lower attachment, sharing the torso chain.
        if parent is not body:
            parent.update(parent=body['name'],pivot=[(x+u)/2,parent['y']+.9*parent['height']])
            for l in candidates:
                if l is body or l is parent or l in pair:continue
                if center(l)[1]>parent['y']+parent['height'] and contains(body,center(l)):
                    l['parent']=body['name']
                elif l['area']>parent['area'] and contains(l,(x,y)) and contains(l,(u,v)):
                    l['parent']=parent['name']
                elif l.get('bend') and contains(parent,l['pivot']):
                    l['parent']=parent['name']


def cutout(image, parts=None, name="rig", min_area=1, auto=True, chest=.65, effects=None, tune=None, regions=None, pose=None, pins=None):
    """parts in back-to-front order. Polygon overlap belongs to the top layer."""
    if not name or Path(name).name!=name or name in (".",".."):
        raise ValueError("Use a basename")
    targets=[Path(name+s) for s in (".zip",".html")]
    if any(p.exists() for p in targets):
        raise FileExistsError(name)
    bind=auto and (parts is None or isinstance(parts,dict))
    overrides=parts if isinstance(parts,dict) else {}
    if Path(image).suffix.lower()==".psd" and (parts is None or isinstance(parts,dict)):
        parts=psd_layers(image,parts)
    with Image.open(image) as im:
        if im.width*im.height>16777216:
            raise ValueError("Use an image up to 16 MP")
        src=Image.new('RGBA',im.size) if parts and 'tile' in parts[0] else ImageOps.exif_transpose(im).convert('RGBA')
    alpha=src.getchannel("A")
    flat=bind and parts is None and alpha.getextrema()==(255,255)
    semantic=False
    if bind and parts is None and min(src.size)>=320 and src.width*src.height<=6000000:
        parts=_semantic(image)
        semantic=bool(parts)
    if not semantic and flat and min(src.size)>=96:
        parts=_flat(image,src)
    def polygons():
        occupied=Image.new("L",src.size)
        for part in reversed(parts):
            if "tile" in part:
                canvas=Image.new("RGBA",src.size)
                canvas.paste(part["tile"],part["offset"])
                yield dict(part,layer=canvas),None,None
                continue
            if "layer" in part:
                layer=part["layer"]
                if not isinstance(layer,Image.Image) or layer.size!=src.size:
                    raise ValueError("layer needs a full-canvas PIL image")
                yield part,None,None
                continue
            mask=Image.new("L",src.size)
            ImageDraw.Draw(mask).polygon([tuple(p) for p in part["polygon"]],255)
            yield part,ImageChops.subtract(mask,occupied),mask
            occupied=ImageChops.lighter(occupied,mask)
    if parts is not None and not 1<=len(parts)<=128:
        raise ValueError("Use 1–128 parts")
    layers=[]
    images={}
    for i,(spec,mask,outline) in enumerate(polygons() if parts else ((s,m,m) for s,m in _islands(alpha,min_area))):
        area=spec["layer"].convert("RGBA").getchannel("A") if mask is None else ImageChops.multiply(alpha,mask)
        box=area.getbbox()
        if not box:
            raise ValueError("Empty or fully covered part")
        if mask is None:
            part=spec["layer"].crop(box).convert("RGBA")
        elif spec.get("fill") or (i==len(parts or [])-1 and outline.getbbox()==(0,0,*src.size) and spec.get("fill") is not False):
            box=outline.getbbox()
            part=_underpaint(src.crop(box),area.crop(box),outline.crop(box))
        else:
            part=src.crop(box)
            part.putalpha(area.crop(box))
        x,y,right,bottom=box
        filename=f"layer-{i+1:03}.png"
        buf=io.BytesIO()
        part.save(buf,"PNG")
        images[filename]=buf.getvalue()
        px,py=spec.get("pivot",[(x+right)/2,(y+bottom)/2])
        values=[float(v) for v in (px,py,spec.get("angle",0),spec.get("phase",0))]
        if not all(map(math.isfinite,values)):
            raise ValueError("Non-finite motion")
        motion={k:float(spec.get(k,0)) for k in ("breath","bend","blink","depth")}
        if any(not math.isfinite(v) or abs(v)>limit for v,limit in zip(motion.values(),(.25,2048,1,2048))):
            raise ValueError("Invalid motion range")
        locked=bool(spec.get("locked",parts and i==len(parts)-1 and box==(0,0,*src.size) and
                         (outline is not None or np.asarray(area).mean()>210)))
        if locked:
            motion=dict.fromkeys(motion,0)
            values[2:]=[0,0]
        if semantic:
            for key in ("ambient","lights","streaks","freedom","frame","limb","shin","panel","fullBleed","joint"):
                if spec.get(key):motion[key]=spec[key]
        if semantic and spec.get('joint',{}).get('kind') in ('grip','pendant'):
            values[:2]=spec['joint']['pivot']
        if semantic and spec.get("soft"):
            motion["soft"]=spec["soft"]
        layers.append(dict(**motion,flow=bool(spec.get("flow")),tilt=float(spec.get("tilt",0)),width=part.width,height=part.height,area=int(np.count_nonzero(np.asarray(area))),
                           locked=locked,role=spec.get("role"),name=str(spec.get("name",filename[:-4])),parent=spec.get("parent"),file=filename,
                           x=x,y=y,pivot=values[:2],angle=values[2],phase=values[3]))
    if parts:
        layers.reverse()
    if not layers:
        raise ValueError("No visible layers")
    if bind and parts is None and len(layers)==1 and not flat and min(src.size)>=96:
        l=layers[0]
        l.update(flow=True,bend=.009*l["height"],breath=.004,pivot=[l["x"]+l["width"]/2,l["y"]+l["height"]])
    if bind and parts is not None and not semantic:
        saved={l["name"]:l.copy() for l in layers}
        _bind(layers,src.size,images)
        if flat:
            for l in layers:
                if not l["locked"]:
                    l.update(flow=True,bend=.009*l["height"],breath=.004)

        for l in layers:
            if not l["locked"]:
                for k in overrides.get(l["name"],{}):
                    if k in ("angle","phase","parent","pivot","bend","breath","blink","depth"):l[k]=saved[l["name"]][k]
    _check_parents(layers)
    for l in layers:
        if l["locked"]:l["parent"]=None
    rig=dict(width=src.width,height=src.height,layers=layers)
    if any(l.get("soft") for l in layers):
        if not 0<=float(chest)<=1:raise ValueError("chest must be 0..1")
        rig["chest"]=float(chest)
    return _publish(rig,images,targets,effects,tune,regions,pose,pins)


def retune(package,name="revision",effects=None,tune=None,regions=None,pose=None,pins=None):
    """Rebuild an offline animation from its own ZIP, retaining the original layers."""
    if not name or Path(name).name!=name or name in (".",".."):raise ValueError("Use a basename")
    targets=[Path(name+s) for s in (".zip",".html")]
    if any(p.exists() for p in targets):raise FileExistsError(name)
    with zipfile.ZipFile(package) as z:
        rig=json.loads(z.read("rig.json"))
        images={l["file"]:z.read(l["file"]) for l in rig["layers"]}
    return _publish(rig,images,targets,effects,tune,regions,pose,pins)


def _check_parents(layers):
    index={v["name"]:v for v in layers}
    if len(index)!=len(layers):
        raise ValueError("Duplicate name")
    for layer in layers:
        if layer.get("parent") is not None and layer["parent"] not in index:
            raise ValueError("Unknown parent")
        seen=set()
        node=layer
        while node:
            if node["name"] in seen:
                raise ValueError("Cyclic parent")
            seen.add(node["name"])
            node=index[node["parent"]] if node["parent"] is not None else None

def _publish(rig,images,targets,effects,tune,regions,pose,pins):
    if pose is not None:
        if pose not in ("auto","stand","crouch","side","recline","float","float_seat"):raise ValueError("Unknown pose")
        rig["pose"]=pose
    if pins is not None:
        if not all(len(p)==3 and all(0<=float(v)<=1 for v in p) and float(p[2])>0 for p in pins):raise ValueError("Expected normalized x,y,radius")
        rig["pins"]=[list(map(float,p)) for p in pins]
    def number(x,lo,hi):
        x=float(x)
        if not lo<=x<=hi:raise ValueError(f"Expected {lo}..{hi}")
        return x
    fx=rig.setdefault("effects",{})
    for k,v in (effects or {}).items():
        if k=="chest":
            if "chest" not in rig:raise ValueError("No chest mesh")
            rig[k]=number(v,0,1)
        elif k=="tempo":fx[k]=number(v,.55,1.6)
        elif k in ("sway","inertia","arms","depth","hair","breath","gaze","headTurn","blink","ambient","lights","grip","pendant","ribbon"):
            fx[k]=number(v,0,1 if k=="blink" else 2)
        else:raise ValueError("Unknown effect "+k)
    names={l["name"]:l for l in rig["layers"]}
    for region in regions or []:
        parent=names[region["parent"]]
        key=region["name"]
        if key in names or not key:raise ValueError("Duplicate region")
        x,y,w,h=map(int,region["rect"])
        a,b=x-parent["x"],y-parent["y"]
        if min(a,b)<0 or min(w,h)<8 or a+w>parent["width"] or b+h>parent["height"]:raise ValueError("Region outside parent")
        f=f"region-{len(names)}.png"
        buf=io.BytesIO()
        with Image.open(io.BytesIO(images[parent["file"]])) as im:
            im.crop((a,b,a+w,b+h)).save(buf,"PNG")
        images[f]=buf.getvalue()
        v,u=np.mgrid[-1:1:25j,-1:1:33j]
        weights=np.rint(255*np.maximum(0,1-u*u-v*v)**2).astype(int).ravel().tolist()
        l=dict(name=key,parent=parent["name"],x=x,y=y,width=w,height=h,file=f,
               angle=0,breath=0,depth=0,phase=0,bend=0,blink=0,pivot=[x+w/2,y+h/2],
               joint=dict(kind="custom",weights=weights,move=[number(n,-.15,.15) for n in region["move"]],
                          period=number(region.get("period",4),.3,120)))
        if len(l["joint"]["move"])!=2:raise ValueError("Expected [dx,dy]")
        names[key]=l
        rig["layers"].append(l)
    for key,options in (tune or {}).items():
        l=names[key]
        for k,value in options.items():
            if k=="parent":
                if l.get("locked") and value is not None:raise ValueError("Locked layer")
                l[k]=value
            elif k=="pivot":
                x,y=value
                l[k]=[number(x,0,rig["width"]),number(y,0,rig["height"])]
            elif k in ("shift","rise") and l.get("soft"):
                bound=.5 if k=="shift" else .22
                l["soft"][k]=number(value,-bound,bound)
            elif k in ("angle","phase","bend","depth","breath","blink","gain"):
                low,high={"gain":(0,2),"blink":(0,1),"breath":(-.25,.25)}.get(k,(-2048,2048))
                l[k]=number(value,low,high)
            else:raise ValueError("Unsupported parameter "+k)
    _check_parents(rig["layers"])
    data=json.dumps(rig,ensure_ascii=False)
    inline=json.dumps({k:base64.b64encode(v).decode() for k,v in images.items()})
    html=PLAYER.replace("IMAGES_HERE",inline.replace("<","\\u003c")).replace("RIG_HERE",data.replace("<","\\u003c"))
    with zipfile.ZipFile(targets[0],"x") as z:
        for k,v in images.items():
            z.writestr(k,v)
        z.writestr("rig.json",data.encode())
        z.writestr("preview.html",html.encode())
        z.writestr("wallpaper/index.html",html.replace("<body>",'<body class="wall">').encode())
    with targets[1].open("x",encoding="utf8") as out:
        out.write(html)
    return rig


PLAYER="""<!doctype html><meta charset=utf-8><title>分片动作预览</title>
<style>body{margin:0;background:#20222b;color:white;font:14px system-ui;text-align:center}canvas{display:block;margin:auto;max-height:72vh;max-width:100%;background:#343843;cursor:auto}button,select,input{margin:9px;vertical-align:middle}button,select{padding:6px;border:0;border-radius:6px}.wall{overflow:hidden;font-size:0}.wall>*:not(canvas){display:none}.wall canvas{height:100vh;width:100vw;max-height:none;object-fit:contain;cursor:auto}</style><body>
<canvas></canvas><button id="view">壁纸预览</button><select></select><button id="play">暂停</button><button id="save">导出 rig.json</button><button id="exportWall">保存壁纸</button>
<div><label><input id="anchorEdit" type="checkbox">调支点</label>　<label id="elastic" hidden>胸部弹性<input id="strength" type="range" min="0" max="1" step=".05"><span id="tuning" hidden>中心<input id="axisX" type="range" min="-.5" max=".5" step=".01">高度<input id="axisY" type="range" min="-.22" max=".22" step=".01"></span></label><br>摆幅<input type=range min=-8 max=8 step=".1" id="amp">相位<input type=range min=-180 max=180 id="phase"></div>
<div>节奏<input id="pace" type="range" min=".55" max="1.6" step=".05">重心<input id="weightShift" type="range" min="0" max="1.5" step=".05">惯性<input id="rebound" type="range" min="0" max="2" step=".05"></div>
勾选调支点后，点击画面移动旋转中心
<script>
const rig=RIG_HERE,files=IMAGES_HERE,c=document.querySelector('canvas'),screenCtx=c.getContext('2d'),sel=document.querySelector('select'),byName=new Map(),imgs=new Map();
c.width=rig.width;c.height=rig.height;
for(const l of rig.layers){byName.set(l.name,l);sel.add(new Option(l.name));const im=new Image();im.src='data:image/png;base64,'+files[l.file];imgs.set(l,im)}
const fx=name=>rig.effects?.[name]??1;
const active=()=>rig.layers[sel.selectedIndex];
sel.selectedIndex=Math.max(0,rig.layers.findIndex(l=>!l.locked));
sel.onchange=()=>{amp.disabled=phase.disabled=!!active().locked;amp.max=Math.max(8,Math.abs(active().angle));amp.min=-amp.max;amp.value=active().angle;phase.value=active().phase};sel.onchange();
amp.oninput=()=>active().angle=+amp.value;phase.oninput=()=>active().phase=+phase.value;
anchorEdit.onchange=()=>c.style.cursor=anchorEdit.checked?'crosshair':'auto';
const softLayer=rig.layers.find(l=>l.soft);
elastic.hidden=!softLayer;strength.value=rig.chest||0;
strength.oninput=()=>rig.chest=+strength.value;
function balance(){
 const m=softLayer?.soft;if(!m?.span)return;
 tuning.hidden=false;
 const cx=m.split+(m.shift||0)*m.scale/softLayer.width;
 const cy=m.centerY+(m.rise||0);
 const [nx,ny]=m.down||[0,1];
 function sample(offset){
  const peaks=[0,0],sums=[0,0],halves=[];
  const field=m.weights.map((v,k)=>{
   const px=((k%33)/32-cx)*softLayer.width,py=(Math.floor(k/33)/24-cy)*softLayer.height;
   const x=(px*ny-py*nx)/m.scale-offset,y=(px*nx+py*ny)/m.span;
   const side=+(x>0);
   halves.push(side);
   const r=Math.max(m.scale*.32,m.radius||m.scale*.35);
   const dist=Math.hypot((Math.abs(x)-.37)*m.scale,y*m.span)/r;
   const boundary=clampWeight((1.56-dist)/.67);
   const value=v/255*boundary*boundary*(3-2*boundary)*(.44+.56*clampWeight(Math.abs(x)/.19));
   peaks[side]=Math.max(peaks[side],value);sums[side]+=value;return value
  });
  const ratio=Math.min(...sums)/Math.max(1,...sums);
  const score=Math.min(...peaks)*Math.sqrt(ratio)-1.45*Math.abs(offset);
  return {field,peaks,halves,ratio,score,offset}
 }
 function clampWeight(v){return Math.max(0,Math.min(1,v))}
 let fit=sample(0);
 if(m.down&&!m.shift&&!m.rise&&fit.ratio<.45){
  for(const d of [-.12,-.08,-.04,.04,.08,.12]){
   const candidate=sample(d);
   if(candidate.score>fit.score)fit=candidate
  }
 }
 const {peaks,ratio,field,halves,offset}=fit;
 const ok=Math.min(...peaks)>.3&&ratio>.32;
 m.axis=cx+ny*offset*m.scale/softLayer.width;
 m.vertical=cy-nx*offset*m.scale/softLayer.height;
 const attenuation=Math.min(1,Math.sqrt(ratio/.68));
 m.field=field.map((v,k)=>ok?attenuation*v/Math.max(.65,peaks[halves[k]]):0);
 strength.disabled=!ok;
 strength.title=ok?'':'两侧可动区域不足，请调整中心';
}
if(softLayer){
 axisX.value=softLayer.soft.shift||0;axisY.value=softLayer.soft.rise||0;
 axisX.oninput=axisY.oninput=()=>{softLayer.soft.shift=+axisX.value;softLayer.soft.rise=+axisY.value;balance()};
 balance()
}
let lift=0,speed=0,seconds=0,air=0,lean=0,turn=0,wind=0,lookAt=0,tiltShift=0;
const pose={x:0,v:0},leanState={x:0,v:0},charm={x:0,v:0};
function spring(q,target,k,d,dt){
 const acc=k*(target-q.x)-d*q.v;
 q.v+=dt*acc;q.x+=dt*q.v;return acc
}
function smooth(x){x=Math.min(1,Math.max(0,x));return x*x*(3-2*x)}
function gesture(time,start,rise,hold,fall){
 return smooth((time-start)/rise)-smooth((time-start-rise-hold)/fall)
}
// Derive the stance from visible joints instead of a named preset.
let ctx=screenCtx;
const rootBody=rig.layers.find(l=>l.parent===null&&l.breath&&!l.locked);
const eyeLine=rig.layers.filter(l=>l.blink);
const hairLayer=rig.layers.find(l=>l.freedom);
const clamp01=x=>Math.max(0,Math.min(1,x));
const faceX=eyeLine.length?eyeLine.reduce((s,l)=>s+l.x+l.width/2,0)/eyeLine.length:c.width/2;
const roll=eyeLine[0]?.tilt||0;
const facePlane=(()=>{
 if(eyeLine.length!==2)return null;
 const [a,b]=[...eyeLine].sort((l,r)=>l.x+l.width/2-r.x-r.width/2);
 const x=b.x+b.width/2-a.x-a.width/2,y=b.y+b.height/2-a.y-a.height/2;
 const span=Math.hypot(x,y),mean=(a.width+b.width)*.5;
 if(span<mean||span>5*mean||span>c.width*.44||Math.abs(y)>x*.8)return null;
 return {span,nx:x/span,ny:y/span,yaw:{x:0,v:0},pitch:{x:0,v:0}}
})();
const offAxis=(faceX-c.width*.5)/c.width;
const reach=clamp01(Math.abs(roll)*1.55+Math.abs(offAxis)*1.8);
const longHair=(hairLayer?.height||0)/c.height;
const held=rig.layers.some(l=>l.joint?.kind==='grip');
const mobility=(held?.52:1)*(.61+.39*reach)*(eyeLine.length===1?.78:1);
const rate=(.96+.25*reach-.14*longHair)*(rig.pose==='side'?.72:rig.pose==='recline'?.81:rig.pose==='crouch'?.92:1);
for(const [id,key] of [['pace','tempo'],['weightShift','sway'],['rebound','inertia']]){
 const input=document.getElementById(id);input.value=fx(key);
 input.oninput=()=>{rig.effects??={};rig.effects[key]=+input.value}
}
const edgeContact=rig.layers.some(l=>!l.locked&&!l.joint&&!l.soft&&(l.x<2||l.x+l.width>c.width-2));
let rhythm=0,travel=0,rollVel=0;
function act(h){
 seconds+=h;
 rhythm+=h*rate*fx('tempo');
 const s=rhythm%23.8;
 const shift=gesture(s,2.1,.75,1.2,1.5)-.86*gesture(s,9.7,1.35,2.3,1.8)+.7*gesture(s,18.2,.54,.7,1.26);
 const nod=gesture(s,3.25,.32,.06,.55)+.68*gesture(s,12.8,.48,.19,.65)+gesture(s,18.08,.36,.08,.65);
 lookAt=.65*dx+.35*(gesture(s,1.8,.19,1.7,.46)-gesture(s,9.4,.21,2.9,.7)+gesture(s,17.9,.22,1.1,.45));
 const phase=rhythm*1.55+.26*Math.sin(seconds*.73)+.14*Math.sin(seconds*.32);
 const stride=rhythm*2.31+.3*Math.sin(rhythm*.54);
 const energy=.26+.48*gesture(s,1.6,.65,2.4,2.2)+.63*gesture(s,8.7,1.2,3.2,1.75)+.69*gesture(s,16.5,1,3,1.9);
 const weight=energy*(Math.sin(stride)+.12*Math.sin(2*stride+.5));
 const bounce=energy*Math.cos(2*stride+.65)*(sideOn?.25:reclined?.54:crouch?.66:.86)
    +(flying?.26*Math.sin(rhythm*1.75-.65):0);
 travel=.62*mobility*fx('sway')*(edgeContact?.78:1);
 air=(.82*Math.sin(phase)+.13*Math.sin(2*phase-.3))*(.88+.12*Math.cos(seconds*.62));
 const acc=spring(pose,fx('breath')*(.72*air+.23*shift-.54*nod-.15*dy)+travel*(.81*bounce+.22*weight),110,13,h);
 const sideAcc=spring(leanState, .44*shift+.16*dx+weight,64,11,h);
 lean=travel*leanState.x;turn=pose.x;rollVel=travel*leanState.v;
 wind=.32*Math.sin(seconds*1.83)+.16*Math.sin(seconds*3.14)+.54*gesture(s,6,.83,.4,2.3)-.52*gesture(s,15,.6,.15,1.7);
 spring(charm,-.068*sideAcc*travel+.28*wind+.12*lean,49,4.3,h);
 tiltShift=charm.x;
 return [acc,sideAcc*travel]
}
const sides=[{x:0,v:0},{x:0,v:0}];
const rim={x:0,v:0},spread={x:0,v:0},lateral={x:0,v:0},settling={x:0,v:0},depthState={x:0,v:0},shoulders={x:0,v:0};
const ribbons=new Map(rig.layers.filter(l=>l.joint?.kind==='ribbon').map(l=>[l,Array.from({length:5},()=>({x:0,v:0}))]));
function settle(dt){

 while(dt>0){
  const step=Math.min(dt,1/120);
  const [acc,sideAcc]=act(step);
  // Inertial response to rib motion. A slower secondary spring trails the lower contour.
  if(facePlane){
   const strength=fx('headTurn');
   spring(facePlane.yaw,strength*(.78*lookAt+.18*lean-.06*rollVel),48,12,step);
   spring(facePlane.pitch,strength*(.22*turn+.38*dy),44,11,step)
  }
  const depthGain=fx('depth')*(sideOn?.4:reclined?.7:1);
  const plunge=spring(depthState,depthGain*(.52*turn+.34*lean+.17*rollVel+.28*lookAt),42,9,step);
  spring(shoulders,depthGain*(lean+.16*rollVel+.33*lookAt),54,10,step);
  driveArms(step);
  const opening=arms.reduce((v,a)=>v+(a.detached?a.raise.x+.32*a.raise.v:0),0);
  spring(spread,.72*opening+.26*Math.abs(rollVel)-.39*turn+.16*wind,37,7,step);
  // React to acceleration of visible joints, including braking at the end of a reach.
  const arrest=arms.reduce((sum,a)=>sum+(a.detached?a.brake:0),0);
  const rising=arms.reduce((v,a)=>a.detached?Math.max(v,a.raise.v):v,0);
  const cue=flying?Math.cos(rhythm*1.75)*fx('sway'):rising;
  if(priorRise>.42&&cue<=.42&&recoilTime>.8){
   recoilTime=0;recoilDrive=Math.min(1,flying?fx('sway'):Math.abs(arrest)/4)
  }
  priorRise=cue;
  recoilTime=Math.min(1,recoilTime+step*fx('tempo')/.85);
  const braking=linkTorso(step);
  const vertical=29*Math.tanh((.72*braking+1.65*acc+.8*plunge-1.42*arrest+(flying?fx('sway')*(3.1*Math.sin(rhythm*1.75)+2.45*Math.sin(rhythm*3.5-.7)):0))/29);
  speed+=(1.9*vertical-134*lift-5.9*speed)*step;
  lift+=speed*step;
  spring(lateral,-sideAcc*.026,68,9,step);
  spring(settling,lift,164,14,step);
  spring(rim,.64*lift+.36*settling.x,115,9.6,step);
  const separation=sides[1].x-sides[0].x;
  for(const [i,q] of sides.entries()){
   const sign=2*i-1;
   const drive=vertical*1.79+sign*(.38*sideAcc-17*separation);
   q.v+=(drive-(115+sign*4)*q.x-(q.v>0?5.7:6.8)*q.v)*step;
   q.x+=q.v*step
  }
  for(const [l,chain] of ribbons){
   let drive=wind-.17*shoulders.v-.12*depthState.v+.19*Math.sin(seconds*2.1+l.joint.phase)-.09*sideAcc;
   for(const q of chain){q.v+=(43*(drive-q.x)-7*q.v)*step;q.x+=q.v*step;drive=q.x}
  }
  dt-=step
 }
}
let running=true,t=0,last=performance.now(),inv;
play.onclick=()=>{running=!running;play.textContent=running?'暂停':'播放'};
function download(name,body,type){const a=document.createElement('a');a.download=name;a.href=URL.createObjectURL(new Blob([body],{type}));a.click();setTimeout(()=>URL.revokeObjectURL(a.href),1000)};
save.onclick=()=>download('rig.json',JSON.stringify(rig,null,2),'application/json');
exportWall.onclick=()=>{
 const doc=document.documentElement.cloneNode(true);
 doc.querySelector('select').replaceChildren();
 doc.querySelector('body').classList.add('wall');
 const script=doc.querySelector('script'),s=script.textContent;
 script.textContent='\\nconst rig='+JSON.stringify(rig).replaceAll('<','\\\\u003c')+s.slice(s.indexOf(',files={'));
 download('index.html','<!doctype html>'+doc.outerHTML,'text/html');
};
let wall=document.body.classList.contains("wall"),mx=0,my=0,dx=0,dy=0;
view.onclick=()=>{wall=true;document.body.classList.add('wall')};
onkeydown=e=>{if(e.key==='Escape'){wall=false;document.body.classList.remove('wall')}};
onpointermove=e=>{mx=e.clientX/innerWidth*2-1;my=e.clientY/innerHeight*2-1};
document.onpointerleave=()=>{mx=my=0};
const dynamics=new Map(rig.layers.filter(l=>l.bend).map(l=>[l,Array.from({length:4},()=>({x:0,v:0}))]));
function advance(l,dt){
 const state=dynamics.get(l);
 const n=Math.max(1,Math.ceil(dt*120)),h=dt/n;
 for(let j=0;j<n;j++){
  let goal=.83*wind+.22*Math.sin(seconds*1.57+l.phase*Math.PI/180)+.18*dx-.34*rollVel-.21*shoulders.v-.13*depthState.v;
  for(let i=0;i<4;i++){
   const q=state[i],w=12-i*1.7+1.8*Math.sin(l.phase*Math.PI/180);
   q.v+=(w*w*(goal-q.x)-1.34*w*q.v)*h;q.x+=q.v*h;goal=q.x;
  }
 }
}
// Pose curves use the joint's own lengths and the usable range of its silhouette.
function atKey(keys,t){
 let i=1;
 while(i<keys.length-1&&t>keys[i][0])i++;
 const [a,x]=keys[i-1],[b,y]=keys[i];
 return x+(y-x)*smooth((t-a)/(b-a))
}
const pelvis={x:0,v:0},spine={x:0,v:0};
const thighs=[{x:0,v:0},{x:0,v:0}];
const shinClips=new Map();
function linkTorso(step){
 const push=[0,0];
 for(const [l,clip] of shinClips){
  const side=+(l.shin.ankle[0]>l.shin.knee[0]);
  const phase=(rhythm*1.75/(2*Math.PI)+1-clip.delay)%1;
  push[side]=flying?atKey(clip.keys,phase)*fx('sway')*(l.gain??1):0
 }
 const reach=arms.reduce((x,a)=>x+(a.detached?Math.sign(a.d[0]-a.a[0])*a.raise.x:0),0);
 // Carry supporting limbs and attached arms through the same pelvis/spine chain.
 const armLoad=arms.reduce((sum,a)=>sum+(a.detached?0:a.upper.x+.52*a.fore.x),0);
 const support=(sideOn||reclined) ? .24 : (seated||crouch) ? .58 : 1;
 const stride=travel*Math.sin(1.23*rhythm+.24*turn);
 const torque=support*(.78*lean+.36*stride-.28*reach-1.8*armLoad-.48*(push[0]+push[1]));
 spring(pelvis,torque,64,13,step);
 const braking=spring(spine,.72*pelvis.x-.12*pelvis.v+.37*reach+1.2*armLoad+.12*turn,84,12,step);
 for(const [i,q] of thighs.entries())spring(q,push[i]+.48*pelvis.x-.1*pelvis.v,69,11,step);
 return braking
}
for(const l of rig.layers.filter(l=>l.shin)){
 const {knee,ankle,width}=l.shin;
 const x=ankle[0]-knee[0],y=ankle[1]-knee[1],len=Math.hypot(x,y);
 const hanging=smooth(((l.shin.reach||1.4)-1.4)/.8);
 const sweep=Math.min(.42,.84*width/len)*Math.sign(x)*(1-.79*hanging);
 shinClips.set(l,{len,delay:hanging*.28,keys:[[0,0],[.13,.31*sweep],[.32,-sweep],[.41,-.87*sweep],[.66,.21*sweep],[.82,-.07*sweep],[1,0]]})
}
const recoilKeys=[[0,0],[.14,.41],[.33,-1],[.53,.52],[.74,-.19],[1,0]];
let recoilTime=1,recoilDrive=0,priorRise=0;
function meshRenderer(){
 const surface=document.createElement('canvas'),gl=surface.getContext('webgl',{premultipliedAlpha:true,antialias:true});
 if(!gl)return null;
 const program=gl.createProgram();
 for(const [type,code] of [[gl.VERTEX_SHADER,'attribute vec4 a;varying vec2 uv;void main(){uv=a.zw;gl_Position=vec4(a.x*2.-1.,1.-a.y*2.,0.,1.);}'],[gl.FRAGMENT_SHADER,'precision mediump float;varying vec2 uv;uniform sampler2D tex;void main(){gl_FragColor=texture2D(tex,uv);}']]){
  const s=gl.createShader(type);gl.shaderSource(s,code);gl.compileShader(s);gl.attachShader(program,s)
 }
 gl.linkProgram(program);if(!gl.getProgramParameter(program,gl.LINK_STATUS))return null;
 gl.useProgram(program);

 const attr=gl.getAttribLocation(program,'a'),buf=gl.createBuffer(),textures=new Map();
 gl.bindBuffer(gl.ARRAY_BUFFER,buf);gl.enableVertexAttribArray(attr);gl.vertexAttribPointer(attr,4,gl.FLOAT,false,0,0);
 gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL,true);
 return (l,im)=>{
  const w=im.width,h=im.height,pad=l.shin?Math.ceil(l.shin.width*1.7):l.limb?Math.ceil(l.limb.span*.85):l.freedom?Math.ceil(Math.abs(l.bend)*4)+3:Math.ceil(Math.min(h*.45,Math.abs(l.bend)*2))+2;
  const width=w+2*pad,height=h+2*pad;
  if(gl.isContextLost()||Math.max(width,height)>gl.getParameter(gl.MAX_TEXTURE_SIZE))return false;
  if(surface.width!==width||surface.height!==height){surface.width=width;surface.height=height}

  gl.viewport(0,0,width,height);gl.clear(gl.COLOR_BUFFER_BIT);
  if(!textures.has(l)){
   const tex=gl.createTexture();textures.set(l,tex);gl.bindTexture(gl.TEXTURE_2D,tex);
   for(const p of [gl.TEXTURE_WRAP_S,gl.TEXTURE_WRAP_T])gl.texParameteri(gl.TEXTURE_2D,p,gl.CLAMP_TO_EDGE);
   gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.LINEAR);
   gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA,gl.RGBA,gl.UNSIGNED_BYTE,im)
  }else gl.bindTexture(gl.TEXTURE_2D,textures.get(l));
  if(l.skin)gl.texSubImage2D(gl.TEXTURE_2D,0,0,0,gl.RGBA,gl.UNSIGNED_BYTE,im);
  const bones=[{x:w/2,y:0,s:0,c:1}];
  for(const q of dynamics.get(l)||[]){
   const b=bones[bones.length-1],a=Math.max(-.38,Math.min(.38,q.x*l.bend/h*bones.length*.4));
   bones.push({x:b.x+b.s*h/4,y:b.y+b.c*h/4,s:Math.sin(a),c:Math.cos(a)})
  }
  const grid=[],vertices=[];
  const rows=l.skin?42:l.freedom?.length===2009?48:24;
  for(let j=0;j<=rows;j++){
   const v=j/rows,i=Math.min(3,Math.floor(v*4)),f=v*4-i;
   const cols=l.skin?36:l.shin||l.limb?28:l.panel||l.soft||l.joint?32:rows===48?40:l.flow?20:4;
   for(let k=0;k<=cols;k++){
    const u=k/cols,x=(u-.5)*w;
    let X=pad,Y=pad;
    if(l.skin){const p=skinPoint(u*w,v*h);X+=p[0];Y+=p[1]}else if(l.panel){
     const m=l.panel,weight=m.weights[j*33+k]/255*(l.gain??1);
     const [ax,ay]=m.start,vx=m.end[0]-ax,vy=m.end[1]-ay;
     const len=Math.hypot(vx,vy),nx=vx/len,ny=vy/len;
     const px=l.x+u*w-ax,py=l.y+v*h-ay;
     const along=(px*nx+py*ny)/len,across=(px*ny-py*nx)/m.width;
     let tangent,normal;
     if(m.kind==='waist'){
      const twist=spine.x-pelvis.x;
      tangent=.068*twist*(1.1-along)+.025*pelvis.x;
      normal=.048*twist*across-.012*turn*(1-along)
     }else{
      const q=thighs[+(m.side>0)],bend=Math.sin(Math.PI*clamp01(along));
      tangent=.09*q.x*bend+.035*pelvis.x*(1-along);
      normal=-.042*q.x*m.side*bend-.009*q.v*across
     }
     X+=u*w+m.width*weight*(ny*tangent+nx*normal);
     Y+=v*h+m.width*weight*(ny*normal-nx*tangent)
    }else if(l.shin){
     const {knee,ankle,width}=l.shin,{keys,len,delay}=shinClips.get(l);
     const x=l.x+u*w-knee[0],y=l.y+v*h-knee[1];
    const vx=ankle[0]-knee[0],vy=ankle[1]-knee[1];
     const along=(x*vx+y*vy)/(len*len);
     const phase=(rhythm*1.75/(2*Math.PI)+1-delay)%1;
     const gain=flying?Math.min(1.2,fx('sway')*(l.gain??1)):0;
     const flex=atKey(keys,phase)*gain*smooth((along-.18)/.43);
     const pivot=.29;
     const toe=(atKey(keys,(phase+.94)%1)-atKey(keys,phase))*gain*.48*smooth((along-.92)/.32);
     const ax=x-vx,ay=y-vy;
     const tx=vx+ax*Math.cos(toe)-ay*Math.sin(toe),ty=vy+ax*Math.sin(toe)+ay*Math.cos(toe);
     X+=u*w+(tx-pivot*vx)*Math.cos(flex)-(ty-pivot*vy)*Math.sin(flex)+pivot*vx-x;
     Y+=v*h+(tx-pivot*vx)*Math.sin(flex)+(ty-pivot*vy)*Math.cos(flex)+pivot*vy-y
    }else if(l.limb){
     const m=l.limb,arm=arms[m.index],s=m.direction;
     const px=l.x+u*w,py=l.y+v*h;
     const x=px-m.origin[0],y=py-m.origin[1];
     const amount=smooth((s*x+.025*m.span)/(.56*m.span));
     const drop=smooth((py-m.wrist[1])/(1.05*m.span));
     const theta=-s*arm.raise.x*amount*(l.gain??1)*(1-.56*drop);
     const at=Math.cos(theta),bt=Math.sin(theta);
     const hinge=Math.min(y,m.wrist[1]-m.origin[1]+.05*m.span);
     const wx=px-m.wrist[0],wy=py-m.wrist[1];
     const hand=smooth((s*wx/m.span+.19)/.27)*(1-smooth((Math.abs(wy)/m.span-.21)/.19));
     const flex=s*hand*arm.wrist.x*(l.gain??1);
     X+=wx*(Math.cos(theta+flex)-at)-wy*(Math.sin(theta+flex)-bt);
     Y+=wx*(Math.sin(theta+flex)-bt)+wy*(Math.cos(theta+flex)-at);
     const train=(y-hinge)*drop;
     const late=s*(arm.cuff.x*.16-.052*arm.cuff.v)*(.32+.68*amount)*(l.gain??1);
     const settleFold=drop*drop*arm.cuff.v*(l.gain??1)*m.span*.046*Math.sin(4*u+.75);
     X+=u*w+x*(at-1)-hinge*bt+train*Math.sin(late);
     Y+=v*h+x*bt+hinge*(at-1)+train*(Math.cos(late)-1)+settleFold
    }else if(l.joint){
     const m=l.joint,weight=m.weights[j*33+k]/255;
     X+=u*w;Y+=v*h;
     const gain=fx(m.kind)*(l.gain??1);
     if(m.kind==='custom'){
      const wave=weight*gain*Math.sin(t*4/m.period+l.phase*Math.PI/180);
      X+=wave*w*m.move[0];Y+=wave*h*m.move[1]
     }else if(m.kind!=='ribbon'){
      const [gx,gy]=l.pivot,theta=weight*gain*(m.kind==='pendant'?.068*tiltShift+.009*air:.006*(lean+.38*turn));
      const rx=l.x+u*w-gx,ry=l.y+v*h-gy;
      X+=rx*(Math.cos(theta)-1)-ry*Math.sin(theta);
      Y+=ry*(Math.cos(theta)-1)+rx*Math.sin(theta)
     }else{
      const [ax,ay]=m.axis,chain=ribbons.get(l);
      const pos=Math.min(3.999,Math.max(0,2+4*((u-.5)*ax+(v-.5)*ay)));
      const n=Math.floor(pos),q=chain[n].x*(1-pos+n)+chain[n+1].x*(pos-n);
      const travel=gain*weight*Math.min(7,m.length*.023)*q;
      X-=ay*travel;Y+=ax*travel
     }
    }else if(l.soft){
     const raw=l.soft.field?.[j*33+k]??l.soft.weights[j*33+k]/255;
     const weight=raw*(1.22-.22*raw);
     const [nx,ny]=l.soft.down||[0,1],px=(u-(l.soft.axis??l.soft.split??.5))*w,py=(v-(l.soft.vertical??l.soft.centerY??.65))*h;
     const side=(px*ny-py*nx)/w,f=smooth(.5+side*4);
     const lower=smooth(.5+2*(px*nx+py*ny)/h);
     const local=sides[0].x*(1-f)+sides[1].x*f;
     const gain=fx('inertia'),response=.72*local+.88*lift+lower*(.58*(settling.x-lift)+.78*(rim.x-lift));
     const compression=Math.tanh((speed*.08+.82*(lift-rim.x)+.06*(sides[0].v*(1-f)+sides[1].v*f))*gain);
     const poseKey=atKey(recoilKeys,Math.max(0,(recoilTime-.09*lower)/(1-.09*lower)))*recoilDrive;
     const motion=Math.tanh(gain*(.68*response-.13*turn+poseKey*(.45+.62*lower)));
     const extent=weight*Math.min(l.soft.scale*.186,h*.137)*rig.chest;
     const radial=side-.38*(2*f-1)*l.soft.scale/w;
     const glide=Math.tanh(gain*(lateral.x-.022*lateral.v+.38*spine.x-.14*spine.v));
     const edge=Math.hypot(radial*w,px*nx+py*ny)/Math.max(l.soft.scale*.32,l.soft.radius||l.soft.scale*.35);
     const edgeDrive=smooth((edge-.24)/.68);
     const squash=(.12*compression+.10*poseKey*gain)*weight*rig.chest*(.65+.55*edgeDrive);
     const radius=radial*w, height=px*nx+py*ny;
     // Reciprocal normal/tangent scales preserve local area at maximum compression.
     const bulge=radius*squash, flatten=-height*squash/(1+squash);
     X+=ny*bulge+nx*flatten;
     Y+=ny*flatten-nx*bulge;
     const across=glide*(.36+.18*lower)+radial*(.35*compression-.5*motion);
     const contour=(l.soft.contour?.[j*33+k]??0)/255;
     const ridge=contour*lower*Math.tanh(gain*(1.24*(rim.x-settling.x)-.08*speed+.38*poseKey));
     const edgeLag=Math.tanh(gain*(rim.x-lift+.14*spine.v*(2*f-1)));
     const along=ridge+.52*edgeLag*edgeDrive*lower+motion*(.58+.34*lower+.34*edgeDrive)-.14*(lower-.5)*compression+(.16*glide+.22*shoulders.x)*(2*f-1);
     const outward=across+ridge*radial*1.6;
     X+=u*w+extent*(ny*outward+nx*along);
     Y+=v*h+extent*(ny*along-nx*outward);
    }else for(const m of [i,i+1]){
     const b=bones[m],a=m===i?1-f:f,y=h*(v-m/4);
     X+=a*(b.x+b.c*x+b.s*y);Y+=a*(b.y-b.s*x+b.c*y)
    }
    if(l.flow){
     // Anchor feet and centre, let the outside silhouette trail the spine.
     const edge=Math.pow(2*u-1,2),f=l.parent===null?Math.sin(v*Math.PI):edge*v;
     X=pad+u*w+(X-pad-u*w)*f*(.12+.88*edge)+l.bend*f*(l.parent===null?1-v:1)*wind;
     Y=pad+v*h+(Y-pad-v*h)*f*edge;
     if(l.parent!==null){
      const side=u*2-1,tip=v*v*(.32+.68*Math.abs(side));
      const wave=seconds*2.23-v*3+side*1.25+l.phase*Math.PI/180;
      const trail=dynamics.get(l)[i].x;
      X+=l.bend*tip*(.57*trail+.42*wind+.24*Math.sin(wave)+.08*Math.sin(2.4*wave+u*7));
      Y+=l.bend*tip*(.34*Math.cos(wave)+.18*side*trail)
     }
    }
    if(l.freedom){
     const pin=fx('hair')*(l.gain??1)*l.freedom[j*(cols+1)+k]/255;
     const x0=pad+u*w,y0=pad+v*h;
     const outward=Math.tanh((l.x+u*w-faceX)/Math.max(1,c.width*.18));
     const bloom=Math.tanh(spread.x-(.13+.18*v)*spread.v);
     const arc=bloom*outward*smooth(v*1.6);
     X+=l.bend*arc*(1.28+.26*Math.cos(l.phase*Math.PI/180));
     Y-=l.bend*arc*outward*(.34+.42*v);
     const strand=seconds*2.62-5*v+Math.sin(u*17)+u*8;
     const drift=Math.sin(strand)*.12+Math.sin(strand*1.57+u*11)*.055;
     X+=l.bend*(.18*dynamics.get(l)[i].x+drift+.19*depthState.v*(.5-u));
     Y+=l.bend*(.09*Math.sin(strand+.7)-.13*depthState.v)*v;
     X=x0+(X-x0)*pin*Math.min(1,(l.x+u*w)/pad,(c.width-l.x-u*w)/pad);
     Y=y0+(Y-y0)*pin*Math.min(1,(l.y+v*h)/pad,(c.height-l.y-v*h)/pad)
    }
    grid.push([X/width,Y/height,u,v]);
    const r=grid.length-1;
    if(j&&k)for(const z of [r-cols-2,r-cols-1,r,r-cols-2,r,r-1])vertices.push(...grid[z])
   }
  }
  gl.bufferData(gl.ARRAY_BUFFER,new Float32Array(vertices),gl.STREAM_DRAW);gl.drawArrays(gl.TRIANGLES,0,vertices.length/4);
  ctx.drawImage(surface,l.x-pad,l.y-pad);return true
 }
}
const attachedShins=(rootBody?.frame?.shins||[]).filter(([,ankle,width])=>
 ![...shinClips.keys()].some(l=>Math.hypot(l.shin.ankle[0]-ankle[0],l.shin.ankle[1]-ankle[1])<width));
const localMesh=rig.layers.some(l=>l.panel||l.soft||l.joint||l.limb||l.shin)?meshRenderer():null;
const mesh=rig.layers.some(l=>l.bend)?meshRenderer():null;
const bodyMode=rig.pose||'auto', sideOn=bodyMode==='side', seated=bodyMode==='float_seat', flying=seated||bodyMode==='float';
const crouch=bodyMode==='crouch', reclined=bodyMode==='recline';
const sheet=document.createElement('canvas');
const bodyGrid={x:0,y:0,bend:0,skin:true};
const skin=rootBody&&(eyeLine.length||bodyMode!=='auto')?meshRenderer():null;
const layerCtx=skin?sheet.getContext('2d'):null;
if(skin){sheet.width=c.width;sheet.height=c.height}
const eyeY=eyeLine.length?eyeLine.reduce((s,l)=>s+l.y+l.height/2,0)/eyeLine.length:c.height*.17;

const anatomy=rootBody?.frame;
const arms=anatomy?[5,6].map((index,i)=>{
 const k=anatomy.joints,a=k[index],b=k[index+2],d=k[index+4],w=anatomy.width;
 const quality=smooth((Math.min(a[2],b[2],d[2])-.10)/.31);
 const free=smooth((Math.hypot(d[0]-faceX,d[1]-eyeY)/w-.37)/.6);
 const extended=smooth(Math.hypot(d[0]-a[0],d[1]-a[1])/w);
 const planted=reclined&&d[1]>k[11][1]||crouch||sideOn;
 return {a,b,d,w,detached:rig.layers.some(l=>l.limb?.index===i),wrist:{x:0,v:0},raise:{x:0,v:0},cuff:{x:0,v:0},sign:i?1:-1,limit:quality*free*extended*(planted?.12:1),upper:{x:0,v:0},fore:{x:0,v:0}};
}):[];
function driveArms(dt){
 for(const arm of arms){
  const s=arm.sign,z=rhythm%23.8;
  const reach=s>0?gesture(z,1.7,.91,.78,1.48)+.56*gesture(z,16.8,1,.92,1.6):gesture(z,8.8,1.36,1.1,1.66);
  const g=fx('arms')*arm.limit;
  const liftCue=gesture(z,1.05,.84,.36,1.22)+.73*gesture(z,8.6,1.22,.32,1.5)+.94*gesture(z,16.4,.72,.51,1.6);
  arm.brake=spring(arm.raise,Math.min(.95,fx('arms')*liftCue*.77*Math.min(1.15,arm.limit*3)),93,15,dt);
  spring(arm.wrist,.38*arm.raise.x-.095*arm.raise.v,78,11,dt);
  spring(arm.cuff,arm.raise.x-.27*arm.raise.v,53,7.9,dt);
  spring(arm.upper,g*(.025*shoulders.x+s*.041*reach-.012*turn),67,12,dt);
  spring(arm.fore,g*s*(.08*reach-.014*turn+.023*lookAt)-.2*arm.upper.v,54,10,dt)
 }
}
function segmentWeight(x,y,a,b,w){
 const dx=b[0]-a[0],dy=b[1]-a[1],s=clamp01(((x-a[0])*dx+(y-a[1])*dy)/(dx*dx+dy*dy+1));
 return 1-smooth((Math.hypot(x-a[0]-s*dx,y-a[1]-s*dy)/w-.11)/.36)
}
function limbMotion(x,y){
 let dx=0,dy=0;
 for(const arm of arms){
  const {a,b,d,w}=arm;
  const distal=segmentWeight(x,y,b,d,w),proximal=segmentWeight(x,y,a,b,w);
  const anchor=smooth((Math.hypot(x-faceX,y-eyeY)/w-.37)/.32);
  const r=arm.upper.x*Math.max(proximal,distal)*anchor;
  const f=arm.fore.x*distal*anchor;
  const mx=-(y-a[1])*r-(y-b[1])*f,my=(x-a[0])*r+(x-b[0])*f;
  const gain=.75/Math.hypot(1,Math.hypot(mx,my)/(.115*w));
  dx+=mx*gain;dy+=my*gain;
 }
 return [dx,dy]
}
let chain=[];
function updateBody(){
 const W=c.width,H=c.height,span=sideOn?W:H;
 const z=rhythm*1.75+.19*Math.sin(.93*rhythm);
 const sway=fx('sway'),bob=flying?sway*(.005*Math.sin(z)+.001*Math.sin(z*2-.7)):0;
 const drift=flying?sway*.007*Math.sin(.61*z):0;
 const leg=flying?sway*(seated?.009:.006)*Math.sin(.68*z-.96)+.009*shoulders.x-.006*shoulders.v:0;
 const reach=arms.reduce((v,arm)=>v+(arm.detached?Math.sign(arm.d[0]-arm.a[0])*arm.raise.x:0),0);
 const shift=.006*shoulders.x+.006*reach;
 const support=sideOn?.49:crouch?.54:reclined?.55:seated?.58:.56;
 const breath=turn*.005, swing=.010*lean, nod=.006*lookAt;
 const damping=crouch?.62:reclined?.74:sideOn?.45:1;
 const dir=faceX<W/2?1:-1;
 const head=sideOn?(dir>0?faceX/W:1-faceX/W):eyeY/H;
 const joints=rootBody?.frame?.joints;
 const hip=joints&&!sideOn?Math.max(head+.20,Math.min(.76,(joints[11][1]+joints[12][1])/(2*H))):Math.max(head+.22,support);
 const rib=joints&&!sideOn?Math.min(hip-.08,Math.max(head+.07,(joints[5][1]+joints[6][1])/(2*H)+.05)):head+.41*(hip-head);
 // Translate the load-bearing chain together, then bend around each local joint.
 const scale=Math.min(.35,hip-head)*Math.min(1,Math.max(0,sway));
 const carry=scale*.105*Math.tanh(pelvis.x);
 const follow=scale*.068*Math.tanh(spine.x);
 const sink=scale*.022*pelvis.x*pelvis.x;
 // Carry the skull with the rib cage. Bound relative travel by the available neck span.
 const ribX=swing+.0016*rollVel+shift*.56+.62*carry+.78*follow;
 const ribY=-breath-.004*depthState.x;
 const ribAngle=.014*lean+.024*shoulders.x-.042*reach;
 const neck=rib-head;
 const tilt=.016*Math.tanh(lookAt-.55*lean-.3*shoulders.x);
 const relative=neck*.065*Math.tanh((nod-.18*shift)/(neck*.065));
 chain=[
  [head,damping*(ribX+relative+neck*(ribAngle+tilt)*.55),ribY+neck*.012*Math.tanh(rollVel),ribAngle*.72+tilt],
  [rib,damping*ribX,ribY,ribAngle],
  [rib+.58*(hip-rib),damping*(swing*.62+.85*carry+follow),-breath*.45+sink*.68,.047*spine.x],
  [hip, (sideOn||reclined?0:swing*.32+shift*(flying?.92:.5)+carry), sink+(crouch?-breath*.48:0), seated?-.013*lean:.029*pelvis.x],
  [hip+.17,leg*.32+carry*(flying?.76:.32),leg*.16+sink*.32,0],
  [Math.max(.93,hip+.27),leg-.002*rollVel*(flying?1:0),leg*.45,flying?-.035*shoulders.x:0]
 ].map(([a,x,y,r])=>[a,span*(drift+x),span*(bob+y),r*damping]);
}
function skinPoint(x,y){
 const W=c.width,H=c.height,dir=faceX<W/2?1:-1;
 const a=sideOn?(dir>0?x/W:1-x/W):y/H;
 let i=0;while(i<chain.length-2&&a>chain[i+1][0])i++;
 const b=chain[i],d=chain[i+1],u=smooth((a-b[0])/(d[0]-b[0]));
 const mix=k=>b[k]+(d[k]-b[k])*u;
 const contact=sideOn?1-smooth((y/H-.47)/.22):reclined?1-smooth((a-chain[1][0])/(chain[3][0]-chain[1][0])):1;
 const center=anatomy&&!sideOn?(anatomy.joints[11][0]+anatomy.joints[12][0])*.5:faceX;
 const r=mix(3),axis=sideOn?y-eyeY:x-(faceX+(center-faceX)*smooth((a-chain[1][0])/(chain[3][0]-chain[1][0])));
 let weight=contact;
 for(const [px,py,radius] of rig.pins||[])weight*=smooth(Math.hypot(x-px*W,y-py*H)/(radius*Math.min(W,H)));
 const margin=flying?.068:rootBody.fullBleed?.026:0;
 // Shoulder tilt settles before the lower cloth and suspended legs.
 let [ax,ay]=limbMotion(x,y);
 const outer=smooth((Math.abs(axis)/(sideOn?H:W)-.10)/.23);
 const drape=sideOn||reclined||crouch?0:outer*smooth((a-chain[0][0])/.12)*(1-smooth((a-chain[3][0])/.16));
 if(anatomy&&!sideOn&&!crouch&&!reclined){
  const w=anatomy.width;
  for(const arm of arms){
   const dir=Math.sign(arm.d[0]-arm.a[0]);
   const along=(y-arm.d[1])/w;
   const outer=dir*(x-faceX)/w;
   const cuff=smooth((outer-.3)/.64)*(1-smooth((outer-1.25)/.94))*smooth((along+.3)/.87)*(1-smooth((along-2.18)/.86));
   const impulse=arm.upper.x+.6*arm.fore.x-.11*arm.fore.v;
   ax-=cuff*w*(.68*impulse+.055*shoulders.x-.022*shoulders.v);
   ay+=cuff*w*dir*.61*impulse
  }
  if(flying){
   for(const [knee,ankle,width] of attachedShins){
    const vx=ankle[0]-knee[0],vy=ankle[1]-knee[1];
    const px=x-knee[0],py=y-knee[1],len=Math.hypot(vx,vy);
    const u=(px*vx+py*vy)/(len*len+1);
    const band=Math.abs(px*vy-py*vx)/(len+1);
    const blend=smooth((u-.04)/.58)*(1-smooth((u-1.32)/.76))*(1-smooth((band/width-.36)/.87));
    const phase=rhythm*1.75-.48+.2*Math.sin(.93*rhythm)-.27*u;
    const sweep=Math.abs(vx)/len;
    const angle=blend*fx('sway')*(.3+.9*sweep)*(.084*Math.sin(phase+1.7*sweep)-.032*Math.sin(2*phase-.4));
    ax+=px*(Math.cos(angle)-1)-py*Math.sin(angle);
    ay+=py*(Math.cos(angle)-1)+px*Math.sin(angle)
   }
   const t=smooth((a-chain[3][0])/.32);
   const free=smooth((a-chain[3][0]-.045)/.24);
   const arc=rhythm*1.69-.82*t+.22*Math.sin(.53*rhythm);
   const bend=fx('sway')*(.006*Math.sin(arc)+.004*Math.sin(arc*.53+.7));
   const bias=Math.tanh(axis/w);
   ax+=H*free*(bend+.006*bias*Math.sin(arc-.85)*fx('sway'));
   ay+=H*free*(.55*bend*bias+.009*Math.cos(arc)*fx('sway'))
  }
 }
 // Rotate around the neck in both dimensions. Maintain a rigid facial
 // plane above the eyes and blend into the shoulder field below the jaw.
 const neckSpan=chain[1][0]-chain[0][0];
 const skull=1-smooth((a-chain[0][0])/(neckSpan*.94));
 if(!sideOn&&skull>0){
   const theta=chain[0][3],lateral=x-faceX,vertical=y-eyeY;
   const sn=Math.sin(theta),cs=Math.cos(theta)-1;
   ax+=skull*(cs*lateral-sn*vertical);
   ay+=skull*(cs*vertical+(sn-r)*lateral)
 }
 if(facePlane&&!sideOn){
   // Project a shallow convex facial surface in the tilted eye frame.
   // Vanishing edge velocity keeps the silhouette and the neck continuous.
   const {span,nx,ny,yaw,pitch}=facePlane;
   const u=((x-faceX)*nx+(y-eyeY)*ny)/span,v=((y-eyeY)*nx-(x-faceX)*ny)/span;
   const z=1-(u/1.18)**2-((v-.08)/1.24)**2;
   if(z>0){
     const k=span*z*z,tx=.36*Math.tanh(yaw.x),ty=.22*Math.tanh(pitch.x);
     const du=k*(tx-.5*tx*tx*u),dv=k*(ty-.5*ty*ty*v);
     ax+=nx*du-ny*dv;ay+=ny*du+nx*dv;
   }
 }
 const follow=drape*W*(.009*shoulders.x-.004*shoulders.v);
 const rise=drape*H*.012*Math.tanh(6*axis/W)*depthState.x;
 return [x+margin*(W*.5-x)+weight*(mix(1)-(sideOn?axis*r:0)+follow+ax),y+margin*(H*.5-y)+weight*(mix(2)+(sideOn?0:axis*r)+rise+ay)];
}
const lashes=new WeakMap();
function lashProfile(im,tilt){
 if(lashes.has(im))return lashes.get(im);
 const tile=document.createElement('canvas'),w=tile.width=im.width,h=tile.height=im.height;
 const g=tile.getContext('2d');
 g.translate(w/2,h*.55);g.rotate(-tilt);g.drawImage(im,-w/2,-h*.55);
 const pixels=g.getImageData(0,0,w,h).data,samples=[];
 for(let x=0;x<w;x++){
  let best=256;
  for(let y=0;y<h*.51;y++){
   const i=(y*w+x)*4;
   if(pixels[i+3]<128)continue;
   const [r,b,c]=pixels.subarray(i,i+3),lum=.3*r+.59*b+.11*c;
   if(lum<best){samples[x]={lum,r,b,c};best=lum}
  }
 }
 const sorted=samples.filter(Boolean).sort((a,b)=>a.lum-b.lum);
 const ink=sorted[Math.floor(sorted.length*.22)];
 const result=ink&&ink.lum<195?{color:'rgb('+[ink.r,ink.b,ink.c].join(',')+')',samples,ink:ink.lum}:null;
 lashes.set(im,result);return result
}
const pupils=new WeakMap();
function pupil(im){
 if(pupils.has(im))return pupils.get(im);
 const tile=document.createElement('canvas'),w=tile.width=im.width,h=tile.height=im.height;
 const g=tile.getContext('2d');g.drawImage(im,0,0);
 const data=g.getImageData(0,0,w,h).data;
 let total=0,x=0,y=0;
 for(let j=Math.floor(.35*h);j<.73*h;j++)for(let i=Math.floor(.19*w);i<.81*w;i++){
  const p=4*(j*w+i),weight=Math.max(0,152-(data[p]+2*data[p+1]+data[p+2])/4)*data[p+3]/255;
  total+=weight;x+=weight*i;y+=weight*j
 }
 if(total<2*w*h){pupils.set(im,null);return null}
 x/=total;y/=total;
 const grad=g.createRadialGradient(x,y,h*.09,x,y,Math.min(w*.31,h*.39));
 grad.addColorStop(0,'black');grad.addColorStop(1,'transparent');
 g.globalCompositeOperation='destination-in';g.fillStyle=grad;g.fillRect(0,0,w,h);
 pupils.set(im,tile);return tile
}
function gaze(l,im){
 const w=im.width,h=im.height;
 if(w<16||w<h*.55)return;
 const iris=pupil(im);if(!iris)return;
 const look=lookAt;
 const move=fx('gaze')*w*.032*look;
 ctx.drawImage(iris,l.x+move,l.y+fx("gaze")*dy*h*.028)
}
function eyelid(l,im){
 const beat=(rhythm*1.48+2+.19*Math.sin(seconds*.45))%(6*Math.PI);
 const blinkAt=center=>{const delta=beat-center;return Math.max(0,1-Math.abs(delta)/(delta<0?.16:.27))};
 const closure=Math.max(blinkAt(Math.PI),blinkAt(3.35*Math.PI),blinkAt(3.35*Math.PI+.53)*.81,blinkAt(5.1*Math.PI));
 const open=clamp01(1-fx('blink')*Math.abs(l.blink)*closure*closure*(3-2*closure));
 if(open>=1)return;
 const x=l.x,y=l.y+im.height*.55,w=im.width,h=im.height*open;
 const tilt=l.tilt||0;
 ctx.translate(x+w/2,y);ctx.rotate(tilt);ctx.translate(-x-w/2,-y);
 if(open<.85){
  const profile=lashProfile(im,tilt),left=rig.layers.some(other=>other.blink&&other.x>x);
  ctx.save();ctx.globalAlpha=Math.min(1,(.85-open)/.45);
  ctx.fillStyle=profile?.color||'#473238';
  const a=[],b=[];
  for(let k=0;k<=32;k++){
   const u=k/32,outer=left?1-u:u,arch=4*u*(1-u);
   const px=x+w*(.06+.88*u),py=y+im.height*((.084-.59*open)*arch-.09*outer**5);
   const s=profile?.samples[Math.round(u*(w-1))];
   const density=s?Math.min(1,(profile.ink+85-s.lum)/85):.45;
   const thick=Math.max(1,im.height*.092)*Math.sqrt(arch)*(.45+.4*outer+.35*Math.max(0,density));
   a.push([px,py-thick*.5]);b.push([px,py+thick*.5])
  }
  ctx.beginPath();for(const pt of a.concat(b.reverse()))ctx.lineTo(...pt);
  ctx.closePath();ctx.fill();ctx.restore()
 }
 ctx.beginPath();ctx.moveTo(x,y);
 ctx.quadraticCurveTo(x+w*.5,y-h*1.45,x+w,y);
 ctx.quadraticCurveTo(x+w*.5,y+h*1.35,x,y);
 ctx.closePath();ctx.clip();
 ctx.translate(x+w/2,y);ctx.rotate(-tilt);ctx.translate(-x-w/2,-y)
}
function transform(l){
 if(l.parent!==null)transform(byName.get(l.parent));
 if(l===active())inv=ctx.getTransform().inverse();
 const [x,y]=l.pivot;const wave=l.parent===null&&l.breath?turn:Math.sin(t+l.phase*Math.PI/180);
 ctx.translate(x+dx*l.depth,y+dy*l.depth);
 const full=l===rootBody;
 if(full&&ctx===layerCtx){ctx.rotate(l.angle*Math.PI/180*Math.sin(t+l.phase*Math.PI/180));ctx.translate(-x,-y);return}
 const stretch=l.breath*(full?1.56*(wave+(l.fullBleed?1.4:0)):fx('breath')*wave);
 const sway=full?lean*.024:0;
 if(full){
  const dx0=c.width*(l.fullBleed?.009:.002)*lean;
  ctx.translate(dx0,0);
  if(l.fullBleed)ctx.scale(1+.036*travel,1+.005*travel)
 }
 ctx.transform(1+.12*stretch,-sway*.62,-sway,1+stretch,0,0);
 ctx.rotate(l.angle*Math.PI/180*Math.sin(t+l.phase*Math.PI/180));ctx.translate(-x,-y)
}
c.onclick=e=>{if(!anchorEdit.checked||wall||!inv||active().locked)return;const r=c.getBoundingClientRect(),x=(e.clientX-r.left)*c.width/r.width,y=(e.clientY-r.top)*c.height/r.height;
 let u=x,v=y;
 if(skin&&chain.length)for(let i=0;i<5;i++){const [a,b]=skinPoint(u,v);u+=x-a;v+=y-b}
 const p=new DOMPoint(u,v).matrixTransform(inv);active().pivot=[p.x,p.y]};
function glints(l,front=false){
 if(!l.lights&&!l.streaks)return;
 ctx.save();ctx.globalCompositeOperation='screen';
 function shine(x,y,r,alpha){
  if(alpha<.015)return;
  const glow=ctx.createRadialGradient(x,y,0,x,y,r);
  glow.addColorStop(0,'#fff');glow.addColorStop(.22,'#fff5d875');glow.addColorStop(1,'#fff0');
  ctx.globalAlpha=Math.min(1,alpha*fx('lights'));ctx.fillStyle=glow;ctx.fillRect(x-r,y-r,2*r,2*r)
 }
 if(!front) (l.lights||[]).forEach(([x,y],i)=>{
  const a=Math.pow(.5+.5*Math.sin(t*(1.2+i*.075)+i*2.4),9);
  shine(x,y,c.width*.022,.76*a);
  if(a>.65){
   ctx.save();ctx.translate(x,y);ctx.rotate(.25+.1*Math.sin(t));
   ctx.scale(.17,1);shine(0,0,c.width*.018,(a-.65)*1.9);ctx.restore()
  }
 });
 if(front)for(const [x,y,u,v] of l.streaks||[]){
  const grip=rig.layers.find(g=>g.parent===l.name&&g.joint?.kind==='grip');
  const cycle=(seconds+.58)%5.7;
  if(cycle>2.25)continue;
  const f=smooth(cycle/2.25),energy=Math.sin(Math.PI*f)**1.6;
  ctx.save();
  if(grip){
   const [gx,gy]=grip.pivot;
   ctx.translate(gx,gy);ctx.rotate(.006*(lean+.38*turn)*fx('grip')*(grip.gain??1));ctx.translate(-gx,-gy)
  }
  ctx.translate(x+(u-x)*f,y+(v-y)*f);
  ctx.rotate(Math.atan2(v-y,u-x));
  const r=Math.min(c.width*.048,Math.hypot(u-x,v-y)*.13);
  shine(0,0,r,.95*energy);
  ctx.save();ctx.scale(1.85,.12);shine(0,0,r,energy);ctx.restore();
  ctx.scale(.09,.58);shine(0,0,r,.63*energy**4);
  ctx.restore()
 }
 ctx.restore()
}
function draw(now){
 if(now-last<32){requestAnimationFrame(draw);return}
 if(running){settle(Math.min(80,now-last)/1000);for(const l of rig.layers)if(l.bend)advance(l,Math.min(80,now-last)/1000);t+=Math.min(80,now-last)*Math.PI/2000;const follow=1-Math.exp(-Math.min(80,now-last)/125);dx+=(mx-dx)*follow;dy+=(my-dy)*follow}last=now;ctx=screenCtx;if(skin)updateBody();ctx.clearRect(0,0,c.width,c.height);
 for(const l of rig.layers){if(skin&&!l.locked&&ctx===screenCtx){ctx=layerCtx;ctx.clearRect(0,0,c.width,c.height)}ctx.save();transform(l);const im=imgs.get(l);
 if(l.panel&&im.naturalWidth&&localMesh&&localMesh(l,im)){ctx.restore();continue}
 if(l.shin&&im.naturalWidth&&localMesh&&localMesh(l,im)){ctx.restore();continue}
 if(l.limb&&im.naturalWidth&&localMesh&&arms[l.limb.index]&&localMesh(l,im)){ctx.restore();continue}
 if(l.joint){if(im.naturalWidth&&localMesh&&fx(l.joint.kind)&&l.gain!==0)localMesh(l,im);ctx.restore();continue}
 if(l.ambient){
  const margin=fx('ambient')*c.width*.003;
  ctx.translate(margin*(Math.sin(t*.42)*.6+dx*.35-1),margin*(dy*.4-1));
  ctx.scale(1+2*margin/c.width,1+2*margin/c.height)
 }
 if(l.soft){if(im.naturalWidth&&rig.chest&&!strength.disabled&&localMesh)localMesh(l,im);else if(im.naturalWidth&&l.soft.surface)ctx.drawImage(im,l.x,l.y);ctx.restore();continue}if(im.naturalWidth&&l.blink)eyelid(l,im);if(im.naturalWidth&&l.bend&&mesh&&mesh(l,im)){ctx.restore();continue}if(im.naturalWidth && l.bend&&!l.flow){
    const step=Math.max(1,Math.ceil(im.height/128));
    for(let y=0;y<im.height;y+=step){
      const f=y/im.height,h=Math.min(step,im.height-y);
      const shift=l.bend*f*f*Math.sin(t+l.phase*Math.PI/180-f*1.6);
      ctx.drawImage(im,0,y,im.width,h,l.x+shift,l.y+y,im.width,h)
    }
 }else if(im.naturalWidth)ctx.drawImage(im,l.x,l.y);if(im.naturalWidth&&l.blink&&fx("gaze"))gaze(l,im);glints(l);ctx.restore()}
 if(fx('lights'))for(const l of rig.layers)if(l.streaks?.length){
  ctx.save();transform(l);glints(l,true);ctx.restore()
 }
 if(anchorEdit.checked&&!wall&&!active().locked){ctx.save();transform(active());ctx.beginPath();ctx.arc(...active().pivot,Math.max(2,c.width/120),0,7);ctx.fillStyle='#ff8855';ctx.fill();ctx.restore()}
 if(ctx===layerCtx){ctx=screenCtx;if(!skin(bodyGrid,sheet))ctx.drawImage(sheet,0,0)}
 requestAnimationFrame(draw)
}requestAnimationFrame(draw)
</script>"""
