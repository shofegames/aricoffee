// Motor de imagen: renderer, cielo, luz, sombras de doble alcance y cadena de posproceso HDR.
import * as THREE from '../vendor/three.module.min.js';
import { clamp, lerp, damp } from './util.js';

export const QUALITY = {
  low: { name: 'Baja', dpr: 1.25, px: 1.3e6, msaa: 0, shadow: 0, far: 2048, ao: 0, ssr: 0, blur: 0, rays: 0, live: 0, grass: 0, crowd: 0.25, trees: 0.45, aniso: 4, tex: 512, parts: 0.4 },
  medium: { name: 'Media', dpr: 1.6, px: 2.1e6, msaa: 2, shadow: 1024, far: 2048, ao: 0, ssr: 1, blur: 6, rays: 0, live: 0, grass: 0.35, crowd: 0.5, trees: 0.7, aniso: 8, tex: 1024, parts: 0.7 },
  high: { name: 'Alta', dpr: 2, px: 3.4e6, msaa: 4, shadow: 2048, far: 4096, ao: 1, ssr: 1, blur: 8, rays: 1, live: 1, grass: 0.8, crowd: 1, trees: 1, aniso: 8, tex: 2048, parts: 1 },
  ultra: { name: 'Extrema', dpr: 3, px: 8.3e6, msaa: 4, shadow: 4096, far: 4096, ao: 1, ssr: 2, blur: 14, rays: 1, live: 2, grass: 1.4, crowd: 1.5, trees: 1.2, aniso: 16, tex: 2048, parts: 1.5 },
};

// ------------------------------------------------------------------ uniforms globales
export const U = {
  uTime: { value: 0 }, uWet: { value: 0 }, uRain: { value: 0 }, uNight: { value: 0 }, uNoise: { value: null }, uFar: { value: null }, uFarM: { value: new THREE.Matrix4() }, uFarOn: { value: 0 },
  uField: { value: null }, uFieldBox: { value: new THREE.Vector4(0, 0, 1, 1) }, uSunDir: { value: new THREE.Vector3(0, 1, 0) }, uSunCol: { value: new THREE.Color() }, uFogCol: { value: new THREE.Color() }, uFogDen: { value: 0.0004 }, uCloud: { value: 0.3 },
  uGrassA: { value: new THREE.Color() }, uGrassB: { value: new THREE.Color() }, uLive: { value: null }, uLiveOn: { value: 0 },
};

const C = THREE.ShaderChunk;
C.common += `
#ifdef VGP
varying vec3 vAW;
#endif
`;
C.project_vertex += `
#ifdef VGP
{ vec4 aw = vec4( transformed, 1.0 );
#ifdef USE_INSTANCING
aw = instanceMatrix * aw;
#endif
vAW = ( modelMatrix * aw ).xyz; }
#endif
`;
export const PARS = /* glsl */`
uniform float uTime, uWet, uRain, uNight, uFarOn, uFogDen, uCloud, uLiveOn;
uniform sampler2D uNoise, uFar, uField; uniform mat4 uFarM; uniform vec4 uFieldBox; uniform vec3 uSunDir, uSunCol, uFogCol, uGrassA, uGrassB;
float vgpFlood( vec3 p ) { vec2 q = ( p.xz - uFieldBox.xy ) * uFieldBox.zw; float d = texture2D( uField, q ).r; return 0.015 + 0.985 * d * d; }
float vgpFar( vec3 p ) {
  vec3 c = ( uFarM * vec4( p, 1.0 ) ).xyz; if ( uFarOn < 0.5 || any( greaterThan( abs( c - 0.5 ), vec3( 0.499 ) ) ) ) return 1.0;
  vec2 t = 1.0 / vec2( textureSize( uFar, 0 ) ); float s = 0.0; vec2 f = fract( c.xy / t - 0.5 );
  vec2 b = ( floor( c.xy / t - 0.5 ) + 0.5 ) * t; float z = c.z - 0.0011;
  float a00 = step( z, texture2D( uFar, b ).r ), a10 = step( z, texture2D( uFar, b + vec2( t.x, 0. ) ).r ), a01 = step( z, texture2D( uFar, b + vec2( 0., t.y ) ).r ), a11 = step( z, texture2D( uFar, b + t ).r );
  return mix( mix( a00, a10, f.x ), mix( a01, a11, f.x ), f.y );
}
float vgpCloud( vec3 p ) { vec2 q = p.xz * 0.00075 + uTime * vec2( 0.0035, 0.0016 ); float n = texture2D( uNoise, q ).r * 0.6 + texture2D( uNoise, q * 2.7 ).g * 0.4; return 1.0 - 0.55 * ( 1.0 - uNight ) * smoothstep( 0.62 - uCloud * 0.25, 0.78 - uCloud * 0.2, n ); }
`;
C.lights_pars_begin += `
#ifdef VGP
float vgpSun( float near, vec3 coord ) {
  float e = smoothstep( 0.40, 0.49, max( abs( coord.x - 0.5 ), abs( coord.y - 0.5 ) ) );
  float s = e > 0.0 ? mix( near, vgpFar( vAW ), e ) : near;
  return s * mix( vgpCloud( vAW ), vgpFlood( vAW ), uNight );
}
#endif
`;
{
  const a = C.lights_fragment_begin, i = a.indexOf('directLight.color *= ( directLight.visible && receiveShadow ) ? getShadow( directionalShadowMap'), j = a.indexOf(';', i);
  if (i < 0) throw new Error('chunk directional');
  const line = a.slice(i, j + 1), ex = line.replace('directLight.color *= ', '').replace(/;$/, '');
  const e2 = a.indexOf('#endif', j);
  C.lights_fragment_begin = a.slice(0, i) + `
#ifdef VGP
directLight.color *= vgpSun( ${ex}, vDirectionalShadowCoord[ i ].xyz );
#else
${line}
#endif
#elif defined( VGP )
directLight.color *= vgpSun( 1.0, vec3( 9.0 ) );
` + a.slice(e2);
}
C.fog_pars_fragment += `
#ifdef VGP
vec3 vgpFog( vec3 col ) {
  vec3 v = vAW - cameraPosition; float l = length( v ); vec3 d = v / max( l, 1e-3 );
  float hg = exp( -max( vAW.y + cameraPosition.y, 0.0 ) * 0.006 ), f = 1.0 - exp( -pow( l * uFogDen, 1.25 ) * ( 0.35 + 0.65 * hg ) );
  float s = pow( max( dot( d, uSunDir ), 0.0 ), 6.0 );
  return mix( col, uFogCol + uSunCol * s * 0.035 * ( 1.0 - uNight ), f );
}
#endif
`;
C.fog_fragment = `
#ifdef USE_FOG
#ifdef VGP
gl_FragColor.rgb = vgpFog( gl_FragColor.rgb );
#else
gl_FragColor.rgb = mix( gl_FragColor.rgb, fogColor, smoothstep( fogNear, fogFar, vFogDepth ) );
#endif
#endif
`;
C.opaque_fragment += `
#ifdef VGP_ROAD
gl_FragColor.a = 1.0 - vgpRefl;
#endif
`;

