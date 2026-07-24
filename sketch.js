// ─────────────────────────────────────────────
//  FINGER GUN GAME — The Blaster
//
//  HOW TO PLAY:
//  1. Point your gun hand index finger at a target
//  2. Flash your OTHER open palm
//     → everything FREEZES for up to 3 seconds
//  3. Curl your index finger to shoot
//     → if you wait >3s everything unfreezes
// ─────────────────────────────────────────────

(function injectML5() {
  const s = document.createElement('script');
  s.src = 'https://unpkg.com/ml5@1/dist/ml5.min.js';
  document.head.appendChild(s);
})();

let video, handPose, hands = [];

let score     = 0;
let shotCount = 0;
let targets = [], bullets = [], particles = [], bulletHoles = [];
let flashFrames = 0;

// ── State machine ─────────────────────────────
// IDLE     : everything moving, soft dot follows gun hand
// LOCKED   : palm flashed → everything frozen, 3s timer running
// FIRED    : shot fired, waiting for uncurl
// COOLDOWN : brief pause then back to IDLE
let aimState    = "IDLE";
let cooldownTimer = 0;
const COOLDOWN_FRAMES = 25;

// 3-second freeze timer (at 60fps)
const FREEZE_FRAMES = 180;
let freezeTimer = 0;

let poseLabel = "POINT & FLASH PALM";

let liveX = 0, liveY = 0;
let frozenX = 0, frozenY = 0;

// Map hand coords from video space → full-page canvas
function sx(x) { return video && video.width ? (x / video.width) * width : x; }
function sy(y) { return video && video.height ? (y / video.height) * height : y; }

// ─── Detection ───────────────────────────────

function isOpenPalm(kp) {
  if (!kp || kp.length < 21) return false;
  const pairs = [[5,8],[9,12],[13,16],[17,20]];
  for (let [mcp, tip] of pairs) {
    if (!kp[mcp] || !kp[tip]) return false;
    if (kp[tip].y > kp[mcp].y - 30) return false;
  }
  return true;
}

function isIndexCurled(kp) {
  if (!kp || !kp[5] || !kp[8]) return false;
  return kp[8].y > kp[5].y + 20;
}

// ─── Target ──────────────────────────────────

class Target {
  constructor() {
    this.x = random(80, width - 80);
    this.y = random(60, height - 60);
    this.r = random(24, 42);
    this.hit = false; this.hitTimer = 0;
    this.vx = random(-1.2, 1.2);
    this.vy = random(-0.8, 0.8);
    this.rings = floor(random(2, 4));
  }
  update(frozen) {
    if (this.hit) { this.hitTimer++; return; }
    if (frozen) return; // don't move while frozen
    this.x += this.vx; this.y += this.vy;
    if (this.x < this.r || this.x > width - this.r) this.vx *= -1;
    if (this.y < this.r || this.y > height - this.r) this.vy *= -1;
  }
  draw(frozen) {
    if (this.hit) return;
    push(); translate(this.x, this.y); noFill();
    for (let i = this.rings; i >= 1; i--) {
      // Targets turn white/grey when frozen
      let c = frozen
        ? lerpColor(color(200,200,200), color(255,255,255), i/this.rings)
        : lerpColor(color(255,60,60),   color(255,200,60),  i/this.rings);
      stroke(c); strokeWeight(1.5);
      ellipse(0, 0, this.r * 2 * (i/this.rings));
    }
    fill(frozen ? color(200,200,200) : color(255,60,60));
    noStroke(); ellipse(0,0,6);
    pop();
  }
}

// ─── Bullet ──────────────────────────────────

