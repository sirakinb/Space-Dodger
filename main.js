import * as THREE from 'https://cdn.jsdelivr.net/npm/three@0.158.0/build/three.module.js';

const canvas = document.getElementById('gameCanvas');
const scoreLabel = document.getElementById('score');
const statusLabel = document.getElementById('status');
const startButton = document.getElementById('startButton');
const pauseButton = document.getElementById('pauseButton');
const instructionsOverlay = document.getElementById('instructions');
const powerFill = document.getElementById('powerFill');
const gameOverOverlay = document.getElementById('gameOver');
const restartButton = document.getElementById('restartButton');
const finalScoreLabel = document.getElementById('finalScore');

const scene = new THREE.Scene();
scene.background = new THREE.Color('#020617');
scene.fog = new THREE.Fog('#020617', 18, 140);

const camera = new THREE.PerspectiveCamera(58, window.innerWidth / window.innerHeight, 0.1, 220);
camera.position.set(0, 5, 26);
camera.lookAt(0, 0, 0);

const renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.shadowMap.enabled = true;

const clock = new THREE.Clock();
let isRunning = false;
let isPaused = false;
let score = 0;

const PLAYER_DEPTH = 10;
const lanes = [-6, -3, 0, 3, 6];
const POWER_MAX = 100;
const IMPACT_DAMAGE = 25;
const GRAZE_DAMAGE = 16;

const player = {
  mesh: null,
  laneIndex: Math.floor(lanes.length / 2),
  targetX: lanes[Math.floor(lanes.length / 2)],
  speed: 12,
  cooldown: 0.22,
  cooldownRemaining: 0,
  radius: 0.85,
  baseRotation: new THREE.Euler(Math.PI, 0, Math.PI),
  attitude: { yaw: 0, pitch: 0, roll: 0 },
};
let power = POWER_MAX;

const spawnState = {
  timer: 0,
  interval: 1.25,
  difficultyTimer: 0,
};

const fuelSpawn = {
  timer: 0,
  next: 9,
};

const POWER_RESTORE_RANGE = [22, 34];

const AudioCtx = typeof window !== 'undefined' ? window.AudioContext || window.webkitAudioContext : null;

