// Where to look, by the name of a block and not by numbers: the blocks move when the board is laid out anew.
// After `await places(page)` the page has placeOf(id, u, v) -> [x, y]: the point at the shares u, v of block `id`.
export const places = (page) => page.evaluate(() => {
  const { blockList } = pressAnyKeyApp.runtime.netlist;
  globalThis.placeOf = (id, u, v) => {
    const b = blockList.find((block) => block.id === id);
    if (!b) throw new Error('no block ' + id);
    return [b.x + b.w * u, b.y + b.h * v];
  };
});