class Bullet {
  constructor(x, y, tx, ty) {
    this.x=x; this.y=y;
    let a=atan2(ty-y, tx-x);
    this.vx=cos(a)*18; this.vy=sin(a)*18;
    this.life=255; this.dead=false;
  }
  update() {
    this.x+=this.vx; this.y+=this.vy; this.life-=18;
    if (this.life<=0||this.x<0||this.x>width||this.y<0||this.y>height) {
      if (!this.dead) bulletHoles.push(new BulletHole(this.x,this.y));
      this.dead=true;
    }
  }
  draw() {
    push();
    let a=atan2(this.vy,this.vx);
    let x2=this.x-cos(a)*14, y2=this.y-sin(a)*14;
    stroke(255,180,40,this.life*0.4); strokeWeight(7); line(this.x,this.y,x2,y2);
    stroke(255,220,80,this.life);     strokeWeight(3); line(this.x,this.y,x2,y2);
    pop();
  }
}

// ─── Bullet Hole ─────────────────────────────

class BulletHole {
  constructor(x,y) {
    this.x=x; this.y=y; this.life=255; this.fadeDelay=120;
    this.r=random(5,9);
    this.n=floor(random(4,8));
    this.angles  = Array.from({length:this.n}, ()=>random(TWO_PI));
    this.lengths = Array.from({length:this.n}, ()=>random(6,16));
  }
  update() { if (this.fadeDelay>0){this.fadeDelay--;return;} this.life-=2; }
  draw() {
    if (this.life<=0) return;
    push(); translate(this.x,this.y); let a=this.life;
    stroke(30,30,30,a); strokeWeight(1);
    for (let i=0;i<this.n;i++)
      line(0,0,cos(this.angles[i])*this.lengths[i],sin(this.angles[i])*this.lengths[i]);
    noFill(); stroke(60,40,20,a*0.6); strokeWeight(3); ellipse(0,0,this.r*2+6);
    fill(10,10,10,a); noStroke(); ellipse(0,0,this.r*2);
    fill(80,80,80,a*0.4); ellipse(-this.r*.25,-this.r*.25,this.r*.6);
    pop();
  }
  get dead() { return this.life<=0; }
}

// ─── Particle ────────────────────────────────

class Particle {
  constructor(x,y) {
    this.x=x; this.y=y;
    let a=random(TWO_PI), spd=random(2,7);
    this.vx=cos(a)*spd; this.vy=sin(a)*spd;
    this.life=255; this.size=random(3,8);
    this.col=color(random([255,255,200]),random([100,180,60]),60);
  }
  update() { this.x+=this.vx; this.y+=this.vy; this.vy+=0.15; this.life-=12; }
  draw() {
    push(); noStroke();
    fill(red(this.col),green(this.col),blue(this.col),this.life);
    ellipse(this.x,this.y,this.size*(this.life/255));
    pop();
  }
  get dead() { return this.life<=0; }
}

// ─── Setup ───────────────────────────────────

function setup() {
  const cnv = createCanvas(window.innerWidth, window.innerHeight);
  cnv.position(0, 0);
  liveX = frozenX = width / 2;
  liveY = frozenY = height / 2;
  video = createCapture(VIDEO, { flipped: true });
  video.size(640, 480);
  video.hide();
  function tryInit() {
    if (typeof ml5==='undefined') { setTimeout(tryInit,100); return; }
    handPose = ml5.handPose({ flipped:true, maxHands:2 }, () => {
      handPose.detectStart(video, r => hands=r);
    });
  }
  tryInit();
  for (let i=0;i<4;i++) targets.push(new Target());
}

function windowResized() {
  resizeCanvas(window.innerWidth, window.innerHeight);
}

// ─── Draw ────────────────────────────────────