const audioEngine = {
  context: null,
  master: null,
  sources: [],
  playing: false,
  init() {
    if (!AudioCtx) return;
    if (!this.context) {
      this.context = new AudioCtx();
      this.master = this.context.createGain();
      this.master.gain.value = 0;
      this.master.connect(this.context.destination);
    }
  },
  playAmbience() {
    if (!AudioCtx) return;
    this.init();
    if (!this.context || !this.master) return;

    if (this.context.state === 'suspended') {
      this.context.resume();
    }

    this.stopAmbience(true);

    const ctx = this.context;
    const padOsc = ctx.createOscillator();
    padOsc.type = 'sine';
    padOsc.frequency.value = 196; // G3
    const padGain = ctx.createGain();
    padGain.gain.value = 0.045;

    const harmonyOsc = ctx.createOscillator();
    harmonyOsc.type = 'triangle';
    harmonyOsc.frequency.value = 246.94; // B3
    const harmonyGain = ctx.createGain();
    harmonyGain.gain.value = 0.032;

    const shimmerOsc = ctx.createOscillator();
    shimmerOsc.type = 'sine';
    shimmerOsc.frequency.value = 392; // G4
    const shimmerGain = ctx.createGain();
    shimmerGain.gain.value = 0.018;

    const noiseBuffer = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate);
    const data = noiseBuffer.getChannelData(0);
    for (let i = 0; i < data.length; i++) {
      data[i] = Math.random() * 2 - 1;
    }
    const noiseSource = ctx.createBufferSource();
    noiseSource.buffer = noiseBuffer;
    noiseSource.loop = true;
    const noiseGain = ctx.createGain();
    noiseGain.gain.value = 0.008;

    const padLfo = ctx.createOscillator();
    padLfo.type = 'sine';
    padLfo.frequency.value = 0.09;
    const padLfoGain = ctx.createGain();
    padLfoGain.gain.value = 0.015;
    padLfo.connect(padLfoGain);
    padLfoGain.connect(padGain.gain);
    padLfoGain.connect(harmonyGain.gain);

    const shimmerLfo = ctx.createOscillator();
    shimmerLfo.type = 'sawtooth';
    shimmerLfo.frequency.value = 0.18;
    const shimmerLfoGain = ctx.createGain();
    shimmerLfoGain.gain.value = 0.02;
    shimmerLfo.connect(shimmerLfoGain);
    shimmerLfoGain.connect(shimmerGain.gain);

    padOsc.connect(padGain).connect(this.master);
    harmonyOsc.connect(harmonyGain).connect(this.master);
    shimmerOsc.connect(shimmerGain).connect(this.master);
    noiseSource.connect(noiseGain).connect(this.master);

    padOsc.start();
    harmonyOsc.start();
    shimmerOsc.start();
    noiseSource.start();
    padLfo.start();
    shimmerLfo.start();

    this.sources = [
      padOsc,
      harmonyOsc,
      shimmerOsc,
      noiseSource,
      padLfo,
      shimmerLfo,
      padGain,
      harmonyGain,
      shimmerGain,
      noiseGain,
    ];
    this.playing = true;
    this.setLevel(1);
  },
  setLevel(level) {
    if (!this.master || !this.context) return;
    const now = this.context.currentTime;
    this.master.gain.cancelScheduledValues(now);
    const target = THREE.MathUtils.clamp(level, 0, 1) * 0.16;
    this.master.gain.setTargetAtTime(target, now, 0.8);
  },
  stopAmbience(immediate = false) {
    if (!this.playing || !this.context || !this.master) return;

    const now = this.context.currentTime;
    const stopTime = immediate ? now + 0.05 : now + 1.2;
    this.master.gain.cancelScheduledValues(now);
    this.master.gain.linearRampToValueAtTime(0, stopTime);

    this.sources.forEach((node) => {
      if (!node) return;
      try {
        if (typeof node.stop === 'function') {
          node.stop(stopTime);
        }
        node.disconnect?.();
      } catch (err) {
        /* no-op */
      }
    });

    this.sources = [];
    this.playing = false;
  },
};

const asteroids = [];
const missiles = [];
const fuelCells = [];
const transientEffects = [];
let starfield = null;

init();

function init() {
  setupLights();
  starfield = createStarfield();
  scene.add(starfield);
  createPlayerShip();
  registerEvents();
  resize();
  updatePowerBar();
  window.addEventListener('resize', resize);
  renderer.render(scene, camera);
}

function setupLights() {
  const ambient = new THREE.AmbientLight('#94a3b8', 0.5);
  scene.add(ambient);

  const keyLight = new THREE.DirectionalLight('#cbd5f5', 1.1);
  keyLight.position.set(6, 14, 10);
  keyLight.castShadow = true;
  keyLight.shadow.mapSize.set(1024, 1024);
  keyLight.shadow.camera.near = 2;
  keyLight.shadow.camera.far = 50;
  scene.add(keyLight);

  const rimLight = new THREE.DirectionalLight('#38bdf8', 0.5);
  rimLight.position.set(-4, -5, -8);
  scene.add(rimLight);
}

function createStarfield() {
  const count = 1400;
  const geometry = new THREE.BufferGeometry();
  const positions = new Float32Array(count * 3);
  const speeds = new Float32Array(count);

  for (let i = 0; i < count; i++) {
    positions[i * 3] = THREE.MathUtils.randFloatSpread(90);
    positions[i * 3 + 1] = THREE.MathUtils.randFloatSpread(90);
    positions[i * 3 + 2] = THREE.MathUtils.randFloat(-140, 10);
    speeds[i] = THREE.MathUtils.randFloat(12, 28);
  }

  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute('speed', new THREE.BufferAttribute(speeds, 1));

  const material = new THREE.PointsMaterial({
    size: 0.32,
    color: '#94a3b8',
    transparent: true,
    opacity: 0.85,
    depthWrite: false,
  });

  const stars = new THREE.Points(geometry, material);
  stars.matrixAutoUpdate = false;
  return stars;
}

