import * as THREE from "three";

/** 标准西式配色 */
export const FACE_COLORS = {
  R: 0xc41e3a, // 红 +X
  L: 0xff5800, // 橙 -X
  U: 0xffffff, // 白 +Y
  D: 0xffd500, // 黄 -Y
  F: 0x009e60, // 绿 +Z
  B: 0x0051ba, // 蓝 -Z
  plastic: 0x0a0c12,
};

export function easeOutCubic(t) {
  return 1 - Math.pow(1 - t, 3);
}

export class RubiksCube {
  /**
   * @param {THREE.Scene} scene
   * @param {object} opts
   */
  constructor(scene, opts = {}) {
    this.scene = scene;
    this.size = opts.size || 3;
    this.animMs = opts.animMs || 180;
    this.root = new THREE.Group();
    this.root.name = "rubiks-root";
    scene.add(this.root);

    this.cubies = [];
    this.busy = false;
    this.history = [];
    this.moveCount = 0;
    this.onMove = opts.onMove || (() => {});
    this.onSolved = opts.onSolved || (() => {});
    this.onBusy = opts.onBusy || (() => {});

    this._turnGroup = new THREE.Group();
    this.root.add(this._turnGroup);

    this._materials = this._createMaterials();
    this.rebuild(this.size);
  }

  _createMaterials() {
    // 轻微自发光，避免某侧光照不足时颜色发黑
    const make = (color, rough = 0.38, metal = 0.06, emit = 0.22) => {
      const c = new THREE.Color(color);
      return new THREE.MeshStandardMaterial({
        color: c,
        roughness: rough,
        metalness: metal,
        emissive: c.clone().multiplyScalar(emit),
        emissiveIntensity: 1,
        flatShading: false,
      });
    };

    return {
      R: make(FACE_COLORS.R, 0.34, 0.08, 0.28),
      L: make(FACE_COLORS.L, 0.34, 0.08, 0.28),
      U: make(FACE_COLORS.U, 0.3, 0.04, 0.2),
      D: make(FACE_COLORS.D, 0.32, 0.06, 0.32), // 底面黄：更亮一点
      F: make(FACE_COLORS.F, 0.34, 0.08, 0.26),
      B: make(FACE_COLORS.B, 0.34, 0.08, 0.26),
      plastic: new THREE.MeshStandardMaterial({
        color: FACE_COLORS.plastic,
        roughness: 0.85,
        metalness: 0.05,
        emissive: 0x000000,
      }),
    };
  }

  setAnimMs(ms) {
    this.animMs = ms;
  }

  clear() {
    // detach any cubies still in turn group
    while (this._turnGroup.children.length) {
      this.root.attach(this._turnGroup.children[0]);
    }
    for (const c of this.cubies) {
      c.removeFromParent();
      c.geometry?.dispose?.();
      if (Array.isArray(c.material)) {
        for (const m of c.material) m.dispose?.();
      }
    }
    this.cubies = [];
    this.history = [];
    this.moveCount = 0;
    this._turnGroup.rotation.set(0, 0, 0);
  }

  rebuild(size = this.size) {
    this.clear();
    this.size = size;
    // 整体朝向复位：世界 +Y 为顶、−Y 为底（Orbit 极点）
    this.root.quaternion.identity();
    this.root.rotation.set(0, 0, 0);
    this.orientFaceKey = null;

    // 逻辑坐标始终用整数：3x3 → -1,0,1；2x2 → -1,1
    // 2x2 的世界间距需减半，否则角块中心相距 2×scale，会「炸开」
    const coords = size === 2 ? [-1, 1] : [-1, 0, 1];
    const gap = 0.045;
    const cubieSize = size === 2 ? 0.94 : 0.92;
    this._scale = cubieSize + gap; // 相邻逻辑格（差为 1）时的中心距
    // 2x2 逻辑坐标差为 2，所以世界步长 = scale/2，相邻中心距 = scale
    this._posScale = size === 2 ? this._scale * 0.5 : this._scale;
    this._cubieSize = cubieSize;
    this._coords = coords;
    this._max = 1;

    for (const ix of coords) {
      for (const iy of coords) {
        for (const iz of coords) {
          if (size === 3 && ix === 0 && iy === 0 && iz === 0) continue;
          const cubie = this._makeCubie(ix, iy, iz);
          this.cubies.push(cubie);
          this.root.add(cubie);
        }
      }
    }
    this.busy = false;
    this.onBusy(false);
    this.onMove({ moves: 0, reset: true });
  }

