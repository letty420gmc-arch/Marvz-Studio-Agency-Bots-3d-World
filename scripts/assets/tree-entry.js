import * as THREE from "three"; import {GLTFExporter} from "three/examples/jsm/exporters/GLTFExporter.js"; import {Tree} from "@dgreenheck/ez-tree";
window.make=async(preset,seed,over)=>{const t=new Tree();t.loadPreset(preset);t.options.seed=seed;over&&eval(over)(t.options);t.generate();await new Promise(r=>setTimeout(r,2500));
{const g=t.leavesMesh.geometry,p=g.attributes.position,ix=[...g.index.array],keep=[],longest=t.options.leaves.size*3,d=(a,b)=>Math.hypot(p.getX(a)-p.getX(b),p.getY(a)-p.getY(b),p.getZ(a)-p.getZ(b));
 for(let i=0;i<ix.length;i+=3){const [a,b,c]=ix.slice(i,i+3);if(Math.max(d(a,b),d(b,c),d(a,c))<longest&&Math.min(p.getY(a),p.getY(b))>1)keep.push(a,b,c)}window.cut=(ix.length-keep.length)/3;g.setIndex(keep);}
 const info=JSON.stringify(t.options);
 const g=new THREE.Group();const b=t.branchesMesh,l=t.leavesMesh;
 const bm=new THREE.MeshStandardMaterial({name:"Bark",map:b.material.map,normalMap:b.material.normalMap,roughness:1,color:b.material.color});
 const lm=new THREE.MeshStandardMaterial({name:"Leaf",map:l.material.map,alphaTest:.5,side:2,roughness:.8,color:l.material.color});
 const B=new THREE.Mesh(b.geometry,bm),L=new THREE.Mesh(l.geometry,lm);B.name="bark";L.name="leaves";g.add(B,L);
 const box=new THREE.Box3().setFromObject(g);const h=box.max.y;g.scale.setScalar(1/h);
 const out=await new GLTFExporter().parseAsync(g,{binary:true,maxTextureSize:512});
 let s="";const u=new Uint8Array(out);for(let i=0;i<u.length;i+=32768)s+=String.fromCharCode(...u.subarray(i,i+32768));
 return {b64:btoa(s),h,tris:[b.geometry.index.count/3,l.geometry.index.count/3],info,cut:window.cut}}; window.ok=1;
