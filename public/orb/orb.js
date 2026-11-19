/**
 * J.A.R.V.I.S — Multi-mode particle visualization (Mobile Vanilla JS Port).
 */

function createOrb(canvas) {
  let destroyed = false;
  const N = 2000;

  let renderer;
  try {
    renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true, powerPreference: "default", failIfMajorPerformanceCaveat: false });
    renderer.setPixelRatio(window.devicePixelRatio || 1);
    renderer.setSize(window.innerWidth, window.innerHeight);
    // Fond transparent : le wallpaper CSS doit rester visible derrière l'orbe (spec 060 T050).
    renderer.setClearColor(0x050508, 0);
  } catch (err) {
    console.error("[ORB] WebGL non supporté ou indisponible, passage en mode 2D fallback :", err);
    return create2DFallbackOrb(canvas);
  }

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(
    45,
    window.innerWidth / window.innerHeight,
    1,
    1000
  );
  camera.position.z = 80;

  // ── Standalone 3D Models (Nexus, Aether, Quanta, Fracture, Chroma, Helion, Pulse, Nova, Spectra)
  let nexus = null;
  let aether = null;
  let quanta = null;
  let fracture = null;
  let chroma = null;
  let helion = null;
  let pulse = null;
  let nova = null;
  let spectra = null;
  let echo = null;

  // ── Particles ──────────────────────────────────────────────────────────────
  const geo = new THREE.BufferGeometry();
  const pos = new Float32Array(N * 3);
  const vel = new Float32Array(N * 3);
  const phase = new Float32Array(N);

  for (let i = 0; i < N; i++) {
    const theta = Math.random() * Math.PI * 2;
    const phi = Math.acos(2 * Math.random() - 1);
    const r = Math.pow(Math.random(), 0.5) * 25;
    pos[i * 3] = r * Math.sin(phi) * Math.cos(theta);
    pos[i * 3 + 1] = r * Math.sin(phi) * Math.sin(theta);
    pos[i * 3 + 2] = r * Math.cos(phi);
    phase[i] = Math.random() * 1000;
  }

  geo.setAttribute("position", new THREE.BufferAttribute(pos, 3));

  const mat = new THREE.PointsMaterial({
    color: 0xdf6a49,
    size: 0.4,
    transparent: true,
    opacity: 0.6,
    sizeAttenuation: true,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });

  const points = new THREE.Points(geo, mat);
  scene.add(points);

  // ── Connection lines ────────────────────────────────────────────────────────
  const MAX_LINES = 8000;
  const linePos = new Float32Array(MAX_LINES * 6);
  const lineGeo = new THREE.BufferGeometry();
  lineGeo.setAttribute("position", new THREE.BufferAttribute(linePos, 3));
  lineGeo.setDrawRange(0, 0);

  const lineMat = new THREE.LineBasicMaterial({
    color: 0xdf6a49,
    transparent: true,
    opacity: 0.0,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });

  const lines = new THREE.LineSegments(lineGeo, lineMat);
  scene.add(lines);

  // ── Electrons ──────────────────────────────────────────────────────────────
  const MAX_ELECTRONS = 200;
  const electronGeo = new THREE.BufferGeometry();
  const electronPos = new Float32Array(MAX_ELECTRONS * 3);
  electronGeo.setAttribute(
    "position",
    new THREE.BufferAttribute(electronPos, 3)
  );
  electronGeo.setDrawRange(0, 0);

  const electronMat = new THREE.PointsMaterial({
    color: 0xffffff,
    size: 0.8,
    transparent: true,
    opacity: 1.0,
    sizeAttenuation: true,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });

  const electronPoints = new THREE.Points(electronGeo, electronMat);
  scene.add(electronPoints);

  const activeElectrons = [];
  let electronSpawnRate = 0;
  let targetElectronRate = 0;
  let lastElectronSpawn = 0;

  // ── Rings Shader (ORB Anneaux) ──────────────────────────────────────────────
  const ringsGeo = new THREE.PlaneGeometry(2, 2);
  const ringsUniforms = {
    iTime: { value: 0 },
    iResolution: { value: new THREE.Vector3(window.innerWidth, window.innerHeight, window.innerWidth / window.innerHeight) },
    hue: { value: 0 },
    hover: { value: 0 },
    rot: { value: 0 },
    hoverIntensity: { value: 0.2 },
    backgroundColor: { value: new THREE.Vector3(0, 0, 0) },
    audioIntensity: { value: 0 }
  };

  const ringsVert = `
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = vec4(position.xyz, 1.0);
    }
  `;

  const ringsFrag = `
    precision highp float;

    uniform float iTime;
    uniform vec3 iResolution;
    uniform float hue;
    uniform float hover;
    uniform float rot;
    uniform float hoverIntensity;
    uniform vec3 backgroundColor;
    uniform float audioIntensity;
    varying vec2 vUv;

    vec3 rgb2yiq(vec3 c) {
      float y = dot(c, vec3(0.299, 0.587, 0.114));
      float i = dot(c, vec3(0.596, -0.274, -0.322));
      float q = dot(c, vec3(0.211, -0.523, 0.312));
      return vec3(y, i, q);
    }
    
    vec3 yiq2rgb(vec3 c) {
      float r = c.x + 0.956 * c.y + 0.621 * c.z;
      float g = c.x - 0.272 * c.y - 0.647 * c.z;
      float b = c.x - 1.106 * c.y + 1.703 * c.z;
      return vec3(r, g, b);
    }
    
    vec3 adjustHue(vec3 color, float hueDeg) {
      float hueRad = hueDeg * 3.14159265 / 180.0;
      vec3 yiq = rgb2yiq(color);
      float cosA = cos(hueRad);
      float sinA = sin(hueRad);
      float i = yiq.y * cosA - yiq.z * sinA;
      float q = yiq.y * sinA + yiq.z * cosA;
      yiq.y = i;
      yiq.z = q;
      return yiq2rgb(yiq);
    }

    vec3 hash33(vec3 p3) {
      p3 = fract(p3 * vec3(0.1031, 0.11369, 0.13787));
      p3 += dot(p3, p3.yxz + 19.19);
      return -1.0 + 2.0 * fract(vec3(
        p3.x + p3.y,
        p3.x + p3.z,
        p3.y + p3.z
      ) * p3.zyx);
    }

    float snoise3(vec3 p) {
      const float K1 = 0.333333333;
      const float K2 = 0.166666667;
      vec3 i = floor(p + (p.x + p.y + p.z) * K1);
      vec3 d0 = p - (i - (i.x + i.y + i.z) * K2);
      vec3 e = step(vec3(0.0), d0 - d0.yzx);
      vec3 i1 = e * (1.0 - e.zxy);
      vec3 i2 = 1.0 - e.zxy * (1.0 - e);
      vec3 d1 = d0 - (i1 - K2);
      vec3 d2 = d0 - (i2 - K1);
      vec3 d3 = d0 - 0.5;
      vec4 h = max(0.6 - vec4(
        dot(d0, d0),
        dot(d1, d1),
        dot(d2, d2),
        dot(d3, d3)
      ), 0.0);
      vec4 n = h * h * h * h * vec4(
        dot(d0, hash33(i)),
        dot(d1, hash33(i + i1)),
        dot(d2, hash33(i + i2)),
        dot(d3, hash33(i + 1.0))
      );
      return dot(vec4(31.316), n);
    }

    vec4 extractAlpha(vec3 colorIn) {
      float a = max(max(colorIn.r, colorIn.g), colorIn.b);
      return vec4(colorIn.rgb / (a + 1e-5), a);
    }

    const vec3 baseColor1 = vec3(0.611765, 0.262745, 0.996078);
    const vec3 baseColor2 = vec3(0.298039, 0.760784, 0.913725);
    const vec3 baseColor3 = vec3(0.062745, 0.078431, 0.600000);
    const float noiseScale = 0.65;

    float light1(float intensity, float attenuation, float dist) {
      return intensity / (1.0 + dist * attenuation);
    }
    float light2(float intensity, float attenuation, float dist) {
      return intensity / (1.0 + dist * dist * attenuation);
    }

    vec4 draw(vec2 uv) {
      vec3 color1 = adjustHue(baseColor1, hue);
      vec3 color2 = adjustHue(baseColor2, hue);
      vec3 color3 = adjustHue(baseColor3, hue);
      
      float ang = atan(uv.y, uv.x);
      float len = length(uv);
      float invLen = len > 0.0 ? 1.0 / len : 0.0;

      float bgLuminance = dot(backgroundColor, vec3(0.299, 0.587, 0.114));
      
      float n0 = snoise3(vec3(uv * noiseScale, iTime * 1.3)) * 0.5 + 0.5;
      float innerRadius = 0.55 + audioIntensity * 0.02;
      float wobbleAmp = 0.08 + audioIntensity * 0.35;
      float minRadius = innerRadius + (1.0 - innerRadius) * (0.5 - wobbleAmp * 0.5);
      float maxRadius = innerRadius + (1.0 - innerRadius) * (0.5 + wobbleAmp * 0.5);
      float r0 = mix(minRadius, maxRadius, n0);
      float d0 = distance(uv, (r0 * invLen) * uv);
      float v0 = light1(1.0, 10.0, d0);

      v0 *= smoothstep(r0 * 1.05, r0, len);
      float innerFade = smoothstep(r0 * 0.8, r0 * 0.95, len);
      v0 *= mix(innerFade, 1.0, bgLuminance * 0.7);
      float cl = cos(ang + iTime * 2.0) * 0.5 + 0.5;
      
      float a = iTime * -1.0;
      vec2 pos = vec2(cos(a), sin(a)) * r0;
      float d = distance(uv, pos);
      float v1 = light2(1.5, 5.0, d);
      v1 *= light1(1.0, 50.0, d0);
      
      float v2 = smoothstep(1.0, mix(innerRadius, 1.0, n0 * 0.5), len);
      float v3 = smoothstep(innerRadius, mix(innerRadius, 1.0, 0.5), len);
      
      vec3 colBase = mix(color1, color2, cl);
      float fadeAmount = mix(1.0, 0.1, bgLuminance);
      
      vec3 darkCol = mix(color3, colBase, v0);
      darkCol = (darkCol + v1) * v2 * v3;
      darkCol = clamp(darkCol, 0.0, 1.0);
      
      vec3 lightCol = (colBase + v1) * mix(1.0, v2 * v3, fadeAmount);
      lightCol = mix(backgroundColor, lightCol, v0);
      lightCol = clamp(lightCol, 0.0, 1.0);
      
      vec3 finalCol = mix(darkCol, lightCol, bgLuminance);
      
      return extractAlpha(finalCol);
    }

    vec4 mainImage(vec2 fragCoord) {
      vec2 center = iResolution.xy * 0.5;
      float size = min(iResolution.x, iResolution.y);
      vec2 uv = (fragCoord - center) / size * 3.6;
      
      float angle = rot;
      float s = sin(angle);
      float c = cos(angle);
      uv = vec2(c * uv.x - s * uv.y, s * uv.x + c * uv.y);
      
      uv.x += hover * hoverIntensity * 0.1 * sin(uv.y * 10.0 + iTime);
      uv.y += hover * hoverIntensity * 0.1 * sin(uv.x * 10.0 + iTime);
      
      return draw(uv);
    }

    void main() {
      vec2 fragCoord = vUv * iResolution.xy;
      vec4 col = mainImage(fragCoord);
      gl_FragColor = vec4(col.rgb * col.a, col.a);
    }
  `;

  const ringsMat = new THREE.ShaderMaterial({
    vertexShader: ringsVert,
    fragmentShader: ringsFrag,
    uniforms: ringsUniforms,
    transparent: true,
    depthWrite: false,
    depthTest: false
  });

  const ringsMesh = new THREE.Mesh(ringsGeo, ringsMat);
  ringsMesh.frustumCulled = false;
  ringsMesh.visible = false;
  scene.add(ringsMesh);

  let activeThemeStr = "default";


  let activeConnections = [];

  // ── Base state vars ────────────────────────────────────────────────────────
  let state = "idle";
  let targetRadius = 25, currentRadius = 25;
  let targetSpeed = 0.3, currentSpeed = 0.3;
  let targetBright = 0.6, currentBright = 0.6;
  let targetSize = 0.4, currentSize = 0.4;
  let lineAmount = 0, targetLineAmount = 0;
  const lineDistance = 8;

  let spinX = 0, spinY = 0, spinZ = 0;
  let transitionEnergy = 0;
  let lastState = "idle";
  let cloudZ = 0, cloudZVel = 0;

  // ── Speaking-specific vars ─────────────────────────────────────────────────
  let vortexStrength = 0, targetVortex = 0;
  let breathAmp = 0, targetBreathAmp = 0;
  let shockwave = 0;
  let prevBass = 0;
  let burstCooldown = 1.5;

  let prevT = 0;
  let externalVolume = 0;

  const clock = new THREE.Clock();

  // ── Colour helpers ─────────────────────────────────────────────────────────
  let COL_BASE = new THREE.Color(0x4ca8e8);
  let COL_THINK = new THREE.Color(0x6ec4ff);
  let COL_SPEAK = new THREE.Color(0x5ab8f0);
  let COL_BRIGHT = new THREE.Color(0xb8eeff);
  let COL_FLASH = new THREE.Color(0xffffff);

  const THEMES = {
    default:     { base: 0x4ca8e8, think: 0x6ec4ff, speak: 0x5ab8f0, bright: 0xb8eeff, flash: 0xffffff },
    pastel_blue: { base: 0xCADCFC, think: 0xA0B9D1, speak: 0xB5CBE8, bright: 0xE3EDFC, flash: 0xffffff },
    sand:        { base: 0xF6E7D8, think: 0xE0CFC2, speak: 0xEADCD0, bright: 0xFAF4EE, flash: 0xffffff },
    grey:        { base: 0xE5E7EB, think: 0x9CA3AF, speak: 0xD1D5DB, bright: 0xF3F4F6, flash: 0xffffff },
    iron_man:    { base: 0xd92525, think: 0xff3b3b, speak: 0xe61919, bright: 0xff8c8c, flash: 0xffffff },
    nvidia:      { base: 0x76b900, think: 0x99e52a, speak: 0x8ae51c, bright: 0xccff88, flash: 0xffffff },
    anneaux:     { base: 0x88ccff, think: 0xaaeeff, speak: 0x99ddff, bright: 0xccffff, flash: 0xffffff },
    nexus:       { base: 0x00e5ff, think: 0x33eeff, speak: 0x00b4d8, bright: 0x90e0ef, flash: 0xffffff },
    aether:      { base: 0x9d4edd, think: 0xc77dff, speak: 0x7b2cbf, bright: 0xe0aaff, flash: 0xffffff },
    quanta:      { base: 0x8e44ad, think: 0xaf7ac5, speak: 0x9b59b6, bright: 0xebdef0, flash: 0xffffff },
    fracture:    { base: 0x00f0ff, think: 0x70a1ff, speak: 0x1e90ff, bright: 0xa8e6cf, flash: 0xffffff },
    chroma:      { base: 0xff007f, think: 0x00f2fe, speak: 0x4facfe, bright: 0xff85a2, flash: 0xffffff },
    helion:      { base: 0xffb300, think: 0xffd54f, speak: 0xff8f00, bright: 0xffecb3, flash: 0xffffff },
    pulse:       { base: 0x00e676, think: 0x69f0ae, speak: 0x00c853, bright: 0xb9f6ca, flash: 0xffffff },
    nova:        { base: 0xff3d00, think: 0xff9100, speak: 0xdd2c00, bright: 0xffd180, flash: 0xffffff },
    spectra:     { base: 0xd500f9, think: 0x00e5ff, speak: 0x651fff, bright: 0xff80ab, flash: 0xffffff },
    echo:        { base: 0x00cfff, think: 0x33eeff, speak: 0xff7508, bright: 0xffffff, flash: 0xffffff }
  };
  const _tmpColor = new THREE.Color();
  const _rainbowCol = new THREE.Color();

  // ── Demo state ─────────────────────────────────────────────────────────────
  let demoActive = false;
  let demoStartTime = 0;
  let demoBurstNextAt = 0; 
  const DEMO_DURATION = 10.0;

  function animate() {
    if (destroyed) return;
    requestAnimationFrame(animate);

    const t = clock.getElapsedTime();
    const dt = Math.min(t - prevT, 0.05);
    prevT = t;

    if (demoActive && t - demoStartTime >= DEMO_DURATION) {
      demoActive = false;
    }

    const demoElapsed = demoActive ? (t - demoStartTime) : -1;
    const demoBigBang = demoActive && demoElapsed < 2.0;
    const demoVortex = demoActive && demoElapsed >= 2.0 && demoElapsed < 5.0;
    const demoPulse = demoActive && demoElapsed >= 5.0 && demoElapsed < 7.5;
    const demoCollapse = demoActive && demoElapsed >= 7.5;

    if (demoActive) {
      if (demoBigBang) {
        targetRadius = 40; targetSpeed = 1.0; targetBright = 1.0; targetSize = 0.75;
        targetLineAmount = 1.0; targetElectronRate = 0.04;
        targetVortex = 0.5; targetBreathAmp = 2.5;
      } else if (demoVortex) {
        targetRadius = 32; targetSpeed = 0.9; targetBright = 1.0; targetSize = 0.65;
        targetLineAmount = 1.0; targetElectronRate = 0.04;
        targetVortex = 4.5; targetBreathAmp = 2.0;
      } else if (demoPulse) {
        targetRadius = 28; targetSpeed = 0.7; targetBright = 0.95; targetSize = 0.55;
        targetLineAmount = 0.9; targetElectronRate = 0.03;
        targetVortex = 2.0; targetBreathAmp = 3.0;
      } else {
        targetRadius = 10; targetSpeed = 0.5; targetBright = 0.85; targetSize = 0.5;
        targetLineAmount = 0.7; targetElectronRate = 0.015;
        targetVortex = 1.0; targetBreathAmp = 0.5;
      }
    } else {
      switch (state) {
        case "idle":
          targetRadius = 15; targetSpeed = 0.2; targetBright = 0.5; targetSize = 0.35;
          targetLineAmount = 0.15; targetElectronRate = 0;
          targetVortex = 0; targetBreathAmp = 0;
          break;

        case "listening":
          targetRadius = 12; targetSpeed = 0.3; targetBright = 0.65; targetSize = 0.4;
          targetLineAmount = 0.4; targetElectronRate = 0;
          targetVortex = 0; targetBreathAmp = 0;
          break;

        case "thinking":
          targetRadius = 9; targetSpeed = 0.5; targetBright = 0.7; targetSize = 0.3;
          targetLineAmount = 1.0; targetElectronRate = 0.015;
          targetVortex = 0; targetBreathAmp = 0;
          break;

        case "speaking":
          targetRadius = 11; targetSpeed = 0.45; targetBright = 0.78; targetSize = 0.46;
          targetLineAmount = 0.92; targetElectronRate = 0.01;
          targetVortex = 1.4; targetBreathAmp = 1.0;
          break;
      }
    }

    const L = demoActive ? 0.06 : 0.022;
    currentRadius += (targetRadius - currentRadius) * L;
    currentSpeed += (targetSpeed - currentSpeed) * L;
    currentBright += (targetBright - currentBright) * L;
    currentSize += (targetSize - currentSize) * L;
    lineAmount += (targetLineAmount - lineAmount) * L;
    electronSpawnRate += (targetElectronRate - electronSpawnRate) * L;
    vortexStrength += (targetVortex - vortexStrength) * (demoActive ? 0.08 : 0.025);
    breathAmp += (targetBreathAmp - breathAmp) * (demoActive ? 0.08 : 0.025);

    if (state !== lastState) { transitionEnergy = 1.0; lastState = state; }
    transitionEnergy *= 0.985;
    if (transitionEnergy > 0.05) {
      spinX += transitionEnergy * 0.012 * Math.sin(t * 1.7);
      spinY += transitionEnergy * 0.015;
      spinZ += transitionEnergy * 0.008 * Math.cos(t * 1.3);
    }
    if (demoActive) {
      spinY += 0.008 * (demoVortex ? 3.0 : 1.0);
      spinX += Math.sin(t * 0.7) * 0.003;
    }

    // Audio replacement for mobile (we just use externalVolume fake bass)
    let bass = 0, mid = 0, treble = 0;
    if (state === "speaking") {
      bass = externalVolume * 0.6;
      mid = externalVolume * 0.3;
      treble = externalVolume * 0.1;
    }

    const bassJump = Math.max(0, bass - prevBass - 0.04) * 5.0;
    shockwave = Math.max(shockwave * 0.82, bassJump);
    prevBass = bass;

    if (demoActive) {
      if (t >= demoBurstNextAt) {
        const intensity = demoBigBang ? 0.9 : demoVortex ? 0.6 : demoPulse ? 0.75 : 0.4;
        shockwave = Math.max(shockwave, intensity);
        if (demoBigBang && demoElapsed < 0.05) {
          shockwave = 1.0;
        }
        const interval = demoBigBang ? 0.5 : demoVortex ? 0.7 : demoPulse ? 0.9 : 1.5;
        demoBurstNextAt = t + interval + Math.random() * 0.3;
      }
    } else {
      if (state === "speaking") {
        burstCooldown -= dt;
        if (burstCooldown <= 0) {
          shockwave = Math.max(shockwave, 0.28);
          burstCooldown = 1.3 + Math.random() * 0.5;
        }
      } else {
        burstCooldown = 1.5;
      }
    }

    let zTarget = Math.sin(t * 0.12) * 8;
    if (state === "thinking") zTarget = Math.sin(t * 0.3) * 15 + Math.sin(t * 0.9) * 6;
    else if (state === "speaking") zTarget = Math.sin(t * 0.18) * 7 - bass * 8;
    else if (demoActive) zTarget = Math.sin(t * 0.4) * 12;
    cloudZVel += (zTarget - cloudZ) * 0.008;
    cloudZVel *= 0.94;
    cloudZ += cloudZVel;

    points.rotation.x = spinX; points.rotation.y = spinY; points.rotation.z = spinZ;
    points.position.z = cloudZ;
    lines.rotation.x = spinX; lines.rotation.y = spinY; lines.rotation.z = spinZ;
    lines.position.z = cloudZ;

    const p = geo.getAttribute("position");
    const a = p.array;
    const speaking = state === "speaking" && !demoActive;

    for (let i = 0; i < N; i++) {
      const i3 = i * 3;
      const x = a[i3], y = a[i3 + 1], z = a[i3 + 2];
      const px = phase[i];

      vel[i3] += Math.sin(t * 0.05 + px) * 0.001 * currentSpeed;
      vel[i3 + 1] += Math.cos(t * 0.06 + px * 1.3) * 0.001 * currentSpeed;
      vel[i3 + 2] += Math.sin(t * 0.055 + px * 0.7) * 0.001 * currentSpeed;
      vel[i3] += Math.sin(t * 0.02 + px * 2.1 + y * 0.1) * 0.0008 * currentSpeed;
      vel[i3 + 1] += Math.cos(t * 0.025 + px * 1.7 + z * 0.1) * 0.0008 * currentSpeed;
      vel[i3 + 2] += Math.sin(t * 0.022 + px * 0.9 + x * 0.1) * 0.0008 * currentSpeed;

      const dist = Math.sqrt(x * x + y * y + z * z) || 0.01;
      const radiusTarget = (speaking || demoActive)
        ? currentRadius * (1.0 + Math.sin(t * 3.5 + px * 0.2) * 0.15 * breathAmp)
        : currentRadius;

      const pullBase = demoCollapse
        ? Math.max(0, dist - radiusTarget) * 0.015 + 0.002
        : Math.max(0, dist - radiusTarget) * 0.002 + 0.0003;
      vel[i3] -= (x / dist) * pullBase;
      vel[i3 + 1] -= (y / dist) * pullBase;
      vel[i3 + 2] -= (z / dist) * pullBase;

      if (bass > 0.05) {
        const bf = (speaking || demoActive) ? bass * 0.032 : bass * 0.02;
        vel[i3] += (x / dist) * bf;
        vel[i3 + 1] += (y / dist) * bf;
        vel[i3 + 2] += (z / dist) * bf;
      }

      if (mid > 0.1) {
        const pulse = Math.sin(t * 8 + px);
        const mf = (speaking || demoActive) ? mid * 0.022 : mid * 0.012;
        vel[i3] += (x / dist) * mf * pulse;
        vel[i3 + 1] += (y / dist) * mf * pulse;
      }

      if (speaking) {
        if (vortexStrength > 0.01) {
          const xzLen = Math.sqrt(x * x + z * z) || 0.01;
          vel[i3] += (-z / xzLen) * vortexStrength * 0.0022;
          vel[i3 + 2] += (x / xzLen) * vortexStrength * 0.0022;
          vel[i3 + 1] += Math.sin(px) * vortexStrength * 0.0005;
        }
        if (shockwave > 0.005) {
          vel[i3] += (x / dist) * shockwave * 0.10;
          vel[i3 + 1] += (y / dist) * shockwave * 0.05;
          vel[i3 + 2] += (z / dist) * shockwave * 0.10;
        }
        if (breathAmp > 0.005) {
          const bp = Math.sin(t * 7.5 + px * 0.4) * breathAmp * 0.0018;
          vel[i3] += (x / dist) * bp;
          vel[i3 + 1] += (y / dist) * bp;
          vel[i3 + 2] += (z / dist) * bp;
        }
        if (treble > 0.08) {
          const jitter = (Math.random() - 0.5) * treble * 0.04;
          vel[i3] += jitter;
          vel[i3 + 1] += jitter * 0.5;
          vel[i3 + 2] += jitter;
        }
      }

      if (demoActive) {
        if (vortexStrength > 0.01) {
          const xzLen = Math.sqrt(x * x + z * z) || 0.01;
          vel[i3] += (-z / xzLen) * vortexStrength * 0.004;
          vel[i3 + 2] += (x / xzLen) * vortexStrength * 0.004;
          if (demoVortex) {
            const xyLen = Math.sqrt(x * x + y * y) || 0.01;
            vel[i3] += (-y / xyLen) * vortexStrength * 0.0015;
            vel[i3 + 1] += (x / xyLen) * vortexStrength * 0.0015;
          }
          vel[i3 + 1] += Math.sin(px * 2.3 + t) * vortexStrength * 0.001;
        }
        if (shockwave > 0.005) {
          vel[i3] += (x / dist) * shockwave * 0.18;
          vel[i3 + 1] += (y / dist) * shockwave * 0.18;
          vel[i3 + 2] += (z / dist) * shockwave * 0.18;
        }
        if (breathAmp > 0.005) {
          const bp = Math.sin(t * 9.0 + px * 0.5) * breathAmp * 0.0035;
          vel[i3] += (x / dist) * bp;
          vel[i3 + 1] += (y / dist) * bp;
          vel[i3 + 2] += (z / dist) * bp;
        }
        if (demoPulse) {
          const ringFreq = 5.0;
          const ring = Math.sin(dist * ringFreq - t * 12.0 + px) * 0.003;
          vel[i3] += (x / dist) * ring;
          vel[i3 + 1] += (y / dist) * ring;
          vel[i3 + 2] += (z / dist) * ring;
        }
        if (demoBigBang) {
          const chaos = (Math.random() - 0.5) * 0.04;
          vel[i3] += chaos;
          vel[i3 + 1] += chaos * 0.7;
          vel[i3 + 2] += chaos;
        }
      }

      const damp = demoActive ? 0.988 : 0.992;
      vel[i3] *= damp;
      vel[i3 + 1] *= damp;
      vel[i3 + 2] *= damp;
      a[i3] += vel[i3];
      a[i3 + 1] += vel[i3 + 1];
      a[i3 + 2] += vel[i3 + 2];
    }
    p.needsUpdate = true;

    if (lineAmount > 0.01) {
      const lp = lineGeo.getAttribute("position");
      const la = lp.array;
      let lineCount = 0;
      const maxDist = lineDistance * (1 + bass * ((speaking || demoActive) ? 0.8 : 0.5));
      const maxDistSq = maxDist * maxDist;
      const step = Math.max(1, Math.floor(N / 600));

      for (let i = 0; i < N && lineCount < MAX_LINES; i += step) {
        const i3 = i * 3;
        const x1 = a[i3], y1 = a[i3 + 1], z1 = a[i3 + 2];
        for (let j = i + step; j < N && lineCount < MAX_LINES; j += step) {
          const j3 = j * 3;
          const dx = a[j3] - x1, dy = a[j3 + 1] - y1, dz = a[j3 + 2] - z1;
          if (dx * dx + dy * dy + dz * dz < maxDistSq) {
            const idx = lineCount * 6;
            la[idx] = x1; la[idx + 1] = y1; la[idx + 2] = z1;
            la[idx + 3] = a[j3]; la[idx + 4] = a[j3 + 1]; la[idx + 5] = a[j3 + 2];
            lineCount++;
          }
        }
      }
      lineGeo.setDrawRange(0, lineCount * 2);
      lp.needsUpdate = true;
      lineMat.opacity = lineAmount * 0.12 + shockwave * 0.15;

      activeConnections = [];
      for (let c = 0; c < Math.min(lineCount, 500); c++) {
        const ci = c * 6;
        activeConnections.push({
          x1: la[ci], y1: la[ci + 1], z1: la[ci + 2],
          x2: la[ci + 3], y2: la[ci + 4], z2: la[ci + 5],
        });
      }
    } else {
      lineGeo.setDrawRange(0, 0);
      activeConnections = [];
    }

    const maxElec = demoActive ? 25 : speaking ? 10 : 3;
    const spawnGap = demoActive ? 0.06 : speaking ? 0.18 : 1.0;
    const eSpeed = demoActive
      ? 0.014 + Math.random() * 0.012
      : speaking
        ? 0.009 + Math.random() * 0.009
        : 0.003 + Math.random() * 0.003;

    if (activeConnections.length > 0 && electronSpawnRate > 0.005) {
      if (activeElectrons.length < maxElec && (t - lastElectronSpawn) > spawnGap) {
        const conn = activeConnections[Math.floor(Math.random() * activeConnections.length)];
        activeElectrons.push({
          sx: conn.x1, sy: conn.y1, sz: conn.z1,
          ex: conn.x2, ey: conn.y2, ez: conn.z2,
          t: 0,
          speed: eSpeed,
        });
        lastElectronSpawn = t;
      }
    }

    const ep = electronGeo.getAttribute("position");
    const ea = ep.array;
    let aliveCount = 0;

    for (let e = activeElectrons.length - 1; e >= 0; e--) {
      const el = activeElectrons[e];
      el.t += el.speed;
      if (el.t >= 1) { activeElectrons.splice(e, 1); continue; }
      const ei = aliveCount * 3;
      ea[ei] = el.sx + (el.ex - el.sx) * el.t;
      ea[ei + 1] = el.sy + (el.ey - el.sy) * el.t;
      ea[ei + 2] = el.sz + (el.ez - el.sz) * el.t;
      aliveCount++;
    }

    electronGeo.setDrawRange(0, aliveCount);
    ep.needsUpdate = true;

    electronPoints.rotation.x = spinX; electronPoints.rotation.y = spinY; electronPoints.rotation.z = spinZ;
    electronPoints.position.z = cloudZ;
    electronMat.size = demoActive ? 1.4 + shockwave * 1.2 : speaking ? 1.0 + shockwave * 0.8 : 0.8;
    electronMat.opacity = demoActive ? 1.0 : speaking ? 1.0 + shockwave * 0.5 : 1.0;

    if (demoActive) {
      const hue = ((t - demoStartTime) * 0.2) % 1.0;
      _rainbowCol.setHSL(hue, 1.0, 0.6);
      if (shockwave > 0.4) {
        _rainbowCol.lerp(COL_FLASH, Math.min(1, (shockwave - 0.4) * 2.0));
      }
      mat.opacity = Math.min(1.4, currentBright + shockwave * 0.3);
      mat.size = currentSize + shockwave * 0.5;
      mat.color.lerp(_rainbowCol, 0.12);
      lineMat.color.lerp(_rainbowCol, 0.12);
      lineMat.opacity = lineAmount * 0.18 + shockwave * 0.25;
      electronMat.color.lerp(_rainbowCol, 0.15);

    } else if (speaking) {
      mat.opacity = Math.min(1.2, currentBright + bass * 0.18 + shockwave * 0.25);
      mat.size = currentSize + bass * 0.20 + shockwave * 0.30;

      const pulseIntensity = (bass * 0.7 + mid * 0.2 + shockwave * 0.5);
      const wave = 0.5 + 0.5 * Math.sin(t * 12.0 + bass * 8.0);
      _tmpColor.lerpColors(COL_SPEAK, COL_BRIGHT, Math.min(1, pulseIntensity * wave));

      if (shockwave > 0.18) {
        _tmpColor.lerp(COL_FLASH, (shockwave - 0.18) * 3.0);
      }
      mat.color.lerp(_tmpColor, 0.14);
      lineMat.color.lerp(_tmpColor, 0.14);
      electronMat.color.set(0xffffff);

    } else {
      mat.opacity = currentBright + bass * 0.08;
      mat.size = currentSize + bass * 0.05;

      if (state === "thinking") {
        mat.color.lerp(COL_THINK, 0.015);
        lineMat.color.lerp(COL_THINK, 0.015);
      } else {
        mat.color.lerp(COL_BASE, 0.015);
        lineMat.color.lerp(COL_BASE, 0.015);
      }
      electronMat.color.set(0xffffff);
    }

    const isAnneaux = activeThemeStr === "anneaux";
    const isNexus = activeThemeStr === "nexus";
    const isAether = activeThemeStr === "aether";
    const isQuanta = activeThemeStr === "quanta";
    const isFracture = activeThemeStr === "fracture";
    const isChroma = activeThemeStr === "chroma";
    const isHelion = activeThemeStr === "helion";
    const isPulse = activeThemeStr === "pulse";
    const isNova = activeThemeStr === "nova";
    const isSpectra = activeThemeStr === "spectra";
    const isEcho = activeThemeStr === "echo";
    const isStandalone = isNexus || isAether || isQuanta || isFracture || isChroma || isHelion || isPulse || isNova || isSpectra || isEcho;

    if (demoActive) {
      const demoT = demoElapsed;
      camera.position.x = Math.sin(demoT * 0.5) * 12;
      camera.position.y = Math.cos(demoT * 0.35) * 8;
      camera.position.z = (isStandalone ? 92 : 80) + Math.sin(demoT * 0.6) * 15;
    } else {
      camera.position.x = Math.sin(t * 0.02) * 5;
      camera.position.y = Math.cos(t * 0.03) * 3;
      camera.position.z = isStandalone ? 92 : 80;
    }
    camera.lookAt(0, 0, cloudZ * 0.2);

    const activeModel = isNexus ? nexus : isAether ? aether : isQuanta ? quanta : isFracture ? fracture : isChroma ? chroma : isHelion ? helion : isPulse ? pulse : isNova ? nova : isSpectra ? spectra : isEcho ? echo : null;
    const hasActiveModel = Boolean(activeModel && activeModel.group && activeModel.group.visible);

    points.visible = !isAnneaux && !hasActiveModel;
    lines.visible = !isAnneaux && !hasActiveModel;
    electronPoints.visible = !isAnneaux && !hasActiveModel;
    ringsMesh.visible = isAnneaux;

    if (nexus) {
      nexus.group.visible = isNexus;
      if (isNexus) {
        try { nexus.update(t, dt, bass, mid, treble, state); } catch (e) { nexus.group.visible = false; }
      }
    }
    if (aether) {
      aether.group.visible = isAether;
      if (isAether) {
        try { aether.update(t, dt, bass, mid, treble, state); } catch (e) { aether.group.visible = false; }
      }
    }
    if (quanta) {
      quanta.group.visible = isQuanta;
      if (isQuanta) {
        try { quanta.update(t, dt, bass, mid, treble, state); } catch (e) { quanta.group.visible = false; }
      }
    }
    if (fracture) {
      fracture.group.visible = isFracture;
      if (isFracture) {
        try { fracture.update(t, dt, bass, mid, treble, state); } catch (e) { fracture.group.visible = false; }
      }
    }
    if (chroma) {
      chroma.group.visible = isChroma;
      if (isChroma) {
        try { chroma.update(t, dt, bass, mid, treble, state); } catch (e) { chroma.group.visible = false; }
      }
    }
    if (helion) {
      helion.group.visible = isHelion;
      if (isHelion) {
        try { helion.update(t, dt, bass, mid, treble, state); } catch (e) { helion.group.visible = false; }
      }
    }
    if (pulse) {
      pulse.group.visible = isPulse;
      if (isPulse) {
        try { pulse.update(t, dt, bass, mid, treble, state); } catch (e) { pulse.group.visible = false; }
      }
    }
    if (nova) {
      nova.group.visible = isNova;
      if (isNova) {
        try { nova.update(t, dt, bass, mid, treble, state); } catch (e) { nova.group.visible = false; }
      }
    }
    if (spectra) {
      spectra.group.visible = isSpectra;
      if (isSpectra) {
        try { spectra.update(t, dt, bass, mid, treble, state); } catch (e) { spectra.group.visible = false; }
      }
    }
    if (echo) {
      echo.group.visible = isEcho;
      if (isEcho) {
        try { echo.update(t, dt, bass, mid, treble, state); } catch (e) { echo.group.visible = false; }
      }
    }

    if (isAnneaux) {
      ringsUniforms.iTime.value = t;
      ringsUniforms.audioIntensity.value = bass;
    }

    try {
      renderer.render(scene, camera);
    } catch (renderErr) {
      // Ignorer les erreurs de contexte WebGL temporaires
    }
  }

  function onResize() {
    camera.aspect = window.innerWidth / window.innerHeight;
    camera.updateProjectionMatrix();
    renderer.setSize(window.innerWidth, window.innerHeight);
    ringsUniforms.iResolution.value.set(window.innerWidth, window.innerHeight, window.innerWidth / window.innerHeight);
  }

  window.addEventListener("resize", onResize);
  animate();

  const orbAPI = {
    setState(s) {
      state = s;
      if (s !== "speaking") externalVolume = 0;
    },
    setVolume(v) {
      externalVolume = v;
      if (v > 0.4) shockwave = Math.max(shockwave, v * 0.5);
    },
    triggerDemo() {
      demoActive = true;
      demoStartTime = clock.getElapsedTime();
      demoBurstNextAt = demoStartTime;
      shockwave = 1.0;
      transitionEnergy = 1.0;
    },
    destroy() {
      destroyed = true;
      window.removeEventListener("resize", onResize);
      renderer.dispose();
      nexus?.dispose?.();
      aether?.dispose?.();
      quanta?.dispose?.();
      fracture?.dispose?.();
      chroma?.dispose?.();
      helion?.dispose?.();
      pulse?.dispose?.();
      nova?.dispose?.();
      spectra?.dispose?.();
      echo?.dispose?.();
    },
    triggerEchoConstruction(duration = 3.0) {
      if (!echo && window.createEchoOrb) {
        echo = window.createEchoOrb();
        scene.add(echo.group);
      }
      activeThemeStr = "echo";
      echo?.triggerConstruction?.(duration);
    },
    setTheme(theme) {
      activeThemeStr = theme;

      try {
        if (theme === "echo") {
          if (!echo && window.createEchoOrb) { echo = window.createEchoOrb(); scene.add(echo.group); }
        } else if (theme === "spectra") {
          if (!spectra && window.createSpectraOrb) { spectra = window.createSpectraOrb(); scene.add(spectra.group); }
        } else if (theme === "nova") {
          if (!nova && window.createNovaOrb) { nova = window.createNovaOrb(); scene.add(nova.group); }
        } else if (theme === "pulse") {
          if (!pulse && window.createPulseOrb) { pulse = window.createPulseOrb(); scene.add(pulse.group); }
        } else if (theme === "helion") {
          if (!helion && window.createHelionOrb) { helion = window.createHelionOrb(); scene.add(helion.group); }
        } else if (theme === "chroma") {
          if (!chroma && window.createPlasmaOrb) { chroma = window.createPlasmaOrb(); scene.add(chroma.group); }
        } else if (theme === "fracture") {
          if (!fracture && window.createFractureOrb) { fracture = window.createFractureOrb(); scene.add(fracture.group); }
        } else if (theme === "quanta") {
          if (!quanta && window.createQuantaOrb) { quanta = window.createQuantaOrb(); scene.add(quanta.group); }
        } else if (theme === "aether") {
          if (!aether && window.createAetherOrb) { aether = window.createAetherOrb(); scene.add(aether.group); }
        } else if (theme === "nexus") {
          if (!nexus && window.createNexusOrb) { nexus = window.createNexusOrb(); scene.add(nexus.group); }
        }
      } catch (modelErr) {
        console.warn("[ORB] Erreur initialisation modèle " + theme + " :", modelErr);
      }

      if (THEMES[theme]) {
        COL_BASE.setHex(THEMES[theme].base);
        COL_THINK.setHex(THEMES[theme].think);
        COL_SPEAK.setHex(THEMES[theme].speak);
        COL_BRIGHT.setHex(THEMES[theme].bright);
        COL_FLASH.setHex(THEMES[theme].flash);
      }
    }
  };

  return orbAPI;
}