  _makeCubie(ix, iy, iz) {
    const mats = [
      (ix === this._max ? this._materials.R : this._materials.plastic).clone(),
      (ix === -this._max ? this._materials.L : this._materials.plastic).clone(),
      (iy === this._max ? this._materials.U : this._materials.plastic).clone(),
      (iy === -this._max ? this._materials.D : this._materials.plastic).clone(),
      (iz === this._max ? this._materials.F : this._materials.plastic).clone(),
      (iz === -this._max ? this._materials.B : this._materials.plastic).clone(),
    ];

    const geo = new THREE.BoxGeometry(
      this._cubieSize,
      this._cubieSize,
      this._cubieSize
    );
    const mesh = new THREE.Mesh(geo, mats);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    mesh.position.set(
      ix * this._posScale,
      iy * this._posScale,
      iz * this._posScale
    );
    mesh.quaternion.identity();
    mesh.rotation.set(0, 0, 0);
    mesh.userData = {
      ix,
      iy,
      iz,
      isCubie: true,
    };
    return mesh;
  }

  getPickables() {
    return this.cubies;
  }

  _layerCubies(axis, layer) {
    const key = axis === "x" ? "ix" : axis === "y" ? "iy" : "iz";
    return this.cubies.filter((c) => c.userData[key] === layer);
  }

  /**
   * @param {'x'|'y'|'z'} axis
   * @param {-1|0|1} layer
   * @param {1|-1} dir
   * @param {{record?: boolean, silent?: boolean}} opts
   */
  turn(axis, layer, dir, opts = {}) {
    const record = opts.record !== false;
    if (this.busy) return Promise.resolve(false);

    const cubies = this._layerCubies(axis, layer);
    if (!cubies.length) return Promise.resolve(false);

    this.busy = true;
    this.onBusy(true);

    this._turnGroup.rotation.set(0, 0, 0);
    this._turnGroup.updateMatrixWorld(true);

    for (const c of cubies) {
      this._turnGroup.attach(c);
    }

    const target = (Math.PI / 2) * dir;
    const start = performance.now();
    const duration = Math.max(60, this.animMs);

    return new Promise((resolve) => {
      const tick = (now) => {
        const t = Math.min(1, (now - start) / duration);
        const e = easeOutCubic(t);
        this._turnGroup.rotation[axis] = target * e;

        if (t < 1) {
          requestAnimationFrame(tick);
        } else {
          this._turnGroup.rotation[axis] = target;
          this._turnGroup.updateMatrixWorld(true);
          this._finalizeTurn(cubies, axis, dir);
          if (record) {
            this.history.push({ axis, layer, dir });
            this.moveCount += 1;
            this.onMove({ moves: this.moveCount });
          }
          this.busy = false;
          this.onBusy(false);
          if (!opts.silent && this.isSolved()) {
            this.onSolved();
          }
          resolve(true);
        }
      };
      requestAnimationFrame(tick);
    });
  }

  _finalizeTurn(cubies, axis, dir) {
    // attach 会保留动画后的世界姿态（已含 90°），不要再乘一次旋转
    for (const c of cubies) {
      this.root.attach(c);
    }

    const angle = (Math.PI / 2) * dir;
    const rot = new THREE.Matrix4();
    if (axis === "x") rot.makeRotationX(angle);
    else if (axis === "y") rot.makeRotationY(angle);
    else rot.makeRotationZ(angle);

    for (const c of cubies) {
      const v = new THREE.Vector3(c.userData.ix, c.userData.iy, c.userData.iz);
      v.applyMatrix4(rot);
      c.userData.ix = Math.round(v.x);
      c.userData.iy = Math.round(v.y);
      c.userData.iz = Math.round(v.z);

      c.position.set(
        c.userData.ix * this._posScale,
        c.userData.iy * this._posScale,
        c.userData.iz * this._posScale
      );

      // 姿态已由 attach 继承，只做 90° 网格吸附
      this._snapCubieRotation(c);
    }

    this._turnGroup.rotation.set(0, 0, 0);
  }