function animateStarfield(delta) {
  if (!starfield) return;
  const positions = starfield.geometry.attributes.position;
  const speeds = starfield.geometry.attributes.speed;

  for (let i = 0; i < positions.count; i++) {
    const index = i * 3 + 2;
    positions.array[index] += speeds.array[i] * delta;
    if (positions.array[index] > 12) {
      positions.array[i * 3] = THREE.MathUtils.randFloatSpread(90);
      positions.array[i * 3 + 1] = THREE.MathUtils.randFloatSpread(90);
      positions.array[index] = THREE.MathUtils.randFloat(-140, -60);
      speeds.array[i] = THREE.MathUtils.randFloat(12, 28);
    }
  }
  positions.needsUpdate = true;
}

function createPlayerShip() {
  const bodyGeometry = new THREE.CapsuleGeometry(0.6, 3, 6, 12);
  const wingGeometry = new THREE.BoxGeometry(3.8, 0.2, 1.6);
  const engineGeometry = new THREE.ConeGeometry(0.5, 1.5, 18);

  const hullMaterial = new THREE.MeshStandardMaterial({
    color: '#38bdf8',
    metalness: 0.68,
    roughness: 0.22,
    emissive: '#1d4ed8',
    emissiveIntensity: 0.35,
  });

  const wingMaterial = new THREE.MeshStandardMaterial({
    color: '#0ea5e9',
    metalness: 0.55,
    roughness: 0.35,
  });

  const engineMaterial = new THREE.MeshStandardMaterial({
    color: '#f97316',
    emissive: '#fb923c',
    emissiveIntensity: 0.9,
    metalness: 0.4,
    roughness: 0.4,
  });

  const body = new THREE.Mesh(bodyGeometry, hullMaterial);
  body.castShadow = true;
  body.receiveShadow = true;

  const wing = new THREE.Mesh(wingGeometry, wingMaterial);
  wing.position.set(0, -0.3, 0);
  wing.castShadow = true;
  body.add(wing);

  const engine = new THREE.Mesh(engineGeometry, engineMaterial);
  engine.rotation.x = Math.PI;
  engine.position.set(0, -2.1, 0);
  body.add(engine);

  body.position.set(lanes[player.laneIndex], -2, PLAYER_DEPTH);

  scene.add(body);
  player.mesh = body;
  player.mesh.rotation.copy(player.baseRotation);
}

function registerEvents() {
  window.addEventListener('keydown', (event) => {
    if (!isRunning) return;

    if (event.code === 'Escape' || event.code === 'KeyP') {
      togglePause();
      return;
    }

    if (isPaused) return;

    switch (event.code) {
      case 'ArrowLeft':
        if (!event.repeat) shiftLane(-1);
        break;
      case 'ArrowRight':
        if (!event.repeat) shiftLane(1);
        break;
      case 'Space':
        fireMissile();
        break;
      default:
        break;
    }
  });

  startButton.addEventListener('click', () => {
    if (isRunning) return;
    startGame();
    instructionsOverlay.classList.add('fade-out');
    setTimeout(() => {
      instructionsOverlay.classList.add('hidden');
      instructionsOverlay.classList.remove('fade-out');
    }, 620);
  });

  pauseButton.addEventListener('click', () => {
    togglePause();
  });

  restartButton.addEventListener('click', () => {
    if (isRunning) return;
    gameOverOverlay.classList.add('hidden');
    startGame();
  });
}

function shiftLane(offset) {
  const targetIndex = THREE.MathUtils.clamp(player.laneIndex + offset, 0, lanes.length - 1);
  if (targetIndex === player.laneIndex) return;
  player.laneIndex = targetIndex;
  player.targetX = lanes[player.laneIndex];
}

function togglePause(forceState) {
  if (!isRunning) return;
  const nextState = forceState !== undefined ? forceState : !isPaused;
  if (nextState === isPaused) return;

  isPaused = nextState;
  pauseButton.textContent = isPaused ? 'Resume' : 'Pause';

  if (isPaused) {
    clock.stop();
    statusLabel.textContent = 'Systems on standby';
    statusLabel.style.color = '#38bdf8';
    statusLabel.style.opacity = '1';
    audioEngine.setLevel(0.25);
  } else {
    clock.start();
    clock.getDelta();
    statusLabel.style.opacity = '0.65';
    audioEngine.setLevel(1);
  }
}

