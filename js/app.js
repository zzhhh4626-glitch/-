import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { RubiksCube, FACE_COLORS, easeOutCubic } from "./RubiksCube.js";

const canvas = document.getElementById("c");
const elMoves = document.getElementById("moves");
const elTimer = document.getElementById("timer");
const elSpeed = document.getElementById("speed");
const elSpeedVal = document.getElementById("speedVal");
const elZoom = document.getElementById("zoom");
const elZoomVal = document.getElementById("zoomVal");
const elBest = document.getElementById("best");
const elStatus = document.getElementById("status");
const btn2 = document.getElementById("btn2");
const btn3 = document.getElementById("btn3");
const faceOrientSection = document.getElementById("faceOrientSection");
const faceColorBtns = () =>
  [...document.querySelectorAll("#faceColors .face-swatch")];
const uiDock = document.getElementById("uiDock");
const uiToggle = document.getElementById("uiToggle");
const uiCollapse = document.getElementById("uiCollapse");
const uiScrim = document.getElementById("uiScrim");
const miniStats = document.getElementById("miniStats");
const miniMoves = document.getElementById("miniMoves");
const miniTimer = document.getElementById("miniTimer");

/** 相机距离：滑条 40~110 映射到实际距离（合理范围，避免贴脸/过远） */
const ZOOM_DIST_MIN = 4.2;
const ZOOM_DIST_MAX = 11.0;
const ZOOM_SLIDER_MIN = 40;
const ZOOM_SLIDER_MAX = 110;

const FACE_LABEL = {
  U: "白",
  D: "黄",
  F: "绿",
  B: "蓝",
  R: "红",
  L: "橙",
};

/** 对面色（头顶极点 = 底面的对面） */
const FACE_OPPOSITE = {
  U: "D",
  D: "U",
  F: "B",
  B: "F",
  R: "L",
  L: "R",
};

// ——— Renderer / Scene ———
const renderer = new THREE.WebGLRenderer({
  canvas,
  antialias: true,
  alpha: false,
  powerPreference: "high-performance",
});
renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.25;

const scene = new THREE.Scene();
scene.background = new THREE.Color(0x07090f);
scene.fog = new THREE.Fog(0x07090f, 14, 32);

const camera = new THREE.PerspectiveCamera(
  42,
  window.innerWidth / window.innerHeight,
  0.1,
  100
);
// 初始斜视位（稍后按远近设定统一拉到合理距离）
camera.position.set(4.2, 3.4, 5.2);

// 多方向补光：去掉底盘后底面也要能看清颜色
const ambient = new THREE.AmbientLight(0xffffff, 0.55);
scene.add(ambient);

const hemi = new THREE.HemisphereLight(0xd0dcff, 0xc8b090, 0.85);
scene.add(hemi);

const key = new THREE.DirectionalLight(0xffffff, 1.15);
key.position.set(5, 10, 6);
key.castShadow = true;
key.shadow.mapSize.set(1024, 1024);
key.shadow.camera.near = 1;
key.shadow.camera.far = 30;
key.shadow.camera.left = -6;
key.shadow.camera.right = 6;
key.shadow.camera.top = 6;
key.shadow.camera.bottom = -6;
key.shadow.bias = -0.0002;
scene.add(key);

const fill = new THREE.DirectionalLight(0xb0c4ff, 0.65);
fill.position.set(-6, 4, -4);
scene.add(fill);

// 底部主补光 — 保证 D 面（黄）从下方可见
const bottom = new THREE.DirectionalLight(0xfff2d6, 1.05);
bottom.position.set(0, -8, 2);
scene.add(bottom);

const bottomFill = new THREE.PointLight(0xffe8c8, 1.2, 18);
bottomFill.position.set(0, -4, 0);
scene.add(bottomFill);

const rim = new THREE.PointLight(0x9aa8ff, 0.7, 22);
rim.position.set(-3, 2, 4);
scene.add(rim);

const front = new THREE.DirectionalLight(0xffffff, 0.35);
front.position.set(0, 2, 8);
scene.add(front);

// Orbit 环绕视角（与改 Trackball 之前一致）
const controls = new OrbitControls(camera, canvas);
controls.enableDamping = true;
controls.dampingFactor = 0.08;
controls.rotateSpeed = 0.72;
controls.zoomSpeed = 0.9;
// 禁止过近（贴脸只剩一格）/ 过远
controls.minDistance = ZOOM_DIST_MIN;
controls.maxDistance = ZOOM_DIST_MAX;
controls.target.set(0, 0, 0);
controls.enablePan = false;
controls.maxPolarAngle = Math.PI;
controls.minPolarAngle = 0;

