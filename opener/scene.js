// Opening screen: the Mercedes W17 lapping Sepang on the racing line,
// in daylight, seen from a camera locked to the car off its front-left tyre.
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { DRACOLoader } from 'three/addons/loaders/DRACOLoader.js';
import { Sky } from 'three/addons/objects/Sky.js';
import { computeBoundsTree, acceleratedRaycast } from 'three-mesh-bvh';

THREE.BufferGeometry.prototype.computeBoundsTree = computeBoundsTree;
THREE.Mesh.prototype.raycast = acceleratedRaycast;

const CONFIG = {
  timeScale: 1,      // 1 = real lap speed (about 1:33 a lap)
  startAt: 900,      // metres around the lap where the car starts
  // Camera, relative to the car
  azimuth: 34,       // degrees from the nose towards the car's left side
  elevation: 8,      // degrees above the car
  distance: 6.2,     // metres
  lookAt: { forward: 0.55, up: 0.78 },
  viewWidth: { wide: 6.6, tall: 4.8 }, // metres of scene across the screen (the car is 5.4 m long)
  sun: { height: 42, bearing: 140 },   // degrees
  haze: 0xb4cfe6,
  // Wheel contact points in the car's frame, in metres
  frontAxle: 1.615, rearAxle: -1.785, halfTrack: 0.76, wheelRadius: 0.36,
  // Tyre lettering: readable below the first speed, fully blurred above the second (km/h).
  lettering: { readable: 110, blurred: 150, spin: 6 }, // spin: radians a second while readable
  shutter: 1 / 100,  // seconds; how long the 'camera' sees the wheels turn, which sets their blur
};
const GROUND = { Sepang1651Mtl: 14, Sepang1641Mtl: 6 }; // grass, gravel
const ROAD_SHADES = { Sepang1401Mtl: 0.5, Sepang271Mtl: 0.55 }; // match the other asphalt layers to the main one
// The Malaysian flag painted on the hillside, in clean, bright colours instead of the model's faded pebbles.
const FLAG = { Sepang291Mtl: 0xd4141f, Sepang381Mtl: 0xf6f6f4, Sepang311Mtl: 0x173f9e, Sepang301Mtl: 0xffcf1f, Sepang331Mtl: 0x2fa866 };
const FLAG_AREA = new THREE.Box3(new THREE.Vector3(540, 90, 40), new THREE.Vector3(612, 115, 110));
const LEFT_OUT = 'Sepang751Mtl'; // the TV crews' hired lifts, which only stand there on race weekends
// The model's Assetto Corsa boards show the F1 logo instead (material: picture width / height).
const F1_BOARDS = { Sepang531Mtl: 4, Sepang1081Mtl: 2 };
// The wide banners, as you read them: left end (x, z), right end (x, z), bottom and top, in metres.
const BANNERS = [
  [-68.76, -169.85, -59.02, -125.63, 109.16, 111.76],
  [-28.18, 333.46, -3.1, 329.08, 112.72, 114.75],
  [294.72, -219.06, 300.65, -185.52, 109.02, 111.18],
  [299.34, 327.87, 307.33, 352.04, 96.3, 98.34],
  [308.72, 351.68, 300.72, 327.5, 96.3, 98.34],
];
const F1_LOGO = 'M9.6 11.24h7.91L19.75 9H9.39c-2.85 0-3.62.34-5.17 1.81C2.71 12.3 0 15 0 15h3.38c.77-.75 2.2-2.13 2.85-2.75.92-.87 1.37-1.01 3.37-1.01zM20.39 9l-6 6H18l6-6h-3.61zm-3.25 2.61H9.88c-2.22 0-2.6.12-3.55 1.07C5.44 13.57 4 15 4 15h3.15l.75-.75c.49-.49.75-.55 1.78-.55h5.37l2.09-2.09z';
const WHEEL_MATERIALS = /wheel_hub|discs|sidewall|tread/;
const SHADOW_MATERIALS = /paint|carbon[123]\.|generics\.|detail|sidewall|tread/; // the small parts' shadows can't be seen

