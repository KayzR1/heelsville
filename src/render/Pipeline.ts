import * as THREE from 'three';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { dbg } from './debugFlags';
import { FullScreenQuad } from 'three/examples/jsm/postprocessing/Pass.js';

export interface PipelineOptions {
  /** full chain: HDR target, ambient occlusion, bloom, grade. Off = direct render (phones). */
  post: boolean;
  /**
   * MSAA samples on the HDR target. Keep 0: on macOS (ANGLE/Metal) the resolved
   * multisample depth comes back too coarse for AO, which then draws horizontal
   * contour lines across flat ground. Edges get FXAA in the composite instead.
   */
  samples: number;
}

/**
 * Frame renderer.
 *
 * High tier: scene -> HDR target (float depth texture, no MSAA: see samples)
 *   -> (only with ?ssao) SSAO from depth, half resolution; contact shading otherwise comes from geometry
 *   -> bloom from pixels far brighter than any lit surface (lamps, sun, fire)
 *   -> composite: FXAA, ACES filmic, vignette, film grain.
 * Low tier: a direct render with ACES; the vignette comes from CSS.
 */
export class Pipeline {
  private readonly sceneRT?: THREE.WebGLRenderTarget;
  private readonly aoRT?: THREE.WebGLRenderTarget;
  private readonly bloom?: UnrealBloomPass;
  private readonly aoQuad?: FullScreenQuad;
  private readonly outQuad?: FullScreenQuad;
  private readonly aoMat?: THREE.ShaderMaterial;
  private readonly outMat?: THREE.ShaderMaterial;
  private w = 1;
  private h = 1;

  constructor(private readonly renderer: THREE.WebGLRenderer, private readonly scene: THREE.Scene, private readonly camera: THREE.PerspectiveCamera, readonly opts: PipelineOptions) {
    if (!opts.post) return;
    const size = renderer.getDrawingBufferSize(new THREE.Vector2());
    const depth = new THREE.DepthTexture(size.x, size.y, THREE.FloatType);
    this.sceneRT = new THREE.WebGLRenderTarget(size.x, size.y, { type: THREE.HalfFloatType, samples: opts.samples, depthTexture: depth });
    this.aoRT = new THREE.WebGLRenderTarget(size.x >> 1, size.y >> 1, { type: THREE.UnsignedByteType, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, depthBuffer: false });
    // bloom only from pixels far above anything sunlit (~2.5 linear): lamp glass, the sun disc, flames, fireworks
    this.bloom = new UnrealBloomPass(new THREE.Vector2(size.x, size.y), 0.55, 0.55, 3.2);
    this.aoMat = new THREE.ShaderMaterial({
      uniforms: {
        tDepth: { value: depth },
        uDepthPx: { value: new THREE.Vector2() },
        uProj: { value: new THREE.Matrix4() },
        uInvProj: { value: new THREE.Matrix4() },
        uTexel: { value: new THREE.Vector2() },
        uRadius: { value: 1.4 },
      },
      vertexShader: FS_VERT,
      fragmentShader: AO_FRAG,
      depthTest: false, depthWrite: false,
    });
    this.outMat = new THREE.ShaderMaterial({
      uniforms: {
        tScene: { value: this.sceneRT.texture },
        tAO: { value: this.aoRT.texture },
        tDepth: { value: depth },
        uDepthPx: { value: new THREE.Vector2() },
        uTexel: { value: new THREE.Vector2() },
        uPx: { value: new THREE.Vector2() },
        uTime: { value: 0 },
        uNear: { value: camera.near },
        uFar: { value: camera.far },
        uDebug: { value: /[?&]aoview\b/.test(location.search) ? 1 : 0 },
      },
      vertexShader: FS_VERT,
      fragmentShader: OUT_FRAG,
      depthTest: false, depthWrite: false,
    });
    this.aoQuad = new FullScreenQuad(this.aoMat);
    this.outQuad = new FullScreenQuad(this.outMat);
    this.setSize(innerWidth, innerHeight);
  }

