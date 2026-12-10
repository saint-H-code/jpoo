'use strict';
// ===== 설정값 (밸런스 조정은 여기서) =====
const C = {
  W: 800, H: 400, G: 340, PXM: 50,            // 캔버스, 지면 y, 1m당 픽셀
  GRAV: 2200, JV: -720, HOLD: 0.28, HOLDG: 0.4, CUTG: 2.2, // 가변 점프
  GAP: [[.9, .7], [.8, .6], [.7, .5], [.62, .4], [.55, .3]], // 패턴 사이 간격(초) = 최소 + 랜덤(0~값): 스테이지가 올라갈수록 촘촘 (장애물 밀도 증가)
  V0: 300, VM: .5,                             // 속도: 기본, 스테이지당 +0.5배 (1→1.5→2.0→2.5→3.0, 5스테이지 이후 고정)
  MAXST: 3, PM: 1, COIN: 5, POT: 10,           // 상태이상 최대, 거리점수, 코인점수, 물약 보너스
  STAGES: [   // goal: 목표 거리(m). 5스테이지는 goal 지점에서 변기가 등장
    { goal: 200, bg: ['#9fdcff', '#e6f7ff'], gnd: '#8bc56a', cloud: '#ffffff' },
    { goal: 300, bg: ['#ffb978', '#ffeccf'], gnd: '#b8944f', cloud: '#fff3e0' },
    { goal: 400, bg: ['#4a3a78', '#b0607e'], gnd: '#3a2d52', cloud: '#c9a0c0', dark: 1 },
    { goal: 500, bg: ['#0c0c26', '#26264f'], gnd: '#12122a', cloud: '#3c3c6e', dark: 1 },
    { goal: 600, bg: ['#fff', '#fff'], gnd: '#fff', cloud: '#fff', glitch: 1 }
  ]};