  _snapCubieRotation(mesh) {
    mesh.updateMatrix();
    const m = new THREE.Matrix4().compose(
      new THREE.Vector3(),
      mesh.quaternion,
      new THREE.Vector3(1, 1, 1)
    );
    const x = new THREE.Vector3();
    const y = new THREE.Vector3();
    const z = new THREE.Vector3();
    m.extractBasis(x, y, z);

    const snapVec = (v) => {
      const ax = Math.abs(v.x);
      const ay = Math.abs(v.y);
      const az = Math.abs(v.z);
      if (ax >= ay && ax >= az) return new THREE.Vector3(Math.sign(v.x) || 1, 0, 0);
      if (ay >= ax && ay >= az) return new THREE.Vector3(0, Math.sign(v.y) || 1, 0);
      return new THREE.Vector3(0, 0, Math.sign(v.z) || 1);
    };

    let sx = snapVec(x);
    let sy = snapVec(y);
    let sz = new THREE.Vector3().crossVectors(sx, sy);
    if (sz.lengthSq() < 0.5) {
      sz = snapVec(z);
      sx = new THREE.Vector3().crossVectors(sy, sz);
      if (sx.lengthSq() < 0.5) {
        sx = snapVec(x);
        sy = new THREE.Vector3().crossVectors(sz, sx);
        sz = new THREE.Vector3().crossVectors(sx, sy);
      } else {
        sy = new THREE.Vector3().crossVectors(sz, sx);
      }
    } else {
      // 保持右手系并正交化
      sy = new THREE.Vector3().crossVectors(sz, sx);
      sz = new THREE.Vector3().crossVectors(sx, sy);
    }
    sx.normalize();
    sy.normalize();
    sz.normalize();

    // 若变成左手系则翻转
    if (new THREE.Vector3().crossVectors(sx, sy).dot(sz) < 0) {
      sz.negate();
    }

    const nm = new THREE.Matrix4().makeBasis(sx, sy, sz);
    const q = new THREE.Quaternion().setFromRotationMatrix(nm);
    mesh.quaternion.copy(q);
    mesh.rotation.setFromQuaternion(q);
  }

  /**
   * 3×3：指定颜色中心块朝外法线（魔方局部坐标，未乘 root 旋转）。
   * @param {number} colorHex
   * @returns {THREE.Vector3|null}
   */
  getCenterFaceLocalNormal(colorHex) {
    if (this.size !== 3) return null;
    for (const c of this.cubies) {
      const { ix, iy, iz } = c.userData;
      const zeros =
        (ix === 0 ? 1 : 0) + (iy === 0 ? 1 : 0) + (iz === 0 ? 1 : 0);
      // 面心：恰好两个坐标为 0
      if (zeros !== 2) continue;

      const axis = ix !== 0 ? "x" : iy !== 0 ? "y" : "z";
      const layer = ix !== 0 ? ix : iy !== 0 ? iy : iz;
      const col = this._outwardColor(c, axis, layer);
      if (col !== colorHex) continue;

      // 中心块位置方向即该面朝外（层转后仍成立）
      return new THREE.Vector3(ix, iy, iz).normalize();
    }
    return null;
  }

  /** @deprecated 使用 getCenterFaceLocalNormal */
  getCenterFaceNormal(colorHex) {
    return this.getCenterFaceLocalNormal(colorHex);
  }

  /**
   * 将魔方整体旋转，使局部法线 N_local 对齐世界 −Y（脚底极点）。
   * 这样 Orbit 头顶(+Y)/脚底(−Y) 极点对应：对面色 / 该色。
   * @param {THREE.Vector3} nLocal
   * @returns {THREE.Quaternion} 目标 root 四元数
   */
  quaternionForBottomNormal(nLocal) {
    const n = nLocal.clone().normalize();
    const down = new THREE.Vector3(0, -1, 0);
    return new THREE.Quaternion().setFromUnitVectors(n, down);
  }

  isSolved() {
    return this._checkFaceletSolved();
  }

  _checkFaceletSolved() {
    const faces = [
      { axis: "x", layer: 1 },
      { axis: "x", layer: -1 },
      { axis: "y", layer: 1 },
      { axis: "y", layer: -1 },
      { axis: "z", layer: 1 },
      { axis: "z", layer: -1 },
    ];

    for (const f of faces) {
      const layer = this._layerCubies(f.axis, f.layer);
      if (!layer.length) continue;
      let colorKey = null;
      for (const c of layer) {
        const col = this._outwardColor(c, f.axis, f.layer);
        // 外侧面不应是塑料黑
        if (col === FACE_COLORS.plastic) return false;
        if (colorKey === null) colorKey = col;
        else if (colorKey !== col) return false;
      }
    }
    return true;
  }

