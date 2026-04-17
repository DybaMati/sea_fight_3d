import * as THREE from "https://unpkg.com/three@0.168.0/build/three.module.js";

const canvas = document.getElementById("game");
const statsEl = document.getElementById("stats");
const coordsEl = document.getElementById("coords");
const targetEl = document.getElementById("target");
const mombyBtn = document.getElementById("mombyBtn");
const attackBtn = document.getElementById("attackBtn");
const healBtn = document.getElementById("healBtn");
const logoutBtn = document.getElementById("logoutBtn");
const connectionStatusEl = document.getElementById("connectionStatus");
const playersPanelEl = document.getElementById("playersPanel");
const playersListEl = document.getElementById("playersList");
const closePlayersBtn = document.getElementById("closePlayersBtn");

const RECONNECT_DELAY_SECONDS = 5;
let socket = null;
let reconnectTimer = null;
let reconnectCountdown = RECONNECT_DELAY_SECONDS;
let isConnected = false;

let myId = null;
let state = null;
let selectedTargetId = null;
let attackedTargetId = null;
let playersPanelOpen = false;

const keys = { left: false, right: false, forward: false, back: false };

const scene = new THREE.Scene();
scene.background = new THREE.Color(0x081a2b);
scene.fog = new THREE.Fog(0x081a2b, 500, 3000);

const camera = new THREE.PerspectiveCamera(60, 1, 0.1, 5000);
camera.position.set(0, 230, 260);
camera.lookAt(0, 0, 0);

const renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
renderer.shadowMap.enabled = true;

const hemi = new THREE.HemisphereLight(0xbcdcff, 0x0f2a42, 1.1);
scene.add(hemi);

const sun = new THREE.DirectionalLight(0xffffff, 1.0);
sun.position.set(200, 300, 150);
sun.castShadow = true;
scene.add(sun);

const ocean = new THREE.Mesh(
  new THREE.PlaneGeometry(4000, 4000, 16, 16),
  new THREE.MeshStandardMaterial({ color: 0x0b3550, roughness: 0.7, metalness: 0.05 })
);
ocean.rotation.x = -Math.PI / 2;
ocean.receiveShadow = true;
scene.add(ocean);

const grid = new THREE.GridHelper(2600, 26, 0x3f6b90, 0x234761);
grid.position.y = 0.08;
scene.add(grid);

const raycaster = new THREE.Raycaster();
const mouseNdc = new THREE.Vector2();

const entityMeshes = new Map();
const bulletMeshes = new Map();
const targetMeshMap = new Map();
const entityLabels = new Map();
const entityRenderState = new Map();
const bulletRenderState = new Map();
let cameraZoomFactor = 1;
const minZoom = 0.55;
const maxZoom = 2.2;
const DEFAULT_WORLD_WIDTH = 2600;
const DEFAULT_WORLD_HEIGHT = 1800;

function worldSize() {
  return {
    width: (state && state.world && state.world.width) || DEFAULT_WORLD_WIDTH,
    height: (state && state.world && state.world.height) || DEFAULT_WORLD_HEIGHT
  };
}

function normalizeAngle(rad) {
  let a = rad;
  while (a > Math.PI) a -= Math.PI * 2;
  while (a < -Math.PI) a += Math.PI * 2;
  return a;
}

function angleLerp(current, target, t) {
  const diff = normalizeAngle(target - current);
  return current + diff * t;
}

function worldToSceneX(x) {
  const { width } = worldSize();
  return x - width / 2;
}

function worldToSceneZ(y) {
  const { height } = worldSize();
  return y - height / 2;
}

function sceneToWorldX(x) {
  const { width } = worldSize();
  return x + width / 2;
}

function sceneToWorldY(z) {
  const { height } = worldSize();
  return z + height / 2;
}

function resize() {
  const w = window.innerWidth;
  const h = window.innerHeight;
  renderer.setSize(w, h, false);
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
}
window.addEventListener("resize", resize);
resize();

function setConnectionStatus(text, visible) {
  connectionStatusEl.textContent = text;
  connectionStatusEl.classList.toggle("hidden", !visible);
}

function clearReconnectTimer() {
  if (reconnectTimer) {
    clearInterval(reconnectTimer);
    reconnectTimer = null;
  }
}