// 스테이지별 패턴 풀과 패턴 사이 간격. 뒤로 갈수록 장애물 조합과 밀도가 증가한다.
// 1~2단계는 기존 시간 간격을 유지하고, 3단계부터만 픽셀 간격으로 조금 더 촘촘하게 한다.
const STAGE_BALANCE = [
  { pool: [0, 1, 2, 3, 4], gapTime: [.9, .7] },
  { pool: [0, 1, 2, 3, 4, 5, 6, 7], gapTime: [.8, .6] },
  // 3단계부터는 연속 장애물 패턴(막대→점프 등)을 제외하고 회복 간격을 넉넉히 둔다.
  { pool: [0, 1, 2, 3, 4, 5, 6, 7, 9, 10], gapPx: [220, 120], recoveryPx: 80 },
  { pool: [0, 1, 2, 3, 4, 5, 6, 7, 9, 10], gapPx: [240, 130], recoveryPx: 100 },
  { pool: [0, 1, 2, 3, 4, 5, 6, 7, 9, 10], gapPx: [260, 140], recoveryPx: 120 }
];
// ===== 교체용 에셋 경로 (파일이 없으면 자동으로 임시 그래픽/무음 처리) =====
const A = {
  frames: 5,   // player_run.png 가로 프레임 수
  img: { toilet: 'assets/images/toilet.png', player: 'assets/images/player_run.png', coin: 'assets/images/coin.png', poison: 'assets/images/poison.png', potion: 'assets/images/potion.png' },
  snd: { bgm: 'assets/sounds/bgm.mp3', jump: 'assets/sounds/jump.mp3', item: 'assets/sounds/item.mp3', over: 'assets/sounds/gameover.mp3', poison: 'assets/sounds/poison.mp3', potion: 'assets/sounds/potion.mp3', bgm5: 'assets/sounds/bgm5.mp3', clear: 'assets/sounds/clear.mp3' }
};
const EM = { coin: '🪙', poison: '💩', potion: '🧪', toilet: '🚽' };
const OB = { low: { w: 30, h: 45, c: '#3a9d4a' }, tall: { w: 34, h: 75, c: '#7a5230' }, bar: { w: 60, h: 1600, hang: 32, c: '#8a4fd0' } };
// 공중 새 3단계 (높이 = 새 윗면이 지면에서 떨어진 px)
// 1: 기존 높이(숙이기/점프로 회피) / 3: 풀 점프 최고점보다 2px 낮게 / 2: 1과 3의 중간값
function calcJumpMax() { // 점프 버튼을 끝까지 누른 최고 높이를 물리 설정에서 계산
  let y = 0, vy = C.JV, hold = 0, top = 0; const d = 1 / 120;
  do { let g = C.GRAV; if (vy < 0 && hold < C.HOLD) { g *= C.HOLDG; hold += d; } vy += g * d; y += vy * d; top = Math.min(top, y); } while (y < 0);
  return -top;
}
const JMAX = calcJumpMax(), BT = [64, 0, JMAX - 2]; BT[1] = (BT[0] + BT[2]) / 2;
BT.forEach((t, i) => OB['bird' + (i + 1)] = { w: 44, h: 28, hang: t - 28, c: ['#d04a4a', '#c04ab0', '#4a6ad0'][i] });
// 장애물 패턴: t = 초 단위 간격(속도에 비례해 배치되어 항상 회피 가능), h = 지면 위 높이
// 코인-코인-코인-상태이상 줄: 3스테이지부터는 alt(코인-상태이상-코인-코인)로 교체
const ROW = [{ t: 0, k: 'coin', h: 20, dx: 0 }, { t: .12, k: 'coin', h: 20, dx: 38 }, { t: .24, k: 'coin', h: 20, dx: 76 }, { t: .4, k: 'poison', h: 20, dx: 114 }];
// alt는 간격을 px 고정(38px)으로 좁혀 상태이상 아이템 옆 코인을 먹기 어렵게 함 (속도가 빨라져도 좁게 유지)
ROW.alt = [{ t: 0, k: 'coin', h: 20 }, { t: 0, k: 'poison', h: 20, dx: 38 }, { t: 0, k: 'coin', h: 20, dx: 76 }, { t: 0, k: 'coin', h: 20, dx: 114 }];
const PCO = [{ t: 0, k: 'poison', h: 20 }, { t: -.1, k: 'coin', h: 85, dx: -40 }, { t: .1, k: 'coin', h: 85, dx: 40 }];
PCO.alt = [{ t: 0, k: 'poison', h: 20 }, { t: 0, k: 'coin', h: 85, dx: -40 }, { t: 0, k: 'coin', h: 85, dx: 40 }];
// bird2/bird3는 점프하면 맞는 새 → 앞뒤 장애물과 1초 이상 간격
const P = [
  [{ t: 0, k: 'low' }],
  [{ t: 0, k: 'tall' }],
  [{ t: 0, k: 'bar' }, { t: .05, k: 'coin', h: 15, dx: 24 }, { t: .17, k: 'coin', h: 15, dx: 68 }],
  [{ t: 0, k: 'bird1' }],
  ROW,
  [{ t: 0, k: 'bird2' }],
  [{ t: -.12, k: 'coin', h: 70, dx: -44 }, { t: 0, k: 'low' }, { t: 0, k: 'coin', h: 105 }, { t: .12, k: 'coin', h: 70, dx: 44 }],
  PCO,
  [{ t: 0, k: 'low' }, { t: .15, k: 'low' }],
  [{ t: 0, k: 'bird1' }, { t: 0, k: 'coin', h: 115 }],
  [{ t: 0, k: 'bird3' }, { t: 0, k: 'coin', h: BT[2] + 4, dx: 0 }], // 3단계부터 높은 보라색 새 바로 위에 코인
  [{ t: 0, k: 'low' }, { t: .9, k: 'bar' }],
  [{ t: 0, k: 'bar' }, { t: .9, k: 'low' }, { t: .9, k: 'coin', h: 110 }],
  [{ t: 0, k: 'bird1' }, { t: 1.1, k: 'low' }],
  [{ t: 0, k: 'bird2' }, { t: 1.2, k: 'bar' }],
  [{ t: 0, k: 'tall' }, { t: .95, k: 'bar' }, { t: 1.9, k: 'low' }],
  [{ t: 0, k: 'poison', h: 20 }, { t: .95, k: 'bar' }, { t: 1.0, k: 'coin', h: 15 }, { t: 1.9, k: 'tall' }],
  [{ t: 0, k: 'bird1' }, { t: 1.0, k: 'tall' }, { t: 2.2, k: 'bird2' }]
];