// Conecta un material estándar al sistema de iluminación del juego; `fn(shader)` añade código propio.
export function patch(mat, fn, key = '') {
  mat.defines = { ...(mat.defines || {}), VGP: '' };
  mat.onBeforeCompile = sh => {
    for (const k in U) sh.uniforms[k] = U[k];
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', PARS + '\n#include <common>');
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nuniform float uTime, uWet; uniform sampler2D uNoise;');
    if (fn) fn(sh);
  };
  mat.customProgramCacheKey = () => 'vgp' + key;
  return mat;
}

// ------------------------------------------------------------------ cielo
const SKY = /* glsl */`
uniform vec3 uZen, uHor, uSunC, uSunDir, uCloudC, uCity; uniform float uTime, uCloud, uNight, uDisc; uniform sampler2D uNoise;
float fb( vec2 p ) { return texture2D( uNoise, p ).r * 0.5 + texture2D( uNoise, p * 2.13 + 0.17 ).g * 0.27 + texture2D( uNoise, p * 4.7 + 0.4 ).b * 0.15 + texture2D( uNoise, p * 10.1 ).r * 0.08; }
float h31( vec3 p ) { p = fract( p * 0.1031 ); p += dot( p, p.zyx + 31.32 ); return fract( ( p.x + p.y ) * p.z ); }
vec3 sky( vec3 d ) {
  float y = max( d.y, 0.0 ), mu = dot( d, uSunDir );
  vec3 c = mix( uHor, uZen, 1.0 - exp( -y * 4.2 ) );
  float low = exp( -y * 7.0 );
  c += uSunC * ( 0.045 * pow( max( mu, 0.0 ), 5.0 ) * ( 0.4 + low ) + 0.10 * pow( max( mu, 0.0 ), 48.0 ) + 0.35 * pow( max( mu, 0.0 ), 700.0 ) );
  float occ = 0.0;
  if ( uNight > 0.0 ) {
    vec3 q = floor( d * 210.0 ); float s = h31( q ); vec3 f = fract( d * 210.0 ) - 0.5; c += uNight * step( 0.9965, s ) * smoothstep( 0.32, 0.0, length( f ) ) * ( 0.25 + 0.9 * fract( s * 971.0 ) ) * smoothstep( 0.02, 0.35, d.y ) * 0.5;
    c += uCity * exp( -y * 9.0 ) * ( 0.6 + 0.4 * sin( atan( d.z, d.x ) * 3.0 + 1.0 ) ) * uNight;
  }
  if ( d.y > 0.01 ) {
    vec2 p = d.xz / ( d.y + 0.12 ) * 0.085 + uTime * vec2( 0.0011, 0.0005 ); float n = fb( p ) + 0.12 * ( texture2D( uNoise, p * 0.31 ).b - 0.5 ), th = mix( 0.66, 0.30, uCloud );
    float dn = smoothstep( th, th + mix( 0.17, 0.34, uCloud ), n ); vec2 sd = normalize( uSunDir.xz + 1e-4 ) * 0.02; float n2 = smoothstep( th, th + 0.3, fb( p + sd ) );
    float li = exp( -n2 * 1.7 ) * 0.85 + 0.15; vec3 cc = uCloudC * mix( 0.38, 1.0, li ) + uSunC * pow( max( mu, 0.0 ), 10.0 ) * 0.09 * ( 1.0 - dn * 0.8 ) * li;
    float ci = smoothstep( 0.5, 0.95, texture2D( uNoise, p * vec2( 0.35, 1.1 ) + 0.3 ).g ) * 0.22 * ( 1.0 - uCloud );
    float fade = smoothstep( 0.01, 0.16, d.y ); c = mix( c, uCloudC * 0.95, ci * fade ); c = mix( c, cc, dn * fade * 0.95 ); occ = dn * fade;
  }
  c += uDisc * uSunC * 14.0 * smoothstep( 0.99990, 0.99996, mu ) * ( 1.0 - occ );
  if ( d.y < 0.0 ) c = mix( uHor, uHor * 0.55, smoothstep( 0.0, -0.25, d.y ) );
  c = mix( c, vec3( dot( c, vec3( 0.25, 0.62, 0.13 ) ) ) * vec3( 1.02, 1.0, 0.98 ), 0.55 * ( 1.0 - uDisc ) ); // luz ambiente menos azul que el cielo visible
  return c;
}`;
const col = (r, g, b) => new THREE.Color(r, g, b);
export const TOD = {
  day: { name: 'Mediodía', el: 50, az: 28, sun: [1, 0.94, 0.85, 5.4], zen: [0.09, 0.22, 0.56], hor: [0.55, 0.72, 0.92], cloud: [1.05, 1.06, 1.1], fog: [0.56, 0.69, 0.84], env: 1.05, exp: 1.6, night: 0 },
  morning: { name: 'Mañana', el: 25, az: 52, sun: [1, 0.84, 0.64, 5.6], zen: [0.12, 0.25, 0.55], hor: [0.8, 0.76, 0.72], cloud: [1.05, 0.98, 0.94], fog: [0.74, 0.71, 0.70], env: 1.1, exp: 1.75, night: 0 },
  sunset: { name: 'Atardecer', el: 11, az: 296, sun: [1, 0.58, 0.28, 6.4], zen: [0.12, 0.17, 0.40], hor: [1.0, 0.50, 0.26], cloud: [0.92, 0.60, 0.52], fog: [0.80, 0.48, 0.34], env: 1.05, exp: 1.45, night: 0 },
  night: { name: 'Noche', el: 66, az: 30, sun: [0.93, 0.96, 1, 4.2], zen: [0.006, 0.011, 0.032], hor: [0.034, 0.036, 0.06], cloud: [0.02, 0.021, 0.028], fog: [0.03, 0.032, 0.05], env: 1.6, exp: 1.6, night: 1 },
};

