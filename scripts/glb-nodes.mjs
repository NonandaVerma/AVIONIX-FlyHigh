import { readFileSync } from 'node:fs';
const buf = readFileSync('public/models/aircraft/cessna-172/plane.glb');
const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
let off=12, g=null, total=dv.getUint32(8,true);
while(off<total){const len=dv.getUint32(off,true),t=dv.getUint32(off+4,true);
 if(t===0x4e4f534a) g=JSON.parse(new TextDecoder().decode(buf.subarray(off+8,off+8+len)));
 off+=8+len+((4-(len%4))%4);}
const mul=(a,b)=>{const o=new Array(16).fill(0);for(let r=0;r<4;r++)for(let c=0;c<4;c++)for(let k=0;k<4;k++)o[c*4+r]+=a[k*4+r]*b[c*4+k];return o;};
const trs=n=>{if(n.matrix)return n.matrix;const[tx,ty,tz]=n.translation??[0,0,0];const[qx,qy,qz,qw]=n.rotation??[0,0,0,1];const[sx,sy,sz]=n.scale??[1,1,1];
 const x2=qx+qx,y2=qy+qy,z2=qz+qz,xx=qx*x2,xy=qx*y2,xz=qx*z2,yy=qy*y2,yz=qy*z2,zz=qz*z2,wx=qw*x2,wy=qw*y2,wz=qw*z2;
 return[(1-(yy+zz))*sx,(xy+wz)*sx,(xz-wy)*sx,0,(xy-wz)*sy,(1-(xx+zz))*sy,(yz+wx)*sy,0,(xz+wy)*sz,(yz-wx)*sz,(1-(xx+yy))*sz,0,tx,ty,tz,1];};
const ap=(m,p)=>[m[0]*p[0]+m[4]*p[1]+m[8]*p[2]+m[12],m[1]*p[0]+m[5]*p[1]+m[9]*p[2]+m[13],m[2]*p[0]+m[6]*p[1]+m[10]*p[2]+m[14]];
const I=[1,0,0,0,0,1,0,0,0,0,1,0,0,0,0,1];
console.log('node'.padEnd(26),'world position (x,y,z)'.padEnd(34),'mesh bbox centre (world)');
function walk(i,m0){const n=g.nodes[i];const m=mul(m0,trs(n));
 const wp=ap(m,[0,0,0]);
 let c='';
 if(n.mesh!==undefined){const acc=g.accessors[g.meshes[n.mesh].primitives[0].attributes.POSITION];
  if(acc.min&&acc.max){const ctr=[0,1,2].map(k=>(acc.min[k]+acc.max[k])/2);const w=ap(m,ctr);
   c=w.map(v=>v.toFixed(1)).join(', ');}}
 console.log((n.name??('node'+i)).padEnd(26), wp.map(v=>v.toFixed(1)).join(', ').padEnd(34), c);
 for(const ch of n.children??[]) walk(ch,m);}
for(const s of g.scenes[g.scene??0].nodes) walk(s,I);
