// Gate symbols as stamps. Between the cells and the single gates a view holds a thousand symbols, and
// tracing each one in every frame is most of the frame. Here a symbol in one look is drawn once, at
// twice the size of the screen's own pixels, so that it can be set down at any fraction of a pixel and
// still have clean edges.
//
// The sheet is made ahead of time (prepare) and never grows. When it is full, or the reader is so close
// that few symbols are in view, the gate layer traces them as before; the picture is the same.
const SHEET = 2048; // px, square
const SHARP = 2; // sheet pixels per device pixel
const SLACK = 1.07; // the zoom may change by this factor before the symbols are drawn anew
const CLOSE = 8.5; // from this scale on symbols are traced
const BODY = 4; // world units

export function createStamps(paint) {
  let sheet = null, pen = null;
  let from = 0, cell = 0, across = 0, used = 0;
  let places = new Map();

  function prepare(document) {
    if (sheet) return;
    sheet = document ? document.createElement('canvas') : new OffscreenCanvas(SHEET, SHEET);
    sheet.width = sheet.height = SHEET;
    pen = sheet.getContext('2d');
    pen.fillRect(0, 0, 1, 1); // so that the memory is there before the first zoom needs it
    pen.clearRect(0, 0, 1, 1);
  }

  /** Get ready for a frame at this zoom. False: trace the symbols instead. */
  function open(scale, dpr) {
    if (!sheet || scale >= CLOSE) return false;
    const now = scale * dpr;
    if (from && now < from * SLACK && now > from / SLACK) return true;
    from = now;
    cell = Math.ceil(BODY * now * SHARP);
    across = Math.floor(SHEET / cell);
    used = 0;
    places = new Map();
    pen.setTransform(1, 0, 0, 1, 0, 0);
    pen.clearRect(0, 0, SHEET, SHEET);
    return true;
  }

  /** Where the symbol `key` is on the sheet, drawn there if it was not yet; -1 when the sheet is full. */
  function place(key, scale) {
    let at = places.get(key);
    if (at !== undefined) return at;
    if (used >= across * across) return -1;
    at = used++;
    places.set(key, at);
    const k = cell / BODY;
    pen.setTransform(k, 0, 0, k, (at % across) * cell, Math.floor(at / across) * cell);
    paint(pen, key, scale);
    return at;
  }

  function stamp(ctx, at, x, y) {
    ctx.drawImage(sheet, (at % across) * cell, Math.floor(at / across) * cell, cell, cell, x, y, BODY, BODY);
  }

  return { prepare, open, place, stamp };
}
