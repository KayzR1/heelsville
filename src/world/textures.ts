import * as THREE from 'three';
import { BRANDING, CAROLINA_BLUE } from '../game/config';

const FONT = `"Avenir Next", "Segoe UI", Roboto, system-ui, sans-serif`;
const SERIF = `Georgia, "Times New Roman", serif`;

function canvas(w: number, h: number) {
  const cv = document.createElement('canvas');
  cv.width = w; cv.height = h;
  return [cv, cv.getContext('2d')!] as const;
}

function finish(cv: HTMLCanvasElement, aniso = 4): THREE.CanvasTexture {
  const t = new THREE.CanvasTexture(cv);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = aniso;
  return t;
}

/** Fit text into a box by shrinking the font. */
function fitText(ctx: CanvasRenderingContext2D, text: string, x: number, y: number, maxW: number, size: number, font: string) {
  let s = size;
  do { ctx.font = `700 ${s}px ${font}`; s -= 2; } while (ctx.measureText(text).width > maxW && s > 10);
  ctx.fillText(text, x, y);
}

/**
 * American football field, 120 yd x 53.3 yd plus a 5 yd border, drawn at
 * 8 px/yd. End zones in Carolina blue; with BRANDING the midfield gets an
 * interlocking "NC" and the end zones "CAROLINA" / "TAR HEELS".
 */
export function footballFieldTexture(aniso: number): THREE.CanvasTexture {
  const PX = 8, border = 5;
  const W = (120 + border * 2) * PX, H = Math.round((53.3 + border * 2) * PX);
  const [cv, ctx] = canvas(W, H);
  const fx = (yd: number) => (yd + border) * PX; // x along the field from back of the west end zone
  const top = border * PX, bot = H - border * PX;
  ctx.fillStyle = '#3f7a3a';
  ctx.fillRect(0, 0, W, H);
  // mowing stripes every 5 yards
  for (let yd = 10; yd < 110; yd += 5) {
    ctx.fillStyle = (yd / 5) % 2 ? '#4f9446' : '#468a3f';
    ctx.fillRect(fx(yd), top, 5 * PX, bot - top);
  }
  // end zones
  ctx.fillStyle = CAROLINA_BLUE;
  ctx.fillRect(fx(0), top, 10 * PX, bot - top);
  ctx.fillRect(fx(110), top, 10 * PX, bot - top);
  // lines
  ctx.strokeStyle = '#fbfbf6';
  ctx.fillStyle = '#fbfbf6';
  ctx.lineWidth = 2;
  ctx.strokeRect(fx(0), top, 120 * PX, bot - top);
  for (let yd = 10; yd <= 110; yd += 5) {
    ctx.beginPath(); ctx.moveTo(fx(yd), top); ctx.lineTo(fx(yd), bot); ctx.stroke();
  }
  // hash marks + numbers
  const hashA = top + (bot - top) * 0.39, hashB = top + (bot - top) * 0.61;
  for (let yd = 11; yd < 110; yd++) {
    if (yd % 5 === 0) continue;
    for (const y of [top + 4, hashA, hashB, bot - 4]) ctx.fillRect(fx(yd) - 1, y - 3, 2, 6);
  }
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  for (let yd = 20; yd <= 100; yd += 10) {
    const n = yd <= 60 ? yd - 10 : 110 - yd;
    ctx.font = `700 ${PX * 2.2}px ${FONT}`;
    ctx.save(); ctx.translate(fx(yd), bot - PX * 9); ctx.fillText(String(n), 0, 0); ctx.restore();
    ctx.save(); ctx.translate(fx(yd), top + PX * 9); ctx.rotate(Math.PI); ctx.fillText(String(n), 0, 0); ctx.restore();
  }
  // end zone lettering (reads from the sideline)
  const ez = (cx: number, text: string, rot: number) => {
    ctx.save();
    ctx.translate(cx, (top + bot) / 2);
    ctx.rotate(rot);
    ctx.fillStyle = '#ffffff';
    ctx.strokeStyle = '#13294b';
    ctx.lineWidth = 3;
    ctx.font = `900 ${PX * 6.2}px ${FONT}`;
    const w = ctx.measureText(text).width;
    const s = Math.min(1, ((bot - top) * 0.9) / w);
    ctx.scale(s, 1);
    ctx.strokeText(text, 0, 0);
    ctx.fillText(text, 0, 0);
    ctx.restore();
  };
  ez(fx(5), BRANDING ? 'CAROLINA' : 'HEELSVILLE', -Math.PI / 2);
  ez(fx(115), BRANDING ? 'TAR HEELS' : 'HEELSVILLE', Math.PI / 2);
  // midfield
  const mx = fx(60), my = (top + bot) / 2;
  if (BRANDING) {
    // interlocking NC
    ctx.save();
    ctx.translate(mx, my);
    ctx.font = `900 ${PX * 13}px ${SERIF}`;
    ctx.lineWidth = 6;
    ctx.strokeStyle = '#ffffff';
    ctx.fillStyle = CAROLINA_BLUE;
    ctx.strokeText('N', -PX * 2.6, 0);
    ctx.fillText('N', -PX * 2.6, 0);
    ctx.strokeText('C', PX * 3.4, PX * 1.2);
    ctx.fillText('C', PX * 3.4, PX * 1.2);
    // the N's right stem passes back over the C
    ctx.beginPath();
    ctx.rect(-PX * 2.6 + PX * 2.2, -PX * 5, PX * 1.6, PX * 4);
    ctx.clip();
    ctx.strokeText('N', -PX * 2.6, 0);
    ctx.fillText('N', -PX * 2.6, 0);
    ctx.restore();
  } else {
    ctx.beginPath();
    ctx.arc(mx, my, PX * 6, 0, Math.PI * 2);
    ctx.fillStyle = CAROLINA_BLUE;
    ctx.fill();
  }
  return finish(cv, aniso);
}

