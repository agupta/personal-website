// Shared loss-landscape renderer. Pulled out of SiteD so other directions
// can wear the same visual under different typography/layout.
//
// Call setupLossLandscape(canvas, root, theme) from a React useEffect;
// returns a cleanup function. The renderer owns the canvas pixels, the
// pointermove listener on `root`, and the rAF loop.
//
// theme: {
//   bg,                  // page background fill
//   basinRGB: [r,g,b],   // negative-amplitude (minima) contours
//   hillRGB:  [r,g,b],   // positive-amplitude (maxima) contours
//   minimaStroke,        // stroke color for the small cross at each minimum
//   trajRGB:  [r,g,b],   // gradient-descent line
//   tracerOuterRGB,      // moving tracer beads' outer color
//   tracerInnerRGB,      // inner highlight
//   cursorFill,          // solid color for the cursor dot
//   cursorRing,          // stroke color for the cursor ring
//   contourBoost,        // extra alpha multiplier (1.0 default; >1 for dark bgs)
// }

window.setupLossLandscape = function setupLossLandscape(canvas, root, theme) {
  const t = Object.assign({
    bg: '#fbfaf7',
    basinRGB: [60, 90, 140],
    hillRGB:  [140, 80, 50],
    minimaStroke: 'rgba(60,90,140,0.55)',
    trajRGB: [190, 70, 50],
    tracerOuterRGB: [230, 110, 80],
    tracerInnerRGB: [255, 220, 200],
    cursorFill: 'rgba(190,70,50,1)',
    cursorRing: 'rgba(190,70,50,0.4)',
    contourBoost: 1.0,
  }, theme || {});
  const rgba = (rgb, a) => `rgba(${rgb[0]},${rgb[1]},${rgb[2]},${a})`;

  const ctx = canvas.getContext('2d');
  const W = 1280, H = 800;
  const DPR = Math.min(2, window.devicePixelRatio || 1);
  canvas.width = W * DPR; canvas.height = H * DPR;
  canvas.style.width = W + 'px'; canvas.style.height = H + 'px';
  ctx.scale(DPR, DPR);

  // Scalar field: sum of gaussians. Negative = basin, positive = hill.
  const wells = [
    { x: 280, y: 340, a: -1.8, s: 170 },
    { x: 720, y: 250, a: -1.2, s: 140 },
    { x: 980, y: 560, a: -2.0, s: 200 },
    { x: 500, y: 600, a: -1.0, s: 130 },
    { x: 1140, y: 200, a: +1.4, s: 180 },
    { x: 160, y: 660, a: +0.9, s: 160 },
    { x: 820, y: 480, a: +0.6, s: 110 },
  ];

  const grad = (x, y) => {
    let gx = 0, gy = 0;
    for (let i = 0; i < wells.length; i++) {
      const w = wells[i];
      const dx = x - w.x, dy = y - w.y;
      const e = w.a * Math.exp(-(dx * dx + dy * dy) / (w.s * w.s));
      gx += e * (-2 * dx / (w.s * w.s));
      gy += e * (-2 * dy / (w.s * w.s));
    }
    return [gx, gy];
  };
  const f = (x, y) => {
    let v = 0;
    for (let i = 0; i < wells.length; i++) {
      const w = wells[i];
      const dx = x - w.x, dy = y - w.y;
      v += w.a * Math.exp(-(dx * dx + dy * dy) / (w.s * w.s));
    }
    return v;
  };

  // Precompute field samples for marching-squares contouring.
  const CELL = 12;
  const GW = Math.floor(W / CELL) + 1;
  const GH = Math.floor(H / CELL) + 1;
  const field = new Float32Array(GW * GH);
  let fmin = Infinity, fmax = -Infinity;
  for (let j = 0; j < GH; j++) {
    for (let i = 0; i < GW; i++) {
      const v = f(i * CELL, j * CELL);
      field[j * GW + i] = v;
      if (v < fmin) fmin = v;
      if (v > fmax) fmax = v;
    }
  }
  const N_LEVELS = 14;
  const levels = [];
  for (let k = 1; k < N_LEVELS; k++) {
    levels.push(fmin + (fmax - fmin) * (k / N_LEVELS));
  }

  // Pre-render all contours to an offscreen canvas (static).
  const off = document.createElement('canvas');
  off.width = W * DPR; off.height = H * DPR;
  const octx = off.getContext('2d');
  octx.scale(DPR, DPR);
  octx.fillStyle = t.bg;
  octx.fillRect(0, 0, W, H);

  const interp = (v0, v1, lvl) => (lvl - v0) / (v1 - v0);
  for (let lk = 0; lk < levels.length; lk++) {
    const level = levels[lk];
    const norm = Math.abs(level) / Math.max(Math.abs(fmin), Math.abs(fmax));
    const baseAlpha = (0.05 + 0.18 * norm) * t.contourBoost;
    const isMinima = level < 0;
    octx.strokeStyle = isMinima
      ? rgba(t.basinRGB, baseAlpha + 0.05 * t.contourBoost)
      : rgba(t.hillRGB, baseAlpha);
    octx.lineWidth = 0.7;
    octx.beginPath();
    for (let j = 0; j < GH - 1; j++) {
      for (let i = 0; i < GW - 1; i++) {
        const a = field[j * GW + i];
        const b = field[j * GW + i + 1];
        const c = field[(j + 1) * GW + i + 1];
        const d = field[(j + 1) * GW + i];
        const idx = (a > level) | ((b > level) << 1) | ((c > level) << 2) | ((d > level) << 3);
        if (idx === 0 || idx === 15) continue;
        const x0 = i * CELL, y0 = j * CELL, x1 = x0 + CELL, y1 = y0 + CELL;
        const top = () => [x0 + interp(a, b, level) * CELL, y0];
        const right = () => [x1, y0 + interp(b, c, level) * CELL];
        const bottom = () => [x0 + interp(d, c, level) * CELL, y1];
        const left = () => [x0, y0 + interp(a, d, level) * CELL];
        const seg = (p, q) => { octx.moveTo(p[0], p[1]); octx.lineTo(q[0], q[1]); };
        switch (idx) {
          case 1: case 14: seg(left(), top()); break;
          case 2: case 13: seg(top(), right()); break;
          case 3: case 12: seg(left(), right()); break;
          case 4: case 11: seg(right(), bottom()); break;
          case 5: seg(left(), top()); seg(right(), bottom()); break;
          case 6: case 9: seg(top(), bottom()); break;
          case 7: case 8: seg(left(), bottom()); break;
          case 10: seg(left(), bottom()); seg(top(), right()); break;
        }
      }
    }
    octx.stroke();
  }
  // Minima crosses.
  octx.strokeStyle = t.minimaStroke;
  octx.lineWidth = 1;
  for (const w of wells) {
    if (w.a >= 0) continue;
    octx.beginPath();
    octx.moveTo(w.x - 4, w.y); octx.lineTo(w.x + 4, w.y);
    octx.moveTo(w.x, w.y - 4); octx.lineTo(w.x, w.y + 4);
    octx.stroke();
  }

  // Mouse + trajectory state.
  const mouse = { x: W * 0.55, y: H * 0.4, target: { x: W * 0.55, y: H * 0.4 } };
  const onMove = (e) => {
    const r = canvas.getBoundingClientRect();
    mouse.target.x = (e.clientX - r.left) * (W / r.width);
    mouse.target.y = (e.clientY - r.top) * (H / r.height);
  };
  root.addEventListener('pointermove', onMove);

  let raf;
  let tracerPhase = 0;
  const TRAJ_LEN = 80;
  const LR = 14;
  const draw = () => {
    mouse.x += (mouse.target.x - mouse.x) * 0.14;
    mouse.y += (mouse.target.y - mouse.y) * 0.14;
    ctx.drawImage(off, 0, 0, W, H);

    // Trajectory via SGD-with-momentum (continuous gradient flow in spirit).
    const traj = [];
    let x = mouse.x, y = mouse.y;
    let vx = 0, vy = 0;
    const MOMENTUM = 0.85;
    for (let k = 0; k < TRAJ_LEN; k++) {
      traj.push([x, y]);
      const [gx, gy] = grad(x, y);
      const glen = Math.hypot(gx, gy);
      if (glen < 0.001) break;
      const nx = gx / (glen + 0.0001);
      const ny = gy / (glen + 0.0001);
      vx = MOMENTUM * vx - LR * nx;
      vy = MOMENTUM * vy - LR * ny;
      x += vx; y += vy;
      if (x < 0 || x > W || y < 0 || y > H) break;
    }

    ctx.lineCap = 'round';
    for (let k = 1; k < traj.length; k++) {
      const tnorm = k / traj.length;
      ctx.strokeStyle = rgba(t.trajRGB, 0.85 * (1 - tnorm * 0.6));
      ctx.lineWidth = 2.2 * (1 - tnorm * 0.7);
      ctx.beginPath();
      ctx.moveTo(traj[k - 1][0], traj[k - 1][1]);
      ctx.lineTo(traj[k][0], traj[k][1]);
      ctx.stroke();
    }
    for (let k = 0; k < traj.length; k += 6) {
      const tnorm = k / traj.length;
      ctx.fillStyle = rgba(t.trajRGB, 0.7 * (1 - tnorm * 0.7));
      ctx.beginPath();
      ctx.arc(traj[k][0], traj[k][1], 1.6, 0, Math.PI * 2);
      ctx.fill();
    }

    // Flowing tracer beads.
    tracerPhase = (tracerPhase + 0.6) % traj.length;
    const N_TRACERS = 4;
    for (let k = 0; k < N_TRACERS; k++) {
      const idxF = (tracerPhase + (k * traj.length) / N_TRACERS) % traj.length;
      const i0 = Math.floor(idxF);
      const i1 = Math.min(traj.length - 1, i0 + 1);
      const tt = idxF - i0;
      const px = traj[i0][0] * (1 - tt) + traj[i1][0] * tt;
      const py = traj[i0][1] * (1 - tt) + traj[i1][1] * tt;
      const edgeFade = Math.min(1, idxF / 6) * Math.min(1, (traj.length - idxF) / 6);
      ctx.fillStyle = rgba(t.tracerOuterRGB, 0.85 * edgeFade);
      ctx.beginPath(); ctx.arc(px, py, 2.6, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = rgba(t.tracerInnerRGB, 0.7 * edgeFade);
      ctx.beginPath(); ctx.arc(px, py, 1.1, 0, Math.PI * 2); ctx.fill();
    }

    ctx.fillStyle = t.cursorFill;
    ctx.beginPath(); ctx.arc(mouse.x, mouse.y, 4, 0, Math.PI * 2); ctx.fill();
    ctx.strokeStyle = t.cursorRing; ctx.lineWidth = 1;
    ctx.beginPath(); ctx.arc(mouse.x, mouse.y, 12, 0, Math.PI * 2); ctx.stroke();

    raf = requestAnimationFrame(draw);
  };
  draw();

  return () => {
    cancelAnimationFrame(raf);
    root.removeEventListener('pointermove', onMove);
  };
};