function startGame() {
  score = 0;
  updateScore();
  statusLabel.textContent = '';
  statusLabel.style.opacity = '0.85';
  statusLabel.style.color = '#38bdf8';
  gameOverOverlay.classList.add('hidden');

  power = POWER_MAX;
  updatePowerBar();
  isPaused = false;
  pauseButton.textContent = 'Pause';

  missiles.forEach((missile) => scene.remove(missile.mesh));
  asteroids.forEach((asteroid) => scene.remove(asteroid.mesh));
  transientEffects.forEach((effect) => effect.dispose?.());
  fuelCells.forEach((fuel) => scene.remove(fuel.mesh));

  missiles.length = 0;
  asteroids.length = 0;
  transientEffects.length = 0;
  fuelCells.length = 0;

  spawnState.timer = 0;
  spawnState.interval = 1.25;
  spawnState.difficultyTimer = 0;
  fuelSpawn.timer = 0;
  fuelSpawn.next = THREE.MathUtils.randFloat(6.5, 12.5);

  player.laneIndex = Math.floor(lanes.length / 2);
  player.targetX = lanes[player.laneIndex];
  player.cooldownRemaining = 0;
  player.attitude.yaw = 0;
  player.attitude.pitch = 0;
  player.attitude.roll = 0;

  if (player.mesh) {
    player.mesh.position.set(player.targetX, -2, PLAYER_DEPTH);
    player.mesh.rotation.copy(player.baseRotation);
  }

  isRunning = true;
  clock.elapsedTime = 0;
  clock.start();
  clock.getDelta();
  audioEngine.playAmbience();
  audioEngine.setLevel(1);
  renderer.setAnimationLoop(gameLoop);
}

function gameLoop() {
  if (!isRunning) {
    renderer.render(scene, camera);
    return;
  }

  if (isPaused) {
    renderer.render(scene, camera);
    return;
  }

  const delta = Math.min(clock.getDelta(), 0.045);

  animateStarfield(delta);
  updatePlayer(delta);
  updateMissiles(delta);
  updateAsteroids(delta);
  updateFuelCells(delta);
  updateEffects(delta);
  handleSpawning(delta);

  renderer.render(scene, camera);
}

function updatePlayer(delta) {
  if (!player.mesh) return;

  player.mesh.position.x = THREE.MathUtils.damp(player.mesh.position.x, player.targetX, 6, delta);
  player.mesh.position.z = THREE.MathUtils.damp(player.mesh.position.z, PLAYER_DEPTH, 5, delta);

  const offset = player.targetX - player.mesh.position.x;
  const targetYaw = offset * 0.09;
  const targetRoll = targetYaw * -1.6;
  const targetPitch = Math.abs(targetYaw) * -0.35;

  player.attitude.yaw = THREE.MathUtils.damp(player.attitude.yaw, targetYaw, 8, delta);
  player.attitude.roll = THREE.MathUtils.damp(player.attitude.roll, targetRoll, 9, delta);
  player.attitude.pitch = THREE.MathUtils.damp(player.attitude.pitch, targetPitch, 7, delta);

  player.mesh.rotation.set(
    player.baseRotation.x + player.attitude.pitch,
    player.baseRotation.y + player.attitude.yaw,
    player.baseRotation.z + player.attitude.roll
  );

  if (player.cooldownRemaining > 0) {
    player.cooldownRemaining = Math.max(0, player.cooldownRemaining - delta);
  }
}

function fireMissile() {
  if (player.cooldownRemaining > 0 || !player.mesh) return;
  player.cooldownRemaining = player.cooldown;

  const geometry = new THREE.CylinderGeometry(0.2, 0.12, 1.8, 12);
  const material = new THREE.MeshStandardMaterial({
    color: '#ef4444',
    emissive: '#991b1b',
    emissiveIntensity: 1.4,
    metalness: 0.32,
    roughness: 0.2,
  });

  const missileMesh = new THREE.Mesh(geometry, material);
  missileMesh.rotation.z = Math.PI / 2;
  missileMesh.castShadow = true;

  missileMesh.position.copy(player.mesh.position);
  missileMesh.position.y += 0.35;
  missileMesh.position.z -= 1.2;

  scene.add(missileMesh);
  missiles.push({
    mesh: missileMesh,
    velocity: new THREE.Vector3(0, 0, -60),
    radius: 0.45,
  });
}

