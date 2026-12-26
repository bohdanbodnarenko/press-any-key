// Every set mask bit can independently take either value. Numeric operands
// are still the real Lantern values, supplied by the emulator.
export function addShadow(a, b, aMask, bMask, subtract) {
  if (!(aMask | bMask)) return { mask: 0, carries: [] };
  const rhs = subtract ? ~b : b;
  let carry = Number(subtract);
  let marked = 0;
  let mask = 0;
  const carries = [];
  for (let i = 0; i < 32; i++) {
    const left = (a >>> i) & 1;
    const right = (rhs >>> i) & 1;
    const leftMarked = (aMask >>> i) & 1;
    const rightMarked = (bMask >>> i) & 1;
    if (leftMarked | rightMarked | marked) mask |= 1 << i;

    // The carry output is the majority of the three inputs. It is marked
    // exactly when both a majority and a minority of ones are possible.
    const minOnes = (left & ~leftMarked) + (right & ~rightMarked) + (carry & ~marked);
    const maxOnes = (left | leftMarked) + (right | rightMarked) + (carry | marked);
    marked = Number(minOnes < 2 && maxOnes >= 2);
    carry = Number(left + right + carry >= 2);
    if (marked) carries.push({ position: i + 1, value: carry });
  }
  return { mask, carries };
}

export function comparisonShadow(test, a, b, aMask, bMask) {
  const marked = aMask | bMask;
  if (!marked) return 0;
  if (test === 'eq') return Number(((a ^ b) & ~marked) === 0);
  if (test === 'lt') {
    // Flipping the sign bit maps signed order into unsigned order.
    a ^= 0x80000000;
    b ^= 0x80000000;
  }
  const loA = (a & ~aMask) >>> 0;
  const hiA = (a | aMask) >>> 0;
  const loB = (b & ~bMask) >>> 0;
  const hiB = (b | bMask) >>> 0;
  return Number(loA < hiB && hiA >= loB);
}

export function logicShadow(fn, a, b, aMask, bMask) {
  if (fn === 4) return aMask | bMask;
  if (fn === 6) return (aMask & (~b | bMask)) | (bMask & ~a);
  return (aMask & (b | bMask)) | (bMask & a);
}

export function shiftShadow(a, b, aMask, bMask, left, arithmetic) {
  let value = a;
  let mask = aMask;
  for (let stage = 0; stage < 5; stage++) {
    const distance = 1 << stage;
    const shift = (bits) => left ? bits << distance
      : arithmetic ? bits >> distance : bits >>> distance;
    const take = b & distance;
    if (bMask & distance) mask |= shift(mask) | (value ^ shift(value));
    else if (take) mask = shift(mask);
    if (take) value = shift(value);
  }
  return mask;
}
