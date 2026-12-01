'use strict';
(() => {
  // ---------- base ----------
  const W = 480, H = 720, S = 2, TAU = Math.PI * 2;
  const C = { bg: '#0A0A12', y: '#FFD60A', g: '#39FF14', r: '#FF2D3D', b: '#2F6BFF' };
  const $ = id => document.getElementById(id);
  const cv = $('cv'), ctx = cv.getContext('2d'), stageEl = $('stage');
  cv.width = W * S; cv.height = H * S; ctx.scale(S, S);

  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const rnd = (a, b) => a + Math.random() * (b - a);
  const pick = a => a[Math.floor(Math.random() * a.length)];
  const fmt = n => Math.round(n).toLocaleString('pt-BR');

  function fit() {
    const sh = Math.min(innerHeight, innerWidth * 1.5);
    stageEl.style.height = sh + 'px';
    stageEl.style.width = sh / 1.5 + 'px';
    stageEl.style.setProperty('--u', sh / 1.5 / W + 'px');
  }
  addEventListener('resize', fit); fit();

  // ---------- dados guardados no navegador (recordes e nome) ----------
  const store = {
    read(k, d) { try { const v = localStorage.getItem(k); return v == null ? d : JSON.parse(v); } catch (e) { return d; } },
    write(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { /* sem armazenamento */ } },
    get name() { return this.read('nave.user', ''); },
    set name(v) { this.write('nave.user', v); },
    get scores() { const a = this.read('nave.scores', []); return Array.isArray(a) ? a : []; },
    add(name, score) {
      const a = this.scores;
      a.push({ name, score, date: new Date().toLocaleDateString('sv-SE') });
      a.sort((x, y) => y.score - x.score);
      this.write('nave.scores', a.slice(0, 50));
    }
  };

  // ---------- regras do jogo ----------
  const THEMES = [
    ['Órbita da Terra', 215], ['Cinturão de asteroides', 30], ['Nebulosa', 265], ['Frota inimiga', 350],
    ['Estação espacial', 195], ['Campo de minas', 0], ['Tempestade solar', 45], ['Colmeia alienígena', 140],
    ['Núcleo da frota', 300], ['Portal final', 230]
  ];
  const RUSH = [3, 5, 7, 9, 10];            // desafio final: chefões 3, 5, 7, 9 e o chefe final
  const START_LIVES = 3, MAX_LIVES = 5, FIRST_EXTRA = 25000, STEP_EXTRA = 60000;
  const getCfg = n => ({
    dur: 40 + n * 3,                          // segundos de fase antes do chefão
    rate: Math.max(0.42, 1.25 - n * 0.08),    // intervalo entre ondas
    spd: 1 + n * 0.05 + (n >= 7 ? 0.25 : 0),  // velocidade do cenário e dos inimigos
    fire: 1 + n * 0.09 + (n >= 10 ? 0.2 : 0), // cadência de tiro dos inimigos
    bs: 150 + n * 12                          // velocidade dos tiros inimigos
  });

  // ---------- estado ----------
  let mode = 'menu', run = null, snap = null, cfg = getCfg(1), uname = '';
  let P, pb = [], en = [], eb = [], parts = [], items = [], B = null;
  let itemT = 12;
  let T = 0, spawnT = 0, noHit = 0, paid = 0, stageHit = false, warn = 0, warned = false;
  let intro = 0, clearT = 0, msgT = 0, bombFx = 0, clock = 0;
  const keys = {};

  // ---------- som (sintetizado, sem arquivos) ----------
  let ac = null;
  function audio() {
    if (!ac) { try { ac = new (window.AudioContext || window.webkitAudioContext)(); } catch (e) { /* sem áudio */ } }
    if (ac && ac.state === 'suspended') ac.resume();
  }
  function beep(f, d, type = 'square', v = 0.05, to = f) {
    if (!ac) return;
    try {
      const t = ac.currentTime, o = ac.createOscillator(), g = ac.createGain();
      o.type = type;
      o.frequency.setValueAtTime(f, t);
      o.frequency.exponentialRampToValueAtTime(Math.max(20, to), t + d);
      g.gain.setValueAtTime(v, t);
      g.gain.exponentialRampToValueAtTime(0.0001, t + d);
      o.connect(g); g.connect(ac.destination); o.start(t); o.stop(t + d);
    } catch (e) { /* ignora */ }
  }
  const sfx = {
    kill() { beep(240, 0.12, 'square', 0.03, 80); },
    hurt() { beep(320, 0.4, 'sawtooth', 0.08, 50); },
    bomb() { beep(80, 0.6, 'square', 0.08, 500); },
    life() { beep(500, 0.25, 'square', 0.05, 1400); },
    boss() { beep(130, 0.6, 'sawtooth', 0.07, 55); },
    big() { beep(150, 0.7, 'sawtooth', 0.08, 30); }
  };

  // ---------- telas ----------
  function show(id) {
    for (const s of document.querySelectorAll('.screen')) s.hidden = s.id !== id;
    $('pausebtn').hidden = !!id;
  }

  function goMenu() {
    mode = 'menu'; run = null; cfg = getCfg(1);
    const best = store.scores[0];
    $('rec').textContent = best ? `${fmt(best.score)} — ${best.name}` : 'sem recorde ainda';
    $('play-btn').textContent = best ? 'Jogar novamente' : 'Jogar';
    $('name').value = store.name;
    $('name-hint').hidden = true;
    show('sc-menu');
  }

  function showRank() {
    const ol = $('rank-list'); ol.textContent = '';
    const a = store.scores.slice(0, 10);
    if (!a.length) { const li = document.createElement('li'); li.textContent = 'Nenhuma partida ainda'; li.style.listStyle = 'none'; ol.appendChild(li); }
    for (const s of a) {
      const li = document.createElement('li');
      li.textContent = `${s.name} — ${fmt(s.score)} · ${s.date}`;
      ol.appendChild(li);
    }
    mode = 'rank'; show('sc-rank');
  }

  // ---------- partida e fases ----------
  function newRun() {
    run = { n: 1, rush: 0, score: 0, lives: START_LIVES, nextLife: FIRST_EXTRA, power: 1, support: false, bombs: 1, best: (store.scores[0] || {}).score || 0 };
    beginStage();
  }
  function beginStage() {
    if (run.rush) run.n = RUSH[run.rush - 1];
    snap = { score: run.score, lives: run.lives, nextLife: run.nextLife, power: run.power, support: run.support, bombs: run.bombs };
    initStage();
  }
  // Também usada por "Reiniciar fase": volta pontos e vidas ao valor do início da fase.
  function initStage() {
    run.score = snap.score; run.lives = snap.lives; run.nextLife = snap.nextLife;
    cfg = getCfg(run.n);
    P = { x: W / 2, y: H - 100, inv: 1.5, shoot: 0, bombs: snap.bombs ?? 2, focus: false, power: snap.power ?? 1, support: snap.support ?? false, supportShoot: 0, shield: 0 };
    pb = []; en = []; eb = []; parts = []; items = []; B = null; itemT = rnd(11, 17);
    T = 0; spawnT = 1.5; noHit = 0; paid = 0; stageHit = false;
    warn = 0; warned = false; clearT = 0; msgT = 0; bombFx = 0; intro = 2.6;
    if (run.rush) { warned = true; warn = 2.4; }
    mode = 'play'; show(null);
  }

  function addScore(n) {
    run.score += n;
    while (run.score >= run.nextLife) {
      run.nextLife += STEP_EXTRA;
      if (run.lives < MAX_LIVES) { run.lives++; msgT = 2; sfx.life(); }
    }
  }
  const mult = () => Math.min(5, 1 + Math.floor(noHit / 10));

  function hurt() {
    if (mode !== 'play' || P.inv > 0) return;
    if (P.shield > 0) { P.shield = 0; P.inv = 0.65; boom(P.x, P.y, 14); beep(650, 0.18, 'triangle', 0.06, 180); return; }
    if (P.support) { P.support = false; run.support = false; }
    run.lives--; noHit = 0; paid = 0; stageHit = true; eb.length = 0;
    boom(P.x, P.y, 24); sfx.hurt();
    if (run.lives <= 0) { endRun(false); return; }
    P.inv = 2; P.x = W / 2; P.y = H - 100;
  }

  function endRun(win) {
    const prev = (store.scores[0] || {}).score || 0;
    if (run.score > 0) store.add(uname, run.score);
    $('over-title').textContent = win ? 'VITÓRIA!' : 'FIM DE JOGO';
    $('over-sub').textContent = win ? 'Desafio final concluído' : `Você chegou à fase ${run.n}`;
    $('over-score').textContent = fmt(run.score);
    $('over-rec').textContent = run.score > prev && run.score > 0 ? 'NOVO RECORDE!' : '';
    mode = 'over'; show('sc-over');
  }

  function stageClear() {
    if (run.rush) {
      if (run.rush < RUSH.length) { run.rush++; beginStage(); } else endRun(true);
      return;
    }
    const gained = run.score - snap.score;
    const bNo = stageHit ? 0 : 5000, bLife = run.lives * 1000;
    addScore(bNo + bLife);
    $('cl-title').textContent = `FASE ${run.n} CONCLUÍDA`;
    $('cl-a').textContent = fmt(gained);
    $('cl-b').textContent = '+' + fmt(bNo);
    $('cl-c').textContent = '+' + fmt(bLife);
    $('cl-d').textContent = fmt(run.score);
    $('next-btn').textContent = run.n < 10 ? 'Próxima fase' : 'Desafio final';
    mode = 'clear'; show('sc-clear');
  }

  // ---------- criação de inimigos, tiros e efeitos ----------
  const BASE = {
    s: { r: 12, hp: 1, pts: 100 },   // pequeno, em linha reta
    z: { r: 12, hp: 2, pts: 100 },   // pequeno, em zigue-zague
    m: { r: 16, hp: 6, pts: 300 },   // médio, atira na direção da nave
    g: { r: 24, hp: 18, pts: 1000 }, // grande, tiro em leque
    a: { r: 22, hp: 1e9, pts: 0 },   // asteroide: não pode ser destruído
    k: { r: 13, hp: 3, pts: 300 },   // mina: explode em anel de tiros
    p: { r: 15, hp: 4, pts: 300 }    // se divide em dois ao morrer
  };
  function mk(type, x, y, o) {
    en.push(Object.assign({ type, x, y, x0: x, vx: 0, vy: 100 * cfg.spd, t: 0, fire: rnd(0.8, 1.8), amp: 60, rot: 0, fl: 0 }, BASE[type], o));
  }
  function ebullet(x, y, ang, sp, r = 5) { eb.push({ x, y, vx: Math.cos(ang) * sp, vy: Math.sin(ang) * sp, r }); }
  const aimAng = (x, y) => Math.atan2(P.y - y, P.x - x);
  function fan(x, y, n, spread, sp) {
    const a0 = aimAng(x, y);
    for (let i = 0; i < n; i++) ebullet(x, y, a0 + (i - (n - 1) / 2) * spread, sp);
  }
  function ring(x, y, n, off, sp) { for (let i = 0; i < n; i++) ebullet(x, y, off + i * TAU / n, sp); }
  function boom(x, y, n) {
    for (let i = 0; i < n; i++) {
      const a = rnd(0, TAU), s = rnd(40, 230);
      parts.push({ x, y, vx: Math.cos(a) * s, vy: Math.sin(a) * s, l: 0, m: rnd(0.3, 0.8), s: rnd(2, 4.5), c: pick([C.y, C.r, C.b, '#fff']) });
    }
  }

  function spawner(dt) {
    spawnT -= dt;
    if (spawnT > 0) return;
    spawnT = cfg.rate * rnd(0.7, 1.3);
    const n = run.n, pool = ['s', 's', 'z'];
    if (n >= 2) pool.push('a');
    if (n >= 3) pool.push('m', 'm');
    if (n >= 4) pool.push('line');
    if (n >= 5) pool.push('g');
    if (n >= 6) pool.push('k', 'k');
    if (n >= 8) pool.push('p', 'p');
    const t = pick(pool), x = rnd(40, W - 40);
    switch (t) {
      case 'line':
        for (let i = 0; i < 5; i++) mk('s', 60 + i * 90, -30 - Math.abs(i - 2) * 28, { vy: 115 * cfg.spd });
        break;
      case 'a': mk('a', x, -40, { r: rnd(18, 32), vx: rnd(-40, 40), vy: rnd(110, 170) * cfg.spd }); break;
      case 'z': mk('z', clamp(x, 100, W - 100), -30, { amp: rnd(50, 90) }); break;
      case 'g': mk('g', clamp(x, 60, W - 60), -40, { vy: 50 }); break;
      case 'k': mk('k', x, -30, { vy: 80 * cfg.spd }); break;
      case 'p': mk('p', clamp(x, 70, W - 70), -30, { vy: 70 * cfg.spd }); break;
      default: mk(t, x, -30, { vx: t === 's' ? rnd(-25, 25) : 0 });
    }
  }

  function randomBonus(rareLife = false) {
    const pool = rareLife ? ['B','P','P','S','SUP','1UP'] : ['B','P','P','S'];
    return pick(pool);
  }
  function dropItem(x, y, type) { items.push({ x, y, type, vy: 90, t: 0, r: 13 }); }
  function kill(e) {
    addScore(e.pts * mult());
    boom(e.x, e.y, e.r > 20 ? 20 : 10); sfx.kill();
    if (Math.random() < (e.type === 'g' ? 0.16 : 0.045)) dropItem(e.x, e.y, randomBonus(true));
    if (e.type === 'k') ring(e.x, e.y, 8, rnd(0, TAU), 140);
    if (e.type === 'p') for (const d of [-1, 1]) mk('s', e.x + d * 14, e.y, { vx: d * 80, vy: 110 * cfg.spd });
  }

  // ---------- chefão ----------
  function spawnBoss() {
    const n = run.n, fin = run.rush === RUSH.length;
    B = { x: W / 2, y: -90, n, fin, style: (n - 1) % 4, r: 38 + n * 1.6, hp: fin ? 900 : 100 + 35 * n, max: 0, t: 0, entered: false,
      ph: 0, fire: 1, fire2: 0, ang: 0, ang3: 0, fl: 0, pts: (5000 + 1000 * n) * (fin ? 2 : 1) };
    B.max = B.hp;
  }
  function updateBoss(dt) {
    const b = B; b.t += dt; if (b.fl > 0) b.fl -= dt;
    if (!b.entered) {
      b.y += (130 - b.y) * Math.min(1, dt * 2.2);
      if (Math.abs(b.y - 130) < 3) { b.entered = true; b.t = 0; }
      return;
    }
    const f = b.hp / b.max, ph = f > 0.66 ? 0 : f > 0.33 ? 1 : 2;
    if (ph !== b.ph) { b.ph = ph; eb.length = 0; b.fire = 1.2; sfx.boss(); }
    const fm = cfg.fire * (b.fin ? 1.3 : 1), bs = cfg.bs * (b.fin ? 1.1 : 1);
    const amp = 95 + b.n * 5;
    if (b.style === 0) { b.x = clamp(W / 2 + Math.sin(b.t * (ph === 2 ? 1.55 : 0.85)) * amp, b.r, W - b.r); b.y = 130 + Math.sin(b.t * 0.7) * 18; }
    else if (b.style === 1) { b.x = clamp(80 + (Math.sin(b.t * 0.65) + 1) * (W - 160) / 2, b.r, W - b.r); b.y = 120 + Math.sin(b.t * 1.5) * 28; }
    else if (b.style === 2) { b.x = clamp(W / 2 + Math.sin(b.t * 1.9) * amp * 0.75, b.r, W - b.r); b.y = 120 + Math.abs(Math.sin(b.t * 0.8)) * 45; }
    else { b.x = clamp(W / 2 + Math.sin(b.t * 1.3) * amp, b.r, W - b.r); b.y = 112 + Math.sin(b.t * 2.3) * 35; }
    b.fire -= dt;
    if (ph === 0) {
      if (b.fire <= 0) { b.fire = (b.style === 1 ? 0.95 : 1.2) / fm;
        if (b.style === 0) fan(b.x, b.y + 20, 3 + (b.n >= 4 ? 2 : 0) + (b.n >= 8 ? 2 : 0), 0.22, bs);
        else if (b.style === 1) { fan(b.x - 24, b.y, 3, 0.3, bs); fan(b.x + 24, b.y, 3, 0.3, bs); }
        else if (b.style === 2) ring(b.x, b.y, 8, b.ang += 0.12, bs * 0.75);
        else { b.ang += 0.25; ebullet(b.x, b.y, b.ang, bs); ebullet(b.x, b.y, b.ang + Math.PI, bs); }
      }
    } else if (ph === 1) {
      if (b.fire <= 0) {
        b.fire = 1.4 / fm; b.ang += 0.2;
        if (b.style === 0 || b.style === 2) ring(b.x, b.y, 10 + b.n, b.ang, bs * 0.85);
        else if (b.style === 1) { fan(b.x, b.y + 20, 7, 0.24, bs); ring(b.x, b.y, 6, b.ang, bs * 0.65); }
        else { fan(b.x, b.y + 20, 5, 0.45, bs); ring(b.x, b.y, 8, b.ang, bs * 0.7); }
      }
    } else {
      b.fire2 -= dt;
      if (b.fire2 <= 0) { b.fire2 = 0.11 / (fm * 0.9); b.ang3 += 0.38; ebullet(b.x, b.y, b.ang3, bs * 0.9); ebullet(b.x, b.y, b.ang3 + Math.PI, bs * 0.9); }
      if (b.fire <= 0) { b.fire = 1.7 / fm; fan(b.x, b.y + 20, 5, 0.18, bs); }
    }
  }
  function bossDown() {
    addScore(B.pts);
    boom(B.x, B.y, 90); sfx.big();
    for (const e of en) if (e.type !== 'a') boom(e.x, e.y, 8);
    en = []; eb.length = 0; B = null; clearT = 2.4;
  }

  // ---------- bomba ----------
  function bomb() {
    if (mode !== 'play' || P.bombs <= 0 || bombFx > 0) return;
    P.bombs--; run.bombs = P.bombs; bombFx = 0.6; P.inv = Math.max(P.inv, 1.2); eb.length = 0; sfx.bomb();
    for (const e of en) if (e.type !== 'a') e.hp -= 30;
    if (B && B.entered) { B.hp -= 35; B.fl = 0.15; }
  }

  // ---------- atualização por quadro ----------
  const stars = Array.from({ length: 90 }, () => ({ x: rnd(0, W), y: rnd(0, H), z: Math.random() }));
  const nebs = Array.from({ length: 4 }, () => ({ x: rnd(0, W), y: rnd(0, H), r: rnd(120, 220) }));
  function bgUpdate(dt, spd) {
    for (const s of stars) { s.y += (25 + s.z * 130) * spd * dt; if (s.y > H) { s.y = -2; s.x = rnd(0, W); } }
    for (const n of nebs) { n.y += 14 * spd * dt; if (n.y - n.r > H) { n.y = -n.r; n.x = rnd(0, W); } }
  }

  function update(dt) {
    clock += dt;
    bgUpdate(dt, cfg.spd);
    if (intro > 0) intro -= dt;
    if (msgT > 0) msgT -= dt;
    if (bombFx > 0) bombFx -= dt;

    // nave
    P.focus = !!keys.KeyC;
    if (P.shield > 0) P.shield = Math.max(0, P.shield - dt);
    const sp = P.focus ? 125 : 290;
    let dx = (keys.ArrowRight ? 1 : 0) - (keys.ArrowLeft ? 1 : 0), dy = (keys.ArrowDown ? 1 : 0) - (keys.ArrowUp ? 1 : 0);
    if (dx && dy) { dx *= 0.7071; dy *= 0.7071; }
    P.x = clamp(P.x + dx * sp * dt, 16, W - 16);
    P.y = clamp(P.y + dy * sp * dt, 90, H - 34);
    if (P.inv > 0) P.inv -= dt;
    P.shoot -= dt;
    if (keys.KeyZ && P.shoot <= 0) {
      P.shoot = Math.max(0.075, 0.12 - (P.power - 1) * 0.012);
      if (P.power === 1) pb.push({ x: P.x - 9, y: P.y - 14 }, { x: P.x + 9, y: P.y - 14 });
      else if (P.power === 2) pb.push({ x: P.x, y: P.y - 20 }, { x: P.x - 15, y: P.y - 14 }, { x: P.x + 15, y: P.y - 14 });
      else { pb.push({ x: P.x, y: P.y - 20 }, { x: P.x - 12, y: P.y - 14 }, { x: P.x + 12, y: P.y - 14 }, { x: P.x - 24, y: P.y - 8, vx: -65 }, { x: P.x + 24, y: P.y - 8, vx: 65 }); }
    }
    itemT -= dt; if (itemT <= 0 && !B) { itemT = rnd(24, 34); if (Math.random() < 0.38) dropItem(rnd(28, W - 28), -20, randomBonus(false)); }

    P.supportShoot -= dt;
    if (P.support && keys.KeyZ && P.supportShoot <= 0) { P.supportShoot = 0.30; pb.push({ x: P.x - 34, y: P.y - 12 }); }

    // linha do tempo da fase
    if (clearT > 0) {
      clearT -= dt;
      if (clearT <= 0) { stageClear(); return; }
    } else {
      if (!B && warn <= 0 && !warned) { T += dt; if (T >= cfg.dur) { warned = true; warn = 2.4; sfx.boss(); } }
      if (warn > 0) { warn -= dt; if (warn <= 0) spawnBoss(); }
      else if (!B && !warned) spawner(dt);
    }

    // pontos por tempo sem sofrer dano: 10 por segundo
    noHit += dt;
    while (noHit >= paid + 1) { paid++; addScore(10); }

    // inimigos
    for (const e of en) {
      e.t += dt; if (e.fl > 0) e.fl -= dt;
      switch (e.type) {
        case 's': e.y += e.vy * dt; e.x += e.vx * dt; break;
        case 'z': e.y += e.vy * dt; e.x = e.x0 + Math.sin(e.t * 2.2) * e.amp; break;
        case 'm':
          if (e.t < 1.2) e.y += 130 * dt; else if (e.t > 8) e.y += 140 * dt; else e.x = clamp(e.x + Math.sin(e.t * 1.3) * 40 * dt, 20, W - 20);
          e.fire -= dt;
          if (e.fire <= 0 && e.t > 1 && e.t < 8) { e.fire = 1.7 / cfg.fire; ebullet(e.x, e.y, aimAng(e.x, e.y), cfg.bs); }
          break;
        case 'g':
          e.y += e.vy * dt; e.fire -= dt;
          if (e.fire <= 0 && e.y > 0 && e.y < H * 0.75) { e.fire = 2 / cfg.fire; fan(e.x, e.y, 5, 0.35, cfg.bs * 0.9); }
          break;
        case 'a': e.y += e.vy * dt; e.x += e.vx * dt; e.rot += dt; break;
        case 'k': e.y += e.vy * dt; break;
        case 'p': e.y += e.vy * dt; e.x = e.x0 + Math.sin(e.t * 1.5) * 40; break;
      }
      if (e.y > H + 60 || e.x < -80 || e.x > W + 80) e.gone = true;
    }
    if (B) updateBoss(dt);

    // tiros inimigos
    for (const b of eb) { b.x += b.vx * dt; b.y += b.vy * dt; }
    eb = eb.filter(b => b.x > -20 && b.x < W + 20 && b.y > -20 && b.y < H + 20);

    // tiros da nave contra inimigos e chefão
    for (const b of pb) {
      b.y -= 640 * dt; if (b.vx) b.x += b.vx * dt;
      if (b.y < -20) { b.d = 1; continue; }
      for (const e of en) {
        if (e.hp <= 0 || e.gone) continue;
        const ex = b.x - e.x, ey = b.y - e.y, rr = e.r + 3;
        if (ex * ex + ey * ey < rr * rr) { b.d = 1; if (e.type !== 'a') { e.hp--; e.fl = 0.08; } break; }
      }
      if (!b.d && B) {
        const ex = b.x - B.x, ey = b.y - B.y, rr = B.r + 3;
        if (ex * ex + ey * ey < rr * rr) { b.d = 1; if (B.entered) { B.hp--; B.fl = 0.06; } }
      }
    }
    pb = pb.filter(b => !b.d);

    // bônus coletáveis: bomba, poder, escudo, nave auxiliar e vida extra
    for (const it of items) { it.y += it.vy * dt; it.t += dt; it.x += Math.sin(it.t * 2.4) * 18 * dt; }
    for (const it of items) {
      const ix = P.x - it.x, iy = P.y - it.y;
      if (ix * ix + iy * iy < 28 * 28) {
        if (it.type === 'B') { P.bombs = Math.min(5, P.bombs + 1); run.bombs = P.bombs; }
        else if (it.type === 'P') { P.power = Math.min(3, P.power + 1); run.power = P.power; }
        else if (it.type === 'S') P.shield = 8;
        else if (it.type === 'SUP') { P.support = true; run.support = true; }
        else if (it.type === '1UP') { if (run.lives < MAX_LIVES) run.lives++; else addScore(5000); sfx.life(); }
        it.gone = true; msgT = 1.3; beep(620, 0.12, 'triangle', 0.04, 900);
      }
    }
    items = items.filter(it => !it.gone && it.y < H + 30);

    // dano na nave
    for (const e of en) {
      if (e.hp <= 0 || e.gone) continue;
      const ex = P.x - e.x, ey = P.y - e.y, rr = e.r + 5;
      if (ex * ex + ey * ey < rr * rr) { hurt(); break; }
    }
    for (const b of eb) {
      const ex = P.x - b.x, ey = P.y - b.y, rr = b.r + 4;
      if (ex * ex + ey * ey < rr * rr) { b.d = 1; hurt(); }
    }
    if (B && B.entered) {
      const ex = P.x - B.x, ey = P.y - B.y, rr = B.r * 0.75 + 4;
      if (ex * ex + ey * ey < rr * rr) hurt();
    }
    if (mode !== 'play') return;

    // mortes
    for (const e of en) if (e.hp <= 0 && !e.dead && e.type !== 'a') { e.dead = 1; kill(e); }
    en = en.filter(e => !e.dead && !e.gone);
    if (B && B.hp <= 0) bossDown();

    for (const p of parts) { p.x += p.vx * dt; p.y += p.vy * dt; p.l += dt; }
    parts = parts.filter(p => p.l < p.m);
  }

  // ---------- desenho ----------
  function poly(x, y, r, n, rot, fill, stroke, lw) {
    ctx.beginPath();
    for (let i = 0; i < n; i++) {
      const a = rot + i * TAU / n, px = x + Math.cos(a) * r, py = y + Math.sin(a) * r;
      i ? ctx.lineTo(px, py) : ctx.moveTo(px, py);
    }
    ctx.closePath();
    if (fill) { ctx.fillStyle = fill; ctx.fill(); }
    if (stroke) { ctx.lineWidth = lw || 2; ctx.strokeStyle = stroke; ctx.stroke(); }
  }
  function circle(x, y, r, fill) { ctx.beginPath(); ctx.arc(x, y, r, 0, TAU); ctx.fillStyle = fill; ctx.fill(); }

  function drawBg() {
    const h = run ? THEMES[run.n - 1][1] : 225;
    const g = ctx.createLinearGradient(0, 0, 0, H);
    g.addColorStop(0, `hsl(${h} 70% 9%)`); g.addColorStop(1, C.bg);
    ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
    for (const n of nebs) {
      const rg = ctx.createRadialGradient(n.x, n.y, 0, n.x, n.y, n.r);
      rg.addColorStop(0, `hsla(${h},85%,45%,.16)`); rg.addColorStop(1, `hsla(${h},85%,45%,0)`);
      ctx.fillStyle = rg; ctx.fillRect(n.x - n.r, n.y - n.r, n.r * 2, n.r * 2);
    }
    for (const s of stars) {
      ctx.globalAlpha = 0.25 + s.z * 0.65; ctx.fillStyle = s.z > 0.8 ? C.y : '#cfd8ff';
      ctx.fillRect(s.x, s.y, 1 + s.z * 1.5, 1 + s.z * 2.5);
    }
    ctx.globalAlpha = 1;
  }

  function drawShip(x, y, s, flame) {
    ctx.save(); ctx.translate(x, y); ctx.scale(s, s);
    ctx.fillStyle = C.g; ctx.beginPath();
    ctx.moveTo(0, -20); ctx.lineTo(14, 14); ctx.lineTo(5, 8); ctx.lineTo(0, 14); ctx.lineTo(-5, 8); ctx.lineTo(-14, 14); ctx.closePath(); ctx.fill();
    circle(0, -3, 3.2, C.y);
    if (flame) { ctx.fillStyle = C.b; ctx.beginPath(); ctx.moveTo(-4, 12); ctx.lineTo(0, 20 + Math.random() * 7); ctx.lineTo(4, 12); ctx.fill(); }
    ctx.restore();
  }

  function drawEnemy(e) {
    const f = e.fl > 0 ? '#fff' : C.r;
    switch (e.type) {
      case 's': poly(e.x, e.y, e.r, 3, Math.PI / 2, f, C.b, 2); break;
      case 'z': poly(e.x, e.y, e.r, 4, 0, f, C.b, 2); break;
      case 'm': poly(e.x, e.y, e.r, 6, 0, f, C.b, 2); poly(e.x, e.y, e.r * 0.4, 6, 0, C.b); break;
      case 'g': poly(e.x, e.y, e.r, 8, Math.PI / 8, f, C.b, 3); poly(e.x, e.y, e.r * 0.5, 8, 0, C.bg, C.y, 2); break;
      case 'a': poly(e.x, e.y, e.r, 7, e.rot, '#1a2650', C.b, 3); break;
      case 'k': poly(e.x, e.y, e.r, 10, e.t * 2, f, C.y, 2); circle(e.x, e.y, 3, Math.floor(e.t * 6) % 2 ? C.y : C.bg); break;
      case 'p': circle(e.x - 6, e.y, e.r * 0.7, f); circle(e.x + 6, e.y, e.r * 0.7, C.b); break;
    }
  }

  function drawBoss() {
    const b = B, f = b.fl > 0 ? '#fff' : C.r;
    if (b.style === 0) { poly(b.x, b.y, b.r, 6, b.t * 0.3, f, C.b, 4); poly(b.x, b.y, b.r * 0.62, 6, -b.t * 0.5, C.bg, C.b, 3); circle(b.x, b.y, b.r * 0.28 + Math.sin(b.t * 4) * 2, C.y); }
    else if (b.style === 1) { ctx.fillStyle = f; ctx.strokeStyle = C.b; ctx.lineWidth = 4; ctx.beginPath(); ctx.moveTo(b.x, b.y - b.r * 0.6); ctx.lineTo(b.x + b.r * 1.6, b.y); ctx.lineTo(b.x + b.r, b.y + b.r * 0.65); ctx.lineTo(b.x - b.r, b.y + b.r * 0.65); ctx.lineTo(b.x - b.r * 1.6, b.y); ctx.closePath(); ctx.fill(); ctx.stroke(); circle(b.x, b.y, b.r * 0.35, C.y); }
    else if (b.style === 2) { poly(b.x, b.y, b.r, 10, b.t * 0.2, f, C.b, 4); for (let i=0;i<4;i++) circle(b.x + Math.cos(i*TAU/4+b.t)*b.r*0.7, b.y + Math.sin(i*TAU/4+b.t)*b.r*0.7, 7, C.y); circle(b.x,b.y,b.r*0.25,C.bg); }
    else { poly(b.x, b.y, b.r, 8, b.t * 0.4, f, C.b, 4); poly(b.x,b.y,b.r*0.72,4,-b.t,C.bg,C.y,3); circle(b.x,b.y,b.r*0.24,C.y); circle(b.x-b.r*0.9,b.y,11,C.b); circle(b.x+b.r*0.9,b.y,11,C.b); }
  }

  function text(s, x, y, size, color, align) {
    ctx.font = `bold ${size}px ui-monospace,Consolas,monospace`;
    ctx.fillStyle = color; ctx.textAlign = align || 'left'; ctx.fillText(s, x, y);
  }

  function drawHud() {
    text('PONTOS', 12, 16, 10, '#8fa4ff');
    text(fmt(run.score), 12, 38, 22, C.y);
    const m = mult();
    if (m > 1) text('x' + m, 12, 58, 16, C.g);
    const best = Math.max(run.best, run.score);
    text('RECORDE', W - 52, 16, 10, '#8fa4ff', 'right');
    text(fmt(best), W - 52, 38, 18, '#e8ecff', 'right');
    text(run.rush ? 'DESAFIO FINAL' : `FASE ${run.n}`, W / 2, 16, 11, '#8fa4ff', 'center');
    for (let i = 0; i < run.lives; i++) drawShip(18 + i * 24, H - 20, 0.6, false);
    text(`POWER ${P.power}${P.support ? '  +SUP' : ''}${P.shield > 0 ? '  SHIELD' : ''}`, W / 2, H - 30, 10, '#8fa4ff', 'center');
    text('BOMBAS', W - 12, H - 30, 10, '#8fa4ff', 'right');
    for (let i = 0; i < P.bombs; i++) { circle(W - 18 - i * 22, H - 16, 7, C.y); text('X', W - 18 - i * 22, H - 12, 10, C.bg, 'center'); }
    if (B && B.entered) {
      const w = 340, x = (W - w) / 2, y = 62;
      ctx.fillStyle = '#05050a'; ctx.fillRect(x - 2, y - 2, w + 4, 12);
      ctx.fillStyle = C.r; ctx.fillRect(x, y, w * clamp(B.hp / B.max, 0, 1), 8);
      ctx.strokeStyle = C.b; ctx.lineWidth = 2; ctx.strokeRect(x - 2, y - 2, w + 4, 12);
    }
    if (intro > 0 && !warn) {
      ctx.globalAlpha = Math.min(1, intro);
      if (run.rush) { text('DESAFIO FINAL', W / 2, H * 0.36, 36, C.y, 'center'); text(`Chefão ${run.rush} de ${RUSH.length}`, W / 2, H * 0.36 + 30, 18, '#8fa4ff', 'center'); }
      else { text(`FASE ${run.n}`, W / 2, H * 0.36, 42, C.y, 'center'); text(THEMES[run.n - 1][0], W / 2, H * 0.36 + 30, 18, '#8fa4ff', 'center'); }
      ctx.globalAlpha = 1;
    }
    if (warn > 0 && Math.floor(warn * 4) % 2) { text('ALERTA', W / 2, H * 0.36, 46, C.r, 'center'); text('CHEFÃO SE APROXIMANDO', W / 2, H * 0.36 + 28, 16, C.y, 'center'); }
    if (msgT > 0) text('VIDA EXTRA!', W / 2, H * 0.5, 28, C.g, 'center');
  }

  function render() {
    drawBg();
    if (!run || !P) return;
    for (const it of items) {
      const col = it.type === 'B' ? C.y : it.type === 'P' ? C.g : it.type === 'S' ? C.b : it.type === 'SUP' ? '#ff8cff' : '#fff';
      circle(it.x, it.y, 14 + Math.sin(it.t * 6) * 2, col); circle(it.x, it.y, 10, C.bg);
      text(it.type === 'SUP' ? 'O' : it.type, it.x, it.y + 5, it.type === '1UP' ? 9 : 14, col, 'center');
    }
    for (const e of en) drawEnemy(e);
    if (B) drawBoss();
    ctx.fillStyle = C.y;
    for (const b of pb) ctx.fillRect(b.x - 1.5, b.y - 8, 3, 14);
    for (const b of eb) { circle(b.x, b.y, b.r, C.r); circle(b.x, b.y, b.r * 0.45, '#ffc2c7'); }
    if (!(P.inv > 0 && Math.floor(P.inv * 14) % 2)) {
      drawShip(P.x, P.y, 1, true);
      if (P.support) { drawShip(P.x - 34, P.y + 8, 0.58, true); }
      if (P.shield > 0) { ctx.strokeStyle = 'rgba(47,107,255,.85)'; ctx.lineWidth = 3; ctx.beginPath(); ctx.arc(P.x, P.y, 27, 0, TAU); ctx.stroke(); }
      if (P.focus) { ctx.lineWidth = 1.5; ctx.strokeStyle = C.y; ctx.beginPath(); ctx.arc(P.x, P.y, 10, 0, TAU); ctx.stroke(); circle(P.x, P.y, 3, C.r); }
    }
    for (const p of parts) { ctx.globalAlpha = 1 - p.l / p.m; ctx.fillStyle = p.c; ctx.fillRect(p.x, p.y, p.s, p.s); }
    ctx.globalAlpha = 1;
    if (bombFx > 0) {
      ctx.globalAlpha = bombFx / 0.6; ctx.lineWidth = 6; ctx.strokeStyle = C.b;
      ctx.beginPath(); ctx.arc(P.x, P.y, (0.6 - bombFx) / 0.6 * W * 1.3, 0, TAU); ctx.stroke(); ctx.globalAlpha = 1;
    }
    drawHud();
  }

  // ---------- controles ----------
  function pause() { if (mode === 'play') { mode = 'pause'; show('sc-pause'); } }
  function resume() { if (mode === 'pause') { mode = 'play'; show(null); } }

  const acts = {
    play() {
      const v = $('name').value.trim().slice(0, 12);
      if (!v) { $('name-hint').hidden = false; $('name').focus(); return; }
      uname = v; store.name = v; newRun();
    },
    again() { newRun(); },
    rank() { showRank(); },
    menu() { goMenu(); },
    pause, resume,
    restart() { if (mode === 'pause') initStage(); },
    next() {
      if (mode !== 'clear') return;
      if (run.n < 10) run.n++; else run.rush = 1;
      beginStage();
    },
    quit() { if (run && run.score > 0) store.add(uname, run.score); goMenu(); }
  };

  document.addEventListener('click', e => {
    const b = e.target.closest('[data-act]');
    if (!b) return;
    audio();
    acts[b.dataset.act]();
    b.blur();
  });

  addEventListener('keydown', e => {
    audio();
    if (e.target.tagName === 'INPUT') { if (e.code === 'Enter') acts.play(); return; }
    if (e.code.startsWith('Arrow') || e.code === 'Space') e.preventDefault();
    keys[e.code] = true;
    if (e.repeat) return;
    if (e.code === 'KeyP' || e.code === 'Escape') { mode === 'play' ? pause() : resume(); }
    else if (e.code === 'KeyX') bomb();
    else if (e.code === 'Enter') {
      if (mode === 'menu') acts.play(); else if (mode === 'over') acts.again();
      else if (mode === 'clear') acts.next(); else if (mode === 'pause') resume();
    }
  });
  addEventListener('keyup', e => { keys[e.code] = false; });
  addEventListener('blur', () => { for (const k in keys) keys[k] = false; pause(); });

  // ---------- laço principal ----------
  let last = performance.now();
  function frame(t) {
    const dt = Math.min(0.033, (t - last) / 1000); last = t;
    if (mode === 'play') update(dt); else if (!run) bgUpdate(dt, 1);
    render();
    requestAnimationFrame(frame);
  }

  goMenu();
  requestAnimationFrame(frame);

  // ---------- PWA ----------
  if ('serviceWorker' in navigator) {
    addEventListener('load', () => navigator.serviceWorker.register('sw.js').catch(() => {}));
  }
})();