function scheduleReconnect() {
  clearReconnectTimer();
  reconnectCountdown = RECONNECT_DELAY_SECONDS;
  setConnectionStatus(`Brak polaczenia z serwerem. Ponowna proba za ${reconnectCountdown}s`, true);
  reconnectTimer = setInterval(() => {
    reconnectCountdown -= 1;
    if (reconnectCountdown <= 0) {
      clearReconnectTimer();
      connectSocket();
      return;
    }
    setConnectionStatus(`Brak polaczenia z serwerem. Ponowna proba za ${reconnectCountdown}s`, true);
  }, 1000);
}

function connectSocket() {
  clearReconnectTimer();
  const wsProtocol = location.protocol === "https:" ? "wss" : "ws";
  socket = new WebSocket(`${wsProtocol}://${location.host}`);

  socket.addEventListener("open", () => {
    isConnected = true;
    setConnectionStatus("", false);
  });

  socket.addEventListener("message", (ev) => {
    const msg = JSON.parse(ev.data);
    if (msg.type === "welcome") myId = msg.id;
    if (msg.type === "state") state = msg.state;
  });

  socket.addEventListener("close", (event) => {
    if (event.code === 1008) {
      location.href = "/";
      return;
    }
    isConnected = false;
    state = null;
    scheduleReconnect();
  });

  socket.addEventListener("error", () => {
    isConnected = false;
  });
}
connectSocket();

function sendInput() {
  if (!socket || socket.readyState !== WebSocket.OPEN) return;
  socket.send(JSON.stringify({ type: "input", ...keys }));
}
setInterval(sendInput, 1000 / 20);

function sendAction(action, targetId = null, extra = {}) {
  if (!socket || socket.readyState !== WebSocket.OPEN) return;
  socket.send(JSON.stringify({ type: "action", action, targetId, ...extra }));
}

window.addEventListener("keydown", (e) => {
  if (e.code === "KeyA") keys.left = true;
  if (e.code === "KeyD") keys.right = true;
  if (e.code === "KeyW") keys.forward = true;
  if (e.code === "KeyS") keys.back = true;
  if (e.code === "Space") {
    e.preventDefault();
    if (selectedTargetId) {
      sendAction("attack", selectedTargetId);
      attackedTargetId = selectedTargetId;
    }
  }
  if (e.code === "Equal" || e.code === "NumpadAdd") cameraZoomFactor = Math.min(maxZoom, cameraZoomFactor + 0.08);
  if (e.code === "Minus" || e.code === "NumpadSubtract") cameraZoomFactor = Math.max(minZoom, cameraZoomFactor - 0.08);
  if (e.code === "Digit0") cameraZoomFactor = 1;
});

window.addEventListener("keyup", (e) => {
  if (e.code === "KeyA") keys.left = false;
  if (e.code === "KeyD") keys.right = false;
  if (e.code === "KeyW") keys.forward = false;
  if (e.code === "KeyS") keys.back = false;
});

window.addEventListener("wheel", (e) => {
  e.preventDefault();
  cameraZoomFactor = THREE.MathUtils.clamp(cameraZoomFactor + (e.deltaY > 0 ? -0.08 : 0.08), minZoom, maxZoom);
}, { passive: false });

attackBtn.addEventListener("click", () => {
  if (!selectedTargetId) return;
  sendAction("attack", selectedTargetId);
  attackedTargetId = selectedTargetId;
});

mombyBtn.addEventListener("click", () => {
  if (!selectedTargetId) return;
  sendAction("momby", selectedTargetId);
  attackedTargetId = selectedTargetId;
});

healBtn.addEventListener("click", () => sendAction("heal"));

logoutBtn.addEventListener("click", async () => {
  try {
    await fetch("/api/logout", { method: "POST", credentials: "include" });
  } finally {
    location.href = "/auth";
  }
});

coordsEl.addEventListener("click", () => {
  playersPanelOpen = !playersPanelOpen;
  playersPanelEl.classList.toggle("hidden", !playersPanelOpen);
});

closePlayersBtn.addEventListener("click", () => {
  playersPanelOpen = false;
  playersPanelEl.classList.add("hidden");
});

