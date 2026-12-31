(function () {
"use strict";

const BOARD_COLUMNS = 10;
const BOARD_ROWS = 16;
const ROUND_SECONDS = 90;
const READY_MS = 2000;
const TARGET_SUM = 10;
const DAILY_RESET_UTC_HOUR = 5;
const GROUP_SIZE_WEIGHTS = {
    2: 18,
    3: 33,
    4: 27,
    5: 13,
    6: 6,
    7: 4,
    8: 2,
    9: 1,
    10: 1
};
function nextCombo(previous, gapMs) {
    return previous > 0 && gapMs >= 0 && gapMs <= 3000 ? previous + 1 : 1;
}
function createSeededRandom(seed) {
    let state = seed >>> 0;
    return () => {
        state = (state * 1664525 + 1013904223) >>> 0;
        return state / 4294967296;
    };
}
function randomInteger(random, minimum, maximum) {
    return minimum + Math.floor(random() * (maximum - minimum + 1));
}
function dailyBoardSeed(now = new Date()) {
    const shiftedDate = new Date(now.getTime() - DAILY_RESET_UTC_HOUR * 60 * 60 * 1000);
    return Date.parse(shiftedDate.toISOString().slice(0, 10)) >>> 0;
}
function chooseWeightedIndex(weights, random) {
    const total = weights.reduce((sum, weight) => sum + weight, 0);
    let target = random() * total;
    for (let index = 0; index < weights.length; index++) {
        target -= weights[index];
        if (target < 0)
            return index;
    }
    return weights.length - 1;
}
function createGroupSizes(cellCount, groupCount, random) {
    const ways = Array.from({ length: groupCount + 1 }, () => new Float64Array(cellCount + 1));
    ways[0][0] = 1;
    for (let groups = 1; groups <= groupCount; groups++) {
        for (let cells = 2; cells <= cellCount; cells++) {
            for (let size = 2; size <= 10 && size <= cells; size++) {
                ways[groups][cells] += GROUP_SIZE_WEIGHTS[size] * ways[groups - 1][cells - size];
            }
        }
    }
    const sizes = [];
    let remainingCells = cellCount;
    for (let remainingGroups = groupCount; remainingGroups > 0; remainingGroups--) {
        const candidates = [];
        const weights = [];
        for (let size = 2; size <= 10 && size <= remainingCells; size++) {
            const completions = ways[remainingGroups - 1][remainingCells - size];
            if (completions > 0) {
                candidates.push(size);
                weights.push(GROUP_SIZE_WEIGHTS[size] * completions);
            }
        }
        const size = candidates[chooseWeightedIndex(weights, random)];
        sizes.push(size);
        remainingCells -= size;
    }
    return sizes;
}
function createSumTenGroup(size, random) {
    const cuts = Array.from({ length: 9 }, (_, index) => index + 1);
    for (let index = cuts.length - 1; index > 0; index--) {
        const swapIndex = Math.floor(random() * (index + 1));
        [cuts[index], cuts[swapIndex]] = [cuts[swapIndex], cuts[index]];
    }
    const selectedCuts = cuts.slice(0, size - 1).sort((a, b) => a - b);
    const boundaries = [0, ...selectedCuts, TARGET_SUM];
    return boundaries.slice(1).map((boundary, index) => boundary - boundaries[index]);
}
function findPlacementCandidates(active, rows, columns) {
    const candidates = new Map();
    const counts = new Uint16Array(columns);
    const firstRows = new Uint16Array(columns);
    // Preserve the original top/bottom/left/right enumeration order for seeded
    // boards. Of rectangles enclosing the same cells, only the first is needed:
    // its bottom and right are tight, and its top and left extend as far as possible.
    for (let top = 0; top < rows; top++) {
        counts.fill(0);
        firstRows.fill(rows);
        for (let bottom = top; bottom < rows; bottom++) {
            let occupied = false;
            for (let col = 0; col < columns; col++) {
                if (!active[bottom * columns + col]) continue;
                if (!counts[col]) firstRows[col] = bottom;
                counts[col]++;
                occupied = true;
            }
            if (!occupied) continue;
            for (let left = 0; left < columns; left++) {
                if (left && !counts[left - 1]) continue;
                let count = 0, minColumn = left, minRow = rows;
                let touchesBottom = false, blockedAbove = top === 0;
                for (let right = left; right < columns; right++) {
                    if (!count && !counts[right]) {
                        minColumn++;
                        continue;
                    }
                    // An earlier top could discard leading empty columns, so
                    // test the row above only over the tight horizontal span.
                    if (!blockedAbove && active[(top - 1) * columns + right]) blockedAbove = true;
                    if (!counts[right]) continue;
                    count += counts[right];
                    if (count > TARGET_SUM) break;
                    minRow = Math.min(minRow, firstRows[right]);
                    if (active[bottom * columns + right]) touchesBottom = true;
                    if (count < 2 || !touchesBottom || !blockedAbove) continue;
                    const holes = (bottom - minRow + 1) * (right - minColumn + 1) - count;
                    if (!candidates.has(count)) candidates.set(count, []);
                    candidates.get(count).push({ top: minRow, bottom: bottom + 1, left: minColumn, right: right + 1, holes });
                }
            }
        }
    }
    return candidates;
}
function placeGroups(groups, rows, columns, random, ordered = false) {
    const cellCount = rows * columns;
    const active = new Array(cellCount).fill(true);
    const values = new Array(cellCount).fill(0);
    const unplaced = groups.map((values) => [...values]);
    const solution = [];
    while (unplaced.length > 0) {
        const candidatesBySize = findPlacementCandidates(active, rows, columns);
        const eligibleGroups = (ordered ? unplaced.slice(0, 1) : unplaced)
            .map((group, index) => ({ group, index }))
            .filter(({ group }) => candidatesBySize.has(group.length));
        if (eligibleGroups.length === 0)
            return null;
        const selectedGroup = eligibleGroups[Math.floor(random() * eligibleGroups.length)];
        const candidates = candidatesBySize.get(selectedGroup.group.length);
        const progress = solution.length / groups.length;
        const candidateWeights = candidates.map((candidate) => 1 + candidate.holes * (0.5 + progress * 3));
        const candidate = candidates[chooseWeightedIndex(candidateWeights, random)];
        const groupValues = [...selectedGroup.group];
        for (let index = groupValues.length - 1; index > 0; index--) {
            const swapIndex = Math.floor(random() * (index + 1));
            [groupValues[index], groupValues[swapIndex]] = [groupValues[swapIndex], groupValues[index]];
        }
        // Materialize cell IDs only for the selected placement.
        const { top, right, bottom, left } = candidate;
        const cellIds = [];
        for (let row = top; row < bottom; row++) {
            for (let col = left; col < right; col++) {
                const id = row * columns + col;
                if (!active[id]) continue;
                values[id] = groupValues[cellIds.length];
                active[id] = false;
                cellIds.push(id);
            }
        }
        solution.push({ selection: { top, right, bottom, left }, cellIds });
        unplaced.splice(selectedGroup.index, 1);
    }
    return {
        board: values.map((value, id) => ({
            id,
            row: Math.floor(id / columns),
            column: id % columns,
            value,
            active: true
        })),
        solution
    };
}
function createSolvableBoard(randomOrSeed = Math.random, rows = BOARD_ROWS, columns = BOARD_COLUMNS) {
    const random = typeof randomOrSeed === "function"
        ? randomOrSeed
        : createSeededRandom(randomOrSeed || 1);
    const cellCount = rows * columns;
    if (cellCount === 0)
        return { board: [], solution: [] };
    if (cellCount === 1)
        throw new RangeError("A solvable board requires at least two cells");
    const minimumGroups = Math.ceil(cellCount / 10);
    const maximumGroups = Math.floor(cellCount / 2);
    const preferredMinimum = Math.max(minimumGroups, Math.min(maximumGroups, Math.round(cellCount * .35)));
    const preferredMaximum = Math.max(preferredMinimum, Math.min(maximumGroups, Math.round(cellCount * .39)));
    for (let attempt = 0; attempt < 40; attempt++) {
        const groupCount = randomInteger(random, preferredMinimum, preferredMaximum);
        const groupSizes = createGroupSizes(cellCount, groupCount, random);
        const groups = groupSizes.map((size) => createSumTenGroup(size, random));
        const generated = placeGroups(groups, rows, columns, random);
        if (generated)
            return generated;
    }
    throw new Error("Unable to place a solvable board");
}
function createBoard(randomOrSeed = Math.random, rows = BOARD_ROWS, columns = BOARD_COLUMNS) {
    return createSolvableBoard(randomOrSeed, rows, columns).board;
}
function normalizeSelection(start, end) {
    return {
        top: Math.min(start.y, end.y),
        right: Math.max(start.x, end.x),
        bottom: Math.max(start.y, end.y),
        left: Math.min(start.x, end.x)
    };
}
function isInside(apple, selection) {
    const centerX = apple.column + 0.5;
    const centerY = apple.row + 0.5;
    return centerY > selection.top && centerY < selection.bottom &&
        centerX > selection.left && centerX < selection.right;
}
function inspectSelection(board, selection) {
    const apples = [];
    let sum = 0;
    const { left, right, top, bottom } = selection;
    const firstRow = Math.max(0, Math.floor(top + 0.5));
    const firstColumn = Math.max(0, Math.floor(left + 0.5));
    const lastRow = Math.min(BOARD_ROWS, Math.ceil(bottom - 0.5));
    const lastColumn = Math.min(BOARD_COLUMNS, Math.ceil(right - 0.5));
    if (board.length !== BOARD_ROWS * BOARD_COLUMNS || board[0]?.column !== 0 ||
        board[BOARD_COLUMNS]?.row !== 1 || ![top, right, bottom, left].every(Number.isFinite)) {
        for (const apple of board) {
            if (apple.active && isInside(apple, selection)) {
                apples.push(apple);
                sum += apple.value;
            }
        }
    } else {
        for (let row = firstRow; row < lastRow; row++) {
            for (let column = firstColumn; column < lastColumn; column++) {
                const apple = board[row * BOARD_COLUMNS + column];
                if (!apple.active) continue;
                apples.push(apple);
                sum += apple.value;
            }
        }
    }
    return { apples, count: apples.length, sum };
}
function clearSelection(board, selection, inspected = inspectSelection(board, selection)) {
    if (inspected.sum !== TARGET_SUM)
        return { board, cleared: 0 };
    const ids = new Set(inspected.apples.map((apple) => apple.id));
    return {
        board: board.map((apple) => ids.has(apple.id) ? { ...apple, active: false } : apple),
        cleared: ids.size
    };
}
// Each row band reduces to a one-dimensional window of nonnegative column sums.
// Includes empty rows and columns between digits, just like a player's rectangle.
function hasAvailableMove(board) {
    const sums = new Uint16Array(BOARD_COLUMNS);
    for (let top = 0; top < BOARD_ROWS; top++) {
        sums.fill(0);
        for (let bottom = top; bottom < BOARD_ROWS; bottom++) {
            let left = 0, total = 0;
            for (let right = 0; right < BOARD_COLUMNS; right++) {
                const cell = board[bottom * BOARD_COLUMNS + right];
                if (cell.active) sums[right] += cell.value;
                total += sums[right];
                while (total > TARGET_SUM) total -= sums[left++];
                if (total === TARGET_SUM) return true;
            }
        }
    }
    return false;
}
function findAvailableMove(board) {
    const rows = board.reduce((maximum, apple) => Math.max(maximum, apple.row + 1), 0);
    const columns = board.reduce((maximum, apple) => Math.max(maximum, apple.column + 1), 0);
    for (let top = 0; top < rows; top++) {
        for (let left = 0; left < columns; left++) {
            for (let bottom = top; bottom < rows; bottom++) {
                for (let right = left; right < columns; right++) {
                    const selection = { top, right: right + 1, bottom: bottom + 1, left };
                    const { sum } = inspectSelection(board, selection);
                    if (sum === TARGET_SUM)
                        return selection;
                    if (sum > TARGET_SUM)
                        break;
                }
            }
        }
    }
    return null;
}
function findCertifiedMove(board, solution) {
    const activeIds = new Set(board.filter((apple) => apple.active).map((apple) => apple.id));
    for (const step of solution) {
        const activeStepIds = step.cellIds.filter((id) => activeIds.has(id));
        if (activeStepIds.length === 0)
            continue;
        if (activeStepIds.length !== step.cellIds.length)
            return null;
        const inspected = inspectSelection(board, step.selection);
        const inspectedIds = new Set(inspected.apples.map((apple) => apple.id));
        if (inspected.sum !== TARGET_SUM || inspectedIds.size !== step.cellIds.length)
            return null;
        if (step.cellIds.every((id) => inspectedIds.has(id)))
            return step.selection;
        return null;
    }
    return null;
}
// Daily replays use elapsed server time. A weak-network batch can
// contain several clears confirmed at the same millisecond.
function comparisonTimeline(mine, champion) {
    const times = new Set([0, ROUND_SECONDS * 1000]);
    function track(frames) {
        let index = 0, score = 0, after = frames[0].board;
        for (const [i, frame] of frames.entries()) {
            if (!Number.isFinite(frame.at) || frame.at < 0 || frame.at > ROUND_SECONDS * 1000 ||
                (i && frame.at < frames[i - 1].at)) throw new Error("Invalid replay time");
            times.add(frame.at);
        }
        return at => {
            const board = after;
            const marks = [];
            while (index < frames.length && frames[index].at === at) {
                marks.push(...frames[index].marks);
                index++;
            }
            if (marks.length) {
                const cells = board.split("");
                for (const id of marks) cells[id] = "0";
                after = cells.join("");
                score += marks.length;
            }
            return { board, marks, score, after };
        };
    }
    const left = track(mine), right = track(champion);
    return [...times].sort((a, b) => a - b).map(at => ({ at, mine: left(at), champion: right(at) }));
}

function formatTime(milliseconds) {
    const safe = Math.max(0, milliseconds);
    const minutes = Math.floor(safe / 60000);
    const seconds = Math.floor((safe % 60000) / 1000);
    const tenths = Math.floor((safe % 1000) / 100);
    return `${minutes}:${seconds.toString().padStart(2, "0")}.${tenths}`;
}

globalThis.FruitBoxEngine = {
    BOARD_COLUMNS,
    BOARD_ROWS,
    ROUND_SECONDS,
    READY_MS,
    TARGET_SUM,
    createSeededRandom,
    dailyBoardSeed,
    nextCombo,
    placeGroups,
    createSolvableBoard,
    createBoard,
    normalizeSelection,
    isInside,
    inspectSelection,
    clearSelection,
    findAvailableMove,
    hasAvailableMove,
    findCertifiedMove,
    comparisonTimeline,
    formatTime
};
})();