  setSize(w: number, h: number) {
    this.w = w; this.h = h;
    if (!this.sceneRT) return;
    const pr = this.renderer.getPixelRatio();
    const W = Math.floor(w * pr), H = Math.floor(h * pr);
    this.sceneRT.setSize(W, H);
    this.aoRT!.setSize(W >> 1, H >> 1);
    this.bloom!.setSize(W, H);
    this.aoMat!.uniforms.uTexel.value.set(1 / (W >> 1), 1 / (H >> 1));
    this.outMat!.uniforms.uTexel.value.set(1 / (W >> 1), 1 / (H >> 1));
    this.outMat!.uniforms.uPx.value.set(1 / W, 1 / H);
    this.aoMat!.uniforms.uDepthPx.value.set(W, H);
    this.outMat!.uniforms.uDepthPx.value.set(W, H);
  }

  render(time: number) {
    const r = this.renderer;
    if (!this.sceneRT) {
      r.setRenderTarget(null);
      r.render(this.scene, this.camera);
      return;
    }
    r.setRenderTarget(this.sceneRT);
    r.render(this.scene, this.camera);

    const cam = this.camera;
    const u = this.aoMat!.uniforms;
    u.uProj.value.copy(cam.projectionMatrix);
    u.uInvProj.value.copy(cam.projectionMatrixInverse);
    if (SSAO) {
      r.setRenderTarget(this.aoRT!);
      this.aoQuad!.render(r);
    }

    // additive bloom straight into the HDR image
    const auto = r.autoClear;
    r.autoClear = false;
    this.bloom!.render(r, null as unknown as THREE.WebGLRenderTarget, this.sceneRT, 0, false);
    r.autoClear = auto;

    const o = this.outMat!.uniforms;
    o.uTime.value = time;
    o.uNear.value = cam.near;
    o.uFar.value = cam.far;
    r.setRenderTarget(null);
    this.outQuad!.render(r);
  }

  get size() { return { w: this.w, h: this.h }; }
}

const FS_VERT = /* glsl */ `
  varying vec2 vUv;
  void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }`;

/**
 * Scalable ambient obscurance (McGuire et al.) from the depth buffer alone:
 * view-space positions are rebuilt from depth, normals from neighboring depths.
 */
/**
 * Screen-space AO is off unless ?ssao: on Apple GPUs it drew horizontal
 * streaks across the ground that no fix to depth reading removed. Contact
 * shading now comes from geometry instead (render/surface.ts: walls and props
 * darken near the ground height field; the ground painter shades under trees;
 * fx/ContactShadow under the player).
 */
const SSAO = /[?&]ssao\b/.test(location.search) && !dbg.noao;
const DQ = Number(new URLSearchParams(location.search).get('depthq') || 0);
/** depth read; ?depthq=N simulates an N-bit depth buffer (to reproduce coarse-depth GPUs) */
const READ_DEPTH = /* glsl */ `
  uniform vec2 uDepthPx;
  // snap to a depth texel center: the half-res AO lands exactly on texel corners,
  // and which neighbor a nearest-filtered read picks there differs by GPU and
  // flips row by row on some (the horizontal streaks seen on Macs)
  vec2 snapUv(vec2 uv) { return (floor(uv * uDepthPx) + 0.5) / uDepthPx; }
  float readDepth(sampler2D t, vec2 uv) {
    float d = texture2D(t, snapUv(uv)).x;
    ${DQ ? `d = floor(d * ${(2 ** DQ).toFixed(1)} + 0.5) / ${(2 ** DQ).toFixed(1)};` : ''}
    return d;
  }`;

