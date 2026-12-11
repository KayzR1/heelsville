import type * as THREE from 'three';
import type { Input } from '../game/input';

/** A way of moving around (walking, flying as the ram). The Game runs exactly one at a time. */
export interface Mode {
  readonly name: string;
  enter(from: { position: THREE.Vector3; yaw: number }): void;
  exit(): void;
  /** fixed-step simulation */
  update(dt: number, input: Input): void;
  /** where the camera should look */
  readonly focus: THREE.Vector3;
  readonly position: THREE.Vector3;
  readonly yaw: number;
}