function updateMissiles(delta) {
  for (let i = missiles.length - 1; i >= 0; i--) {
    const missile = missiles[i];
    missile.mesh.position.addScaledVector(missile.velocity, delta);

    if (missile.mesh.position.z < -140) {
      scene.remove(missile.mesh);
      missiles.splice(i, 1);
      continue;
    }

    for (let j = asteroids.length - 1; j >= 0; j--) {
      const asteroid = asteroids[j];
      const distance = missile.mesh.position.distanceTo(asteroid.mesh.position);
      if (distance < missile.radius + asteroid.missileRadius) {
        asteroid.hp -= 1;
        hitAsteroid(asteroid);

        scene.remove(missile.mesh);
        missiles.splice(i, 1);

        if (asteroid.hp <= 0) {
          destroyAsteroid(j);
        }
        break;
      }
    }
  }
}

function hitAsteroid(asteroid) {
  asteroid.mesh.material.emissiveIntensity = 0.75;
  asteroid.mesh.material.emissive = new THREE.Color('#f87171');
  asteroid.mesh.scale.setScalar(1 + Math.min(0.08, (asteroid.maxHp - asteroid.hp) * 0.02));
  setTimeout(() => {
    if (!asteroid.mesh) return;
    asteroid.mesh.material.emissiveIntensity = 0.25;
    asteroid.mesh.material.emissive = new THREE.Color('#1e293b');
    asteroid.mesh.scale.setScalar(1);
  }, 90);
}

function destroyAsteroid(index) {
  const asteroid = asteroids[index];
  addScore(asteroid.score);
  spawnExplosion(asteroid.mesh.position.clone(), asteroid.missileRadius * 1.4);
  scene.remove(asteroid.mesh);
  asteroid.mesh = null;
  asteroids.splice(index, 1);
}

function spawnExplosion(position, size) {
  const shardGeometry = new THREE.SphereGeometry(Math.max(0.08, size * 0.14), 8, 8);
  const shards = [];

  for (let i = 0; i < 16; i++) {
    const material = new THREE.MeshBasicMaterial({
      color: new THREE.Color('#fb923c').offsetHSL(THREE.MathUtils.randFloat(-0.08, 0.08), 0, THREE.MathUtils.randFloat(-0.15, 0.1)),
      transparent: true,
      opacity: 1,
    });

    const shard = new THREE.Mesh(shardGeometry, material);
    shard.position.copy(position);
    scene.add(shard);
    shards.push({
      mesh: shard,
      velocity: new THREE.Vector3(
        THREE.MathUtils.randFloatSpread(6),
        THREE.MathUtils.randFloatSpread(6),
        THREE.MathUtils.randFloatSpread(6)
      ),
      life: THREE.MathUtils.randFloat(0.35, 0.55),
    });
  }

  transientEffects.push({
    shards,
    update(delta) {
      for (let i = shards.length - 1; i >= 0; i--) {
        const shard = shards[i];
        shard.life -= delta;
        shard.mesh.position.addScaledVector(shard.velocity, delta * 8);
        shard.mesh.material.opacity = Math.max(0, shard.life * 1.8);
        if (shard.life <= 0) {
          scene.remove(shard.mesh);
          shards.splice(i, 1);
        }
      }
      return shards.length > 0;
    },
    dispose() {
      shards.forEach((shard) => scene.remove(shard.mesh));
      shards.length = 0;
    },
  });
}

