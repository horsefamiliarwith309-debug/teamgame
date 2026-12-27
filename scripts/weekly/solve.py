"""Exact optimization of a 10x16 weekly board. No account or network access."""

import itertools
import json
import random
import subprocess
import sys
from pathlib import Path
from pysat.card import CardEnc, EncType
from pysat.solvers import Solver

CELLS = range(160)
LIMIT = 25
TOTAL = LIMIT * 10


def barrier_clauses(digits, helper, samples=400):
    # Sampling only affects speed. Every clause is necessary even on boards
    # where the sampled pattern of remaining cells cannot actually occur.
    rng = random.Random(100)
    masks = [
        "".join(
            "1"
            if rng.random()
            < (
                rng.uniform(0.4, 1)
                if d <= 4
                else 0.25
                if d == 5
                else 0.15
                if d == 6
                else 0.05
            )
            else "0"
            for d in digits
        )
        for _ in range(samples)
    ]
    board = "".join(map(str, digits))
    out = subprocess.run(
        [str(Path(helper).resolve())],
        input="\n".join([board, *masks]) + "\n",
        check=True,
        text=True,
        capture_output=True,
    )
    return list(
        dict.fromkeys(
            tuple(map(int, part.split()))
            for line in out.stdout.splitlines()
            for part in line.split(" 0")
            if part.strip()
        )
    )


