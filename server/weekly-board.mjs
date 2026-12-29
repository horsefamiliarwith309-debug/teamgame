import '../engine.js';

const { placeGroups, BOARD_ROWS, BOARD_COLUMNS } = globalThis.FruitBoxEngine;
export const moveLimit = 25;

// Every move spends exactly 10. If even the k+1 cheapest cells cost more
// than 250, a legal 25-move path clearing k cells proves optimality.
export function scoreBound(board) {
  let budget = moveLimit * 10;
  const ordered = [...board].sort();
  const index = ordered.findIndex(digit => (budget -= Number(digit)) < 0);
  return index < 0 ? ordered.length : index;
}

export function weeklyCandidate(random = Math.random, count = 4) {
  const pick = n => Math.floor(random() * n);
  let best;
  for (let attempt = 0, found = 0; attempt < 80 && found < count; attempt++) {
    const target = 124 + pick(3);
    const sizes = Array(moveLimit).fill(4);
    for (let left = target - 4 * moveLimit; left; left--) {
      const options = sizes.flatMap((size, i) => size < 8 ? [i] : []);
      sizes[options[pick(options.length)]]++;
    }
    // The tail is also solvable. Odd tails need a triple, so cap
    // the scoring groups at 3 instead of 4 on these puzzles.
    const cap = target % 2 ? 3 : 4;
    const groups = sizes.map(size => {
      const values = Array(size).fill(1);
      for (let n = size; n < 10; n++) {
        const available = values.flatMap((v, i) => v < cap ? [i] : []);
        values[available[pick(available.length)]]++;
      }
      return values;
    });
    let left = BOARD_ROWS * BOARD_COLUMNS - target;
    if (left % 2) { groups.push([3,3,4]); left -= 3; }
    for (; left; left -= 2) {
      const low = cap + pick(6 - cap);
      groups.push([low, 10 - low]);
    }
    const puzzle = placeGroups(groups, BOARD_ROWS, BOARD_COLUMNS, random, true);
    if (!puzzle) continue;
    const board = puzzle.board.map(cell => cell.value).join('');
    if (scoreBound(board) !== target) continue;
    const moves = puzzle.solution.slice(0, moveLimit).map(({ selection: s }) => [s.top, s.right, s.bottom, s.left]);
    found++;
    // Prefer a mix of compact and gap-crossing moves.
    const gaps = moves.filter(([t,r,b,l], i) => (b-t)*(r-l) > sizes[i]).length;
    const quality = Math.abs(target - 125) + Math.abs(gaps - 13);
    if (!best || quality < best.quality) best = { board, moves, score: target, quality };
  }
  if (!best) throw Error('No valid weekly candidate');
  return best;
}
