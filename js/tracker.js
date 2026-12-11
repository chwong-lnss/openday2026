import * as THREE from 'three';

export class OneEuroFilter {
  constructor(minCutoff = 1.2, beta = 0.04, dCutoff = 1.0) {
    this.minCutoff = minCutoff;
    this.beta = beta;
    this.dCutoff = dCutoff;
    this.reset();
  }
  reset() { this.xPrev = null; this.dxPrev = 0; this.tPrev = null; }
  alpha(dt, cutoff) {
    const tau = 1.0 / (2.0 * Math.PI * cutoff);
    return 1.0 / (1.0 + tau / Math.max(dt, 0.001));
  }
  filter(x, tSec) {
    if (this.tPrev === null || this.xPrev === null) {
      this.xPrev = x; this.tPrev = tSec; return x;
    }
    const dt = Math.max(tSec - this.tPrev, 0.001);
    if (dt > 0.6) { this.xPrev = x; this.dxPrev = 0; this.tPrev = tSec; return x; }
    const dx = (x - this.xPrev) / dt;
    const aD = this.alpha(dt, this.dCutoff);
    const edx = aD * dx + (1.0 - aD) * this.dxPrev;
    const cutoff = this.minCutoff + this.beta * Math.abs(edx);
    const aX = this.alpha(dt, cutoff);
    const xHat = aX * x + (1.0 - aX) * this.xPrev;
    this.xPrev = xHat; this.dxPrev = edx; this.tPrev = tSec;
    return xHat;
  }
}

const modelCorners = Array.of(
  Array.of(-0.5, 0.5), Array.of(0.5, 0.5),
  Array.of(0.5, -0.5), Array.of(-0.5, -0.5)
);

function solveLinearSystem(A, b) {
  const n = b.length;
  for (let i = 0; i < n; i++) {
    let maxRow = i;
    for (let k = i + 1; k < n; k++) {
      if (Math.abs(A.at(k).at(i)) > Math.abs(A.at(maxRow).at(i))) maxRow = k;
    }
    if (Math.abs(A.at(maxRow).at(i)) < 1e-11) return null;
    const tmpRow = A.at(i); A.splice(i, 1, A.at(maxRow)); A.splice(maxRow, 1, tmpRow);
    const tmpVal = b.at(i); b.splice(i, 1, b.at(maxRow)); b.splice(maxRow, 1, tmpVal);
    const pivot = A.at(i).at(i);
    for (let j = i; j < n; j++) A.at(i).splice(j, 1, A.at(i).at(j) / pivot);
    b.splice(i, 1, b.at(i) / pivot);
    for (let k = 0; k < n; k++) {
      if (k === i) continue;
      const factor = A.at(k).at(i);
      for (let j = i; j < n; j++) A.at(k).splice(j, 1, A.at(k).at(j) - factor * A.at(i).at(j));
      b.splice(k, 1, b.at(k) - factor * b.at(i));
    }
  }
  return b;
}

