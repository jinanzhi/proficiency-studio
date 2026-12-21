'use strict';
const fs = require('node:fs');
const path = require('node:path');

function parseObj(text){
  const vertices=[], triangles=[];
  for(const line of text.split('\n')){
    const [type,...args]=line.split('#',1)[0].trim().split(/\s+/);
    if(type==='v'){
      const v=args.slice(0,3).map(Number);
      if(v.length!==3||!v.every(Number.isFinite)||vertices.length>=500000)throw Error('Invalid OBJ vertex');
      vertices.push(v);
    }else if(type==='f'){
      const face=args.map(token=>{
        const i=Number(token.split('/')[0]),v=vertices[i<0?vertices.length+i:i-1];
        if(!Number.isInteger(i)||!v)throw Error('Invalid OBJ face index '+i+' / '+vertices.length);
        return v;
      });
      for(let i=2;i<face.length;i++){
        if(triangles.length>=4500000)throw Error('OBJ too large');
        triangles.push(...face[0],...face[i-1],...face[i]);
      }
    }
  }
  if(!triangles.length)throw Error('Empty OBJ');
  return new Float32Array(triangles);
}
function previewGlb(root,file) {
  const obj=path.extname(file).toLowerCase()==='.obj';
  if(fs.statSync(file).size>(obj?16:64)*1024*1024)throw Error(obj?'OBJ > 16 MiB':'GLB > 64 MiB');
  let bytes=fs.readFileSync(file);
  if(obj)bytes=Buffer.from(parseObj(bytes.toString()).buffer);
  if(!obj&&(bytes.length<20||bytes.toString('ascii',0,4)!=='glTF'||bytes.readUInt32LE(4)!==2||
     bytes.readUInt32LE(8)!==bytes.length)) throw Error('Invalid GLB');
  const dir=path.join(root,'apps','glb-viewer');
  const libs=['build/three.min.js','examples/js/loaders/GLTFLoader.js','examples/js/controls/OrbitControls.js']
    .map(p=>fs.readFileSync(path.join(dir,p),'utf8')).join('\n');
  return {kind:'glb',html:'<!DOCTYPE html><meta http-equiv="Content-Security-Policy" content="default-src \'none\'; script-src \'unsafe-inline\'; style-src \'unsafe-inline\'; img-src blob: data:; connect-src blob: data:"><style>body{margin:0;background:radial-gradient(#fff,#e9e6df);font:16px system-ui}canvas{display:block}</style><body><script>'+
    libs.replace(/<\/script/gi,'<\\/script')+'\n;('+viewer.toString()+')("'+bytes.toString('base64')+'",'+obj+')</script>'};
}
function viewer(base64,isObj) {
  function fail(e){document.body.textContent='3D · '+e.message}
  window.onerror=msg=>fail({message:msg});
  const scene=new THREE.Scene(), camera=new THREE.PerspectiveCamera(40,1,.01,100);
  const renderer=new THREE.WebGLRenderer({antialias:true,alpha:true});
  renderer.outputEncoding=THREE.sRGBEncoding;
  renderer.setPixelRatio(Math.min(devicePixelRatio,2));
  document.body.appendChild(renderer.domElement);
  const controls=new THREE.OrbitControls(camera,renderer.domElement);
  controls.minDistance=.5;
  controls.maxDistance=12;
  scene.add(new THREE.HemisphereLight(0xffffff,0xb3afaa,.83));
  const rim=new THREE.DirectionalLight(0xb7d6ff,.56);
  rim.position.set(-2,2,-3);
  scene.add(rim);
  const light=new THREE.DirectionalLight(0xfff2de,1.1);
  light.position.set(3,4,5);
  scene.add(light);
  const draw=()=>renderer.render(scene,camera);
  controls.addEventListener('change',draw);
  function resize(){
    if(!innerWidth||!innerHeight)return;
    camera.aspect=innerWidth/Math.max(1,innerHeight);
    camera.fov=2*Math.atan(Math.tan(Math.PI/9)/Math.min(1,camera.aspect))*180/Math.PI;
    camera.updateProjectionMatrix();
    renderer.setSize(innerWidth,innerHeight);
    draw();
  }
  window.onresize=resize;
  function show(g){
    if(!innerWidth||!innerHeight){requestAnimationFrame(()=>show(g));return;}
    const obj=g.scene, sphere=new THREE.Box3().setFromObject(obj).getBoundingSphere(new THREE.Sphere());
    if(!(sphere.radius>0))return fail(Error('Empty model'));
    const group=new THREE.Group();
    group.add(obj);
    obj.position.sub(sphere.center);
    group.scale.setScalar(1/sphere.radius);
    scene.add(group);
    const size=new THREE.Box3().setFromObject(group).getSize(new THREE.Vector3());
    const longZ=size.z>size.x;
    camera.position.set(longZ?2.3:1.15,1.05,longZ?1.15:2.3);
    camera.lookAt(0,0,0);
    camera.updateMatrixWorld();
    const box=new THREE.Box3().setFromObject(group);
    const eye=camera.position.clone().normalize();
    const aspect=innerWidth/Math.max(1,innerHeight);
    const slope=Math.tan(Math.PI/9)/Math.min(1,aspect);
    let distance=0;
    for(const x of [box.min.x,box.max.x])for(const y of [box.min.y,box.max.y])for(const z of [box.min.z,box.max.z]){
      const p=new THREE.Vector3(x,y,z).applyQuaternion(camera.quaternion.clone().invert());
      distance=Math.max(distance,p.z+1.1*Math.max(Math.abs(p.x)/aspect,Math.abs(p.y))/slope);
    }
    camera.position.copy(eye.multiplyScalar(distance));
    controls.update();
    resize();
  }
  const buffer=Uint8Array.from(atob(base64),c=>c.charCodeAt(0)).buffer;
  if(!isObj)return new THREE.GLTFLoader().parse(buffer,'',show,fail);
  const geometry=new THREE.BufferGeometry();
  geometry.setAttribute('position',new THREE.BufferAttribute(new Float32Array(buffer),3));
  geometry.computeVertexNormals();
  show({scene:new THREE.Mesh(geometry,new THREE.MeshStandardMaterial({color:0x7799bb,side:THREE.DoubleSide}))});
}
module.exports={previewGlb,parseObj};