export class Sky {
  constructor(renderer, scene) {
    this.r = renderer; this.scene = scene; this.u = { uZen: { value: col(0, 0, 0) }, uHor: { value: col(0, 0, 0) }, uSunC: { value: col(0, 0, 0) }, uSunDir: U.uSunDir, uCloudC: { value: col(0, 0, 0) }, uCity: { value: col(0.12, 0.07, 0.03) }, uTime: U.uTime, uCloud: U.uCloud, uNight: U.uNight, uNoise: U.uNoise, uDisc: { value: 1 } };
    const mk = disc => new THREE.ShaderMaterial({ uniforms: { ...this.u, uDisc: { value: disc } }, side: THREE.BackSide, depthWrite: false, depthTest: false, fog: false, vertexShader: 'varying vec3 vD; void main(){ vD = position; vec4 p = projectionMatrix * vec4( mat3( modelViewMatrix ) * position, 1.0 ); gl_Position = p.xyww; }', fragmentShader: SKY + 'varying vec3 vD; void main(){ gl_FragColor = vec4( sky( normalize( vD ) ), 1.0 ); }' });
    this.dome = new THREE.Mesh(new THREE.SphereGeometry(10, 32, 20), mk(1)); this.dome.frustumCulled = false; this.dome.renderOrder = -10; scene.add(this.dome);
    // Escena auxiliar para capturar el entorno: cielo, suelo y focos
    this.envScene = new THREE.Scene(); this.envScene.add(new THREE.Mesh(new THREE.SphereGeometry(10, 32, 20), mk(0)));
    this.ground = new THREE.Mesh(new THREE.CircleGeometry(9, 24).rotateX(-Math.PI / 2).translate(0, -0.6, 0), new THREE.MeshBasicMaterial({ color: 0x111111 })); this.envScene.add(this.ground);
    this.lamps = new THREE.Group(); const lm = new THREE.MeshBasicMaterial({ color: col(26, 27, 28) });
    for (let i = 0; i < 14; i++) { const a = (i / 14) * Math.PI * 2, m = new THREE.Mesh(new THREE.PlaneGeometry(0.9, 0.35), lm); m.position.set(Math.cos(a) * 7, 3.2 + (i % 2) * 1.1, Math.sin(a) * 7); m.lookAt(0, 0, 0); this.lamps.add(m); } this.envScene.add(this.lamps);
    this.pm = new THREE.PMREMGenerator(renderer); this.sun = new THREE.DirectionalLight(0xffffff, 3); scene.add(this.sun, this.sun.target); this.hemi = new THREE.HemisphereLight(0xffffff, 0x444444, 0); scene.add(this.hemi); this.envK = -1;
    scene.fog = new THREE.Fog(0x888888, 100, 5000);
  }
  set(tod, theme) {
    const t = this.t = TOD[tod], e = THREE.MathUtils.degToRad(t.el), a = THREE.MathUtils.degToRad(t.az); U.uSunDir.value.set(Math.cos(e) * Math.sin(a), Math.sin(e), Math.cos(e) * Math.cos(a));
    U.uNight.value = t.night; this.lamps.visible = !!t.night; this.theme = theme; this.envK = -1; this.weather(U.uCloud.value, U.uRain.value);
  }
  weather(cloud, rain) {
    const t = this.t; if (!t) return; U.uCloud.value = cloud; const k = clamp((cloud - 0.45) / 0.55) * (1 - t.night), g = new THREE.Color();
    const mix = (o, c, m, f) => o.setRGB(lerp(c[0], m[0], f), lerp(c[1], m[1], f), lerp(c[2], m[2], f)); const gz = [0.30, 0.34, 0.40], gh = [0.46, 0.49, 0.53];
    mix(this.u.uZen.value, t.zen, gz, k * 0.85); mix(this.u.uHor.value, t.hor, gh, k * 0.8); mix(this.u.uCloudC.value, t.cloud, [0.55, 0.58, 0.63], k); mix(U.uFogCol.value, t.fog, [0.45, 0.48, 0.52], k * 0.85);
    const s = t.sun; this.sun.color.setRGB(lerp(s[0], 0.9, k), lerp(s[1], 0.93, k), lerp(s[2], 1, k)); this.sun.intensity = s[3] * (1 - 0.86 * k); this.u.uSunC.value.copy(this.sun.color).multiplyScalar(t.night ? 0 : 4 * (1 - 0.95 * k)); U.uSunCol.value.copy(this.u.uSunC.value);
    U.uFogDen.value = lerp(this.theme === 'forest' ? 0.00042 : 0.0003, 0.0016, clamp(rain * 1.1)) * (t.night ? 1.4 : 1);
    this.scene.environmentIntensity = t.env * (1 + 0.15 * k);
    const key = Math.round(cloud * 9) + Math.round(U.uWet.value * 3) * 20; if (key !== this.envK) { this.envK = key; this.bake(); }
  }
  bake() {
    const n = U.uNight.value; this.ground.material.color.copy(U.uGrassA.value).multiplyScalar(n ? 0.5 : 0.9).lerp(col(0.09, 0.09, 0.095).multiplyScalar(n ? 1 : 1 + this.sun.intensity * 0.5), 0.6);
    const old = this.rt; this.rt = this.pm.fromScene(this.envScene, 0.02, 0.1, 40); this.scene.environment = this.rt.texture; if (old) old.dispose();
  }
  follow(cam, focus, q) {
    // Sombra cercana centrada delante del foco y ajustada al téxel para que no tiemble
    this.dome.position.copy(cam.position); const S = this.sun, d = U.uSunDir.value; if (!q.shadow) { S.position.copy(d).multiplyScalar(100); S.target.position.set(0, 0, 0); return; }
    const r = this.range, tx = (2 * r) / q.shadow, m = this._m || (this._m = new THREE.Matrix4()), v = this._v || (this._v = new THREE.Vector3());
    m.lookAt(d, new THREE.Vector3(), new THREE.Vector3(0, 1, 0)); const inv = m.clone().invert(); v.copy(focus).applyMatrix4(inv); v.x = Math.round(v.x / tx) * tx; v.y = Math.round(v.y / tx) * tx; v.applyMatrix4(m);
    S.target.position.copy(v); S.position.copy(v).addScaledVector(d, 160);
  }
  shadows(q) {
    const S = this.sun; S.castShadow = !!q.shadow; if (!q.shadow) return; const r = this.range = q.shadow > 2048 ? 85 : 62;
    S.shadow.mapSize.set(q.shadow, q.shadow); Object.assign(S.shadow.camera, { left: -r, right: r, top: r, bottom: -r, near: 1, far: 340 }); S.shadow.camera.updateProjectionMatrix(); S.shadow.bias = -0.00012; S.shadow.normalBias = 0.035; S.shadow.radius = 1.6; if (S.shadow.map) { S.shadow.map.dispose(); S.shadow.map = null; }
  }
}