function spawnFuelBurst(position) {
  const shardGeometry = new THREE.SphereGeometry(0.12, 8, 8);
  const shards = [];

  for (let i = 0; i < 12; i++) {
    const material = new THREE.MeshBasicMaterial({
      color: new THREE.Color('#38bdf8').offsetHSL(THREE.MathUtils.randFloat(-0.05, 0.05), 0, THREE.MathUtils.randFloat(-0.1, 0.15)),
      transparent: true,
      opacity: 1,
    });

    const shard = new THREE.Mesh(shardGeometry, material);
    shard.position.copy(position);
    scene.add(shard);
    shards.push({
      mesh: shard,
      velocity: new THREE.Vector3(
        THREE.MathUtils.randFloatSpread(3),
        THREE.MathUtils.randFloatSpread(3),
        THREE.MathUtils.randFloatSpread(3)
      ),
      life: THREE.MathUtils.randFloat(0.4, 0.6),
    });
  }

  transientEffects.push({
    shards,
    update(delta) {
      for (let i = shards.length - 1; i >= 0; i--) {
        const shard = shards[i];
        shard.life -= delta;
        shard.mesh.position.addScaledVector(shard.velocity, delta * 6);
        shard.mesh.material.opacity = Math.max(0, shard.life * 1.6);
        if (shard.life <= 0) {
          scene.remove(shard.mesh);
          shards.splice(i, 1);
        }
      }
      return shards.length > 0;
    },
    dispose() {
      shards.forEach((shard) => scene.remove(shard.mesh));
      shards.length = 0;
    },
  });
}

function updateAsteroids(delta) {
  for (let i = asteroids.length - 1; i >= 0; i--) {
    const asteroid = asteroids[i];
    asteroid.mesh.position.addScaledVector(asteroid.velocity, delta);
    asteroid.mesh.rotation.x += asteroid.spin.x * delta;
    asteroid.mesh.rotation.y += asteroid.spin.y * delta;
    asteroid.mesh.rotation.z += asteroid.spin.z * delta;

    if (player.mesh) {
      const dx = asteroid.mesh.position.x - player.mesh.position.x;
      const dy = asteroid.mesh.position.y - player.mesh.position.y;
      const depthSpan = Math.abs(asteroid.mesh.position.z - player.mesh.position.z);
      const planarDistance = Math.hypot(dx, dy);

      if (depthSpan < asteroid.impactDepth && planarDistance < asteroid.impactRadius + player.radius) {
        handlePlayerCollision(asteroid, i);
        continue;
      }
    }

    if (asteroid.mesh.position.z > 24) {
      triggerImpact();
      scene.remove(asteroid.mesh);
      asteroid.mesh = null;
      asteroids.splice(i, 1);
      continue;
    }
  }
}

function updateEffects(delta) {
  for (let i = transientEffects.length - 1; i >= 0; i--) {
    const effect = transientEffects[i];
    const alive = effect.update(delta);
    if (!alive) {
      effect.dispose?.();
      transientEffects.splice(i, 1);
    }
  }
}

function updateFuelCells(delta) {
  for (let i = fuelCells.length - 1; i >= 0; i--) {
    const fuel = fuelCells[i];
    fuel.mesh.position.addScaledVector(fuel.velocity, delta);
    fuel.mesh.rotation.x += fuel.spin.x * delta;
    fuel.mesh.rotation.y += fuel.spin.y * delta;
    fuel.mesh.rotation.z += fuel.spin.z * delta;

    if (player.mesh) {
      const distance = fuel.mesh.position.distanceTo(player.mesh.position);
      if (distance < fuel.radius + player.radius) {
        collectFuel(fuel, i);
        continue;
      }
    }

    if (fuel.mesh.position.z > 24) {
      scene.remove(fuel.mesh);
      fuel.mesh = null;
      fuelCells.splice(i, 1);
    }
  }
}

function collectFuel(fuel, index) {
  const position = fuel.mesh.position.clone();
  scene.remove(fuel.mesh);
  fuel.mesh = null;
  fuelCells.splice(index, 1);

  spawnFuelBurst(position);

  const before = power;
  changePower(fuel.value);
  const gained = Math.max(0, power - before);

  if (!isRunning) {
    return;
  }

  statusLabel.textContent = gained > 0 ? `Fuel collected! +${gained} power` : 'Power reserves already full';
  statusLabel.style.color = gained > 0 ? '#4ade80' : '#38bdf8';
  statusLabel.style.opacity = '1';
  setTimeout(() => {
    if (!isRunning || isPaused) return;
    statusLabel.style.opacity = '0.65';
  }, 1100);
}