function refinePoseLM(rotCv, transCv, normPts) {
  let curR = rotCv.clone(), curT = transCv.clone(), lambda = 1e-3;
  const calcError = (R, t) => {
    const e = new THREE.Vector3();
    let sumSq = 0;
    for (let i = 0; i < 4; i++) {
      const mc = modelCorners.at(i);
      e.set(mc.at(0), mc.at(1), 0).applyMatrix4(R).add(t);
      if (e.z <= 0.02) return Infinity;
      const du = normPts.at(i).u - e.x / e.z;
      const dv = normPts.at(i).v - e.y / e.z;
      sumSq += du * du + dv * dv;
    }
    return sumSq;
  };

  let curErr = calcError(curR, curT);
  if (!isFinite(curErr)) return { R: curR, t: curT, err: Infinity };

  const qPt = new THREE.Vector3();
  for (let iter = 0; iter < 6; iter++) {
    const JTJ = Array.from({ length: 6 }, () => new Array(6).fill(0));
    const JTr = new Array(6).fill(0);
    for (let i = 0; i < 4; i++) {
      const mc = modelCorners.at(i);
      qPt.set(mc.at(0), mc.at(1), 0).applyMatrix4(curR).add(curT);
      const invZ = 1.0 / qPt.z;
      const u = qPt.x * invZ, v = qPt.y * invZ;
      const ru = normPts.at(i).u - u, rv = normPts.at(i).v - v;
      const Ju = Array.of(-u * v, 1.0 + u * u, -v, invZ, 0, -u * invZ);
      const Jv = Array.of(-(1.0 + v * v), u * v, u, 0, invZ, -v * invZ);
      for (let r = 0; r < 6; r++) {
        JTr.splice(r, 1, JTr.at(r) + Ju.at(r) * ru + Jv.at(r) * rv);
        for (let c = 0; c < 6; c++) {
          JTJ.at(r).splice(c, 1, JTJ.at(r).at(c) + Ju.at(r) * Ju.at(c) + Jv.at(r) * Jv.at(c));
        }
      }
    }
    for (let d = 0; d < 6; d++) JTJ.at(d).splice(d, 1, JTJ.at(d).at(d) + lambda);
    const delta = solveLinearSystem(JTJ, JTr);
    if (!delta) break;

    const wVec = new THREE.Vector3(delta.at(0), delta.at(1), delta.at(2));
    const tDelta = new THREE.Vector3(delta.at(3), delta.at(4), delta.at(5));
    const wLen = wVec.length();
    const nextR = curR.clone(), nextT = curT.clone();
    if (wLen > 1e-9) {
      const dRot = new THREE.Matrix4().makeRotationAxis(wVec.divideScalar(wLen), wLen);
      nextR.premultiply(dRot);
      nextT.applyMatrix4(dRot);
    }
    nextT.add(tDelta);

    const nextErr = calcError(nextR, nextT);
    if (nextErr < curErr) {
      curR.copy(nextR); curT.copy(nextT);
      const diff = curErr - nextErr; curErr = nextErr; lambda *= 0.5;
      if (diff < 1e-9) break;
    } else { lambda *= 4.0; }
  }
  return { R: curR, t: curT, err: curErr };
}

export function computePoseFromCorners(screenPts, sw, sh, focalPx) {
  const cx = sw * 0.5, cy = sh * 0.5;
  const normPts = Array.of(), A = Array.of(), b = Array.of();
  for (let i = 0; i < 4; i++) {
    const mc = modelCorners.at(i), sp = screenPts.at(i);
    const X = mc.at(0), Y = mc.at(1);
    const un = (sp.x - cx) / focalPx, vn = (sp.y - cy) / focalPx;
    normPts.push({ u: un, v: vn });
    A.push(Array.of(X, Y, 1, 0, 0, 0, -un * X, -un * Y)); b.push(un);
    A.push(Array.of(0, 0, 0, X, Y, 1, -vn * X, -vn * Y)); b.push(vn);
  }
  const h = solveLinearSystem(A, b);
  if (!h) return null;

  const c1 = new THREE.Vector3(h.at(0), h.at(3), h.at(6));
  const c2 = new THREE.Vector3(h.at(1), h.at(4), h.at(7));
  const c3 = new THREE.Vector3(h.at(2), h.at(5), 1);
  const n1 = c1.length(), n2 = c2.length();
  if (n1 < 1e-6 || n2 < 1e-6) return null;

  const scale = (n1 + n2) * 0.5;
  const a = c1.clone().divideScalar(n1), d = c2.clone().divideScalar(n2);
  const u1 = a.clone().add(d), u2 = a.clone().sub(d);
  if (u1.lengthSq() < 1e-6 || u2.lengthSq() < 1e-6) return null;
  u1.normalize(); u2.normalize();

  const r1 = u1.clone().add(u2).multiplyScalar(Math.SQRT1_2);
  const r2 = u1.clone().sub(u2).multiplyScalar(Math.SQRT1_2);
  const r3 = new THREE.Vector3().crossVectors(r1, r2).normalize();
  const refined = refinePoseLM(new THREE.Matrix4().makeBasis(r1, r2, r3), c3.divideScalar(scale), normPts);

  const rmsPx = Math.sqrt(refined.err * 0.25) * focalPx;
  if (!isFinite(rmsPx) || rmsPx > 12.0) return null;

  const refR1 = new THREE.Vector3(), refR2 = new THREE.Vector3(), refR3 = new THREE.Vector3();
  refined.R.extractBasis(refR1, refR2, refR3);
  refR1.set(refR1.x, -refR1.y, -refR1.z);
  refR2.set(refR2.x, -refR2.y, -refR2.z);
  refR3.set(refR3.x, -refR3.y, -refR3.z);
  const pos = new THREE.Vector3(refined.t.x, -refined.t.y, -refined.t.z);
  if (refR3.dot(pos.clone().negate().normalize()) < 0.08) return null;

  const quat = new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(refR1, refR2, refR3));
  return { pos, quat };
}