function shipMesh(color) {
  const group = new THREE.Group();

  const hull = new THREE.Mesh(
    new THREE.ConeGeometry(7, 22, 8),
    new THREE.MeshStandardMaterial({ color })
  );
  hull.rotation.x = Math.PI / 2;
  hull.castShadow = true;
  group.add(hull);

  // Bright bow marker makes rotation direction obvious.
  const bow = new THREE.Mesh(
    new THREE.SphereGeometry(1.8, 8, 8),
    new THREE.MeshStandardMaterial({ color: 0xffe38a, emissive: 0x8a6a12, emissiveIntensity: 0.35 })
  );
  bow.position.set(0, 0.8, 11);
  group.add(bow);

  return group;
}

function mobMesh(color) {
  const geom = new THREE.SphereGeometry(8, 12, 12);
  const mat = new THREE.MeshStandardMaterial({ color: color || 0xc66e51 });
  const mesh = new THREE.Mesh(geom, mat);
  mesh.castShadow = true;
  return mesh;
}

function bulletMesh() {
  const geom = new THREE.SphereGeometry(1.8, 8, 8);
  const mat = new THREE.MeshBasicMaterial({ color: 0xffd067 });
  return new THREE.Mesh(geom, mat);
}

function clearMissing(map, liveSet) {
  for (const [id, mesh] of map.entries()) {
    if (liveSet.has(id)) continue;
    scene.remove(mesh);
    map.delete(id);
    targetMeshMap.delete(id);
    entityRenderState.delete(id);
  }
}

const labelsLayer = document.createElement("div");
labelsLayer.style.position = "fixed";
labelsLayer.style.left = "0";
labelsLayer.style.top = "0";
labelsLayer.style.width = "100vw";
labelsLayer.style.height = "100vh";
labelsLayer.style.pointerEvents = "none";
labelsLayer.style.zIndex = "7";
document.body.appendChild(labelsLayer);

function clearMissingLabels(liveSet) {
  for (const [id, el] of entityLabels.entries()) {
    if (liveSet.has(id)) continue;
    el.remove();
    entityLabels.delete(id);
  }
}

function clearMissingBulletRenderState(liveSet) {
  for (const id of bulletRenderState.keys()) {
    if (liveSet.has(id)) continue;
    bulletRenderState.delete(id);
  }
}

function upsertEntityLabel(id, text, color, x, y, z) {
  let el = entityLabels.get(id);
  if (!el) {
    el = document.createElement("div");
    el.style.position = "fixed";
    el.style.transform = "translate(-50%, -100%)";
    el.style.fontSize = "11px";
    el.style.fontWeight = "700";
    el.style.textShadow = "0 1px 3px rgba(0,0,0,.9)";
    el.style.whiteSpace = "nowrap";
    labelsLayer.appendChild(el);
    entityLabels.set(id, el);
  }
  el.textContent = text;
  el.style.color = color;

  const projected = new THREE.Vector3(x, y, z).project(camera);
  const visible = projected.z > -1 && projected.z < 1;
  if (!visible) {
    el.style.display = "none";
    return;
  }

  const screenX = (projected.x * 0.5 + 0.5) * window.innerWidth;
  const screenY = (-projected.y * 0.5 + 0.5) * window.innerHeight;
  el.style.display = "block";
  el.style.left = `${screenX}px`;
  el.style.top = `${screenY}px`;
}

function upsertEntity(id, kind, x, y, angle, color, isMine = false) {
  let mesh = entityMeshes.get(id);
  let rState = entityRenderState.get(id);
  if (!mesh) {
    mesh = kind === "mob" ? mobMesh(color) : shipMesh(isMine ? 0x5fe0a3 : 0x79b7ff);
    mesh.userData.entityId = id;
    if (mesh.isGroup) {
      mesh.traverse((child) => {
        child.userData.entityId = id;
      });
    }
    scene.add(mesh);
    entityMeshes.set(id, mesh);
    const sx = worldToSceneX(x);
    const sz = worldToSceneZ(y);
    rState = { x: sx, z: sz, angle };
    entityRenderState.set(id, rState);
    mesh.position.set(sx, 8, sz);
    mesh.rotation.y = -angle + Math.PI / 2;
  }
  if (kind === "mob") {
    mesh.material.color.set(color || 0xc66e51);
  }
  if (!rState) {
    const sx = worldToSceneX(x);
    const sz = worldToSceneZ(y);
    rState = { x: sx, z: sz, angle };
    entityRenderState.set(id, rState);
  }

  const targetX = worldToSceneX(x);
  const targetZ = worldToSceneZ(y);
  const posSmooth = 0.35;
  const angleSmooth = 0.4;
  rState.x += (targetX - rState.x) * posSmooth;
  rState.z += (targetZ - rState.z) * posSmooth;
  rState.angle = angleLerp(rState.angle, angle, angleSmooth);
  mesh.position.set(rState.x, 8, rState.z);
  mesh.rotation.y = -rState.angle + Math.PI / 2;
  targetMeshMap.set(id, mesh);
}