function isNarrowScreen() {
  return window.matchMedia("(max-width: 720px)").matches;
}

/** 滑条值 → 相机距离 */
function sliderToDistance(sliderVal) {
  const t =
    (Number(sliderVal) - ZOOM_SLIDER_MIN) /
    (ZOOM_SLIDER_MAX - ZOOM_SLIDER_MIN);
  return ZOOM_DIST_MIN + Math.max(0, Math.min(1, t)) * (ZOOM_DIST_MAX - ZOOM_DIST_MIN);
}

/** 距离 → 滑条值 */
function distanceToSlider(dist) {
  const t =
    (dist - ZOOM_DIST_MIN) / (ZOOM_DIST_MAX - ZOOM_DIST_MIN);
  return Math.round(
    ZOOM_SLIDER_MIN +
      Math.max(0, Math.min(1, t)) * (ZOOM_SLIDER_MAX - ZOOM_SLIDER_MIN)
  );
}

function zoomLabel(sliderVal) {
  const v = Number(sliderVal);
  if (v <= 52) return "较近";
  if (v <= 70) return "适中";
  if (v <= 90) return "较远";
  return "很远";
}

function getPreferredDistance() {
  if (elZoom) return sliderToDistance(elZoom.value);
  return isNarrowScreen() ? 8.0 : 6.8;
}

/** 保持朝向，只改与目标的距离 */
function setCameraDistance(dist) {
  const d = THREE.MathUtils.clamp(dist, ZOOM_DIST_MIN, ZOOM_DIST_MAX);
  const dir = camera.position.clone().sub(controls.target);
  if (dir.lengthSq() < 1e-8) {
    dir.set(0.55, 0.48, 0.72);
  }
  dir.normalize().multiplyScalar(d);
  camera.position.copy(controls.target).add(dir);
  controls.update();
  return d;
}

function syncZoomUIFromCamera() {
  if (!elZoom) return;
  const dist = camera.position.distanceTo(controls.target);
  const s = distanceToSlider(dist);
  elZoom.value = String(s);
  if (elZoomVal) elZoomVal.textContent = zoomLabel(s);
}

function applyZoomFromSlider() {
  if (!elZoom) return;
  const dist = sliderToDistance(elZoom.value);
  if (elZoomVal) elZoomVal.textContent = zoomLabel(elZoom.value);
  setCameraDistance(dist);
  try {
    localStorage.setItem("cube-zoom", elZoom.value);
  } catch (_) {}
}

function initZoomDefault() {
  // 手机默认更远，避免一脸色块；桌面适中
  let slider = isNarrowScreen() ? 82 : 68;
  try {
    const saved = localStorage.getItem("cube-zoom");
    if (saved != null && saved !== "") slider = Number(saved);
  } catch (_) {}
  if (elZoom) elZoom.value = String(slider);
  if (elZoomVal) elZoomVal.textContent = zoomLabel(slider);
  setCameraDistance(sliderToDistance(slider));
}

initZoomDefault();

// ——— Cube ———
let timerStarted = false;
let timerBase = 0;
let timerAccum = 0;
let timerRaf = 0;
let playing = false;
let lastSolveMs = null;

const cube = new RubiksCube(scene, {
  size: 3,
  animMs: Number(elSpeed.value),
  onMove: ({ moves, reset, scrambleDone }) => {
    elMoves.textContent = String(moves);
    if (miniMoves) miniMoves.textContent = String(moves);
    if (reset) {
      stopTimer(true);
      setStatus("就绪");
    }
    if (scrambleDone) {
      stopTimer(true);
      playing = true;
      setStatus("挑战中");
    }
    if (!reset && !scrambleDone && moves > 0 && playing && !timerStarted) {
      startTimer();
      setStatus("挑战中");
    }
  },
  onSolved: () => {
    if (!playing) return;
    stopTimer(false);
    playing = false;
    lastSolveMs = timerAccum;
    const t = formatTime(lastSolveMs);
    const m = elMoves.textContent;
    if (elBest) elBest.textContent = t;
    setStatus(`已还原 · ${t} · ${m} 步`, true);
  },
  onBusy: (b) => {
    canvas.classList.toggle("turning", b);
  },
});

function setStatus(text, solved = false) {
  if (!elStatus) return;
  elStatus.textContent = text;
  elStatus.classList.toggle("solved", solved);
}

// ——— Timer ———
function formatTime(ms) {
  const total = Math.max(0, Math.floor(ms / 1000));
  const m = Math.floor(total / 60);
  const r = total % 60;
  return `${m}:${String(r).padStart(2, "0")}`;
}

