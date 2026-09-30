/* ============================================================
   FİNAL KAÇIŞI — game.js
   Tüm oyun mantığı, Canvas çizimi, ses efektleri ve UI yönetimi
   ============================================================ */

'use strict';

/* ============================================================
   BÖLÜM 1: GLOBAL DURUM DEĞİŞKENLERİ
   ============================================================ */

// Canvas ve bağlam
const canvas = document.getElementById('gameCanvas');
const ctx    = canvas.getContext('2d');

// Oyun döngüsü
let animFrameId  = null;   // requestAnimationFrame ID
let lastTime     = 0;      // Önceki frame zamanı (ms)
let gameRunning  = false;  // Oyun aktif mi?
let gamePaused   = false;  // Duraklat durumu

// Oyun verileri
let score        = 0;
let level        = 1;
let lives        = 3;
let highScore    = 0;
let playerName   = '';
let speedMultiplier = 1;   // Zorluk çarpanı
let frameCount   = 0;      // Geçen kare sayısı (spawn zamanlaması)
let shieldActive = false;  // Kalkan power-up aktif mi?
let shieldTimer  = 0;

// Dünya sabitleri
const GRAVITY     = 0.55;   // Yerçekimi ivmesi (piksel/kare²)
const JUMP_FORCE  = -14;    // Zıplama kuvveti
const BASE_SPEED  = 4.5;    // Başlangıç kaydırma hızı
const GROUND_H    = 70;     // Zemin yüksekliği (canvas altından px)

// Parçacık listesi, engeller, toplayıcılar, arka plan katmanları
let particles    = [];
let obstacles    = [];
let collectibles = [];
let bgLayers     = [];      // Parallax arka plan nesneleri

/* ============================================================
   BÖLÜM 2: WEB AUDIO API — SES EFEKTLERİ
   Harici dosya gerekmez; procedural sesler üretilir.
   ============================================================ */

let audioCtx = null;

/** AudioContext'i başlatır (tarayıcı politikası gereği ilk etkileşimde). */
function initAudio() {
  if (audioCtx) return;
  try {
    audioCtx = new (window.AudioContext || window.webkitAudioContext)();
  } catch (e) {
    console.warn('Web Audio API desteklenmiyor:', e);
  }
}

/**
 * Basit procedural ses çalar.
 * @param {number} freq  - Başlangıç frekansı (Hz)
 * @param {number} endFreq - Bitiş frekansı
 * @param {number} dur   - Süre (saniye)
 * @param {string} type  - Dalga tipi: 'square','sine','sawtooth','triangle'
 * @param {number} vol   - Ses seviyesi (0-1)
 */
function playSound(freq, endFreq, dur, type = 'square', vol = 0.18) {
  if (!audioCtx) return;
  try {
    const osc  = audioCtx.createOscillator();
    const gain = audioCtx.createGain();
    osc.connect(gain);
    gain.connect(audioCtx.destination);
    osc.type = type;
    osc.frequency.setValueAtTime(freq, audioCtx.currentTime);
    osc.frequency.linearRampToValueAtTime(endFreq, audioCtx.currentTime + dur);
    gain.gain.setValueAtTime(vol, audioCtx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, audioCtx.currentTime + dur);
    osc.start();
    osc.stop(audioCtx.currentTime + dur);
  } catch (e) { /* Ses hatası oyunu durdurmasın */ }
}

// Kısa ses makroları
const sfx = {
  jump:    () => playSound(280, 520, 0.18, 'square', 0.15),
  duck:    () => playSound(200, 120, 0.12, 'triangle', 0.10),
  hit:     () => playSound(180, 60,  0.35, 'sawtooth', 0.22),
  collect: () => playSound(660, 880, 0.12, 'sine', 0.18),
  shield:  () => playSound(440, 660, 0.20, 'sine', 0.15),
  levelUp: () => {
    playSound(523, 659, 0.12, 'sine', 0.2);
    setTimeout(() => playSound(659, 784, 0.12, 'sine', 0.2), 120);
    setTimeout(() => playSound(784, 1046, 0.22, 'sine', 0.2), 240);
  },
  gameOver:() => {
    playSound(440, 220, 0.3, 'sawtooth', 0.25);
    setTimeout(() => playSound(220, 110, 0.4, 'sawtooth', 0.25), 300);
  },
  /* Arka plan melodisi — döngüsel basit arpej */
  bgNote:  (f) => playSound(f, f, 0.22, 'triangle', 0.06),
};

// Arka plan melodisi zamanlaması
let bgMelodyNotes = [262, 330, 392, 523, 392, 330];
let bgMelodyIdx   = 0;
let bgMelodyTimer = 0;
const BG_MELODY_INTERVAL = 55; // her N kare bir nota

/* ============================================================
   BÖLÜM 3: OYUNCU (KARAKTER)
   ============================================================ */