function handlePlayerCollision(asteroid, index) {
  const damage = Math.round(IMPACT_DAMAGE + asteroid.impactRadius * 12);
  const fatal = power - damage <= 0;

  if (!fatal) {
    spawnExplosion(asteroid.mesh.position.clone(), asteroid.missileRadius * 1.2);
  }

  scene.remove(asteroid.mesh);
  asteroid.mesh = null;
  asteroids.splice(index, 1);

  changePower(-damage, 'Power reserves depleted! Mission failed.');

  if (!isRunning) {
    statusLabel.textContent = 'Power reserves depleted! Mission failed.';
    statusLabel.style.color = '#f87171';
    statusLabel.style.opacity = '1';
    return;
  }

  statusLabel.textContent = `Direct hit! -${damage} power`;
  statusLabel.style.color = '#f87171';
  statusLabel.style.opacity = '1';
  setTimeout(() => {
    if (!isRunning || isPaused) return;
    statusLabel.style.opacity = '0.65';
  }, 1200);
}

function triggerImpact() {
  changePower(-GRAZE_DAMAGE, 'Power reserves depleted! Mission failed.');

  if (!isRunning) {
    statusLabel.textContent = 'Power reserves depleted! Mission failed.';
    statusLabel.style.color = '#f87171';
    statusLabel.style.opacity = '1';
    return;
  }

  statusLabel.textContent = `Asteroid slipped by! -${GRAZE_DAMAGE} power`;
  statusLabel.style.color = '#f87171';
  statusLabel.style.opacity = '1';
  setTimeout(() => {
    if (!isRunning || isPaused) return;
    statusLabel.style.opacity = '0.65';
  }, 1200);
}

function handleSpawning(delta) {
  spawnState.timer += delta;
  spawnState.difficultyTimer += delta;
  fuelSpawn.timer += delta;

  if (spawnState.difficultyTimer > 14 && spawnState.interval > 0.55) {
    spawnState.interval = Math.max(0.55, spawnState.interval - 0.08);
    spawnState.difficultyTimer = 0;
  }

  if (spawnState.timer >= spawnState.interval) {
    spawnAsteroid();
    spawnState.timer = 0;
  }

  if (fuelSpawn.timer >= fuelSpawn.next) {
    spawnFuelCell();
    fuelSpawn.timer = 0;
    fuelSpawn.next = THREE.MathUtils.randFloat(6.5, 12.5);
  }
}

function spawnAsteroid() {
  const size = THREE.MathUtils.randFloat(0.9, 2.5);
  const detail = THREE.MathUtils.randInt(1, 2);
  const geometry = new THREE.IcosahedronGeometry(size, detail);
  const material = new THREE.MeshStandardMaterial({
    color: new THREE.Color('#94a3b8').offsetHSL(THREE.MathUtils.randFloat(-0.05, 0.05), 0, THREE.MathUtils.randFloat(-0.2, 0.2)),
    roughness: 0.92,
    metalness: 0.08,
    flatShading: true,
    emissive: '#1e293b',
    emissiveIntensity: 0.25,
  });

  const mesh = new THREE.Mesh(geometry, material);
  mesh.castShadow = true;
  mesh.receiveShadow = true;

  const hp = THREE.MathUtils.randInt(2, 5);
  const speed = THREE.MathUtils.randFloat(18, 30);
  const laneIndex = THREE.MathUtils.randInt(0, lanes.length - 1);
  const laneSpread = THREE.MathUtils.randFloatSpread(0.75);

  const baseY = player.mesh ? player.mesh.position.y : -2;
  mesh.position.set(
    lanes[laneIndex] + laneSpread,
    baseY + THREE.MathUtils.randFloat(-0.55, 0.55),
    -THREE.MathUtils.randFloat(60, 90)
  );

  scene.add(mesh);
  asteroids.push({
    mesh,
    missileRadius: size * 0.9,
    impactRadius: size * 0.6,
    impactDepth: Math.max(2.2, size * 1.2),
    hp,
    maxHp: hp,
    score: 60 + hp * 15,
    velocity: new THREE.Vector3(
      THREE.MathUtils.randFloatSpread(0.6),
      THREE.MathUtils.randFloatSpread(0.35),
      speed
    ),
    spin: new THREE.Vector3(
      THREE.MathUtils.randFloat(-1.2, 1.2),
      THREE.MathUtils.randFloat(-1.2, 1.2),
      THREE.MathUtils.randFloat(-1.2, 1.2)
    ),
  });
}