  _outwardColor(cubie, axis, layerSign) {
    const outward = new THREE.Vector3(
      axis === "x" ? layerSign : 0,
      axis === "y" ? layerSign : 0,
      axis === "z" ? layerSign : 0
    );
    const locals = [
      new THREE.Vector3(1, 0, 0),
      new THREE.Vector3(-1, 0, 0),
      new THREE.Vector3(0, 1, 0),
      new THREE.Vector3(0, -1, 0),
      new THREE.Vector3(0, 0, 1),
      new THREE.Vector3(0, 0, -1),
    ];
    let best = 0;
    let bestDot = -Infinity;
    for (let i = 0; i < 6; i++) {
      const w = locals[i].clone().applyQuaternion(cubie.quaternion);
      const d = w.dot(outward);
      if (d > bestDot) {
        bestDot = d;
        best = i;
      }
    }
    return cubie.material[best].color.getHex();
  }

  async undo() {
    if (this.busy || !this.history.length) return false;
    const last = this.history.pop();
    const ok = await this.turn(last.axis, last.layer, -last.dir, {
      record: false,
      silent: true,
    });
    if (ok) {
      this.moveCount = Math.max(0, this.moveCount - 1);
      this.onMove({ moves: this.moveCount });
    }
    return ok;
  }

  async scramble(n) {
    if (this.busy) return;
    const moves = n ?? (this.size === 2 ? 12 : 25);
    const axes = ["x", "y", "z"];
    const layers = this.size === 2 ? [-1, 1] : [-1, 0, 1];
    let prev = null;
    this.history = [];
    this.moveCount = 0;
    this.onMove({ moves: 0, reset: true });

    for (let i = 0; i < moves; i++) {
      let axis, layer, dir;
      do {
        axis = axes[(Math.random() * 3) | 0];
        layer = layers[(Math.random() * layers.length) | 0];
        dir = Math.random() < 0.5 ? 1 : -1;
      } while (prev && prev.axis === axis && prev.layer === layer);

      const saved = this.animMs;
      this.animMs = Math.min(90, saved * 0.45);
      await this.turn(axis, layer, dir, { record: true, silent: true });
      this.animMs = saved;
      prev = { axis, layer, dir };
    }
    this.moveCount = 0;
    this.history = [];
    this.onMove({ moves: 0, scrambleDone: true });
  }

  reset() {
    if (this.busy) return;
    this.rebuild(this.size);
  }

  /**
   * 拖拽转层。轴向在世界空间判定后，映射到魔方局部 xyz（兼容 root 整体旋转）。
   * @returns {{axis:'x'|'y'|'z', layer:number, dir:1|-1}|null}
   */
  resolveDragTurn(hit, dragWorld) {
    if (!hit?.face) return null;

    const normalWorld = hit.face.normal
      .clone()
      .transformDirection(hit.object.matrixWorld)
      .normalize();

    const drag = dragWorld.clone();
    drag.projectOnPlane(normalWorld);
    if (drag.lengthSq() < 1e-8) return null;

    const candidates = [
      new THREE.Vector3(1, 0, 0),
      new THREE.Vector3(-1, 0, 0),
      new THREE.Vector3(0, 1, 0),
      new THREE.Vector3(0, -1, 0),
      new THREE.Vector3(0, 0, 1),
      new THREE.Vector3(0, 0, -1),
    ].filter((v) => Math.abs(v.dot(normalWorld)) < 0.5);

    let bestDir = candidates[0];
    let bestDot = -Infinity;
    for (const v of candidates) {
      const d = v.dot(drag);
      if (d > bestDot) {
        bestDot = d;
        bestDir = v;
      }
    }

    // 世界空间转轴
    const turnWorld = new THREE.Vector3()
      .crossVectors(normalWorld, bestDir)
      .normalize();

    // → 魔方局部（root 旋转后，层转仍绕局部轴）
    const invRoot = this.root.quaternion.clone().invert();
    const turnLocal = turnWorld.clone().applyQuaternion(invRoot);

    let axis = "x";
    let axisSign = Math.sign(turnLocal.x) || 1;
    const tx = Math.abs(turnLocal.x);
    const ty = Math.abs(turnLocal.y);
    const tz = Math.abs(turnLocal.z);
    if (ty >= tx && ty >= tz) {
      axis = "y";
      axisSign = Math.sign(turnLocal.y) || 1;
    } else if (tz >= tx && tz >= ty) {
      axis = "z";
      axisSign = Math.sign(turnLocal.z) || 1;
    }

    const ud = hit.object.userData;
    const layer = axis === "x" ? ud.ix : axis === "y" ? ud.iy : ud.iz;
    const dir = /** @type {1|-1} */ (axisSign);

    return { axis, layer, dir };
  }
}
