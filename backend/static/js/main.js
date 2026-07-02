import * as THREE from "three";

const canvas = document.querySelector("#scene");
const login = document.querySelector("#login");
const hud = document.querySelector("#hud");
const reticle = document.querySelector("#reticle");
const hint = document.querySelector("#hint");
const playerName = document.querySelector("#playerName");
const hpFill = document.querySelector("#hpFill");
const hpText = document.querySelector("#hpText");
const scoreboard = document.querySelector("#scoreboard");

const keys = new Set();
const playerMeshes = new Map();
const effects = new Map();
let me = null;
let ws = null;
let state = null;
let yaw = 0;
let pitch = -0.42;
let characterYaw = 0;
let lastInput = 0;
let cameraDistance = 15;
const MIN_CAMERA_DISTANCE = 8;
const MAX_CAMERA_DISTANCE = 28;

const scene = new THREE.Scene();
scene.fog = new THREE.FogExp2(0x090a0c, 0.024);

const camera = new THREE.PerspectiveCamera(62, 1, 0.1, 260);
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;

const hemi = new THREE.HemisphereLight(0x7c8aa1, 0x120c08, 1.6);
scene.add(hemi);

const sun = new THREE.DirectionalLight(0xffe0a0, 2.2);
sun.position.set(-24, 38, -16);
sun.castShadow = true;
sun.shadow.mapSize.set(2048, 2048);
scene.add(sun);

const arena = new THREE.Group();
scene.add(arena);
buildArena();

const clock = new THREE.Clock();
let animationStarted = false;
let inputBound = false;

async function boot() {
  try {
    resize();
    window.addEventListener("resize", resize);
    startAnimation();
    const res = await fetchWithTimeout("/api/me", 5000);
    if (!res.ok) {
      showLogin();
      return;
    }
    const payload = await res.json();
    me = payload.user.sub;
    playerName.textContent = payload.user.name;
    login.classList.add("hidden");
    hud.classList.remove("hidden");
    reticle.classList.remove("hidden");
    hint.classList.remove("hidden");
    connect();
    bindInput();
  } catch (error) {
    console.error("Boot failed", error);
    showLogin();
  }
}

function startAnimation() {
  if (animationStarted) return;
  animationStarted = true;
  animate();
}

function showLogin() {
  hud.classList.add("hidden");
  reticle.classList.add("hidden");
  hint.classList.add("hidden");
  login.classList.remove("hidden");
  camera.position.set(0, 28, 48);
  camera.lookAt(0, 0, 0);
  startAnimation();
}

async function fetchWithTimeout(url, timeoutMs) {
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { signal: controller.signal });
  } finally {
    clearTimeout(timeoutId);
  }
}

function connect() {
  const scheme = location.protocol === "https:" ? "wss" : "ws";
  ws = new WebSocket(`${scheme}://${location.host}/ws/arena`);
  ws.addEventListener("message", (event) => {
    const msg = JSON.parse(event.data);
    if (msg.type === "state") state = msg;
  });
  ws.addEventListener("close", () => setTimeout(connect, 1000));
}

function bindInput() {
  if (inputBound) return;
  inputBound = true;
  window.addEventListener("keydown", (event) => {
    if (event.code === "Space") event.preventDefault();
    if (event.code === "ControlLeft" || event.code === "ControlRight") {
      document.exitPointerLock?.();
      return;
    }
    keys.add(event.code);
    if (event.code === "KeyR") send({ type: "ult" });
  });
  window.addEventListener("keyup", (event) => {
    if (event.code === "Space") event.preventDefault();
    keys.delete(event.code);
  });
  canvas.addEventListener("mousedown", () => {
    canvas.requestPointerLock?.();
    send({ type: "attack" });
  });
  canvas.addEventListener("mousemove", (event) => {
    if (document.pointerLockElement === canvas) return;
    updateCameraLook(event.movementX, event.movementY);
  });
  window.addEventListener("mousemove", (event) => {
    if (document.pointerLockElement !== canvas) return;
    updateCameraLook(event.movementX, event.movementY);
  });
  window.addEventListener("wheel", updateCameraDistance, { passive: false });
}

function updateCameraLook(deltaX, deltaY) {
  yaw -= deltaX * 0.003;
  pitch = Math.max(-0.82, Math.min(-0.18, pitch - deltaY * 0.002));
}