const player = {
  x: 90,           // Sabit x pozisyonu
  y: 0,            // Dinamik y (hesaplanır)
  w: 42,           // Genişlik
  h: 58,           // Ayakta yükseklik
  vy: 0,           // Dikey hız
  onGround: false, // Zeminde mi?
  isDucking: false,// Çömelmiş mi?
  duckH: 32,       // Çömelmiş yükseklik
  jumpCount: 0,    // Çift zıplama sayacı
  maxJumps: 2,     // İzin verilen zıplama sayısı
  invincible: false,
  invTimer: 0,
  blinkTimer: 0,   // Hasar sonrası yanıp sönme
  runFrame: 0,     // Animasyon karesi
  runTimer: 0,
};

/** Oyuncunun mevcut yüksekliğini döndürür (çömel durumuna göre). */
function playerHeight() {
  return player.isDucking ? player.duckH : player.h;
}

/** Oyuncunun zemin y koordinatını hesaplar. */
function groundY() {
  return canvas.height - GROUND_H - playerHeight();
}

/** Oyuncuyu sıfırlar. */
function resetPlayer() {
  player.y         = groundY();
  player.vy        = 0;
  player.onGround  = true;
  player.isDucking = false;
  player.jumpCount = 0;
  player.invincible = false;
  player.invTimer  = 0;
  player.blinkTimer= 0;
  player.runFrame  = 0;
  player.runTimer  = 0;
}

/* ============================================================
   BÖLÜM 4: GİRİŞ YÖNETİMİ (Klavye & Dokunmatik)
   ============================================================ */

const keys = {};

/** Klavye tuşuna basılma. */
document.addEventListener('keydown', (e) => {
  keys[e.code] = true;

  if (!gameRunning) return;

  /* Zıplama: Space, ArrowUp, KeyW */
  if (['Space','ArrowUp','KeyW'].includes(e.code)) {
    e.preventDefault();
    handleJump();
  }
  /* Çömelme: ArrowDown, KeyS */
  if (['ArrowDown','KeyS'].includes(e.code)) {
    e.preventDefault();
    handleDuck(true);
  }
  /* Duraklat: KeyP */
  if (e.code === 'KeyP') togglePause();
});

document.addEventListener('keyup', (e) => {
  keys[e.code] = false;
  if (['ArrowDown','KeyS'].includes(e.code)) handleDuck(false);
});

/** Zıplama mantığı — çift zıplamayı destekler. */
function handleJump() {
  if (gamePaused) return;
  if (player.jumpCount < player.maxJumps) {
    player.vy = JUMP_FORCE - (player.jumpCount * 1.5); // İkinci zıplamayı biraz zayıflat
    player.onGround = false;
    player.jumpCount++;
    player.isDucking = false; // Zıplarken çömelmeyi kaldır
    sfx.jump();
    spawnJumpParticles();
  }
}

/** Çömelme mantığı. */
function handleDuck(active) {
  if (gamePaused || !player.onGround) return;
  if (active && !player.isDucking) {
    player.isDucking = true;
    player.y = groundY();
    sfx.duck();
  } else if (!active) {
    player.isDucking = false;
    player.y = groundY();
  }
}

/* Mobil butonları */
document.getElementById('mob-jump').addEventListener('touchstart', (e) => {
  e.preventDefault();
  handleJump();
}, { passive: false });
document.getElementById('mob-duck').addEventListener('touchstart', (e) => {
  e.preventDefault();
  handleDuck(true);
}, { passive: false });
document.getElementById('mob-duck').addEventListener('touchend', (e) => {
  e.preventDefault();
  handleDuck(false);
}, { passive: false });
document.getElementById('mob-pause').addEventListener('touchstart', (e) => {
  e.preventDefault();
  togglePause();
}, { passive: false });

/* Swipe desteği (mobil) */
let touchStartY = 0;
canvas.addEventListener('touchstart', (e) => { touchStartY = e.touches[0].clientY; }, { passive: true });
canvas.addEventListener('touchend', (e) => {
  const dy = e.changedTouches[0].clientY - touchStartY;
  if (dy < -30) handleJump();
  else if (dy > 30) handleDuck(true);
}, { passive: true });

/* ============================================================
   BÖLÜM 5: CANVAS BOYUTLANDIRMA
   ============================================================ */

/** Canvas'ı pencere boyutuna uyarlar. */
function resizeCanvas() {
  const gameScreen = document.getElementById('screen-game');
  const hud  = document.getElementById('game-hud');
  const mctl = document.getElementById('mobile-controls');
  const hudH = hud.offsetHeight;
  const mctlH = window.innerWidth < 768 ? mctl.offsetHeight : 0;
  canvas.width  = gameScreen.clientWidth;
  canvas.height = gameScreen.clientHeight - hudH - mctlH;

  /* Zemin parametreleri yeniden hesapla */
  if (gameRunning) player.y = groundY();
}