const AO_FRAG = /* glsl */ `
  uniform sampler2D tDepth;
  uniform mat4 uProj;
  uniform mat4 uInvProj;
  uniform vec2 uTexel;
  uniform float uRadius;
  varying vec2 vUv;
  ${READ_DEPTH}

  vec3 viewPos(vec2 uv) {
    uv = snapUv(uv); // unproject the texel the depth came from
    float d = readDepth(tDepth, uv);
    vec4 p = uInvProj * vec4(vec3(uv, d) * 2.0 - 1.0, 1.0);
    return p.xyz / p.w;
  }
  void main() {
    float d0 = readDepth(tDepth, vUv);
    if (d0 >= 0.99999) { gl_FragColor = vec4(1.0); return; }
    vec3 P = viewPos(vUv);
    // normal from the smaller of the two neighbor differences on each axis (keeps silhouettes clean)
    vec3 px1 = viewPos(vUv + vec2(uTexel.x, 0.0)) - P, px0 = P - viewPos(vUv - vec2(uTexel.x, 0.0));
    vec3 py1 = viewPos(vUv + vec2(0.0, uTexel.y)) - P, py0 = P - viewPos(vUv - vec2(0.0, uTexel.y));
    vec3 dx = abs(px1.z) < abs(px0.z) ? px1 : px0;
    vec3 dy = abs(py1.z) < abs(py0.z) ? py1 : py0;
    vec3 N = normalize(cross(dx, dy));
    // screen radius of a uRadius-meter sphere at this depth
    float rad = uRadius * uProj[1][1] * 0.5 / -P.z;
    rad = min(rad, 0.12);
    if (rad < uTexel.y * 1.5) { gl_FragColor = vec4(1.0); return; }
    // per-pixel rotation on an exact 4x4 tile: the composite averages each tile
    // whole, so any direction-dependent error cancels instead of striping
    vec2 pix = floor(gl_FragCoord.xy);
    float rot = (mod(pix.x, 4.0) + mod(pix.y, 4.0) * 4.0) * (6.2831853 / 16.0);
    const int N_S = 12;
    float sum = 0.0;
    float xs = uTexel.x / uTexel.y; // y-uv units to x-uv units
    for (int i = 0; i < N_S; i++) {
      float t = (float(i) + 0.5) / float(N_S);
      float a = t * 6.2831853 * 3.0 + rot;
      vec2 off = vec2(cos(a) * xs, sin(a)) * rad * t;
      vec2 suv = vUv + off;
      // off-screen samples would read the clamped edge row (a false wall along the border)
      if (suv.x < 0.0 || suv.y < 0.0 || suv.x > 1.0 || suv.y > 1.0) continue;
      vec3 Q = viewPos(suv);
      vec3 v = Q - P;
      float vv = dot(v, v);
      float vn = dot(v, N);
      float falloff = max(0.0, 1.0 - vv / (uRadius * uRadius * 4.0));
      sum += max(0.0, vn - (0.01 + 0.002 * -P.z + 0.00006 * P.z * P.z)) / (vv + 0.02) * falloff;
    }
    float ao = max(0.0, 1.0 - 2.8 * sum / float(N_S));
    gl_FragColor = vec4(vec3(pow(ao, 1.3)), 1.0);
  }`;

