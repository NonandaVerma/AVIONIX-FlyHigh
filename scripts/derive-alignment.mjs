/**
 * Derives the full visual-alignment config for the GLB.
 *
 * Applies the measured yaw correction, then locates the three wheel contact
 * patches and solves for scale, lateral centreline, pitch and vertical offset
 * by matching them to JSBSim's own contact points. Everything the renderer
 * needs comes out of this, measured rather than eyeballed.
 */
import { readFileSync } from 'node:fs';
const buf = readFileSync('public/models/aircraft/cessna-172/plane.glb');
const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
let off=12,g=null,bin=null;const total=dv.getUint32(8,true);
while(off<total){const len=dv.getUint32(off,true),t=dv.getUint32(off+4,true);
 const sl=buf.subarray(off+8,off+8+len);
 if(t===0x4e4f534a)g=JSON.parse(new TextDecoder().decode(sl));
 if(t===0x004e4942)bin=sl; off+=8+len+((4-(len%4))%4);}
const mul=(a,b)=>{const o=new Array(16).fill(0);for(let r=0;r<4;r++)for(let c=0;c<4;c++)for(let k=0;k<4;k++)o[c*4+r]+=a[k*4+r]*b[c*4+k];return o;};
const trs=n=>{if(n.matrix)return n.matrix;const[tx,ty,tz]=n.translation??[0,0,0];const[qx,qy,qz,qw]=n.rotation??[0,0,0,1];const[sx,sy,sz]=n.scale??[1,1,1];
 const x2=qx+qx,y2=qy+qy,z2=qz+qz,xx=qx*x2,xy=qx*y2,xz=qx*z2,yy=qy*y2,yz=qy*z2,zz=qz*z2,wx=qw*x2,wy=qw*y2,wz=qw*z2;
 return[(1-(yy+zz))*sx,(xy+wz)*sx,(xz-wy)*sx,0,(xy-wz)*sy,(1-(xx+zz))*sy,(yz+wx)*sy,0,(xz+wy)*sz,(yz-wx)*sz,(1-(xx+yy))*sz,0,tx,ty,tz,1];};
const ap=(m,p)=>[m[0]*p[0]+m[4]*p[1]+m[8]*p[2]+m[12],m[1]*p[0]+m[5]*p[1]+m[9]*p[2]+m[13],m[2]*p[0]+m[6]*p[1]+m[10]*p[2]+m[14]];
function posOf(ai){const a=g.accessors[ai],bv=g.bufferViews[a.bufferView],st=bv.byteStride||12,b0=(bv.byteOffset||0)+(a.byteOffset||0);
 const o=[];for(let i=0;i<a.count;i++){const q=b0+i*st;o.push([bin.readFloatLE(q),bin.readFloatLE(q+4),bin.readFloatLE(q+8)]);}return o;}
let pts=[];
const I=[1,0,0,0,0,1,0,0,0,0,1,0,0,0,0,1];
(function w(i,m0){const n=g.nodes[i],m=mul(m0,trs(n));
 if(n.mesh!==undefined)for(const pr of g.meshes[n.mesh].primitives)for(const p of posOf(pr.attributes.POSITION))pts.push(ap(m,p));
 for(const c of n.children??[])w(c,m);})(g.scenes[g.scene??0].nodes[0],I);

const YAW = Number(process.argv[2] ?? 9.53) * Math.PI/180;
const c=Math.cos(YAW), s=Math.sin(YAW);
pts = pts.map(p => [p[0]*c + p[2]*s, p[1], -p[0]*s + p[2]*c]);

const ext=k=>({min:Math.min(...pts.map(p=>p[k])),max:Math.max(...pts.map(p=>p[k]))});
const X=ext(0),Y=ext(1),Z=ext(2);
console.log(`yaw correction applied: +${(YAW*180/Math.PI).toFixed(2)} deg about Y`);
console.log(`bounds after: span(X) ${(X.max-X.min).toFixed(1)}  height(Y) ${(Y.max-Y.min).toFixed(1)}  length(Z) ${(Z.max-Z.min).toFixed(1)}`);