function spawnFuelCell() {
  const capsuleGeometry = new THREE.CapsuleGeometry(0.32, 0.9, 6, 12);
  const capsuleMaterial = new THREE.MeshStandardMaterial({
    color: '#facc15',
    emissive: '#fb923c',
    emissiveIntensity: 0.85,
    metalness: 0.35,
    roughness: 0.35,
  });

  const ringGeometry = new THREE.TorusGeometry(0.52, 0.08, 14, 28);
  const ringMaterial = new THREE.MeshStandardMaterial({
    color: '#38bdf8',
    emissive: '#22d3ee',
    emissiveIntensity: 0.6,
    metalness: 0.5,
    roughness: 0.25,
  });

  const pod = new THREE.Mesh(capsuleGeometry, capsuleMaterial);
  pod.castShadow = true;
  pod.receiveShadow = true;

  const ring = new THREE.Mesh(ringGeometry, ringMaterial);
  ring.rotation.x = Math.PI / 2;
  ring.castShadow = false;
  pod.add(ring);

  const container = new THREE.Group();
  container.add(pod);

  const laneIndex = THREE.MathUtils.randInt(0, lanes.length - 1);
  const baseY = player.mesh ? player.mesh.position.y : -2;
  container.position.set(
    lanes[laneIndex] + THREE.MathUtils.randFloatSpread(0.55),
    baseY + THREE.MathUtils.randFloat(-0.45, 0.45),
    -THREE.MathUtils.randFloat(45, 70)
  );

  const velocity = new THREE.Vector3(
    THREE.MathUtils.randFloatSpread(0.35),
    THREE.MathUtils.randFloatSpread(0.25),
    THREE.MathUtils.randFloat(14, 20)
  );

  const spin = new THREE.Vector3(
    THREE.MathUtils.randFloat(-1.2, 1.2),
    THREE.MathUtils.randFloat(-1.5, 1.5),
    THREE.MathUtils.randFloat(-1.2, 1.2)
  );

  const value = THREE.MathUtils.randInt(POWER_RESTORE_RANGE[0], POWER_RESTORE_RANGE[1]);

  scene.add(container);
  fuelCells.push({
    mesh: container,
    velocity,
    spin,
    radius: 0.95,
    value,
  });
}

function addScore(points) {
  score += points;
  updateScore();
  statusLabel.textContent = `Asteroid crushed! +${points}`;
  statusLabel.style.color = '#38bdf8';
  statusLabel.style.opacity = '1';
  setTimeout(() => {
    statusLabel.style.opacity = '0.6';
  }, 1100);
}

function updateScore() {
  scoreLabel.textContent = `Score: ${score}`;
}

function updatePowerBar() {
  const ratio = THREE.MathUtils.clamp(power / POWER_MAX, 0, 1);
  powerFill.style.width = `${Math.round(ratio * 100)}%`;

  const hue = THREE.MathUtils.lerp(0, 195, ratio);
  const hueSecondary = Math.min(210, hue + 15);
  powerFill.style.background = `linear-gradient(90deg, hsl(${hue}deg, 85%, 55%), hsl(${hueSecondary}deg, 80%, 65%))`;
}

function changePower(amount, depletedMessage) {
  power = THREE.MathUtils.clamp(power + amount, 0, POWER_MAX);
  updatePowerBar();

  if (power <= 0) {
    handleGameOver(depletedMessage || 'Power reserves depleted. Mission failed.');
  }

  return power;
}

function handleGameOver(reason) {
  if (!isRunning) return;

  isRunning = false;
  isPaused = false;
  clock.stop();

  pauseButton.textContent = 'Pause';
  statusLabel.textContent = reason;
  statusLabel.style.color = '#f87171';
  statusLabel.style.opacity = '1';

  finalScoreLabel.textContent = `Score: ${score}`;
  gameOverOverlay.classList.remove('hidden');
  audioEngine.stopAmbience();
}

function resize() {
  const width = window.innerWidth;
  const height = window.innerHeight;
  camera.aspect = width / height;
  camera.updateProjectionMatrix();
  renderer.setSize(width, height);
}

// Render a static preview before the player starts
renderer.render(scene, camera);