function updateCameraDistance(event) {
  event.preventDefault();
  cameraDistance = Math.max(
    MIN_CAMERA_DISTANCE,
    Math.min(MAX_CAMERA_DISTANCE, cameraDistance + event.deltaY * 0.018),
  );
}

function send(payload) {
  if (ws?.readyState === WebSocket.OPEN) ws.send(JSON.stringify(payload));
}

function sendInput(force = false) {
  const now = performance.now();
  if (!force && now - lastInput < 45) return;
  lastInput = now;
  const forwardAxis = (keys.has("KeyW") || keys.has("ArrowUp") ? 1 : 0)
    - (keys.has("KeyS") || keys.has("ArrowDown") ? 1 : 0);
  const sideAxis = (keys.has("KeyA") || keys.has("ArrowLeft") ? 1 : 0)
    - (keys.has("KeyD") || keys.has("ArrowRight") ? 1 : 0);
  const backpedaling = forwardAxis < 0;
  if (backpedaling) {
    characterYaw = yaw;
  }
  const moveYaw = yaw;
  const forward = new THREE.Vector2(Math.sin(moveYaw), Math.cos(moveYaw));
  const right = new THREE.Vector2(Math.cos(moveYaw), -Math.sin(moveYaw));
  const move = new THREE.Vector2()
    .addScaledVector(forward, forwardAxis)
    .addScaledVector(right, sideAxis);
  if (move.lengthSq() > 0.0001 && !backpedaling) {
    move.normalize();
    characterYaw = Math.atan2(move.x, move.y);
  } else if (move.lengthSq() > 0.0001) {
    move.normalize();
  }
  send({
    type: "input",
    forward: forwardAxis > 0,
    back: forwardAxis < 0,
    left: sideAxis > 0,
    right: sideAxis < 0,
    dash: keys.has("ShiftLeft") || keys.has("ShiftRight"),
    jump: keys.has("Space"),
    guard: backpedaling,
    moveX: move.x || 0,
    moveZ: move.y || 0,
    yaw: characterYaw,
  });
}

function animate() {
  requestAnimationFrame(animate);
  const dt = clock.getDelta();
  sendInput();
  syncPlayers(dt);
  syncEffects();
  updateCamera();
  updateHud();
  arena.rotation.y += dt * 0.012;
  renderer.render(scene, camera);
}

function syncPlayers(dt) {
  if (!state) return;
  const liveIds = new Set(state.players.map((p) => p.id));
  for (const [id, mesh] of playerMeshes) {
    if (!liveIds.has(id)) {
      scene.remove(mesh);
      playerMeshes.delete(id);
    }
  }
  for (const p of state.players) {
    let mesh = playerMeshes.get(p.id);
    if (!mesh) {
      mesh = createHumanFighter(p.id === me);
      playerMeshes.set(p.id, mesh);
      scene.add(mesh);
    }
    mesh.position.lerp(new THREE.Vector3(p.x, p.y || 0, p.z), Math.min(1, dt * 14));
    mesh.rotation.y = lerpAngle(mesh.rotation.y, p.yaw, Math.min(1, dt * 16));
    mesh.userData.nameSprite.material.map = makeNameTexture(p.name, p.hp / p.maxHp, p.id === me);
    mesh.userData.nameSprite.material.needsUpdate = true;
    mesh.userData.aura.visible = p.invulnerable;
    mesh.userData.guard.visible = p.guarding;
    animateHuman(mesh, dt);
  }
}

function syncEffects() {
  if (!state) return;
  const now = performance.now();
  for (const e of state.effects) {
    const key = `${e.owner}-${e.kind}-${e.created}`;
    if (effects.has(key)) continue;
    const mesh = createEffect(e);
    effects.set(key, { mesh, expires: now + 650 });
    scene.add(mesh);
    if (e.kind === "slash" || e.kind === "ult") {
      triggerWeaponSwing(e.owner, e.kind);
    }
  }
  for (const [key, fx] of effects) {
    const age = 1 - Math.max(0, fx.expires - now) / 650;
    fx.mesh.scale.multiplyScalar(1.025);
    fx.mesh.traverse((child) => {
      if (child.material) child.material.opacity = Math.max(0, 1 - age);
    });
    if (now > fx.expires) {
      scene.remove(fx.mesh);
      effects.delete(key);
    }
  }
}