function syncTimerDisplay(text) {
  elTimer.textContent = text;
  if (miniTimer) miniTimer.textContent = text;
}

function startTimer() {
  timerStarted = true;
  timerBase = performance.now();
  const loop = () => {
    if (!timerStarted) return;
    syncTimerDisplay(formatTime(timerAccum + (performance.now() - timerBase)));
    timerRaf = requestAnimationFrame(loop);
  };
  timerRaf = requestAnimationFrame(loop);
}

function stopTimer(reset) {
  if (timerStarted) {
    timerAccum += performance.now() - timerBase;
    timerStarted = false;
    cancelAnimationFrame(timerRaf);
  }
  if (reset) {
    timerAccum = 0;
    syncTimerDisplay("0:00");
  } else {
    syncTimerDisplay(formatTime(timerAccum));
  }
}

// ——— Pointer interaction ———
const raycaster = new THREE.Raycaster();
const pointer = new THREE.Vector2();

let dragMode = null;
let down = null;
const DRAG_THRESHOLD = 8;

function setPointer(e) {
  const rect = canvas.getBoundingClientRect();
  const x = (e.clientX - rect.left) / rect.width;
  const y = (e.clientY - rect.top) / rect.height;
  pointer.set(x * 2 - 1, -(y * 2 - 1));
}

function hitCubie(e) {
  setPointer(e);
  raycaster.setFromCamera(pointer, camera);
  const hits = raycaster.intersectObjects(cube.getPickables(), false);
  return hits.find((h) => h.object.userData?.isCubie) || null;
}

function onPointerDown(e) {
  if (e.button === 2 || e.button === 1 || e.altKey || e.ctrlKey || e.metaKey) {
    dragMode = "orbit";
    controls.enabled = true;
    canvas.classList.add("grabbing");
    return;
  }
  if (e.button !== 0) return;
  if (cube.busy) return;

  const hit = hitCubie(e);
  if (!hit) {
    dragMode = "orbit";
    controls.enabled = true;
    canvas.classList.add("grabbing");
    return;
  }

  controls.enabled = false;
  dragMode = "maybe-turn";
  down = {
    x: e.clientX,
    y: e.clientY,
    hit,
    pointerId: e.pointerId,
  };
  try {
    canvas.setPointerCapture(e.pointerId);
  } catch (_) {}
}

function onPointerMove(e) {
  if (!down || dragMode !== "maybe-turn") return;
  const dx = e.clientX - down.x;
  const dy = e.clientY - down.y;
  if (dx * dx + dy * dy < DRAG_THRESHOLD * DRAG_THRESHOLD) return;

  dragMode = "turn";
  canvas.classList.add("turning");

  const camRight = new THREE.Vector3();
  const camUp = new THREE.Vector3();
  camera.matrixWorld.extractBasis(camRight, camUp, new THREE.Vector3());
  const dragWorld = camRight
    .multiplyScalar(dx)
    .add(camUp.multiplyScalar(-dy));

  const move = cube.resolveDragTurn(down.hit, dragWorld);
  down = null;

  if (move) {
    if (!playing) playing = true;
    cube.turn(move.axis, move.layer, move.dir).finally(() => {
      dragMode = null;
      controls.enabled = true;
      canvas.classList.remove("turning");
    });
  } else {
    dragMode = null;
    controls.enabled = true;
    canvas.classList.remove("turning");
  }
}

function onPointerUp(e) {
  if (down && dragMode === "maybe-turn") {
    down = null;
  }
  if (dragMode === "orbit" || dragMode === "maybe-turn") {
    dragMode = null;
  }
  controls.enabled = !cube.busy;
  canvas.classList.remove("grabbing");
  try {
    if (e.pointerId != null) canvas.releasePointerCapture(e.pointerId);
  } catch (_) {}
}

canvas.addEventListener("pointerdown", onPointerDown);
window.addEventListener("pointermove", onPointerMove);
window.addEventListener("pointerup", onPointerUp);
canvas.addEventListener("contextmenu", (e) => e.preventDefault());

// ——— UI ———
document.getElementById("scramble").addEventListener("click", async () => {
  if (cube.busy) return;
  playing = false;
  stopTimer(true);
  setStatus("打乱中…");
  await cube.scramble();
  playing = true;
  setStatus("挑战中");
});

document.getElementById("reset").addEventListener("click", () => {
  if (cube.busy) return;
  playing = false;
  cube.reset();
  stopTimer(true);
  setStatus("就绪");
});

