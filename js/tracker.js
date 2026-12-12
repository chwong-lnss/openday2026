import * as THREE from 'three';

export class OneEuroFilter {
  constructor(minCutoff = 1.2, beta = 0.04, dCutoff = 1.0) {
    this.minCutoff = minCutoff;
    this.beta = beta;
    this.dCutoff = dCutoff;
    this.reset();
  }
  reset() {
    this.xPrev = null;
    this.dxPrev = 0;
    this.tPrev = null;
  }
  alpha(dt, cutoff) {
    const tau = 1.0 / (2.0 * Math.PI * cutoff);
    return 1.0 / (1.0 + tau / Math.max(dt, 0.001));
  }
  filter(x, tSec) {
    if (this.tPrev === null || this.xPrev === null) {
      this.xPrev = x;
      this.tPrev = tSec;
      return x;
    }
    const dt = Math.max(tSec - this.tPrev, 0.001);
    if (dt > 1.6) {
      this.xPrev = x;
      this.dxPrev = 0;
      this.tPrev = tSec;
      return x;
    }
    const dx = (x - this.xPrev) / dt;
    const aD = this.alpha(dt, this.dCutoff);
    const edx = aD * dx + (1.0 - aD) * this.dxPrev;
    const cutoff = this.minCutoff + this.beta * Math.abs(edx);
    const aX = this.alpha(dt, cutoff);
    const xHat = aX * x + (1.0 - aX) * this.xPrev;
    this.xPrev = xHat;
    this.dxPrev = edx;
    this.tPrev = tSec;
    return xHat;
  }
}

/**
 * Maps raw <video> pixel coordinates to viewport/canvas coordinates
 * accounting for CSS `object-fit: cover` scaling and center-cropping.
 */
export function mapVideoPointsToScreen(videoPts, vw, vh, sw, sh) {
  const scale = Math.max(sw / vw, sh / vh);
  const offsetX = (vw * scale - sw) * 0.5;
  const offsetY = (vh * scale - sh) * 0.5;
  return videoPts.map((p) => ({
    x: p.x * scale - offsetX,
    y: p.y * scale - offsetY
  }));
}

/**
 * Stable 2.5D Card Anchoring:
 * Uses ONLY screen-space QR center (cx, cy) and average edge length (qrSizePx)
 * to compute a rock-solid 3D position without unstable 6DoF perspective tilt.
 */
export function computeStable25DPose(screenPts, sw, sh, focalPx) {
  if (!screenPts || screenPts.length !== 4) return null;

  let cx = 0;
  let cy = 0;
  for (let i = 0; i < 4; i++) {
    cx += screenPts[i].x;
    cy += screenPts[i].y;
  }
  cx *= 0.25;
  cy *= 0.25;

  const topEdge = Math.hypot(screenPts[1].x - screenPts[0].x, screenPts[1].y - screenPts[0].y);
  const rightEdge = Math.hypot(screenPts[2].x - screenPts[1].x, screenPts[2].y - screenPts[1].y);
  const bottomEdge = Math.hypot(screenPts[3].x - screenPts[2].x, screenPts[3].y - screenPts[2].y);
  const leftEdge = Math.hypot(screenPts[0].x - screenPts[3].x, screenPts[0].y - screenPts[3].y);

  const avgH = (topEdge + bottomEdge) * 0.5;
  const avgV = (leftEdge + rightEdge) * 0.5;
  const qrSizePx = Math.max(avgH, avgV); // 用較長邊作距離基準，避免傾斜時公仔縮細

  if (!Number.isFinite(qrSizePx) || qrSizePx < 18) return null;

  // 1. 深度與 3D 位置（安全限制範圍）
  const rawDepth = focalPx / qrSizePx;
  const depth = Math.min(12.0, Math.max(1.4, rawDepth));
  const worldX = ((cx - sw * 0.5) / focalPx) * depth;
  const worldY = -((cy - sh * 0.5) / focalPx) * depth;
  const worldZ = -depth;

  // 2. 平面旋轉 Roll (Z軸)：平均上下兩邊角度，極度穩定
  const angTop = Math.atan2(screenPts[1].y - screenPts[0].y, screenPts[1].x - screenPts[0].x);
  const angBot = Math.atan2(screenPts[2].y - screenPts[3].y, screenPts[2].x - screenPts[3].x);
  let roll = -Math.atan2(
    Math.sin(angTop) + Math.sin(angBot),
    Math.cos(angTop) + Math.cos(angBot)
  );

  // 3. 前後傾斜 Pitch (X軸)：由上下邊長縮短比例推算，限制在 ±55° 內防翻轉
  const vhRatio = Math.min(1.0, Math.max(0.35, avgV / Math.max(avgH, 1)));
  const pitchMag = Math.acos(vhRatio);
  const pitchDir = bottomEdge >= topEdge ? -1 : 1; // 卡片平放向鏡頭傾為負
  const pitch = Math.max(-0.96, Math.min(0.96, pitchDir * pitchMag));

  // 4. 左右偏轉 Yaw (Y軸)：由左右邊長差異推算，限制在 ±45° 內
  const lrDiff = (rightEdge - leftEdge) / Math.max(avgV, 1);
  const yaw = Math.max(-0.78, Math.min(0.78, lrDiff * 2.2));

  return {
    pos: new THREE.Vector3(worldX, worldY, worldZ),
    tilt: { pitch, yaw, roll },
    cx,
    cy,
    qrSizePx
  };
}