// A clear blue sky with a little drifting cloud, always drawn behind everything else.
function skyDome() {
  const material = new THREE.ShaderMaterial({
    depthWrite: false, side: THREE.BackSide, toneMapped: false,
    vertexShader: `varying vec3 dir;
      void main() {
        dir = position;
        gl_Position = projectionMatrix * vec4(mat3(viewMatrix) * position, 1.0);
        gl_Position.z = gl_Position.w;
      }`,
    fragmentShader: `varying vec3 dir;
      float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
      float noise(vec2 p) {
        vec2 i = floor(p), f = fract(p);
        f = f * f * (3.0 - 2.0 * f);
        return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x), f.y);
      }
      void main() {
        vec3 d = normalize(dir);
        float h = max(d.y, 0.0);
        vec3 sky = mix(vec3(0.62, 0.78, 0.90), vec3(0.16, 0.42, 0.74), pow(min(h * 1.9, 1.0), 0.6));
        vec2 p = d.xz / (h + 0.12) * 1.3;
        float n = noise(p) * 0.5 + noise(p * 2.1 + 7.0) * 0.27 + noise(p * 4.3 + 3.0) * 0.15 + noise(p * 8.9) * 0.08;
        float cloud = smoothstep(0.52, 0.78, n) * smoothstep(0.02, 0.16, h) * 0.8;
        gl_FragColor = vec4(mix(sky, vec3(0.95, 0.97, 0.99), cloud), 1.0);
      }`,
  });
  const dome = new THREE.Mesh(new THREE.SphereGeometry(100, 32, 24), material);
  dome.frustumCulled = false;
  dome.renderOrder = 1;
  return dome;
}

// Soft darkness where the tyres meet the road and under the floor.
function contactShadow() {
  const scale = 80, w = 2.8, l = 6.8, c = document.createElement('canvas');
  c.width = w * scale;
  c.height = l * scale;
  const g = c.getContext('2d');
  const blob = (x, z, rx, rz, strength) => {
    g.save();
    g.translate((x + w / 2) * scale, (z + l / 2) * scale);
    g.scale(rx * scale, rz * scale);
    const fade = g.createRadialGradient(0, 0, 0, 0, 0, 1);
    fade.addColorStop(0, `rgba(0,0,0,${strength})`);
    fade.addColorStop(0.45, `rgba(0,0,0,${strength * 0.7})`);
    fade.addColorStop(1, 'rgba(0,0,0,0)');
    g.fillStyle = fade;
    g.fillRect(-1, -1, 2, 2);
    g.restore();
  };
  blob(0, -0.2, 1.15, 2.9, 0.6);
  for (const side of [1, -1]) {
    blob(side * 0.78, CONFIG.frontAxle, 0.34, 0.42, 0.85);
    blob(side * 0.74, CONFIG.rearAxle, 0.38, 0.42, 0.85);
  }
  const map = new THREE.CanvasTexture(c);
  map.flipY = false; // so the top of the picture is the back of the car
  const plane = new THREE.Mesh(new THREE.PlaneGeometry(w, l).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({
    map, transparent: true, depthWrite: false, fog: false, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4,
  }));
  // Plane texture runs front to back; turn it to match the canvas (z grows towards the nose).
  const uv = plane.geometry.attributes.uv, p = plane.geometry.attributes.position;
  for (let i = 0; i < uv.count; i++) uv.setXY(i, p.getX(i) / w + 0.5, p.getZ(i) / l + 0.5);
  plane.position.y = 0.012;
  plane.renderOrder = 2;
  return plane;
}

// F1 red logo on black, repeated evenly across. tall is the logo's share of the board's height.
// The logo is 24 x 6 units, centred on (12, 12).
function f1Board(shape, count = 1, tall = 0.62) {
  const c = document.createElement('canvas'), g = c.getContext('2d');
  c.width = 1024 * Math.min(count, 2);
  c.height = c.width / shape;
  g.fillStyle = '#000';
  g.fillRect(0, 0, c.width, c.height);
  const scale = Math.min(c.width / count * 0.8 / 24, c.height * tall / 6);
  g.fillStyle = '#e10600';
  for (let n = 0; n < count; n++) {
    g.setTransform(scale, 0, 0, scale, c.width * (n + 0.5) / count - 12 * scale, c.height / 2 - 12 * scale);
    g.fill(new Path2D(F1_LOGO));
  }
  const map = new THREE.CanvasTexture(c);
  map.colorSpace = THREE.SRGBColorSpace;
  map.flipY = false;
  map.wrapS = map.wrapT = THREE.RepeatWrapping;
  return map;
}