document.getElementById("undo").addEventListener("click", async () => {
  if (cube.busy) return;
  await cube.undo();
});

elSpeed.addEventListener("input", () => {
  const v = Number(elSpeed.value);
  elSpeedVal.textContent = `${v}ms`;
  cube.setAnimMs(v);
});

elZoom?.addEventListener("input", () => {
  applyZoomFromSlider();
});

// 滚轮/双指缩放后，同步滑条读数
controls.addEventListener("end", () => {
  syncZoomUIFromCamera();
});

function setSize(n) {
  if (cube.busy || cube.size === n) return;
  playing = false;
  stopTimer(true);
  cube.rebuild(n);
  btn2.classList.toggle("active", n === 2);
  btn3.classList.toggle("active", n === 3);
  // 切换规格时保持当前远近偏好，2x2 略近一点
  const base = getPreferredDistance();
  const dist = n === 2 ? Math.max(ZOOM_DIST_MIN, base * 0.92) : base;
  setCameraDistance(dist);
  camera.up.set(0, 1, 0);
  syncZoomUIFromCamera();
  updateFaceOrientUI();
  clearFaceActive();
  setStatus(n === 2 ? "2×2 就绪" : "3×3 就绪");
}

btn2.addEventListener("click", () => setSize(2));
btn3.addEventListener("click", () => setSize(3));

// ——— 3×3 底面视角：旋转魔方本体，使该色面 = 世界脚底(−Y)，对面 = 头顶(+Y) ———
let camAnimating = false;

function updateFaceOrientUI() {
  if (!faceOrientSection) return;
  faceOrientSection.classList.toggle("is-disabled", cube.size !== 3);
}

function clearFaceActive() {
  faceColorBtns().forEach((b) => b.classList.remove("active"));
}

/** 标准观察位：世界 +Y 为顶、−Y 为底（Orbit 极点锁定轴） */
function standardCameraPose(dist) {
  const d = THREE.MathUtils.clamp(
    dist ?? getPreferredDistance(),
    ZOOM_DIST_MIN,
    ZOOM_DIST_MAX
  );
  const pos = new THREE.Vector3(0.55, 0.48, 0.72)
    .normalize()
    .multiplyScalar(d)
    .add(controls.target);
  return { pos, up: new THREE.Vector3(0, 1, 0), dist: d };
}

/**
 * 点选颜色：
 * 1) 旋转整个魔方，使该色中心面朝世界 −Y（脚底极点）
 * 2) 其对面自然朝 +Y（头顶极点）
 * 3) 相机恢复标准 up=(0,1,0)，Orbit 锁极点即顶/底色
 */
function orientColorAsBottom(faceKey) {
  if (cube.size !== 3 || camAnimating || cube.busy) return;
  const colorHex = FACE_COLORS[faceKey];
  if (colorHex == null) return;

  const nLocal = cube.getCenterFaceLocalNormal(colorHex);
  if (!nLocal) {
    setStatus("未找到该色中心面");
    return;
  }

  const qStart = cube.root.quaternion.clone();
  const qEnd = cube.quaternionForBottomNormal(nLocal);

  // 置底时用当前远近设定，避免又贴回一脸
  const { pos: endPos, up: endUp } = standardCameraPose(getPreferredDistance());
  const startPos = camera.position.clone();
  const startUp = camera.up.clone().normalize();

  camAnimating = true;
  controls.enabled = false;
  const dur = 480;
  const t0 = performance.now();

  const tick = (now) => {
    const t = Math.min(1, (now - t0) / dur);
    const e = easeOutCubic(t);

    // 魔方整体朝向：脚底 = 所选色，头顶 = 对面色
    cube.root.quaternion.slerpQuaternions(qStart, qEnd, e);

    camera.position.lerpVectors(startPos, endPos, e);
    camera.up.lerpVectors(startUp, endUp, e).normalize();
    // 防止 up 退化
    if (camera.up.lengthSq() < 0.5) camera.up.copy(endUp);
    camera.lookAt(controls.target);

    if (t < 1) {
      requestAnimationFrame(tick);
    } else {
      cube.root.quaternion.copy(qEnd);
      cube.orientFaceKey = faceKey;

      camera.position.copy(endPos);
      camera.up.copy(endUp);
      camera.lookAt(controls.target);
      controls.target.set(0, 0, 0);
      // 强制 Orbit 以世界 Y 为极轴（头顶/脚底）
      controls.update();

      camAnimating = false;
      controls.enabled = true;

      clearFaceActive();
      document
        .querySelector(`#faceColors .face-swatch[data-face="${faceKey}"]`)
        ?.classList.add("active");

      const bottom = FACE_LABEL[faceKey] || faceKey;
      const topKey = FACE_OPPOSITE[faceKey];
      const top = FACE_LABEL[topKey] || topKey;
      setStatus(`脚底${bottom} · 头顶${top}`);
    }
  };
  requestAnimationFrame(tick);
}