function upsertBullet(id, x, y) {
  let mesh = bulletMeshes.get(id);
  let rState = bulletRenderState.get(id);
  if (!mesh) {
    mesh = bulletMesh();
    scene.add(mesh);
    bulletMeshes.set(id, mesh);
    const sx = worldToSceneX(x);
    const sz = worldToSceneZ(y);
    rState = { x: sx, z: sz };
    bulletRenderState.set(id, rState);
    mesh.position.set(sx, 3.5, sz);
  }
  if (!rState) {
    rState = { x: worldToSceneX(x), z: worldToSceneZ(y) };
    bulletRenderState.set(id, rState);
  }
  const targetX = worldToSceneX(x);
  const targetZ = worldToSceneZ(y);
  rState.x += (targetX - rState.x) * 0.55;
  rState.z += (targetZ - rState.z) * 0.55;
  mesh.position.set(rState.x, 3.5, rState.z);
}

function pickTargetOrMove(event) {
  if (!state) return;
  mouseNdc.x = (event.clientX / window.innerWidth) * 2 - 1;
  mouseNdc.y = -(event.clientY / window.innerHeight) * 2 + 1;
  raycaster.setFromCamera(mouseNdc, camera);

  const meshes = [...targetMeshMap.entries()].filter(([id]) => {
    const me = state.players.find((p) => p.id === myId);
    return id !== (me && me.id);
  });
  const objects = meshes.map(([, m]) => m);
  const hits = raycaster.intersectObjects(objects, true);
  if (hits.length) {
    let hitObj = hits[0].object;
    let hitId = null;
    while (hitObj) {
      if (hitObj.userData && hitObj.userData.entityId) {
        hitId = hitObj.userData.entityId;
        break;
      }
      hitObj = hitObj.parent;
    }
    if (hitId) {
      selectedTargetId = hitId;
      attackedTargetId = null;
      return;
    }
  }

  const plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
  const point = new THREE.Vector3();
  if (raycaster.ray.intersectPlane(plane, point)) {
    sendAction("moveTo", null, { x: sceneToWorldX(point.x), y: sceneToWorldY(point.z) });
  }
}

canvas.addEventListener("click", pickTargetOrMove);
canvas.addEventListener("touchstart", (event) => {
  const touch = event.changedTouches[0];
  if (!touch) return;
  pickTargetOrMove(touch);
  event.preventDefault();
});

function renderHud(me, currentTarget) {
  const healLeft = Math.max(0, me.healCooldown || 0);
  const mombyLeft = Math.max(0, (me.spellCooldowns && me.spellCooldowns.momby) || 0);
  const levelStartExp = me.levelStartExp || 0;
  const nextLevelExp = me.nextLevelExp || levelStartExp + 100;
  const expInLevel = Math.max(0, me.exp - levelStartExp);
  const expNeeded = Math.max(1, nextLevelExp - levelStartExp);
  const heading = ((THREE.MathUtils.radToDeg(me.angle || 0) % 360) + 360) % 360;
  statsEl.textContent =
    `HP: ${Math.ceil(me.hp)} / ${me.maxHp} | EXP: ${expInLevel}/${expNeeded} (SUMA ${me.exp}) | LVL: ${me.level} | ` +
    `Score: ${me.score} | Kurs: ${heading.toFixed(0)}° | Heal CD: ${healLeft.toFixed(1)}s | Zoom: ${cameraZoomFactor.toFixed(2)}x`;
  coordsEl.textContent = `Koordy: X ${Math.round(me.x)} | Y ${Math.round(me.y)} | Graczy: ${state.players.length}`;
  const targetKind = currentTarget
    ? (state.players.some((p) => p.id === currentTarget.id) ? "PLAYER" : "MOB")
    : "";
  targetEl.textContent = currentTarget ? `Cel: ${targetKind} (${Math.ceil(currentTarget.hp)} HP)` : "Cel: brak";
  attackBtn.disabled = !currentTarget;
  mombyBtn.disabled = !currentTarget || mombyLeft > 0;
  healBtn.disabled = healLeft > 0 || me.hp >= me.maxHp;
  mombyBtn.textContent = mombyLeft > 0 ? `Momby\n${mombyLeft.toFixed(1)}s` : "Momby";
  healBtn.textContent = healLeft > 0 ? `Uleczenie (${healLeft.toFixed(1)}s)` : "Uleczenie";
}