// ── Fallback ORB 2D Canvas (au cas où WebGL est désactivé ou indisponible) ───
function create2DFallbackOrb(canvas) {
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    return { setState() {}, setVolume() {}, triggerDemo() {}, destroy() {}, setTheme() {} };
  }

  let state = 'idle';
  let volume = 0;
  let animId = null;
  let destroyed = false;
  let t = 0;

  function resize() {
    canvas.width = window.innerWidth;
    canvas.height = window.innerHeight;
  }
  resize();
  window.addEventListener('resize', resize);

  const particles = [];
  for (let i = 0; i < 80; i++) {
    particles.push({
      angle: Math.random() * Math.PI * 2,
      radius: 40 + Math.random() * 80,
      speed: 0.01 + Math.random() * 0.02,
      size: 1 + Math.random() * 2.5,
      alpha: 0.3 + Math.random() * 0.7
    });
  }

  function render() {
    if (destroyed) return;
    t += 0.02;
    ctx.clearRect(0, 0, canvas.width, canvas.height);

    const cx = canvas.width / 2;
    const cy = canvas.height / 2;
    const baseColor = state === 'speaking' ? '224, 122, 95' : state === 'listening' ? '76, 168, 232' : state === 'thinking' ? '110, 196, 255' : '76, 168, 232';
    const pulse = Math.sin(t * 3) * (5 + volume * 25);

    // Glowing core
    const grad = ctx.createRadialGradient(cx, cy, 5, cx, cy, 90 + pulse);
    grad.addColorStop(0, `rgba(${baseColor}, 0.8)`);
    grad.addColorStop(0.4, `rgba(${baseColor}, 0.3)`);
    grad.addColorStop(1, `rgba(${baseColor}, 0)`);
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.arc(cx, cy, 90 + pulse, 0, Math.PI * 2);
    ctx.fill();

    // Concentric rings
    for (let r = 0; r < 3; r++) {
      ctx.strokeStyle = `rgba(${baseColor}, ${0.15 + r * 0.1})`;
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.arc(cx, cy, 35 + r * 25 + Math.sin(t * 2 + r) * 6, 0, Math.PI * 2);
      ctx.stroke();
    }

    // Orbiting particles
    particles.forEach(p => {
      p.angle += p.speed * (state === 'thinking' ? 2.5 : state === 'speaking' ? 2.0 : 1.0);
      const px = cx + Math.cos(p.angle) * (p.radius + pulse * 0.5);
      const py = cy + Math.sin(p.angle) * (p.radius * 0.6 + pulse * 0.3);
      ctx.fillStyle = `rgba(${baseColor}, ${p.alpha})`;
      ctx.beginPath();
      ctx.arc(px, py, p.size, 0, Math.PI * 2);
      ctx.fill();
    });

    animId = requestAnimationFrame(render);
  }
  render();

  return {
    setState(s) { state = s; },
    setVolume(v) { volume = v; },
    triggerDemo() {},
    destroy() {
      destroyed = true;
      if (animId) cancelAnimationFrame(animId);
      window.removeEventListener('resize', resize);
    },
    setTheme() {}
  };
}

