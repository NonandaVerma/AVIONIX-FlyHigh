/**
 * Robust orientation measurement.
 *
 * Extreme single vertices are unreliable (a wingtip's outermost vertex can sit
 * anywhere along the chord). Averaging the outer N vertices of each wingtip
 * gives a stable tip centroid, and the same for the nose and tail groups.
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
const pts=[];const named={};
const I=[1,0,0,0,0,1,0,0,0,0,1,0,0,0,0,1];
(function w(i,m0){const n=g.nodes[i],m=mul(m0,trs(n));
 named[n.name??('node'+i)] = ap(m,[0,0,0]);
 if(n.mesh!==undefined)for(const pr of g.meshes[n.mesh].primitives)for(const p of posOf(pr.attributes.POSITION))pts.push(ap(m,p));
 for(const c of n.children??[])w(c,m);})(g.scenes[g.scene??0].nodes[0],I);

const avg = (arr) => [0,1,2].map(k => arr.reduce((s,p)=>s+p[k],0)/arr.length);
const byX=[...pts].sort((a,b)=>a[0]-b[0]);
const N=60;
const tipL = avg(byX.slice(0,N));
const tipR = avg(byX.slice(-N));
const byZ=[...pts].sort((a,b)=>a[2]-b[2]);
const noseG = avg(byZ.slice(0,N));
const tailG = avg(byZ.slice(-N));
const D=180/Math.PI;

console.log('tip L (avg of 60) ', tipL.map(v=>v.toFixed(1)).join(', '));
console.log('tip R (avg of 60) ', tipR.map(v=>v.toFixed(1)).join(', '));
console.log('nose  (avg of 60) ', noseG.map(v=>v.toFixed(1)).join(', '));
console.log('tail  (avg of 60) ', tailG.map(v=>v.toFixed(1)).join(', '));
console.log('');
// Wing line should be perpendicular to the fuselage; yaw of the wing line
// about Y relative to the X axis:
const wingYaw = Math.atan2(tipR[2]-tipL[2], tipR[0]-tipL[0]) * D;
const wingDihedral = Math.atan2(tipR[1]-tipL[1], tipR[0]-tipL[0]) * D;
// Fuselage direction nose-ward:
const fx = noseG[0]-tailG[0], fy = noseG[1]-tailG[1], fz = noseG[2]-tailG[2];
const bodyYaw = Math.atan2(fx, -fz) * D;      // 0 = nose along -Z
const bodyPitch = Math.atan2(fy, Math.hypot(fx,fz)) * D;
console.log(`wing-line yaw      ${wingYaw.toFixed(2)} deg  (0 = wings along X)`);
console.log(`wing-line roll     ${wingDihedral.toFixed(2)} deg`);
console.log(`fuselage yaw       ${bodyYaw.toFixed(2)} deg  (0 = nose along -Z)`);
console.log(`fuselage pitch     ${bodyPitch.toFixed(2)} deg`);
console.log('');
console.log('key node world positions:');
for (const k of ['propelting','frontting','halerorvert','haleror','plane','Null_1'])
  if (named[k]) console.log(`  ${k.padEnd(14)} ${named[k].map(v=>v.toFixed(1)).join(', ')}`);
const nodeYaw = Math.atan2(named.propelting[0]-named.halerorvert[0],
                           -(named.propelting[2]-named.halerorvert[2])) * D;
console.log(`\nprop-vs-fin yaw    ${nodeYaw.toFixed(2)} deg`);