const cv = document.getElementById('c'), ctx = cv.getContext('2d'), saveBtn = document.getElementById('save');
let clouds = [];
const IM = {}; for (const k in A.img) { const i = new Image(); i.onload = () => i.ok = 1; i.src = A.img[k]; IM[k] = i; }
const SN = {}; for (const k in A.snd) { const a = new Audio(A.snd[k]); a.preload = 'auto'; a.onerror = () => a.bad = 1; SN[k] = a; }
const mute = { bgm: false, sfx: false };
try { Object.assign(mute, JSON.parse(localStorage.getItem('jupeol_mute') || '{}')); } catch (e) {}
function applyMute() {
  ['bgm', 'bgm5'].forEach(k => { if (SN[k]) SN[k].muted = mute.bgm; });
  try { localStorage.setItem('jupeol_mute', JSON.stringify(mute)); } catch (e) {}
  document.getElementById('mBgm').textContent = (mute.bgm ? '🔇' : '🎵') + ' BGM';
  document.getElementById('mSfx').textContent = (mute.sfx ? '🔇' : '🔊') + ' 효과음';
}
function bgmRate(stage = S ? S.stage : 0) {
  // 게임 속도와 분리한 BGM 배속: 1.0 → 1.2 → 1.4 → 1.8
  return [1, 1.2, 1.4, 1.8][Math.min(stage, 3)];
}
function play(k) { const a = SN[k]; if (!a || a.bad || (!k.startsWith('bgm') && mute.sfx)) return; try {
    if (k.startsWith('bgm')) { a.loop = true; a.volume = .4; a.playbackRate = bgmRate(); a.play().catch(() => {}); }
    else { a.currentTime = 0; a.play().catch(() => {}); }
  } catch (e) {}
}
function stopJingles() { ['over', 'clear'].forEach(k => { try { SN[k].pause(); SN[k].currentTime = 0; } catch (e) {} }); } // 재시작 시 게임오버/클리어 소리 정지
function stopBgm() { ['bgm', 'bgm5'].forEach(k => { try { SN[k].pause(); SN[k].currentTime = 0; } catch (e) {} }); }
function updateBgmRate() {
  const k = S.stage >= 4 ? 'bgm5' : 'bgm';
  if (SN[k]) SN[k].playbackRate = bgmRate(S.stage);
}

let best = { score: 0, dist: 0, stage: 1 };
try { Object.assign(best, JSON.parse(localStorage.getItem('jupeol_best') || '{}')); } catch (e) {}
function saveBest() {
  const sc = score(), d = Math.floor(S.dist);
  best.score = Math.max(best.score, sc); best.dist = Math.max(best.dist, d); best.stage = Math.max(best.stage, S.stage + 1);
  try { localStorage.setItem('jupeol_best', JSON.stringify(best)); } catch (e) {}
}

// ===== 입력 (키보드/마우스/터치 통합, 누름·해제 구분) =====
const dn = { kj: false, kd: false, ptr: new Map() };
let jumpBuf = 0;
const jumpHeld = () => dn.kj || [...dn.ptr.values()].includes('j');
const duckHeld = () => dn.kd || [...dn.ptr.values()].includes('d');
function press() {
  jumpBuf = .1;
  if (S.st === 'ready') { S.st = 'play'; play('bgm'); }
  else if ((S.st === 'over' || S.st === 'clear') && performance.now() - S.endAt > 500) { reset(); S.st = 'play'; play('bgm'); }
}
addEventListener('keydown', e => {
  if (['ArrowUp', 'ArrowDown', 'Space'].includes(e.code)) e.preventDefault();
  if (e.code === 'ArrowDown') { dn.kd = true; if (S.st !== 'play') press(); }
  if ((e.code === 'ArrowUp' || e.code === 'Space') && !e.repeat) { dn.kj = true; press(); }
});
addEventListener('keyup', e => {
  if (e.code === 'ArrowDown') dn.kd = false;
  if (e.code === 'ArrowUp' || e.code === 'Space') dn.kj = false;
});
cv.addEventListener('pointerdown', e => {
  e.preventDefault(); try { cv.setPointerCapture(e.pointerId); } catch (x) {}
  const r = cv.getBoundingClientRect();
  const j = e.pointerType === 'mouse' || (e.clientX - r.left) > r.width / 2;
  dn.ptr.set(e.pointerId, j ? 'j' : 'd');
  if (j || S.st !== 'play') press();
});
['pointerup', 'pointercancel'].forEach(t => addEventListener(t, e => dn.ptr.delete(e.pointerId)));

