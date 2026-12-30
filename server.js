const http = require('http');
const fs = require('fs');
const path = require('path');
const { WebSocketServer } = require('ws');

const PORT = process.env.PORT || 3000;
const HOST = '0.0.0.0';

const COLORS = [
  '#ff4d6d', '#ffb703', '#2ec4b6', '#3a86ff',
  '#9b5de5', '#ff6f9c', '#00bbf9', '#fb8500',
  '#06d6a0', '#e76f51', '#8338ec', '#4cc9f0'
];

const S = 0.1;
const X = p => (p - 322) * S;
const Z = p => (p - 325) * S;

// Límites exactos del piso de oficina
const FLOOR_MIN_X = X(44);
const FLOOR_MAX_X = X(601);
const FLOOR_MIN_Z = Z(44);
const FLOOR_MAX_Z = Z(606);

const ROOMS = [
  { id: 'sala1', name: 'Sala 1 (Norte)',   x: X(175), z: Z(75),  r: 3.6, color: '#ffb703' },
  { id: 'sala2', name: 'Sala 2 (Este)',    x: X(510), z: Z(175), r: 3.6, color: '#4cc9f0' },
  { id: 'sala3', name: 'Sala 3 (Sur)',     x: X(330), z: Z(555), r: 3.6, color: '#06d6a0' },
  { id: 'sala4', name: 'Sala 4 (Oeste)',   x: X(85),  z: Z(470), r: 3.6, color: '#ff4d6d' },
  { id: 'sala5', name: 'Sala 5 (Esquina)', x: X(535), z: Z(465), r: 3.6, color: '#9b5de5' }
];

let currentGoal = ROOMS[0];
function pickRandomGoal() {
  const pool = ROOMS.filter(r => r.id !== currentGoal.id);
  currentGoal = pool[Math.floor(Math.random() * pool.length)] || ROOMS[0];
  return currentGoal;
}

// Colisiones completas: muros perimetrales, tabiques, bloques centrales, puertas cerradas y escritorios
const WALL_BOXES = [
  [36, 36, 609, 44], [36, 606, 609, 614], [36, 36, 44, 614], [601, 36, 609, 614],
  [118, 40, 122, 110], [228, 40, 232, 110], [122, 106, 172, 110], [200, 106, 228, 110],
  [40, 433, 126, 437], [126, 433, 130, 483], [126, 505, 130, 512], [40, 510, 130, 514],
  [560, 425, 564, 447], [560, 470, 564, 495], [560, 425, 601, 429], [560, 491, 601, 495],
  [240, 135, 410, 355], [275, 372, 400, 420],
  [150, 138, 232, 166], [150, 200, 232, 228], [150, 262, 232, 290],
  [425, 140, 500, 166], [508, 140, 562, 166], [425, 200, 500, 226], [508, 200, 562, 226],
  [430, 365, 520, 388], [430, 402, 520, 425], [190, 440, 210, 505], [255, 440, 275, 505]
].map(([x1, y1, x2, y2]) => [X(x1), Z(y1), X(x2), Z(y2)]);

const DOORS = [
  { id: 'd1', x: X(186), z: Z(108), w: 2.8, h: 1.5, axis: 'x', open: 0, target: 0, closeAt: 0 },
  { id: 'd2', x: X(128), z: Z(494), w: 2.2, h: 1.5, axis: 'z', open: 0, target: 0, closeAt: 0 },
  { id: 'd3', x: X(562), z: Z(458), w: 2.3, h: 1.5, axis: 'z', open: 0, target: 0, closeAt: 0 }
];

