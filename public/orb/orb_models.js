/**
 * J.A.R.V.I.S — Standalone 3D Orb Models for Mobile
 * Models: Nexus, Aether, Quanta, Fracture, Chroma (Plasma), Helion, Pulse, Nova, Spectra
 */

// ── 1. NEXUS ORB ─────────────────────────────────────────────────────────────
function createNexusOrb() {
  const group = new THREE.Group();
  group.name = "nexus";
  group.visible = false;
  const cyan = new THREE.MeshBasicMaterial({ color: 0x00e5ff, transparent: true, opacity: 0.8, blending: THREE.AdditiveBlending, depthWrite: false });
  const white = cyan.clone(); white.color.set(0xc4ffff);
  const gold = cyan.clone(); gold.color.set(0xffbc67);
  const shell = new THREE.MeshBasicMaterial({ color: 0x063849, transparent: true, opacity: 0.75, side: THREE.DoubleSide });
  const core = new THREE.Mesh(new THREE.IcosahedronGeometry(4.2, 1), new THREE.MeshBasicMaterial({ color: 0x57f6ff, wireframe: true, transparent: true, opacity: 0.8, blending: THREE.AdditiveBlending }));
  group.add(core);

  const glow = new THREE.Mesh(new THREE.SphereGeometry(5.4, 32, 24), new THREE.ShaderMaterial({
    uniforms: { energy: { value: 0 } }, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
    vertexShader: `varying vec3 n; varying vec3 v;
      void main(){vec4 p=modelViewMatrix*vec4(position,1.); n=normalize(normalMatrix*normal); v=normalize(-p.xyz); gl_Position=projectionMatrix*p;}`,
    fragmentShader: `varying vec3 n; varying vec3 v; uniform float energy;
      void main(){float rim=pow(1.-abs(dot(normalize(n),normalize(v))),2.5); gl_FragColor=vec4(.02,.85,1.,rim*(.45+energy*.45));}`,
  }));
  group.add(glow);

  const iris = new THREE.Group(); group.add(iris);
  const blades = [];
  for (let i = 0; i < 12; i++) {
    const blade = new THREE.Group();
    const shape = new THREE.Shape();
    shape.moveTo(6.7, -0.3); shape.lineTo(10.2, -1.6); shape.lineTo(13.5, -0.5);
    shape.lineTo(12.1, 1.1); shape.lineTo(8, 1.2); shape.closePath();
    const geometry = new THREE.ShapeGeometry(shape);
    blade.add(new THREE.Mesh(geometry, shell));
    blade.add(new THREE.LineSegments(new THREE.EdgesGeometry(geometry), new THREE.LineBasicMaterial({ color: 0x28d9eb, transparent: true, opacity: 0.65 })));
    blade.rotation.z = i * Math.PI / 6;
    iris.add(blade); blades.push(blade);
  }

  const gyros = [];
  for (let j = 0; j < 3; j++) {
    const ring = new THREE.Group();
    for (let k = 0; k < 3; k++) {
      const arc = new THREE.Mesh(new THREE.TorusGeometry(15 + j * 1.2, 0.055, 5, 64, Math.PI * 0.48), j === 2 ? gold : cyan);
      arc.rotation.z = k * Math.PI * 2 / 3;
      ring.add(arc);
      const beacon = new THREE.Mesh(new THREE.OctahedronGeometry(0.32), white);
      beacon.position.set((15 + j * 1.2) * Math.cos(arc.rotation.z), (15 + j * 1.2) * Math.sin(arc.rotation.z), 0);
      ring.add(beacon);
    }
    group.add(ring); gyros.push(ring);
  }

  // Matériau dédié : three r128 met en cache le programme par matériau —
  // partager `cyan` entre meshes simples et InstancedMesh lie les uniforms
  // au mauvais programme WebGL (« location is not from the associated program »).
  const barsMaterial = cyan.clone();
  const bars = new THREE.InstancedMesh(new THREE.BoxGeometry(0.12, 1, 0.14), barsMaterial, 96);
  bars.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  bars.frustumCulled = false;
  group.add(bars);
  const dummy = new THREE.Object3D();
  const dustGeometry = new THREE.BufferGeometry();
  const positions = new Float32Array(240 * 3);
  for (let i = 0; i < 240; i++) {
    const a = i * 2.399963; const z = 1 - 2 * (i + 0.5) / 240;
    const radius = 19 + 1.6 * Math.sin(i * 7.31);
    positions.set([radius * Math.sqrt(1-z*z) * Math.cos(a), radius * Math.sqrt(1-z*z) * Math.sin(a), radius*z], i*3);
  }
  dustGeometry.setAttribute("position", new THREE.BufferAttribute(positions, 3));
  const dust = new THREE.Points(dustGeometry, new THREE.PointsMaterial({ color: 0x52d9ea, size: 0.11, transparent: true, opacity: 0.55, blending: THREE.AdditiveBlending, depthWrite: false }));
  group.add(dust);
  let energy = 0;
  let irisAngle = 0;
  const gyroAngles = [0, 0, 0];
  let listeningBlend = 0;
  let thinkingBlend = 0;

  return {
    group,
    update(time, dt, bass, mid, treble, state) {
      const motionDt = Math.min(Math.max(dt, 0), 1 / 30);
      const input = Math.min(1, Math.max(0, bass * 1.25 + mid * 0.5));
      energy += (input - energy) * (1 - Math.exp(-motionDt * (input > energy ? 18 : 6)));
      const thinking = state === "thinking" || state === "searching";
      const listening = state === "listening";
      const stateEase = 1 - Math.exp(-motionDt * 4.5);
      listeningBlend += ((listening ? 1 : 0) - listeningBlend) * stateEase;
      thinkingBlend += ((thinking ? 1 : 0) - thinkingBlend) * stateEase;
      core.rotation.set(time * 0.18, time * 0.26, time * 0.09);
      core.scale.setScalar(1 + energy * 0.23 + Math.sin(time * 1.4) * 0.025);
      glow.scale.setScalar(1 + energy * 0.18);
      glow.material.uniforms.energy.value = energy;
      const irisSpeed = THREE.MathUtils.lerp(-0.045, -0.22, thinkingBlend);
      irisAngle += irisSpeed * motionDt;
      iris.rotation.z = irisAngle;
      blades.forEach((blade, i) => {
        const angle = i * Math.PI / 6;
        const opening = energy * 1.5 + listeningBlend * 0.65;
        blade.position.set(Math.cos(angle) * opening, Math.sin(angle) * opening, Math.sin(time * 1.3 + i * 0.5) * 0.25);
        blade.rotation.z = angle + energy * 0.13;
      });
      gyros.forEach((ring, i) => {
        const baseSpeed = i % 2 ? -0.16 : 0.12;
        gyroAngles[i] += baseSpeed * THREE.MathUtils.lerp(1, 2, thinkingBlend) * motionDt;
        ring.rotation.set(0.45 + i * 0.6 + Math.sin(time * 0.25 + i) * 0.12, Math.sin(time * 0.18 + i * 2) * 0.55, gyroAngles[i]);
        ring.scale.setScalar(1 + energy * 0.04);
      });
      for (let i = 0; i < 96; i++) {
        const angle = i / 96 * Math.PI * 2;
        const wave = 0.35 + 0.65 * Math.pow(Math.sin(angle * 3 + time * 2.5), 2);
        const height = 0.35 + energy * wave * 3.2 + treble * Math.pow(Math.sin(i * 1.7 + time * 4), 2);
        dummy.position.set(Math.cos(angle) * (21 + height / 2), Math.sin(angle) * (21 + height / 2), 0);
        dummy.rotation.z = angle - Math.PI / 2;
        dummy.scale.set(1, height, 1); dummy.updateMatrix(); bars.setMatrixAt(i, dummy.matrix);
      }
      bars.instanceMatrix.needsUpdate = true;
      dust.rotation.y = time * 0.06;
      cyan.opacity = 0.55 + energy * 0.4;
      barsMaterial.opacity = cyan.opacity;
    },
    dispose() {
      const geometries = new Set();
      const materials = new Set();
      group.traverse(object => {
        if (object.geometry) geometries.add(object.geometry);
        if (object.material) (Array.isArray(object.material) ? object.material : [object.material]).forEach(m => materials.add(m));
      });
      geometries.forEach(g => g.dispose()); materials.forEach(m => m.dispose());
      bars.dispose(); group.removeFromParent();
    },
  };
}