faceColorBtns().forEach((btn) => {
  btn.addEventListener("click", () => {
    const face = btn.dataset.face;
    if (face) orientColorAsBottom(face);
  });
});

updateFaceOrientUI();

window.addEventListener("keydown", (e) => {
  if (e.target.matches("input, textarea")) return;
  const k = e.key.toLowerCase();
  if (k === "s" && !e.metaKey && !e.ctrlKey) {
    document.getElementById("scramble").click();
  } else if (k === "r" && !e.metaKey && !e.ctrlKey) {
    document.getElementById("reset").click();
  } else if ((k === "z" && (e.ctrlKey || e.metaKey)) || k === "u") {
    e.preventDefault();
    document.getElementById("undo").click();
  } else if (k === "2") setSize(2);
  else if (k === "3") setSize(3);
});

function onResize() {
  const w = window.innerWidth;
  const h = window.innerHeight;
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
  renderer.setSize(w, h);
}
window.addEventListener("resize", onResize);

function frame() {
  requestAnimationFrame(frame);
  controls.update();
  renderer.render(scene, camera);
}
frame();

// 轻微开场旋转
let intro = true;
const introStart = performance.now();
function introSpin() {
  if (!intro) return;
  const t = (performance.now() - introStart) / 1000;
  if (t < 2.2) {
    camera.position.applyAxisAngle(new THREE.Vector3(0, 1, 0), 0.0035);
    camera.lookAt(controls.target);
    requestAnimationFrame(introSpin);
  } else {
    intro = false;
  }
}
introSpin();
canvas.addEventListener("pointerdown", () => {
  intro = false;
}, { once: true });

// ——— 侧栏收缩：手机默认收起，角落只留小按钮 ———
const UI_KEY = "cube-ui-open";

function isMobileUI() {
  return window.matchMedia("(max-width: 720px)").matches;
}

function setUiOpen(open, { persist = true } = {}) {
  if (!uiDock) return;
  uiDock.classList.toggle("is-open", open);
  uiToggle?.setAttribute("aria-expanded", open ? "true" : "false");
  uiToggle?.setAttribute("aria-label", open ? "收起菜单" : "展开菜单");
  document
    .getElementById("sidePanel")
    ?.setAttribute("aria-hidden", open ? "false" : "true");
  uiScrim?.classList.toggle("is-on", open && isMobileUI());
  uiScrim?.setAttribute("aria-hidden", open && isMobileUI() ? "false" : "true");
  miniStats?.classList.toggle("is-hidden", open);
  miniStats?.setAttribute("aria-hidden", open ? "true" : "false");
  if (persist) {
    try {
      localStorage.setItem(UI_KEY, open ? "1" : "0");
    } catch (_) {}
  }
}

function toggleUi() {
  setUiOpen(!uiDock?.classList.contains("is-open"));
}

function initUiDock() {
  // 手机默认收起，避免挡魔方；桌面默认展开
  let open = !isMobileUI();
  try {
    if (isMobileUI()) open = false;
    else {
      const saved = localStorage.getItem(UI_KEY);
      if (saved === "0") open = false;
      if (saved === "1") open = true;
    }
  } catch (_) {
    open = !isMobileUI();
  }
  setUiOpen(open, { persist: false });

  uiToggle?.addEventListener("click", (e) => {
    e.stopPropagation();
    toggleUi();
  });
  uiCollapse?.addEventListener("click", (e) => {
    e.stopPropagation();
    setUiOpen(false);
  });
  uiScrim?.addEventListener("click", () => setUiOpen(false));

  // 手机：操作后自动收起，方便继续拧
  const autoCloseIds = ["scramble", "reset", "undo"];
  for (const id of autoCloseIds) {
    document.getElementById(id)?.addEventListener("click", () => {
      if (isMobileUI()) setTimeout(() => setUiOpen(false), 80);
    });
  }
  document.getElementById("faceColors")?.addEventListener("click", (e) => {
    if (e.target.closest(".face-swatch") && isMobileUI()) {
      setTimeout(() => setUiOpen(false), 120);
    }
  });

  window.addEventListener("resize", () => {
    const openNow = uiDock?.classList.contains("is-open");
    uiScrim?.classList.toggle("is-on", !!openNow && isMobileUI());
  });
}

initUiDock();

setStatus("就绪");
