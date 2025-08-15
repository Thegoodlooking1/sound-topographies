// Import core Three.js and the OrbitControls helper
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';

// Grab elements from the page
const app      = document.getElementById('app');
const audioEl  = document.getElementById('audio');
const fileInput = document.getElementById('file');
const playBtn  = document.getElementById('play');

// Helpful guard (optional)
if (!app || !audioEl || !fileInput || !playBtn) {
  throw new Error('Missing DOM elements: check that #app, #audio, #file, and #play exist in index.html');
}

// Nice ready-to-use palettes
const PALETTES = {
  neon:    [0x1A4BFF, 0x00FFF7, 0x00FF66, 0xFFD84D, 0xFF5F5D], // blue→cyan→green→gold→coral
  sunset:  [0x2B2D42, 0xEF476F, 0xFFD166, 0x06D6A0, 0x118AB2], // deep slate→pink→amber→mint→teal
  glacier: [0x0B132B, 0x1C2541, 0x3A506B, 0x5BC0BE, 0xF2F2F2]  // night→indigo→steel→ice→white
};

// Pick your default palette here
let activePalette = 'neon';

// Linear interpolate between two THREE.Color
function lerpColor(c1, c2, t) {
  return new THREE.Color(
    c1.r + (c2.r - c1.r) * t,
    c1.g + (c2.g - c1.g) * t,
    c1.b + (c2.b - c1.b) * t
  );
}

// Sample a multi-stop gradient (array of hex) at t∈[0,1]
function samplePalette(paletteName, t) {
  const stops = PALETTES[paletteName];
  const n = stops.length;
  const scaled = t * (n - 1);
  const i = Math.floor(scaled);
  const f = scaled - i;

  const cA = new THREE.Color(stops[Math.max(0, Math.min(i, n - 1))]);
  const cB = new THREE.Color(stops[Math.max(0, Math.min(i + 1, n - 1))]);

  return lerpColor(cA, cB, f);
}


// === SETUP: SCENE, CAMERA, RENDERER ===

// Create renderer with anti-aliasing for smoother edges
const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setSize(window.innerWidth, window.innerHeight);           // Fill screen
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));      // Avoid over-rendering on high DPI screens
renderer.setClearColor(0x000000, 1);                               // Background color (black)
document.getElementById('app').appendChild(renderer.domElement);   // Add canvas to page

// Create a new Scene (the "world" where all objects live)
const scene = new THREE.Scene();

// Perspective camera: field of view, aspect ratio, near/far clipping planes
const camera = new THREE.PerspectiveCamera(55, window.innerWidth / window.innerHeight, 0.1, 1000);
camera.position.set(0, 35, 70); // Place camera above and away from the center

// OrbitControls: lets you click+drag to rotate, scroll to zoom
const controls = new OrbitControls(camera, renderer.domElement);
controls.enableDamping = true; // Smooth motion

// === LIGHTING ===

// Directional light simulates sunlight
const dir = new THREE.DirectionalLight(0xffffff, 1.2);
dir.position.set(20, 40, 20);
scene.add(dir);

// Ambient light fills in shadows so nothing is pitch black
scene.add(new THREE.AmbientLight(0xffffff, 0.25));

renderer.outputColorSpace = THREE.SRGBColorSpace;

const rim = new THREE.DirectionalLight(0xffffff, 0.6);
rim.position.set(-40, 20, -30);
scene.add(rim);


// === TERRAIN GEOMETRY ===

// Terrain size (width, height in world units) and resolution (number of segments)
const WIDTH = 120;
const HEIGHT = 120;
const RES_X = 128;   // columns
const RES_Y = 128;   // rows

// Create a plane subdivided into RES_X × RES_Y vertices
const geo = new THREE.PlaneGeometry(WIDTH, HEIGHT, RES_X - 1, RES_Y - 1);

// Per-vertex colors (3 floats per vertex)
const colorAttr = new THREE.BufferAttribute(
  new Float32Array(geo.attributes.position.count * 3),
  3
);
geo.setAttribute('color', colorAttr);


// Creating terrain metarial
const mat = new THREE.MeshStandardMaterial({
  vertexColors: true,   // ← important
  metalness: 0.2,
  roughness: 0.75,
  side: THREE.DoubleSide,
  emissive: new THREE.Color(0x111111)
});

// Rotate so the plane lies flat (default faces forward)
geo.rotateX(-Math.PI / 2);

// Combine geometry + material into a mesh and add to scene
const mesh = new THREE.Mesh(geo, mat);
scene.add(mesh);