// ===== 게임 상태 =====
let S, pl;
const score = () => Math.floor(S.dist) * C.PM + S.bonus;
function reset() {
  S = { st: 'ready', dist: 0, sd: 0, stage: 0, bonus: 0, status: 0, speed: C.V0, ents: [], pops: [], next: 400, pend: 0, th: [], banner: 0, flash: 0, off: 0, t: 0, endAt: 0, obstacleWindow: [] };
  pl = { y: C.G, vy: 0, hold: 0, ground: true, duck: false };
  showSave(false); stopJingles(); newStage();
}
function newStage() {
  const g = C.STAGES[S.stage].goal, n = S.stage >= 2 ? 5 : 1;
  S.th = []; for (let i = 0; i < n; i++) S.th.push(g * (.2 + .6 * Math.random()));
  S.th.sort((a, b) => a - b); S.sd = 0;
  S.obstacleWindow = [];
  // 3단계부터는 스테이지당 5개. 각 물약의 높이와 가로 위치를 따로 정한다.
  const spots = [{ h: 20, dx: 0 }, { h: 55, dx: 34 }, { h: 90, dx: 68 }, { h: 125, dx: 40 }];
  S.potionSpots = Array.from({ length: n }, () => S.stage >= 2 ? spots[Math.floor(Math.random() * spots.length)] : { h: 40, dx: 0 });
}
function mk(k, x, h) {
  const o = OB[k];
  if (o) return { k, x, y: C.G - (o.hang || 0) - o.h, w: o.w, h: o.h, c: o.c };
  return { k, x, y: C.G - h - 17, w: 34, h: 34 };
}
// 장애물, 새, 상태이상 아이템은 모두 연속 배치 제한에 포함한다. 회복 물약과 코인은 제외한다.
const isHazard = k => !!OB[k] || k === 'poison';
function obstacleDistances(pat, sp) {
  const pxPerMeter = C.PXM * C.W / 800;
  return pat.filter(it => isHazard(it.k)).map(it => {
    const fixed = S.stage >= 1 && it.dx !== undefined;
    const offset = fixed ? it.dx : it.t * sp;
    return S.dist + offset / pxPerMeter;
  });
}
function hasFourWithin40m(distances) {
  const all = S.obstacleWindow.concat(distances).sort((a, b) => a - b);
  for (let i = 0; i + 3 < all.length; i++) if (all[i + 3] - all[i] <= 40) return true;
  return false;
}
function spawn() {
  const sp = S.speed * C.W / 800, bx = C.W + 100;
  S.obstacleWindow = S.obstacleWindow.filter(d => d >= S.dist - 40);
  let pat;
  if (S.pend > 0) {
    S.pend--;
    const spot = S.potionSpots.shift() || { h: 40, dx: 0 };
    pat = [{ t: 0, k: 'potion', h: spot.h, dx: spot.dx }];
  }
  else {
    const b = STAGE_BALANCE[Math.min(S.stage, STAGE_BALANCE.length - 1)];
    const pool = b.pool;
    for (let tries = 0; tries < pool.length; tries++) {
      const candidate = P[pool[Math.floor(Math.random() * pool.length)]];
      const resolved = S.stage >= 2 && candidate.alt ? candidate.alt : candidate;
      if (S.stage < 2 || !hasFourWithin40m(obstacleDistances(resolved, sp))) { pat = resolved; break; }
    }
    if (!pat) {
      const safe = pool.filter(i => P[i].every(it => !isHazard(it.k)));
      pat = P[safe.length ? safe[Math.floor(Math.random() * safe.length)] : pool[0]];
    }
  }
  if (S.stage >= 2 && pat.alt) pat = pat.alt;
  let len = 0;
  for (const it of pat) {
    const fixed = S.stage >= 1 && it.dx !== undefined;
    const offset = fixed ? it.dx : it.t * sp;
    S.ents.push(mk(it.k, bx + offset, it.h));
    len = Math.max(len, fixed ? Math.max(0, it.dx) / sp : it.t);
  }
  const balance = STAGE_BALANCE[Math.min(S.stage, STAGE_BALANCE.length - 1)];
  if (balance.gapPx) {
    const needsRecovery = pat.some(it => ['bar', 'bird2', 'bird3', 'tall'].includes(it.k));
    const recovery = needsRecovery ? balance.recoveryPx : 0;
    S.next = len * sp + balance.gapPx[0] + Math.random() * balance.gapPx[1] + recovery;
  } else {
    S.next = (len + balance.gapTime[0] + Math.random() * balance.gapTime[1]) * sp;
  }
  S.obstacleWindow.push(...obstacleDistances(pat, sp));
}
function end(st) { S.st = st; S.endAt = performance.now(); stopBgm(); play(st === 'over' ? 'over' : 'clear'); /* 클리어 음악은 반복 없이 1번만 재생 */ saveBest(); showSave(true); }
function hit(e) {
  if (e.k === 'toilet') return end('clear');
  if (OB[e.k]) return end('over');
  e.got = 1; play(SN[e.k] && !SN[e.k].bad ? e.k : 'item'); // poison/potion 전용 소리 파일이 없으면 item 소리 사용
  if (e.k === 'coin') { S.bonus += C.COIN; pop('+' + C.COIN, e); }
  else if (e.k === 'poison') { S.status++; S.flash = .4; if (S.status >= C.MAXST) end('over'); }
  else if (e.k === 'potion') {
    if (S.status > 0) { S.status--; pop('치료!', e); } else { S.bonus += C.POT; pop('+' + C.POT, e); }
  }
}
function pop(txt, e) { S.pops.push({ txt, x: e.x, y: e.y, t: .8 }); }

