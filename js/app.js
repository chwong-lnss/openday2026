import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { CONFIG, sanitizeId } from './config.js';
import { OneEuroFilter, computePoseFromCorners, createQrDetector } from './tracker.js';
import { setupControls } from './controls.js';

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

// 攤位現場臨時螢幕 QR 錨點授權（#k=... 不會傳上伺服器且掃完即自動清除）
const hashPrefix = new RegExp('^#');
const hashParams = new URLSearchParams(window.location.hash.replace(hashPrefix, ''));
if (hashParams.get('k')) {
  sessionStorage.setItem('lnss_temp_booth_key', hashParams.get('k'));
  history.replaceState(null, '', window.location.pathname + window.location.search);
}
function getTempUploadKey() {
  return sessionStorage.getItem('lnss_temp_booth_key') || '';
}

let isModelReady = false, loadingId = null, syncTimer = null;

const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(60, window.innerWidth / window.innerHeight, 0.02, 100);
const renderer = new THREE.WebGLRenderer({ canvas: arCanvas, alpha: true, antialias: true, preserveDrawingBuffer: true });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.15;

let focalPx = 700;
function updateCameraIntrinsics() {
  const w = window.innerWidth, h = window.innerHeight;
  focalPx = (Math.hypot(w, h) * 0.5) / Math.tan(THREE.MathUtils.degToRad(CONFIG.DIAG_FOV_DEG) * 0.5);
  camera.fov = THREE.MathUtils.radToDeg(2.0 * Math.atan((h * 0.5) / focalPx));
  camera.aspect = w / h; camera.updateProjectionMatrix();
  renderer.setSize(w, h); hudCanvas.width = w; hudCanvas.height = h;
}
window.addEventListener('resize', updateCameraIntrinsics);
updateCameraIntrinsics();

scene.add(new THREE.HemisphereLight(0xffffff, 0x475569, 2.4));
const dl1 = new THREE.DirectionalLight(0xffffff, 2.0); dl1.position.set(2, 4, 5); scene.add(dl1);
const dl2 = new THREE.DirectionalLight(0x93c5fd, 1.0); dl2.position.set(-3, -2, 3); scene.add(dl2);

const markerGroup = new THREE.Group(); markerGroup.visible = false; scene.add(markerGroup);
markerGroup.add(new THREE.Mesh(
  new THREE.RingGeometry(0.46, 0.52, 40),
  new THREE.MeshBasicMaterial({ color: 0x38bdf8, side: THREE.DoubleSide, transparent: true, opacity: 0.72 })
));

const orientGroup = new THREE.Group(); orientGroup.rotation.x = Math.PI / 2; markerGroup.add(orientGroup);
const baseFacingGroup = new THREE.Group(); baseFacingGroup.rotation.y = Math.PI; orientGroup.add(baseFacingGroup);
const heightGroup = new THREE.Group(); baseFacingGroup.add(heightGroup);
const scaleGroup = new THREE.Group(); scaleGroup.scale.setScalar(1.35); heightGroup.add(scaleGroup);
const spinGroup = new THREE.Group(); scaleGroup.add(spinGroup);
const groundSnapGroup = new THREE.Group(); spinGroup.add(groundSnapGroup);
const adjustRotGroup = new THREE.Group(); groundSnapGroup.add(adjustRotGroup);

let modelLocalBox = null;
const localCorners8 = Array.from({ length: 8 }, () => new THREE.Vector3());
const tmpCorner = new THREE.Vector3();

function snapModelToSurface() {
  if (!modelLocalBox) return;
  const bMin = modelLocalBox.min, bMax = modelLocalBox.max;
  localCorners8.at(0).set(bMin.x, bMin.y, bMin.z); localCorners8.at(1).set(bMin.x, bMin.y, bMax.z);
  localCorners8.at(2).set(bMin.x, bMax.y, bMin.z); localCorners8.at(3).set(bMin.x, bMax.y, bMax.z);
  localCorners8.at(4).set(bMax.x, bMin.y, bMin.z); localCorners8.at(5).set(bMax.x, bMin.y, bMax.z);
  localCorners8.at(6).set(bMax.x, bMax.y, bMin.z); localCorners8.at(7).set(bMax.x, bMax.y, bMax.z);

  let minX = Infinity, maxX = -Infinity, minY = Infinity, minZ = Infinity, maxZ = -Infinity;
  const q = adjustRotGroup.quaternion;
  for (let i = 0; i < 8; i++) {
    tmpCorner.copy(localCorners8.at(i)).applyQuaternion(q);
    if (tmpCorner.x < minX) minX = tmpCorner.x; if (tmpCorner.x > maxX) maxX = tmpCorner.x;
    if (tmpCorner.y < minY) minY = tmpCorner.y;
    if (tmpCorner.z < minZ) minZ = tmpCorner.z; if (tmpCorner.z > maxZ) maxZ = tmpCorner.z;
  }
  groundSnapGroup.position.set(-(minX + maxX) * 0.5, -minY, -(minZ + maxZ) * 0.5);
}

