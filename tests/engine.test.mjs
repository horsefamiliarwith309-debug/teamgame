import assert from "node:assert/strict";

globalThis.window = globalThis;
await import("../engine.js");

const {
  BOARD_COLUMNS,
  BOARD_ROWS,
  TARGET_SUM,
  clearSelection,
  createSolvableBoard,
  findAvailableMove,
  inspectSelection,
  isInside
} = globalThis.FruitBoxEngine;

for (let seed = 1; seed <= 50; seed++) {
  const first = createSolvableBoard(seed);
  const second = createSolvableBoard(seed);
  assert.deepEqual(first, second, `seed ${seed} must be deterministic`);
  assert.equal(first.board.length, BOARD_COLUMNS * BOARD_ROWS);
  assert.ok(first.board.every((apple) => apple.value >= 1 && apple.value <= 9));

  let board = first.board;
  let cleared = 0;
  for (const step of first.solution) {
    const inspected = inspectSelection(board, step.selection);
    assert.equal(inspected.sum, TARGET_SUM, `seed ${seed} contains an invalid solution step`);
    const { top, bottom, left, right } = step.selection;
    assert.ok(inspected.apples.some(({ row, column }) =>
      (row === top || row === bottom - 1) && (column === left || column === right - 1)),
    `seed ${seed} requires starting a drag on an empty cell`);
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
assert.equal(findAvailableMove(cornerlessMove), null);

console.log("Fruit Box engine: 50 deterministic boards verified.");