function update(dt) {
  S.t += dt; jumpBuf = Math.max(0, jumpBuf - dt); S.flash = Math.max(0, S.flash - dt); S.banner = Math.max(0, S.banner - dt);
  S.speed = C.V0 * (1 + C.VM * Math.min(S.stage, 4));
  const m = S.speed * dt / C.PXM, mv = S.speed * C.W / 800 * dt; S.dist += m; S.sd += m; S.off += mv;
  // 플레이어 (점프 입력 우선, 공중 추가 점프 없음)
  if (pl.ground && jumpBuf > 0) { pl.vy = C.JV; pl.ground = false; pl.hold = 0; jumpBuf = 0; play('jump'); }
  pl.duck = pl.ground && duckHeld() && !jumpHeld();
  if (!pl.ground) {  // 프레임 속도와 무관하게 점프 높이가 같도록 1/120초 이하로 나눠 계산
    const n = Math.ceil(dt * 120), d = dt / n;
    for (let i = 0; i < n && !pl.ground; i++) {
      let g = C.GRAV;
      if (pl.vy < 0) { if (jumpHeld() && pl.hold < C.HOLD) { g *= C.HOLDG; pl.hold += d; } else if (!jumpHeld()) g *= C.CUTG; }
      pl.vy += g * d; pl.y += pl.vy * d;
      if (pl.y >= C.G) { pl.y = C.G; pl.vy = 0; pl.ground = true; }
    }
  }
  // 물약 / 생성
  while (S.th.length && S.sd >= S.th[0]) { S.th.shift(); S.pend++; }
  if (!S.toilet) { S.next -= mv; if (S.next <= 0) spawn(); }
  // 이동 + 충돌 (그래픽과 충돌 영역 분리)
  const w = pl.duck ? 46 : 32, h = pl.duck ? 26 : 56, px = 102, py = pl.y - h;
  for (const e of S.ents) {
    e.x -= mv; if (e.got || S.st !== 'play') continue;
    if (e.k === 'toilet') continue; // 변기는 표시용 (클리어는 거리로 판정)
    const s = e.k.startsWith('bird') ? 3 : OB[e.k] ? 5 : 0;
    if (px + w > e.x + s && px < e.x + e.w - s && py + h > e.y + s && py < e.y + e.h - s) hit(e);
  }
  S.ents = S.ents.filter(e => e.x + e.w > -50 && !e.got);
  S.pops.forEach(p => { p.t -= dt; p.y -= 40 * dt; }); S.pops = S.pops.filter(p => p.t > 0);
  // 스테이지 진행
  if (S.st === 'play') {
    const goal = C.STAGES[S.stage].goal;
    if (S.stage < C.STAGES.length - 1) { if (S.sd >= goal) { S.stage++; newStage(); S.banner = 1.8; updateBgmRate(); if (S.stage === 4 && !SN.bgm5.bad) { stopBgm(); play('bgm5'); } } /* 5스테이지: 전용 BGM */ }
    else {  // 마지막 스테이지: 변기는 goal 지점에 놓이고, 거리상 도달하면 닿지 않아도 클리어
      const tx = 100 + (goal - S.sd) * C.PXM * C.W / 800;
      if (!S.toilet && tx <= C.W + 120) { S.ents = S.ents.filter(e => e.x <= tx); S.ents.push({ k: 'toilet', x: tx, y: C.G - 72, w: 60, h: 72 }); S.toilet = 1; }
      if (S.sd >= goal) end('clear');
    }
  }
}