const TRAPS = [
  { id: 't1', type: 'wet',      x: X(186), z: Z(145), r: 2.2 },
  { id: 't2', type: 'wet',      x: X(330), z: Z(465), r: 2.3 },
  { id: 't3', type: 'wet',      x: X(470), z: Z(260), r: 2.0 },
  { id: 't4', type: 'spring',   x: X(250), z: Z(125), r: 1.25 },
  { id: 't5', type: 'spring',   x: X(430), z: Z(355), r: 1.25 },
  { id: 't6', type: 'spring',   x: X(115), z: Z(360), r: 1.25 },
  { id: 't7', type: 'shock',    x: X(145), z: Z(230), r: 1.65 },
  { id: 't8', type: 'shock',    x: X(495), z: Z(395), r: 1.65 },
  { id: 't9', type: 'fan',      x: X(330), z: Z(90),  r: 2.1, dx: 0, dy: 0, dz: 1 },
  { id: 't10', type: 'fan',     x: X(440), z: Z(470), r: 2.1, dx: -1, dy: 0, dz: 0 },
  { id: 't11', type: 'conveyor', x: X(210), z: Z(440), r: 2.2, dx: 0, dy: 0, dz: -1 },
  { id: 't12', type: 'conveyor', x: X(460), z: Z(165), r: 2.2, dx: 1, dy: 0, dz: 0 },
  { id: 't13', type: 'mine',     x: X(220), z: Z(325), r: 1.25, armed: true, cd: 0 },
  { id: 't14', type: 'mine',     x: X(420), z: Z(335), r: 1.25, armed: true, cd: 0 }
];

// Objetos de oficina lanzables + bombas de oficina (grapadoras, tazas, extintores, monitores, archivadores, bombas/latas explosivas)
const PROP_SPAWNS = [
  { type: 'chair',        x: 185, z: 315 }, { type: 'chair',        x: 255, z: 345 },
  { type: 'chair',        x: 355, z: 340 }, { type: 'chair',        x: 430, z: 325 },
  { type: 'box',          x: 205, z: 365 }, { type: 'box',          x: 235, z: 380 },
  { type: 'mug',          x: 195, z: 330 }, { type: 'mug',          x: 270, z: 360 },
  { type: 'stapler',      x: 222, z: 342 }, { type: 'stapler',      x: 445, z: 345 },
  { type: 'extinguisher', x: 200, z: 270 }, { type: 'extinguisher', x: 405, z: 250 },
  { type: 'monitor',      x: 170, z: 190 }, { type: 'monitor',      x: 360, z: 380 },
  { type: 'cone',         x: 160, z: 145 }, { type: 'cone',         x: 212, z: 145 },
  { type: 'bomb',         x: 215, z: 315 }, { type: 'bomb',         x: 418, z: 312 },
  { type: 'bomb',         x: 155, z: 385 }, { type: 'bomb',         x: 465, z: 245 },
  { type: 'cabinet',      x: 180, z: 184 }, { type: 'cabinet',      x: 245, z: 315 },
  { type: 'cabinet',      x: 425, z: 312 }, { type: 'cabinet',      x: 330, z: 432 },
  { type: 'chair',        x: 165, z: 152 }, { type: 'chair',        x: 215, z: 152 },
  { type: 'chair',        x: 165, z: 214 }, { type: 'chair',        x: 215, z: 214 },
  { type: 'chair',        x: 445, z: 154 }, { type: 'chair',        x: 485, z: 154 },
  { type: 'chair',        x: 445, z: 214 }, { type: 'chair',        x: 485, z: 214 },
  { type: 'pc',           x: 185, z: 150 }, { type: 'pc',           x: 185, z: 212 },
  { type: 'pc',           x: 465, z: 152 }, { type: 'pc',           x: 530, z: 152 },
  { type: 'pc',           x: 465, z: 376 }, { type: 'pc',           x: 222, z: 472 },
  { type: 'plant',        x: 132, z: 132 }, { type: 'plant',        x: 575, z: 132 },
  { type: 'plant',        x: 135, z: 418 }, { type: 'plant',        x: 545, z: 415 },
  { type: 'frame',        x: 175, z: 54  }, { type: 'frame',        x: 325, z: 128 },
  { type: 'frame',        x: 475, z: 132 }, { type: 'frame',        x: 330, z: 430 },
  { type: 'phone',        x: 205, z: 150 }, { type: 'phone',        x: 485, z: 212 }
];

const props = new Map();
const projectiles = [];
const explosions = [];
let nextProjId = 1;

function resetProps() {
  props.clear();
  projectiles.length = 0;
  PROP_SPAWNS.forEach((sp, i) => {
    const id = i + 1;
    const heavy = sp.type === 'cabinet';
    props.set(id, {
      id,
      type: sp.type,
      heavy,
      x: X(sp.x),
      y: sp.type === 'mug' || sp.type === 'stapler' ? 0.25 : heavy ? 0.65 : 0.45,
      z: Z(sp.z),
      vx: 0, vy: 0, vz: 0,
      ry: 0,
      holderId: null,
      fuseAt: 0
    });
  });
}
resetProps();