// ── 2. AETHER ORB ────────────────────────────────────────────────────────────
function createAetherOrb() {
  const group = new THREE.Group();
  group.name = "aether";
  group.visible = false;

  const uniforms = {
    uTime: { value: 0 },
    uFlow: { value: 0 },
    uBass: { value: 0 },
    uMid: { value: 0 },
    uTreble: { value: 0 },
    uListen: { value: 0 },
    uThink: { value: 0 },
    uSpeak: { value: 0 },
  };
  const declarations = `
    uniform float uTime, uFlow, uBass, uMid, uTreble;
    uniform float uListen, uThink, uSpeak;
    const float TAU = 6.28318530718;
  `;
  const additive = {
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  };

  const halo = new THREE.Mesh(new THREE.PlaneGeometry(48, 48), new THREE.ShaderMaterial({
    uniforms, ...additive,
    vertexShader: `varying vec2 vUv;
      void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
    fragmentShader: `${declarations}
      varying vec2 vUv;
      void main() {
        vec2 p = (vUv - 0.5) * 2.0;
        float r = length(p);
        float halo = exp(-r * r * 8.0) * 0.2;
        float corona = exp(-abs(r - 0.32 - uBass * 0.008) * 36.0) * 0.4;
        float flare = exp(-abs(p.y) * 100.0) * exp(-abs(p.x) * 4.8) * 0.25;
        float fade = 1.0 - smoothstep(0.65, 1.0, r);
        vec3 color = mix(vec3(0.02, 0.42, 0.75), vec3(0.12, 0.82, 1.0), corona * 2.0);
        gl_FragColor = vec4(color, (halo + corona + flare) * fade * (0.75 + uBass * 0.7));
      }`,
  }));
  halo.position.z = -9;
  group.add(halo);

  const core = new THREE.Mesh(new THREE.SphereGeometry(6.8, 48, 32), new THREE.ShaderMaterial({
    uniforms,
    vertexShader: `varying vec3 vLocal, vNormal, vView;
      void main() {
        vLocal = normalize(position);
        vec4 p = modelViewMatrix * vec4(position, 1.0);
        vNormal = normalize(normalMatrix * normal); vView = normalize(-p.xyz);
        gl_Position = projectionMatrix * p;
      }`,
    fragmentShader: `${declarations}
      varying vec3 vLocal, vNormal, vView;
      float field(vec3 p) {
        return sin(p.x + sin(p.z * 1.7)) * sin(p.y - p.z * 0.6)
          + 0.4 * sin(dot(p, vec3(2.1, -1.4, 1.6)));
      }
      void main() {
        vec3 p = vLocal * 3.6;
        float f = field(p + vec3(uFlow * 0.14, -uTime * 0.08, uTime * 0.05));
        float fine = field(p * 2.5 + f + uFlow * 0.08);
        float veins = pow(max(0.0, 1.0 - abs(f + fine * 0.35)), 17.0);
        float clouds = 0.5 + 0.5 * f;
        float facing = clamp(dot(normalize(vNormal), normalize(vView)), 0.0, 1.0);
        float rim = pow(1.0 - facing, 3.4);
        float scan = pow(0.5 + 0.5 * sin(vLocal.y * 85.0 - uFlow), 18.0);
        vec3 color = vec3(0.003, 0.012, 0.027);
        color += vec3(0.0, 0.06, 0.12) * clouds;
        color += mix(vec3(0.05, 0.68, 0.88), vec3(0.5, 0.95, 1.0), uBass * 0.45)
          * veins * (0.65 + uBass * 0.95 + uMid * 0.3);
        color += vec3(0.15, 0.85, 1.0) * rim * (0.95 + uBass * 0.4);
        color += vec3(0.03, 0.14, 0.2) * scan * (0.15 + uListen * 0.35);
        gl_FragColor = vec4(color, 1.0);
      }`,
  }));
  group.add(core);

  const corona = new THREE.Mesh(new THREE.SphereGeometry(7.15, 40, 28), new THREE.ShaderMaterial({
    uniforms, ...additive,
    vertexShader: `varying vec3 vNormal, vView;
      void main() {
        vec4 p = modelViewMatrix * vec4(position, 1.0);
        vNormal = normalize(normalMatrix * normal); vView = normalize(-p.xyz);
        gl_Position = projectionMatrix * p;
      }`,
    fragmentShader: `${declarations}
      varying vec3 vNormal, vView;
      void main() {
        float rim = pow(1.0 - abs(dot(normalize(vNormal), normalize(vView))), 4.0);
        gl_FragColor = vec4(0.16, 0.88, 1.0, rim * (0.55 + uBass * 0.3));
      }`,
  }));
  group.add(corona);

  const magneticField = `
    vec3 fieldPoint(float a, float lane) {
      float radius = 11.2 + lane * 0.68 + 0.7 * sin(3.0 * a + lane * 1.5 + uTime * 0.19);
      radius += uListen * 0.5 + uBass * (0.45 + 0.25 * sin(a * 5.0 - uFlow));
      vec3 p = vec3(cos(a) * radius, sin(a) * radius,
        sin(2.0 * a + lane * 1.1 + uTime * 0.13) * (1.0 + uMid * 0.5));
      float tilt = 0.65 + lane * 0.37 + sin(uTime * 0.14 + lane) * 0.12;
      p.yz = mat2(cos(tilt), -sin(tilt), sin(tilt), cos(tilt)) * p.yz;
      float turn = lane * 1.05 + uFlow * 0.075;
      p.xy = mat2(cos(turn), -sin(turn), sin(turn), cos(turn)) * p.xy;
      return p;
    }
  `;
  const ribbonPositions = [];
  const ribbonData = [];
  const indices = [];
  const lanes = 5;
  const segments = 192;
  for (let lane = 0; lane < lanes; lane++) {
    const offset = ribbonPositions.length / 3;
    for (let j = 0; j <= segments; j++) {
      for (const side of [-1, 1]) {
        ribbonPositions.push(0, 0, 0);
        ribbonData.push(j / segments, side, lane);
      }
      if (j < segments) {
        const k = offset + j * 2;
        indices.push(k, k + 1, k + 2, k + 1, k + 3, k + 2);
      }
    }
  }
  const ribbonGeometry = new THREE.BufferGeometry();
  ribbonGeometry.setAttribute("position", new THREE.Float32BufferAttribute(ribbonPositions, 3));
  ribbonGeometry.setAttribute("aRibbon", new THREE.Float32BufferAttribute(ribbonData, 3));
  ribbonGeometry.setIndex(indices);
  const ribbons = new THREE.Mesh(ribbonGeometry, new THREE.ShaderMaterial({
    uniforms: { ...uniforms, uGlowPass: { value: 0 } }, ...additive, side: THREE.DoubleSide,
    vertexShader: `${declarations} ${magneticField}
      uniform float uGlowPass;
      attribute vec3 aRibbon;
      varying float vAlong, vSide, vLane;
      void main() {
        float a = aRibbon.x * TAU;
        vec3 p = fieldPoint(a, aRibbon.z);
        vec3 tangent = normalize(fieldPoint(a + 0.005, aRibbon.z) - p);
        vec3 across = normalize(normalize(p) * 0.8 + normalize(cross(tangent, normalize(p))) * 0.6);
        float width = (0.6 + 0.3 * sin(a * 2.0 + aRibbon.z) + uMid * 0.24) * (1.0 + uGlowPass * 2.5);
        p += across * aRibbon.y * width;
        vAlong = a; vSide = aRibbon.y; vLane = aRibbon.z;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
      }`,
    fragmentShader: `${declarations}
      uniform float uGlowPass;
      varying float vAlong, vSide, vLane;
      void main() {
        float spine = exp(-abs(vSide) * 18.0);
        float silk = pow(max(0.0, 1.0 - abs(vSide)), 1.4);
        float stream = pow(0.5 + 0.5 * cos(vAlong * 3.0 - uFlow * 1.7 + vLane), 12.0);
        float stripes = 0.8 + 0.2 * sin(vAlong * 100.0 - uFlow * 3.0);
        vec3 color = mix(vec3(0.06, 0.86, 1.0), vec3(0.65, 0.32, 1.0), step(3.5, vLane));
        color = mix(color, vec3(0.68, 0.96, 1.0), spine * (0.5 + stream * 0.4));
        float light = (spine * 0.85 + silk * 0.32) * stripes * (0.85 + stream * 0.7 + uBass * 0.5);
        light = mix(light, silk * silk * 0.13 * (0.7 + stream + uBass * 0.4), uGlowPass);
        gl_FragColor = vec4(color, light);
      }`,
  }));
  ribbons.frustumCulled = false;
  group.add(ribbons);

  const ribbonGlowMaterial = ribbons.material.clone();
  ribbonGlowMaterial.uniforms = { ...uniforms, uGlowPass: { value: 1 } };
  const ribbonGlow = new THREE.Mesh(ribbonGeometry, ribbonGlowMaterial);
  ribbonGlow.frustumCulled = false;
  group.add(ribbonGlow);

  const sparkGeometry = new THREE.BufferGeometry();
  const sparkData = new Float32Array(420 * 3);
  for (let i = 0; i < 420; i++) {
    sparkData.set([(i * 0.61803398875) % 1, i % lanes, (i * 0.754877666) % 1], i * 3);
  }
  sparkGeometry.setAttribute("position", new THREE.BufferAttribute(sparkData, 3));
  const sparks = new THREE.Points(sparkGeometry, new THREE.ShaderMaterial({
    uniforms, ...additive,
    vertexShader: `${declarations} ${magneticField}
      varying float vLight, vAccent;
      void main() {
        float phase = position.x * TAU + uFlow * (0.3 + position.z * 0.18);
        vec3 p = fieldPoint(phase, position.y);
        p *= 1.0 + (position.z - 0.4) * 0.09;
        vec4 view = modelViewMatrix * vec4(p, 1.0);
        gl_Position = projectionMatrix * view;
        gl_PointSize = clamp((0.9 + position.z * 1.7 + uTreble * 1.4) * 80.0 / max(1.0, -view.z), 1.0, 5.0);
        vLight = 0.18 + pow(0.5 + 0.5 * sin(phase * 3.0 + position.z * TAU), 5.0) * 0.65;
        vAccent = step(3.5, position.y);
      }`,
    fragmentShader: `${declarations}
      varying float vLight, vAccent;
      void main() {
        float radius = length(gl_PointCoord - 0.5) * 2.0;
        float light = exp(-radius * radius * 4.0) * (1.0 - smoothstep(0.7, 1.0, radius));
        vec3 color = mix(vec3(0.55, 0.93, 1.0), vec3(0.7, 0.52, 1.0), vAccent);
        gl_FragColor = vec4(color, light * vLight * (0.65 + uTreble * 0.6));
      }`,
  }));
  sparks.frustumCulled = false;
  group.add(sparks);

  const dial = new THREE.Group();
  const dialMaterial = new THREE.ShaderMaterial({
    uniforms, ...additive, side: THREE.DoubleSide,
    vertexShader: `varying vec3 vPosition;
      void main() { vPosition = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
    fragmentShader: `${declarations}
      varying vec3 vPosition;
      void main() {
        float angle = atan(vPosition.y, vPosition.x);
        float segments = smoothstep(-0.15, 0.1, sin(angle * 6.0));
        float runner = pow(0.5 + 0.5 * cos(angle * 2.0 - uFlow * 0.9), 16.0);
        gl_FragColor = vec4(0.18, 0.75, 1.0, segments * (0.25 + runner * 0.6 + uBass * 0.12));
      }`,
  });
  dial.add(new THREE.Mesh(new THREE.RingGeometry(8.12, 8.18, 160), dialMaterial));
  dial.add(new THREE.Mesh(new THREE.RingGeometry(8.48, 8.52, 160), dialMaterial));
  dial.rotation.x = 0.28;
  group.add(dial);

  let disposed = false;
  const bounded = (v, max = 1) => Number.isFinite(v) ? THREE.MathUtils.clamp(v, 0, max) : 0;
  function approach(current, target, dt, speed) {
    return current + (target - current) * (1 - Math.exp(-dt * speed));
  }

  return {
    group,
    update(_time, dt, bass, mid, treble, state) {
      if (disposed) return;
      const step = bounded(dt, 0.05);
      uniforms.uTime.value += step;
      uniforms.uBass.value = approach(uniforms.uBass.value, bounded(bass * 1.25), step, 9);
      uniforms.uMid.value = approach(uniforms.uMid.value, bounded(mid), step, 8);
      uniforms.uTreble.value = approach(uniforms.uTreble.value, bounded(treble), step, 7);
      uniforms.uListen.value = approach(uniforms.uListen.value, state === "listening" ? 1 : 0, step, 4);
      uniforms.uThink.value = approach(uniforms.uThink.value, state === "thinking" || state === "searching" ? 1 : 0, step, 3);
      uniforms.uSpeak.value = approach(uniforms.uSpeak.value, state === "speaking" ? 1 : 0, step, 4);
      uniforms.uFlow.value += step * (0.65 + uniforms.uThink.value * 1.2 + uniforms.uSpeak.value * 0.2 + uniforms.uBass.value * 0.7);
      const pulse = 1 + uniforms.uBass.value * 0.075 + Math.sin(uniforms.uTime.value * 1.3) * 0.009;
      core.scale.setScalar(pulse);
      corona.scale.setScalar(pulse);
      core.rotation.y += step * (0.09 + uniforms.uThink.value * 0.07);
      dial.rotation.z += step * (0.035 + uniforms.uThink.value * 0.12);
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      const geometries = new Set();
      const materials = new Set();
      group.traverse(object => {
        if (object.geometry) geometries.add(object.geometry);
        if (object.material) (Array.isArray(object.material) ? object.material : [object.material]).forEach(m => materials.add(m));
      });
      geometries.forEach(g => g.dispose());
      materials.forEach(m => m.dispose());
      group.removeFromParent();
    },
  };
}

// ── 3. QUANTA ORB ────────────────────────────────────────────────────────────
function createQuantaOrb() {
  const group = new THREE.Group();
  group.name = "quanta";
  group.visible = false;
  const body = new THREE.Group();
  group.add(body);
  const uniforms = { energy: { value: 0 }, flow: { value: 0 } };
  const additive = { transparent: true, depthWrite: false, blending: THREE.AdditiveBlending };
  const shell = new THREE.Mesh(new THREE.SphereGeometry(10, 48, 32), new THREE.ShaderMaterial({
    uniforms, ...additive,
    vertexShader: `varying vec3 n, v, local;
      void main(){ local=normalize(position); vec4 p=modelViewMatrix*vec4(position,1.);
      n=normalize(normalMatrix*normal); v=normalize(-p.xyz); gl_Position=projectionMatrix*p; }`,
    fragmentShader: `uniform float energy; varying vec3 n,v,local;
      void main(){ float rim=pow(1.-abs(dot(normalize(n),normalize(v))),2.8);
      float violet=smoothstep(.0,.85,-local.y)*.65;
      vec3 color=mix(vec3(.02,.75,1.),vec3(.65,.22,1.),violet);
      gl_FragColor=vec4(color,(.025+rim*.8)*(1.+energy*.3)); }`,
  }));
  body.add(shell);
  const aura = new THREE.Mesh(new THREE.PlaneGeometry(32,32),new THREE.ShaderMaterial({
    uniforms, ...additive,
    vertexShader:`varying vec2 vUv;void main(){vUv=uv;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}`,
    fragmentShader:`uniform float energy;varying vec2 vUv;void main(){vec2 p=(vUv-.5)*2.;float r=length(p);
      float rim=exp(-pow((r-.625)*24.,2.));
      vec3 color=mix(vec3(.0,.7,1.),vec3(.68,.17,1.),smoothstep(.0,.7,-p.y));
      gl_FragColor=vec4(color,rim*(.18+energy*.08));}`,
  }));
  body.add(aura);

  const vertices = [];
  for (let i = 0; i < 84; i++) {
    const y = 1 - 2 * (i + .5) / 84;
    const a = i * 2.39996323 + Math.sin(i * 4.7) * .14;
    vertices.push(new THREE.Vector3(Math.cos(a) * Math.sqrt(1-y*y), y, Math.sin(a) * Math.sqrt(1-y*y)).multiplyScalar(9.95));
  }
  const positions = [], colors = [];
  const cyan = new THREE.Color(0x31cfff), violet = new THREE.Color(0xc566ff);
  const point = new THREE.Vector3(), color = new THREE.Color();
  const edges = new Set();
  function edge(a, b, surface) {
    const key = `${Math.min(a,b)}:${Math.max(a,b)}`;
    if (edges.has(key)) return;
    edges.add(key);
    const steps = surface ? 8 : 1;
    for (let s = 0; s < steps; s++) for (const t of [s/steps, (s+1)/steps]) {
      point.copy(vertices[a]).lerp(vertices[b], t);
      if (surface) point.normalize().multiplyScalar(9.98);
      positions.push(point.x, point.y, point.z);
      color.copy(cyan).lerp(violet, THREE.MathUtils.clamp(-point.y / 12, 0, .75));
      color.multiplyScalar(surface ? .85 : .33);
      colors.push(color.r, color.g, color.b);
    }
  }
  vertices.forEach((v, i) => {
    const nearest = vertices.map((w,j) => ({j,d:v.distanceToSquared(w)})).filter(n=>n.j!==i).sort((a,b)=>a.d-b.d);
    nearest.slice(0,3).forEach(n=>edge(i,n.j,true));
    if (i%6===0) edge(i,(i+31)%vertices.length,false);
  });
  const wireGeometry = new THREE.BufferGeometry();
  wireGeometry.setAttribute("position", new THREE.Float32BufferAttribute(positions,3));
  wireGeometry.setAttribute("color", new THREE.Float32BufferAttribute(colors,3));
  const wireMaterial = new THREE.LineBasicMaterial({ vertexColors:true, opacity:.62, ...additive });
  const network = new THREE.Group();
  network.add(new THREE.LineSegments(wireGeometry,wireMaterial));
  body.add(network);

  const nodeGeometry = new THREE.BufferGeometry().setFromPoints(vertices);
  const nodeMaterial = new THREE.ShaderMaterial({
    uniforms, ...additive,
    vertexShader:`uniform float energy; varying vec3 col;
      void main(){vec4 p=modelViewMatrix*vec4(position,1.);
      col=mix(vec3(.25,.85,1.),vec3(.85,.3,1.),clamp(-position.y/12.,0.,.7));
      gl_Position=projectionMatrix*p; gl_PointSize=clamp((3.8+energy*1.5)*70./max(1.,-p.z),2.,9.);}`,
    fragmentShader:`varying vec3 col; void main(){float r=length(gl_PointCoord-.5)*2.;
      float a=exp(-r*r*4.)*(1.-smoothstep(.75,1.,r)); gl_FragColor=vec4(col,a);}`,
  });
  network.add(new THREE.Points(nodeGeometry,nodeMaterial));

  function glowSprite(tint, size, opacity) {
    const material = new THREE.ShaderMaterial({
      uniforms: { ...uniforms, tint: {value:tint}, opacity:{value:opacity} }, ...additive,
      vertexShader:`varying vec2 vUv; void main(){vUv=uv;
        vec4 p=modelViewMatrix*vec4(0.,0.,0.,1.);
        vec2 scale=vec2(length(modelMatrix[0].xyz),length(modelMatrix[1].xyz));
        p.xy+=position.xy*scale; gl_Position=projectionMatrix*p;}`,
      fragmentShader:`uniform vec3 tint; uniform float opacity,energy; varying vec2 vUv;
        void main(){vec2 p=(vUv-.5)*2.; float r=length(p);
        float haze=exp(-r*r*5.)*.25;
        float heart=exp(-r*r*55.);
        float star=exp(-abs(p.x)*65.-abs(p.y)*9.)*.13+exp(-abs(p.y)*65.-abs(p.x)*9.)*.13;
        float fade=1.-smoothstep(.7,1.,r);
        vec3 col=mix(tint,vec3(1.,.87,1.),heart*.85);
        gl_FragColor=vec4(col,(haze+heart+star)*fade*opacity*(1.+energy*.3));}`,
    });
    const sprite = new THREE.Mesh(new THREE.PlaneGeometry(size,size),material);
    sprite.frustumCulled = false;
    return sprite;
  }
  const nucleus = glowSprite(new THREE.Color(0xff42f5),14,1.35);
  nucleus.name="nucleus";
  body.add(nucleus);
  const nucleusWide = glowSprite(new THREE.Color(0xb82aff),21,.48);
  body.add(nucleusWide);

  const orbits = [];
  const tilts = [.95,1.25,.85,1.12,.62,1.35];
  const turns = [.18,1.05,2.15,2.8,.62,1.65];
  for (let i=0;i<6;i++) {
    const orbit = new THREE.Group();
    orbit.name = `quanta-orbit-${i}`;
    orbit.rotation.order = "ZXY";
    orbit.rotation.set(tilts[i], .16*Math.sin(i*2), turns[i]);
    const radius=12.2+(i%3)*.65;
    const tint=new THREE.Color(i%3===1?0xd74aff:0x00d8ff);
    const phase={value:i*1.07};
    const material = new THREE.ShaderMaterial({
      uniforms:{...uniforms,tint:{value:tint},phase}, ...additive,
      vertexShader:`varying vec2 vUv; void main(){vUv=uv;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}`,
      fragmentShader:`uniform vec3 tint;uniform float phase,energy;varying vec2 vUv;
        void main(){float a=vUv.x*6.28318530718-phase;
        float head=pow(.5+.5*cos(a),40.);
        gl_FragColor=vec4(tint,(.6+head*.65)*(1.+energy*.2));}`,
    });
    orbit.add(new THREE.Mesh(new THREE.TorusGeometry(radius,.055,6,192),material));
    orbit.add(new THREE.Mesh(new THREE.TorusGeometry(radius,.18,6,192),new THREE.MeshBasicMaterial({color:tint,opacity:.1,...additive})));
    const electron=glowSprite(tint,3.4,1.1);
    orbit.add(electron);
    electron.position.set(radius*Math.cos(phase.value),radius*Math.sin(phase.value),0);
    body.add(orbit);
    orbits.push({group:orbit,electron,phase:phase.value,speed:(i%2?-1:1)*(.24+i*.035),radius,turn:turns[i],precession:0});
  }

  let elapsed=0, thinking=0, listening=0, speaking=0, disposed=false;
  const finite=(v,max=1)=>Number.isFinite(v)?THREE.MathUtils.clamp(v,0,max):0;

  return {
    group,
    update(_time,dt,bass,mid,treble,state) {
      if(disposed) return;
      const step=finite(dt,.05), ease=1-Math.exp(-step*4);
      elapsed+=step;
      const energy=finite(bass*.9+mid*.35+treble*.1);
      uniforms.energy.value+=(energy-uniforms.energy.value)*(1-Math.exp(-step*9));
      thinking+=((state==="thinking"||state==="searching"?1:0)-thinking)*ease;
      listening+=((state==="listening"?1:0)-listening)*ease;
      speaking+=((state==="speaking"?1:0)-speaking)*ease;
      uniforms.flow.value+=step*(.35+thinking*.3);
      network.rotation.y+=step*(.07+thinking*.04);
      network.rotation.z=Math.sin(elapsed*.16)*.09;
      const pulse=1+uniforms.energy.value*.045+Math.sin(elapsed*1.4)*.004;
      body.scale.setScalar(pulse);
      nucleus.scale.setScalar(1+uniforms.energy.value*.22);
      nucleusWide.scale.setScalar(1+uniforms.energy.value*.12);
      wireMaterial.opacity=.62+uniforms.energy.value*.12+listening*.06;
      orbits.forEach((orbit,i)=>{
        orbit.phase+=step*orbit.speed*(1+thinking*.55+uniforms.energy.value*.25);
        const direction=i%2?-1:1;
        const idleSpeed=.018+i*.0025;
        orbit.precession+=step*direction*idleSpeed*(1+speaking*3.4+thinking*.8);
        orbit.group.children[0].material.uniforms.phase.value=orbit.phase;
        orbit.electron.position.set(orbit.radius*Math.cos(orbit.phase),orbit.radius*Math.sin(orbit.phase),0);
        orbit.group.rotation.x=tilts[i]+Math.sin(elapsed*.12+i)*.035-Math.sin(i)*.035;
        orbit.group.rotation.z=orbit.turn+orbit.precession;
      });
    },
    dispose(){
      if(disposed)return;disposed=true;
      const geometries=new Set(), materials=new Set();
      group.traverse(o=>{
        if(o.geometry)geometries.add(o.geometry);
        if(o.material)(Array.isArray(o.material)?o.material:[o.material]).forEach(v=>materials.add(v));
      });
      geometries.forEach(g=>g.dispose());materials.forEach(m=>m.dispose());group.removeFromParent();
    },
  };
}

// ── 4. FRACTURE ORB ──────────────────────────────────────────────────────────
function createFractureOrb() {
  const group = new THREE.Group();
  group.name = "fracture";
  group.visible = false;
  const sphere = new THREE.Group();
  group.add(sphere);

  const uniforms = {
    uEnergy: { value: 0 },
    uListen: { value: 0 },
    uThink: { value: 0 },
    uFlow: { value: 0 },
  };
  const additive = {
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  };

  const aura = new THREE.Mesh(new THREE.PlaneGeometry(38, 38), new THREE.ShaderMaterial({
    uniforms, ...additive,
    vertexShader: `varying vec2 vUv;
      void main(){vUv=uv;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}`,
    fragmentShader: `uniform float uEnergy;varying vec2 vUv;
      void main(){vec2 p=(vUv-.5)*2.;float r=length(p);
      float haze=exp(-r*r*3.2)*.12;
      float rim=exp(-pow((r-.59)*13.,2.))*.23;
      vec3 c=mix(vec3(.0,.55,1.),vec3(.75,.18,1.),smoothstep(-.25,.7,p.x-p.y));
      gl_FragColor=vec4(c,(haze+rim)*(1.+uEnergy*.55)*(1.-smoothstep(.72,1.,r)));}`,
  }));
  aura.position.z = -10;
  group.add(aura);

  const glass = new THREE.Mesh(new THREE.SphereGeometry(10, 64, 40), new THREE.ShaderMaterial({
    uniforms,
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    vertexShader: `varying vec3 vNormal,vView,vLocal;
      void main(){vLocal=normalize(position);vec4 p=modelViewMatrix*vec4(position,1.);
      vNormal=normalize(normalMatrix*normal);vView=normalize(-p.xyz);gl_Position=projectionMatrix*p;}`,
    fragmentShader: `uniform float uEnergy,uFlow;varying vec3 vNormal,vView,vLocal;
      void main(){float face=abs(dot(normalize(vNormal),normalize(vView)));
      float rim=pow(1.-face,2.8);float mist=.5+.5*sin(vLocal.y*5.+vLocal.x*3.-uFlow*.08);
      vec3 c=vec3(.008,.025,.07)+vec3(.015,.07,.12)*mist;
      c+=mix(vec3(.0,.65,1.),vec3(.72,.15,1.),smoothstep(-.4,.55,vLocal.x-vLocal.y))*rim*(.65+uEnergy*.3);
      gl_FragColor=vec4(c,.32+rim*.36);}`,
  }));
  sphere.add(glass);

  const cellShader = `
    uniform float uEnergy,uListen,uThink,uFlow;
    varying vec3 vLocal,vNormal,vView;
    vec3 hash3(vec3 p){
      p=vec3(dot(p,vec3(127.1,311.7,74.7)),dot(p,vec3(269.5,183.3,246.1)),dot(p,vec3(113.5,271.9,124.6)));
      return fract(sin(p)*43758.5453123);
    }
    vec2 voronoi(vec3 x){
      vec3 n=floor(x),f=fract(x);float f1=8.,f2=8.;
      for(int k=-1;k<=1;k++)for(int j=-1;j<=1;j++)for(int i=-1;i<=1;i++){
        vec3 g=vec3(float(i),float(j),float(k));
        vec3 o=hash3(n+g);vec3 r=g+o-f;float d=dot(r,r);
        if(d<f1){f2=f1;f1=d;}else if(d<f2){f2=d;}
      }
      return sqrt(vec2(f1,f2));
    }
  `;
  const cells = new THREE.Mesh(new THREE.SphereGeometry(10.06, 96, 64), new THREE.ShaderMaterial({
    uniforms, ...additive,
    vertexShader: `varying vec3 vLocal,vNormal,vView;
      void main(){vLocal=normalize(position);vec4 p=modelViewMatrix*vec4(position,1.);
      vNormal=normalize(normalMatrix*normal);vView=normalize(-p.xyz);gl_Position=projectionMatrix*p;}`,
    fragmentShader: `${cellShader}
      void main(){
        vec3 p=vLocal*3.45+vec3(sin(uFlow*.035)*.08,cos(uFlow*.028)*.07,0.);
        vec2 v=voronoi(p);float border=v.y-v.x;
        float crack=1.-smoothstep(.035,.105,border);
        float hot=1.-smoothstep(.012,.052,border);
        float rim=pow(1.-abs(dot(normalize(vNormal),normalize(vView))),2.2);
        float flicker=.88+.12*sin(uFlow*2.1+v.x*31.);
        float violet=smoothstep(-.45,.62,vLocal.x-vLocal.y)+smoothstep(.25,.8,-vLocal.y)*.25;
        vec3 base=mix(vec3(.03,.68,1.),vec3(.78,.2,1.),clamp(violet,0.,1.));
        vec3 col=base*crack*(.65+uEnergy*.8+uListen*.14)*flicker+vec3(.72,.94,1.)*hot*(.55+uEnergy*.65);
        col+=base*rim*.32;
        float alpha=crack*(.45+uEnergy*.18)+hot*.65+rim*.2;
        gl_FragColor=vec4(col,alpha);
      }`,
  }));
  sphere.add(cells);

  const nodePositions = [];
  for (let i = 0; i < 70; i++) {
    const y = 1 - 2 * (i + .5) / 70;
    const angle = i * 2.39996323;
    const radius = Math.sqrt(1-y*y) * 10.12;
    nodePositions.push(Math.cos(angle)*radius,y*10.12,Math.sin(angle)*radius);
  }
  const nodeGeometry = new THREE.BufferGeometry();
  nodeGeometry.setAttribute("position",new THREE.Float32BufferAttribute(nodePositions,3));
  const nodes = new THREE.Points(nodeGeometry,new THREE.ShaderMaterial({
    uniforms, ...additive,
    vertexShader:`uniform float uEnergy,uFlow;varying vec3 vColor;
      void main(){vec4 p=modelViewMatrix*vec4(position,1.);float beat=.5+.5*sin(uFlow*1.6+position.y*2.3);
      vColor=mix(vec3(.1,.75,1.),vec3(.85,.28,1.),smoothstep(-4.,5.,position.x-position.y));
      gl_Position=projectionMatrix*p;gl_PointSize=clamp((2.4+beat*1.2+uEnergy*2.)*78./max(1.,-p.z),2.,8.);}`,
    fragmentShader:`varying vec3 vColor;void main(){float r=length(gl_PointCoord-.5)*2.;
      float a=exp(-r*r*4.)*(1.-smoothstep(.7,1.,r));gl_FragColor=vec4(vColor,a);}`,
  }));
  sphere.add(nodes);

  let elapsed=0, disposed=false;
  const finite=(v,max=1)=>Number.isFinite(v)?THREE.MathUtils.clamp(v,0,max):0;
  const approach=(a,b,dt,speed)=>a+(b-a)*(1-Math.exp(-dt*speed));

  return {
    group,
    update(_time,dt,bass,mid,treble,state){
      if(disposed)return;
      const step=finite(dt,.05), input=finite(bass*.85+mid*.4+treble*.12);
      elapsed+=step;
      uniforms.uEnergy.value=approach(uniforms.uEnergy.value,input,step,input>uniforms.uEnergy.value?12:5);
      uniforms.uListen.value=approach(uniforms.uListen.value,state==="listening"?1:0,step,4);
      uniforms.uThink.value=approach(uniforms.uThink.value,state==="thinking"||state==="searching"?1:0,step,3.5);
      uniforms.uFlow.value+=step*(.55+uniforms.uThink.value*.7+uniforms.uEnergy.value*.55);
      sphere.rotation.y+=step*(.045+uniforms.uThink.value*.035);
      sphere.rotation.x=Math.sin(elapsed*.11)*.045;
      const pulse=1+uniforms.uEnergy.value*.055+Math.sin(elapsed*1.25)*.006;
      sphere.scale.setScalar(pulse);
      aura.scale.setScalar(1+uniforms.uEnergy.value*.05);
    },
    dispose(){
      if(disposed)return;disposed=true;
      const geometries=new Set(),materials=new Set();
      group.traverse(o=>{
        if(o.geometry)geometries.add(o.geometry);
        if(o.material)(Array.isArray(o.material)?o.material:[o.material]).forEach(v=>materials.add(v));
      });
      geometries.forEach(g=>g.dispose());materials.forEach(m=>m.dispose());group.removeFromParent();
    },
  };
}

// ── 5. CHROMA / PLASMA ORB ───────────────────────────────────────────────────
function createPlasmaOrb() {
  const group = new THREE.Group();
  group.name = "chroma";
  group.visible = false;
  const body = new THREE.Group();
  group.add(body);

  const uniforms = {
    uTime: { value: 0 },
    uEnergy: { value: 0 },
    uListen: { value: 0 },
    uThink: { value: 0 },
  };
  const additive = { transparent: true, depthWrite: false, blending: THREE.AdditiveBlending };

  const corona = new THREE.Mesh(new THREE.PlaneGeometry(43, 43), new THREE.ShaderMaterial({
    uniforms, ...additive,
    vertexShader: `varying vec2 vUv;
      void main(){vUv=uv;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}`,
    fragmentShader: `uniform float uTime,uEnergy;varying vec2 vUv;
      void main(){vec2 p=(vUv-.5)*2.;float r=length(p);float a=atan(p.y,p.x);
      float ring=exp(-pow((r-.48)*19.,2.));
      float rays=pow(max(0.,.5+.5*cos(a*22.+sin(a*7.)*1.5)),10.)*exp(-r*2.5)*smoothstep(.18,.5,r);
      float horizontal=exp(-abs(p.y)*100.)*exp(-abs(r-.56)*7.);
      float side=exp(-pow((abs(p.x)-.49)*42.,2.)-p.y*p.y*160.);
      vec3 cyan=vec3(.0,.72,1.),pink=vec3(.98,.16,.78),amber=vec3(1.,.42,.05);
      vec3 col=mix(cyan,pink,smoothstep(-.7,.6,p.y-p.x));
      col=mix(col,amber,smoothstep(.28,.75,-p.x+p.y*.3));
      float alpha=ring*.18+rays*(.05+uEnergy*.04)+horizontal*.28+side*.85;
      gl_FragColor=vec4(col,alpha*(1.+uEnergy*.5)*(1.-smoothstep(.75,1.,r)));}`,
  }));
  corona.position.z = -11;
  group.add(corona);

  const plasma = new THREE.Mesh(new THREE.SphereGeometry(10.2, 96, 64), new THREE.ShaderMaterial({
    uniforms,
    transparent: true,
    depthWrite: false,
    vertexShader: `varying vec3 vLocal,vNormal,vView;
      void main(){vLocal=normalize(position);vec4 p=modelViewMatrix*vec4(position,1.);
      vNormal=normalize(normalMatrix*normal);vView=normalize(-p.xyz);gl_Position=projectionMatrix*p;}`,
    fragmentShader: `uniform float uTime,uEnergy,uListen,uThink;
      varying vec3 vLocal,vNormal,vView;
      float ridge(float x,float sharp){return exp(-abs(sin(x))*sharp);}
      void main(){
        float lon=atan(vLocal.z,vLocal.x);
        float lat=asin(clamp(vLocal.y,-1.,1.));
        float t=uTime;
        float warp=sin(lon*2.+sin(lat*2.8-t*.13)*1.1+t*.09);
        float warp2=sin(lon-lat*2.1+sin(lon*3.+t*.08)*.82);
        float longitudeWave=sin(lon);
        float cyanA=ridge(lat*1.75+warp*.9+sin(lon-t*.07)*.42,18.);
        float cyanB=ridge(lat*2.85-warp2*.63+longitudeWave*.17+t*.035,25.);
        float pinkA=ridge(lat*1.4-warp*.68+longitudeWave*.32-t*.045+.72,17.);
        float pinkB=ridge(lat*3.25+warp2*.48-longitudeWave*.24+t*.052+1.45,27.);
        float amber=ridge(lat*2.05+warp*.57-longitudeWave*.3+t*.03+2.15,22.);
        float facing=clamp(dot(normalize(vNormal),normalize(vView)),0.,1.);
        float rim=pow(1.-facing,2.6);
        float flowPulse=.84+.16*sin(t*2.2+lon*4.+lat*3.);
        cyanA*=flowPulse;pinkA*=1.-.1*sin(t*1.8+lon*3.);
        vec3 dark=vec3(.006,.008,.025)+vec3(.018,.015,.055)*(1.-facing);
        vec3 col=dark;
        col+=vec3(.0,.52,1.)*(cyanA*.85+cyanB*.55);
        col+=vec3(1.,.08,.82)*(pinkA*.95+pinkB*.58);
        col+=vec3(1.,.34,.025)*amber*.68;
        float hot=pow(max(max(cyanA,pinkA),amber),3.2);
        col+=vec3(.82,.93,1.)*hot*(.75+uEnergy*.6);
        vec3 rimCol=mix(vec3(.0,.78,1.),vec3(.92,.18,1.),smoothstep(-.4,.65,vLocal.x-vLocal.y));
        rimCol=mix(rimCol,vec3(1.,.45,.06),smoothstep(.35,.8,-vLocal.x+vLocal.y));
        col+=rimCol*rim*(.85+uEnergy*.25);
        float alpha=.72+rim*.28+hot*.2;
        gl_FragColor=vec4(col,alpha);
      }`,
  }));
  body.add(plasma);

  const glowMaterial = plasma.material.clone();
  glowMaterial.uniforms = uniforms;
  glowMaterial.blending = THREE.AdditiveBlending;
  glowMaterial.depthWrite = false;
  glowMaterial.fragmentShader = `uniform float uTime,uEnergy,uListen,uThink;
    varying vec3 vLocal,vNormal,vView;
    float ridge(float x,float sharp){return exp(-abs(sin(x))*sharp);}
    void main(){float lon=atan(vLocal.z,vLocal.x);float lat=asin(clamp(vLocal.y,-1.,1.));
    float warp=sin(lon*2.+sin(lat*2.8-uTime*.13)*1.1+uTime*.09);
    float warp2=sin(lon-lat*2.1+sin(lon*3.+uTime*.08)*.82);
    float longitudeWave=sin(lon);
    float c=ridge(lat*1.75+warp*.9+sin(lon-uTime*.07)*.42,7.);
    float p=ridge(lat*1.4-warp*.68+longitudeWave*.32-uTime*.045+.72,7.);
    float a=ridge(lat*2.05+warp*.57-longitudeWave*.3+uTime*.03+2.15,8.);
    float rim=pow(1.-abs(dot(normalize(vNormal),normalize(vView))),3.);
    vec3 col=vec3(.0,.5,1.)*c+vec3(1.,.05,.75)*p+vec3(1.,.3,.02)*a;
    gl_FragColor=vec4(col,(c+p+a)*.065*(1.+uEnergy*.65)+rim*.08);}`;
  const plasmaGlow = new THREE.Mesh(new THREE.SphereGeometry(10.36, 80, 52), glowMaterial);
  body.add(plasmaGlow);

  const emitters = [];
  const spriteGeometry = new THREE.PlaneGeometry(5.5, 5.5);
  const emitterMaterial = new THREE.ShaderMaterial({
    uniforms, ...additive,
    vertexShader:`varying vec2 vUv;void main(){vUv=uv;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}`,
    fragmentShader:`uniform float uEnergy;varying vec2 vUv;void main(){vec2 p=(vUv-.5)*2.;float r=length(p);
      float core=exp(-r*r*45.);float ray=exp(-abs(p.y)*90.-abs(p.x)*3.)*.45;
      gl_FragColor=vec4(vec3(1.,.78,.48),core+ray*(1.+uEnergy*.4));}`,
  });
  for(const x of [-10.15,10.15]){
    const emitter=new THREE.Mesh(spriteGeometry,emitterMaterial);
    emitter.position.set(x,0,.75);group.add(emitter);emitters.push(emitter);
  }

  let elapsed=0, disposed=false;
  const finite=(v,max=1)=>Number.isFinite(v)?THREE.MathUtils.clamp(v,0,max):0;
  const approach=(a,b,dt,speed)=>a+(b-a)*(1-Math.exp(-dt*speed));

  return {
    group,
    update(_time,dt,bass,mid,treble,state){
      if(disposed)return;
      const step=finite(dt,.05),input=finite(bass*.88+mid*.38+treble*.12);
      elapsed+=step;uniforms.uTime.value+=step*(.58+uniforms.uThink.value*.55+uniforms.uEnergy.value*.32);
      uniforms.uEnergy.value=approach(uniforms.uEnergy.value,input,step,input>uniforms.uEnergy.value?13:5);
      uniforms.uListen.value=approach(uniforms.uListen.value,state==="listening"?1:0,step,4);
      uniforms.uThink.value=approach(uniforms.uThink.value,state==="thinking"||state==="searching"?1:0,step,3.5);
      body.rotation.y+=step*(.025+uniforms.uThink.value*.02);
      body.rotation.x=Math.sin(elapsed*.09)*.025;
      const pulse=1+uniforms.uEnergy.value*.062+Math.sin(elapsed*1.2)*.005;
      body.scale.setScalar(pulse);corona.scale.setScalar(1+uniforms.uEnergy.value*.06);
      emitters.forEach((e,i)=>e.scale.setScalar(1+uniforms.uEnergy.value*.18+Math.sin(elapsed*2+i)*.025));
    },
    dispose(){
      if(disposed)return;disposed=true;
      const geometries=new Set(),materials=new Set();
      group.traverse(o=>{
        if(o.geometry)geometries.add(o.geometry);
        if(o.material)(Array.isArray(o.material)?o.material:[o.material]).forEach(v=>materials.add(v));
      });
      geometries.forEach(g=>g.dispose());materials.forEach(m=>m.dispose());group.removeFromParent();
    },
  };
}

// ── 6. HELION ORB ────────────────────────────────────────────────────────────
function createHelionOrb() {
  const group = new THREE.Group();
  group.name = "helion";
  group.visible = false;
  const system = new THREE.Group();
  system.rotation.x = 0.16;
  group.add(system);

  const gold = new THREE.MeshBasicMaterial({ color: 0xffb348, transparent: true, opacity: 0.42, blending: THREE.AdditiveBlending, depthWrite: false });
  const dimGold = gold.clone(); dimGold.opacity = 0.16;
  const brightGold = gold.clone(); brightGold.color.set(0xffdc82); brightGold.opacity = 0.72;

  function glowSprite(color, size, strength) {
    return new THREE.Mesh(new THREE.PlaneGeometry(size,size),new THREE.ShaderMaterial({
      uniforms:{color:{value:new THREE.Color(color)},energy:{value:0},strength:{value:strength}},
      transparent:true,depthWrite:false,blending:THREE.AdditiveBlending,
      vertexShader:`varying vec2 vUv;void main(){vUv=uv;vec4 p=modelViewMatrix*vec4(0.,0.,0.,1.);
        vec2 s=vec2(length(modelMatrix[0].xyz),length(modelMatrix[1].xyz));p.xy+=position.xy*s;gl_Position=projectionMatrix*p;}`,
      fragmentShader:`uniform vec3 color;uniform float energy,strength;varying vec2 vUv;
        void main(){vec2 p=(vUv-.5)*2.;float r=length(p);float haze=exp(-r*r*4.)*.22;
        float core=exp(-r*r*38.);float rays=(exp(-abs(p.x)*9.-abs(p.y)*45.)+exp(-abs(p.y)*9.-abs(p.x)*45.))*.18;
        gl_FragColor=vec4(mix(color,vec3(1.,.95,.75),core),(haze+core+rays)*strength*(1.+energy*.45)*(1.-smoothstep(.75,1.,r)));}`,
    }));
  }

  const sunGlow = glowSprite(0xff9d16,13,1.2);
  sunGlow.name = "helion-sun-glow";
  group.add(sunGlow);
  const sun = new THREE.Mesh(new THREE.SphereGeometry(2.35,40,28),new THREE.ShaderMaterial({
    uniforms:{time:{value:0},energy:{value:0}},
    vertexShader:`varying vec3 n,p;void main(){n=normalize(normal);p=normalize(position);gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}`,
    fragmentShader:`uniform float time,energy;varying vec3 n,p;void main(){float bands=.5+.5*sin(p.y*17.+sin(p.x*8.+time)*1.4);
      float cells=.5+.5*sin(dot(p,vec3(12.,9.,15.))+time*1.3);
      vec3 c=mix(vec3(1.,.22,.005),vec3(1.,.95,.35),bands*.55+cells*.25);
      float edge=pow(max(0.,dot(normalize(n),vec3(0.,0.,1.))),.28);gl_FragColor=vec4(c*(.9+energy*.35)*edge,1.);}`,
  }));
  system.add(sun);

  const cage = new THREE.Group();
  cage.name = "helion-golden-rings";
  for(let i=0;i<12;i++){
    const ring=new THREE.Mesh(new THREE.TorusGeometry(7.6+(i%6)*1.55,.022,4,160),i%4===0?gold:dimGold);
    ring.scale.y=.36+(i%4)*.12;
    ring.rotation.order="ZXY";
    ring.rotation.set(.2+(i%5)*.29,0,i*.51);
    cage.add(ring);
  }
  const outerA=new THREE.Mesh(new THREE.TorusGeometry(17.2,.035,5,192),dimGold);
  const outerB=outerA.clone();outerB.rotation.x=Math.PI/2;
  const outerC=outerA.clone();outerC.rotation.y=Math.PI/2;
  cage.add(outerA,outerB,outerC);
  system.add(cage);

  const worlds=[];
  const specs=[
    {r:5.0,s:.42,c:0xffd888,f:.38,t:.28,z:.05},
    {r:7.0,s:.58,c:0xb8d9df,f:.46,t:.77,z:.68},
    {r:9.1,s:.72,c:0x6c9eb0,f:.51,t:1.08,z:1.43},
    {r:11.1,s:.9,c:0xd38a49,f:.43,t:.58,z:2.2},
    {r:13.5,s:1.2,c:0xd8a45f,f:.48,t:.92,z:2.78},
    {r:15.2,s:.55,c:0x9a7551,f:.41,t:1.22,z:.92},
    {r:16.4,s:.4,c:0xc1a16c,f:.55,t:.35,z:1.88},
  ];
  specs.forEach((spec,i)=>{
    const orbit=new THREE.Group();
    orbit.name=`helion-orbit-${i}`;
    orbit.rotation.order="ZXY";orbit.rotation.set(spec.t,0,spec.z);
    const orbitLine=new THREE.Mesh(new THREE.TorusGeometry(spec.r,.03,5,192),i<3?brightGold:gold);
    orbitLine.scale.y=spec.f;orbit.add(orbitLine);
    const material=new THREE.ShaderMaterial({
      uniforms:{tint:{value:new THREE.Color(spec.c)},phase:{value:i*.8}},
      vertexShader:`varying vec3 n,p;void main(){n=normalize(normalMatrix*normal);p=normalize(position);gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}`,
      fragmentShader:`uniform vec3 tint;uniform float phase;varying vec3 n,p;
        void main(){float light=.22+.78*max(0.,dot(normalize(n),normalize(vec3(-.7,.45,1.))));
        float bands=.82+.18*sin(p.y*22.+phase);vec3 c=tint*light*bands+vec3(.2,.13,.05)*pow(1.-light,2.);
        gl_FragColor=vec4(c,1.);}`,
    });
    const planet=new THREE.Mesh(new THREE.SphereGeometry(spec.s,28,20),material);
    const phase=i*.91+.35;planet.position.set(Math.cos(phase)*spec.r,Math.sin(phase)*spec.r*spec.f,0);orbit.add(planet);
    if(i===4){
      const saturnRing=new THREE.Mesh(new THREE.RingGeometry(spec.s*1.25,spec.s*2.05,64),new THREE.MeshBasicMaterial({color:0xe1b46d,transparent:true,opacity:.72,side:THREE.DoubleSide}));
      saturnRing.rotation.x=1.12;planet.add(saturnRing);
    }
    system.add(orbit);worlds.push({orbit,planet,radius:spec.r,flatten:spec.f,phase,speed:(.11-i*.009),turn:spec.z,tilt:spec.t});
  });

  const starPositions=[];
  for(let i=0;i<520;i++){
    const y=1-2*(i+.5)/520,a=i*2.39996323,r=12+6.5*((i*37)%101)/100;
    starPositions.push(Math.cos(a)*Math.sqrt(1-y*y)*r,y*r,Math.sin(a)*Math.sqrt(1-y*y)*r);
  }
  const starGeometry=new THREE.BufferGeometry();starGeometry.setAttribute("position",new THREE.Float32BufferAttribute(starPositions,3));
  const stars=new THREE.Points(starGeometry,new THREE.PointsMaterial({color:0xffd58a,size:.11,transparent:true,opacity:.72,blending:THREE.AdditiveBlending,depthWrite:false}));
  system.add(stars);

  let elapsed=0,speaking=0,thinking=0,energy=0,disposed=false;
  const finite=(v,max=1)=>Number.isFinite(v)?THREE.MathUtils.clamp(v,0,max):0;
  const approach=(a,b,dt,speed)=>a+(b-a)*(1-Math.exp(-dt*speed));

  return{
    group,
    update(_time,dt,bass,mid,treble,state){
      if(disposed)return;const step=finite(dt,.05),input=finite(bass*.8+mid*.35+treble*.12);
      elapsed+=step;energy=approach(energy,input,step,input>energy?12:5);
      speaking=approach(speaking,state==="speaking"?1:0,step,3.7);
      thinking=approach(thinking,state==="thinking"||state==="searching"?1:0,step,3.2);
      const speedBoost=1+speaking*2.8+thinking*.65;
      worlds.forEach((world,i)=>{
        world.phase+=step*world.speed*speedBoost;
        world.planet.position.set(Math.cos(world.phase)*world.radius,Math.sin(world.phase)*world.radius*world.flatten,0);
        world.planet.rotation.y+=step*(.18+i*.025);
      });
      cage.rotation.y+=step*(.018+thinking*.035+speaking*.34);
      cage.rotation.z+=step*(thinking*.009+speaking*.055);
      stars.rotation.y-=step*.009;
      const pulse=1+energy*.075+Math.sin(elapsed*1.4)*.012;
      sun.scale.setScalar(pulse);sunGlow.scale.setScalar(1+energy*.14);
      sun.material.uniforms.time.value=elapsed;
      sun.material.uniforms.energy.value=energy;
      sunGlow.material.uniforms.energy.value=energy;
    },
    dispose(){
      if(disposed)return;disposed=true;
      const geometries=new Set(),materials=new Set();
      group.traverse(o=>{
        if(o.geometry)geometries.add(o.geometry);
        if(o.material)(Array.isArray(o.material)?o.material:[o.material]).forEach(v=>materials.add(v));
      });
      geometries.forEach(g=>g.dispose());materials.forEach(m=>m.dispose());group.removeFromParent();
    },
  };
}

// ── 7. PULSE ORB ─────────────────────────────────────────────────────────────
function createPulseOrb() {
  const group = new THREE.Group();
  group.name = "pulse";
  group.visible = false;

  const positions = [];
  const phases = [];
  const latitudeCount = 92;
  const longitudeCount = 144;
  for (let y = 0; y < latitudeCount; y++) {
    const v = (y + .5) / latitudeCount;
    const phi = v * Math.PI;
    const ringOffset = (y & 1) * .5;
    for (let x = 0; x < longitudeCount; x++) {
      const u = (x + ringOffset) / longitudeCount;
      const theta = u * Math.PI * 2;
      positions.push(
        Math.sin(phi) * Math.cos(theta),
        Math.cos(phi),
        Math.sin(phi) * Math.sin(theta),
      );
      phases.push(u, v);
    }
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute("aPhase", new THREE.Float32BufferAttribute(phases, 2));

  const uniforms = {
    uTime: { value: 0 },
    uEnergy: { value: 0 },
    uSpeaking: { value: 0 },
    uThinking: { value: 0 },
  };
  const material = new THREE.ShaderMaterial({
    uniforms,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    vertexShader: `
      uniform float uTime,uEnergy,uSpeaking,uThinking;
      attribute vec2 aPhase;
      varying vec3 vColor;
      varying float vAlpha;
      void main(){
        vec3 n=normalize(position);
        float lon=aPhase.x*6.28318530718;
        float lat=aPhase.y*3.14159265359;
        float t=uTime;
        float broad=sin(lon*3.+lat*2.15+t*.72)*.82;
        broad+=sin(lon*2.-lat*3.2-t*.51)*.58;
        float folds=sin(lon*5.+sin(lat*3.+t*.34)*2.2+t*.29)*.34;
        float voice=sin(lon*4.-lat*5.+t*2.35)*uSpeaking*(.42+uEnergy*.7);
        float radius=9.1+broad+folds+voice;
        vec3 displaced=n*radius;
        displaced.x+=sin(lat*3.1+t*.38)*(.5+uThinking*.35);
        displaced.y+=sin(lon*2.-t*.31)*.38;
        displaced.z+=cos(lon*3.+lat*1.7+t*.26)*.48;
        vec4 mv=modelViewMatrix*vec4(displaced,1.);
        float edge=1.-abs(normalize(mv.xyz).z);
        float purple=smoothstep(.18,1.02,-n.y+sin(lon*2.+t*.18)*.24);
        purple=max(purple,smoothstep(.78,.99,abs(sin(lon*1.5-lat*2.)))*.38);
        vec3 cyan=vec3(.05,.62,1.);
        vec3 violet=vec3(.78,.18,1.);
        vColor=mix(cyan,violet,purple*.78);
        vColor=mix(vColor,vec3(.55,.92,1.),smoothstep(.2,1.,edge)*.45);
        vAlpha=.62+edge*.32+uEnergy*.12;
        gl_PointSize=(2.35+edge*1.15+uEnergy*1.25)*(72./max(18.,-mv.z));
        gl_Position=projectionMatrix*mv;
      }`,
    fragmentShader: `varying vec3 vColor;varying float vAlpha;
      void main(){vec2 p=gl_PointCoord-.5;float r=length(p)*2.;if(r>1.)discard;
      float core=1.-smoothstep(.12,1.,r);float glow=exp(-r*r*2.8);
      gl_FragColor=vec4(vColor*(1.15+core*.8),(core*.82+glow*.28)*vAlpha);}`,
  });
  const membrane = new THREE.Points(geometry, material);
  membrane.name = "pulse-membrane";
  membrane.rotation.set(-.13,.2,-.08);
  group.add(membrane);

  let elapsed = 0, energy = 0, speaking = 0, thinking = 0, disposed = false;
  const finite = (v, max = 1) => Number.isFinite(v) ? THREE.MathUtils.clamp(v, 0, max) : 0;
  const approach = (a, b, dt, speed) => a + (b - a) * (1 - Math.exp(-dt * speed));

  return {
    group,
    update(_time, dt, bass, mid, treble, state) {
      if (disposed) return;
      const step = finite(dt, .05);
      const input = finite(bass * .72 + mid * .48 + treble * .2);
      energy = approach(energy, input, step, input > energy ? 12 : 5);
      speaking = approach(speaking, state === "speaking" ? 1 : 0, step, 4);
      thinking = approach(thinking, state === "thinking" || state === "searching" ? 1 : 0, step, 3.2);
      elapsed += step * (.72 + speaking * 1.45 + thinking * .45);
      uniforms.uTime.value = elapsed;
      uniforms.uEnergy.value = energy;
      uniforms.uSpeaking.value = speaking;
      uniforms.uThinking.value = thinking;
      membrane.rotation.y += step * (.035 + speaking * .075 + thinking * .03);
      membrane.rotation.x = -.13 + Math.sin(elapsed * .12) * .035;
      const pulse = 1 + energy * .055 + Math.sin(elapsed * .8) * .012;
      membrane.scale.setScalar(pulse);
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      geometry.dispose();
      material.dispose();
      group.removeFromParent();
    },
  };
}

// ── 8. NOVA ORB ──────────────────────────────────────────────────────────────
function createNovaOrb() {
  const group=new THREE.Group();group.name="nova";group.visible=false;
  const system=new THREE.Group();system.name="nova-system";system.rotation.x=.12;group.add(system);
  const additive={transparent:true,depthWrite:false,blending:THREE.AdditiveBlending};
  const violet=new THREE.MeshBasicMaterial({color:0xd54cff,opacity:.58,...additive});
  const pink=new THREE.MeshBasicMaterial({color:0xff72f1,opacity:.76,...additive});
  const white=new THREE.MeshBasicMaterial({color:0xffebff,opacity:.95,...additive});
  const orange=new THREE.MeshBasicMaterial({color:0xff8b16,opacity:.72,...additive});
  const gold=new THREE.MeshBasicMaterial({color:0xffd15a,opacity:.9,...additive});

  function glow(color,size,strength){
    return new THREE.Mesh(new THREE.PlaneGeometry(size,size),new THREE.ShaderMaterial({uniforms:{color:{value:new THREE.Color(color)},energy:{value:0},strength:{value:strength}},...additive,
      vertexShader:`varying vec2 vUv;void main(){vUv=uv;vec4 p=modelViewMatrix*vec4(0.0,0.0,0.0,1.0);vec2 s=vec2(length(modelMatrix[0].xyz),length(modelMatrix[1].xyz));p.xy+=position.xy*s;gl_Position=projectionMatrix*p;}`,
      fragmentShader:`uniform vec3 color;uniform float energy,strength;varying vec2 vUv;void main(){vec2 p=(vUv-.5)*2.;float r=length(p);float haze=exp(-r*r*3.2)*.3;float core=exp(-r*r*38.);float rays=exp(-abs(p.y)*70.-abs(p.x)*2.8)+exp(-abs(p.x)*70.-abs(p.y)*2.8);float a=(haze+core+rays*.14)*strength*(1.+energy*.7)*(1.-smoothstep(.76,1.,r));gl_FragColor=vec4(mix(color,vec3(1.0,1.0,1.0),core),a);}`,
    }));
  }
  const aura=glow(0xb83dff,44,.72);aura.name="nova-aura";group.add(aura);
  const coreGlow=glow(0xff9e1f,22,1.32);coreGlow.name="nova-core-glow";group.add(coreGlow);
  const core=new THREE.Mesh(new THREE.SphereGeometry(1.45,40,28),new THREE.MeshBasicMaterial({color:0xffffff}));core.name="nova-core";system.add(core);

  const nucleus=new THREE.Group();nucleus.name="nova-nucleus";
  for(let i=0;i<15;i++){
    const ring=new THREE.Mesh(new THREE.TorusGeometry(4.4+(i%5)*.72,.035+(i%3)*.014,6,180),i%4===0?gold:orange);
    ring.scale.y=.38+(i%4)*.1;ring.rotation.order="ZXY";ring.rotation.set(.2+(i%6)*.31,(i%3)*.13,i*.67);ring.userData.spin=(i%2?1:-1)*(.09+(i%5)*.012);nucleus.add(ring);
  }
  system.add(nucleus);

  const shell=new THREE.Mesh(new THREE.SphereGeometry(8.05,48,32),new THREE.MeshBasicMaterial({color:0xffb841,wireframe:true,transparent:true,opacity:.09,blending:THREE.AdditiveBlending,depthWrite:false}));
  shell.name="nova-shell";system.add(shell);
  const equator=new THREE.Group();equator.name="nova-equator";
  for(let i=0;i<7;i++){
    const ring=new THREE.Mesh(new THREE.TorusGeometry(8.5+i*.31,.055+(i%2)*.025,7,220),i===3?white:(i%2?pink:orange));ring.scale.y=.27+(i%3)*.025;ring.rotation.z=(i-3)*.025;equator.add(ring);
  }system.add(equator);

  const outer=new THREE.Group();outer.name="nova-outer-rings";
  for(let i=0;i<12;i++){
    const ring=new THREE.Mesh(new THREE.TorusGeometry(12.1+(i%6)*.47,.055+(i%3)*.018,7,220),i%4===0?white:(i%2?pink:violet));
    ring.scale.y=.8+(i%4)*.055;ring.rotation.order="ZXY";ring.rotation.set(.18+(i%5)*.035,(i%3)*.06,(i-5.5)*.035);ring.userData.spin=(i%2?1:-1)*(.025+i*.003);outer.add(ring);
  }
  const verticalA=new THREE.Mesh(new THREE.TorusGeometry(12.7,.08,8,220),pink);verticalA.rotation.x=Math.PI/2.28;
  const verticalB=verticalA.clone();verticalB.rotation.y=Math.PI/2;verticalB.rotation.x=Math.PI/2.6;outer.add(verticalA,verticalB);system.add(outer);

  const starPos=[],starColor=[];
  for(let i=0;i<820;i++){
    const y=1-2*(i+.5)/820,a=i*2.39996323,r=3+12.5*((i*47)%137)/136,s=Math.sqrt(Math.max(0,1-y*y));starPos.push(Math.cos(a)*s*r,y*r,Math.sin(a)*s*r);
    const hot=i%5===0;starColor.push(hot?1:.55,hot?.55:.22,hot?.24:1);
  }
  const starGeo=new THREE.BufferGeometry();starGeo.setAttribute("position",new THREE.Float32BufferAttribute(starPos,3));starGeo.setAttribute("color",new THREE.Float32BufferAttribute(starColor,3));
  const stars=new THREE.Points(starGeo,new THREE.PointsMaterial({vertexColors:true,size:.13,transparent:true,opacity:.9,blending:THREE.AdditiveBlending,depthWrite:false}));stars.name="nova-stars";system.add(stars);

  let elapsed=0,energy=0,speaking=0,thinking=0,disposed=false;
  const finite=(v,max=1)=>Number.isFinite(v)?THREE.MathUtils.clamp(v,0,max):0;
  const approach=(a,b,dt,speed)=>a+(b-a)*(1-Math.exp(-dt*speed));

  return {group,
    update(_time,dt,bass,mid,treble,state){if(disposed)return;const step=finite(dt,.05),input=finite(bass*.76+mid*.46+treble*.18);elapsed+=step;
      energy=approach(energy,input,step,input>energy?13:5);speaking=approach(speaking,state==="speaking"?1:0,step,4);thinking=approach(thinking,state==="thinking"||state==="searching"?1:0,step,3.2);
      const speed=1+speaking*3.1+thinking*.65;nucleus.children.forEach((r,i)=>r.rotation.z+=step*r.userData.spin*speed);
      outer.children.slice(0,12).forEach((r,i)=>r.rotation.z+=step*r.userData.spin*(1+speaking*4.2));
      outer.rotation.y+=step*(.018+speaking*.18+thinking*.035);equator.rotation.z+=step*(.032+speaking*.12);stars.rotation.y-=step*(.012+speaking*.02);
      const pulse=1+energy*.13+Math.sin(elapsed*1.7)*.018;core.scale.setScalar(pulse);coreGlow.scale.setScalar(1+energy*.24);aura.scale.setScalar(1+energy*.08);
      coreGlow.material.uniforms.energy.value=energy;aura.material.uniforms.energy.value=energy;
      shell.rotation.y+=step*(.03+thinking*.04);system.rotation.z=Math.sin(elapsed*.11)*.025;
    },
    dispose(){
      if(disposed)return;disposed=true;
      const gs=new Set(),ms=new Set();
      group.traverse(o=>{
        if(o.geometry)gs.add(o.geometry);
        if(o.material)(Array.isArray(o.material)?o.material:[o.material]).forEach(v=>ms.add(v));
      });
      gs.forEach(g=>g.dispose());ms.forEach(m=>m.dispose());group.removeFromParent();
    }
  };
}

// ── 9. SPECTRA ORB ───────────────────────────────────────────────────────────
function createSpectraOrb() {
  const group=new THREE.Group();group.name="spectra";group.visible=false;
  const system=new THREE.Group();system.name="spectra-system";system.rotation.set(.08,.12,0);group.add(system);
  const additive={transparent:true,depthWrite:false,blending:THREE.AdditiveBlending};
  const colors=[0x5ff5ff,0xfff16a,0xff7a35,0xff387f,0x61cfff,0xaaff49,0xffffff];

  function sprite(color,size,strength){
    return new THREE.Mesh(new THREE.PlaneGeometry(size,size),new THREE.ShaderMaterial({uniforms:{color:{value:new THREE.Color(color)},energy:{value:0},strength:{value:strength}},...additive,
      vertexShader:`varying vec2 vUv;void main(){vUv=uv;vec4 p=modelViewMatrix*vec4(0.0,0.0,0.0,1.0);vec2 s=vec2(length(modelMatrix[0].xyz),length(modelMatrix[1].xyz));p.xy+=position.xy*s;gl_Position=projectionMatrix*p;}`,
      fragmentShader:`uniform vec3 color;uniform float energy,strength;varying vec2 vUv;void main(){vec2 p=(vUv-.5)*2.;float r=length(p);float core=exp(-r*r*42.);float haze=exp(-r*r*3.4)*.28;float rays=exp(-abs(p.y)*85.-abs(p.x)*2.4)+exp(-abs(p.x)*85.-abs(p.y)*2.4);gl_FragColor=vec4(mix(color,vec3(1.0,1.0,1.0),core),(core+haze+rays*.14)*strength*(1.+energy*.72)*(1.-smoothstep(.78,1.,r)));}`
    }));
  }
  const aura=sprite(0x4acfff,38,.42);aura.name="spectra-aura";group.add(aura);
  const coreGlow=sprite(0xffffa8,20,1.45);coreGlow.name="spectra-core-glow";group.add(coreGlow);
  const core=new THREE.Mesh(new THREE.SphereGeometry(1.3,36,24),new THREE.MeshBasicMaterial({color:0xffffff}));core.name="spectra-core";system.add(core);

  const paths=new THREE.Group();paths.name="spectra-photon-paths";
  for(let k=0;k<28;k++){
    const pts=[];const count=190,r=7.6+(k%7)*.55,a=k*.713,b=k*1.137;
    for(let i=0;i<count;i++){
      const t=i/count*Math.PI*2;
      const wave=1+.12*Math.sin(t*(2+k%4)+b)+.07*Math.sin(t*(5+k%3)-a);
      const x=Math.cos(t+a)*r*wave;
      const y=Math.sin(t*(1+(k%3))*.5+b)*r*(.38+(k%5)*.075);
      const z=Math.sin(t+a)*r*.64+Math.sin(t*(3+k%2)+b)*1.1;
      pts.push(new THREE.Vector3(x,y,z));
    }
    const geometry=new THREE.BufferGeometry().setFromPoints(pts);
    const material=new THREE.LineBasicMaterial({color:colors[k%colors.length],transparent:true,opacity:.32+(k%4)*.1,blending:THREE.AdditiveBlending,depthWrite:false});
    const path=new THREE.LineLoop(geometry,material);path.rotation.set((k%6)*.31,(k%5)*.23,k*.19);path.userData.spin=(k%2?1:-1)*(.035+(k%6)*.008);paths.add(path);
  }system.add(paths);

  const shell=new THREE.Mesh(new THREE.SphereGeometry(12.9,48,32),new THREE.MeshBasicMaterial({color:0x79eaff,wireframe:true,transparent:true,opacity:.07,blending:THREE.AdditiveBlending,depthWrite:false}));shell.name="spectra-shell";system.add(shell);
  const sparkPos=[],sparkCols=[];
  for(let i=0;i<620;i++){const y=1-2*(i+.5)/620,a=i*2.39996323,r=2+10.7*((i*43)%127)/126,s=Math.sqrt(Math.max(0,1-y*y)),c=new THREE.Color(colors[i%colors.length]);sparkPos.push(Math.cos(a)*s*r,y*r,Math.sin(a)*s*r);sparkCols.push(c.r,c.g,c.b);}
  const sparkGeo=new THREE.BufferGeometry();sparkGeo.setAttribute("position",new THREE.Float32BufferAttribute(sparkPos,3));sparkGeo.setAttribute("color",new THREE.Float32BufferAttribute(sparkCols,3));
  const sparks=new THREE.Points(sparkGeo,new THREE.PointsMaterial({vertexColors:true,size:.16,transparent:true,opacity:.88,blending:THREE.AdditiveBlending,depthWrite:false}));sparks.name="spectra-sparks";system.add(sparks);

  let elapsed=0,energy=0,speaking=0,thinking=0,disposed=false;
  const finite=(v,max=1)=>Number.isFinite(v)?THREE.MathUtils.clamp(v,0,max):0;
  const approach=(a,b,dt,speed)=>a+(b-a)*(1-Math.exp(-dt*speed));

  return {group,
    update(_time,dt,bass,mid,treble,state){if(disposed)return;const step=finite(dt,.05),input=finite(bass*.75+mid*.48+treble*.2);elapsed+=step;
      energy=approach(energy,input,step,input>energy?14:5);speaking=approach(speaking,state==="speaking"?1:0,step,4.2);thinking=approach(thinking,state==="thinking"||state==="searching"?1:0,step,3.3);
      const speed=1+speaking*3.6+thinking*.8;paths.children.forEach((p,i)=>{p.rotation.z+=step*p.userData.spin*speed;p.rotation.y+=step*(i%2?-.006:.006)*speed;});
      paths.rotation.y+=step*(.014+speaking*.075);shell.rotation.y-=step*(.018+thinking*.035);sparks.rotation.z-=step*(.012+speaking*.03);
      const pulse=1+energy*.15+Math.sin(elapsed*1.55)*.018;core.scale.setScalar(pulse);coreGlow.scale.setScalar(1+energy*.26);aura.scale.setScalar(1+energy*.08);
      coreGlow.material.uniforms.energy.value=energy;aura.material.uniforms.energy.value=energy;
      system.rotation.z=Math.sin(elapsed*.1)*.025;
    },
    dispose(){if(disposed)return;disposed=true;const gs=new Set(),ms=new Set();group.traverse(o=>{if(o.geometry)gs.add(o.geometry);if(o.material)(Array.isArray(o.material)?o.material:[o.material]).forEach(v=>ms.add(v));});gs.forEach(g=>g.dispose());ms.forEach(m=>m.dispose());group.removeFromParent();}
  };
}

// Expose globally
window.createNexusOrb = createNexusOrb;
window.createAetherOrb = createAetherOrb;
window.createQuantaOrb = createQuantaOrb;
window.createFractureOrb = createFractureOrb;
window.createPlasmaOrb = createPlasmaOrb;
window.createHelionOrb = createHelionOrb;
window.createPulseOrb = createPulseOrb;
window.createNovaOrb = createNovaOrb;
window.createSpectraOrb = createSpectraOrb;

// ── 10. ECHO ORB (Modèle 16 — ECHO) ──────────────────────────────────────────
function createEchoOrb() {
  const group = new THREE.Group();
  group.name = "echo";
  group.visible = false;

  const uniforms = {
    time: { value: 0 },
    energy: { value: 0 },
    speaking: { value: 0 },
    constructProgress: { value: 1.0 }, // 1.0 = fully assembled, 0.0 = completely dispersed
  };

  const common = { transparent: true, depthWrite: false, blending: THREE.AdditiveBlending };

  const vertexShader = `
    uniform float time, energy, speaking, constructProgress;
    varying vec3 world;
    varying vec3 tint;
    varying float vBuild;
    void main() {
      vec3 p = position;
      float face = exp(-pow(p.x / 3.2, 2.) - pow((p.y - 1.4) / 3.1, 2.));
      p.y += sin(p.x * 2.5 + time * 2.8) * face * (.07 + energy * .25 + speaking * .05);
      world = p;
      tint = color;
      vBuild = mix(-14.0, 13.0, constructProgress);
      gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.);
    }`;

  const lineMaterial = new THREE.ShaderMaterial({
    ...common, vertexColors: true, uniforms, vertexShader,
    fragmentShader: `
      uniform float time, energy, speaking, constructProgress;
      varying vec3 world, tint;
      varying float vBuild;
      void main() {
        if (constructProgress < 1.0 && world.y > vBuild + 0.25) {
          discard;
        }
        float hot = exp(-pow(world.x / 2.2, 2.) - pow((world.y - 1.4) / 2.1, 2.));
        vec3 c = mix(tint, vec3(1., .43, .035), hot * .96);
        float scan = .86 + .14 * sin(world.y * 1.3 - time * 1.1);

        // Electric wavefront spark at the construction boundary
        float spark = 0.0;
        if (constructProgress < 0.999 && constructProgress > 0.001) {
          float dist = abs(world.y - vBuild);
          spark = exp(-pow(dist / 0.55, 2.0));
        }
        c = mix(c, vec3(0.85, 0.98, 1.0), spark * 0.9);

        float boost = 1.1 + hot * (1.1 + speaking * 1.8) + energy * 1.25 + speaking * .55 + spark * 3.2;
        gl_FragColor = vec4(c * boost, scan * .75);
      }`,
  });

  const positions = [], colors = [];
  const contour = [];
  const surface = [];

  function segment(a, b, strength = 1) {
    positions.push(a.x, a.y, a.z, b.x, b.y, b.z);
    for (let i = 0; i < 2; i++) colors.push(.025 * strength, .64 * strength, strength);
  }
  function curve(points, strength = 1) {
    for (let i = 1; i < points.length; i++) segment(points[i - 1], points[i], strength);
    points.forEach((p, i) => { if (i % 3 === 0) surface.push(p); });
  }

  // Broad temples and rounded cranium. Clean minimalist front contours.
  const headEdge = [];
  for (let row = 0; row <= 52; row++) {
    const v = .025 + row / 52 * (Math.PI - .05);
    const y = 4.7 + 7.15 * Math.cos(v);
    const jaw = .83 + .17 * THREE.MathUtils.smoothstep(y, -2.5, 4);
    const rx = 5.65 * Math.pow(Math.sin(v), .82) * jaw;
    const pts = [];
    for (let j = 0; j <= 144; j++) {
      const u = j / 144 * 2 - 1;
      const x = rx * u;
      const front = Math.sqrt(Math.max(0, 1 - u * u));
      const bow = (y > 4 ? .55 : -.65) * front * Math.sin(v);
      const ripple = .13 * Math.cos(x * 1.25) * Math.exp(-Math.pow((y - 1.4) / 3, 2)) * front;
      pts.push(new THREE.Vector3(x, y + bow + ripple, 1.7 + 1.1 * front));
    }
    curve(pts, .5 + Math.sin(v) * .3);
    headEdge.push(new THREE.Vector3(rx, y, 1.7));
  }

  // Continuous jaw-to-trapezius silhouette, with the neck behind the face.
  const silhouette = (side) => new THREE.CatmullRomCurve3([
    new THREE.Vector3(side * 3.75, -.4, .1),
    new THREE.Vector3(side * 3.35, -3.1, .1),
    new THREE.Vector3(side * 4.1, -5.4, .1),
    new THREE.Vector3(side * 7.6, -6.9, .1),
    new THREE.Vector3(side * 11.2, -8.5, .1),
    new THREE.Vector3(side * 12.9, -11.5, .1),
  ]);
  const rimMaterials = [];
  function rim(points, opacity) {
    contour.push(...points);
    const path = new THREE.CatmullRomCurve3(points);
    for (const [radius, alpha] of [[.025, opacity], [.09, opacity * .14], [.19, opacity * .045]]) {
      const mat = new THREE.MeshBasicMaterial({ color: 0x00cfff, opacity: alpha, ...common });
      mat.userData.baseAlpha = alpha;
      group.add(new THREE.Mesh(new THREE.TubeGeometry(path, 160, radius, 5, false), mat));
      rimMaterials.push(mat);
    }
  }
  rim([...headEdge.map(p => new THREE.Vector3(-p.x, p.y, p.z)).reverse(), ...headEdge], .85);
  for (const side of [-1, 1]) rim(silhouette(side).getPoints(100), .75);

  // Open U-shaped neck contours overlap behind the jaw.
  for (let row = 0; row < 30; row++) {
    const t = row / 29;
    const width = 3.65 - .35 * Math.sin(t * Math.PI) + 1.35 * Math.pow(t, 4);
    const pts = [];
    for (let j = 0; j <= 100; j++) {
      const u = j / 100 * 2 - 1;
      pts.push(new THREE.Vector3(u * width, -.6 - t * 8.3 - (1 - u * u) * (2.1 + t), .2));
    }
    curve(pts, .32);
  }

  // Nested pectoral arches
  for (const side of [-1, 1]) {
    for (let row = 0; row < 18; row++) {
      const t = row / 17;
      const radius = 5.65 - t * 4.9;
      const pts = [];
      for (let j = 0; j <= 100; j++) {
        const a = j / 100 * Math.PI;
        pts.push(new THREE.Vector3(side * (7.1 + radius * Math.cos(a)),
          -12.15 + (4.8 - t * 4.4) * Math.sin(a), .3));
      }
      curve(pts, .48 * (1 - t * .8));
    }
    for (let k = 0; k < 12; k++) {
      const t = k / 11;
      const path = new THREE.CatmullRomCurve3([
        new THREE.Vector3(side * (3.5 - t * .9), -.5, .3),
        new THREE.Vector3(side * (3.4 - t * 1.4), -4.1, .3),
        new THREE.Vector3(side * (5.5 - t * 2.4), -6.8, .3),
        new THREE.Vector3(side * (10.4 - t * 6.6), -9.5, .3),
        new THREE.Vector3(side * (12.5 - t * 10.9), -12, .3),
      ]);
      curve(path.getPoints(100), .18);
    }
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute("color", new THREE.Float32BufferAttribute(colors, 3));
  group.add(new THREE.LineSegments(geometry, lineMaterial));

  // Seeded dust particles with vortex origin coordinates for real-time assembly
  let seed = 16831;
  const random = () => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed / 4294967296; };
  const dustPos = [], phases = [], origins = [];

  for (let i = 0; i < 10000; i++) {
    const samples = i < 7000 ? contour : surface;
    const p = samples[Math.floor(random() * samples.length)];
    const spread = i < 7000 ? Math.pow(random(), 2) * 1.65 : .10;
    const tx = p.x + (random() - .5) * spread * 2;
    const ty = p.y + (random() - .35) * spread * 2;
    const tz = p.z + (random() - .5) * 1.4;
    dustPos.push(tx, ty, tz);
    phases.push(random() * Math.PI * 2);

    // Initial vortex origins (scattered in a 3D cyber-cloud around the avatar)
    const theta = random() * Math.PI * 2;
    const phi = (random() - 0.5) * Math.PI;
    const r = 18 + random() * 20;
    const ox = r * Math.cos(phi) * Math.cos(theta);
    const oy = (random() - 0.5) * 26;
    const oz = r * Math.cos(phi) * Math.sin(theta);
    origins.push(ox, oy, oz);
  }

  const dustGeo = new THREE.BufferGeometry();
  dustGeo.setAttribute("position", new THREE.Float32BufferAttribute(dustPos, 3));
  dustGeo.setAttribute("origin", new THREE.Float32BufferAttribute(origins, 3));
  dustGeo.setAttribute("phase", new THREE.Float32BufferAttribute(phases, 1));

  group.add(new THREE.Points(dustGeo, new THREE.ShaderMaterial({
    ...common, uniforms,
    vertexShader: `
      attribute vec3 origin;
      attribute float phase;
      uniform float time, energy, speaking, constructProgress;
      varying float alpha;
      varying float vSpark;
      void main() {
        float stagger = phase / 6.2831853;
        float lp = clamp((constructProgress - stagger * 0.28) / 0.72, 0.0, 1.0);
        float ease = smoothstep(0.0, 1.0, lp);
        ease = ease * ease * (3.0 - 2.0 * ease);

        float spiral = (1.0 - ease) * (4.5 + stagger * 2.5);
        vec3 currentP = mix(origin, position, ease);

        float c = cos(spiral);
        float s = sin(spiral);
        vec3 spun;
        spun.x = currentP.x * c - currentP.z * s;
        spun.y = currentP.y + sin(time * 2.0 + phase) * (1.0 - ease) * 1.6;
        spun.z = currentP.x * s + currentP.z * c;

        spun.y += sin(time * .65 + phase) * .09 * ease;

        vSpark = (1.0 - abs(ease - 0.5) * 2.0) * (1.0 - constructProgress);

        alpha = mix(0.75, .35 + .5 * pow(.5 + .5 * sin(time * 1.1 + phase), 2.), ease);
        vec4 view = modelViewMatrix * vec4(spun, 1.);
        gl_Position = projectionMatrix * view;
        float pSize = mix(3.2, 1.2 + energy * .65 + speaking * .4, ease);
        gl_PointSize = clamp((68. / -view.z) * pSize, 1., 4.5);
      }`,
    fragmentShader: `
      uniform float speaking, energy, constructProgress;
      varying float alpha, vSpark;
      void main() {
        float r = length(gl_PointCoord - .5) * 2.;
        vec3 baseCol = mix(vec3(.04, .7, 1.), vec3(.45, .88, 1.), speaking * .4);
        vec3 col = mix(baseCol, vec3(0.9, 0.98, 1.0), vSpark * 0.85);
        float mult = 1.0 + speaking * .5 + energy * .4 + vSpark * 2.2;
        gl_FragColor = vec4(col * mult, alpha * (1.0 + speaking * .3 + vSpark * 0.5) * (1. - smoothstep(.1, 1., r)));
      }`,
  })));

  function glow(x, y, size, color, intensity) {
    const material = new THREE.ShaderMaterial({
      ...common, uniforms: { ...uniforms, tint: { value: new THREE.Color(color) }, intensity: { value: intensity } },
      vertexShader: `varying vec2 uvp;void main(){uvp=uv;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}`,
      fragmentShader: `varying vec2 uvp;uniform vec3 tint;uniform float time,energy,intensity,speaking;
        void main(){vec2 p=(uvp-.5)*2.;float r=dot(p,p);
        float a=exp(-r*6.)*.55+exp(-r*35.)*.7;
        float speakBoost = 1.0 + speaking * 1.2 + energy * 0.95;
        gl_FragColor=vec4(mix(tint,vec3(1.,.95,.75),exp(-r*40.)*.85),a*intensity*(.85+energy*.75+.08*sin(time*2.0))*speakBoost*(1.-smoothstep(.65,1.,r)));}`,
    });
    const mesh = new THREE.Mesh(new THREE.PlaneGeometry(size, size), material);
    mesh.position.set(x, y, 4);
    group.add(mesh);
    return mesh;
  }

  // Mouth and throat glow
  const mouthGlow = glow(0, 1.35, 11.5, 0xff7508, 1.35);
  const throatGlow = glow(0, -11, 3, 0x00cfff, 1.2);

  // Amber filaments in the neck
  const gold = [];
  for (const side of [-1, 1]) for (let k = 0; k < 4; k++) {
    for (let j = 0; j < 70; j++) {
      const point = (t) => new THREE.Vector3(side * (Math.pow(1 - t, 1.2) * (1.4 + k * .22) + Math.sin(t * 20 + k) * .10), -2.7 - t * 8.3, 2.7);
      gold.push(point(j / 70), point((j + 1) / 70));
    }
  }
  const goldMaterial = new THREE.LineBasicMaterial({ color: 0xffc35a, opacity: .55, ...common });
  group.add(new THREE.LineSegments(new THREE.BufferGeometry().setFromPoints(gold), goldMaterial));

  let elapsed = 0, energy = 0, speakingIntensity = 0, disposed = false, angle = 0;
  const targetScale = new THREE.Vector3(1.25, 1.25, 1);
  group.scale.copy(targetScale);

  // Construction animation state
  let constructActive = false;
  let constructDuration = 3.0;
  let constructElapsed = 3.0;

  return {
    group,
    triggerConstruction(duration = 3.0) {
      constructActive = true;
      constructDuration = Math.max(0.6, duration);
      constructElapsed = 0;
      uniforms.constructProgress.value = 0.0;
    },
    update(_time, dt, bass, mid, treble, state) {
      if (disposed) return;
      const step = Number.isFinite(dt) ? THREE.MathUtils.clamp(dt, 0, .05) : 0;

      // Handle real-time construction animation progression
      if (constructActive) {
        constructElapsed += step;
        const progress = THREE.MathUtils.clamp(constructElapsed / constructDuration, 0.0, 1.0);
        uniforms.constructProgress.value = progress;
        if (progress >= 1.0) {
          constructActive = false;
          uniforms.constructProgress.value = 1.0;
        }
      }

      const cp = uniforms.constructProgress.value;

      const isSpeaking = state === "speaking";
      const targetSpeaking = isSpeaking ? 1.0 : 0.0;
      speakingIntensity += (targetSpeaking - speakingIntensity) * (1 - Math.exp(-step * 6.5));

      const level = bass * .7 + mid * .45 + treble * .2;
      const target = Number.isFinite(level) ? THREE.MathUtils.clamp(level, 0, 1) : 0;
      const speakFloor = isSpeaking ? 0.35 : 0;
      const energyTarget = isSpeaking ? speakFloor + target * 0.85 : target * 0.45;
      energy += (energyTarget - energy) * (1 - Math.exp(-step * (isSpeaking ? 10 : 6)));
      elapsed += step;

      uniforms.time.value = elapsed;
      uniforms.energy.value = energy;
      uniforms.speaking.value = speakingIntensity;

      // Gold vocal cords fade in sequentially with construction
      const goldProgress = THREE.MathUtils.smoothstep(cp, 0.25, 0.85);
      goldMaterial.opacity = THREE.MathUtils.clamp((.45 + energy * .45 + speakingIntensity * .3) * goldProgress, 0, 1);

      // Rim tubes fade in as scanline ascends
      const rimProgress = THREE.MathUtils.smoothstep(cp, 0.3, 0.95);
      for (const mat of rimMaterials) {
        const base = mat.userData.baseAlpha || mat.opacity;
        mat.opacity = base * (1.0 + speakingIntensity * 0.4 + energy * 0.3) * rimProgress;
      }

      // Mouth and throat glow scales during construction
      const mouthScale = THREE.MathUtils.smoothstep(cp, 0.62, 0.95);
      mouthGlow.scale.setScalar(mouthScale);

      const throatScale = THREE.MathUtils.smoothstep(cp, 0.15, 0.6);
      throatGlow.scale.setScalar(throatScale);

      group.scale.lerp(targetScale, 1 - Math.exp(-step * 8));
      group.rotation.z += Math.atan2(Math.sin(angle - group.rotation.z), Math.cos(angle - group.rotation.z)) * (1 - Math.exp(-step * 8));
    },
    setDeformation(x, y, a) {
      if (![x, y, a].every(Number.isFinite)) return;
      targetScale.set(1.25 * THREE.MathUtils.clamp(x, .25, 3), 1.25 * THREE.MathUtils.clamp(y, .25, 3), 1); angle = a;
    },
    dispose() {
      if (disposed) return; disposed = true;
      group.traverse(object => {
        if (object.geometry) object.geometry.dispose();
        if (object.material) (Array.isArray(object.material) ? object.material : [object.material]).forEach(m => m.dispose());
      });
      group.removeFromParent();
    },
  };
}

window.createEchoOrb = createEchoOrb;