def boxes(digits, budget):
    # After trimming empty borders a move touches all four sides. All cells
    # in its box have disappeared by the end, so their excess cost is mandatory.
    for t, b in itertools.combinations(range(17), 2):
        for l, r in itertools.combinations(range(11), 2):
            cells = frozenset(y * 10 + x for y in range(t, b) for x in range(l, r))
            if (
                sum(digits[i] for i in cells) < 10
                or sum(max(0, digits[i] - 4) for i in cells) > budget
            ):
                continue
            edges = {
                i: (
                    int(i % 10 == l)
                    + 2 * (i % 10 == r - 1)
                    + 4 * (i // 10 == t)
                    + 8 * (i // 10 == b - 1)
                )
                for i in cells
            }
            yield cells, edges, (t, r, b, l)


def solve_target(digits, target, cuts):
    # Total digit sum <= 250. Relative to picking all digits below four,
    # selecting expensive digits and skipping cheap ones spend this budget.
    budget = TOTAL - 4 * target + sum(max(0, 4 - d) for d in digits)
    if budget < 0:
        return None
    with Solver(name="cadical195") as solver:
        return search(solver, digits, target, budget, cuts)


def search(solver, digits, target, budget, cuts):
    # Variables 1..160 represent cells removed at some time in the game.
    last = 160

    def var():
        nonlocal last
        last += 1
        return last

    def clause(*args):
        solver.add_clause(args)

    def bound(lits, n, enc=EncType.totalizer):
        nonlocal last
        if len(lits) <= n:
            return
        cnf = CardEnc.atmost(lits=lits, bound=n, top_id=last, encoding=enc)
        solver.append_formula(cnf.clauses)
        last = max(last, cnf.nv)

    bound(
        [
            i + 1 if d > 4 else -i - 1
            for i, d in enumerate(digits)
            for _ in range(abs(d - 4))
        ],
        budget,
    )
    bound([-i - 1 for i in CELLS], 160 - target)
    bound([i + 1 for i, d in enumerate(digits) for _ in range(d)], TOTAL)
    def feasible():
        answer = solver.solve()
        if answer is None:
            raise RuntimeError("interrupted SAT check")
        return answer

    solver.append_formula(cuts)
    if not feasible():
        return None

    covered = [[] for _ in CELLS]
    pending = [[] for _ in CELLS]
    unresolved = {}
    choices = {}
    order = {}

    def before(i, j):
        key = (min(i, j), max(i, j))
        if key not in order:
            order[key] = var()
        return order[key] if i < j else -order[key]

    def small_box(cells, edges, rect, selected):
        # Enumerate all exact groups for small boxes. Break simultaneous
        # removal ties by cell index to embed a real play in a total order.
        options = []
        for size in range(2, len(cells) + 1):
            for group in itertools.combinations(cells, size):
                if sum(digits[i] for i in group) != 10:
                    continue
                mask = 0
                for i in group:
                    mask |= edges[i]
                if mask != 15:
                    continue
                pick = var()
                options.append(pick)
                clause(-pick, selected)
                choices[pick] = (cells, rect, {i: pick for i in group})
                for i in group:
                    covered[i].append(pick)
                    for j in cells:
                        if j not in group or j < i:
                            clause(-pick, before(j, i))
        clause(-selected, *options)

    def expand(cells, edges, rect, selected):
        # Large boxes use one bit per cell plus a sum automaton instead
        # of enumerating exponentially many subsets summing to ten.
        use = {i: var() for i in cells}
        choices[selected] = (cells, rect, use)
        for i, pick in use.items():
            clause(-pick, selected)
            covered[i].append(pick)
            for j in cells:
                if abs(i // 10 - j // 10) + abs(i % 10 - j % 10) != 1:
                    continue
                if i < j:
                    clause(-pick, before(j, i), use[j])
                else:
                    clause(-pick, before(j, i))
        for bit in [1, 2, 4, 8]:
            clause(-selected, *[use[i] for i in cells if edges[i] & bit])
        prev = {0: selected}
        for i in sorted(cells, key=lambda i: -digits[i]):
            nxt = {}
            for value, q in prev.items():
                if value not in nxt:
                    nxt[value] = var()
                clause(-q, use[i], nxt[value])
                added = value + digits[i]
                if added <= 10:
                    if added not in nxt:
                        nxt[added] = var()
                    clause(-q, -use[i], nxt[added])
                else:
                    clause(-q, -use[i])
            prev = nxt
        for value, q in prev.items():
            if value != 10:
                clause(-q)

    for f, e, rect in sorted(boxes(digits, budget), key=lambda z: len(z[0])):
        v = var()
        for i in f:
            clause(-v, i + 1)
        if len(f) <= 6:
            small_box(f, e, rect, v)
        else:
            unresolved[v] = (f, e, rect)
            for i in f:
                pending[i].append(v)
    for i in CELLS:
        clause(-i - 1, *covered[i], *pending[i])
        bound(
            covered[i],
            1,
            EncType.pairwise if len(covered[i]) <= 8 else EncType.seqcounter,
        )
    for i, j, k in itertools.combinations(CELLS, 3):
        if (i, j) in order and (i, k) in order and (j, k) in order:
            a, b, c = before(i, j), before(j, k), before(k, i)
            clause(-a, -b, -c)
            clause(a, b, c)

    # Every intermediate problem is a relaxation. Only UNSAT rules out
    # a score. Interruptions, errors and timeouts must never return None.
    while feasible():
        model = solver.get_model()

        def yes(v):
            return model[v - 1] > 0

        refine = [v for v in unresolved if yes(v)]
        if refine:
            sizes = list(map(len, covered))
            for v in refine:
                f, e, rect = unresolved.pop(v)
                for i in f:
                    pending[i].remove(v)
                expand(f, e, rect, v)
            for i, old in enumerate(sizes):
                if len(covered[i]) == old:
                    continue
                clause(-i - 1, *covered[i], *pending[i])
                for j in range(old, len(covered[i])):
                    for earlier in covered[i][:j]:
                        clause(-earlier, -covered[i][j])
            continue

        # Topological sort. A rectangle can run after its holes disappear.
        groups = {
            v: {i for i, w in use.items() if yes(w)}
            for v, (_, _, use) in choices.items()
            if yes(v)
        }
        owner = {i: v for v, g in groups.items() for i in g}
        remaining = set(groups)
        sequence = []
        cleared = set()
        while remaining:
            step = next(
                (v for v in remaining if choices[v][0] - groups[v] <= cleared), None
            )
            if step is None:
                break
            sequence.append(choices[step][1])
            cleared.update(groups[step])
            remaining.remove(step)
        if not remaining:
            if len(cleared) < target or len(sequence) > LIMIT:
                raise ValueError("invalid cover")
            return sequence

        # Forbid a directed cycle of dependencies, not just this entire model.
        path = {}
        v = next(iter(remaining))
        while v not in path:
            hole = next(iter(choices[v][0] - groups[v] - cleared))
            path[v] = hole
            v = owner[hole]
        first = v
        cut = []
        while True:
            i = path[v]
            cut.extend([-v, -choices[owner[i]][2][i]])
            if i in choices[v][2]:
                cut.append(choices[v][2][i])
            v = owner[i]
            if v == first:
                break
        clause(*cut)
    return None


def solve(board, helper):
    if len(board) != 160 or any(d not in "123456789" for d in board):
        raise ValueError("invalid board")
    digits = list(map(int, board))
    cuts = barrier_clauses(digits, helper)
    total = 0
    for upper, digit in enumerate(sorted(digits)):
        total += digit
        if total > TOTAL:
            break
    else:
        upper = 160
    for target in range(upper, 0, -1):
        moves = solve_target(digits, target, cuts)
        if moves is not None:
            return dict(score=target, excludedFrom=target + 1, moves=moves)
    raise ValueError("no playable puzzle")


if __name__ == "__main__":
    print(json.dumps(solve(sys.stdin.read().strip(), sys.argv[1])))
