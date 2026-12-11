import * as THREE from 'three';

/** Accumulates flat-shaded, vertex-colored triangles (+ facade coords) into one BufferGeometry. */
export class GeoBuilder {
  pos: number[] = [];
  nor: number[] = [];
  col: number[] = [];
  wall: number[] = [];
  private n = new THREE.Vector3();
  private e1 = new THREE.Vector3();
  private e2 = new THREE.Vector3();

  /** Flat-shaded triangle with auto normal; `wall` = (u, v, wallHeight, style). */
  tri(a: THREE.Vector3, b: THREE.Vector3, c: THREE.Vector3, color: THREE.Color, w: [number, number, number, number][] | null = null) {
    this.n.crossVectors(this.e1.subVectors(b, a), this.e2.subVectors(c, a)).normalize();
    const vs = [a, b, c];
    for (let i = 0; i < 3; i++) {
      this.pos.push(vs[i].x, vs[i].y, vs[i].z);
      this.nor.push(this.n.x, this.n.y, this.n.z);
      this.col.push(color.r, color.g, color.b);
      const ww = w?.[i] ?? [0, 0, -1, 0];
      this.wall.push(ww[0], ww[1], ww[2], ww[3]);
    }
  }
  quad(a: THREE.Vector3, b: THREE.Vector3, c: THREE.Vector3, d: THREE.Vector3, color: THREE.Color) {
    this.tri(a, b, c, color);
    this.tri(a, c, d, color);
  }
  /** Vertical wall strip from (ax,az) to (bx,bz), y0..y1, outward = right of travel. */
  wallQuad(ax: number, az: number, bx: number, bz: number, y0: number, y1: number, u: number, len: number, wallBottom: number, wallH: number, style: number, color: THREE.Color) {
    const nx = (bz - az) / len, nz = -(bx - ax) / len;
    const quad: [number, number, number, number][] = [[ax, y0, az, u], [ax, y1, az, u], [bx, y1, bz, u + len], [ax, y0, az, u], [bx, y1, bz, u + len], [bx, y0, bz, u + len]];
    for (const [x, y, z, uu] of quad) {
      this.pos.push(x, y, z);
      this.nor.push(nx, 0, nz);
      this.col.push(color.r, color.g, color.b);
      this.wall.push(uu, y - wallBottom, wallH, style);
    }
  }
  /**
   * Append any Three.js geometry (transformed by `m`) in one flat color.
   * `wall` optionally gives facade coordinates for the window shader: the
   * geometry's local x/y become wall u/v (useful for flat facade boxes).
   */
  add(geo: THREE.BufferGeometry, m: THREE.Matrix4 | null, color: THREE.Color | string, flatShade = true) {
    const g = (geo.index ? geo.toNonIndexed() : geo.clone());
    if (m) g.applyMatrix4(m);
    if (flatShade) { g.deleteAttribute('normal'); g.computeVertexNormals(); }
    const c = typeof color === 'string' ? new THREE.Color(color) : color;
    const p = g.getAttribute('position'), n = g.getAttribute('normal');
    for (let i = 0; i < p.count; i++) {
      this.pos.push(p.getX(i), p.getY(i), p.getZ(i));
      this.nor.push(n.getX(i), n.getY(i), n.getZ(i));
      this.col.push(c.r, c.g, c.b);
      this.wall.push(0, 0, -1, 0);
    }
    g.dispose();
  }
  get vertexCount() { return this.pos.length / 3; }
  geometry(): THREE.BufferGeometry {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.nor, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.col, 3));
    g.setAttribute('wallUv', new THREE.Float32BufferAttribute(this.wall, 4));
    g.computeBoundingSphere();
    g.computeBoundingBox();
    return g;
  }
}