// Optional: Grid helper to provide scale reference
const grid = new THREE.GridHelper(140, 14, 0x222222, 0x222222);
scene.add(grid);

// === AUDIO ANALYSIS SETUP ===

// Web Audio API variables
let audioCtx, analyser, freqData, sourceNode;
const FFT_SIZE = 1024; // Must be power of two; determines frequency resolution

// Function to initialize audio analysis
function initAudio() {
  if (audioCtx) return; // Prevent reinitializing

  // Create audio context (browser's audio processing graph)
  audioCtx = new (window.AudioContext || window.webkitAudioContext)();
  
  // Create an analyser node to get frequency data
  analyser = audioCtx.createAnalyser();
  analyser.fftSize = FFT_SIZE;
  analyser.smoothingTimeConstant = 0.85; // Smooth changes between frames
  
  // Create buffer to store frequency data
  freqData = new Uint8Array(analyser.frequencyBinCount);

  // Connect the HTML <audio> element to the analyser
  sourceNode = audioCtx.createMediaElementSource(audioEl);
  sourceNode.connect(analyser);
  analyser.connect(audioCtx.destination); // Output sound to speakers
}

// === UI INTERACTIONS ===

// Handle file upload
fileInput.addEventListener('change', e => {
  const file = e.target.files?.[0];
  if (!file) return;
  const url = URL.createObjectURL(file); // Local object URL for the file
  audioEl.src = url;
  audioEl.load();
  initAudio();
});

// Play/pause button
playBtn.addEventListener('click', async () => {
  initAudio();
  if (audioCtx.state === 'suspended') await audioCtx.resume(); // Resume if paused
  if (audioEl.paused) {
    audioEl.play();
  } else {
    audioEl.pause();
  }
});

// === TERRAIN UPDATE BASED ON AUDIO ===

// Cache references so we don't re-lookup every frame
const pos = geo.attributes.position;
const baseY = new Float32Array(pos.count);
for (let i = 0; i < pos.count; i++) baseY[i] = pos.getY(i);

// If you added smoothing earlier:
const smoothY = new Float32Array(pos.count);
for (let i = 0; i < pos.count; i++) smoothY[i] = baseY[i];

const MAX_HEIGHT = 12;     // keep consistent with your height scale
const LERP = 0.15;         // if using smoothing
const COLS = RES_X;        // alias once; don't re-declare elsewhere
const ROWS = RES_Y;

function updateTerrainFromSpectrum() {
  if (!analyser) return;

  analyser.getByteFrequencyData(freqData);

  // 1) heights
  for (let r = 0; r < ROWS; r++) {
    for (let c = 0; c < COLS; c++) {
      const idx = r * COLS + c;
      const bin = Math.floor((c / (COLS - 1)) * (freqData.length - 1));
      const val = freqData[bin] / 255;               // 0..1
      const height = Math.pow(val, 1.6) * MAX_HEIGHT;

      // smoothing (optional)
      const targetY = baseY[idx] + height;
      smoothY[idx] = smoothY[idx] + (targetY - smoothY[idx]) * LERP;
      pos.setY(idx, smoothY[idx]);
    }
  }
  pos.needsUpdate = true;
  geo.computeVertexNormals();

  // 2) colors (no new const cols/rows here — reuse COLS/ROWS)
  const ca = colorAttr.array; // Float32Array (r,g,b,r,g,b,...)
  let ptr = 0;
  for (let r = 0; r < ROWS; r++) {
    for (let c = 0; c < COLS; c++) {
      const idx = r * COLS + c;
      const h = (pos.getY(idx) - baseY[idx]);       // ~0..MAX_HEIGHT
      let t = Math.max(0, Math.min(1, h / MAX_HEIGHT));

      // Optional: mix in slight column-based tint for banding
      // t = Math.min(1, t * 0.85 + (c / (COLS - 1)) * 0.15);

      const col = samplePalette(activePalette, t);
      ca[ptr++] = col.r;
      ca[ptr++] = col.g;
      ca[ptr++] = col.b;
    }
  }
  colorAttr.needsUpdate = true;
}

// === MAIN ANIMATION LOOP ===
function tick() {
  requestAnimationFrame(tick);        // Call again on next frame
  updateTerrainFromSpectrum();        // Adjust terrain heights
  controls.update();                  // Smooth camera movement
  renderer.render(scene, camera);     // Draw the frame
}
tick();

// === HANDLE WINDOW RESIZE ===
window.addEventListener('resize', () => {
  const w = window.innerWidth, h = window.innerHeight;
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
  renderer.setSize(w, h);
});