function updateCamera() {
  const mine = state?.players.find((p) => p.id === me);
  if (!mine) {
    camera.position.set(0, 28, 48);
    camera.lookAt(0, 0, 0);
    return;
  }
  const distance = cameraDistance;
  const height = 7;
  const target = new THREE.Vector3(mine.x, 2.4 + (mine.y || 0), mine.z);
  const offset = new THREE.Vector3(
    Math.sin(yaw) * -distance,
    height + Math.sin(-pitch) * 5,
    Math.cos(yaw) * -distance,
  );
  camera.position.lerp(target.clone().add(offset), 0.18);
  camera.lookAt(target);
}

function updateHud() {
  const mine = state?.players.find((p) => p.id === me);
  if (!mine) return;
  hpFill.style.width = `${Math.max(0, (mine.hp / mine.maxHp) * 100)}%`;
  hpText.textContent = `HP ${mine.hp} / ${mine.maxHp}`;
  scoreboard.innerHTML = [...state.players]
    .sort((a, b) => b.kills - a.kills)
    .map((p) => `<span><b>${escapeHtml(p.name)}</b> ${p.kills}K / ${p.deaths}D</span>`)
    .join("");
}

function buildArena() {
  const groundMat = new THREE.MeshStandardMaterial({
    color: 0x241d18,
    roughness: 0.92,
    metalness: 0.05,
  });
  const floor = new THREE.Mesh(new THREE.CircleGeometry(42, 96), groundMat);
  floor.rotation.x = -Math.PI / 2;
  floor.receiveShadow = true;
  scene.add(floor);

  const ringMat = new THREE.MeshStandardMaterial({ color: 0x5f4a2b, roughness: 0.72 });
  for (let r = 10; r <= 40; r += 10) {
    const ring = new THREE.Mesh(new THREE.TorusGeometry(r, 0.045, 8, 160), ringMat);
    ring.rotation.x = Math.PI / 2;
    ring.position.y = 0.025;
    scene.add(ring);
  }

  const pillarMat = new THREE.MeshStandardMaterial({ color: 0x33373a, roughness: 0.8 });
  for (let i = 0; i < 12; i += 1) {
    const angle = (i / 12) * Math.PI * 2;
    const pillar = new THREE.Mesh(new THREE.CylinderGeometry(0.9, 1.3, 7, 8), pillarMat);
    pillar.position.set(Math.cos(angle) * 38, 3.5, Math.sin(angle) * 38);
    pillar.castShadow = true;
    pillar.receiveShadow = true;
    scene.add(pillar);
    const flame = new THREE.PointLight(0xff7a30, 2.2, 20);
    flame.position.set(pillar.position.x, 7.8, pillar.position.z);
    scene.add(flame);
  }
}