window.addEventListener('resize', resizeCanvas);

/* ============================================================
   BÖLÜM 6: PARALLAX ARKA PLAN
   ============================================================ */

/** Bulut ve uzak nesne katmanlarını başlatır. */
function initBgLayers() {
  bgLayers = [];
  /* Arka plan yıldızları */
  for (let i = 0; i < 60; i++) {
    bgLayers.push({
      type: 'star',
      x: Math.random() * canvas.width,
      y: Math.random() * (canvas.height * 0.7),
      size: Math.random() * 2 + 0.5,
      speed: Math.random() * 0.4 + 0.1,
      alpha: Math.random() * 0.6 + 0.2,
    });
  }
  /* Bulutlar */
  for (let i = 0; i < 5; i++) {
    bgLayers.push({
      type: 'cloud',
      x: Math.random() * canvas.width,
      y: Math.random() * (canvas.height * 0.45) + 20,
      w: Math.random() * 90 + 50,
      h: Math.random() * 30 + 18,
      speed: Math.random() * 0.8 + 0.3,
      alpha: 0.12 + Math.random() * 0.1,
    });
  }
}

/** Arka plan katmanlarını günceller. */
function updateBgLayers(dt) {
  const spd = BASE_SPEED * speedMultiplier;
  bgLayers.forEach(layer => {
    layer.x -= layer.speed * spd * dt * 60 / 1000 * 0.5;
    if (layer.x + (layer.w || layer.size) < 0) {
      layer.x = canvas.width + 10;
      layer.y = layer.type === 'cloud'
        ? Math.random() * (canvas.height * 0.45) + 20
        : Math.random() * (canvas.height * 0.7);
    }
  });
}

