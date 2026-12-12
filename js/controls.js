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
  const shareBtn = document.getElementById('share-btn');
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
  const waShareBtn = document.getElementById('wa-share-btn');
  const closePhotoBtn = document.getElementById('close-photo-btn');

  // Stand still at 90° on the QR code by default
  let autoSpin = false;
  let standOnCard90 = true;
  let isPinned = false;

  spinBtn.classList.add('active');
  spinBtn.textContent = '▶️ 開啟自轉';
  poseBtn.textContent = '🔄 企於卡面';

  function pauseAndAlignSpin() {
    if (autoSpin) {
      autoSpin = false;
      spinBtn.classList.add('active');
      spinBtn.textContent = '▶️ 開啟自轉';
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
    spinBtn.textContent = autoSpin ? '⏸️ 暫停自轉' : '▶️ 開啟自轉';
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
    spinBtn.textContent = '▶️ 開啟自轉';
    standOnCard90 = true;
    orientGroup.rotation.x = Math.PI / 2;
    poseBtn.textContent = '🔄 企於卡面';
    applyAdjustments();
  });

  poseBtn.addEventListener('click', () => {
    standOnCard90 = !standOnCard90;
    orientGroup.rotation.x = standOnCard90 ? Math.PI / 2 : 0;
    poseBtn.textContent = standOnCard90 ? '🔄 企於卡面' : '🔄 貼齊正面';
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
        anchorGroup.rotation.set(-Math.PI / 2, 0, 0, 'ZXY');
      }
    }
  });

  let latestBlob = null;
  let latestUrl = '';
  let latestFilePrefix = 'LNSS_OpenDay_AR';

  function getWhatsAppInviteText() {
    const id = getState().currentId;
    const cardUrl = `${CONFIG.BASE_URL}?id=${encodeURIComponent(id)}`;
    return (
      `🚀 我喺嶺南中學 2026 開放日【501室 STEAM 攤位】用 AI 整咗隻專屬 3D 角色（作品 #${id}）！\n` +
      `用手機一掃紀念卡就會彈出 AR 公仔，超好玩！✨\n\n` +
      `👇 即刻睇下我嘅 3D 作品：\n${cardUrl}\n\n` +
      `📍 歡迎你今日／聽日一齊嚟嶺南中學開放日 501 室玩「AI × WebAR 創科造物站」工作坊，免費帶走專屬 3D 紀念卡！`
    );
  }

  function showCapturedBlob(blob, prefix) {
    if (!blob) return;
    if (latestUrl) URL.revokeObjectURL(latestUrl);
    latestBlob = blob;
    latestUrl = URL.createObjectURL(blob);
    latestFilePrefix = prefix;
    photoPreview.src = latestUrl;
    photoModal.style.display = 'flex';
  }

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

    out.toBlob((blob) => showCapturedBlob(blob, 'LNSS_OpenDay_AR'), 'image/png');
  });

  function generateStoryPoster() {
    if (video.readyState < video.HAVE_ENOUGH_DATA) return;
    flashLayer.style.opacity = '0.85';
    setTimeout(() => { flashLayer.style.opacity = '0'; }, 80);
    renderer.render(scene, camera);

    const pw = 1080;
    const ph = 1920;
    const out = document.createElement('canvas');
    out.width = pw;
    out.height = ph;
    const c2d = out.getContext('2d');

    const vw = video.videoWidth;
    const vh = video.videoHeight;
    const vcs = Math.max(pw / vw, ph / vh);
    c2d.drawImage(video, (pw - vw * vcs) * 0.5, (ph - vh * vcs) * 0.5, vw * vcs, vh * vcs);

    const acs = Math.max(pw / arCanvas.width, ph / arCanvas.height);
    c2d.drawImage(
      arCanvas,
      (pw - arCanvas.width * acs) * 0.5,
      (ph - arCanvas.height * acs) * 0.5,
      arCanvas.width * acs,
      arCanvas.height * acs
    );

    const topGrad = c2d.createLinearGradient(0, 0, 0, 260);
    topGrad.addColorStop(0, 'rgba(15, 23, 42, 0.88)');
    topGrad.addColorStop(1, 'rgba(15, 23, 42, 0)');
    c2d.fillStyle = topGrad;
    c2d.fillRect(0, 0, pw, 260);

    c2d.textAlign = 'center';
    c2d.fillStyle = '#38bdf8';
    c2d.font = '800 46px -apple-system, "PingFang HK", "Microsoft JhengHei", sans-serif';
    c2d.fillText('嶺南中學 2026 開放日', pw / 2, 100);

    c2d.fillStyle = '#ffffff';
    c2d.font = '700 32px -apple-system, "PingFang HK", "Microsoft JhengHei", sans-serif';
    c2d.fillText('🚀 501室 AI × WebAR 創科造物站', pw / 2, 156);

    const botGrad = c2d.createLinearGradient(0, ph - 340, 0, ph);
    botGrad.addColorStop(0, 'rgba(15, 23, 42, 0)');
    botGrad.addColorStop(0.4, 'rgba(15, 23, 42, 0.86)');
    botGrad.addColorStop(1, 'rgba(15, 23, 42, 0.96)');
    c2d.fillStyle = botGrad;
    c2d.fillRect(0, ph - 340, pw, 340);

    c2d.fillStyle = '#facc15';
    c2d.font = '800 40px -apple-system, "PingFang HK", "Microsoft JhengHei", sans-serif';
    c2d.fillText(`我的專屬 AI 3D 紀念卡  #${getState().currentId}`, pw / 2, ph - 165);

    c2d.fillStyle = '#e2e8f0';
    c2d.font = '600 28px -apple-system, "PingFang HK", "Microsoft JhengHei", sans-serif';
    c2d.fillText('快啲嚟 501 室免費體驗工作坊，整一隻屬於你嘅 3D 公仔！', pw / 2, ph - 100);

    out.toBlob((blob) => showCapturedBlob(blob, 'LNSS_OpenDay_Story'), 'image/png');
  }

  if (shareBtn) {
    shareBtn.addEventListener('click', generateStoryPoster);
  }

  if (waShareBtn) {
    waShareBtn.addEventListener('click', () => {
      const text = encodeURIComponent(getWhatsAppInviteText());
      window.open(`https://wa.me/?text=${text}`, '_blank', 'noopener');
    });
  }

  savePhotoBtn.addEventListener('click', async () => {
    if (!latestBlob) return;
    const id = getState().currentId;
    const fileName = `${latestFilePrefix}_${id}.png`;
    const file = new File([latestBlob], fileName, { type: 'image/png' });
    if (navigator.canShare && navigator.canShare({ files: [file] })) {
      try {
        await navigator.share({
          files: [file],
          title: `嶺南中學開放日 AR #${id}`,
          text: getWhatsAppInviteText()
        });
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
      spinBtn.textContent = '▶️ 開啟自轉';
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
