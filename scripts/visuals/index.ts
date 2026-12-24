/**
 * The pictures in the architecture diagram, and which models each one suits.
 *
 * To replace a picture: add a file beside this one and change its line below.
 * Nothing else on the page needs to know.
 *
 * The rules a picture follows (docs/SITE-REDESIGN.md):
 *  - it is given the architecture and nothing else: no fetching, no model names;
 *  - it returns self-contained HTML or SVG with a text description, fills the
 *    width it is given, and uses the site's colour variables;
 *  - it draws only what the architecture data supports. Attention weights are
 *    not in a config file, so no picture may seem to show them.
 */
import type { ModelArch } from '../../src/core/types.js';
import { experts } from './experts.js';
import { heads } from './heads.js';
import { widen } from './widen.js';
import { window } from './window.js';

export type VisualPart = 'attention' | 'feedforward';

export interface Visual {
  part: VisualPart;
  suits: (arch: ModelArch) => boolean;
  draw: (arch: ModelArch) => string;
}

/** The first match wins, so special cases go above general ones. */
const VISUALS: Visual[] = [
  { part: 'attention', suits: (a) => Boolean(a.attention?.swaLayers), draw: window },
  { part: 'attention', suits: () => true, draw: heads },
  { part: 'feedforward', suits: (a) => Boolean(a.moe), draw: experts },
  { part: 'feedforward', suits: (a) => Boolean(a.ffnSize), draw: widen },
];

/** The picture for one part, or nothing when none suits this model. */
export function drawPart(part: VisualPart, arch: ModelArch): string {
  return VISUALS.find((v) => v.part === part && v.suits(arch))?.draw(arch) ?? '';
}
