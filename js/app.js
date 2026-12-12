import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { CONFIG, sanitizeId } from './config.js';
import {
  OneEuroFilter,
  mapVideoPointsToScreen,
  computeStable25DPose,
  createQrDetector
} from './tracker.js';
import { setupControls } from './controls.js';

const GRACE_PERIOD_MS = 1500;

const video = document.getElementById('cam-video');
const arCanvas = document.getElementById('ar-canvas');
const hudCanvas = document.getElementById('hud-canvas');
const hudCtx = hudCanvas.getContext('2d');
const statusEl = document.getElementById('model-status');
const badgeEl = document.getElementById('track-badge');
const overlay = document.getElementById('start-overlay');
const startBtn = document.getElementById('start-btn');
const selfUploadCard = document.getElementById('self-upload-card');
const guestGlbInput = document.getElementById('guest-glb-input');
const guestUpBtn = document.getElementById('guest-up-btn');
const selfUpMsg = document.getElementById('self-up-msg');

const urlParams = new URLSearchParams(window.location.search);
let currentId = sanitizeId(urlParams.get('id') || '001');

// Temporary booth key via URL hash (#k=...) — never sent to server, wiped immediately
const hashParams = new URLSearchParams(window.location.hash.replace(/^#/, ''));
if (hashParams.get('k')) {
  sessionStorage.setItem('lnss_temp_booth_key', hashParams.get('k'));
  history.replaceState(null, '', window.location.pathname + window.location.search);
}
function getTempUploadKey() {
  return sessionStorage.getItem('lnss_temp_booth_key') || '';
}

let isModelReady = false;
let loadingId = null;
let syncTimer = null;

const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(60, window.innerWidth / window.innerHeight, 0.05, 100);
const renderer = new THREE.WebGLRenderer({
  canvas: arCanvas,
  alpha: true,
  antialias: true,
  preserveDrawingBuffer: true
});
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.15;

let focalPx = 700;
let lastViewW = 0;
let lastViewH = 0;

function syncViewportSize() {
  const w = video.clientWidth || window.innerWidth;
  const h = video.clientHeight || window.innerHeight;
  if (w === lastViewW && h === lastViewH) return { w, h };
  lastViewW = w;
  lastViewH = h;
  focalPx = (Math.hypot(w, h) * 0.5) / Math.tan(THREE.MathUtils.degToRad(CONFIG.DIAG_FOV_DEG) * 0.5);
  camera.fov = THREE.MathUtils.radToDeg(2.0 * Math.atan((h * 0.5) / focalPx));
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
  renderer.setSize(w, h, false);
  hudCanvas.width = w;
  hudCanvas.height = h;
  return { w, h };
}
window.addEventListener('resize', syncViewportSize);
syncViewportSize();

scene.add(new THREE.HemisphereLight(0xffffff, 0x475569, 2.4));
const dl1 = new THREE.DirectionalLight(0xffffff, 2.0);
dl1.position.set(2, 4, 5);
scene.add(dl1);
const dl2 = new THREE.DirectionalLight(0x93c5fd, 1.0);
dl2.position.set(-3, -2, 3);
scene.add(dl2);

// Strict nested transform hierarchy:
// anchorGroup (QR position/depth only)
//   └─ orientGroup (slight tabletop viewing tilt + glowing ground ring)
//        └─ offsetGroup (height slider only)
//             └─ scaleGroup (size slider & pinch scale only)
//                  └─ spinGroup (auto-spin Y only)
//                       └─ rotateGroup (user pitch/yaw/roll sliders & touch drag/twist)
//                            └─ modelMesh (feet bottom-center strictly at (0, 0, 0), facing +Z)
const anchorGroup = new THREE.Group();
anchorGroup.visible = false;
scene.add(anchorGroup);

const orientGroup = new THREE.Group();
orientGroup.rotation.x = 0.22; // Slight natural viewing angle (~12.5 deg)
anchorGroup.add(orientGroup);

const pedestalRing = new THREE.Mesh(
  new THREE.RingGeometry(0.42, 0.48, 40),
  new THREE.MeshBasicMaterial({
    color: 0x38bdf8,
    side: THREE.DoubleSide,
    transparent: true,
    opacity: 0.72
  })
);
pedestalRing.rotation.x = -Math.PI / 2; // Lies flat under character's feet
orientGroup.add(pedestalRing);

const offsetGroup = new THREE.Group();
orientGroup.add(offsetGroup);

const scaleGroup = new THREE.Group();
scaleGroup.scale.setScalar(1.35);
offsetGroup.add(scaleGroup);

const spinGroup = new THREE.Group();
scaleGroup.add(spinGroup);

const rotateGroup = new THREE.Group();
spinGroup.add(rotateGroup);

const gltfLoader = new GLTFLoader();
function loadModel(id) {
  if (loadingId === id) return;
  loadingId = id;
  currentId = id;
  isModelReady = false;
  statusEl.textContent = `⏳ 正在載入作品 #${id}.glb ...`;

  gltfLoader.load(
    `${CONFIG.MODEL_BASE_URL}/${id}.glb?t=${Date.now()}`,
    (gltf) => {
      if (syncTimer) {
        clearTimeout(syncTimer);
        syncTimer = null;
      }
      selfUploadCard.style.display = 'none';
      rotateGroup.clear();

      const model = gltf.scene;
      model.position.set(0, 0, 0);
      model.rotation.set(0, 0, 0);
      model.scale.setScalar(1);
      model.updateMatrixWorld(true);

      const rawBox = new THREE.Box3().setFromObject(model);
      if (rawBox.isEmpty()) {
        rawBox.set(new THREE.Vector3(-0.5, 0, -0.5), new THREE.Vector3(0.5, 1, 0.5));
      }

      const size = rawBox.getSize(new THREE.Vector3());
      const center = rawBox.getCenter(new THREE.Vector3());
      const maxDim = Math.max(size.x, size.y, size.z) || 1;
      const normScale = 1.0 / maxDim;

      // Normalize so bounding box bottom-center (centerX, minY, centerZ) is strictly at (0, 0, 0)
      model.scale.setScalar(normScale);
      model.position.set(
        -center.x * normScale,
        -rawBox.min.y * normScale,
        -center.z * normScale
      );

      // Standard glTF/Tripo models face +Z (toward camera) when rotation.y = 0
      rotateGroup.add(model);

      isModelReady = true;
      statusEl.textContent = `✅ 作品 #${id} 已就緒 ｜ 雙指縮放旋轉，按「📸 影相」打卡`;
      badgeEl.textContent = '🔍 請對準卡片 QR Code';
      badgeEl.className = 'badge';
    },
    undefined,
    () => {
      loadingId = null;
      isModelReady = false;
      statusEl.textContent = `🎨 等待綁定作品 #${id}（每 6 秒自動同步）...`;
      badgeEl.textContent = `⏳ 待綁定 #${id}`;
      badgeEl.className = 'badge waiting';
      if (getTempUploadKey() !== '') {
        guestUpBtn.disabled = false;
        guestUpBtn.textContent = `📱 手機已有 .glb？點此直接綁定 #${id}`;
        selfUploadCard.style.display = 'block';
      }
      if (syncTimer) clearTimeout(syncTimer);
      syncTimer = setTimeout(() => loadModel(id), 6000);
    }
  );
}
loadModel(currentId);

guestUpBtn.addEventListener('click', () => guestGlbInput.click());
guestGlbInput.addEventListener('change', async () => {
  const file = guestGlbInput.files.item(0);
  const tempKey = getTempUploadKey();
  if (!file || !tempKey) return;
  if (!file.name.toLowerCase().endsWith('.glb')) {
    selfUpMsg.style.color = '#f87171';
    selfUpMsg.textContent = '⚠️ 請選擇 .glb 格式檔案！';
    return;
  }
  if (file.size > 25 * 1024 * 1024) {
    selfUpMsg.style.color = '#f87171';
    selfUpMsg.textContent = '⚠️ 檔案超過 25MB 上限！';
    return;
  }
  guestUpBtn.disabled = true;
  selfUpMsg.style.color = '#38bdf8';
  selfUpMsg.textContent = `⏳ 正在綁定至卡號 #${currentId} ...`;
  try {
    const res = await fetch(
      `${CONFIG.SUPABASE_URL}/storage/v1/object/${CONFIG.BUCKET_NAME}/${currentId}.glb`,
      {
        method: 'POST',
        headers: {
          apikey: tempKey,
          'Content-Type': 'model/gltf-binary',
          'x-upsert': 'false'
        },
        body: file
      }
    );
    if (!res.ok) {
      const txt = await res.text();
      throw new Error(txt.includes('Duplicate') ? '此卡號已有模型，如需更換請找攤位同學協助' : txt);
    }
    selfUpMsg.style.color = '#34d399';
    selfUpMsg.textContent = '✅ 綁定成功！正在召喚 3D 模型...';
    loadingId = null;
    loadModel(currentId);
  } catch (err) {
    guestUpBtn.disabled = false;
    selfUpMsg.style.color = '#f87171';
    selfUpMsg.textContent = `❌ 上傳失敗：${err.message || err}`;
  }
});

const ctrl = setupControls({
  video,
  arCanvas,
  renderer,
  scene,
  camera,
  anchorGroup,
  orientGroup,
  offsetGroup,
  scaleGroup,
  spinGroup,
  rotateGroup,
  getState: () => ({ currentId, isModelReady })
});

async function startCamera() {
  try {
    video.srcObject = await navigator.mediaDevices.getUserMedia({
      video: { facingMode: { ideal: 'environment' }, width: { ideal: 1920 }, height: { ideal: 1080 } },
      audio: false
    });
    await video.play();
    overlay.style.display = 'none';
    syncViewportSize();
  } catch (_) {
    overlay.style.display = 'flex';
    startBtn.textContent = '📷 重新授權開啟相機';
  }
}
startBtn.addEventListener('click', startCamera);
startCamera();

const detectQr = createQrDetector(video);
const posFilters = [
  new OneEuroFilter(1.5, 0.8, 1.0), // X
  new OneEuroFilter(1.5, 0.8, 1.0), // Y
  new OneEuroFilter(0.9, 0.3, 1.0)  // Z (extra smooth to stop size pulsing)
];
const rotFilters = [
  new OneEuroFilter(1.2, 0.5, 1.0), // Pitch (X)
  new OneEuroFilter(1.2, 0.5, 1.0), // Yaw (Y)
  new OneEuroFilter(1.5, 0.6, 1.0)  // Roll (Z)
];
const resetFilters = () => {
  posFilters.forEach((f) => f.reset());
  rotFilters.forEach((f) => f.reset());
};

let lastBBox = null;
let lastSeen = 0;

function drawBox(pts) {
  hudCtx.clearRect(0, 0, hudCanvas.width, hudCanvas.height);
  if (!pts) return;
  hudCtx.strokeStyle = isModelReady ? '#34d399' : '#f59e0b';
  hudCtx.lineWidth = 3;
  hudCtx.beginPath();
  pts.forEach((p, i) => (i === 0 ? hudCtx.moveTo(p.x, p.y) : hudCtx.lineTo(p.x, p.y)));
  hudCtx.closePath();
  hudCtx.stroke();
}

function animate(now) {
  requestAnimationFrame(animate);
  const tSec = now * 0.001;
  ctrl.tickSpin();

  const { w: sw, h: sh } = syncViewportSize();

  if (!ctrl.isPinned() && video.readyState >= video.HAVE_ENOUGH_DATA) {
    const vw = video.videoWidth;
    const vh = video.videoHeight;
    if (vw > 0 && vh > 0) {
      const recent = now - lastSeen < 450;
      let hit = detectQr(vw, vh, recent ? lastBBox : null);
      if (!hit && recent) hit = detectQr(vw, vh, null);

      if (hit) {
        try {
          const sid = new URL(hit.data).searchParams.get('id');
          if (sid && sanitizeId(sid) !== currentId) {
            resetFilters();
            selfUpMsg.textContent = '';
            loadModel(sanitizeId(sid));
          }
        } catch (_) {}

        const vp = hit.pts;
        const minX = Math.min(vp[0].x, vp[1].x, vp[2].x, vp[3].x);
        const maxX = Math.max(vp[0].x, vp[1].x, vp[2].x, vp[3].x);
        const minY = Math.min(vp[0].y, vp[1].y, vp[2].y, vp[3].y);
        const maxY = Math.max(vp[0].y, vp[1].y, vp[2].y, vp[3].y);
        lastBBox = {
          cx: (minX + maxX) * 0.5,
          cy: (minY + maxY) * 0.5,
          size: Math.max(maxX - minX, maxY - minY)
        };

        // Pixel-perfect screen coordinates for the green overlay box
        const screenPts = mapVideoPointsToScreen(vp, vw, vh, sw, sh);
        drawBox(screenPts);

        const pose = computeStable25DPose(screenPts, sw, sh, focalPx);
        if (pose && isModelReady) {
          anchorGroup.position.set(
            posFilters[0].filter(pose.pos.x, tSec),
            posFilters[1].filter(pose.pos.y, tSec),
            posFilters[2].filter(pose.pos.z, tSec)
          );
          anchorGroup.rotation.set(
            rotFilters[0].filter(pose.tilt.pitch, tSec),
            rotFilters[1].filter(pose.tilt.yaw, tSec),
            rotFilters[2].filter(pose.tilt.roll, tSec),
            'ZXY'
          );
          anchorGroup.visible = true;
          lastSeen = now;
          badgeEl.textContent = `🟢 穩定鎖定 #${currentId}`;
          badgeEl.className = 'badge locked';
        }
      } else {
        drawBox(null);
        // 1.5s grace period: keep model visible & frozen at last pose during brief drops
        if (now - lastSeen > GRACE_PERIOD_MS) {
          anchorGroup.visible = false;
          lastBBox = null;
          resetFilters();
          if (isModelReady) {
            badgeEl.textContent = '🔍 請對準卡片 QR Code';
            badgeEl.className = 'badge';
          }
        }
      }
    }
  } else if (ctrl.isPinned() && isModelReady) {
    drawBox(null);
    badgeEl.textContent = `📌 已定格 #${currentId}`;
    badgeEl.className = 'badge locked';
  }

  renderer.render(scene, camera);
}
requestAnimationFrame(animate);
