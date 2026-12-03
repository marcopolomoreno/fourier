/**
 * Projeção ortográfica da vista 3D. A caixa dos eixos é centrada na origem, com o maior lado
 * valendo 1 e z para cima; azimute e elevação (graus) dizem de onde se olha. Sem DOM.
 */

export type Vec3 = [number, number, number];

export interface Camera {
  /** Para a direita da tela. */
  right: Vec3;
  /** Para cima na tela. */
  up: Vec3;
  /** Do observador para dentro da cena. */
  forward: Vec3;
}

const RAD = Math.PI / 180;

/**
 * Azimute: giro do observador em torno de z (0 = de frente, olhando no sentido de +y, com x para a
 * direita). Elevação: 0 = na altura do centro, 90 = de cima.
 */
export function camera(azimuth: number, elevation: number): Camera {
  const s = Math.sin(azimuth * RAD), c = Math.cos(azimuth * RAD);
  const se = Math.sin(elevation * RAD), ce = Math.cos(elevation * RAD);
  return { right: [c, s, 0], up: [-s * se, c * se, ce], forward: [-s * ce, c * ce, -se] };
}

export const dot = (a: Vec3, b: Vec3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

/** Coordenadas na tela (direita, cima) e profundidade (maior = mais longe). */
export const project = (cam: Camera, p: Vec3): Vec3 => [dot(p, cam.right), dot(p, cam.up), dot(p, cam.forward)];

/**
 * Para cada eixo, o lado do cubo (±0,5) cuja face fica ao fundo. Face vista de perfil: ao fundo
 * fica o lado de cima em x e y, e o chão em z.
 */
export function backSides(cam: Camera): Vec3 {
  const [fx, fy, fz] = cam.forward;
  const eps = 1e-9;
  return [fx >= -eps ? 0.5 : -0.5, fy >= -eps ? 0.5 : -0.5, fz > eps ? 0.5 : -0.5];
}

/**
 * Trecho de [a, b] dentro da caixa de meios-lados `half`, como as frações [u0, u1] do segmento;
 * null se não passa por ela.
 */
export function clipSegment(a: Vec3, b: Vec3, half: Vec3 = [0.5, 0.5, 0.5]): [number, number] | null {
  let u0 = 0, u1 = 1;
  for (let k = 0; k < 3; k++) {
    const h = half[k] + 1e-9;
    const d = b[k] - a[k];
    if (d === 0) {
      if (a[k] < -h || a[k] > h) return null;
      continue;
    }
    const p = (-h - a[k]) / d, q = (h - a[k]) / d;
    u0 = Math.max(u0, Math.min(p, q));
    u1 = Math.min(u1, Math.max(p, q));
    if (u0 > u1) return null;
  }
  return [u0, u1];
}

/** Graus de giro por pixel arrastado. */
const PER_PIXEL = 0.5;

/** Vistas prontas, em que um dos eixos aponta para o observador. */
export const TOP_VIEW = { azimuth: 0, elevation: 90 };
export const FRONT_VIEW = { azimuth: 0, elevation: 0 };
export const SIDE_VIEW = { azimuth: 90, elevation: 0 };

/** Ângulos em décimos de grau: o azimute em (−180, 180], a elevação parada nos polos. */
export function normalizeView(azimuth: number, elevation: number): { azimuth: number; elevation: number } {
  const az = Math.round((((((azimuth + 180) % 360) + 360) % 360) - 180) * 10) / 10;
  const el = Math.max(-90, Math.min(90, elevation));
  return { azimuth: az === -180 ? 180 : az, elevation: Math.round(el * 10) / 10 };
}

/** Vista depois de arrastar (dx, dy) pixels: como se a caixa fosse puxada pelo mouse. */
export function dragView(azimuth: number, elevation: number, dx: number, dy: number): { azimuth: number; elevation: number } {
  return normalizeView(azimuth - dx * PER_PIXEL, elevation + dy * PER_PIXEL);
}