function animate() {
  requestAnimationFrame(animate);

  if (!state) {
    for (const el of entityLabels.values()) {
      el.style.display = "none";
    }
    renderer.render(scene, camera);
    return;
  }

  const me = state.players.find((p) => p.id === myId) || state.players[0];
  if (!me) {
    renderer.render(scene, camera);
    return;
  }

  const activeEntities = new Set();
  for (const m of state.mobs) {
    activeEntities.add(m.id);
    upsertEntity(m.id, "mob", m.x, m.y, m.angle, m.color, false);
  }
  for (const p of state.players) {
    activeEntities.add(p.id);
    upsertEntity(p.id, "player", p.x, p.y, p.angle, null, p.id === myId);
  }
  clearMissing(entityMeshes, activeEntities);
  clearMissingLabels(activeEntities);

  const activeBullets = new Set();
  for (const b of state.bullets) {
    activeBullets.add(b.id);
    upsertBullet(b.id, b.x, b.y);
  }
  clearMissing(bulletMeshes, activeBullets);
  clearMissingBulletRenderState(activeBullets);

  const meSceneX = worldToSceneX(me.x);
  const meSceneZ = worldToSceneZ(me.y);
  const desiredCam = new THREE.Vector3(meSceneX, 230 / cameraZoomFactor, meSceneZ + 260 / cameraZoomFactor);
  camera.position.lerp(desiredCam, 0.14);
  camera.lookAt(meSceneX, 0, meSceneZ);

  const currentTarget = selectedTargetId ? (state.players.concat(state.mobs)).find((e) => e.id === selectedTargetId) : null;
  const attackedTarget = attackedTargetId ? (state.players.concat(state.mobs)).find((e) => e.id === attackedTargetId) : null;

  for (const p of state.players) {
    const pRender = entityRenderState.get(p.id);
    const px = pRender ? pRender.x : worldToSceneX(p.x);
    const pz = pRender ? pRender.z : worldToSceneZ(p.y);
    const hpText = `${Math.ceil(p.hp)}/${Math.ceil(p.maxHp || p.hp)}`;
    const nick = p.id === myId ? `${p.name} (Ty)` : p.name;
    upsertEntityLabel(p.id, `${nick} | HP ${hpText}`, p.id === myId ? "#9bffd1" : "#d9ecff", px, 22, pz);
  }
  for (const m of state.mobs) {
    const mRender = entityRenderState.get(m.id);
    const mx = mRender ? mRender.x : worldToSceneX(m.x);
    const mz = mRender ? mRender.z : worldToSceneZ(m.y);
    upsertEntityLabel(m.id, `${m.name} | HP ${Math.ceil(m.hp)}`, "#ffd2c0", mx, 18, mz);
  }

  const setEntityEmissive = (entity, colorHex, intensity) => {
    if (!entity) return;
    entity.traverse((child) => {
      const mat = child.material;
      if (!mat || !("emissive" in mat)) return;
      mat.emissive.setHex(colorHex);
      mat.emissiveIntensity = intensity;
    });
  };

  for (const [id, mesh] of targetMeshMap.entries()) {
    if (id === selectedTargetId) {
      setEntityEmissive(mesh, 0x7a6a10, 0.7);
    } else if (id === attackedTargetId && attackedTarget) {
      setEntityEmissive(mesh, 0x8a1111, 0.8);
    } else {
      setEntityEmissive(mesh, 0x000000, 0);
    }
  }

  renderHud(me, currentTarget);
  if (playersPanelOpen) {
    playersListEl.innerHTML = "";
    for (const p of state.players) {
      const li = document.createElement("li");
      li.textContent = p.id === myId ? `${p.name} (Ty)` : p.name;
      playersListEl.appendChild(li);
    }
  }

  renderer.render(scene, camera);
}
animate();