function draw() {
  push(); tint(255,200); image(video,0,0,width,height); pop();
  noStroke(); fill(0,0,0,110); rect(0,0,width,height);

  if (flashFrames>0) {
    fill(255,220,100,map(flashFrames,6,0,120,0));
    rect(0,0,width,height);
    flashFrames--;
  }

  // Everything is "frozen" while LOCKED or FIRED
  let frozen = (aimState === "LOCKED" || aimState === "FIRED");

  // ── Identify hands ────────────────────────
  let palmKP = null;
  let gunKP  = null;
  for (let h of hands) {
    if (isOpenPalm(h.keypoints)) palmKP = h.keypoints;
    else gunKP = h.keypoints;
  }
  if (!gunKP && !palmKP && hands.length > 0) gunKP = hands[0].keypoints;

  // ── State machine ──────────────────────────

  if (aimState === "COOLDOWN") {
    if (--cooldownTimer <= 0) {
      aimState  = "IDLE";
      poseLabel = "POINT & FLASH PALM";
    }

  } else if (aimState === "IDLE") {
    poseLabel = "POINT & FLASH PALM";
    // Track live gun hand (map from video → canvas)
    if (gunKP && gunKP[8] && video) {
      liveX = sx(gunKP[8].x);
      liveY = sy(gunKP[8].y);
    }
    // Palm flash → freeze everything
    if (palmKP) {
      frozenX    = liveX;
      frozenY    = liveY;
      aimState   = "LOCKED";
      freezeTimer = FREEZE_FRAMES;
      poseLabel  = "FROZEN";
    }

  } else if (aimState === "LOCKED") {
    poseLabel = "FROZEN — CURL TO FIRE";

    // Count down the 3-second window
    freezeTimer--;
    if (freezeTimer <= 0) {
      // Time's up — unfreeze without shooting
      aimState  = "IDLE";
      poseLabel = "POINT & FLASH PALM";
    }

    // Watch for curl on any hand
    let curled = false;
    for (let h of hands) {
      if (isIndexCurled(h.keypoints)) { curled = true; break; }
    }
    if (curled) {
      aimState  = "FIRED";
      poseLabel = "BANG!";
      shoot(frozenX, frozenY);
    }

  } else if (aimState === "FIRED") {
    poseLabel = "BANG!";
    // Wait for uncurl
    let stillCurled = false;
    for (let h of hands) {
      if (isIndexCurled(h.keypoints)) { stillCurled = true; break; }
    }
    if (!stillCurled) {
      aimState      = "COOLDOWN";
      cooldownTimer = COOLDOWN_FRAMES;
    }
  }

  // Draw skeletons
  for (let h of hands) drawHandSkeleton(h.keypoints);

  // Soft aiming dot in IDLE
  if (aimState === "IDLE") {
    push();
    noFill(); stroke(255,60,60,90); strokeWeight(1.5); ellipse(liveX,liveY,24,24);
    fill(255,60,60,90); noStroke(); ellipse(liveX,liveY,5);
    pop();
  }

  // ── Bullet holes ──
  for (let h of bulletHoles) { h.update(); h.draw(); }
  bulletHoles = bulletHoles.filter(h=>!h.dead);

  // ── Targets (pass frozen flag) ──
  for (let t of targets) { t.update(frozen); t.draw(frozen); }
  targets = targets.filter(t=>!(t.hit&&t.hitTimer>20));
  while (targets.length<4) targets.push(new Target());

  // ── Bullets ──
  for (let b of bullets) {
    b.update(); b.draw();
    if (!b.dead) {
      for (let t of targets) {
        if (!t.hit && dist(b.x,b.y,t.x,t.y) < t.r) {
          t.hit=true; score++;
          bulletHoles.push(new BulletHole(b.x,b.y));
          spawnParticles(t.x,t.y);
          b.dead=true; flashFrames=4;
        }
      }
    }
  }
  bullets = bullets.filter(b=>!b.dead);

  // ── Particles ──
  for (let p of particles) { p.update(); p.draw(); }
  particles = particles.filter(p=>!p.dead);

  // Full crosshair when frozen
  if (frozen || aimState === "COOLDOWN") {
    drawCrosshair(frozenX, frozenY);
  }

  // Freeze timer bar — shown while LOCKED
  if (aimState === "LOCKED") {
    drawTimerBar(freezeTimer, FREEZE_FRAMES);
  }

  drawHUD();
}

// ─── Shoot ───────────────────────────────────