/** Arka plan katmanlarını çizer. */
function drawBgLayers() {
  bgLayers.forEach(layer => {
    ctx.save();
    ctx.globalAlpha = layer.alpha;
    if (layer.type === 'star') {
      ctx.fillStyle = '#ffffff';
      ctx.beginPath();
      ctx.arc(layer.x, layer.y, layer.size, 0, Math.PI * 2);
      ctx.fill();
    } else if (layer.type === 'cloud') {
      ctx.fillStyle = '#4cc9f0';
      ctx.beginPath();
      ctx.ellipse(layer.x, layer.y, layer.w / 2, layer.h / 2, 0, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  });
}

/* ============================================================
   BÖLÜM 7: ENGEL SİSTEMİ
   Engel tipleri: book (yüksek), paper (alçak — üstünden geç),
   teacher (orta-yüksek), desk (orta)
   ============================================================ */

const OBSTACLE_TYPES = [
  {
    id: 'book',
    label: '📚', emoji: '📚',
    w: 38, h: 55,
    color: '#e76f51',
    /* Zemin üstünde durur */
    yOffset: 0,
    duck: false,
  },
  {
    id: 'paper',
    label: '📄', emoji: '📄',
    w: 50, h: 28,
    color: '#f4f4f4',
    yOffset: 0,
    duck: true,   /* Üstünden geçmek için çömel! */
  },
  {
    id: 'teacher',
    label: '👨‍🏫', emoji: '👨‍🏫',
    w: 36, h: 68,
    color: '#6a4c93',
    yOffset: 0,
    duck: false,
  },
  {
    id: 'desk',
    label: '🪑', emoji: '🪑',
    w: 48, h: 42,
    color: '#8B5E3C',
    yOffset: 0,
    duck: false,
  },
];

/** Yeni bir engel oluşturur. */
function spawnObstacle() {
  const type = OBSTACLE_TYPES[Math.floor(Math.random() * OBSTACLE_TYPES.length)];

  /* Paper engelini zemin yüksekte (çömel gerektirir) */
  let yPos;
  if (type.duck) {
    /* Kağıt: Zeminden ~10px yukarıda, sadece çömel geçer */
    yPos = canvas.height - GROUND_H - type.h - 10;
  } else {
    yPos = canvas.height - GROUND_H - type.h;
  }

  obstacles.push({
    ...type,
    x: canvas.width + 20,
    y: yPos,
    passed: false, /* Puan kontrolü için */
  });
}

/** Engelleri günceller. */
function updateObstacles(dt) {
  const spd = BASE_SPEED * speedMultiplier;
  obstacles.forEach(ob => {
    ob.x -= spd * dt * 60 / 1000;
  });
  /* Ekran dışına çıkanları sil */
  obstacles = obstacles.filter(ob => ob.x + ob.w > -10);
}

/** Engelleri çizer (emoji + gölge). */
function drawObstacles() {
  obstacles.forEach(ob => {
    ctx.save();

    /* Gölge */
    ctx.fillStyle = 'rgba(0,0,0,0.25)';
    ctx.beginPath();
    ctx.ellipse(ob.x + ob.w / 2, canvas.height - GROUND_H + 4, ob.w / 2, 7, 0, 0, Math.PI * 2);
    ctx.fill();

    /* Emoji ile çiz */
    ctx.font = `${Math.max(ob.w, ob.h) * 0.85}px serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'bottom';
    ctx.fillText(ob.emoji, ob.x + ob.w / 2, ob.y + ob.h);

    /* 'Duck' türü için uyarı ok */
    if (ob.duck) {
      ctx.fillStyle = '#f5c518';
      ctx.font = 'bold 13px Nunito, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText('↓ ÇÖMEL', ob.x + ob.w / 2, ob.y - 10);
    }

    ctx.restore();
  });
}

/* ============================================================
   BÖLÜM 8: TOPLAYICI (COLLECTIBLE) SİSTEMİ
   Yıldız (+50 puan), kalkan (dokunulmazlık), puan çantası (+100)
   ============================================================ */

const COLLECT_TYPES = [
  { id: 'star',   emoji: '⭐', points: 50,  w: 28, h: 28, color: '#ffd700' },
  { id: 'shield', emoji: '🛡️', points: 0,   w: 30, h: 30, color: '#4cc9f0' },
  { id: 'bag',    emoji: '🎒', points: 100, w: 30, h: 32, color: '#06d6a0' },
];

/** Yeni bir toplayıcı oluşturur. */
function spawnCollectible() {
  const type = COLLECT_TYPES[Math.floor(Math.random() * COLLECT_TYPES.length)];
  /* Rastgele yükseklik: yerden 20px - 120px yukarı */
  const yPos = canvas.height - GROUND_H - type.h - (Math.random() * 100 + 20);
  collectibles.push({
    ...type,
    x: canvas.width + 20,
    y: yPos,
    bobOffset: Math.random() * Math.PI * 2, /* Salınım fazı */
  });
}

/** Toplayıcıları günceller. */
function updateCollectibles(dt) {
  const spd = BASE_SPEED * speedMultiplier;
  const t   = performance.now() / 1000;
  collectibles.forEach(c => {
    c.x -= spd * dt * 60 / 1000;
    /* Yukarı-aşağı salınım efekti */
    c.y += Math.sin(t * 3 + c.bobOffset) * 0.8;
  });
  collectibles = collectibles.filter(c => c.x + c.w > -10);
}

/** Toplayıcıları çizer. */
function drawCollectibles() {
  const t = performance.now() / 1000;
  collectibles.forEach(c => {
    ctx.save();
    /* Parlama halkası */
    const grd = ctx.createRadialGradient(
      c.x + c.w/2, c.y + c.h/2, 0,
      c.x + c.w/2, c.y + c.h/2, c.w
    );
    grd.addColorStop(0, c.color + '55');
    grd.addColorStop(1, 'transparent');
    ctx.fillStyle = grd;
    ctx.beginPath();
    ctx.arc(c.x + c.w/2, c.y + c.h/2, c.w, 0, Math.PI * 2);
    ctx.fill();

    /* Emoji */
    ctx.font = `${c.w * 1.1}px serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(c.emoji, c.x + c.w/2, c.y + c.h/2);
    ctx.restore();
  });
}

/* ============================================================
   BÖLÜM 9: PARÇACIK (PARTICLE) SİSTEMİ
   ============================================================ */

/** Parçacık oluşturur. */
function spawnParticles(x, y, count, colors, spread = 3) {
  for (let i = 0; i < count; i++) {
    particles.push({
      x, y,
      vx: (Math.random() - 0.5) * spread * 2,
      vy: (Math.random() - 0.5) * spread * 2 - 2,
      size: Math.random() * 6 + 2,
      color: colors[Math.floor(Math.random() * colors.length)],
      life: 1,
      decay: Math.random() * 0.04 + 0.02,
    });
  }
}

function spawnJumpParticles() {
  spawnParticles(player.x + player.w / 2, player.y + playerHeight(),
    8, ['#f5c518','#ff9f1c','#ffffff'], 2.5);
}

function spawnHitParticles() {
  spawnParticles(player.x + player.w / 2, player.y + playerHeight() / 2,
    14, ['#ff4d6d','#ff9f1c','#ffffff'], 4);
}

function spawnCollectParticles(x, y, color) {
  spawnParticles(x, y, 10, [color, '#ffffff', '#ffd700'], 3);
}

/** Parçacıkları günceller. */
function updateParticles(dt) {
  particles.forEach(p => {
    p.x  += p.vx * dt * 60 / 1000;
    p.y  += p.vy * dt * 60 / 1000;
    p.vy += GRAVITY * 0.3 * dt * 60 / 1000;
    p.life -= p.decay * dt * 60 / 1000;
  });
  particles = particles.filter(p => p.life > 0);
}

/** Parçacıkları çizer. */
function drawParticles() {
  particles.forEach(p => {
    ctx.save();
    ctx.globalAlpha = Math.max(0, p.life);
    ctx.fillStyle = p.color;
    ctx.beginPath();
    ctx.arc(p.x, p.y, p.size, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  });
}

/* ============================================================
   BÖLÜM 10: OYUNCU ÇİZİMİ
   ============================================================ */

/** Karakteri çizer (emoji tabanlı, çömel animasyonlu). */
function drawPlayer() {
  /* Dokunulmazlıkta yanıp söndür */
  if (player.invincible) {
    player.blinkTimer++;
    if (player.blinkTimer % 8 < 4) {
      // Gizle
      return;
    }
  }

  ctx.save();

  /* Kalkan efekti */
  if (shieldActive) {
    const grd = ctx.createRadialGradient(
      player.x + player.w/2, player.y + playerHeight()/2, 5,
      player.x + player.w/2, player.y + playerHeight()/2, player.w * 1.2
    );
    grd.addColorStop(0, 'rgba(76,201,240,0.3)');
    grd.addColorStop(1, 'rgba(76,201,240,0)');
    ctx.fillStyle = grd;
    ctx.beginPath();
    ctx.arc(player.x + player.w/2, player.y + playerHeight()/2, player.w * 1.2, 0, Math.PI * 2);
    ctx.fill();

    ctx.strokeStyle = '#4cc9f0';
    ctx.lineWidth = 2;
    ctx.setLineDash([4, 4]);
    ctx.beginPath();
    ctx.arc(player.x + player.w/2, player.y + playerHeight()/2, player.w * 1.1, 0, Math.PI * 2);
    ctx.stroke();
    ctx.setLineDash([]);
  }

  /* Zemin gölgesi */
  const gndY = canvas.height - GROUND_H;
  const shadowAlpha = 0.3 * Math.max(0, 1 - (gndY - player.y - playerHeight()) / 150);
  ctx.fillStyle = `rgba(0,0,0,${shadowAlpha})`;
  ctx.beginPath();
  ctx.ellipse(player.x + player.w/2, gndY + 3,
    player.w * 0.5, 6, 0, 0, Math.PI * 2);
  ctx.fill();

  /* Karakter emojisi */
  const runEmojis = ['🏃', '🏃'];
  const emoji = player.isDucking ? '🧎' : runEmojis[Math.floor(player.runFrame / 4) % runEmojis.length];
  ctx.font = `${player.isDucking ? player.duckH : player.h}px serif`;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'top';
  ctx.fillText(emoji, player.x, player.y);

  ctx.restore();
}

/* ============================================================
   BÖLÜM 11: ZEMİN ÇİZİMİ
   ============================================================ */

let groundOffset = 0;

/** Zemini çizer (kaydıran çizgili doku). */
function drawGround() {
  const groundY_top = canvas.height - GROUND_H;
  const groundH     = GROUND_H;

  /* Zemin gradyanı */
  const grd = ctx.createLinearGradient(0, groundY_top, 0, canvas.height);
  grd.addColorStop(0, '#1a1a3e');
  grd.addColorStop(1, '#0d0d1a');
  ctx.fillStyle = grd;
  ctx.fillRect(0, groundY_top, canvas.width, groundH);

  /* Üst kenarlık */
  ctx.strokeStyle = '#f5c518';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(0, groundY_top);
  ctx.lineTo(canvas.width, groundY_top);
  ctx.stroke();

  /* Kaydıran yol çizgileri */
  const lineSpacing = 60;
  const totalWidth  = canvas.width + lineSpacing;
  const offset      = groundOffset % lineSpacing;

  ctx.strokeStyle = 'rgba(245,197,24,0.15)';
  ctx.lineWidth = 2;
  for (let x = -offset; x < totalWidth; x += lineSpacing) {
    ctx.beginPath();
    ctx.moveTo(x, groundY_top);
    ctx.lineTo(x + lineSpacing * 0.4, canvas.height);
    ctx.stroke();
  }
}

/* ============================================================
   BÖLÜM 12: HUD GÜNCELLEMESİ
   ============================================================ */

/** Can ikonlarını günceller. */
function updateHUD() {
  document.getElementById('hud-score').textContent = `SKOR: ${score}`;
  document.getElementById('hud-level').textContent = `SEVİYE ${level}`;

  let livesStr = '';
  for (let i = 0; i < lives; i++) livesStr += '❤️';
  for (let i = lives; i < 3; i++) livesStr += '🖤';
  document.getElementById('hud-lives').textContent = livesStr;
}

/* ============================================================
   BÖLÜM 13: ÇARPIŞMA ALGILAMA (AABB)
   ============================================================ */

/**
 * İki dikdörtgenin çakışıp çakışmadığını kontrol eder.
 * Marj parametresi hitbox'ı küçültür (tolerans sağlar).
 */
function rectsOverlap(ax, ay, aw, ah, bx, by, bw, bh, margin = 8) {
  return (
    ax + margin < bx + bw - margin &&
    ax + aw - margin > bx + margin &&
    ay + margin < by + bh - margin &&
    ay + ah - margin > by + margin
  );
}

/** Tüm çarpışmaları kontrol eder. */
function checkCollisions() {
  const ph = playerHeight();
  const px = player.x, py = player.y, pw = player.w;

  /* Engellerle çarpışma */
  for (const ob of obstacles) {
    if (rectsOverlap(px, py, pw, ph, ob.x, ob.y, ob.w, ob.h, 10)) {
      if (shieldActive) {
        /* Kalkan engeli yok eder */
        obstacles = obstacles.filter(o => o !== ob);
        shieldActive = false;
        sfx.shield();
        spawnParticles(ob.x + ob.w/2, ob.y + ob.h/2, 12, ['#4cc9f0','#ffffff'], 4);
        return;
      }
      if (!player.invincible) {
        takeDamage();
        return;
      }
    }
  }

  /* Toplayıcılarla çarpışma */
  for (const c of [...collectibles]) {
    if (rectsOverlap(px, py, pw, ph, c.x, c.y, c.w, c.h, 6)) {
      collectibles = collectibles.filter(col => col !== c);
      sfx.collect();
      spawnCollectParticles(c.x + c.w/2, c.y + c.h/2, c.color);

      if (c.id === 'shield') {
        shieldActive = true;
        shieldTimer  = 300; /* ~5 saniye (60fps) */
        sfx.shield();
      } else {
        score += Math.round(c.points * (1 + (level - 1) * 0.1));
        showFloatingText(`+${c.points}`, c.x + c.w/2, c.y, c.color);
      }
    }
  }
}

/** Hasar alma — can düş, dokunulmazlık süresini başlat. */
function takeDamage() {
  lives--;
  sfx.hit();
  spawnHitParticles();

  /* Ekran sarsma */
  shakeScreen();

  if (lives <= 0) {
    endGame();
    return;
  }

  /* Kısa dokunulmazlık süresi */
  player.invincible = true;
  player.invTimer   = 120; /* 2 saniye */
  player.blinkTimer = 0;
  updateHUD();
}

/** Ekran sarsma efekti. */
let shakeAmount = 0;
function shakeScreen() { shakeAmount = 10; }

/* ============================================================
   BÖLÜM 14: YÜZEN PUAN METNİ
   ============================================================ */

let floatingTexts = [];

function showFloatingText(text, x, y, color = '#f5c518') {
  floatingTexts.push({ text, x, y, color, life: 1, vy: -1.5 });
}

function updateFloatingTexts(dt) {
  floatingTexts.forEach(ft => {
    ft.y  += ft.vy * dt * 60 / 1000;
    ft.life -= 0.025 * dt * 60 / 1000;
  });
  floatingTexts = floatingTexts.filter(ft => ft.life > 0);
}

function drawFloatingTexts() {
  floatingTexts.forEach(ft => {
    ctx.save();
    ctx.globalAlpha = Math.max(0, ft.life);
    ctx.fillStyle = ft.color;
    ctx.font = 'bold 20px Nunito, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(ft.text, ft.x, ft.y);
    ctx.restore();
  });
}

/* ============================================================
   BÖLÜM 15: SPAWN ZAMANLAMA
   ============================================================ */

let nextObstacleIn  = 80;  /* Kare sayısı */
let nextCollectIn   = 120;

/** Her kare spawn zamanlayıcılarını kontrol eder. */
function handleSpawning() {
  frameCount++;
  groundOffset += BASE_SPEED * speedMultiplier;

  /* Engel spawn */
  nextObstacleIn--;
  if (nextObstacleIn <= 0) {
    spawnObstacle();
    /* Hıza göre aralığı ayarla */
    const minGap = Math.max(45, 90 - level * 5);
    const maxGap = Math.max(90, 160 - level * 8);
    nextObstacleIn = Math.floor(Math.random() * (maxGap - minGap) + minGap);
  }

  /* Toplayıcı spawn */
  nextCollectIn--;
  if (nextCollectIn <= 0) {
    spawnCollectible();
    nextCollectIn = Math.floor(Math.random() * 120 + 80);
  }

  /* Arka plan melodisi */
  bgMelodyTimer++;
  if (bgMelodyTimer >= BG_MELODY_INTERVAL) {
    bgMelodyTimer = 0;
    sfx.bgNote(bgMelodyNotes[bgMelodyIdx % bgMelodyNotes.length]);
    bgMelodyIdx++;
  }
}

/* ============================================================
   BÖLÜM 16: SKOR & SEVİYE SİSTEMİ
   ============================================================ */

let scoreTimer = 0; /* Zaman bazlı puan için */

/** Skoru günceller ve seviye kontrolü yapar. */
function updateScore(dt) {
  scoreTimer += dt;
  if (scoreTimer >= 100) { /* Her 0.1 saniyede puan kazan */
    scoreTimer -= 100;
    score += level; /* Seviye başına artan puan */
    updateHUD();
  }

  /* Seviye atlama: Her 500 puan */
  const newLevel = 1 + Math.floor(score / 500);
  if (newLevel > level) {
    level = newLevel;
    speedMultiplier = 1 + (level - 1) * 0.18;
    sfx.levelUp();
    showFloatingText(`SEVİYE ${level}! ⬆`, canvas.width/2, canvas.height/2, '#4cc9f0');
    spawnParticles(canvas.width/2, canvas.height/2, 20, ['#f5c518','#4cc9f0','#ff4d6d'], 5);
    updateHUD();
  }
}

/* ============================================================
   BÖLÜM 17: OYUN DÖNGÜSÜ (Game Loop)
   ============================================================ */

/**
 * Ana oyun döngüsü — requestAnimationFrame ile çalışır.
 * @param {DOMHighResTimeStamp} timestamp
 */
function gameLoop(timestamp) {
  if (!gameRunning) return;

  const dt = Math.min(timestamp - lastTime, 50); /* Max 50ms (sekme gizlenince spike) */
  lastTime = timestamp;

  if (!gamePaused) {
    /* --- Güncelleme --- */
    updatePlayer(dt);
    updateObstacles(dt);
    updateCollectibles(dt);
    updateParticles(dt);
    updateFloatingTexts(dt);
    updateBgLayers(dt);
    handleSpawning();
    updateScore(dt);
    checkCollisions();

    /* Dokunulmazlık sayacı */
    if (player.invincible) {
      player.invTimer--;
      if (player.invTimer <= 0) {
        player.invincible = false;
        player.blinkTimer = 0;
      }
    }

    /* Kalkan sayacı */
    if (shieldActive) {
      shieldTimer--;
      if (shieldTimer <= 0) shieldActive = false;
    }
  }

  /* --- Çizim --- */
  renderFrame();

  animFrameId = requestAnimationFrame(gameLoop);
}

/** Oyuncu fiziğini günceller. */
function updatePlayer(dt) {
  /* Yerçekimi */
  player.vy += GRAVITY * dt * 60 / 1000;
  player.y  += player.vy * dt * 60 / 1000;

  /* Zemin çarpışması */
  const gY = groundY();
  if (player.y >= gY) {
    player.y        = gY;
    player.vy       = 0;
    player.onGround = true;
    player.jumpCount= 0;
  } else {
    player.onGround = false;
  }

  /* Koşu animasyonu karesini ilerlet */
  player.runTimer++;
  if (player.runTimer >= 6) {
    player.runTimer = 0;
    player.runFrame++;
  }
}

/** Canvas'ı tamamen yeniden çizer. */
function renderFrame() {
  /* Sarsma offset */
  let sx = 0, sy = 0;
  if (shakeAmount > 0) {
    sx = (Math.random() - 0.5) * shakeAmount;
    sy = (Math.random() - 0.5) * shakeAmount;
    shakeAmount *= 0.8;
    if (shakeAmount < 0.5) shakeAmount = 0;
  }

  ctx.save();
  ctx.translate(sx, sy);

  /* Arka plan */
  ctx.fillStyle = '#0d0d1a';
  ctx.fillRect(-10, -10, canvas.width + 20, canvas.height + 20);

  /* Paralaks arka plan */
  drawBgLayers();

  /* Zemin */
  drawGround();

  /* Engeller */
  drawObstacles();

  /* Toplayıcılar */
  drawCollectibles();

  /* Oyuncu */
  drawPlayer();

  /* Parçacıklar */
  drawParticles();

  /* Yüzen metinler */
  drawFloatingTexts();

  ctx.restore();
}

/* ============================================================
   BÖLÜM 18: EKRAN YÖNETİMİ
   ============================================================ */

/** Tüm ekranları gizler. */
function hideAllScreens() {
  document.querySelectorAll('.screen').forEach(s => s.classList.remove('active'));
}

/** Belirtilen ekranı gösterir. */
function showScreen(id) {
  hideAllScreens();
  document.getElementById(id).classList.add('active');
}

/* ============================================================
   BÖLÜM 19: OYUN BAŞLATMA / BİTİRME
   ============================================================ */

/** Oyunu başlatır. */
function startGame() {
  /* İsim doğrulama */
  const nameInput = document.getElementById('playerName');
  const nameError = document.getElementById('name-error');
  const name = nameInput.value.trim();

  if (!name) {
    nameError.textContent = '⚠️ Lütfen adını gir!';
    nameInput.focus();
    return;
  }
  if (name.length < 2) {
    nameError.textContent = '⚠️ Ad en az 2 karakter olmalı.';
    nameInput.focus();
    return;
  }
  nameError.textContent = '';
  playerName = name;

  document.getElementById('hud-name').textContent = `👤 ${playerName}`;

  initAudio();
  initGameState();
  showScreen('screen-game');

  /* Kısa gecikme sonra canvas boyutlandır (DOM render tamamlansın) */
  setTimeout(() => {
    resizeCanvas();
    initBgLayers();
    resetPlayer();
    lastTime = performance.now();
    gameRunning = true;
    gamePaused  = false;
    animFrameId = requestAnimationFrame(gameLoop);
  }, 50);
}

/** Oyun durumunu sıfırlar. */
function initGameState() {
  score           = 0;
  level           = 1;
  lives           = 3;
  speedMultiplier = 1;
  frameCount      = 0;
  shieldActive    = false;
  shieldTimer     = 0;
  obstacles       = [];
  collectibles    = [];
  particles       = [];
  floatingTexts   = [];
  bgLayers        = [];
  groundOffset    = 0;
  nextObstacleIn  = 80;
  nextCollectIn   = 120;
  bgMelodyIdx     = 0;
  bgMelodyTimer   = 0;
  scoreTimer      = 0;
  updateHUD();
}

/** Oyunu bitirir. */
function endGame() {
  gameRunning = false;
  if (animFrameId) cancelAnimationFrame(animFrameId);
  sfx.gameOver();

  /* Yüksek skor güncelle (localStorage) */
  const isNewRecord = score > highScore;
  if (isNewRecord) {
    highScore = score;
    try { localStorage.setItem('finalKacis_hs', highScore); } catch(e) {}
    document.getElementById('hs-display').textContent = highScore;
  }

  /* Game over ekranını doldur */
  document.getElementById('go-score').textContent = score;
  document.getElementById('go-hs').textContent    = highScore;
  document.getElementById('go-level').textContent = level;

  /* Kişiselleştirilmiş mesaj */
  const msgs = [
    `${playerName}, bir sonraki seferde daha hızlı koşarsın! 💪`,
    `Eh ${playerName}, final soruları seni yendi. Tekrar dene!`,
    `Hocalar kazandı bu sefer, ${playerName}... Ama pes etme!`,
    `${playerName} sınav kağıtlarına takıldı! 📄`,
  ];
  document.getElementById('go-message').textContent = msgs[Math.floor(Math.random() * msgs.length)];

  /* Emoji & başlık */
  if (level >= 5) {
    document.getElementById('go-emoji').textContent = '🏆';
    document.getElementById('go-title').textContent = 'EFSANE KOŞU!';
  } else if (level >= 3) {
    document.getElementById('go-emoji').textContent = '😮';
    document.getElementById('go-title').textContent = 'FENA DEĞİL!';
  } else {
    document.getElementById('go-emoji').textContent = '💀';
    document.getElementById('go-title').textContent = 'OYUN BİTTİ!';
  }

  const badge = document.getElementById('new-record-badge');
  isNewRecord ? badge.classList.remove('hidden') : badge.classList.add('hidden');

  showScreen('screen-gameover');
}

/** Oyunu duraklatır / devam ettirir. */
function togglePause() {
  if (!gameRunning) return;
  gamePaused = !gamePaused;
  const overlay = document.getElementById('pause-overlay');
  if (gamePaused) {
    overlay.classList.remove('hidden');
  } else {
    overlay.classList.add('hidden');
    lastTime = performance.now(); /* Drift önle */
  }
}

/* ============================================================
   BÖLÜM 20: BUTON BAĞLAMALARI (Event Listeners)
   ============================================================ */

document.getElementById('btn-play').addEventListener('click', () => {
  initAudio();
  startGame();
});

document.getElementById('playerName').addEventListener('keydown', (e) => {
  if (e.key === 'Enter') {
    initAudio();
    startGame();
  }
  /* Hata mesajını temizle */
  document.getElementById('name-error').textContent = '';
});

document.getElementById('btn-help').addEventListener('click', () => {
  showScreen('screen-help');
});

document.getElementById('btn-help-back').addEventListener('click', () => {
  showScreen('screen-start');
});

document.getElementById('btn-resume').addEventListener('click', () => {
  togglePause();
});

document.getElementById('btn-restart').addEventListener('click', () => {
  initAudio();
  startGame();
});

document.getElementById('btn-menu').addEventListener('click', () => {
  gameRunning = false;
  if (animFrameId) cancelAnimationFrame(animFrameId);
  showScreen('screen-start');
});

/* ============================================================
   BÖLÜM 21: BAŞLANGIÇ — Yüksek Skoru Yükle & İlk Ekran
   ============================================================ */

(function init() {
  /* Kayıtlı yüksek skoru yükle */
  try {
    const saved = localStorage.getItem('finalKacis_hs');
    if (saved) {
      highScore = parseInt(saved, 10) || 0;
      document.getElementById('hs-display').textContent = highScore;
    }
  } catch (e) { /* localStorage erişilemiyorsa sessizce devam et */ }

  showScreen('screen-start');
})();