export async function startOpener(canvas) {
  const here = new URL('.', import.meta.url);
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
  renderer.setPixelRatio(Math.min(devicePixelRatio, 1.5));
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.05;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  renderer.localClippingEnabled = true;

  const scene = new THREE.Scene();
  scene.fog = new THREE.Fog(CONFIG.haze, 150, 1300);
  const camera = new THREE.PerspectiveCamera(35, 1, 1, 1300); // the haze hides everything further away

  const sunDir = new THREE.Vector3().setFromSphericalCoords(1, THREE.MathUtils.degToRad(90 - CONFIG.sun.height), THREE.MathUtils.degToRad(CONFIG.sun.bearing));
  const makeSky = size => {
    const sky = new Sky(), u = sky.material.uniforms;
    sky.scale.setScalar(size);
    u.turbidity.value = 2;
    u.rayleigh.value = 1.1;
    u.mieCoefficient.value = 0.002;
    u.mieDirectionalG.value = 0.82;
    u.sunPosition.value.copy(sunDir);
    return sky;
  };
  scene.add(skyDome());

  // ---------- load ----------
  const draco = new DRACOLoader().setDecoderPath('https://cdn.jsdelivr.net/npm/three@0.170.0/examples/jsm/libs/draco/gltf/');
  const loader = new GLTFLoader().setDRACOLoader(draco);
  const [carFile, trackFile, line] = await Promise.all([
    loader.loadAsync(new URL('car.glb', here).href),
    loader.loadAsync(new URL('track.glb', here).href),
    fetch(new URL('racing-line.json', here)).then(r => r.json()),
  ]);
  draco.dispose();

  // ---------- track ----------
  // Walls and stands between the camera and the car are cut away, so the view never changes.
  // Only what is both on the camera's side of the car and above the road is removed.
  const sidePlane = new THREE.Plane(), roadPlane = new THREE.Plane();
  const track = trackFile.scene, trackMeshes = [];
  const anisotropy = Math.min(4, renderer.capabilities.getMaxAnisotropy());
  track.traverse(o => {
    if (!o.isMesh || o.material.name === LEFT_OUT) return;
    o.geometry.computeBoundsTree();
    trackMeshes.push(o);
    // Matt shading is all the track needs, and it is much quicker to draw.
    const { name, color, transparent, opacity, alphaTest, side } = o.material;
    const map = F1_BOARDS[name] ? f1Board(F1_BOARDS[name]) : o.material.map;
    const m = o.material = new THREE.MeshLambertMaterial({ name, map, color, transparent, opacity, alphaTest, side });
    m.depthWrite = !transparent;
    if (F1_BOARDS[name]) { m.emissiveMap = map; m.emissive.setScalar(0.6); } // keeps the red bright on the shaded side
    if (ROAD_SHADES[name]) m.color.multiplyScalar(ROAD_SHADES[name]);
    if (map) map.anisotropy = anisotropy;
    if (m.transparent) { m.polygonOffset = true; m.polygonOffsetFactor = m.polygonOffsetUnits = -1; } // painted lines and rubber
    m.clippingPlanes = [sidePlane, roadPlane];
    m.clipIntersection = true;
  });
  track.updateMatrixWorld(true);
  // Lay grass and gravel flat over the ground at a realistic size (metres per repeat).
  for (const mesh of trackMeshes) {
    const size = GROUND[mesh.material.name];
    if (!size) continue;
    const p = mesh.geometry.attributes.position, uv = new Float32Array(p.count * 2), v = new THREE.Vector3();
    for (let i = 0; i < p.count; i++) {
      v.fromBufferAttribute(p, i).applyMatrix4(mesh.matrixWorld);
      uv.set([v.x / size, v.z / size], i * 2);
    }
    mesh.geometry.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
    mesh.material.map.wrapS = mesh.material.map.wrapT = THREE.RepeatWrapping;
  }
  // The whole meshes stay out of the scene and answer "how high is the ground here?".
  // What is drawn is the same track in 150 m tiles, so tiles out of view cost nothing.
  for (const mesh of trackMeshes) scene.add(...tiles(mesh, 150));

  // Which wide banner a point is on, and where: 0 to 1 from the left, 0 to 1 from the top.
  function onBanner(v) {
    for (const [n, [x0, z0, x1, z1, low, high]] of BANNERS.entries()) {
      const dx = x1 - x0, dz = z1 - z0, long = Math.hypot(dx, dz);
      const along = ((v.x - x0) * dx + (v.z - z0) * dz) / long, off = Math.abs((v.x - x0) * dz - (v.z - z0) * dx) / long;
      if (off < 0.4 && along > -0.4 && along < long + 0.4 && v.y > low - 0.3 && v.y < high + 0.3) {
        return { n, u: along / long, v: (high - v.y) / (high - low) };
      }
    }
    return null;
  }
  function bannerPaint({ side, clippingPlanes, clipIntersection }, n) {
    const [x0, z0, x1, z1, low, high] = BANNERS[n], map = f1Board(Math.hypot(x1 - x0, z1 - z0) / (high - low), 3, 0.44);
    map.anisotropy = anisotropy;
    return new THREE.MeshLambertMaterial({ map, emissiveMap: map, emissive: 0x999999, side, clippingPlanes, clipIntersection });
  }

  function tiles(mesh, size) {
    const g = mesh.geometry, p = g.attributes.position, index = g.index.array, cells = new Map(), v = new THREE.Vector3();
    const banner = [];
    if (mesh.material.name === 'Sepang531Mtl') for (let i = 0; i < p.count; i++) {
      const at = onBanner(v.fromBufferAttribute(p, i).applyMatrix4(mesh.matrixWorld));
      if (at) { banner[i] = at.n; g.attributes.uv.setXY(i, at.u, at.v); }
    }
    for (let i = 0; i < index.length; i += 3) {
      v.fromBufferAttribute(p, index[i]).applyMatrix4(mesh.matrixWorld);
      const inFlag = FLAG[mesh.material.name] && FLAG_AREA.containsPoint(v);
      const id = inFlag ? 'flag' : index[i] in banner ? banner[index[i]] : Math.floor(v.x / size) + ',' + Math.floor(v.z / size);
      if (!cells.has(id)) cells.set(id, []);
      cells.get(id).push(index[i], index[i + 1], index[i + 2]);
    }
    return [...cells].map(([id, list]) => {
      const part = new THREE.BufferGeometry(), box = new THREE.Box3();
      for (const name in g.attributes) part.setAttribute(name, g.attributes[name]);
      part.setIndex(new THREE.BufferAttribute(new index.constructor(list), 1));
      for (const n of list) box.expandByPoint(v.fromBufferAttribute(p, n));
      part.boundingBox = box;
      part.boundingSphere = box.getBoundingSphere(new THREE.Sphere());
      const tile = new THREE.Mesh(part, id === 'flag' ? flagPaint(mesh.material) : typeof id === 'number' ? bannerPaint(mesh.material, id) : mesh.material);
      tile.matrixAutoUpdate = false;
      tile.matrix.copy(mesh.matrixWorld);
      tile.receiveShadow = true;
      return tile;
    });
  }

  // Flat colour that the hillside's own shade can't dull.
  function flagPaint({ name, side, clippingPlanes, clipIntersection }) {
    return new THREE.MeshBasicMaterial({
      name, side, clippingPlanes, clipIntersection, color: FLAG[name], toneMapped: false,
      polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1,
    });
  }

  // The car rests on what looks solid: not the see-through rubber marks just above the road,
  // the plain base 9 cm below it, or the grid and pit signs.
  const solidMeshes = trackMeshes.filter(m => !m.material.transparent && !/Sepang(271|1421|61)Mtl/.test(m.material.name));
  const raycaster = new THREE.Raycaster(), DOWN = new THREE.Vector3(0, -1, 0);
  const rayFrom = new THREE.Vector3(), hitNormal = new THREE.Vector3();
  function groundHeight(x, z, near) {
    raycaster.set(rayFrom.set(x, near + 1.5, z), DOWN);
    raycaster.far = 4;
    for (const h of raycaster.intersectObjects(solidMeshes, false)) {
      hitNormal.copy(h.face.normal).transformDirection(h.object.matrixWorld);
      if (Math.abs(hitNormal.y) > 0.5) return h.point.y;
    }
    return null;
  }

  // ---------- car ----------
  // The nose points to local +Z and the car's left is +X.
  const car = new THREE.Group(), body = carFile.scene;
  body.updateMatrixWorld(true);
  const pmrem = new THREE.PMREMGenerator(renderer);
  const skyScene = new THREE.Scene();
  skyScene.add(makeSky(100));
  const daylight = pmrem.fromScene(skyScene, 0, 0.1, 200).texture;
  const wheelMeshes = [];
  body.traverse(o => {
    if (!o.isMesh) return;
    o.castShadow = SHADOW_MATERIALS.test(o.material.name) && !/^sw_/.test(o.material.name);
    o.receiveShadow = true;
    o.material.envMap = daylight;
    o.material.envMapIntensity = 0.85;
    if (/paint/.test(o.material.name)) o.material.roughness = 0.32;
    if (o.material.transparent) { o.castShadow = false; o.material.polygonOffset = true; o.material.polygonOffsetFactor = o.material.polygonOffsetUnits = -2; }
    if (WHEEL_MATERIALS.test(o.material.name)) wheelMeshes.push(o);
  });
  const wheels = splitWheels(wheelMeshes);
  for (const w of wheels) car.add(w.pivot);
  body.position.y = 0.04;
  for (const w of wheels) w.pivot.position.y += 0.04;
  car.add(body);
  car.add(contactShadow());
  scene.add(car);

  // The model is one piece, so cut the wheel parts into four wheels that can turn.
  function splitWheels(meshes) {
    const middle = (CONFIG.frontAxle + CONFIG.rearAxle) / 2;
    const corners = [[1, 1], [-1, 1], [1, -1], [-1, -1]].map(([side, end]) => ({ side, end, parts: [], box: new THREE.Box3() }));
    for (const mesh of meshes) {
      const g = mesh.geometry.clone().applyMatrix4(mesh.matrixWorld);
      const p = g.attributes.position, index = g.index.array, sets = [[], [], [], []];
      for (let i = 0; i < index.length; i += 3) {
        const x = p.getX(index[i]), z = p.getZ(index[i]);
        sets[(x > 0 ? 0 : 1) + (z > middle ? 0 : 2)].push(index[i], index[i + 1], index[i + 2]);
      }
      sets.forEach((set, n) => {
        if (!set.length) return;
        const part = g.clone();
        part.setIndex(set);
        corners[n].parts.push(new THREE.Mesh(part, mesh.material));
        if (/tread|sidewall/.test(mesh.material.name)) for (const v of set) corners[n].box.expandByPoint(rayFrom.fromBufferAttribute(p, v));
      });
      mesh.removeFromParent();
    }
    const wheels = corners.map(({ parts, box, side, end }) => {
      // pivot steers the wheel left and right, axle leans it (camber). The rolling is drawn by blurWheels.
      const pivot = new THREE.Group(), axle = new THREE.Group();
      const centre = box.getCenter(new THREE.Vector3());
      pivot.position.copy(centre);
      pivot.add(axle);
      for (const part of parts) part.geometry.translate(-centre.x, -centre.y, -centre.z);
      // Straighten the parts, and lean the axle by the same angle instead.
      axle.rotation.z = lean(parts.filter(part => /tread|sidewall/.test(part.material.name)));
      for (const part of parts) {
        part.geometry.rotateZ(-axle.rotation.z);
        part.castShadow = SHADOW_MATERIALS.test(part.material.name);
        part.receiveShadow = true;
        axle.add(part);
      }
      return { pivot, axle, parts, side, front: end > 0 };
    });
    blurWheels(wheels);
    return wheels;
  }

  // Angle of the axle: the tilt at which the tyre's points are spread evenly around it.
  function lean(tyres) {
    let n = 0, x = 0, y = 0, xx = 0, yy = 0, xy = 0;
    for (const t of tyres) {
      const p = t.geometry.attributes.position;
      for (const i of new Set(t.geometry.index.array)) {
        const a = p.getX(i), b = p.getY(i);
        n++; x += a; y += b; xx += a * a; yy += b * b; xy += a * b;
      }
    }
    return Math.atan2(-2 * (xy - x * y / n), (yy - y * y / n) - (xx - x * x / n)) / 2;
  }

  // The wheels roll at the car's true speed, up to 40 turns a second. Turning the model that fast would
  // flicker, so the wheels stay still and what is painted on them turns, blurred as a camera would see it.
  // In slow corners the turning is slowed down so the lettering can be read (CONFIG.lettering).
  function blurWheels(wheels) {
    const R = CONFIG.wheelRadius, size = 256, rings = 64;
    // Photograph the outer face of a wheel, then average the colour around each ring.
    const shot = new THREE.Scene(), view = new THREE.OrthographicCamera(-R, R, R, -R, 0, 2);
    for (const part of wheels[0].parts) shot.add(new THREE.Mesh(part.geometry, new THREE.MeshBasicMaterial({ map: part.material.map })));
    view.position.set(1, 0, 0);
    view.lookAt(0, 0, 0);
    const photo = new THREE.WebGLRenderTarget(size, size, { type: THREE.HalfFloatType }), pixels = new Uint16Array(size * size * 4);
    renderer.setRenderTarget(photo);
    renderer.render(shot, view);
    renderer.readRenderTargetPixels(photo, 0, 0, size, size, pixels);
    renderer.setRenderTarget(null);
    photo.dispose();
    const sum = Array.from({ length: rings }, () => [0, 0, 0, 0]);
    for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
      const ring = Math.floor(Math.hypot(x + 0.5 - size / 2, y + 0.5 - size / 2) / (size / 2) * rings), n = (y * size + x) * 4;
      if (ring >= rings || !pixels[n + 3]) continue;
      for (let c = 0; c < 3; c++) sum[ring][c] += THREE.DataUtils.fromHalfFloat(pixels[n + c]);
      sum[ring][3]++;
    }
    const data = new Uint16Array(rings * 4);
    sum.forEach((ring, n) => {
      if (!ring[3] && n) sum[n] = ring = sum[n - 1];
      for (let c = 0; c < 4; c++) data[n * 4 + c] = THREE.DataUtils.toHalfFloat(c < 3 && ring[3] ? ring[c] / ring[3] : 1);
    });
    const smear = new THREE.DataTexture(data, rings, 1, THREE.RGBAFormat, THREE.HalfFloatType);
    smear.magFilter = smear.minFilter = THREE.LinearFilter;
    smear.needsUpdate = true;

    // Tyres: unroll the lettering of each one into a strip (angle across, radius up). The shader then
    // averages the part of the strip that passes each point while the shutter is open.
    const inner = 0.2, unroll = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), new THREE.ShaderMaterial({
      uniforms: { photo: { value: null } }, depthTest: false, toneMapped: false,
      vertexShader: 'varying vec2 at; void main() { at = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }',
      fragmentShader: `varying vec2 at; uniform sampler2D photo;
        void main() {
          float a = at.x * 6.2831853, r = mix(${inner.toFixed(3)}, ${R.toFixed(3)}, at.y) / ${R.toFixed(3)};
          gl_FragColor = texture2D(photo, vec2(0.5 - 0.5 * r * sin(a), 0.5 + 0.5 * r * cos(a)));
        }`,
    }));
    // The same strip averaged over a whole turn: the ring seen at high speed.
    const average = unroll.clone();
    average.material = unroll.material.clone();
    average.material.fragmentShader = `varying vec2 at; uniform sampler2D photo;
      void main() {
        vec3 sum = vec3(0.0);
        for (int i = 0; i < 1024; i++) sum += textureLod(photo, vec2((float(i) + 0.5) / 1024.0, at.y), 0.0).rgb;
        gl_FragColor = vec4(sum / 1024.0, 1.0);
      }`;
    unroll.frustumCulled = average.frustumCulled = false;
    const unrollScene = new THREE.Scene().add(unroll), averageScene = new THREE.Scene().add(average);
    for (const w of wheels) {
      const face = new THREE.Scene(), tyre = w.parts.filter(part => /tread|sidewall/.test(part.material.name));
      for (const part of tyre) face.add(new THREE.Mesh(part.geometry, new THREE.MeshBasicMaterial({ map: part.material.map })));
      const flat = new THREE.WebGLRenderTarget(1024, 1024, { type: THREE.HalfFloatType });
      const strip = new THREE.WebGLRenderTarget(2048, 96, { type: THREE.HalfFloatType, depthBuffer: false, wrapS: THREE.RepeatWrapping });
      renderer.setRenderTarget(flat);
      renderer.render(face, view); // the camera only ever sees the wheels from the car's left
      unroll.material.uniforms.photo.value = flat.texture;
      renderer.setRenderTarget(strip);
      renderer.render(unrollScene, view);
      const ring = new THREE.WebGLRenderTarget(1, 96, { type: THREE.HalfFloatType, depthBuffer: false });
      average.material.uniforms.photo.value = strip.texture;
      renderer.setRenderTarget(ring);
      renderer.render(averageScene, view);
      renderer.setRenderTarget(null);
      flat.dispose();
      w.turn = { value: 0 };
      w.blur = { value: 0 };
      w.closed = { value: 0 };
      for (const part of tyre) {
        const m = part.material = part.material.clone();
        m.normalScale.set(0, 0);
        m.onBeforeCompile = shader => {
          Object.assign(shader.uniforms, { strip: { value: strip.texture }, ring: { value: ring.texture }, turn: w.turn, blur: w.blur, closed: w.closed });
          shader.vertexShader = shader.vertexShader.replace('#include <common>', '#include <common>\nvarying vec2 wheelAt;')
            .replace('#include <begin_vertex>', '#include <begin_vertex>\nwheelAt = position.yz;');
          shader.fragmentShader = shader.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec2 wheelAt;\nuniform sampler2D strip, ring;\nuniform float turn, blur, closed;')
            .replace('#include <map_fragment>', `
              float angle = atan(wheelAt.y, wheelAt.x) - turn, high = clamp((length(wheelAt) - ${inner.toFixed(3)}) / ${(R - inner).toFixed(3)}, 0.01, 0.97);
              vec3 seen = vec3(0.0);
              for (int i = 0; i < 48; i++) seen += textureLod(strip, vec2((angle + blur * ((float(i) + 0.5) / 48.0 - 0.5)) / 6.2831853, high), 0.0).rgb;
              diffuseColor.rgb = mix(seen / 48.0, textureLod(ring, vec2(0.5, high), 0.0).rgb, closed);`);
        };
      }
    }

    // Rims: cover the spokes with the shape they sweep out.
    const cover = new THREE.MeshStandardMaterial({ map: smear, roughness: 0.55, envMap: daylight, envMapIntensity: 0.85, side: THREE.DoubleSide });
    for (const w of wheels) {
      const hub = w.parts.find(part => /wheel_hub/.test(part.material.name)).geometry, p = hub.attributes.position;
      const steps = 14, edge = 0.245, reach = new Array(steps + 1).fill(-1);
      for (const i of hub.index.array) {
        const n = Math.round(Math.hypot(p.getY(i), p.getZ(i)) / edge * steps);
        if (n <= steps) reach[n] = Math.max(reach[n], p.getX(i) * w.side);
      }
      for (let n = 1; n <= steps; n++) if (reach[n] < 0) reach[n] = reach[n - 1];
      if (reach[0] < 0) reach[0] = reach[1];
      const shape = new THREE.LatheGeometry(reach.map((x, n) => new THREE.Vector2(n / steps * edge, x + 0.004)), 48);
      const at = shape.attributes.position, uv = shape.attributes.uv;
      for (let i = 0; i < at.count; i++) uv.setXY(i, Math.hypot(at.getX(i), at.getZ(i)) / R, 0.5);
      shape.rotateZ(-w.side * Math.PI / 2);
      const disc = new THREE.Mesh(shape, cover);
      disc.receiveShadow = true;
      w.axle.add(disc);
    }
  }

  // ---------- light ----------
  scene.add(new THREE.HemisphereLight(0xd6e6ff, 0x66696a, 1.1));
  const sun = new THREE.DirectionalLight(0xfff1dc, 3.4);
  sun.castShadow = true;
  sun.shadow.mapSize.set(1024, 1024);
  Object.assign(sun.shadow.camera, { left: -5, right: 5, top: 5, bottom: -5, near: 1, far: 80 });
  sun.shadow.bias = -0.0004;
  sun.shadow.normalBias = 0.02;
  scene.add(sun, sun.target);

  // ---------- racing line ----------
  const N = line.points.length, L = line.length;
  const curve = new THREE.CatmullRomCurve3(line.points.map(p => new THREE.Vector3(...p)), true, 'centripetal');
  const normals = line.normals.map(n => new THREE.Vector3(...n));
  const at = (list, s, mix) => {
    const f = (((s / L) % 1 + 1) % 1) * N, i = Math.floor(f) % N;
    return mix(list[i], list[(i + 1) % N], f - Math.floor(f));
  };
  const speedAt = s => at(line.speed, s, (a, b, t) => a + (b - a) * t);
  const normal = new THREE.Vector3();
  const normalAt = s => at(normals, s, (a, b, t) => normal.copy(a).lerp(b, t).normalize());

  const pos = new THREE.Vector3(), fwd = new THREE.Vector3(), up = new THREE.Vector3(), left = new THREE.Vector3();
  const ahead = new THREE.Vector3(), front = new THREE.Vector3(), rear = new THREE.Vector3(), lside = new THREE.Vector3(), rside = new THREE.Vector3();
  const basis = new THREE.Matrix4(), carTurn = new THREE.Quaternion(), camTurn = new THREE.Quaternion();
  const contacts = [[1, 1], [1, -1], [-1, 1], [-1, -1]].map(([end, side]) =>
    ({ f: end > 0 ? CONFIG.frontAxle : CONFIG.rearAxle, l: side * CONFIG.halfTrack, p: new THREE.Vector3(), h: null }));
  const start = Number(new URLSearchParams(location.search).get('s')) || CONFIG.startAt;
  let s = start % L, first = true, lastSpeed = speedAt(s), pitch = 0, spin = 0, steering = 0;

  function placeCar(dt) {
    const u = (s / L) % 1;
    curve.getPoint(u, pos);
    curve.getTangent(u, fwd).normalize();
    curve.getTangent((u + 6 / L) % 1, ahead).normalize();
    const steer = THREE.MathUtils.clamp(Math.asin(fwd.z * ahead.x - fwd.x * ahead.z) / 6 * 3.2 * 1.4, -0.3, 0.3);
    up.copy(normalAt(s)).lerp(THREE.Object3D.DEFAULT_UP, 0.3).normalize();
    left.crossVectors(up, fwd).normalize();
    up.crossVectors(fwd, left).normalize();

    // Rest each wheel on the real surface, with suspension to soak up bumps and kerbs.
    const settle = first ? 1 : 1 - Math.exp(-22 * dt);
    for (const c of contacts) {
      c.p.copy(pos).addScaledVector(fwd, c.f).addScaledVector(left, c.l);
      // Follow the slope of the line exactly and smooth only what is left over.
      const ground = groundHeight(c.p.x, c.p.z, c.p.y);
      const bump = ground === null ? c.h ?? 0 : ground - c.p.y; // roll straight over small holes in the model
      c.h = c.h === null ? bump : c.h + (bump - c.h) * settle;
      c.soft = first || c.soft === undefined ? c.h : c.soft + (c.h - c.soft) * settle;
      c.soft = Math.max(bump - 0.03, Math.min(c.soft, bump + 0.01)); // never hang in the air or sink into a kerb
      c.p.y += c.soft;
    }
    const [fl, fr, rl, rr] = contacts.map(c => c.p);
    front.addVectors(fl, fr).multiplyScalar(0.5);
    rear.addVectors(rl, rr).multiplyScalar(0.5);
    lside.addVectors(fl, rl);
    rside.addVectors(fr, rr);
    fwd.subVectors(front, rear).normalize();
    left.subVectors(lside, rside);
    up.crossVectors(fwd, left).normalize();
    left.crossVectors(up, fwd).normalize();
    pos.addVectors(front, rear).multiplyScalar(0.5).addScaledVector(fwd, -(CONFIG.frontAxle + CONFIG.rearAxle) / 2);
    carTurn.setFromRotationMatrix(basis.makeBasis(left, up, fwd));

    // The nose dips slightly under braking and lifts under power.
    const speed = speedAt(s), push = dt > 0 ? (speed - lastSpeed) / dt : 0;
    lastSpeed = speed;
    pitch += (THREE.MathUtils.clamp(-push * 0.00045, -0.012, 0.01) - pitch) * Math.min(1, dt * 6);
    car.position.copy(pos);
    car.quaternion.copy(carTurn);
    body.rotation.x = pitch; // only the body tips; the tyres stay on the road

    // At true speed the lettering could never be read, so in slow corners the wheels are shown turning
    // slowly. As the car speeds up they blend into their true speed, blurred to a full ring.
    const { readable, blurred, spin: slowSpin } = CONFIG.lettering, haste = THREE.MathUtils.smoothstep(speed * 3.6, readable, blurred);
    const rolling = THREE.MathUtils.lerp(slowSpin, speed / CONFIG.wheelRadius, haste ** 3), streak = Math.max(0.008, rolling * CONFIG.shutter * haste); // never quite 0, to keep edges smooth
    spin = (spin + rolling * dt) % (Math.PI * 2);
    steering += (steer - steering) * (first ? 1 : 1 - Math.exp(-9 * dt));
    for (const w of wheels) {
      w.turn.value = spin;
      w.blur.value = streak;
      w.closed.value = THREE.MathUtils.smoothstep(haste, 0.15, 0.85);
      if (w.front) w.pivot.rotation.y = steering;
    }
  }

  const az = THREE.MathUtils.degToRad(CONFIG.azimuth), el = THREE.MathUtils.degToRad(CONFIG.elevation);
  const camOffset = new THREE.Vector3(Math.sin(az) * Math.cos(el), Math.sin(el), Math.cos(az) * Math.cos(el)).multiplyScalar(CONFIG.distance);
  const target = new THREE.Vector3(), eye = new THREE.Vector3(), flat = new THREE.Vector3(), edge = new THREE.Vector3();
  function placeCamera(dt) {
    if (first) camTurn.copy(carTurn); else camTurn.slerp(carTurn, 1 - Math.exp(-14 * dt));
    target.set(0, CONFIG.lookAt.up, CONFIG.lookAt.forward).applyQuaternion(camTurn).add(pos);
    eye.copy(camOffset).applyQuaternion(camTurn).add(target);
    camera.position.copy(eye);
    camera.up.set(0, 1, 0).applyQuaternion(camTurn);
    camera.lookAt(target);

    // Cut-away: planes keep their positive side; geometry is removed only where both say no.
    flat.subVectors(eye, pos).addScaledVector(up, -flat.dot(up)).normalize();
    sidePlane.setFromNormalAndCoplanarPoint(edge.copy(flat).negate(), target.copy(pos).addScaledVector(flat, 2.6));
    roadPlane.setFromNormalAndCoplanarPoint(edge.copy(up).negate(), target.copy(pos).addScaledVector(up, 0.12));

    sun.target.position.copy(pos);
    sun.position.copy(pos).addScaledVector(sunDir, 40);
    first = false;
  }

  // ---------- size ----------
  function resize() {
    const w = canvas.clientWidth, h = canvas.clientHeight;
    if (!w || !h) return;
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    const { wide, tall } = CONFIG.viewWidth;
    const across = THREE.MathUtils.mapLinear(THREE.MathUtils.clamp(camera.aspect, 0.6, 1.6), 0.6, 1.6, tall, wide);
    const high = Math.max(across / camera.aspect, 5);
    camera.fov = THREE.MathUtils.radToDeg(2 * Math.atan(high / 2 / CONFIG.distance));
    camera.updateProjectionMatrix();
    renderer.render(scene, camera);
  }

  function step(dt) {
    s = (s + speedAt(s) * dt) % L;
    placeCar(dt);
    placeCamera(dt);
  }
  step(0);
  resize();
  new ResizeObserver(resize).observe(canvas);

  // Only run while the opening screen is visible.
  let last = 0, slow = 0, counted = 0;
  const frame = now => {
    const gap = now - last, dt = Math.min(gap / 1000, 0.1) * CONFIG.timeScale;
    last = now;
    // Trade a little sharpness for smoothness on slower graphics.
    if (gap < 250) { counted++; if (gap > 22) slow++; }
    if (counted === 60) {
      const ratio = renderer.getPixelRatio();
      if (slow > 12 && ratio > 0.75) { renderer.setPixelRatio(Math.max(0.75, ratio * 0.88)); resize(); }
      counted = slow = 0;
    }
    step(dt);
    renderer.render(scene, camera);
  };
  new IntersectionObserver(([e]) => {
    last = performance.now();
    renderer.setAnimationLoop(e.isIntersecting ? frame : null);
  }).observe(canvas);
}