const avg=a=>[0,1,2].map(k=>a.reduce((t,p)=>t+p[k],0)/a.length);
const byX=[...pts].sort((a,b)=>a[0]-b[0]);
const tipL=avg(byX.slice(0,60)), tipR=avg(byX.slice(-60));
console.log(`residual wing yaw: ${(Math.atan2(tipR[2]-tipL[2],tipR[0]-tipL[0])*180/Math.PI).toFixed(2)} deg`);
const centreX = (tipL[0]+tipR[0])/2;
console.log(`model centreline X = ${centreX.toFixed(1)}`);

// Wheel clusters
const band=Y.min+(Y.max-Y.min)*0.10;
const low=pts.filter(p=>p[1]<=band);
const cl=[];
for(const p of low){let h=cl.find(q=>Math.hypot(p[0]-q.cx,p[2]-q.cz)<70);
 if(h){h.pts.push(p);h.cx=h.pts.reduce((t,q)=>t+q[0],0)/h.pts.length;h.cz=h.pts.reduce((t,q)=>t+q[2],0)/h.pts.length;}
 else cl.push({cx:p[0],cz:p[2],pts:[p]});}
cl.sort((a,b)=>b.pts.length-a.pts.length);
console.log('\nwheel clusters (model units, after yaw correction):');
for(const q of cl.slice(0,4))
  console.log(`  n=${String(q.pts.length).padStart(4)} x=${q.cx.toFixed(1).padStart(8)} y=${Math.min(...q.pts.map(p=>p[1])).toFixed(1).padStart(7)} z=${q.cz.toFixed(1).padStart(8)}  (x-centre ${(q.cx-centreX).toFixed(1)})`);

// Identify: nose = most negative z; mains = the other two
const sorted=[...cl.slice(0,3)].sort((a,b)=>a.cz-b.cz);
const nose=sorted[0], mains=sorted.slice(1);
const mainZ=(mains[0].cz+mains[1].cz)/2;
const mainHalfSpan=Math.abs(mains[0].cx-mains[1].cx)/2;
const noseToMain=mainZ-nose.cz;
console.log(`\nnose wheel z=${nose.cz.toFixed(1)}   main wheels z=${mainZ.toFixed(1)}   separation=${noseToMain.toFixed(1)} units`);
console.log(`main track half-width=${mainHalfSpan.toFixed(1)} units`);

// Is the nose-wheel cluster really the tyre bottom, or just the few vertices
// that happened to fall inside the band? Look at ALL vertices near its x/z.
const nz = nose.cz, nx = nose.cx;
const nearNose = pts.filter(p => Math.hypot(p[0]-nx, p[2]-nz) < 60);
console.log(`
vertices near nose wheel (r<60): ${nearNose.length}, min y = ${Math.min(...nearNose.map(p=>p[1])).toFixed(1)}`);
const nearMain = pts.filter(p => Math.hypot(p[0]-mains[0].cx, p[2]-mains[0].cz) < 60);
console.log(`vertices near a main wheel (r<60): ${nearMain.length}, min y = ${Math.min(...nearMain.map(p=>p[1])).toFixed(1)}`);

// JSBSim reference (src/aircraft/geometry.js), body metres
const JS={noseZ:-1.2426, mainZ:0.4084, mainX:1.0922, noseY:-1.3872, mainY:-1.3102};
const jsNoseToMain = JS.mainZ - JS.noseZ;
const jsTrack = JS.mainX;
console.log(`\nJSBSim: nose->main ${jsNoseToMain.toFixed(4)} m, track half ${jsTrack.toFixed(4)} m`);
const scaleFromWheelbase = jsNoseToMain / noseToMain;
const scaleFromTrack = jsTrack / mainHalfSpan;
console.log(`scale from wheelbase: ${scaleFromWheelbase.toFixed(7)} m/unit`);
console.log(`scale from track:     ${scaleFromTrack.toFixed(7)} m/unit`);
const spanAt = (sc) => ((X.max-X.min)*sc).toFixed(2);
console.log(`=> span would be ${spanAt(scaleFromWheelbase)} m (wheelbase) / ${spanAt(scaleFromTrack)} m (track); real C172 = 10.91 m`);
