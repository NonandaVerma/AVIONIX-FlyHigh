import { n as e } from "./plugins-CNRzAo_d.js";
import { Quaternion as t, Vector3 as n } from "@babylonjs/core/Maths/math.vector";
import { Mesh as r } from "@babylonjs/core/Meshes/mesh";
import { MultiMaterial as i } from "@babylonjs/core/Materials/multiMaterial";
import { PBRBaseMaterial as a } from "@babylonjs/core/Materials/PBR/pbrBaseMaterial";
import { StandardMaterial as o } from "@babylonjs/core/Materials/standardMaterial";
import * as s from "@babylonjs/core/Materials/index.js";
// src/babylonjs/plugins/fade/FadeMaterialManager.js
var c = /* @__PURE__ */ new WeakMap();
function l(e = s) {
	let t = e.DitheredTileFadeMaterialPlugin, n = t?.prototype;
	return typeof t?.GetOrCreate != "function" || typeof n?.getFadeBoundsToRef != "function" || typeof n?.setFadeBounds != "function" || typeof n?.resetFade != "function" ? null : t;
}
function u(e) {
	return (e instanceof r || e.getClassName() === "InstancedMesh" ? [e] : []).concat(e.getChildMeshes(!1));
}
function d(e) {
	let t = e.material || e.getScene().defaultMaterial;
	if (t instanceof i) {
		let n = e.subMeshes.map((e) => t.getSubMaterial(e.materialIndex));
		return [...new Set(n.filter(Boolean))];
	}
	return t ? [t] : [];
}
function f(e, t) {
	if (e.getClassName() === "InstancedMesh" || e.hasThinInstances || e.instances?.length) return `Mesh "${e.name}" uses unsupported Babylon instances.`;
	for (let n of t) {
		if (!(n instanceof o || n instanceof a)) return `Mesh "${e.name}" uses unsupported material "${n.name}" (${n.getClassName()}).`;
		if (n.alpha < 1 || n.needAlphaBlendingForMesh(e)) return `Mesh "${e.name}" uses alpha blending, but tile fading currently supports opaque materials only.`;
	}
}
var p = class {
	constructor(e = l()) {
		this._scenes = /* @__PURE__ */ new Map(), this._ditheredTileFadeMaterialPlugin = e;
	}
	get supported() {
		return this._ditheredTileFadeMaterialPlugin !== null;
	}
	isSceneSupported(e) {
		return this._scenes.get(e)?.length > 0;
	}
	prepareScene(e) {
		if (!e || this._scenes.has(e)) return;
		let t = [];
		for (let n of u(e)) {
			if (n.getTotalVertices() === 0) continue;
			let r = d(n);
			if (r.length === 0) continue;
			let i = f(n, r);
			if (i) {
				console.warn(`TilesFadePlugin: ${i} This tile will render normally without fading.`), this._scenes.set(e, []);
				return;
			}
			t.push({
				mesh: n,
				materials: r
			});
		}
		let n = [];
		for (let { mesh: e, materials: r } of t) for (let t of r) {
			let r = this._ditheredTileFadeMaterialPlugin.GetOrCreate(t), i = {
				lowerBound: 0,
				upperBound: 1
			}, a = r.getFadeBoundsToRef(e, i), o = c.get(r);
			o || (o = {
				count: 0,
				wasEnabled: r.isEnabled
			}, c.set(r, o), r.isEnabled = !0), o.count++, n.push({
				mesh: e,
				plugin: r,
				hadPreviousBounds: a,
				previousBounds: i
			});
		}
		this._scenes.set(e, n);
	}
	setFade(e, t, n) {
		let r = this._scenes.get(e);
		if (r) for (let { mesh: e, plugin: i } of r) i.setFadeBounds(e, n, t);
	}
	resetScene(e) {
		let t = this._scenes.get(e);
		if (t) for (let { mesh: e, plugin: n } of t) n.resetFade(e);
	}
	deleteScene(e) {
		let t = this._scenes.get(e);
		if (t) {
			this._scenes.delete(e);
			for (let { mesh: e, plugin: n, hadPreviousBounds: r, previousBounds: i } of t) {
				r ? n.setFadeBounds(e, i.lowerBound, i.upperBound) : n.resetFade(e);
				let t = c.get(n);
				t.count--, t.count === 0 && (n.isEnabled = t.wasEnabled, c.delete(n));
			}
		}
	}
	dispose() {
		for (let e of [...this._scenes.keys()]) this.deleteScene(e);
	}
}, m = /* @__PURE__ */ new n(), h = /* @__PURE__ */ new n(), g = /* @__PURE__ */ new t(), _ = /* @__PURE__ */ new t(), v = /* @__PURE__ */ new n();
function y(e) {
	return e ? (e.computeWorldMatrix(!0), e.getWorldMatrix()) : null;
}
function b(e, r) {
	if (!e || !r) return !1;
	e.decompose(v, g, m), r.decompose(v, _, h);
	let i = Math.min(1, Math.abs(t.Dot(g, _)));
	return 2 * Math.acos(i) > .250001 || n.Distance(m, h) > .100001;
}
var x = class extends e {
	constructor(e) {
		super(e), this._fadeMaterialManager = new p(), this._previousCamera = null, this._previousCameraMatrix = null, this._initialized = !1;
	}
	init(e) {
		if (!this._fadeMaterialManager.supported) {
			console.warn("TilesFadePlugin: Babylon.js tile fading is unavailable because the required DitheredTileFadeMaterialPlugin API is absent. Tiles will render normally without fading.");
			return;
		}
		let t = e.scene.activeCamera, n = y(t);
		this._previousCamera = t, this._previousCameraMatrix = n ? n.clone() : null, super.init(e), this._initialized = !0;
	}
	setTileVisible(e, t) {
		return !this._initialized || !this._fadeMaterialManager.isSceneSupported(e.engineData?.scene) ? !1 : super.setTileVisible(e, t);
	}
	prepareTileScene(e) {
		this._fadeMaterialManager.prepareScene(e);
	}
	releaseTileScene(e) {
		this._fadeMaterialManager.deleteScene(e);
	}
	setFadeState(e, t, n) {
		this._fadeMaterialManager.setFade(e.engineData?.scene, t, n);
	}
	resetFadeState(e) {
		this._fadeMaterialManager.resetScene(e.engineData?.scene);
	}
	updateCameraState(e) {
		let t = this.tiles.scene.activeCamera, n = y(t), r = e && t === this._previousCamera && b(this._previousCameraMatrix, n);
		return this._previousCamera = t, this._previousCameraMatrix = n ? n.clone() : null, r;
	}
	dispose() {
		this._initialized &&= (super.dispose(), !1), this._fadeMaterialManager.dispose(), this._previousCamera = null, this._previousCameraMatrix = null;
	}
};
export { x as TilesFadePlugin };

//# sourceMappingURL=index.babylonjs-plugins.js.map