const gltfLoader = new GLTFLoader();
function loadModel(id) {
  if (loadingId === id) return;
  loadingId = id; currentId = id; isModelReady = false;
  statusEl.textContent = `⏳ 正在載入作品 #${id}.glb ...`;

  gltfLoader.load(
    `${CONFIG.MODEL_BASE_URL}/${id}.glb?t=${Date.now()}`,
    (gltf) => {
      if (syncTimer) { clearTimeout(syncTimer); syncTimer = null; }
      selfUploadCard.style.display = 'none';
      adjustRotGroup.clear();
      const model = gltf.scene;
      model.position.set(0, 0, 0); model.rotation.set(0, 0, 0); model.scale.setScalar(1);
      model.updateMatrixWorld(true);

      const rawBox = new THREE.Box3();
      const invRoot = model.matrixWorld.clone().invert();
      model.traverse((child) => {
        if (child.isMesh && child.geometry) {
          child.geometry.computeBoundingBox();
          const relMat = child.matrixWorld.clone().premultiply(invRoot);
          rawBox.union(child.geometry.boundingBox.clone().applyMatrix4(relMat));
        }
      });
      if (rawBox.isEmpty()) rawBox.set(new THREE.Vector3(-0.5, -0.5, -0.5), new THREE.Vector3(0.5, 0.5, 0.5));

      const size = rawBox.getSize(new THREE.Vector3()), center = rawBox.getCenter(new THREE.Vector3());
      const normScale = 1.0 / (Math.max(size.x, size.y, size.z) || 1);
      model.scale.setScalar(normScale);
      model.position.set(-center.x * normScale, -center.y * normScale, -center.z * normScale);

      const hx = size.x * normScale * 0.5, hy = size.y * normScale * 0.5, hz = size.z * normScale * 0.5;
      modelLocalBox = new THREE.Box3(new THREE.Vector3(-hx, -hy, -hz), new THREE.Vector3(hx, hy, hz));
      adjustRotGroup.add(model);
      snapModelToSurface();

      isModelReady = true;
      statusEl.textContent = `✅ 作品 #${id} 已就緒 ｜ 雙指縮放旋轉，按「📸 影相」打卡`;
      badgeEl.textContent = '🔍 請對準卡片 QR Code'; badgeEl.className = 'badge';
    },
    undefined,
    () => {
      loadingId = null; isModelReady = false;
      statusEl.textContent = `🎨 等待綁定作品 #${id}（每 6 秒自動同步）...`;
      badgeEl.textContent = `⏳ 待綁定 #${id}`; badgeEl.className = 'badge waiting';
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
    selfUpMsg.style.color = '#f87171'; selfUpMsg.textContent = '⚠️ 請選擇 .glb 格式檔案！'; return;
  }
  if (file.size > 25 * 1024 * 1024) {
    selfUpMsg.style.color = '#f87171'; selfUpMsg.textContent = '⚠️ 檔案超過 25MB 上限！'; return;
  }
  guestUpBtn.disabled = true; selfUpMsg.style.color = '#38bdf8';
  selfUpMsg.textContent = `⏳ 正在綁定至卡號 #${currentId} ...`;
  try {
    const res = await fetch(`${CONFIG.SUPABASE_URL}/storage/v1/object/${CONFIG.BUCKET_NAME}/${currentId}.glb`, {
      method: 'POST',
      headers: { 'apikey': tempKey, 'Content-Type': 'model/gltf-binary', 'x-upsert': 'false' },
      body: file
    });
    if (!res.ok) {
      const txt = await res.text();
      throw new Error(txt.includes('Duplicate') ? '此卡號已有模型，如需更換請找攤位同學協助' : txt);
    }
    selfUpMsg.style.color = '#34d399'; selfUpMsg.textContent = '✅ 綁定成功！正在召喚 3D 模型...';
    loadingId = null; loadModel(currentId);
  } catch (err) {
    guestUpBtn.disabled = false; selfUpMsg.style.color = '#f87171';
    selfUpMsg.textContent = `❌ 上傳失敗：${err.message || err}`;
  }
});

const ctrl = setupControls({
  video, arCanvas, renderer, scene, camera,
  markerGroup, orientGroup, baseFacingGroup, heightGroup, scaleGroup, spinGroup, adjustRotGroup,
  snapModelToSurface, getState: () => ({ currentId, isModelReady })
});

async function startCamera() {
  try {
    video.srcObject = await navigator.mediaDevices.getUserMedia({
      video: { facingMode: { ideal: 'environment' }, width: { ideal: 1920 }, height: { ideal: 1080 } }, audio: false
    });
    await video.play(); overlay.style.display = 'none';
  } catch (_) { overlay.style.display = 'flex'; startBtn.textContent = '📷 重新授權開啟相機'; }
}
startBtn.addEventListener('click', startCamera);
startCamera();

