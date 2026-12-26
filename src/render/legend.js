// What the transistor drawings mean, under the name of the place, on every screen and whenever they are in view:
// what glows, beside a piece of such a path (blue as it is from GND, light as it is from VDD), and below it
// which part of the picture is simulated and which is only drawn.
import { t } from '../strings.js';
import { T } from '../ui/tokens.js';
import { PATH_GLOW, PATH_INKS } from './cmos/draw.js';

const PIECE = 16, THICK = 3, GLOW = 9; // px: the piece of a conducting path before the words
const TOP = 13, NOTE = 18, LINE = 16, FOOT = 7; // px: from the middle of the first line up to the edge of its quiet ground, down to the note, from line to line, and to the lower edge
const { space, type: { size: [SMALL] } } = T;
const left = (free) => free.x + space[3], middle = (free) => free.y + 2 * space[4], room = (free) => free.w - 2 * space[3];

const heightOf = (note) => TOP + NOTE + (note.length - 1) * LINE + FOOT;

/** The words in as many lines as they need in `width`. */
export function wrap(words, width, measure) {
  const lines = [];
  for (const word of words.split(' ')) {
    const last = lines.length - 1, longer = lines[last] + ' ' + word;
    if (last >= 0 && measure(longer) <= width) lines[last] = longer;
    else lines.push(word);
  }
  return lines;
}

/** What is simulated and what is drawn: in one line, in fewer words where the view is narrow. */
function noteFor(free, measure) {
  const full = t('tour.notGates.transistor');
  return measure(full) <= room(free) ? [full] : wrap(t('cmos.short'), room(free), measure);
}

let ruler; // a canvas of its own to measure on; without one the words are taken a little wide
function measureHere(words) {
  if (ruler === undefined) {
    ruler = typeof document === 'undefined' ? null : document.createElement?.('canvas')?.getContext?.('2d') ?? null;
    if (ruler) ruler.font = SMALL + 'px ' + T.type.sans;
  }
  return ruler?.measureText(words)?.width || words.length * SMALL * 0.56;
}

/** The place of the whole legend in the free part of the view, in CSS px. */
export function legendBox(free) {
  if (free.w < 500 && free.h < 285) return { x: left(free), y: middle(free) - TOP, w: 0, h: 0 };
  const note = noteFor(free, measureHere), w = Math.max(PIECE + space[2] + measureHere(t('cmos.path')), ...note.map(measureHere));
  return { x: left(free) - space[1], y: middle(free) - TOP, w: Math.min(room(free), w) + 2 * space[1], h: heightOf(note) };
}

/** The legend for somebody who hears the page: its words while it is shown at this scale, otherwise nothing. */
export const legendWords = (scale) => (scale > T.lod.transistors ? t('cmos.path') + '. ' + t('tour.notGates.transistor') : '');

export function createLegend(tokens) {
  const { color, type } = tokens;
  return function paintLegend(ctx, viewport, weight) {
    const alpha = Math.max(0, Math.min(1, 8 * weight - 4)); // with the transistors, and soon in full: half faded, it cannot be read
    if (alpha <= 0) return;
    const free = viewport.free ?? { x: 0, y: 0, w: viewport.w, h: viewport.h };
    if (free.w < 500 && free.h < 285) return;
    const x = left(free), y = middle(free), path = t('cmos.path');
    ctx.save();
    ctx.font = type.size[0] + 'px ' + type.sans;
    ctx.letterSpacing = '0px';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    const measure = (words) => ctx.measureText(words).width, note = noteFor(free, measure);
    const wide = Math.max(PIECE + space[2] + measure(path), ...note.map(measure));
    ctx.globalAlpha = 0.88 * alpha;
    ctx.fillStyle = color.ground;
    ctx.fillRect(x - space[1], y - TOP, wide + 2 * space[1], heightOf(note));
    ctx.globalAlpha = alpha;
    ctx.fillStyle = PATH_GLOW;
    ctx.fillRect(x - 3, y - GLOW / 2, PIECE + 6, GLOW);
    PATH_INKS.forEach((ink, i) => {
      ctx.fillStyle = ink;
      ctx.fillRect(x + (i * PIECE) / 2, y - THICK / 2, PIECE / 2, THICK);
    });
    ctx.fillStyle = color.text;
    ctx.fillText(path, x + PIECE + space[2], y);
    ctx.fillStyle = color.text2;
    note.forEach((words, i) => ctx.fillText(words, x, y + NOTE + i * LINE));
    ctx.restore();
  };
}