function resolveBoxCollision(obj, rad) {
  if (obj.x < FLOOR_MIN_X + rad) { obj.x = FLOOR_MIN_X + rad; if (obj.vx < 0) obj.vx *= -0.45; }
  if (obj.x > FLOOR_MAX_X - rad) { obj.x = FLOOR_MAX_X - rad; if (obj.vx > 0) obj.vx *= -0.45; }
  if (obj.z < FLOOR_MIN_Z + rad) { obj.z = FLOOR_MIN_Z + rad; if (obj.vz < 0) obj.vz *= -0.45; }
  if (obj.z > FLOOR_MAX_Z - rad) { obj.z = FLOOR_MAX_Z - rad; if (obj.vz > 0) obj.vz *= -0.45; }

  for (const c of WALL_BOXES) {
    const cx = Math.max(c[0], Math.min(obj.x, c[2]));
    const cz = Math.max(c[1], Math.min(obj.z, c[3]));
    const dx = obj.x - cx, dz = obj.z - cz;
    const dist = Math.hypot(dx, dz);
    if (dist < rad && dist > 1e-4) {
      const nx = dx / dist, nz = dz / dist;
      obj.x = cx + nx * rad;
      obj.z = cz + nz * rad;
      const dot = obj.vx * nx + obj.vz * nz;
      if (dot < 0) {
        obj.vx -= 1.65 * dot * nx;
        obj.vz -= 1.65 * dot * nz;
      }
    }
  }
}

