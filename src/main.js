import * as THREE from 'three'
import {GLTFLoader} from 'three/examples/jsm/loaders/GLTFLoader.js'; 
import { Sky } from 'three/examples/jsm/objects/Sky.js'; 

const _tmpV3 = new THREE.Vector3();

function clamp(v, a, b) { return Math.max(a, Math.min(b, v)); }
function smoothstep(edge0, edge1, x) {
  const t = clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

class ZonedModel {
  /**
   * @param {Object} cfg
   * @param {string} cfg.url                      - path to glb/gltf
   * @param {THREE.Object3D} cfg.parent           - where to add the model
   * @param {{startX:number, endX:number}} cfg.opacityZone
   * @param {number} [cfg.ease=2]                 - fade edge width (world units)
   * @param {THREE.Vector3|number[]} [cfg.position=[0,0,0]]
   * @param {number} [cfg.rotationY=0]
   * @param {number|THREE.Vector3|number[]} [cfg.scale=1]
   * @param {GLTFLoader} [cfg.loader]             - optional, otherwise a new one
   */
  constructor(cfg) {
    this.cfg = { ease: 2, position: [0,0,0], rotationY: 0, scale: 1, ...cfg };
    this.loader = cfg.loader || new GLTFLoader();

    this.root = null;        // the loaded scene
    this.materials = [];     // cached materials for fast opacity updates
    this.alpha = 0;          // current opacity
  }

  async load() {
    const gltf = await new Promise((res, rej) => {
      this.loader.load(this.cfg.url, res, undefined, rej);
    });
    this.root = gltf.scene;

    // transform
    const { position, rotationY, scale } = this.cfg;
    if (Array.isArray(position)) this.root.position.set(...position);
    else this.root.position.copy(position);

    this.root.rotation.y = rotationY;

    if (Array.isArray(scale)) this.root.scale.set(...scale);
    else if (scale instanceof THREE.Vector3) this.root.scale.copy(scale);
    else this.root.scale.setScalar(scale);

    

    // start hidden until first update() decides visibility
    this.setOpacity(0);

    // add to scene graph
    this.cfg.parent.add(this.root);
    return this;
  }

  /** Call every frame */
  update() {
    if (!this.root) return;

    // world X position
    this.root.getWorldPosition(_tmpV3);
    const x = _tmpV3.x;

    const { startX, endX } = this.cfg.opacityZone;
    const ease = this.cfg.ease;

    let a = 0;
    if (x <= startX - ease || x >= endX + ease) {
      a = 0; // fully invisible
    } else if (x >= startX && x <= endX) {
      a = 1; // fully visible
    } else if (x > startX - ease && x < startX) {
      // entering on the left edge
      a = smoothstep(startX - ease, startX, x);
    } else if (x > endX && x < endX + ease) {
      // exiting on the right edge
      a = 1 - smoothstep(endX, endX + ease, x);
    }

    this.setOpacity(a);
  }

  setOpacity(a) {
    // toggle visibility for perf if fully hidden
    const visible = a > 0.001;
    if (this.root) this.root.visible = visible;

    // only touch materials if visible or changing
    if (!visible && this.alpha === 0) return;

    this.alpha = a;
    for (const m of this.materials) {
      m.opacity = a;
      // Optional: if you want reflections to dim as well
      if ('envMapIntensity' in m) m.envMapIntensity = 0.5 * a + 0.05;
    }
  }
}

// renderer
const renderer = new THREE.WebGLRenderer({antialias: true});
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 0.65;
//attach to document
document.getElementById('canvas3D').appendChild(renderer.domElement);

//scene, camera and lighting
const scene = new THREE.Scene();
scene.background = new THREE.Color(0x000000);

const camera = new THREE.PerspectiveCamera(60, window.innerWidth / window.innerHeight, 0.1, 100);
camera.position.set(4.5, 3, -4.5);
camera.lookAt(1.5,0,1.5);

// camera.position.set(20, 1, 0);
// camera.lookAt(0,0,0);

let light  = new THREE.AmbientLight(0xffffff, 0);
scene.add(light);

let light1 = new THREE.SpotLight(0xffffff, 100);
light1.angle = Math.PI/6
light1.penumbra = 0.25;       // soft edge
light1.decay = 2;   
light1.position.set(0, 5, 0);
light1.lookAt(0, 0, 0);
scene.add(light1);


const ground = new THREE.Mesh(
  new THREE.PlaneGeometry(50, 50),
  new THREE.MeshStandardMaterial({ roughness: 1, metalness: 0 })
);
ground.rotation.x = -Math.PI / 2;
scene.add(ground);

// load a color (albedo) texture from public/textures/
const texLoader = new THREE.TextureLoader();
const groundTex = texLoader.load('/textures/hangar.jpg', () => {
  
});
groundTex.colorSpace = THREE.SRGBColorSpace;
ground.material.map = groundTex;

const sky = new Sky();
sky.scale.setScalar(450000);
scene.add(sky);


// --- darker dusk ---
const params = {
  turbidity: 16,         // more haze/cloudiness
  rayleigh: 0.7,         // less blue → warmer
  mieCoefficient: 0.06,  // more aerosols → glowier horizon
  mieDirectionalG: 0.74, // softer forward scattering
  elevation: 1.4,        // sun very low
  azimuth: 235
};

const u = sky.material.uniforms;
u.turbidity.value       = params.turbidity;
u.rayleigh.value        = params.rayleigh;
u.mieCoefficient.value  = params.mieCoefficient;
u.mieDirectionalG.value = params.mieDirectionalG;

const phi   = THREE.MathUtils.degToRad(90 - params.elevation);
const theta = THREE.MathUtils.degToRad(params.azimuth);
u.sunPosition.value.setFromSphericalCoords(1, phi, theta);

// Tone mapping: darker overall
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 0.6; // 0.5–0.8 = dusk range

// Regenerate env map from the updated sky (for PBR lighting)
const pmrem = new THREE.PMREMGenerator(renderer);
scene.environment = pmrem.fromScene(sky).texture;
// pmrem.dispose(); // keep if you won't change sky again


// objects
let frame = new THREE.Object3D();

const loader = new GLTFLoader();

loader.load("/models/hangar/scene.gltf", (glb) => {
  const root = glb.scene;
  root.position.set(0, 3.7, -0.9);
  root.rotateY(Math.PI/2)
  root.scale.set(0.25,0.25,0.40)
  scene.add(root);
})

const zoned = []; // keep instances to update each frame

// P-40
zoned.push(
  await new ZonedModel({
    url: '/models/p40/scene.gltf',
    parent: frame,
    loader,
    position: [-2, 0, 0],
    rotationY: Math.PI/2,
    scale: 0.0075,
    opacityZone: { startX: 1.2, endX: 2.5 }, // visible only between x∈[-5,5]
    ease: 2                                   // 2-unit soft edges
  }).load()
);

// Spitfire
zoned.push(
  await new ZonedModel({
    url: '/models/spitfire.glb',
    parent: frame,
    loader,
    position: [2.5, 0, 0],
    rotationY: Math.PI/2,
    scale: 0.01,
    opacityZone: { startX: -1, endX: 0.2 },
    ease: 2.5
  }).load()
);

// P-51
zoned.push(
  await new ZonedModel({
    url: '/models/p51/scene.gltf',
    parent: frame,
    loader,
    position: [10, 0, 0],
    rotationY: Math.PI/2,
    scale: 0.065,
    opacityZone: { startX: 1, endX: 1.005 },
    ease: 3
  }).load()
);

scene.add(frame);

//scroll logic

let EMPTY_START_X = -10; // start of travel
let EMPTY_END_X   =  5; // end of travel

const page = document.querySelector('.page');

function updateFromScroll() {
  if (!page) return;
  const max = page.scrollHeight - page.clientHeight; //total scrollable space
  const t = max > 0 ? page.scrollTop / max : 0;// progress in range of 0-1
  const clamped = THREE.MathUtils.clamp(t, 0, 1); //safety check
  frame.position.x = THREE.MathUtils.lerp(EMPTY_START_X, EMPTY_END_X, clamped);
}

//render loop
function animate() {
  renderer.render(scene, camera);
  if(page){
    updateFromScroll();
  }
  for (const z of zoned) z.update();
  requestAnimationFrame(animate);
}
animate();