function createHumanFighter(isSelf) {
  const group = new THREE.Group();
  const skinMat = new THREE.MeshStandardMaterial({ color: 0xd3a47b, roughness: 0.78 });
  const hairMat = new THREE.MeshStandardMaterial({ color: 0x17120f, roughness: 0.9 });
  const armorMat = new THREE.MeshStandardMaterial({
    color: isSelf ? 0xb99a56 : 0x9c3434,
    roughness: 0.42,
    metalness: 0.58,
  });
  const clothMat = new THREE.MeshStandardMaterial({ color: isSelf ? 0x203d5f : 0x202027, roughness: 0.86 });
  const bootMat = new THREE.MeshStandardMaterial({ color: 0x171719, roughness: 0.72 });
  const bladeMat = new THREE.MeshStandardMaterial({ color: 0xd8dfe8, metalness: 0.9, roughness: 0.23 });

  const hips = limb(new THREE.BoxGeometry(0.9, 0.42, 0.46), clothMat, 0, 1.15, 0);
  const torso = limb(new THREE.BoxGeometry(1.08, 1.18, 0.58), armorMat, 0, 1.92, 0.02);
  const neck = limb(new THREE.CylinderGeometry(0.16, 0.18, 0.22, 12), skinMat, 0, 2.61, 0.03);
  const head = limb(new THREE.SphereGeometry(0.36, 20, 16), skinMat, 0, 2.98, 0.05);
  const hair = limb(new THREE.SphereGeometry(0.38, 20, 10, 0, Math.PI * 2, 0, Math.PI * 0.55), hairMat, 0, 3.08, 0.02);
  hair.rotation.x = -0.16;
  const nose = limb(new THREE.ConeGeometry(0.055, 0.16, 8), skinMat, 0, 2.96, 0.4);
  nose.rotation.x = Math.PI / 2;

  const leftArm = makeArm(-0.76, skinMat, armorMat);
  const rightArm = makeArm(0.76, skinMat, armorMat);
  const leftLeg = makeLeg(-0.28, clothMat, bootMat);
  const rightLeg = makeLeg(0.28, clothMat, bootMat);

  const sword = new THREE.Group();
  const grip = limb(new THREE.CylinderGeometry(0.055, 0.055, 0.52, 8), bootMat, 0, 0, 0);
  grip.rotation.x = Math.PI / 2;
  const swordGuard = limb(new THREE.BoxGeometry(0.52, 0.08, 0.08), armorMat, 0, 0.16, 0.25);
  const blade = limb(new THREE.BoxGeometry(0.12, 0.055, 2.25), bladeMat, 0, 0.22, 1.35);
  sword.add(grip, swordGuard, blade);
  sword.position.set(0.72, 1.52, 0.45);
  sword.rotation.x = -0.18;

  group.add(hips, torso, neck, head, hair, nose, leftArm, rightArm, leftLeg, rightLeg, sword);
  const aura = new THREE.Mesh(
    new THREE.TorusGeometry(1.35, 0.04, 8, 48),
    new THREE.MeshBasicMaterial({ color: 0x66d9ff, transparent: true, opacity: 0.8 }),
  );
  aura.position.y = 0.08;
  aura.rotation.x = Math.PI / 2;
  aura.visible = false;
  group.add(aura);
  const guardShield = new THREE.Mesh(
    new THREE.RingGeometry(0.72, 1.12, 36, 1, -1.05, 2.1),
    new THREE.MeshBasicMaterial({ color: 0x8ee8ff, transparent: true, opacity: 0.38, side: THREE.DoubleSide }),
  );
  guardShield.position.set(0, 1.55, 1.05);
  guardShield.rotation.x = Math.PI / 2;
  guardShield.visible = false;
  group.add(guardShield);
  const nameSprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: makeNameTexture("...", 1, isSelf), transparent: true }));
  nameSprite.position.y = 3.72;
  nameSprite.scale.set(4.2, 0.9, 1);
  group.add(nameSprite);
  group.userData = {
    nameSprite,
    aura,
    guard: guardShield,
    leftArm,
    rightArm,
    leftLeg,
    rightLeg,
    sword,
    walkTime: 0,
    attackTime: 0,
    attackDuration: 0.34,
    lastPosition: new THREE.Vector3(),
  };
  return group;
}

function makeArm(side, skinMat, armorMat) {
  const arm = new THREE.Group();
  const upper = limb(new THREE.CapsuleGeometry(0.14, 0.58, 6, 10), armorMat, 0, -0.28, 0);
  const lower = limb(new THREE.CapsuleGeometry(0.12, 0.54, 6, 10), skinMat, 0, -0.82, 0.04);
  const hand = limb(new THREE.SphereGeometry(0.14, 12, 10), skinMat, 0, -1.16, 0.07);
  arm.add(upper, lower, hand);
  arm.position.set(side, 2.34, 0.04);
  arm.rotation.z = side > 0 ? -0.18 : 0.18;
  return arm;
}

function makeLeg(side, clothMat, bootMat) {
  const leg = new THREE.Group();
  const upper = limb(new THREE.CapsuleGeometry(0.17, 0.62, 6, 10), clothMat, 0, -0.36, 0);
  const lower = limb(new THREE.CapsuleGeometry(0.15, 0.58, 6, 10), bootMat, 0, -0.96, 0.02);
  const foot = limb(new THREE.BoxGeometry(0.26, 0.16, 0.5), bootMat, 0, -1.34, 0.16);
  leg.add(upper, lower, foot);
  leg.position.set(side, 1.12, 0);
  return leg;
}

function limb(geometry, material, x, y, z) {
  const mesh = new THREE.Mesh(geometry, material);
  mesh.position.set(x, y, z);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  return mesh;
}

