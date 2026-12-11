import { _ as e, c as t, d as n, f as r, i } from "./renderer-k6QvS8mu.js";
import { Asset as a, BoundingSphere as o, Entity as s, Frustum as c, Mat4 as l, Plane as u, Quat as d, Vec2 as f, Vec3 as p, Vec4 as m } from "playcanvas";
// src/playcanvas/renderer/loaders/GLTFLoader.js
var h = 0, g = class extends t {
	constructor(e) {
		super(), this.app = e, this.assetOptions = null, this.renderOptions = null;
	}
	async parse(e, t) {
		let { app: n, assetOptions: r, renderOptions: i } = this, o = n.assets, s = h++, c = `${(typeof location < "u" ? new URL(t, location.href).href : t).split("#")[0]}#tile-${s}`, l = new a(`tile-${s}`, "container", {
			url: c,
			contents: e
		}, null, r);
		o.add(l);
		try {
			await new Promise((e, t) => {
				l.once("load", e), l.once("error", t), o.load(l);
			});
		} catch (e) {
			throw _(null, l, o), e;
		}
		let u = l.resource, d = u.data.gltf;
		return {
			scene: u.instantiateRenderEntity(i ?? void 0),
			container: l,
			gltf: d,
			asset: d.asset || {}
		};
	}
};
function _(e, t, n) {
	e && e.destroy(), t.unload(), n.remove(t);
}
// src/playcanvas/renderer/loaders/B3DMLoader.js
var v = class extends i {
	constructor(e) {
		super(), this.app = e, this.assetOptions = null, this.renderOptions = null;
	}
	async parse(e, t) {
		let n = super.parse(e), r = new g(this.app);
		r.workingPath = this.workingPath, r.fetchOptions = this.fetchOptions, r.assetOptions = this.assetOptions, r.renderOptions = this.renderOptions;
		let { batchTable: i, featureTable: a } = n;
		return {
			...await r.parse(n.glbBytes.slice().buffer, t),
			batchTable: i,
			featureTable: a,
			rtcCenter: a.getData("RTC_CENTER", 1, "FLOAT", "VEC3")
		};
	}
}, y = /* @__PURE__ */ new p(), b = /* @__PURE__ */ new p(), x = /* @__PURE__ */ new p(), S = /* @__PURE__ */ new p(), C = class {
	constructor() {
		this.min = new p(-1, -1, -1), this.max = new p(1, 1, 1), this.transform = new l(), this.inverseTransform = new l(), this.points = Array(8).fill(null).map(() => new p()), this.planes = [
			,
			,
			,
			,
			,
			,
		].fill(null).map(() => new u());
	}
	update() {
		let { min: e, max: t, transform: n, points: r, planes: i } = this;
		this.inverseTransform.copy(n).invert();
		let a = 0;
		for (let i = 0; i <= 1; i++) for (let o = 0; o <= 1; o++) for (let s = 0; s <= 1; s++) y.set(i === 0 ? e.x : t.x, o === 0 ? e.y : t.y, s === 0 ? e.z : t.z), n.transformPoint(y, r[a++]);
		n.transformPoint(e, b), n.transformPoint(t, x), w(i, 0, n.getX(S).normalize()), w(i, 2, n.getY(S).normalize()), w(i, 4, n.getZ(S).normalize());
	}
	clampPoint(e, t) {
		let { min: n, max: r } = this;
		return this.inverseTransform.transformPoint(e, t), t.x = Math.max(n.x, Math.min(r.x, t.x)), t.y = Math.max(n.y, Math.min(r.y, t.y)), t.z = Math.max(n.z, Math.min(r.z, t.z)), this.transform.transformPoint(t, t);
	}
	distanceToPoint(e) {
		return this.clampPoint(e, y).distance(e);
	}
	intersectsFrustum(e, t) {
		return !T(e, this.points) && !T(this.planes, t);
	}
};
function w(e, t, n) {
	e[t].setFromPointNormal(b, n), e[t + 1].setFromPointNormal(x, n.mulScalar(-1));
}
function T(e, t) {
	for (let n = 0; n < e.length; n++) {
		let { normal: r, distance: i } = e[n], a = !1;
		for (let e = 0; e < t.length && !a; e++) a = r.dot(t[e]) + i >= 0;
		if (!a) return !0;
	}
	return !1;
}
// src/playcanvas/renderer/math/TileBoundingVolume.js
var E = /* @__PURE__ */ new p(), D = /* @__PURE__ */ new p(), O = /* @__PURE__ */ new p(), k = /* @__PURE__ */ new p(), A = class {
	constructor() {
		this.sphere = null, this.obb = null;
	}
	setSphereData(e, t, n, r, i) {
		let a = i.transformPoint(new p(e, t, n));
		i.getScale(k), this.sphere = new o(a, r * Math.max(k.x, k.y, k.z));
	}
	setObbData(e, t) {
		let n = new C();
		E.set(e[3], e[4], e[5]), D.set(e[6], e[7], e[8]), O.set(e[9], e[10], e[11]);
		let r = E.length(), i = D.length(), a = O.length();
		E.normalize(), D.normalize(), O.normalize(), r === 0 && E.cross(D, O), i === 0 && D.cross(E, O), a === 0 && O.cross(E, D), n.transform.set([
			E.x,
			E.y,
			E.z,
			0,
			D.x,
			D.y,
			D.z,
			0,
			O.x,
			O.y,
			O.z,
			0,
			e[0],
			e[1],
			e[2],
			1
		]), n.transform.mul2(t, n.transform), n.min.set(-r, -i, -a), n.max.set(r, i, a), n.update(), this.obb = n;
	}
	distanceToPoint(e) {
		let { sphere: t, obb: n } = this, r = -Infinity, i = -Infinity;
		return t && (r = Math.max(t.center.distance(e) - t.radius, 0)), n && (i = n.distanceToPoint(e)), r > i ? r : i;
	}
	intersectsFrustum(e, t, n) {
		let { sphere: r, obb: i } = this;
		return r && e.containsSphere(r) === 0 || i && !i.intersectsFrustum(t, n) ? !1 : !!(r || i);
	}
}, j = /* @__PURE__ */ new l(), M = /* @__PURE__ */ new l(), N = /* @__PURE__ */ new l(), P = /* @__PURE__ */ new l(), F = /* @__PURE__ */ new l(), I = /* @__PURE__ */ new l(), L = /* @__PURE__ */ new m(), R = /* @__PURE__ */ new f(), z = /* @__PURE__ */ new p(), B = /* @__PURE__ */ new d(), V = /* @__PURE__ */ new p(), H = class extends e {
	constructor(e, t) {
		super(e), this.app = t, this.group = new s("tiles-root", t), this.cameras = [], this.assetOptions = null, this.renderOptions = null, this._cameraInfo = [], this._listeners = /* @__PURE__ */ new Map(), this._upRotationMatrix = new l(), this._bytesUsed = /* @__PURE__ */ new WeakMap(), this._warnedBoundingVolume = !1, this._warnedResolution = !1;
	}
	addEventListener(e, t) {
		let n = this._listeners;
		n.has(e) || n.set(e, []);
		let r = n.get(e);
		r.includes(t) || r.push(t);
	}
	hasEventListener(e, t) {
		let n = this._listeners.get(e);
		return !!(n && n.includes(t));
	}
	removeEventListener(e, t) {
		let n = this._listeners.get(e);
		if (n) {
			let e = n.indexOf(t);
			e !== -1 && n.splice(e, 1);
		}
	}
	dispatchEvent(e) {
		let t = this._listeners.get(e.type);
		if (t) {
			let n = t.slice();
			for (let t = 0, r = n.length; t < r; t++) n[t].call(this, e);
		}
	}
	on(e, t) {
		return this.addEventListener(e, t), this;
	}
	off(e, t) {
		return this.removeEventListener(e, t), this;
	}
	hasCamera(e) {
		return this.cameras.includes(e);
	}
	setCamera(e) {
		return !this.hasCamera(e) && (this.cameras.push(e), this.dispatchEvent({
			type: "add-camera",
			camera: e
		}), !0);
	}
	deleteCamera(e) {
		let t = this.cameras.indexOf(e);
		return t !== -1 && (this.cameras.splice(t, 1), this.dispatchEvent({
			type: "delete-camera",
			camera: e
		}), !0);
	}
	forEachLoadedModel(e) {
		this.traverse((t) => {
			let n = t.engineData && t.engineData.scene;
			n && e(n, t);
		}, null, !1);
	}
	loadRootTileset(...e) {
		return super.loadRootTileset(...e).then((e) => {
			let { asset: t } = e;
			switch ((t && t.gltfUpAxis || "y").toLowerCase()) {
				case "x":
					this._upRotationMatrix.setFromAxisAngle(p.UP, -90);
					break;
				case "y": this._upRotationMatrix.setFromAxisAngle(p.RIGHT, 90);
			}
			return e;
		});
	}
	prepareForTraversal() {
		let { cameras: e, group: t } = this, n = this._cameraInfo;
		for (; n.length > e.length;) n.pop();
		for (; n.length < e.length;) n.push({
			frustum: new c(),
			planes: [
				,
				,
				,
				,
				,
				,
			].fill(null).map(() => new u()),
			points: Array(8).fill(null).map(() => new p()),
			isOrthographic: !1,
			sseDenominator: -1,
			position: new p(),
			pixelSize: 0
		});
		let r = t.getWorldTransform();
		j.copy(r).invert();
		for (let t = 0, i = e.length; t < i; t++) {
			let i = e[t], a = n[t];
			this._getResolution(i, R), R.x !== 0 && R.y !== 0 || this._warnedResolution || (this._warnedResolution = !0, console.warn("TilesRenderer: resolution for camera error calculation is not set."));
			let o = i.projectionMatrix, s = o.data;
			if (a.isOrthographic = s[15] === 1, a.isOrthographic) {
				let e = 2 / s[0], t = 2 / s[5];
				a.pixelSize = Math.max(t / R.y, e / R.x);
			} else a.sseDenominator = 2 / s[5] / R.y;
			let c = i.entity.getWorldTransform();
			M.copy(c).invert(), N.mul2(o, M).mul(r), a.frustum.setFromMat4(N);
			for (let e = 0; e < 6; e++) a.frustum.getPlane(e, a.planes[e]);
			P.copy(N).invert();
			let l = 0;
			for (let e = -1; e <= 1; e += 2) for (let t = -1; t <= 1; t += 2) for (let n = -1; n <= 1; n += 2) P.transformVec4(L.set(e, t, n, 1), L), a.points[l++].set(L.x / L.w, L.y / L.w, L.z / L.w);
			j.transformPoint(c.getTranslation(z), a.position);
		}
	}
	update() {
		if (super.update(), this.cameras.length === 0 && this.root) {
			let e = !1;
			this.invokeAllPlugins((t) => e ||= !!(t !== this && t.calculateTileViewError)), e === !1 && console.warn("TilesRenderer: no cameras defined. Cannot update 3d tiles.");
		}
	}
	preprocessNode(e, t, n = null) {
		super.preprocessNode(e, t, n);
		let r = new l();
		e.transform && r.set(e.transform), n && r.mul2(n.engineData.transform, r);
		let i = new A();
		"sphere" in e.boundingVolume && i.setSphereData(...e.boundingVolume.sphere, r), "box" in e.boundingVolume && i.setObbData(e.boundingVolume.box, r), i.sphere || i.obb || this._warnedBoundingVolume || (this._warnedBoundingVolume = !0, console.warn("TilesRenderer: Tiles without a \"box\" or \"sphere\" bounding volume are not displayed.")), e.engineData.transform = r, e.engineData.boundingVolume = i, e.engineData.container = null;
	}
	async parseTile(e, t, i, a, o) {
		let s = t.engineData, c = n(a), l = this.fetchOptions, u = null, d = (r(e) || i).toLowerCase();
		switch (d) {
			case "b3dm": {
				let t = new v(this.app);
				t.workingPath = c, t.fetchOptions = l, t.assetOptions = this.assetOptions, t.renderOptions = this.renderOptions, u = await t.parse(e, a);
				break;
			}
			case "gltf":
			case "glb": {
				let t = new g(this.app);
				t.workingPath = c, t.fetchOptions = l, t.assetOptions = this.assetOptions, t.renderOptions = this.renderOptions, u = await t.parse(e, a);
				break;
			}
			default: throw Error(`TilesRenderer: Content type "${d}" not supported.`);
		}
		let f = u.scene;
		if (o.aborted) _(f, u.container, this.app.assets);
		else {
			if (F.copy(s.transform), u.rtcCenter) {
				let [e, t, n] = u.rtcCenter;
				F.mul(I.setTranslate(e, t, n));
			}
			F.mul(this._upRotationMatrix).mul(f.getLocalTransform()), f.setLocalPosition(F.getTranslation(z)), f.setLocalRotation(B.setFromMat4(F)), f.setLocalScale(F.getScale(V)), s.scene = f, s.container = u.container, s.metadata = u;
		}
	}
	disposeTile(e) {
		super.disposeTile(e);
		let t = e.engineData;
		t.scene && (_(t.scene, t.container, this.app.assets), t.scene = null, t.container = null, t.metadata = null, this._bytesUsed.delete(e));
	}
	setTileVisible(e, t) {
		let n = e.engineData.scene;
		n && (t ? this.group.addChild(n) : n.parent && n.parent.removeChild(n)), super.setTileVisible(e, t);
	}
	calculateBytesUsed(e, t) {
		let n = this._bytesUsed, r = e.engineData.container;
		return !n.has(e) && t && r && n.set(e, U(r)), n.get(e) ?? null;
	}
	calculateTileViewError(e, t) {
		let n = e.engineData, r = this.cameras, i = this._cameraInfo, a = n.boundingVolume, o = !1, s = 0, c = Infinity, l = 0, u = Infinity;
		for (let t = 0, n = r.length; t < n; t++) {
			let n = i[t], r, d;
			n.isOrthographic ? (r = e.geometricError / n.pixelSize, d = Infinity) : (d = a.distanceToPoint(n.position), r = d === 0 ? Infinity : e.geometricError / (d * n.sseDenominator)), a.intersectsFrustum(n.frustum, n.planes, n.points) && (o = !0, s = Math.max(s, r), c = Math.min(c, d)), l = Math.max(l, r), u = Math.min(u, d);
		}
		o ? (t.inView = !0, t.error = s, t.distanceFromCamera = c) : (t.inView = !1, t.error = l, t.distanceFromCamera = u);
	}
	dispose() {
		super.dispose(), this.group.destroy();
	}
	_getResolution(e, t) {
		let n = e.rect, r = e.renderTarget;
		if (r) return t.set(r.width * n.z, r.height * n.w);
		let i = this.app.graphicsDevice, a = typeof window < "u" ? Math.min(i.maxPixelRatio, window.devicePixelRatio) : 1;
		return t.set(i.width / a * n.z, i.height / a * n.w);
	}
};
function U(e) {
	let t = e.resource;
	if (!t) return 0;
	let n = /* @__PURE__ */ new Set();
	for (let e of t.renders || []) for (let t of e.resource?.meshes || []) t && (n.add(t.vertexBuffer), t.indexBuffer.forEach((e) => n.add(e)));
	let r = /* @__PURE__ */ new Set();
	for (let e of t.textures || []) r.add(e.resource);
	let i = 0;
	return n.forEach((e) => {
		i += e ? e.numBytes : 0;
	}), r.forEach((e) => {
		i += e ? e.gpuSize : 0;
	}), i;
}
export { H as TilesRenderer };

//# sourceMappingURL=index.playcanvas.js.map