const srv = http.createServer((req, res) => {
  if (req.url === '/health') {
    res.writeHead(200, { 'Content-Type': 'text/plain' });
    return res.end('ok');
  }
  fs.readFile(path.join(__dirname, 'index.html'), (err, data) => {
    res.writeHead(err ? 500 : 200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(err ? 'Error cargando index.html' : data);
  });
});

const wss = new WebSocketServer({ server: srv });
const players = new Map();
let nextId = 1;

const TIMER_MS = 15000;
const game = { phase: 'race', round: 1, timerEnd: 0, resultsEnd: 0, finishers: [] };

function sanitizeStyle(raw, fallbackColor, id) {
  const s = raw && typeof raw === 'object' ? raw : {};
  const color = typeof s.color === 'string' && /^#[0-9a-fA-F]{6}$/.test(s.color) ? s.color : fallbackColor;
  const hat = Number.isInteger(s.hat) && s.hat >= 0 && s.hat <= 4 ? s.hat : (id % 5);
  const glasses = Number.isInteger(s.glasses) && s.glasses >= 0 && s.glasses <= 2 ? s.glasses : 0;
  const tie = Boolean(s.tie);
  return { color, hat, glasses, tie };
}

function broadcast(obj) {
  const msg = JSON.stringify(obj);
  wss.clients.forEach(c => {
    if (c.readyState === 1) {
      try { c.send(msg); } catch {}
    }
  });
}

function releaseHeldProp(p) {
  if (!p.heldId) return;
  const pr = props.get(p.heldId);
  if (pr && pr.holderId === p.id) {
    pr.holderId = null;
    pr.vy = Math.max(pr.vy, 1.5);
  }
  p.heldId = null;
}

function triggerExplosion(x, z, ownerId, radius = 4.6, force = 16) {
  const now = Date.now();
  explosions.push({ id: nextProjId++, x, z, r: radius, at: now });
  broadcast({ t: 'explosion', x: +x.toFixed(2), z: +z.toFixed(2), r: radius });

  players.forEach(o => {
    const dx = o.x - x, dz = o.z - z, dist = Math.hypot(dx, dz);
    if (dist < radius) {
      releaseHeldProp(o);
      const falloff = Math.max(0.3, 1 - dist / radius);
      const nx = dist > 0.01 ? dx / dist : Math.cos(Math.random() * Math.PI * 2);
      const nz = dist > 0.01 ? dz / dist : Math.sin(Math.random() * Math.PI * 2);
      o.stunT = now + 850;
      o.hp = Math.max(0, (o.hp ?? 100) - Math.round(35 * falloff));
      o.ws.readyState === 1 && o.ws.send(JSON.stringify({
        t: 'impulse',
        vx: nx * force * falloff,
        vy: 8.5 * falloff + 2.5,
        vz: nz * force * falloff,
        stun: 0.85,
        hit: true
      }));
      if (o.hp <= 0 && ownerId && ownerId !== o.id) {
        const attacker = players.get(ownerId);
        o.hp = 100;
        broadcast({ t: 'ko', victim: o.name, by: attacker ? attacker.name : 'Bomba de oficina' });
      }
    }
  });

  props.forEach(pr => {
    if (pr.holderId) return;
    const dx = pr.x - x, dz = pr.z - z, dist = Math.hypot(dx, dz);
    if (dist < radius && dist > 0.01) {
      const f = (1 - dist / radius) * 14;
      pr.vx += (dx / dist) * f;
      pr.vz += (dz / dist) * f;
      pr.vy = Math.max(pr.vy, 5.5);
    }
  });
}

function startNewRound() {
  game.phase = 'race';
  game.round += 1;
  game.timerEnd = 0;
  game.resultsEnd = 0;
  game.finishers = [];
  pickRandomGoal();
  DOORS.forEach(d => { d.open = 0; d.target = 0; d.closeAt = 0; });
  TRAPS.forEach(tr => { if (tr.type === 'mine') tr.armed = true; });
  resetProps();
  players.forEach(p => { p.heldId = null; p.finished = false; p.hp = 100; });
  broadcast({ t: 'round_reset', round: game.round, goal: currentGoal });
}

wss.on('connection', ws => {
  const id = nextId++;
  const defColor = COLORS[id % COLORS.length];
  const p = {
    id, ws,
    name: 'Beast' + id,
    color: defColor,
    style: { color: defColor, hat: id % 5, glasses: 0, tie: true },
    x: X(190 + (id % 5) * 18), y: 0, z: Z(360 + ((id / 5 | 0) % 3) * 18),
    ry: 0, say: '', sayT: 0, em: 0, emT: 0, lastChat: 0,
    heldId: null, finished: false, bumpCd: 0, trapCd: 0, punchT: 0, stunT: 0, missileCd: 0, hp: 100
  };
  players.set(id, p);

  ws.send(JSON.stringify({ t: 'welcome', id, color: p.color, goal: currentGoal, round: game.round, traps: TRAPS }));

  ws.on('message', raw => {
    let d;
    try { d = JSON.parse(raw); } catch { return; }
    const now = Date.now();

    if (d.t === 'join') {
      p.name = String(d.name || p.name).trim().slice(0, 12) || p.name;
      p.style = sanitizeStyle(d.style, defColor, id);
      p.color = p.style.color;
    } else if (d.t === 'start_timer') {
      if (game.phase === 'race') {
        game.phase = 'timer';
        game.timerEnd = now + TIMER_MS;
        broadcast({ t: 'timer_started', by: p.name, phase: game.phase, timeLeft: TIMER_MS / 1000, goal: currentGoal });
      }
    } else if (d.t === 'pos' && [d.x, d.y, d.z, d.ry].every(Number.isFinite)) {
      p.x = d.x; p.y = Math.max(0, Math.min(8, d.y)); p.z = d.z; p.ry = d.ry;

      DOORS.forEach(dr => {
        if (Math.hypot(p.x - dr.x, p.z - dr.z) < 3.4) {
          dr.target = 1;
          dr.closeAt = now + 2600;
        }
      });

      if (now > p.trapCd && p.y < 0.45) {
        for (const tr of TRAPS) {
          if (Math.hypot(p.x - tr.x, p.z - tr.z) < tr.r) {
            if (tr.type === 'mine' && tr.armed) {
              tr.armed = false;
              setTimeout(() => { tr.armed = true; }, 9000);
              triggerExplosion(tr.x, tr.z, null, 4.4, 15);
              break;
            } else if (tr.type === 'spring') {
              p.trapCd = now + 900;
              ws.readyState === 1 && ws.send(JSON.stringify({
                t: 'impulse', vx: Math.sin(p.ry) * 8.5, vy: 12.2, vz: Math.cos(p.ry) * 8.5, stun: 0.35
              }));
            } else if (tr.type === 'shock') {
              p.trapCd = now + 1200;
              p.stunT = now + 950;
              releaseHeldProp(p);
              const ang = Math.random() * Math.PI * 2;
              ws.readyState === 1 && ws.send(JSON.stringify({
                t: 'impulse', vx: Math.cos(ang) * 10, vy: 6.0, vz: Math.sin(ang) * 10, stun: 0.95
              }));
            } else if (tr.type === 'wet') {
              p.trapCd = now + 650;
              p.stunT = now + 450;
              ws.readyState === 1 && ws.send(JSON.stringify({
                t: 'slip', vx: Math.sin(p.ry) * 10.5, vz: Math.cos(p.ry) * 10.5, stun: 0.45
              }));
            } else if (tr.type === 'fan' || tr.type === 'conveyor') {
              p.trapCd = now + 180;
              const spd = tr.type === 'fan' ? 11.5 : 8.5;
              ws.readyState === 1 && ws.send(JSON.stringify({
                t: 'push', vx: tr.dx * spd, vz: tr.dz * spd
              }));
            }
            break;
          }
        }
      }

      if ((game.phase === 'race' || game.phase === 'timer') && !p.finished) {
        if (Math.hypot(p.x - currentGoal.x, p.z - currentGoal.z) < currentGoal.r) {
          p.finished = true;
          game.finishers.push({ id: p.id, name: p.name, color: p.color, at: now });
          if (game.phase === 'race') {
            game.phase = 'timer';
            game.timerEnd = now + TIMER_MS;
          }
          broadcast({ t: 'goal_hit', player: p.name, phase: game.phase, finishers: game.finishers, goal: currentGoal });
        }
      }
    } else if (d.t === 'missile' && now > p.missileCd) {
      p.missileCd = now + 1600;
      const fx = Math.sin(p.ry), fz = Math.cos(p.ry);
      projectiles.push({
        id: nextProjId++,
        ownerId: p.id,
        x: p.x + fx * 1.1,
        y: p.y + 1.0,
        z: p.z + fz * 1.1,
        vx: fx * 22,
        vy: 0,
        vz: fz * 22,
        ry: p.ry,
        born: now
      });
    } else if (d.t === 'chat' && now - p.lastChat > 600) {
      p.lastChat = now; p.say = String(d.text || '').trim().slice(0, 40); p.sayT = now;
    } else if (d.t === 'emote' && [1, 2, 3, 4].includes(d.e)) {
      p.em = d.e; p.emT = now;
    } else if (d.t === 'shove' || d.t === 'punch') {
      p.punchT = now + 320;
      DOORS.forEach(dr => {
        if (Math.hypot(p.x - dr.x, p.z - dr.z) < 3.8) { dr.target = 1; dr.closeAt = now + 3200; }
      });

      const fx = Math.sin(p.ry), fz = Math.cos(p.ry);
      const isHeavy = d.t === 'punch';
      const reach = isHeavy ? 2.6 : 2.3;
      const force = isHeavy ? 14.5 : 11.5;
      players.forEach(o => {
        if (o.id === p.id) return;
        const dx = o.x - p.x, dz = o.z - p.z, dist = Math.hypot(dx, dz);
        if (dist < reach && dist > 0.01 && (dx * fx + dz * fz) / dist > 0.1) {
          releaseHeldProp(o);
          o.stunT = now + (isHeavy ? 750 : 450);
          o.hp = Math.max(0, (o.hp ?? 100) - (isHeavy ? 22 : 12));
          o.ws.readyState === 1 && o.ws.send(JSON.stringify({
            t: 'impulse', vx: (dx / dist) * force, vy: isHeavy ? 5.8 : 4.2, vz: (dz / dist) * force,
            stun: isHeavy ? 0.75 : 0.45, hit: true
          }));
          if (o.hp <= 0) {
            o.hp = 100;
            broadcast({ t: 'ko', victim: o.name, by: p.name });
          }
        }
      });

      props.forEach(pr => {
        if (!pr.heavy || pr.holderId) return;
        const dx = pr.x - p.x, dz = pr.z - p.z, dist = Math.hypot(dx, dz);
        if (dist < 2.5 && dist > 0.01) {
          pr.vx += (dx / dist) * 8.5;
          pr.vz += (dz / dist) * 8.5;
        }
      });
    } else if (d.t === 'grab') {
      if (p.heldId) {
        releaseHeldProp(p);
      } else {
        let best = null, bestD = 2.8;
        props.forEach(pr => {
          if (pr.holderId) return;
          const dist = Math.hypot(pr.x - p.x, pr.z - p.z);
          if (dist < bestD) { bestD = dist; best = pr; }
        });
        if (best) {
          best.holderId = p.id;
          p.heldId = best.id;
          if (best.type === 'bomb' && !best.fuseAt) best.fuseAt = now + 4500;
        }
      }
    } else if (d.t === 'throw' && p.heldId) {
      const pr = props.get(p.heldId);
      if (pr && pr.holderId === p.id) {
        const fx = Math.sin(p.ry), fz = Math.cos(p.ry);
        const spd = pr.heavy ? 9.5 : pr.type === 'bomb' ? 15.5 : pr.type === 'mug' || pr.type === 'stapler' ? 17.5 : pr.type === 'extinguisher' ? 15 : 13.5;
        pr.holderId = null;
        pr.x = p.x + fx * 0.95; pr.y = p.y + 1.1; pr.z = p.z + fz * 0.95;
        pr.vx = fx * spd; pr.vy = 5.8; pr.vz = fz * spd;
        pr.ownerId = p.id; pr.throwT = now;
        if (pr.type === 'bomb') pr.fuseAt = now + 2200;
      }
      p.heldId = null;
    }
  });

  ws.on('close', () => { releaseHeldProp(p); players.delete(id); });
});

let lastTick = Date.now();
setInterval(() => {
  const now = Date.now();
  const dt = Math.min(0.08, (now - lastTick) / 1000);
  lastTick = now;

  DOORS.forEach(dr => {
    if (dr.target === 1 && now > dr.closeAt) dr.target = 0;
    dr.open += (dr.target - dr.open) * Math.min(1, dt * 6);
  });

  for (let i = projectiles.length - 1; i >= 0; i--) {
    const m = projectiles[i];
    m.x += m.vx * dt;
    m.z += m.vz * dt;
    let hitWall = false;
    for (const c of WALL_BOXES) {
      if (m.x >= c[0] && m.x <= c[2] && m.z >= c[1] && m.z <= c[3]) { hitWall = true; break; }
    }
    if (m.x < FLOOR_MIN_X || m.x > FLOOR_MAX_X || m.z < FLOOR_MIN_Z || m.z > FLOOR_MAX_Z) hitWall = true;
    let hitPlayer = false;
    players.forEach(o => {
      if (o.id !== m.ownerId && Math.hypot(o.x - m.x, o.z - m.z) < 1.15) hitPlayer = true;
    });
    if (hitWall || hitPlayer || now - m.born > 2800) {
      triggerExplosion(m.x, m.z, m.ownerId, 4.3, 15.5);
      projectiles.splice(i, 1);
    }
  }

  props.forEach(pr => {
    if (pr.type === 'bomb' && pr.fuseAt && now >= pr.fuseAt) {
      const ownerId = pr.holderId || pr.ownerId || null;
      if (pr.holderId) {
        const h = players.get(pr.holderId);
        if (h) h.heldId = null;
      }
      triggerExplosion(pr.x, pr.z, ownerId, 5.2, 18);
      const sp = PROP_SPAWNS[pr.id - 1] || { x: 200, z: 320 };
      pr.holderId = null; pr.fuseAt = 0; pr.vx = pr.vy = pr.vz = 0;
      pr.x = X(sp.x); pr.y = 0.45; pr.z = Z(sp.z);
      return;
    }

    if (pr.holderId) {
      const h = players.get(pr.holderId);
      if (!h) { pr.holderId = null; return; }
      const fx = Math.sin(h.ry), fz = Math.cos(h.ry);
      pr.x = h.x + fx * 0.95; pr.y = h.y + 1.15; pr.z = h.z + fz * 0.95; pr.ry = h.ry;
      pr.vx = pr.vy = pr.vz = 0;
      return;
    }

    if (pr.heavy) {
      players.forEach(pl => {
        const dx = pr.x - pl.x, dz = pr.z - pl.z, dist = Math.hypot(dx, dz);
        if (dist > 0.01 && dist < 1.25) {
          pr.vx += (dx / dist) * 14 * dt;
          pr.vz += (dz / dist) * 14 * dt;
        }
      });
    }

    const moving = Math.hypot(pr.vx, pr.vz) > 0.08 || pr.y > (pr.heavy ? 0.72 : 0.35) || Math.abs(pr.vy) > 0.05;
    if (!moving) return;

    pr.vy -= 18 * dt;
    pr.x += pr.vx * dt; pr.y += pr.vy * dt; pr.z += pr.vz * dt;
    if (!pr.heavy) pr.ry += Math.hypot(pr.vx, pr.vz) * dt * 1.4;

    const floorY = (pr.type === 'mug' || pr.type === 'stapler') ? 0.2 : pr.heavy ? 0.65 : 0.38;
    if (pr.y < floorY) {
      pr.y = floorY;
      pr.vy = Math.abs(pr.vy) > 1.5 ? -pr.vy * 0.32 : 0;
      const damp = pr.heavy ? 0.72 : 0.84;
      pr.vx *= damp; pr.vz *= damp;
    }

    resolveBoxCollision(pr, pr.heavy ? 0.75 : 0.45);

    if (Math.hypot(pr.vx, pr.vz) > 4.0 && now - (pr.throwT || 0) < 2600) {
      players.forEach(o => {
        if (o.id === pr.ownerId) return;
        const dist = Math.hypot(o.x - pr.x, o.z - pr.z);
        if (dist < 1.0 && Math.abs(pr.y - (o.y + 0.8)) < 1.2) {
          if (pr.type === 'bomb') {
            pr.fuseAt = now;
            return;
          }
          releaseHeldProp(o);
          o.stunT = now + 650;
          const mult = pr.type === 'extinguisher' ? 1.25 : pr.type === 'stapler' ? 1.15 : 0.9;
          o.ws.readyState === 1 && o.ws.send(JSON.stringify({
            t: 'impulse', vx: pr.vx * mult, vy: 5.4, vz: pr.vz * mult, stun: 0.65, hit: true
          }));
          pr.vx *= -0.35; pr.vz *= -0.35; pr.vy = 3.2; pr.ownerId = null;
        }
      });
    }
  });

  if (game.phase === 'timer' && now >= game.timerEnd) {
    game.phase = 'results'; game.resultsEnd = now + 5500;
  } else if (game.phase === 'results' && now >= game.resultsEnd) {
    startNewRound();
  }

  const timeLeft = game.phase === 'timer' ? Math.max(0, (game.timerEnd - now) / 1000)
    : game.phase === 'results' ? Math.max(0, (game.resultsEnd - now) / 1000) : 0;

  broadcast({
    t: 's',
    g: {
      phase: game.phase,
      round: game.round,
      timeLeft: +timeLeft.toFixed(1),
      finishers: game.finishers.slice(0, 5),
      goal: currentGoal
    },
    doors: DOORS.map(d => ({ id: d.id, open: +d.open.toFixed(2) })),
    traps: TRAPS.filter(tr => tr.type === 'mine').map(tr => ({ id: tr.id, armed: tr.armed })),
    missiles: projectiles.map(m => ({ id: m.id, x: +m.x.toFixed(2), y: +m.y.toFixed(2), z: +m.z.toFixed(2), ry: +m.ry.toFixed(2) })),
    players: [...players.values()].map(p => ({
      id: p.id, name: p.name, color: p.color, style: p.style,
      x: +p.x.toFixed(2), y: +p.y.toFixed(2), z: +p.z.toFixed(2), ry: +p.ry.toFixed(2),
      heldId: p.heldId, finished: p.finished,
      punching: now < p.punchT,
      stunned: now < p.stunT,
      say: now - p.sayT < 6000 ? p.say : '', sid: p.sayT,
      em: now - p.emT < 2800 ? p.em : 0, eid: p.emT
    })),
    props: [...props.values()].map(pr => ({
      id: pr.id, type: pr.type, heavy: pr.heavy,
      fuse: pr.type === 'bomb' && pr.fuseAt ? Math.max(0, (pr.fuseAt - now) / 1000) : 0,
      x: +pr.x.toFixed(2), y: +pr.y.toFixed(2), z: +pr.z.toFixed(2), ry: +pr.ry.toFixed(2),
      holderId: pr.holderId
    }))
  });
}, 50);

srv.listen(PORT, HOST, () => console.log(`Oficina Piso 5 v0.6 en http://localhost:${PORT}`));
