/**
 * Standalone GLB viewer, dev-only.
 *
 * Renders the downloaded aircraft from fixed angles so its identity,
 * proportions and part placement can be judged by eye rather than inferred
 * from accessor bounds. Not part of the simulator.
 */
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';

const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setSize(innerWidth, innerHeight);
renderer.setPixelRatio(1);
renderer.outputColorSpace = THREE.SRGBColorSpace;
document.getElementById('root').appendChild(renderer.domElement);

const scene = new THREE.Scene();
scene.background = new THREE.Color('#2a3038');
scene.add(new THREE.HemisphereLight('#cfe2ff', '#4a4034', 2.0));
const key = new THREE.DirectionalLight('#fff6e8', 2.6);
key.position.set(3, 5, 4);
scene.add(key);
const fill = new THREE.DirectionalLight('#bcd6ff', 1.0);
fill.position.set(-4, 2, -3);
scene.add(fill);

const camera = new THREE.PerspectiveCamera(35, innerWidth / innerHeight, 1, 40000);
const label = document.getElementById('label');

const MODEL = new URLSearchParams(location.search).get('model')
  || '/models/aircraft/cessna-172/plane.glb';
new GLTFLoader().load(MODEL, (gltf) => {
  const root = gltf.scene;
  scene.add(root);

  // Sketchfab FBX conversions often leave the REST pose rotated and correct it
  // on the first animation frame. Evaluate the clip at t=0 before measuring,
  // otherwise every dimension and axis reading is taken from a pose the model
  // was never meant to be displayed in.
  let mixer = null;
  if (gltf.animations.length) {
    mixer = new THREE.AnimationMixer(root);
    const action = mixer.clipAction(gltf.animations[0]);
    action.play();
    mixer.setTime(0);
    root.updateMatrixWorld(true);
  }
  window.__hasAnim = !!mixer;

  /** Measure the aircraft in its current pose. */
  window.__measure = () => {
    root.updateMatrixWorld(true);
    const pts = [];
    root.traverse((o) => {
      if (!o.isMesh) return;
      const pos = o.geometry.attributes.position;
      const v = new THREE.Vector3();
      for (let i = 0; i < pos.count; i++) {
        v.fromBufferAttribute(pos, i).applyMatrix4(o.matrixWorld);
        pts.push([v.x, v.y, v.z]);
      }
    });
    const ext = (k) => ({ min: Math.min(...pts.map(p => p[k])), max: Math.max(...pts.map(p => p[k])) });
    const X = ext(0), Y = ext(1), Z = ext(2);
    const byX = [...pts].sort((a, b) => a[0] - b[0]);
    const byZ = [...pts].sort((a, b) => a[2] - b[2]);
    const tipL = byX[0], tipR = byX[byX.length - 1], nose = byZ[0], tail = byZ[byZ.length - 1];
    const d = (r) => +(r * 180 / Math.PI).toFixed(2);
    // Wheel contact clusters, lowest 10% band.
    const band = Y.min + (Y.max - Y.min) * 0.10;
    const low = pts.filter(p => p[1] <= band);
    const cl = [];
    for (const p of low) {
      let h = cl.find(c => Math.hypot(p[0] - c.cx, p[2] - c.cz) < 70);
      if (h) { h.pts.push(p); h.cx = h.pts.reduce((s, q) => s + q[0], 0) / h.pts.length; h.cz = h.pts.reduce((s, q) => s + q[2], 0) / h.pts.length; }
      else cl.push({ cx: p[0], cz: p[2], pts: [p] });
    }
    cl.sort((a, b) => b.pts.length - a.pts.length);
    return {
      span: +(X.max - X.min).toFixed(1), height: +(Y.max - Y.min).toFixed(1), length: +(Z.max - Z.min).toFixed(1),
      X, Y, Z,
      wingYaw: d(Math.atan2(tipR[2] - tipL[2], tipR[0] - tipL[0])),
      bodyYaw: d(Math.atan2(tail[0] - nose[0], tail[2] - nose[2])),
      bodyPitch: d(Math.atan2(tail[1] - nose[1], tail[2] - nose[2])),
      wheels: cl.slice(0, 4).map(c => ({ n: c.pts.length, x: +c.cx.toFixed(1), y: +Math.min(...c.pts.map(p => p[1])).toFixed(1), z: +c.cz.toFixed(1) })),
    };
  };

  const box = new THREE.Box3().setFromObject(root);
  const size = box.getSize(new THREE.Vector3());
  const centre = box.getCenter(new THREE.Vector3());
  window.__modelInfo = {
    size: size.toArray(),
    centre: centre.toArray(),
    min: box.min.toArray(),
    max: box.max.toArray(),
    animations: gltf.animations.map(a => ({ name: a.name, duration: a.duration, tracks: a.tracks.length })),
  };

  // Frame the aircraft
  const radius = size.length() / 2;
  window.__frame = (azDeg, elDeg) => {
    const az = azDeg * Math.PI / 180;
    const el = elDeg * Math.PI / 180;
    const d = radius * 2.4;
    camera.position.set(
      centre.x + d * Math.cos(el) * Math.sin(az),
      centre.y + d * Math.sin(el),
      centre.z + d * Math.cos(el) * Math.cos(az),
    );
    camera.lookAt(centre);
    label.textContent = `az=${azDeg}° el=${elDeg}°  |  size ${size.x.toFixed(0)} x ${size.y.toFixed(0)} x ${size.z.toFixed(0)} units`;
    renderer.render(scene, camera);
  };
  /**
   * Orthographic view down a named world axis, with an explicit up vector so
   * the image orientation is unambiguous. Perspective + azimuth made it
   * impossible to tell a yawed model from a rotated camera.
   */
  window.__ortho = (axisName) => {
    const d = radius * 3;
    const dirs = {
      '+X': [1, 0, 0], '-X': [-1, 0, 0],
      '+Y': [0, 1, 0], '-Y': [0, -1, 0],
      '+Z': [0, 0, 1], '-Z': [0, 0, -1],
    };
    const dir = dirs[axisName];
    const up = axisName.includes('Y') ? [0, 0, -1] : [0, 1, 0];
    const halfW = radius * 1.15;
    const aspect = innerWidth / innerHeight;
    const oc = new THREE.OrthographicCamera(-halfW * aspect, halfW * aspect, halfW, -halfW, 0.1, d * 4);
    oc.position.set(centre.x + dir[0] * d, centre.y + dir[1] * d, centre.z + dir[2] * d);
    oc.up.set(up[0], up[1], up[2]);
    oc.lookAt(centre);
    oc.updateProjectionMatrix();
    label.textContent = `ORTHO looking down ${axisName}  |  world axes: X right-ish, Y up, Z toward viewer`;
    renderer.render(scene, oc);
  };

  /**
   * A 1-metre reference cube and a 0.1 m grid placed at the model origin.
   * Judging an asset's real-world scale by eye is guesswork; putting a known
   * length in the same frame makes it a measurement.
   */
  window.__scaleRef = (on) => {
    if (!window.__refGroup) {
      const g = new THREE.Group();
      const box = new THREE.Mesh(
        new THREE.BoxGeometry(1, 1, 1),
        new THREE.MeshBasicMaterial({ color: '#ff3b6b', wireframe: true }),
      );
      box.position.set(centre.x, centre.y, centre.z);
      g.add(box);
      const grid = new THREE.GridHelper(1, 10, '#ffcc33', '#55606a');
      grid.position.set(centre.x, centre.y - 0.5, centre.z);
      g.add(grid);
      window.__refGroup = g;
      scene.add(g);
    }
    window.__refGroup.visible = !!on;
    renderer.render(scene, camera);
  };

  window.__frame(135, 18);
  window.__ready = true;
});

// No continuous loop: each helper renders one frame, so a screenshot always
// captures exactly the camera that was requested.
