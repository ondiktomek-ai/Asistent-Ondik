/**
 * Místa uvnitř budov (čistá data bez 3D – používá je simulace i vykreslení, dají se testovat v Node).
 * Souřadnice boxu jsou lokální [x, y, z]: +z míří ven do náměstí, -z k zadní zdi.
 */
import type { ThemeId } from '../world/types';

type V3 = [number, number, number];

/** Kam robot během dne v kanceláři chodí. */
export const BOX_SPOTS: Record<Exclude<ThemeId, 'townhall'>, V3[]> = {
  newsroom: [
    [0.9, 0, 0.25],
    [2.0, 0, -1.7],
    [2.0, 0, 1.2],
    [-1.0, 0, 0.5],
    [0.2, 0, 1.8],
  ],
  mail: [
    [1.2, 0, -1.6],
    [0.9, 0, 0.9],
    [2.0, 0, 1.0],
    [-1.0, 0, 0.5],
    [0.2, 0, 1.8],
  ],
  calendar: [
    [2.0, 0, -0.6],
    [0.6, 0, -1.6],
    [1.9, 0, 1.4],
    [-1.0, 0, 0.3],
    [-0.4, 0, 1.9],
  ],
  research: [
    [1.3, 0, -1.5],
    [0.3, 0, 0.4],
    [1.5, 0, 1.2],
    [-1.0, 0, 0.5],
    [2.4, 0, -0.6],
  ],
  finance: [
    [0.8, 0, 0.6],
    [1.7, 0, -1.4],
    [2.3, 0, -0.9],
    [2.0, 0, 1.3],
    [-1.0, 0, 0.5],
  ],
  media: [
    [0.0, 0, -1.2],
    [2.1, 0, -1.2],
    [-1.0, 0, 0.5],
    [2.4, 0, 1.4],
    [0.2, 0, 1.7],
  ],
  archive: [
    [0.6, 0, 1.1],
    [0.4, 0, -1.4],
    [2.0, 0, -1.4],
    [1.9, 0, -0.3],
    [-1.0, 0, 0.5],
  ],
  workshop: [
    [0.1, 0, -1.3],
    [2.0, 0, -1.3],
    [1.3, 0, 1.3],
    [-1.0, 0, 0.3],
    [2.5, 0, 0.6],
  ],
};

/** Kde robot stojí u postele (než si lehne). */
export const NIGHT_SPOT: V3 = [-1.35, 0, -0.7];

/** Postel v boxu (střed, délka po ose z, hlava u zadní zdi). */
export const BED = { x: -2.2, z: -1.4, top: 0.47 };

/** Kam Ondik na radnici chodí: k CEO stolu, k podstavci Jarvise a mezi sloupy. */
export const ONDIK_SPOTS: V3[] = [
  [0.9, 0, 0.1],
  [-0.9, 0, 0.1],
  [0.7, 0, 1.6],
  [-1.7, 0, 1.2],
  [1.8, 0, -0.4],
];

/** Podlaha radnice je o schody výš. */
export const HALL_FLOOR = 0.45;
/** CEO křeslo za stolem (radnice, svět = lokální, radnice stojí ve středu). Sedí se čelem ke vchodu (+z). */
export const CEO_CHAIR: [number, number] = [0, -1.62];
/** Kam se na CEO stůl odkládá, co roboti šéfovi přinesou. */
export const CEO_DESK_DROP: [number, number] = [0.45, -0.9];