export function createQrDetector(video) {
  const scanCanvas = document.createElement('canvas');
  const scanCtx = scanCanvas.getContext('2d', { willReadFrequently: true });

  return function detectQr(vw, vh, lastBBox) {
    if (lastBBox) {
      const margin = Math.max(lastBBox.size * 0.9, 80);
      const rx = Math.max(0, Math.floor(lastBBox.cx - lastBBox.size * 0.5 - margin));
      const ry = Math.max(0, Math.floor(lastBBox.cy - lastBBox.size * 0.5 - margin));
      const rw = Math.min(vw - rx, Math.ceil(lastBBox.size + margin * 2));
      const rh = Math.min(vh - ry, Math.ceil(lastBBox.size + margin * 2));
      const down = Math.min(1.0, 520 / Math.max(rw, rh));
      const cw = Math.max(64, Math.round(rw * down)), ch = Math.max(64, Math.round(rh * down));
      if (scanCanvas.width !== cw || scanCanvas.height !== ch) { scanCanvas.width = cw; scanCanvas.height = ch; }
      scanCtx.drawImage(video, rx, ry, rw, rh, 0, 0, cw, ch);
      const code = window.jsQR(scanCtx.getImageData(0, 0, cw, ch).data, cw, ch, { inversionAttempts: 'attemptBoth' });
      if (code && code.location) {
        const inv = 1.0 / down, loc = code.location;
        return {
          data: code.data,
          pts: Array.of(
            { x: rx + loc.topLeftCorner.x * inv,     y: ry + loc.topLeftCorner.y * inv },
            { x: rx + loc.topRightCorner.x * inv,    y: ry + loc.topRightCorner.y * inv },
            { x: rx + loc.bottomRightCorner.x * inv, y: ry + loc.bottomRightCorner.y * inv },
            { x: rx + loc.bottomLeftCorner.x * inv,  y: ry + loc.bottomLeftCorner.y * inv }
          )
        };
      }
    }
    const cw = Math.min(800, vw), ch = Math.round((vh / vw) * cw);
    if (scanCanvas.width !== cw || scanCanvas.height !== ch) { scanCanvas.width = cw; scanCanvas.height = ch; }
    scanCtx.drawImage(video, 0, 0, cw, ch);
    const code = window.jsQR(scanCtx.getImageData(0, 0, cw, ch).data, cw, ch, { inversionAttempts: 'attemptBoth' });
    if (!code || !code.location) return null;
    const sb = vw / cw, loc = code.location;
    return {
      data: code.data,
      pts: Array.of(
        { x: loc.topLeftCorner.x * sb,     y: loc.topLeftCorner.y * sb },
        { x: loc.topRightCorner.x * sb,    y: loc.topRightCorner.y * sb },
        { x: loc.bottomRightCorner.x * sb, y: loc.bottomRightCorner.y * sb },
        { x: loc.bottomLeftCorner.x * sb,  y: loc.bottomLeftCorner.y * sb }
      )
    };
  };
}