function showSave(v) { saveBtn.style.display = v ? 'block' : 'none'; }
function initClouds() { clouds = []; for (let i = 0; i < 6; i++) clouds.push({ x: Math.random() * C.W, y: 20 + Math.random() * C.G * .45, s: .6 + Math.random() * .9 }); }
function cloud(x, y, s) {
  ctx.beginPath();
  [[0, 0, 18], [22, -8, 22], [48, 0, 18], [24, 6, 16]].forEach(a => { ctx.moveTo(x + (a[0] + a[2]) * s, y + a[1] * s); ctx.arc(x + a[0] * s, y + a[1] * s, a[2] * s, 0, 7); });
  ctx.fill();
}
function drawBird(e) {
  const f = Math.floor(S.t * 10) % 2;
  ctx.fillStyle = e.c; ctx.fillRect(e.x + 8, e.y + 8, e.w - 14, e.h - 14); ctx.fillRect(e.x, e.y + 6, 14, 12);
  ctx.fillStyle = '#ffd23a'; ctx.fillRect(e.x - 8, e.y + 10, 9, 5);
  ctx.fillStyle = '#fff'; ctx.fillRect(e.x + 3, e.y + 8, 4, 4); ctx.fillStyle = '#000'; ctx.fillRect(e.x + 3, e.y + 9, 2, 2);
  ctx.fillStyle = 'rgba(0,0,0,.3)'; ctx.fillRect(e.x + 18, f ? e.y - 8 : e.y + e.h - 6, 16, 8);
}
function saveResult() { // 결과 카드를 새 캔버스에 그려 PNG로 저장 (모바일은 공유창)
  const c = document.createElement('canvas'), W = 720, H = 480, x = c.getContext('2d');
  c.width = W; c.height = H;
  const g = x.createLinearGradient(0, 0, 0, H); g.addColorStop(0, '#1d1f3a'); g.addColorStop(1, '#4b3f7a');
  x.fillStyle = g; x.fillRect(0, 0, W, H); x.textAlign = 'center'; x.fillStyle = '#fff';
  x.font = 'bold 34px sans-serif'; x.fillText('주펄의 똥참똥참', W / 2, 70);
  x.font = 'bold 56px sans-serif'; x.fillText(S.st === 'clear' ? '🎉 CLEAR! 🎉' : 'GAME OVER', W / 2, 160);
  x.font = '28px sans-serif';
  ['점수  ' + score() + '점', '이동 거리  ' + Math.floor(S.dist) + 'm', '도달 스테이지  STAGE ' + (S.stage + 1), '최고 기록  ' + best.score + '점 / ' + best.dist + 'm']
    .forEach((t, i) => x.fillText(t, W / 2, 235 + i * 46));
  x.font = '18px sans-serif'; x.fillStyle = 'rgba(255,255,255,.7)'; x.fillText(new Date().toLocaleString('ko-KR'), W / 2, H - 24);
  const name = 'jupeol-result-' + Date.now() + '.png';
  c.toBlob(b => {
    if (!b) return; const f = new File([b], name, { type: 'image/png' });
    if (matchMedia('(pointer:coarse)').matches && navigator.canShare && navigator.canShare({ files: [f] })) navigator.share({ files: [f] }).catch(() => {});
    else { const a = document.createElement('a'); a.href = URL.createObjectURL(b); a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 1000); }
  });
}
function bindUI() {
  const bind = (id, fn) => document.getElementById(id).addEventListener('click', e => { fn(); e.currentTarget.blur(); });
  bind('mBgm', () => { mute.bgm = !mute.bgm; applyMute(); });
  bind('mSfx', () => { mute.sfx = !mute.sfx; applyMute(); });
  bind('save', saveResult);
}
function draw() {
  const st = C.STAGES[S.stage], tc = st.dark ? '#fff' : '#222';
  let b0 = st.bg[0], b1 = st.bg[1], gnd = st.gnd, cc = st.cloud;
  if (st.glitch) { const h = (S.t * 90) % 360; b0 = 'hsl(' + h + ',100%,72%)'; b1 = 'hsl(' + (h + 140) % 360 + ',100%,88%)'; gnd = 'hsl(' + (h + 220) % 360 + ',90%,65%)'; cc = 'hsl(' + (h + 60) % 360 + ',100%,92%)'; }
  const g = ctx.createLinearGradient(0, 0, 0, C.G); g.addColorStop(0, b0); g.addColorStop(1, b1);
  ctx.fillStyle = g; ctx.fillRect(0, 0, C.W, C.H);
  if (st.glitch) { // 글리치 띠: 0.4초마다 갱신 (깜빡임 속도를 낮춰 눈 피로 방지)
    const k = Math.floor(S.t / .4);
    if (S.glk !== k) { S.glk = k; S.gl = []; for (let i = 0; i < 7; i++) S.gl.push({ y: Math.random() * C.G, h: 6 + Math.random() * 26, x: (Math.random() - .5) * 40, c: 'hsl(' + Math.random() * 360 + ',100%,' + (65 + Math.random() * 25) + '%)' }); }
    ctx.globalAlpha = .55; S.gl.forEach(b => { ctx.fillStyle = b.c; ctx.fillRect(b.x, b.y, C.W, b.h); }); ctx.globalAlpha = 1;
  }
  ctx.fillStyle = cc; ctx.globalAlpha = .85; clouds.forEach(c => cloud(c.x, c.y, c.s)); ctx.globalAlpha = 1;
  ctx.fillStyle = gnd; ctx.fillRect(0, C.G, C.W, C.H - C.G);
  ctx.fillStyle = 'rgba(0,0,0,.25)';
  for (let i = 0; i < 16; i++) ctx.fillRect(((i * 60 - S.off) % 960 + 960) % 960 - 60, C.G + 14, 24, 3);
  for (const e of S.ents) {
    if (e.k.startsWith('bird')) drawBird(e);
    else if (OB[e.k]) { ctx.fillStyle = e.c; ctx.fillRect(e.x, e.y, e.w, e.h); if (e.k === 'bar') { ctx.fillStyle = '#5a2a99'; ctx.fillRect(e.x - 4, e.y + e.h - 10, e.w + 8, 10); } }
    else if (IM[e.k].ok) ctx.drawImage(IM[e.k], e.x, e.y, e.w, e.h);
    else { const big = e.k === 'toilet'; ctx.font = (big ? 64 : 30) + 'px serif'; ctx.textAlign = 'center'; ctx.fillStyle = '#000'; ctx.fillText(EM[e.k], e.x + e.w / 2, e.y + e.h - (big ? 8 : 6)); }
  }
  // 플레이어 (임시 그래픽)
  const h = pl.duck ? 30 : 50, w = pl.duck ? 50 : 36, px = 100, top = pl.y - h;
  if (IM.player.ok) {
    const fw = IM.player.naturalWidth / A.frames, fh = IM.player.naturalHeight, fr = pl.ground ? Math.floor(S.t * 12) % A.frames : 2;
    const dh = pl.duck ? 30 : 68, dw = 68 * fw / fh * (pl.duck ? 1.3 : 1);
    ctx.drawImage(IM.player, fr * fw, 0, fw, fh, px + 16 - dw / 2, pl.y - dh, dw, dh);
  }
  else {
    const lg = pl.ground ? Math.sin(S.t * 20) * 4 : 0;
    ctx.fillStyle = '#ff9db8'; ctx.fillRect(px, top, w, h - 6);
    ctx.fillStyle = '#c4527a'; ctx.fillRect(px + 6 + lg, pl.y - 6, 8, 6); ctx.fillRect(px + w - 14 - lg, pl.y - 6, 8, 6);
    ctx.fillStyle = '#222'; ctx.fillRect(px + w - 12, top + 8, 5, 5);
  }
  ctx.textAlign = 'center'; ctx.font = 'bold 18px sans-serif'; ctx.fillStyle = tc;
  S.pops.forEach(p => ctx.fillText(p.txt, p.x + 17, p.y));
  if (S.flash > 0) { ctx.fillStyle = 'rgba(255,0,0,' + S.flash + ')'; ctx.fillRect(0, 0, C.W, C.H); }
  // HUD
  ctx.font = 'bold 16px sans-serif'; ctx.fillStyle = tc; ctx.textAlign = 'left';
  ctx.fillText('점수 ' + score() + '   누적 ' + Math.floor(S.dist) + 'm', 14, 26);
  ctx.fillText('STAGE ' + (S.stage + 1) + '   ' + Math.min(Math.floor(S.sd), st.goal) + ' / ' + st.goal + 'm', 14, 48);
  ctx.textAlign = 'right'; ctx.fillText('뭉티기 ' + S.status + ' / ' + C.MAXST, C.W - 14, 26);
  if (S.banner > 0) { ctx.textAlign = 'center'; ctx.font = 'bold 36px sans-serif'; ctx.fillText('STAGE ' + S.stage + ' CLEAR → STAGE ' + (S.stage + 1), C.W / 2, 120); }
  if (S.st !== 'play') {
    ctx.fillStyle = 'rgba(0,0,0,.55)'; ctx.fillRect(0, 0, C.W, C.H);
    ctx.fillStyle = '#fff'; ctx.textAlign = 'center';
    const L = S.st === 'ready'
      ? ['주펄의 똥참똥참', 'PC: ↑ / Space / 클릭 = 점프, ↓ = 숙이기', '모바일: 오른쪽 터치 = 점프', '모바일: 왼쪽 터치 = 숙이기', '아무 입력으로 시작']
      : [S.st === 'clear' ? '🎉 CLEAR! 🎉' : 'GAME OVER', ...(S.st === 'clear' ? ['축하합니다! 무사히 변기에 도착했어요! 🚽'] : []), ...(S.st === 'over' && S.stage >= 2 ? ['짧은 점프를 잘 활용해 보세요!'] : []), '점수 ' + score() + '   거리 ' + Math.floor(S.dist) + 'm   스테이지 ' + (S.stage + 1),
         '최고 기록: ' + best.score + '점 / ' + best.dist + 'm / STAGE ' + best.stage, '아무 입력으로 재시작'];
    L.forEach((t, i) => { ctx.font = (i === 0 ? 'bold 40px' : '18px') + ' sans-serif'; ctx.fillText(t, C.W / 2, (C.W > C.H ? 140 : C.H * .3) + i * 38); });
  }
}