export function createQrDetector(video) {
  const scanCanvas = document.createElement('canvas');
  const scanCtx = scanCanvas.getContext('2d', { willReadFrequently: true });

  return function detectQr(vw, vh, lastBBox) {
    if (lastBBox) {
      const margin = Math.max(lastBBox.size * 1.1, 90);
      const rx = Math.max(0, Math.floor(lastBBox.cx - lastBBox.size * 0.5 - margin));
      const ry = Math.max(0, Math.floor(lastBBox.cy - lastBBox.size * 0.5 - margin));
      const rw = Math.min(vw - rx, Math.ceil(lastBBox.size + margin * 2));
      const rh = Math.min(vh - ry, Math.ceil(lastBBox.size + margin * 2));
      const down = Math.min(1.0, 520 / Math.max(rw, rh));
      const cw = Math.max(64, Math.round(rw * down));
      const ch = Math.max(64, Math.round(rh * down));
      if (scanCanvas.width !== cw || scanCanvas.height !== ch) {
        scanCanvas.width = cw;
        scanCanvas.height = ch;
      }
      scanCtx.drawImage(video, rx, ry, rw, rh, 0, 0, cw, ch);
      const code = window.jsQR(scanCtx.getImageData(0, 0, cw, ch).data, cw, ch, {
        inversionAttempts: 'attemptBoth'
      });
      if (code && code.location) {
        const inv = 1.0 / down;
        const loc = code.location;
        return {
          data: code.data,
          pts: [
            { x: rx + loc.topLeftCorner.x * inv, y: ry + loc.topLeftCorner.y * inv },
            { x: rx + loc.topRightCorner.x * inv, y: ry + loc.topRightCorner.y * inv },
            { x: rx + loc.bottomRightCorner.x * inv, y: ry + loc.bottomRightCorner.y * inv },
            { x: rx + loc.bottomLeftCorner.x * inv, y: ry + loc.bottomLeftCorner.y * inv }
          ]
        };
      }
    }

    const cw = Math.min(800, vw);
    const ch = Math.round((vh / vw) * cw);
    if (scanCanvas.width !== cw || scanCanvas.height !== ch) {
      scanCanvas.width = cw;
      scanCanvas.height = ch;
    }
    scanCtx.drawImage(video, 0, 0, cw, ch);
    const code = window.jsQR(scanCtx.getImageData(0, 0, cw, ch).data, cw, ch, {
      inversionAttempts: 'attemptBoth'
    });
    if (!code || !code.location) return null;

    const sb = vw / cw;
    const loc = code.location;
    return {
      data: code.data,
      pts: [
        { x: loc.topLeftCorner.x * sb, y: loc.topLeftCorner.y * sb },
        { x: loc.topRightCorner.x * sb, y: loc.topRightCorner.y * sb },
        { x: loc.bottomRightCorner.x * sb, y: loc.bottomRightCorner.y * sb },
        { x: loc.bottomLeftCorner.x * sb, y: loc.bottomLeftCorner.y * sb }
      ]
    };
  };
}
