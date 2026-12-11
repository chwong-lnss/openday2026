import * as THREE from 'three';
import { CONFIG } from './config.js';

export function setupControls(ctx) {
  const {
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
    getState
  } = ctx;

  const scaleSlider = document.getElementById('scale-slider');
  const snapBtn = document.getElementById('snap-btn');
  const poseBtn = document.getElementById('pose-btn');
  const pinBtn = document.getElementById('pin-btn');
  const tuneBtn = document.getElementById('tune-btn');
  const tunePanel = document.getElementById('tune-panel');
  const heightSlider = document.getElementById('height-slider');
  const rotxSlider = document.getElementById('rotx-slider');
  const rotySlider = document.getElementById('roty-slider');
  const rotzSlider = document.getElementById('rotz-slider');
  const spinBtn = document.getElementById('spin-btn');
  const resetBtn = document.getElementById('reset-btn');
  const flashLayer = document.getElementById('flash-layer');
  const photoModal = document.getElementById('photo-modal');
  const photoPreview = document.getElementById('photo-preview');
  const savePhotoBtn = document.getElementById('save-photo-btn');
  const closePhotoBtn = document.getElementById('close-photo-btn');

  let autoSpin = true;
  let tabletopTilt = true;
  let isPinned = false;

  function pauseAndAlignSpin() {
    if (autoSpin) {
      autoSpin = false;
      spinBtn.classList.add('active');
      spinBtn.textContent = '▶️ 恢復自轉';
    }
    spinGroup.rotation.y = 0;
  }

  function applyAdjustments() {
    const h = parseFloat(heightSlider.value);
    const rx = parseFloat(rotxSlider.value);
    const ry = parseFloat(rotySlider.value);
    const rz = parseFloat(rotzSlider.value);

    offsetGroup.position.y = h;
    rotateGroup.rotation.set(
      THREE.MathUtils.degToRad(rx),
      THREE.MathUtils.degToRad(ry),
      THREE.MathUtils.degToRad(rz),
      'YXZ'
    );

    document.getElementById('val-height').textContent = h.toFixed(2);
    document.getElementById('val-rx').textContent = `${rx}°`;
    document.getElementById('val-ry').textContent = `${ry}°`;
    document.getElementById('val-rz').textContent = `${rz}°`;
  }

  heightSlider.addEventListener('input', applyAdjustments);
  rotxSlider.addEventListener('input', () => { pauseAndAlignSpin(); applyAdjustments(); });
  rotySlider.addEventListener('input', () => { pauseAndAlignSpin(); applyAdjustments(); });
  rotzSlider.addEventListener('input', () => { pauseAndAlignSpin(); applyAdjustments(); });
  scaleSlider.addEventListener('input', () => {
    scaleGroup.scale.setScalar(parseFloat(scaleSlider.value));
  });

  tuneBtn.addEventListener('click', () => {
    const open = tunePanel.style.display === 'flex';
    tunePanel.style.display = open ? 'none' : 'flex';
    tuneBtn.classList.toggle('active', !open);
  });

  spinBtn.addEventListener('click', () => {
    autoSpin = !autoSpin;
    spinBtn.classList.toggle('active', !autoSpin);
    spinBtn.textContent = autoSpin ? '⏸️ 暫停自轉' : '▶️ 恢復自轉';
  });

  resetBtn.addEventListener('click', () => {
    scaleSlider.value = '1.35';
    scaleGroup.scale.setScalar(1.35);
    heightSlider.value = '0';
    rotxSlider.value = '0';
    rotySlider.value = '0';
    rotzSlider.value = '0';
    spinGroup.rotation.y = 0;
    autoSpin = false;
    spinBtn.classList.add('active');
    spinBtn.textContent = '▶️ 恢復自轉';
    applyAdjustments();
  });

  poseBtn.addEventListener('click', () => {
    tabletopTilt = !tabletopTilt;
    orientGroup.rotation.x = tabletopTilt ? 0.22 : 0;
    poseBtn.textContent = tabletopTilt ? '🔄 企於卡面' : '🔄 貼齊正面';
  });

  pinBtn.addEventListener('click', () => {
    if (!getState().isModelReady) return;
    isPinned = !isPinned;
    pinBtn.classList.toggle('active', isPinned);
    pinBtn.textContent = isPinned ? '📌 已定格' : '📌 定格';
    if (isPinned) {
      anchorGroup.visible = true;
      if (anchorGroup.position.lengthSq() === 0) {
        anchorGroup.position.set(0, -0.35, -3.2);
        anchorGroup.quaternion.identity();
      }
    }
  });

  let latestBlob = null;
  let latestUrl = '';
  snapBtn.addEventListener('click', () => {
    if (video.readyState < video.HAVE_ENOUGH_DATA) return;
    flashLayer.style.opacity = '0.85';
    setTimeout(() => { flashLayer.style.opacity = '0'; }, 80);
    renderer.render(scene, camera);

    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const pw = Math.round(window.innerWidth * dpr);
    const ph = Math.round(window.innerHeight * dpr);
    const out = document.createElement('canvas');
    out.width = pw;
    out.height = ph;
    const c2d = out.getContext('2d');
    const vw = video.videoWidth;
    const vh = video.videoHeight;
    const cs = Math.max(pw / vw, ph / vh);
    c2d.drawImage(video, (pw - vw * cs) * 0.5, (ph - vh * cs) * 0.5, vw * cs, vh * cs);
    c2d.drawImage(arCanvas, 0, 0, pw, ph);

    const barH = Math.round(44 * dpr);
    c2d.fillStyle = 'rgba(15, 23, 42, 0.72)';
    c2d.fillRect(0, ph - barH, pw, barH);
    c2d.fillStyle = '#38bdf8';
    c2d.font = `700 ${Math.round(14 * dpr)}px -apple-system, "PingFang HK", "Microsoft JhengHei", sans-serif`;
    c2d.textAlign = 'center';
    c2d.textBaseline = 'middle';
    c2d.fillText(`${CONFIG.WATERMARK_TEXT}  #${getState().currentId}`, pw / 2, ph - barH / 2);

    out.toBlob((blob) => {
      if (!blob) return;
      if (latestUrl) URL.revokeObjectURL(latestUrl);
      latestBlob = blob;
      latestUrl = URL.createObjectURL(blob);
      photoPreview.src = latestUrl;
      photoModal.style.display = 'flex';
    }, 'image/png');
  });

  savePhotoBtn.addEventListener('click', async () => {
    if (!latestBlob) return;
    const id = getState().currentId;
    const fileName = `LNSS_OpenDay_AR_${id}.png`;
    const file = new File([latestBlob], fileName, { type: 'image/png' });
    if (navigator.canShare && navigator.canShare({ files: [file] })) {
      try {
        await navigator.share({ files: [file], title: `嶺南中學開放日 AR #${id}` });
        return;
      } catch (err) {
        if (err && err.name === 'AbortError') return;
      }
    }
    const a = document.createElement('a');
    a.href = latestUrl;
    a.download = fileName;
    a.click();
  });
  closePhotoBtn.addEventListener('click', () => { photoModal.style.display = 'none'; });

  let mode = 'none';
  let lx = 0, ly = 0, lDist = 0, lAng = 0;
  let curRx = 0, curRy = 0, curSc = 1.35;
  const wrapDeg = (d) => ((d + 180) % 360 + 360) % 360 - 180;
  const metrics = (t1, t2) => ({
    dist: Math.hypot(t2.clientX - t1.clientX, t2.clientY - t1.clientY),
    angle: Math.atan2(t2.clientY - t1.clientY, t2.clientX - t1.clientX)
  });

  function syncSpinIntoRy() {
    if (autoSpin || Math.abs(spinGroup.rotation.y) > 1e-4) {
      const extra = THREE.MathUtils.radToDeg(spinGroup.rotation.y);
      spinGroup.rotation.y = 0;
      autoSpin = false;
      spinBtn.classList.add('active');
      spinBtn.textContent = '▶️ 恢復自轉';
      curRy = wrapDeg(parseFloat(rotySlider.value) + extra);
      rotySlider.value = String(Math.round(curRy));
    }
  }

  document.addEventListener('gesturestart', (e) => e.preventDefault());
  document.addEventListener('gesturechange', (e) => e.preventDefault());

  document.addEventListener('touchstart', (e) => {
    if (!getState().isModelReady || e.target.closest('.controls, #start-overlay, #photo-modal, #self-upload-card, header')) return;
    syncSpinIntoRy();
    curRx = parseFloat(rotxSlider.value);
    curRy = parseFloat(rotySlider.value);
    curSc = parseFloat(scaleSlider.value);
    if (e.touches.length === 1) {
      mode = 'single';
      lx = e.touches.item(0).clientX;
      ly = e.touches.item(0).clientY;
    } else if (e.touches.length === 2) {
      mode = 'pinch';
      const m = metrics(e.touches.item(0), e.touches.item(1));
      lDist = m.dist;
      lAng = m.angle;
    }
  }, { passive: false });

  document.addEventListener('touchmove', (e) => {
    if (mode === 'none' || !getState().isModelReady || e.target.closest('.controls, #start-overlay, #photo-modal, #self-upload-card, header')) return;
    e.preventDefault();
    if (mode === 'single' && e.touches.length === 1) {
      const t = e.touches.item(0);
      curRy = wrapDeg(curRy + (t.clientX - lx) * 0.55);
      curRx = wrapDeg(curRx + (t.clientY - ly) * 0.45);
      lx = t.clientX;
      ly = t.clientY;
      rotySlider.value = String(Math.round(curRy));
      rotxSlider.value = String(Math.round(curRx));
      applyAdjustments();
    } else if (mode === 'pinch' && e.touches.length === 2) {
      const m = metrics(e.touches.item(0), e.touches.item(1));
      if (lDist > 10) {
        curSc = Math.min(3.5, Math.max(0.5, curSc * (m.dist / lDist)));
        scaleSlider.value = curSc.toFixed(2);
        scaleGroup.scale.setScalar(curSc);
      }
      let dRad = m.angle - lAng;
      if (dRad > Math.PI) dRad -= Math.PI * 2;
      if (dRad < -Math.PI) dRad += Math.PI * 2;
      curRy = wrapDeg(curRy - THREE.MathUtils.radToDeg(dRad));
      rotySlider.value = String(Math.round(curRy));
      applyAdjustments();
      lDist = m.dist;
      lAng = m.angle;
    }
  }, { passive: false });

  document.addEventListener('touchend', (e) => {
    if (e.touches.length === 1) {
      mode = 'single';
      lx = e.touches.item(0).clientX;
      ly = e.touches.item(0).clientY;
    } else if (e.touches.length === 0) {
      mode = 'none';
    }
  });

  return {
    isPinned: () => isPinned,
    tickSpin: () => { if (autoSpin) spinGroup.rotation.y += 0.01; }
  };
}