function animateHuman(mesh, dt) {
  const moved = mesh.position.distanceToSquared(mesh.userData.lastPosition) > 0.0008;
  const speed = mesh.position.distanceTo(mesh.userData.lastPosition) / Math.max(dt, 0.001);
  mesh.userData.walkTime += moved ? dt * (speed > 10.5 ? 14 : 9) : dt * 3;
  const swing = moved ? Math.sin(mesh.userData.walkTime) * 0.38 : 0;
  mesh.userData.leftLeg.rotation.x = swing;
  mesh.userData.rightLeg.rotation.x = -swing;
  mesh.userData.leftArm.rotation.x = -swing * 0.7;
  mesh.userData.rightArm.rotation.x = swing * 0.7;
  mesh.userData.rightArm.rotation.z = -0.18;
  mesh.userData.sword.rotation.x = -0.18;
  mesh.userData.sword.rotation.y = 0;

  if (mesh.userData.attackTime > 0) {
    mesh.userData.attackTime = Math.max(0, mesh.userData.attackTime - dt);
    const progress = 1 - mesh.userData.attackTime / mesh.userData.attackDuration;
    const slash = Math.sin(progress * Math.PI);
    const followThrough = Math.sin(Math.min(1, progress) * Math.PI * 0.5);
    mesh.userData.rightArm.rotation.x = -0.35 - slash * 1.15;
    mesh.userData.rightArm.rotation.z = -0.38 - slash * 0.42;
    mesh.userData.sword.rotation.x = -0.25 - slash * 1.35;
    mesh.userData.sword.rotation.y = followThrough * 0.72;
  }
  mesh.userData.lastPosition.copy(mesh.position);
}

function triggerWeaponSwing(ownerId, kind) {
  const mesh = playerMeshes.get(ownerId);
  if (!mesh) return;
  mesh.userData.attackDuration = kind === "ult" ? 0.54 : 0.34;
  mesh.userData.attackTime = mesh.userData.attackDuration;
}

function createEffect(e) {
  const group = new THREE.Group();
  group.position.set(e.x, 0.18, e.z);
  group.rotation.y = e.yaw;
  const color = e.kind === "ult" || e.kind === "guard" ? 0x8ee8ff : e.kind === "hit" ? 0xff3333 : 0xf7d56b;
  const mat = new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.86, side: THREE.DoubleSide });
  if (e.kind === "slash" || e.kind === "ult") {
    const arcWidth = e.kind === "ult" ? 2.2 : 1.6;
    const arcStart = -Math.PI / 2 - arcWidth / 2;
    const arc = new THREE.Mesh(new THREE.RingGeometry(2.2, e.kind === "ult" ? 6.1 : 4.2, 48, 1, arcStart, arcWidth), mat);
    arc.rotation.x = -Math.PI / 2;
    group.add(arc);
  } else if (e.kind === "guard") {
    const shield = new THREE.Mesh(new THREE.RingGeometry(1.0, 2.0, 40, 1, -1.1, 2.2), mat);
    shield.position.y = 1.25;
    shield.rotation.x = Math.PI / 2;
    group.add(shield);
  } else {
    const burst = new THREE.Mesh(new THREE.SphereGeometry(e.kind === "respawn" ? 2.2 : 1.3, 20, 12), mat);
    burst.position.y = 1.2;
    group.add(burst);
  }
  return group;
}

function makeNameTexture(name, hpRatio, isSelf) {
  const c = document.createElement("canvas");
  c.width = 512;
  c.height = 128;
  const ctx = c.getContext("2d");
  ctx.clearRect(0, 0, c.width, c.height);
  ctx.fillStyle = "rgba(0,0,0,0.58)";
  roundRect(ctx, 46, 18, 420, 80, 14);
  ctx.fill();
  ctx.fillStyle = isSelf ? "#f4d778" : "#ffffff";
  ctx.font = "700 28px Segoe UI, sans-serif";
  ctx.textAlign = "center";
  ctx.fillText(name.slice(0, 24), 256, 52);
  ctx.fillStyle = "#4b1010";
  ctx.fillRect(92, 68, 328, 12);
  ctx.fillStyle = hpRatio > 0.35 ? "#d94c4c" : "#ff8a3d";
  ctx.fillRect(92, 68, Math.max(0, 328 * hpRatio), 12);
  const texture = new THREE.CanvasTexture(c);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

function roundRect(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

function resize() {
  const w = window.innerWidth;
  const h = window.innerHeight;
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
  renderer.setSize(w, h, false);
}

function escapeHtml(value) {
  return value.replace(/[&<>"']/g, (ch) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#039;",
  }[ch]));
}

function lerpAngle(from, to, t) {
  const delta = Math.atan2(Math.sin(to - from), Math.cos(to - from));
  return from + delta * t;
}

boot();