// Mapa de sombras lejano: se hornea una sola vez con todo lo estático del circuito.
export function bakeFar(renderer, scene, box, size, roots) {
  const old = U.uFar.value; if (old) old.dispose?.(); U.uFarOn.value = 0;
  const rt = new THREE.WebGLRenderTarget(size, size, { depthBuffer: true, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter }); rt.depthTexture = new THREE.DepthTexture(size, size, THREE.FloatType);
  const c = box.getCenter(new THREE.Vector3()), s = box.getSize(new THREE.Vector3()), R = Math.hypot(s.x, s.z) / 2, d = U.uSunDir.value;
  const cam = new THREE.OrthographicCamera(-1, 1, 1, -1, 1, 4 * R); cam.position.copy(c).addScaledVector(d, 2 * R); cam.lookAt(c); cam.updateMatrixWorld(); const inv = cam.matrixWorldInverse; let x0 = 1e9, x1 = -1e9, y0 = 1e9, y1 = -1e9; const v = new THREE.Vector3();
  for (let i = 0; i < 8; i++) { v.set(i & 1 ? box.max.x : box.min.x, i & 2 ? box.max.y : box.min.y, i & 4 ? box.max.z : box.min.z).applyMatrix4(inv); x0 = Math.min(x0, v.x); x1 = Math.max(x1, v.x); y0 = Math.min(y0, v.y); y1 = Math.max(y1, v.y); }
  Object.assign(cam, { left: x0, right: x1, top: y1, bottom: y0 }); cam.updateProjectionMatrix();
  const vis = [], swap = [], dm = new THREE.MeshBasicMaterial({ side: THREE.DoubleSide, colorWrite: false }); scene.traverse(o => { if (o.isMesh || o.isPoints || o.isLine || o.isSprite) { const ok = roots.some(r => { let p = o; while (p) { if (p === r) return true; p = p.parent; } return false; }) && o.castShadow && o.isMesh; if (!ok) { vis.push([o, o.visible]); o.visible = false; } else { swap.push([o, o.material, o.frustumCulled]); o.material = o.customDepthMaterial || dm; o.frustumCulled = false; } } });
  const env = scene.environment, sh = renderer.shadowMap.autoUpdate; renderer.shadowMap.autoUpdate = false; scene.environment = null; renderer.setRenderTarget(rt); renderer.clear(); renderer.render(scene, cam); renderer.setRenderTarget(null); scene.environment = env; renderer.shadowMap.autoUpdate = sh; for (const [o, m] of vis) o.visible = m; for (const [o, m, f] of swap) { o.material = m; o.frustumCulled = f; }
  U.uFar.value = rt.depthTexture; U.uFarM.value.set(0.5, 0, 0, 0.5, 0, 0.5, 0, 0.5, 0, 0, 0.5, 0.5, 0, 0, 0, 1).multiply(cam.projectionMatrix).multiply(cam.matrixWorldInverse); U.uFarOn.value = 1;
}

