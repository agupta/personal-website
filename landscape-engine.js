// Shared loss-landscape renderer.
//
// Call setupLossLandscape(canvas, root, theme). Returns a cleanup function.
// The renderer owns the canvas pixels, pointer listeners on `root`, and the
// rAF loop.
//
// theme: {
//   width, height,       // canvas size in CSS px (defaults: 1280×800)
//   bg,                  // page background fill
//   basinRGB: [r,g,b],   // negative-amplitude (minima) contours
//   hillRGB:  [r,g,b],   // positive-amplitude (maxima) contours
//   minimaStroke,        // stroke color for the small cross at each minimum
//   trajRGB:  [r,g,b],   // gradient-descent line + tally labels
//   tracerOuterRGB,      // moving tracer beads' outer color
//   tracerInnerRGB,      // inner highlight
//   cursorFill,          // solid color for the cursor dot
//   cursorRing,          // stroke color for the cursor ring
//   contourBoost,        // extra alpha multiplier (1.0 default; >1 for dark or small bgs)
//   wells,               // optional override of the well array (in 1280×800 design space)
// }

window.setupLossLandscape = function setupLossLandscape(canvas, root, theme) {
  const t = Object.assign({
    bg: '#ecebe2',
    basinRGB: [60, 95, 70],
    hillRGB:  [120, 100, 70],
    minimaStroke: 'rgba(60,95,70,0.55)',
    trajRGB: [55, 110, 80],
    tracerOuterRGB: [110, 160, 120],
    tracerInnerRGB: [230, 240, 225],
    cursorFill: 'rgba(55,110,80,1)',
    cursorRing: 'rgba(55,110,80,0.35)',
    contourBoost: 1.0,
  }, theme || {});
  const rgba = (rgb, a) => `rgba(${rgb[0]},${rgb[1]},${rgb[2]},${a})`;

  const ctx = canvas.getContext('2d');
  // Caller can pass width/height to render at any aspect (mobile portrait,
  // etc.); wells are authored in a 1280×800 design space and rescaled to fit.
  const W = (theme && theme.width) || 1280;
  const H = (theme && theme.height) || 800;
  const DESIGN_W = 1280, DESIGN_H = 800;
  const SX = W / DESIGN_W, SY = H / DESIGN_H;
  // Use the smaller dimension as the scalar for sigma + step sizes so circles
  // stay round and trajectories cover a similar fraction of any viewport.
  const SS = Math.min(SX, SY);
  const DPR = Math.min(2, window.devicePixelRatio || 1);
  canvas.width = W * DPR; canvas.height = H * DPR;
  canvas.style.width = W + 'px'; canvas.style.height = H + 'px';
  ctx.scale(DPR, DPR);

  // Scalar field: sum of gaussians. Negative amplitude = basin, positive = hill.
  const wellsRaw = (theme && theme.wells) || [
    { x: 280, y: 340, a: -1.8, s: 170 },
    { x: 720, y: 250, a: -1.2, s: 140 },
    { x: 980, y: 560, a: -2.0, s: 200 },
    { x: 500, y: 600, a: -1.0, s: 130 },
    { x: 1140, y: 200, a: +1.4, s: 180 },
    { x: 160, y: 660, a: +0.9, s: 160 },
    { x: 820, y: 480, a: +0.6, s: 110 },
  ];
  const wells = wellsRaw.map(w => ({
    x: w.x * SX, y: w.y * SY, a: w.a, s: w.s * SS,
  }));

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

  // Per-minimum arrival tallies — quiet readout of where particles ended up.
  const minima = wells.filter(w => w.a < 0).map(w => ({ x: w.x, y: w.y, count: 0 }));
  // Capture radius scales with viewport so basins look the same relative size.
  const CAPTURE_R2 = (60 * SS) * (60 * SS);

  // Burst particles — short fading trail (ring buffer), spawned on click and
  // dripped while dragging.
  const TRAIL_LEN = 22;
  const bursts = [];
  const spawnParticle = (cx, cy, kick) => {
    const ang = Math.random() * Math.PI * 2;
    const rad = 2 + Math.random() * 6;
    const k = kick == null ? 1.6 : kick;
    const p = {
      x: cx + Math.cos(ang) * rad,
      y: cy + Math.sin(ang) * rad,
      vx: Math.cos(ang) * k * (0.6 + Math.random() * 0.6),
      vy: Math.sin(ang) * k * (0.6 + Math.random() * 0.6),
      life: 0,
      maxLife: 240 + Math.random() * 120,
      trail: new Float32Array(TRAIL_LEN * 2),
      trailHead: 0,
      trailFill: 0,
      counted: false,
    };
    for (let kk = 0; kk < TRAIL_LEN; kk++) {
      p.trail[kk * 2] = p.x;
      p.trail[kk * 2 + 1] = p.y;
    }
    bursts.push(p);
  };
  const spawnBurst = (cx, cy) => {
    const N = 26;
    for (let i = 0; i < N; i++) {
      const ang = (i / N) * Math.PI * 2 + Math.random() * 0.3;
      const rad = 3 + Math.random() * 8;
      const p = {
        x: cx + Math.cos(ang) * rad,
        y: cy + Math.sin(ang) * rad,
        vx: Math.cos(ang) * (1.5 + Math.random() * 1.2),
        vy: Math.sin(ang) * (1.5 + Math.random() * 1.2),
        life: 0,
        maxLife: 240 + Math.random() * 120,
        trail: new Float32Array(TRAIL_LEN * 2),
        trailHead: 0,
        trailFill: 0,
        counted: false,
      };
      for (let k = 0; k < TRAIL_LEN; k++) {
        p.trail[k * 2] = p.x;
        p.trail[k * 2 + 1] = p.y;
      }
      bursts.push(p);
    }
  };
  // Drag-to-stream: opens on pointerdown, drips particles at the live cursor
  // each frame while the pointer is held, closes on pointerup.
  const stream = { active: false, x: 0, y: 0, accum: 0 };
  const onClick = (e) => {
    if (e.target && e.target.closest && e.target.closest('a')) return;
    const r = canvas.getBoundingClientRect();
    const cx = (e.clientX - r.left) * (W / r.width);
    const cy = (e.clientY - r.top) * (H / r.height);
    spawnBurst(cx, cy);
    stream.active = true;
    stream.x = cx; stream.y = cy;
  };
  const onStreamMove = (e) => {
    if (e.target && e.target.closest && e.target.closest('a')) return;
    if (!stream.active) return;
    const r = canvas.getBoundingClientRect();
    stream.x = (e.clientX - r.left) * (W / r.width);
    stream.y = (e.clientY - r.top) * (H / r.height);
  };
  const onUp = () => { stream.active = false; };
  root.addEventListener('pointerdown', onClick);
  root.addEventListener('pointermove', onStreamMove);
  window.addEventListener('pointerup', onUp);

  // Free tracer particles — flow along the gradient field independently of
  // the cursor, so they don't jitter when the cursor moves. Respawn at a
  // random position once they reach a minimum or drift offscreen.
  const N_TRACERS = 8;
  const tracers = [];
  const spawnTracer = (tr) => {
    tr.x = Math.random() * W;
    tr.y = Math.random() * H;
    tr.vx = 0; tr.vy = 0;
    tr.life = 0;
    tr.maxLife = 180 + Math.random() * 180;
    tr.fadeIn = 30;
  };
  for (let i = 0; i < N_TRACERS; i++) {
    const tr = {};
    spawnTracer(tr);
    tr.life = Math.random() * tr.maxLife;
    tracers.push(tr);
  }

  let raf;
  const REDUCED_MOTION = window.matchMedia &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const TRAJ_LEN = 80;
  // Step sizes scale with viewport so trajectories cover the same fraction
  // of the landscape at any size.
  const LR = 14 * SS;
  const draw = () => {
    mouse.x += (mouse.target.x - mouse.x) * 0.14;
    mouse.y += (mouse.target.y - mouse.y) * 0.14;
    ctx.drawImage(off, 0, 0, W, H);

    if (REDUCED_MOTION) return;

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

    // Flowing tracer beads — independent particles, gradient-descent on the
    // same surface, each with its own momentum so the motion feels physical.
    const TRACER_LR = 1.4 * SS;
    const TRACER_MOMENTUM = 0.9;
    for (let i = 0; i < tracers.length; i++) {
      const tr = tracers[i];
      tr.life++;
      const [gx, gy] = grad(tr.x, tr.y);
      const glen = Math.hypot(gx, gy);
      if (glen < 0.0005 || tr.life > tr.maxLife ||
          tr.x < -20 || tr.x > W + 20 || tr.y < -20 || tr.y > H + 20) {
        spawnTracer(tr);
        continue;
      }
      const nx = gx / (glen + 0.0001);
      const ny = gy / (glen + 0.0001);
      tr.vx = TRACER_MOMENTUM * tr.vx - TRACER_LR * nx;
      tr.vy = TRACER_MOMENTUM * tr.vy - TRACER_LR * ny;
      tr.x += tr.vx; tr.y += tr.vy;

      const fadeIn = Math.min(1, tr.life / tr.fadeIn);
      const fadeOut = Math.min(1, (tr.maxLife - tr.life) / 30);
      const alpha = fadeIn * fadeOut;

      ctx.fillStyle = rgba(t.tracerOuterRGB, 0.7 * alpha);
      ctx.beginPath(); ctx.arc(tr.x, tr.y, 2.4, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = rgba(t.tracerInnerRGB, 0.6 * alpha);
      ctx.beginPath(); ctx.arc(tr.x, tr.y, 1.0, 0, Math.PI * 2); ctx.fill();
    }

    ctx.fillStyle = t.cursorFill;
    ctx.beginPath(); ctx.arc(mouse.x, mouse.y, 4, 0, Math.PI * 2); ctx.fill();
    ctx.strokeStyle = t.cursorRing; ctx.lineWidth = 1;
    ctx.beginPath(); ctx.arc(mouse.x, mouse.y, 12, 0, Math.PI * 2); ctx.stroke();

    // Tally labels at each minimum — quiet, monospace, only after arrivals.
    ctx.font = '11px "JetBrains Mono", ui-monospace, monospace';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    for (let m = 0; m < minima.length; m++) {
      const mn = minima[m];
      if (mn.count === 0) continue;
      ctx.fillStyle = rgba(t.trajRGB, 0.85);
      ctx.fillText('n = ' + mn.count, mn.x + 10, mn.y - 2);
    }

    // Stream: drip ~2 particles per frame at the live cursor; accumulator
    // avoids dropping particles on slow frames.
    if (stream.active) {
      stream.accum += 2.2;
      while (stream.accum >= 1) {
        spawnParticle(stream.x, stream.y, 0.9);
        stream.accum -= 1;
      }
    }

    // Burst particles — gradient descent with momentum + fading ring-buffer
    // trail. Rendered after the cursor so they sit visually below it.
    const BURST_LR = 0.9 * SS;
    const BURST_MOMENTUM = 0.93;
    for (let i = bursts.length - 1; i >= 0; i--) {
      const p = bursts[i];
      p.life++;
      const [gx, gy] = grad(p.x, p.y);
      const glen = Math.hypot(gx, gy);
      if (p.life > p.maxLife || p.x < -40 || p.x > W + 40 || p.y < -40 || p.y > H + 40) {
        bursts.splice(i, 1);
        continue;
      }
      if (glen > 0.00001) {
        const nx = gx / (glen + 0.0001);
        const ny = gy / (glen + 0.0001);
        p.vx = BURST_MOMENTUM * p.vx - BURST_LR * nx;
        p.vy = BURST_MOMENTUM * p.vy - BURST_LR * ny;
      } else {
        p.vx *= 0.92; p.vy *= 0.92;
      }
      p.x += p.vx; p.y += p.vy;

      // Tally arrival once moving slowly inside a basin's capture radius.
      if (!p.counted && Math.hypot(p.vx, p.vy) < 0.35) {
        for (let m = 0; m < minima.length; m++) {
          const dx = p.x - minima[m].x, dy = p.y - minima[m].y;
          if (dx * dx + dy * dy < CAPTURE_R2) {
            minima[m].count++;
            p.counted = true;
            break;
          }
        }
      }

      p.trail[p.trailHead * 2] = p.x;
      p.trail[p.trailHead * 2 + 1] = p.y;
      p.trailHead = (p.trailHead + 1) % TRAIL_LEN;
      if (p.trailFill < TRAIL_LEN) p.trailFill++;

      const fadeIn = Math.min(1, p.life / 8);
      const fadeOut = Math.min(1, (p.maxLife - p.life) / 60);
      const alpha = fadeIn * fadeOut;

      ctx.lineCap = 'round';
      for (let k = 1; k < p.trailFill; k++) {
        const ia = (p.trailHead - p.trailFill + k - 1 + TRAIL_LEN * 2) % TRAIL_LEN;
        const ib = (p.trailHead - p.trailFill + k + TRAIL_LEN * 2) % TRAIL_LEN;
        const tnorm = k / p.trailFill;
        ctx.strokeStyle = rgba(t.trajRGB, 0.55 * tnorm * alpha);
        ctx.lineWidth = 0.9 + tnorm * 0.9;
        ctx.beginPath();
        ctx.moveTo(p.trail[ia * 2], p.trail[ia * 2 + 1]);
        ctx.lineTo(p.trail[ib * 2], p.trail[ib * 2 + 1]);
        ctx.stroke();
      }
      ctx.fillStyle = rgba(t.tracerOuterRGB, 0.85 * alpha);
      ctx.beginPath(); ctx.arc(p.x, p.y, 1.8, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = rgba(t.tracerInnerRGB, 0.7 * alpha);
      ctx.beginPath(); ctx.arc(p.x, p.y, 0.7, 0, Math.PI * 2); ctx.fill();
    }

    raf = requestAnimationFrame(draw);
  };
  draw();

  const onVis = () => {
    if (document.hidden) {
      cancelAnimationFrame(raf);
    } else if (!REDUCED_MOTION) {
      draw();
    }
  };
  document.addEventListener('visibilitychange', onVis);

  return () => {
    cancelAnimationFrame(raf);
    root.removeEventListener('pointermove', onMove);
    root.removeEventListener('pointermove', onStreamMove);
    root.removeEventListener('pointerdown', onClick);
    window.removeEventListener('pointerup', onUp);
    document.removeEventListener('visibilitychange', onVis);
  };
};