function shoot(x, y) {
  shotCount++;
  let ox = width / 2, oy = height / 2;
  bullets.push(new Bullet(ox, oy, x, y));
  bulletHoles.push(new BulletHole(x, y));
  flashFrames = 6;
  spawnParticles(x, y);
  for (let i=0;i<4;i++) particles.push(new Particle(ox, oy));

  // Immediate hit check at frozen position
  for (let t of targets) {
    if (!t.hit && dist(x, y, t.x, t.y) < t.r) {
      t.hit = true; score++;
      spawnParticles(t.x, t.y);
      flashFrames = 8;
    }
  }
}

function spawnParticles(x,y) {
  for (let i=0;i<18;i++) particles.push(new Particle(x,y));
}

// ─── Timer bar ───────────────────────────────

function drawTimerBar(current, total) {
  let barW = width - 40;
  let barH = 5;
  let x    = 20;
  let y    = height - 16;
  let pct  = current / total;

  // Background
  noStroke(); fill(0, 0, 0, 120);
  rect(x, y, barW, barH, 3);

  // Fill — green → yellow → red as time runs out
  let barColor = lerpColor(color(255,60,60), color(80,255,120), pct);
  fill(barColor);
  rect(x, y, barW * pct, barH, 3);

  // Label
  textFont('monospace'); textSize(10); noStroke();
  fill(0,0,0,160); text("TIME TO SHOOT", x+1, y-4);
  fill(barColor);  text("TIME TO SHOOT", x,   y-5);
}

// ─── HUD ─────────────────────────────────────

function drawHUD() {
  textFont('monospace'); textSize(13); noStroke();

  let poseColor = poseLabel.startsWith("BANG")    ? color(255,220,60)  :
                  poseLabel.startsWith("FROZEN")  ? color(80,255,120)  :
                                                    color(255,120,60);

  fill(0,0,0,160); text("STATE: "+poseLabel, 14, 24);
  fill(poseColor);  text("STATE: "+poseLabel, 13, 23);

  let sc="SCORE: "+score;
  fill(0,0,0,160); text(sc, width-textWidth(sc)-12, 24);
  fill(255,60,60);  text(sc, width-textWidth(sc)-13, 23);

  let sh="SHOTS: "+shotCount;
  fill(0,0,0,160);   text(sh, width-textWidth(sh)-12, 44);
  fill(200,180,100); text(sh, width-textWidth(sh)-13, 43);
}

// ─── Crosshair ───────────────────────────────

function drawCrosshair(x,y) {
  let sz=22, gap=6;
  push(); translate(x,y);
  noFill(); stroke(255,60,60,50); strokeWeight(4); ellipse(0,0,sz*2+6);
  stroke(255,60,60,220); strokeWeight(1.5);
  ellipse(0,0,sz*2);
  line(-(sz+4),0,-gap,0); line(gap,0,sz+4,0);
  line(0,-(sz+4),0,-gap); line(0,gap,0,sz+4);
  fill(255,60,60,200); noStroke(); ellipse(0,0,4);
  pop();
}

// ─── Hand skeleton ───────────────────────────

function drawHandSkeleton(kp) {
  const conn=[
    [0,1],[1,2],[2,3],[3,4],
    [0,5],[5,6],[6,7],[7,8],
    [5,9],[9,10],[10,11],[11,12],
    [9,13],[13,14],[14,15],[15,16],
    [13,17],[17,18],[18,19],[19,20],[0,17]
  ];
  push();
  stroke(255,255,255,30); strokeWeight(1);
  for (let [a,b] of conn)
    if (kp[a]&&kp[b]) line(sx(kp[a].x),sy(kp[a].y),sx(kp[b].x),sy(kp[b].y));
  fill(255,255,255,60); noStroke();
  for (let i of [4,8,12,16,20])
    if (kp[i]) ellipse(sx(kp[i].x),sy(kp[i].y),6);
  pop();
}