const detectQr = createQrDetector(video);
const cornerFilters = Array.from({ length: 8 }, () => new OneEuroFilter(1.6, 0.035, 1.0));
const posFilters = Array.from({ length: 3 }, () => new OneEuroFilter(1.4, 1.8, 1.0));
const resetFilters = () => { cornerFilters.forEach(f => f.reset()); posFilters.forEach(f => f.reset()); };

let lastBBox = null, prevQuat = new THREE.Quaternion(), flipStreak = 0, hasTracked = false, lastSeen = 0;

function drawBox(pts) {
  hudCtx.clearRect(0, 0, hudCanvas.width, hudCanvas.height);
  if (!pts) return;
  hudCtx.strokeStyle = isModelReady ? '#34d399' : '#f59e0b'; hudCtx.lineWidth = 3;
  hudCtx.beginPath();
  pts.forEach((p, i) => i === 0 ? hudCtx.moveTo(p.x, p.y) : hudCtx.lineTo(p.x, p.y));
  hudCtx.closePath(); hudCtx.stroke();
}

function animate(now) {
  requestAnimationFrame(animate);
  const tSec = now * 0.001;
  ctrl.tickSpin();

  if (!ctrl.isPinned() && video.readyState >= video.HAVE_ENOUGH_DATA) {
    const vw = video.videoWidth, vh = video.videoHeight;
    if (vw > 0 && vh > 0) {
      const recent = (now - lastSeen) < 320;
      let hit = detectQr(vw, vh, recent ? lastBBox : null);
      if (!hit && recent) hit = detectQr(vw, vh, null);

      if (hit) {
        try {
          const sid = new URL(hit.data).searchParams.get('id');
          if (sid && sanitizeId(sid) !== currentId) { resetFilters(); selfUpMsg.textContent = ''; loadModel(sanitizeId(sid)); }
        } catch (_) {}

        const vp = hit.pts;
        const minX = Math.min(vp.at(0).x, vp.at(1).x, vp.at(2).x, vp.at(3).x), maxX = Math.max(vp.at(0).x, vp.at(1).x, vp.at(2).x, vp.at(3).x);
        const minY = Math.min(vp.at(0).y, vp.at(1).y, vp.at(2).y, vp.at(3).y), maxY = Math.max(vp.at(0).y, vp.at(1).y, vp.at(2).y, vp.at(3).y);
        lastBBox = { cx: (minX + maxX) * 0.5, cy: (minY + maxY) * 0.5, size: Math.max(maxX - minX, maxY - minY) };

        const sw = window.innerWidth, sh = window.innerHeight;
        const cs = Math.max(sw / vw, sh / vh), ox = (sw - vw * cs) * 0.5, oy = (sh - vh * cs) * 0.5;
        const fPts = Array.of();
        for (let i = 0; i < 4; i++) {
          fPts.push({
            x: cornerFilters.at(i * 2).filter(vp.at(i).x * cs + ox, tSec),
            y: cornerFilters.at(i * 2 + 1).filter(vp.at(i).y * cs + oy, tSec)
          });
        }

        const pose = computePoseFromCorners(fPts, sw, sh, focalPx);
        if (pose && isModelReady) {
          const angDiff = prevQuat.angleTo(pose.quat);
          const acceptRot = !recent || angDiff < 0.78 || flipStreak >= 2;
          markerGroup.position.set(
            posFilters.at(0).filter(pose.pos.x, tSec),
            posFilters.at(1).filter(pose.pos.y, tSec),
            posFilters.at(2).filter(pose.pos.z, tSec)
          );
          if (!hasTracked || !markerGroup.visible) {
            markerGroup.quaternion.copy(pose.quat); prevQuat.copy(pose.quat); hasTracked = true; flipStreak = 0;
          } else if (acceptRot) {
            if (markerGroup.quaternion.dot(pose.quat) < 0) pose.quat.set(-pose.quat.x, -pose.quat.y, -pose.quat.z, -pose.quat.w);
            markerGroup.quaternion.slerp(pose.quat, Math.min(0.85, 0.18 + angDiff * 1.4));
            prevQuat.copy(markerGroup.quaternion); flipStreak = 0;
          } else { flipStreak++; }

          markerGroup.visible = true; lastSeen = now;
          badgeEl.textContent = `🟢 高精度鎖定 #${currentId}`; badgeEl.className = 'badge locked';
          drawBox(fPts);
        } else if (!isModelReady) { drawBox(fPts); }
      } else {
        drawBox(null);
        if (now - lastSeen > 380) {
          markerGroup.visible = false; lastBBox = null; resetFilters();
          if (isModelReady) { badgeEl.textContent = '🔍 請對準卡片 QR Code'; badgeEl.className = 'badge'; }
        }
      }
    }
  } else if (ctrl.isPinned() && isModelReady) {
    drawBox(null); badgeEl.textContent = `📌 已定格 #${currentId}`; badgeEl.className = 'badge locked';
  }
  renderer.render(scene, camera);
}
requestAnimationFrame(animate);