export interface SignAtlas {
  texture: THREE.CanvasTexture;
  /** uv rect [u0, v0, u1, v1] per sign index, and the sign's aspect ratio */
  cells: { uv: [number, number, number, number]; aspect: number }[];
}

const SIGN_BG = ['#1f3b2c', '#13294b', '#5a1f1b', '#2b2b2e', '#3c2a4d', '#1d4c57', '#6b3d14', '#f1e6cf'];

/** Storefront signs: one canvas atlas, 4 columns x N rows of 512x128 cells. */
export function signAtlas(names: string[], aniso: number): SignAtlas {
  const CW = 512, CH = 128, COLS = 4;
  const rows = Math.max(1, Math.ceil(names.length / COLS));
  const H = Math.min(4096, THREE.MathUtils.ceilPowerOfTwo(rows * CH));
  const [cv, ctx] = canvas(CW * COLS, H);
  const cells: SignAtlas['cells'] = [];
  names.forEach((name, i) => {
    const cx = (i % COLS) * CW, cy = Math.floor(i / COLS) * CH;
    if (cy + CH > H) return;
    let h = 0;
    for (let k = 0; k < name.length; k++) h = (h * 31 + name.charCodeAt(k)) >>> 0;
    const bg = SIGN_BG[h % SIGN_BG.length];
    const light = bg === '#f1e6cf';
    ctx.fillStyle = bg;
    ctx.fillRect(cx + 4, cy + 4, CW - 8, CH - 8);
    ctx.strokeStyle = light ? '#7a5a30' : '#d9c79e';
    ctx.lineWidth = 4;
    ctx.strokeRect(cx + 12, cy + 12, CW - 24, CH - 24);
    ctx.fillStyle = light ? '#3a2a14' : '#f6ecd6';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    fitText(ctx, name, cx + CW / 2, cy + CH / 2 + 2, CW - 48, 64, h % 2 ? SERIF : FONT);
    cells.push({ uv: [cx / (CW * COLS), 1 - (cy + CH) / H, (cx + CW) / (CW * COLS), 1 - cy / H], aspect: CW / CH });
  });
  return { texture: finish(cv, aniso), cells };
}

/** Green street-name blade. */
export function streetSignTexture(text: string): THREE.CanvasTexture {
  const [cv, ctx] = canvas(512, 96);
  ctx.fillStyle = '#1e6b3c';
  ctx.fillRect(0, 0, 512, 96);
  ctx.strokeStyle = '#ffffff';
  ctx.lineWidth = 5;
  ctx.strokeRect(6, 6, 500, 84);
  ctx.fillStyle = '#ffffff';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  fitText(ctx, text, 256, 50, 470, 60, FONT);
  return finish(cv);
}

/** Small bronze plaque with two lines of text. */
export function plaqueTexture(title: string, line: string): THREE.CanvasTexture {
  const [cv, ctx] = canvas(256, 160);
  ctx.fillStyle = '#5b4426';
  ctx.fillRect(0, 0, 256, 160);
  ctx.strokeStyle = '#c9a45c';
  ctx.lineWidth = 6;
  ctx.strokeRect(8, 8, 240, 144);
  ctx.fillStyle = '#e8cf8f';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  fitText(ctx, title, 128, 60, 220, 34, SERIF);
  ctx.font = `400 18px ${SERIF}`;
  ctx.fillText(line, 128, 110);
  return finish(cv);
}