// ------------------------------------------------------------------ posproceso
const VS = 'varying vec2 vUv; void main(){ vUv = position.xy * 0.5 + 0.5; gl_Position = vec4( position.xy, 0.0, 1.0 ); }';
const DEPTH = /* glsl */`uniform sampler2D tDepth; uniform mat4 uInvP, uP; uniform vec2 uRes;
vec3 vpos( vec2 uv ) { float z = texture2D( tDepth, uv ).r; vec4 p = uInvP * vec4( vec3( uv, z ) * 2.0 - 1.0, 1.0 ); return p.xyz / p.w; }
float ign( vec2 p ) { return fract( 52.9829189 * fract( dot( p, vec2( 0.06711056, 0.00583715 ) ) ) ); }
`;
export class Post {
  constructor(renderer) {
    this.r = renderer; this.cam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1); this.quad = new THREE.Mesh(new THREE.BufferGeometry().setAttribute('position', new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]), 3))); this.quad.frustumCulled = false; this.sc = new THREE.Scene(); this.sc.add(this.quad); this.rts = [];
    const m = (fs, u, defines = {}) => new THREE.ShaderMaterial({ vertexShader: VS, fragmentShader: 'varying vec2 vUv;\n' + fs, uniforms: u, defines, depthTest: false, depthWrite: false, blending: THREE.NoBlending }); const v = x => ({ value: x });
    this.sh = { tDepth: v(null), uInvP: v(new THREE.Matrix4()), uP: v(new THREE.Matrix4()), uRes: v(new THREE.Vector2()) };
    this.ao = m(DEPTH + /* glsl */`void main(){ vec3 p = vpos( vUv ); if ( -p.z > 140.0 ) { gl_FragColor = vec4( 1.0 ); return; }
      vec2 px = 1.0 / uRes; vec3 a = vpos( vUv + vec2( px.x, 0. ) ) - p, b = p - vpos( vUv - vec2( px.x, 0. ) ), c = vpos( vUv + vec2( 0., px.y ) ) - p, d = p - vpos( vUv - vec2( 0., px.y ) );
      vec3 n = normalize( cross( abs( a.z ) < abs( b.z ) ? a : b, abs( c.z ) < abs( d.z ) ? c : d ) ); float r0 = clamp( 0.55 * uP[ 1 ][ 1 ] / -p.z * 0.5, 0.004, 0.16 ), rot = ign( gl_FragCoord.xy ) * 6.2832, o = 0.0;
      for ( int i = 0; i < 12; i++ ) { float t = ( float( i ) + 0.5 ) / 12.0, an = t * 15.0 + rot; vec3 q = vpos( vUv + vec2( cos( an ), sin( an ) * uRes.x / uRes.y ) * r0 * t ) - p; float l = length( q ); o += max( 0.0, dot( n, q ) / ( l + 1e-4 ) - 0.09 ) * smoothstep( 1.5, 0.2, l ); }
      gl_FragColor = vec4( clamp( 1.0 - o / 12.0 * 2.3, 0.0, 1.0 ) ); }`, this.sh);
    this.resolve = m(DEPTH + /* glsl */`uniform sampler2D tHdr, tAo, tBlur, uNoise; uniform float uAo, uTime, uRain; uniform mat4 uInvV, uV; uniform vec2 uAoRes;
      void main(){ vec4 h = texture2D( tHdr, vUv ); vec3 c = min( h.rgb, vec3( 220.0 ) );
      if ( uAo > 0.0 ) { vec2 t = 1.0 / uAoRes; float a = 0.0; for ( int x = -1; x <= 1; x++ ) for ( int y = -1; y <= 1; y++ ) a += texture2D( tAo, vUv + vec2( x, y ) * t * 1.2 ).r; a /= 9.0; float lum = dot( c, vec3( 0.3, 0.6, 0.1 ) ); c *= mix( a, 1.0, clamp( lum * 0.35, 0.0, 0.75 ) ); }
      #if SSR > 0
      float m = 1.0 - h.a; if ( m > 0.02 ) {
        vec3 p = vpos( vUv ), wp = ( uInvV * vec4( p, 1.0 ) ).xyz; vec2 px = 2.0 / uRes; vec3 n = normalize( cross( vpos( vUv + vec2( px.x, 0. ) ) - p, vpos( vUv + vec2( 0., px.y ) ) - p ) ); vec3 up = ( uV * vec4( 0., 1., 0., 0. ) ).xyz; if ( dot( n, up ) < 0.93 ) n = up;
        vec3 rp = texture2D( uNoise, wp.xz * 0.35 + uTime * 0.13 ).rgb + texture2D( uNoise, wp.zx * 0.83 - uTime * 0.21 ).gbr - 1.0; float dist = -p.z, rk = ( 0.012 + 0.035 * uRain ) / ( 1.0 + dist * 0.03 );
        n = normalize( n + ( uV * vec4( rp.x * rk, 0., rp.y * rk, 0. ) ).xyz ); vec3 v = normalize( p ), r = reflect( v, n ); float fr = 0.045 + 0.955 * pow( 1.0 - max( dot( -v, n ), 0.0 ), 4.2 );
        float t = 0.0, st = 0.12 + dist * 0.012, hit = 0.0; t = st * ( 0.4 + ign( gl_FragCoord.xy ) ); vec2 hu = vUv; float pt = 0.0;
        for ( int i = 0; i < STEPS; i++ ) { vec3 q = p + r * t; vec4 k = uP * vec4( q, 1.0 ); if ( k.w <= 0.0 ) break; hu = k.xy / k.w * 0.5 + 0.5; if ( hu.x < 0.0 || hu.x > 1.0 || hu.y > 1.0 || hu.y < 0.0 ) break; float z = vpos( hu ).z, dz = z - q.z;
          if ( dz > 0.0 && dz < st * 2.5 + 0.35 ) { float a = pt, b = t; for ( int j = 0; j < 5; j++ ) { float mt = 0.5 * ( a + b ); vec3 q2 = p + r * mt; vec4 k2 = uP * vec4( q2, 1.0 ); hu = k2.xy / k2.w * 0.5 + 0.5; if ( vpos( hu ).z > q2.z ) b = mt; else a = mt; } hit = 1.0; break; } pt = t; st *= 1.17; t += st; }
        if ( hit > 0.0 ) { vec2 e = smoothstep( vec2( 0.0 ), vec2( 0.12 ), hu ) * smoothstep( vec2( 0.0 ), vec2( 0.12 ), 1.0 - hu ); float s = 1.2 / uRes.y * ( 1.0 + t * 0.5 ); vec3 rc = vec3( 0.0 ); for ( int j = -2; j <= 2; j++ ) rc += min( texture2D( tHdr, hu + vec2( 0.0, float( j ) * s ) ).rgb, vec3( 14.0 ) ); c = mix( c, rc / 5.0, clamp( fr * m * 1.15, 0.0, 0.92 ) * e.x * e.y ); }
      }
      #endif
      gl_FragColor = vec4( c, 1.0 ); }`, { ...this.sh, tHdr: v(null), tAo: v(null), uAo: v(0), uNoise: U.uNoise, uTime: U.uTime, uRain: U.uRain, uInvV: v(new THREE.Matrix4()), uV: v(new THREE.Matrix4()), uAoRes: v(new THREE.Vector2()) }, { SSR: 0, STEPS: 26 });
    this.down = m(/* glsl */`uniform sampler2D tSrc; uniform vec2 uT; uniform float uFirst; vec3 s( vec2 o ) { vec3 c = texture2D( tSrc, vUv + o * uT ).rgb; if ( uFirst > 0.5 ) { float l = max( c.r, max( c.g, c.b ) ); c *= smoothstep( 0.9, 3.2, l ); c /= 1.0 + l * 0.05; } return c; }
      void main(){ vec3 a = s( vec2( 0. ) ) * 0.125 + ( s( vec2( -2., -2. ) ) + s( vec2( 2., -2. ) ) + s( vec2( -2., 2. ) ) + s( vec2( 2., 2. ) ) ) * 0.03125 + ( s( vec2( 0., 2. ) ) + s( vec2( 0., -2. ) ) + s( vec2( 2., 0. ) ) + s( vec2( -2., 0. ) ) ) * 0.0625 + ( s( vec2( -1., -1. ) ) + s( vec2( 1., -1. ) ) + s( vec2( -1., 1. ) ) + s( vec2( 1., 1. ) ) ) * 0.125; gl_FragColor = vec4( max( a, 0.0 ), 1.0 ); }`, { tSrc: v(null), uT: v(new THREE.Vector2()), uFirst: v(0) });
    this.up = m(/* glsl */`uniform sampler2D tSrc; uniform vec2 uT; void main(){ vec3 c = texture2D( tSrc, vUv ).rgb * 0.25; c += ( texture2D( tSrc, vUv + vec2( uT.x, 0. ) ).rgb + texture2D( tSrc, vUv - vec2( uT.x, 0. ) ).rgb + texture2D( tSrc, vUv + vec2( 0., uT.y ) ).rgb + texture2D( tSrc, vUv - vec2( 0., uT.y ) ).rgb ) * 0.125; c += ( texture2D( tSrc, vUv + uT ).rgb + texture2D( tSrc, vUv - uT ).rgb + texture2D( tSrc, vUv + uT * vec2( 1., -1. ) ).rgb + texture2D( tSrc, vUv + uT * vec2( -1., 1. ) ).rgb ) * 0.0625; gl_FragColor = vec4( c * 0.82, 1.0 ); }`, { tSrc: v(null), uT: v(new THREE.Vector2()) }); this.up.blending = THREE.AdditiveBlending; this.up.transparent = true;
    this.final = m(DEPTH + /* glsl */`uniform sampler2D tCol, tBloom, uNoise; uniform mat4 uInvV, uPrevVP; uniform vec4 uCars[ 6 ]; uniform vec4 uVel[ 6 ]; uniform float uTime, uExp, uBlur, uDrops, uVig, uSpeed, uFade, uSat, uFlash, uSharp; uniform vec3 uSunUv, uSunC, uTint;
      vec3 aces( vec3 x ) { x = mat3( 0.59719, 0.076, 0.0284, 0.35458, 0.90834, 0.13383, 0.04823, 0.01566, 0.83777 ) * x; vec3 a = x * ( x + 0.0245786 ) - 0.000090537, b = x * ( 0.983729 * x + 0.4329510 ) + 0.238081; return clamp( mat3( 1.60475, -0.10208, -0.00327, -0.53108, 1.10813, -0.07276, -0.07367, -0.00605, 1.07602 ) * ( a / b ), 0.0, 1.0 ); }
      vec2 drops( vec2 uv ) { vec2 o = vec2( 0.0 ); float asp = uRes.x / uRes.y; for ( int k = 0; k < 2; k++ ) { float s = k == 0 ? 9.0 : 19.0; vec2 g = uv * vec2( asp, 1.0 ) * s; g.x += float( k ) * 3.3; float sl = k == 0 ? uTime * ( 0.25 + uSpeed * 0.6 ) : 0.0; g.y += sl; vec2 id = floor( g ), f = fract( g ) - 0.5; vec4 h = texture2D( uNoise, ( id + 0.5 ) / 256.0 * 7.0 ); float life = fract( h.b * 7.0 + uTime * ( 0.12 + 0.2 * h.r ) ); vec2 c = ( h.rg - 0.5 ) * 0.7; vec2 d = f - c; d.y *= 0.8; float r = 0.10 + 0.22 * h.a, m = smoothstep( r, r * 0.35, length( d ) ) * step( 1.0 - uDrops * 0.75, h.b ) * smoothstep( 1.0, 0.6, life ); o += d * m * ( k == 0 ? 0.42 : 0.25 ); } return o; }
      void main(){ vec2 uv = vUv, dr = vec2( 0.0 ); if ( uDrops > 0.01 ) { dr = drops( uv ); uv = clamp( uv - dr, 0.001, 0.999 ); }
      vec3 c; float z = texture2D( tDepth, uv ).r;
      #if BLUR > 0
      vec4 vp = uInvP * vec4( vec3( uv, z ) * 2.0 - 1.0, 1.0 ); vec3 w = ( uInvV * vec4( vp.xyz / vp.w, 1.0 ) ).xyz; vec3 pw = w;
      for ( int i = 0; i < 6; i++ ) { vec4 k = uCars[ i ]; vec3 q = w - k.xyz; float s = uVel[ i ].w, cs = sin( s ), cc = cos( s ); vec2 l = vec2( cc * q.x - cs * q.z, cs * q.x + cc * q.z ); if ( k.w > 0.5 && abs( l.x ) < 1.12 && l.y < 3.2 && l.y > -2.8 && q.y > 0.035 && q.y < 1.3 ) { pw = w - uVel[ i ].xyz; break; } }
      vec4 a = uPrevVP * vec4( pw, 1.0 ); vec2 vl = ( uv - ( a.xy / a.w * 0.5 + 0.5 ) ) * uBlur; float L = length( vl ); vl *= min( 1.0, 0.045 / max( L, 1e-5 ) ); if ( z >= 1.0 ) vl *= 0.4;
      float j = ign( gl_FragCoord.xy + fract( uTime ) * 60.0 ) - 0.5; c = vec3( 0.0 ); for ( int i = 0; i < BLUR; i++ ) { float t = ( float( i ) + 0.5 + j ) / float( BLUR ) - 0.5; c += texture2D( tCol, uv + vl * t ).rgb; } c /= float( BLUR );
      #else
      // Sin desenfoque: enfoque suave limitado por los vecinos, para que no aparezcan halos
      { vec2 t = 1.0 / uRes; c = texture2D( tCol, uv ).rgb; vec3 a = texture2D( tCol, uv + vec2( t.x, 0. ) ).rgb, b = texture2D( tCol, uv - vec2( t.x, 0. ) ).rgb, d = texture2D( tCol, uv + vec2( 0., t.y ) ).rgb, e = texture2D( tCol, uv - vec2( 0., t.y ) ).rgb;
        vec3 lo = min( c, min( min( a, b ), min( d, e ) ) ), hi = max( c, max( max( a, b ), max( d, e ) ) ); c = clamp( c + ( c - ( a + b + d + e ) * 0.25 ) * uSharp, lo * 0.88, hi * 1.12 ); }
      #endif
      vec2 q = vUv - 0.5; float r2 = dot( q, q );
      #if BLUR > 0
      float ca = r2 * ( 0.0045 + uSpeed * 0.004 ); c.r = mix( c.r, texture2D( tCol, uv + q * ca ).r, 0.75 ); c.b = mix( c.b, texture2D( tCol, uv - q * ca ).b, 0.75 );
      #endif
      vec3 bl = texture2D( tBloom, uv ).rgb; c += bl * 0.20;
      if ( uSunUv.z > 0.0 ) { vec2 sp = uSunUv.xy; float vis = 0.0; for ( int i = 0; i < 6; i++ ) vis += step( 0.99999, texture2D( tDepth, sp + vec2( cos( float( i ) ), sin( float( i ) ) ) * 0.006 ).r ); vis *= uSunUv.z / 6.0;
        #ifdef RAYS
        vec2 dl = ( sp - vUv ) / 22.0; vec2 pp = vUv + dl * ign( gl_FragCoord.xy ); float g = 0.0; for ( int i = 0; i < 22; i++ ) { g += step( 0.99999, texture2D( tDepth, clamp( pp, 0.0, 1.0 ) ).r ) * ( 1.0 - float( i ) / 26.0 ); pp += dl; } c += uSunC * g / 22.0 * 0.075 * uSunUv.z * exp( -length( ( vUv - sp ) * vec2( uRes.x / uRes.y, 1. ) ) * 2.6 );
        #endif
        vec2 ax = ( vec2( 0.5 ) - sp ); vec3 fl = vec3( 0.0 ); for ( int i = 1; i < 6; i++ ) { float k = float( i ) * 0.43; vec2 g = sp + ax * k; float rr = 0.02 + 0.022 * fract( k * 5.3 ), dd = length( ( vUv - g ) * vec2( uRes.x / uRes.y, 1.0 ) ); fl += smoothstep( rr, rr * 0.75, dd ) * ( 0.4 + 0.6 * smoothstep( rr * 0.3, rr, dd ) ) * vec3( 0.5 + 0.5 * sin( k * 7.0 ), 0.5 + 0.4 * sin( k * 5.0 + 1.0 ), 0.6 ); } c += fl * uSunC * 0.006 * vis; }
      c *= uExp * uTint; c *= 1.0 - uVig * smoothstep( 0.12, 0.62, r2 ); c = aces( c ); float lu = dot( c, vec3( 0.2126, 0.7152, 0.0722 ) ); c = mix( vec3( lu ), c, uSat ); c = mix( c, c * c * ( 3.0 - 2.0 * c ), 0.22 ); c = pow( c, vec3( 1.0 / 2.2 ) );
      c += ( ign( gl_FragCoord.xy + fract( uTime * 7.0 ) * 97.0 ) - 0.5 ) * 0.022; c = mix( c, vec3( 1.0, 0.96, 0.9 ), uFlash ); gl_FragColor = vec4( c * uFade, 1.0 ); }`,
    { ...this.sh, tCol: v(null), tBloom: v(null), uNoise: U.uNoise, uInvV: this.resolve.uniforms.uInvV, uPrevVP: v(new THREE.Matrix4()), uCars: v(Array.from({ length: 6 }, () => new THREE.Vector4())), uVel: v(Array.from({ length: 6 }, () => new THREE.Vector4())), uTime: U.uTime, uExp: v(1), uBlur: v(0.5), uDrops: v(0), uVig: v(0.55), uSpeed: v(0), uFade: v(1), uSat: v(1.2), uFlash: v(0), uSharp: v(0.3), uSunUv: v(new THREE.Vector3()), uSunC: v(new THREE.Vector3()), uTint: v(new THREE.Vector3(1, 1, 1)) }, { BLUR: 0 });
    this.f = this.final.uniforms;
  }
  // eco: 0 completo · 1 sin oclusión ni rayos y reflejos más baratos · 2 además sin reflejos de pantalla y con menos suavizado de bordes
  configure(base, eco = 0, blur = 0) {
    const q = { ...base, blur: blur ? base.blur : 0 }; if (eco > 0) { q.ao = q.rays = 0; q.ssr = Math.min(q.ssr, 1); } if (eco > 1) { q.ssr = 0; q.msaa = Math.min(q.msaa, 2); }
    const was = this.q; if (was && ['ao', 'rays', 'ssr', 'msaa', 'blur'].every(k => was[k] === q[k])) { this.q = q; return; }
    this.q = q; this.resolve.defines.SSR = q.ssr; this.resolve.defines.STEPS = q.ssr > 1 ? 44 : 26; this.final.defines.BLUR = q.blur; if (q.rays) this.final.defines.RAYS = ''; else delete this.final.defines.RAYS; this.resolve.needsUpdate = this.final.needsUpdate = true; if (!was || was.msaa !== q.msaa) this.w = 0; }
  size(w, h) {
    if (w === this.w && h === this.h) return; this.w = w; this.h = h; for (const r of this.rts) { r.depthTexture?.dispose(); r.dispose(); } this.rts = [];
    const mk = (a, b, o = {}) => { const r = new THREE.WebGLRenderTarget(Math.max(1, a | 0), Math.max(1, b | 0), { type: THREE.HalfFloatType, depthBuffer: false, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, ...o }); this.rts.push(r); return r; };
    this.hdr = mk(w, h, { depthBuffer: true, samples: this.q.msaa }); this.hdr.depthTexture = new THREE.DepthTexture(w, h, THREE.FloatType); this.hdr.depthTexture.minFilter = this.hdr.depthTexture.magFilter = THREE.NearestFilter;
    this.col = mk(w, h); this.aoRt = mk(w / 2, h / 2, { type: THREE.UnsignedByteType }); this.bl = []; let a = w / 2, b = h / 2; for (let i = 0; i < 6 && b > 6; i++) { this.bl.push(mk(a, b)); a /= 2; b /= 2; }
  }
  pass(mat, rt) { this.quad.material = mat; this.r.setRenderTarget(rt); this.r.render(this.sc, this.cam); }
  render(scene, cam, dt) {
    const r = this.r, q = this.q, s = this.sh, R = this.resolve.uniforms, F = this.f; r.setRenderTarget(this.hdr); r.clear(); r.render(scene, cam);
    s.tDepth.value = this.hdr.depthTexture; s.uP.value.copy(cam.projectionMatrix); s.uInvP.value.copy(cam.projectionMatrixInverse); s.uRes.value.set(this.w, this.h); R.uV.value.copy(cam.matrixWorldInverse); R.uInvV.value.copy(cam.matrixWorld);
    const sa = r.shadowMap.autoUpdate; r.shadowMap.autoUpdate = false;
    if (q.ao) { this.pass(this.ao, this.aoRt); R.tAo.value = this.aoRt.texture; R.uAoRes.value.set(this.aoRt.width, this.aoRt.height); } R.uAo.value = q.ao; R.tHdr.value = this.hdr.texture; this.pass(this.resolve, this.col);
    const D = this.down.uniforms, P = this.up.uniforms; let src = this.col; this.bl.forEach((b, i) => { D.tSrc.value = src.texture; D.uT.value.set(1 / src.width, 1 / src.height); D.uFirst.value = i ? 0 : 1; this.pass(this.down, b); src = b; });
    r.autoClear = false; for (let i = this.bl.length - 1; i > 0; i--) { P.tSrc.value = this.bl[i].texture; P.uT.value.set(1 / this.bl[i].width, 1 / this.bl[i].height); this.pass(this.up, this.bl[i - 1]); } r.autoClear = true;
    F.tCol.value = this.col.texture; F.tBloom.value = this.bl[0].texture; const vp = this._vp || (this._vp = new THREE.Matrix4()); vp.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse); if (!this.has || this.cut) { F.uPrevVP.value.copy(vp); this.has = true; this.cut = false; }
    const sv = (this._s || (this._s = new THREE.Vector3())).copy(U.uSunDir.value).multiplyScalar(4000).add(cam.position).applyMatrix4(vp), fw = cam.getWorldDirection(this._d || (this._d = new THREE.Vector3())).dot(U.uSunDir.value); const m = Math.max(Math.abs(sv.x), Math.abs(sv.y)); F.uSunUv.value.set(sv.x * 0.5 + 0.5, sv.y * 0.5 + 0.5, fw > 0.05 && !U.uNight.value ? clamp((1.35 - m) / 0.5) * clamp(1.4 - U.uCloud.value * 1.4) : 0); F.uSunC.value.set(U.uSunCol.value.r, U.uSunCol.value.g, U.uSunCol.value.b);
    F.uBlur.value = damp(F.uBlur.value, clamp(0.0085 / Math.max(dt, 0.004), 0.12, 0.75), 6, dt); this.pass(this.final, null); F.uPrevVP.value.copy(vp); r.shadowMap.autoUpdate = sa;
  }
}
