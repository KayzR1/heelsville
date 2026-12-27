import * as THREE from 'three';
import { PALETTE } from '../game/config';

/**
 * Exponential height fog for every built-in material: density thins out with
 * altitude (haze pools in the valleys, the hilltops read clear), light toward
 * the sun picks up a warm inscatter glow, and the far edge always fades out
 * completely so the map never ends in a hard line.
 *
 * Patches THREE.ShaderChunk, so call before any material compiles.
 * scene.fog must be a FogExp2: its density is the haze at the reference height.
 */
export function installHeightFog(opts: { baseHeight: number; falloff: number; farFade: number }) {
  const sun = new THREE.Vector3(...PALETTE.sunDir).normalize();
  const sc = new THREE.Color('#ffc98a');
  const f = (n: number) => n.toFixed(5);
  THREE.ShaderChunk.fog_pars_vertex = /* glsl */ `
#ifdef USE_FOG
  varying float vFogDepth;
  varying vec3 vFogWorld;
#endif`;
  THREE.ShaderChunk.fog_vertex = /* glsl */ `
#ifdef USE_FOG
  vFogDepth = - mvPosition.z;
  {
    vec4 fogW = vec4(transformed, 1.0);
    #ifdef USE_INSTANCING
      fogW = instanceMatrix * fogW;
    #endif
    vFogWorld = (modelMatrix * fogW).xyz;
  }
#endif`;
  THREE.ShaderChunk.fog_pars_fragment = /* glsl */ `
#ifdef USE_FOG
  uniform vec3 fogColor;
  varying float vFogDepth;
  varying vec3 vFogWorld;
  #ifdef FOG_EXP2
    uniform float fogDensity;
  #else
    uniform float fogNear;
    uniform float fogFar;
  #endif
#endif`;
  THREE.ShaderChunk.fog_fragment = /* glsl */ `
#ifdef USE_FOG
  {
    vec3 ray = vFogWorld - cameraPosition;
    float dist = max(length(ray), 1e-3);
    const float K = ${f(opts.falloff)};
    float h0 = max(cameraPosition.y - ${f(opts.baseHeight)}, -40.0);
    float h1 = max(vFogWorld.y - ${f(opts.baseHeight)}, -40.0);
    float dh = h1 - h0;
    // average density along the ray through an exponential atmosphere
    float column = abs(dh) > 0.05 ? (exp(-K * h0) - exp(-K * h1)) / (K * dh) : exp(-K * h0);
    #ifdef FOG_EXP2
      float amount = 1.0 - exp(-fogDensity * dist * column);
    #else
      float amount = smoothstep(fogNear, fogFar, vFogDepth);
    #endif
    amount = max(amount, smoothstep(${f(opts.farFade * 0.55)}, ${f(opts.farFade)}, dist));
    float toSun = max(dot(ray / dist, vec3(${f(sun.x)}, ${f(sun.y)}, ${f(sun.z)})), 0.0);
    vec3 haze = mix(fogColor, vec3(${f(sc.r)}, ${f(sc.g)}, ${f(sc.b)}), pow(toSun, 6.0) * 0.55);
    gl_FragColor.rgb = mix(gl_FragColor.rgb, haze, clamp(amount, 0.0, 1.0));
  }
#endif`;
}
