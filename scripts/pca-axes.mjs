/**
 * Principal-axis analysis of the model's vertex cloud.
 *
 * An aircraft's three principal axes are unambiguous: the largest spread is
 * the wingspan (lateral), the next is nose-to-tail (longitudinal), the
 * smallest is vertical. If the model is axis-aligned, those axes come out
 * parallel to X, Z and Y. Any rotation baked into the asset shows up directly
 * as the angle between them — which settles the question that extreme-vertex
 * measurements could not, because a wingtip's extreme vertex can sit anywhere
 * along the chord.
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
function pos(ai){const a=g.accessors[ai],bv=g.bufferViews[a.bufferView],st=bv.byteStride||12,b0=(bv.byteOffset||0)+(a.byteOffset||0);
 const o=[];for(let i=0;i<a.count;i++){const q=b0+i*st;o.push([bin.readFloatLE(q),bin.readFloatLE(q+4),bin.readFloatLE(q+8)]);}return o;}
const pts=[];const I=[1,0,0,0,0,1,0,0,0,0,1,0,0,0,0,1];
(function w(i,m0){const n=g.nodes[i],m=mul(m0,trs(n));
 if(n.mesh!==undefined)for(const pr of g.meshes[n.mesh].primitives)for(const p of pos(pr.attributes.POSITION))pts.push(ap(m,p));
 for(const c of n.children??[])w(c,m);})(g.scenes[g.scene??0].nodes[0],I);

const N=pts.length;
const mean=[0,1,2].map(k=>pts.reduce((s,p)=>s+p[k],0)/N);
const C=[[0,0,0],[0,0,0],[0,0,0]];
for(const p of pts){const d=[p[0]-mean[0],p[1]-mean[1],p[2]-mean[2]];
 for(let i=0;i<3;i++)for(let j=0;j<3;j++)C[i][j]+=d[i]*d[j];}
for(let i=0;i<3;i++)for(let j=0;j<3;j++)C[i][j]/=N;

// Jacobi eigen-decomposition of a symmetric 3x3.
let A=C.map(r=>r.slice()), V=[[1,0,0],[0,1,0],[0,0,1]];
for(let sweep=0;sweep<60;sweep++){
 let p=0,q=1,mx=Math.abs(A[0][1]);
 for(const[i,j]of[[0,1],[0,2],[1,2]])if(Math.abs(A[i][j])>mx){mx=Math.abs(A[i][j]);p=i;q=j;}
 if(mx<1e-12)break;
 const th=0.5*Math.atan2(2*A[p][q],A[q][q]-A[p][p]),c=Math.cos(th),s=Math.sin(th);
 const Ap=A.map(r=>r.slice());
 for(let k=0;k<3;k++){Ap[p][k]=c*A[p][k]-s*A[q][k];Ap[q][k]=s*A[p][k]+c*A[q][k];}
 const Ap2=Ap.map(r=>r.slice());
 for(let k=0;k<3;k++){Ap2[k][p]=c*Ap[k][p]-s*Ap[k][q];Ap2[k][q]=s*Ap[k][p]+c*Ap[k][q];}
 A=Ap2;
 const Vp=V.map(r=>r.slice());
 for(let k=0;k<3;k++){Vp[k][p]=c*V[k][p]-s*V[k][q];Vp[k][q]=s*V[k][p]+c*V[k][q];}
 V=Vp;
}
const eig=[0,1,2].map(i=>({val:Math.sqrt(Math.abs(A[i][i])),vec:[V[0][i],V[1][i],V[2][i]]}))
                 .sort((a,b)=>b.val-a.val);
const ang=(v,ax)=>{const d=Math.abs(v[0]*ax[0]+v[1]*ax[1]+v[2]*ax[2]);return (Math.acos(Math.min(1,d))*180/Math.PI).toFixed(2);};
console.log('centroid', mean.map(v=>v.toFixed(1)).join(', '));
const names=['LATERAL (span)','LONGITUDINAL (length)','VERTICAL (height)'];
eig.forEach((e,i)=>{
  console.log(`${names[i].padEnd(24)} sigma=${e.val.toFixed(1).padStart(7)}  axis=[${e.vec.map(v=>v.toFixed(3)).join(', ')}]`);
  console.log(`${''.padEnd(24)} angle to X=${ang(e.vec,[1,0,0])}  Y=${ang(e.vec,[0,1,0])}  Z=${ang(e.vec,[0,0,1])}`);
});