// 화면 비율에 맞춰 논리 해상도 가변 (세로 화면이면 세로로 긴 화면)
function layout() {
  const iw = innerWidth, ih = innerHeight, a = iw / ih, port = a < 1, oldG = C.G;
  C.W = port ? 600 : 800;
  C.H = Math.round(Math.min(1500, Math.max(330, C.W / a)));
  C.G = port ? Math.round(C.H * .68) : C.H - 60;
  cv.width = C.W; cv.height = C.H;
  const sc = Math.min(iw / C.W, ih / C.H, port ? 99 : 1280 / C.W); // 가로 화면 최대 1280px
  cv.style.width = C.W * sc + 'px'; cv.style.height = C.H * sc + 'px';
  if (S) { const d = C.G - oldG; pl.y += d; S.ents.forEach(e => e.y += d); }
}
addEventListener('resize', layout);
layout(); initClouds(); reset(); applyMute(); bindUI();
let last = performance.now();
(function loop(now) {
  const dt = Math.min(.05, (now - last) / 1000); last = now;
  const ck = 12 + (S.st === 'play' ? S.speed * C.W / 800 * .12 : 0); // 구름: 오른쪽→왼쪽, 달릴 때 더 빠르게
  clouds.forEach(c => { c.x -= ck * c.s * dt; if (c.x < -120 * c.s) { c.x = C.W + Math.random() * 200; c.y = 20 + Math.random() * C.G * .45; } });
  if (S.st === 'play') update(dt);
  draw(); requestAnimationFrame(loop);
})(last);
