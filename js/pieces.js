/* Tetromino definitions, SRS rotation states and wall-kick data. */
(function () {
  "use strict";

  // Each piece: 4 rotation states, each a list of [x, y] cells inside its
  // bounding matrix (3x3 for JLSTZ/T, 4x4 for I, 2x2 for O). y grows downward.
  function rotationsFrom(matrix, size) {
    const states = [];
    let cells = [];
    for (let y = 0; y < size; y++)
      for (let x = 0; x < size; x++)
        if (matrix[y][x]) cells.push([x, y]);
    for (let r = 0; r < 4; r++) {
      states.push(cells.map(c => c.slice()));
      // rotate clockwise: (x, y) -> (size-1-y, x)
      cells = cells.map(([x, y]) => [size - 1 - y, x]);
    }
    return states;
  }

  const PIECES = {
    I: {
      size: 4,
      color: "#00e5ff",
      states: rotationsFrom([
        [0, 0, 0, 0],
        [1, 1, 1, 1],
        [0, 0, 0, 0],
        [0, 0, 0, 0],
      ], 4),
    },
    O: {
      size: 2,
      color: "#ffd500",
      states: rotationsFrom([
        [1, 1],
        [1, 1],
      ], 2),
    },
    T: {
      size: 3,
      color: "#b968ff",
      states: rotationsFrom([
        [0, 1, 0],
        [1, 1, 1],
        [0, 0, 0],
      ], 3),
    },
    S: {
      size: 3,
      color: "#52e788",
      states: rotationsFrom([
        [0, 1, 1],
        [1, 1, 0],
        [0, 0, 0],
      ], 3),
    },
    Z: {
      size: 3,
      color: "#ff4d6d",
      states: rotationsFrom([
        [1, 1, 0],
        [0, 1, 1],
        [0, 0, 0],
      ], 3),
    },
    J: {
      size: 3,
      color: "#4d7cff",
      states: rotationsFrom([
        [1, 0, 0],
        [1, 1, 1],
        [0, 0, 0],
      ], 3),
    },
    L: {
      size: 3,
      color: "#ff9430",
      states: rotationsFrom([
        [0, 0, 1],
        [1, 1, 1],
        [0, 0, 0],
      ], 3),
    },
  };

  // SRS wall kicks, published convention (+y is UP — negate y when applying
  // to a y-down grid). Keyed by "from>to" rotation state (0=spawn,1=R,2=180,3=L).
  const KICKS_JLSTZ = {
    "0>1": [[0, 0], [-1, 0], [-1, 1], [0, -2], [-1, -2]],
    "1>0": [[0, 0], [1, 0], [1, -1], [0, 2], [1, 2]],
    "1>2": [[0, 0], [1, 0], [1, -1], [0, 2], [1, 2]],
    "2>1": [[0, 0], [-1, 0], [-1, 1], [0, -2], [-1, -2]],
    "2>3": [[0, 0], [1, 0], [1, 1], [0, -2], [1, -2]],
    "3>2": [[0, 0], [-1, 0], [-1, -1], [0, 2], [-1, 2]],
    "3>0": [[0, 0], [-1, 0], [-1, -1], [0, 2], [-1, 2]],
    "0>3": [[0, 0], [1, 0], [1, 1], [0, -2], [1, -2]],
  };
  const KICKS_I = {
    "0>1": [[0, 0], [-2, 0], [1, 0], [-2, -1], [1, 2]],
    "1>0": [[0, 0], [2, 0], [-1, 0], [2, 1], [-1, -2]],
    "1>2": [[0, 0], [-1, 0], [2, 0], [-1, 2], [2, -1]],
    "2>1": [[0, 0], [1, 0], [-2, 0], [1, -2], [-2, 1]],
    "2>3": [[0, 0], [2, 0], [-1, 0], [2, 1], [-1, -2]],
    "3>2": [[0, 0], [-2, 0], [1, 0], [-2, -1], [1, 2]],
    "3>0": [[0, 0], [1, 0], [-2, 0], [1, -2], [-2, 1]],
    "0>3": [[0, 0], [-1, 0], [2, 0], [-1, 2], [2, -1]],
  };
  // Simple kick set for 180° rotations.
  const KICKS_180 = [[0, 0], [1, 0], [-1, 0], [0, 1], [0, -1]];

  function kicksFor(type, from, to) {
    if (type === "O") return [[0, 0]];
    if ((from + 2) % 4 === to) return KICKS_180;
    const table = type === "I" ? KICKS_I : KICKS_JLSTZ;
    return table[from + ">" + to];
  }

  // 7-bag randomizer.
  function* bagGenerator() {
    const types = Object.keys(PIECES);
    while (true) {
      const bag = types.slice();
      for (let i = bag.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [bag[i], bag[j]] = [bag[j], bag[i]];
      }
      yield* bag;
    }
  }

  window.Tetromino = { PIECES, kicksFor, bagGenerator };
})();