const OUT_FRAG = /* glsl */ `
  uniform sampler2D tScene;
  uniform sampler2D tAO;
  uniform sampler2D tDepth;
  uniform vec2 uTexel;
  uniform vec2 uPx;
  uniform float uTime;
  uniform float uNear;
  uniform float uFar;
  uniform float uDebug;
  varying vec2 vUv;
  ${READ_DEPTH}

  float linDepth(vec2 uv) {
    float d = readDepth(tDepth, uv);
    float z = d * 2.0 - 1.0;
    return (2.0 * uNear * uFar) / (uFar + uNear - z * (uFar - uNear));
  }
  float grain(vec2 p, float t) {
    return fract(sin(dot(p + t, vec2(12.9898, 78.233))) * 43758.5453);
  }
  // FXAA (console-style): smooths geometric edges now that the target has no MSAA
  float fxl(vec3 c) { float l = dot(c, vec3(0.299, 0.587, 0.114)); return l / (1.0 + l); }
  vec3 fxaa(vec2 uv) {
    vec3 cM = texture2D(tScene, uv).rgb;
    float lNW = fxl(texture2D(tScene, uv + vec2(-1.0, -1.0) * uPx).rgb);
    float lNE = fxl(texture2D(tScene, uv + vec2(1.0, -1.0) * uPx).rgb);
    float lSW = fxl(texture2D(tScene, uv + vec2(-1.0, 1.0) * uPx).rgb);
    float lSE = fxl(texture2D(tScene, uv + vec2(1.0, 1.0) * uPx).rgb);
    float lM = fxl(cM);
    float lMin = min(lM, min(min(lNW, lNE), min(lSW, lSE)));
    float lMax = max(lM, max(max(lNW, lNE), max(lSW, lSE)));
    if (lMax - lMin < max(0.03, lMax * 0.12)) return cM;
    vec2 dir = vec2(-((lNW + lNE) - (lSW + lSE)), (lNW + lSW) - (lNE + lSE));
    float red = max((lNW + lNE + lSW + lSE) * 0.03125, 1.0 / 128.0);
    dir = clamp(dir / (min(abs(dir.x), abs(dir.y)) + red), -8.0, 8.0) * uPx;
    vec3 a = 0.5 * (texture2D(tScene, uv - dir * (1.0 / 6.0)).rgb + texture2D(tScene, uv + dir * (1.0 / 6.0)).rgb);
    vec3 b = a * 0.5 + 0.25 * (texture2D(tScene, uv - dir * 0.5).rgb + texture2D(tScene, uv + dir * 0.5).rgb);
    float lB = fxl(b);
    return (lB < lMin || lB > lMax) ? a : b;
  }
  void main() {
    vec3 c = fxaa(vUv);
    // blur the half-res AO over exactly one 4x4 tile of AO texels (texel
    // centers, equal weights) so the rotation pattern cancels completely;
    // only real depth breaks (silhouettes) are left out
    float ao = 1.0;
    ${SSAO ? /* glsl */ `{
    float z0 = linDepth(vUv);
    vec2 base = floor(vUv / uTexel - 1.5) + 0.5;
    ao = 0.0; float wsum = 0.0;
    for (int y = 0; y < 4; y++) for (int x = 0; x < 4; x++) {
      vec2 uv = (base + vec2(x, y)) * uTexel;
      float z = linDepth(uv);
      float w = abs(z - z0) < z0 * 0.12 ? 1.0 : 0.002;
      ao += texture2D(tAO, uv).r * w;
      wsum += w;
    }
    ao = ao / wsum;
    }` : ''}
    c *= mix(1.0, ao, ${SSAO ? '0.85' : '0.0'});
    if (uDebug > 0.5) { gl_FragColor = vec4(vec3(ao), 1.0); return; }

    gl_FragColor = vec4(c, 1.0);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>

    // grade: skylight-cool shadows, sun-warm highlights, a touch less saturation than raw ACES
    {
      float l = dot(gl_FragColor.rgb, vec3(0.2126, 0.7152, 0.0722));
      gl_FragColor.rgb *= mix(vec3(0.95, 0.99, 1.06), vec3(1.04, 1.0, 0.95), smoothstep(0.08, 0.75, l));
      gl_FragColor.rgb = mix(vec3(l), gl_FragColor.rgb, 0.9);
    }

    // light vignette and fine film grain, in display space
    vec2 q = vUv - 0.5;
    float vig = smoothstep(0.95, 0.25, length(q * vec2(1.0, 0.82)));
    gl_FragColor.rgb *= mix(0.78, 1.0, vig);
    float lum = dot(gl_FragColor.rgb, vec3(0.299, 0.587, 0.114));
    float g = grain(gl_FragCoord.xy, fract(uTime * 7.31) * 91.0) - 0.5;
    gl_FragColor.rgb += g * ${dbg.nograin ? '0.0' : '0.035'} * (1.0 - lum * 0.6);
  }`;
