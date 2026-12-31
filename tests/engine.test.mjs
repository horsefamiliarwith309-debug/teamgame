import assert from "node:assert/strict";
import { createHash } from "node:crypto";

globalThis.window = globalThis;
await import("../engine.js");

const {
  BOARD_COLUMNS,
  BOARD_ROWS,
  TARGET_SUM,
  nextCombo,
  clearSelection,
  createSolvableBoard,
  findAvailableMove,
  inspectSelection,
  isInside
} = globalThis.FruitBoxEngine;

assert.equal(nextCombo(0, 0), 1);
assert.equal(nextCombo(2, 3000), 3);
assert.equal(nextCombo(3, 3001), 1);

// Freeze the pre-optimization sequence, including solution order. Existing
// practice runs must produce the same board on client and server.
const fixtures = createHash("sha256");
for (let seed = 1; seed <= 50; seed++) {
  const first = createSolvableBoard(seed * 7919);
  fixtures.update(JSON.stringify(first));
  const second = createSolvableBoard(seed * 7919);
  assert.deepEqual(first, second, `seed ${seed} must be deterministic`);
  assert.equal(first.board.length, BOARD_COLUMNS * BOARD_ROWS);
  assert.ok(first.board.every((apple) => apple.value >= 1 && apple.value <= 9));
  assert.ok(first.solution.length >= 56 && first.solution.length <= 62);
  assert.ok(first.solution.some(step => step.cellIds.length >= 4));

  let board = first.board;
  // Rectangles whose edges pass exactly through a tile center exclude that tile.
  const left = seed % BOARD_COLUMNS;
  const top = seed % BOARD_ROWS;
  for (const offset of [0, 0.49, 0.5, 0.51]) {
    const selection = { left: left + offset, top: top + offset, bottom: top + 3 + offset, right: left + 2 + offset };
    const expected = board.filter(apple => apple.active && isInside(apple, selection));
    assert.deepEqual(inspectSelection(board, selection).apples, expected);
  }
  let cleared = 0;
  for (const step of first.solution) {
    const inspected = inspectSelection(board, step.selection);
    assert.equal(inspected.sum, TARGET_SUM, `seed ${seed} contains an invalid solution step`);
    const result = clearSelection(board, step.selection);
    assert.ok(result.cleared > 0);
    board = result.board;
    cleared += result.cleared;
  }
  assert.equal(cleared, BOARD_COLUMNS * BOARD_ROWS);
  assert.ok(board.every((apple) => !apple.active));
}

assert.equal(isInside({ row: 0, column: 0 }, { top: 0, right: .5, bottom: 1, left: 0 }), false);
assert.equal(isInside({ row: 0, column: 0 }, { top: 0, right: .51, bottom: 1, left: 0 }), true);

const cornerlessMove = [
  { row: 0, column: 1, value: 1 },
  { row: 1, column: 0, value: 2 },
  { row: 1, column: 2, value: 3 },
  { row: 2, column: 1, value: 4 }
].map(apple => ({ ...apple, active: true }));
assert.deepEqual(findAvailableMove(cornerlessMove), { top: 0, right: 3, bottom: 3, left: 0 });

assert.equal(fixtures.digest("hex"), "22f4be5e3c1fb70a02862e41a6e308620cc09ed346557b481ec85a7444152edb");
console.log("Fruit Box engine: 50 deterministic boards verified.");

// Compare the fast end-of-round check against the full hint search on real
// play paths, including sparse boards whose moves span multiple empty cells.
const { hasAvailableMove } = globalThis.FruitBoxEngine;
for (const seed of [1, 2, 79, 123, 2343]) {
  let { board } = createSolvableBoard(seed);
  while (true) {
    const move = findAvailableMove(board);
    assert.equal(hasAvailableMove(board), Boolean(move));
    if (!move) break;
    board = clearSelection(board, move).board;
  }
  if (seed === 1) assert.equal(board.filter(cell => cell.active).length, 6);
}
const sparse = createSolvableBoard(1).board.map(cell => ({ ...cell, active: false }));
assert.equal(hasAvailableMove(sparse), false);
for (const id of [0, 9, 150, 159]) Object.assign(sparse[id], { active: true, value: id === 0 ? 7 : 1 });
assert.equal(hasAvailableMove(sparse), true);
sparse[0].value = 8;
assert.equal(hasAvailableMove(sparse), false);

// Synchronize by elapsed time, including batches and a player who finishes early.
const { comparisonTimeline } = globalThis.FruitBoxEngine;
const firstClear = { at: 1000, board: "555555", marks: [0, 1] };
const secondClear = { at: 1000, board: "005555", marks: [2, 3] };
const timeline = comparisonTimeline([firstClear, secondClear], [
  { ...firstClear, at: 800 },
  { ...secondClear, at: 2000, marks: [4, 5] }
]);
assert.deepEqual(timeline.map(frame => frame.at), [0, 800, 1000, 2000, 90000]);
assert.deepEqual(timeline.map(frame => [frame.mine.score, frame.champion.score]),
  [[0, 0], [0, 2], [4, 2], [4, 4], [4, 4]]);
assert.deepEqual(timeline[2].mine, { board: "555555", marks: [0, 1, 2, 3], score: 4, after: "000055" });
assert.equal(timeline.at(-1).mine.board, "000055");
assert.equal(timeline.at(-1).champion.after, "005500");
for (const at of [-1, NaN, 90001, 999]) {
  assert.throws(() => comparisonTimeline([firstClear, { ...secondClear, at }], [firstClear]), /Invalid replay time/);
}
