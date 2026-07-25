/* Core game logic: gravity, SRS rotation, scoring, T-spins, line clears. */
(function () {
  "use strict";

  const { PIECES, kicksFor, bagGenerator } = window.Tetromino;

  const LOCK_DELAY_MS = 500;
  const MAX_LOCK_RESETS = 15;
  const CLEAR_ANIM_MS = 300;

  class Game {
    constructor() {
      this.COLS = 10;
      this.ROWS = 20;
      this.HIDDEN = 2;
      this.events = {}; // event name -> [handlers]
      this.reset();
    }

    on(name, fn) { (this.events[name] = this.events[name] || []).push(fn); }
    emit(name, ...args) { (this.events[name] || []).forEach(fn => fn(...args)); }

    reset() {
      const totalRows = this.ROWS + this.HIDDEN;
      this.grid = Array.from({ length: totalRows }, () => new Array(this.COLS).fill(null));
      this.bag = bagGenerator();
      this.queue = [];
      while (this.queue.length < 7) this.queue.push(this.bag.next().value);
      this.piece = null;
      this.holdType = null;
      this.holdUsed = false;
      this.score = 0;
      this.lines = 0;
      this.level = 1;
      this.combo = -1;
      this.backToBack = false;
      this.state = "menu"; // menu | playing | clearing | paused | gameover
      this.dropAcc = 0;
      this.lockTimer = 0;
      this.lockResets = 0;
      this.lastMoveWasRotation = false;
      this.lastKickIndex = 0;
      this.clearTimer = 0;
      this.pendingRows = [];
      this.playTime = 0;
    }

    start() {
      this.reset();
      this.state = "playing";
      this.spawn();
      this.emit("start");
    }

    // ---- gravity speed (guideline curve), seconds per row ----
    gravitySeconds() {
      const lv = Math.min(this.level, 20);
      return Math.pow(0.8 - (lv - 1) * 0.007, lv - 1);
    }

    // ---- piece helpers ----
    pieceCells(piece) {
      const p = piece || this.piece;
      return PIECES[p.type].states[p.rot].map(([x, y]) => [p.x + x, p.y + y]);
    }

    collides(piece) {
      for (const [x, y] of this.pieceCells(piece)) {
        if (x < 0 || x >= this.COLS || y >= this.ROWS + this.HIDDEN) return true;
        if (y >= 0 && this.grid[y][x]) return true;
      }
      return false;
    }

    spawn(type) {
      if (!type) {
        type = this.queue.shift();
        while (this.queue.length < 7) this.queue.push(this.bag.next().value);
      }
      const size = PIECES[type].size;
      this.piece = { type, rot: 0, x: Math.floor((this.COLS - size) / 2), y: 0 };
      this.dropAcc = 0;
      this.lockTimer = 0;
      this.lockResets = 0;
      this.lastMoveWasRotation = false;
      if (this.collides(this.piece)) {
        this.state = "gameover";
        this.piece = null;
        this.emit("gameover");
      }
    }

    isOnGround() {
      if (!this.piece) return false;
      return this.collides({ ...this.piece, y: this.piece.y + 1 });
    }

    ghostY() {
      let y = this.piece.y;
      while (!this.collides({ ...this.piece, y: y + 1 })) y++;
      return y;
    }

    stackHeight() {
      for (let row = 0; row < this.ROWS + this.HIDDEN; row++) {
        if (this.grid[row].some(c => c)) return this.ROWS + this.HIDDEN - row;
      }
      return 0;
    }

    _resetLock() {
      if (this.isOnGround() && this.lockResets < MAX_LOCK_RESETS) {
        this.lockTimer = 0;
        this.lockResets++;
      }
    }

    // ---- player actions ----
    move(dx) {
      if (this.state !== "playing" || !this.piece) return false;
      const moved = { ...this.piece, x: this.piece.x + dx };
      if (this.collides(moved)) return false;
      this.piece = moved;
      this.lastMoveWasRotation = false;
      this._resetLock();
      this.emit("move");
      return true;
    }

    rotate(dir) { // 1 = CW, -1 = CCW, 2 = 180
      if (this.state !== "playing" || !this.piece) return false;
      const from = this.piece.rot;
      const to = (from + dir + 4) % 4;
      const kicks = kicksFor(this.piece.type, from, to);
      for (let i = 0; i < kicks.length; i++) {
        const [dx, dy] = kicks[i];
        // kick tables use +y up; our grid is y-down, so subtract dy
        const test = { ...this.piece, rot: to, x: this.piece.x + dx, y: this.piece.y - dy };
        if (!this.collides(test)) {
          this.piece = test;
          this.lastMoveWasRotation = true;
          this.lastKickIndex = i;
          this._resetLock();
          this.emit("rotate");
          return true;
        }
      }
      return false;
    }

    softDrop() {
      if (this.state !== "playing" || !this.piece) return false;
      const moved = { ...this.piece, y: this.piece.y + 1 };
      if (this.collides(moved)) return false;
      this.piece = moved;
      this.score += 1;
      this.lastMoveWasRotation = false;
      this.emit("softdrop");
      return true;
    }

    hardDrop() {
      if (this.state !== "playing" || !this.piece) return;
      const dist = this.ghostY() - this.piece.y;
      this.piece.y = this.ghostY();
      this.score += dist * 2;
      if (dist > 0) this.lastMoveWasRotation = false;
      this.emit("harddrop", dist);
      this.lockPiece();
    }

    hold() {
      if (this.state !== "playing" || !this.piece || this.holdUsed) return;
      const current = this.piece.type;
      this.holdUsed = true;
      if (this.holdType) {
        const swap = this.holdType;
        this.holdType = current;
        this.spawn(swap);
      } else {
        this.holdType = current;
        this.spawn();
      }
      this.emit("hold");
    }

    // ---- T-spin detection (3-corner rule) ----
    detectTSpin() {
      if (this.piece.type !== "T" || !this.lastMoveWasRotation) return null;
      const cx = this.piece.x + 1, cy = this.piece.y + 1; // T center
      const occupied = ([x, y]) =>
        x < 0 || x >= this.COLS || y >= this.ROWS + this.HIDDEN || (y >= 0 && !!this.grid[y][x]);
      // corners in front of the T's nose, per rotation state (y-down grid)
      const FRONT = [
        [[-1, -1], [1, -1]], // rot 0: points up
        [[1, -1], [1, 1]],   // rot 1: points right
        [[1, 1], [-1, 1]],   // rot 2: points down
        [[-1, 1], [-1, -1]], // rot 3: points left
      ];
      const front = FRONT[this.piece.rot].map(([dx, dy]) => occupied([cx + dx, cy + dy]));
      const all = [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([dx, dy]) => occupied([cx + dx, cy + dy]));
      const total = all.filter(Boolean).length;
      if (total < 3) return null;
      const frontCount = front.filter(Boolean).length;
      // kick index 4 (the far 1x2 kick) upgrades a mini to a full T-spin
      if (frontCount === 2 || this.lastKickIndex === 4) return "full";
      return "mini";
    }

    // ---- locking & line clears ----
    lockPiece() {
      const tspin = this.detectTSpin();
      let aboveField = true;
      for (const [x, y] of this.pieceCells()) {
        if (y >= 0) this.grid[y][x] = this.piece.type;
        if (y >= this.HIDDEN) aboveField = false;
      }
      this.piece = null;
      this.holdUsed = false;

      if (aboveField) { // lock out: piece settled entirely above the visible field
        this.state = "gameover";
        this.emit("gameover");
        return;
      }

      const rows = [];
      for (let y = 0; y < this.ROWS + this.HIDDEN; y++) {
        if (this.grid[y].every(c => c)) rows.push(y);
      }

      this.scoreClear(rows.length, tspin);
      this.emit("lock", rows.length, tspin);

      if (rows.length > 0) {
        this.pendingRows = rows;
        this.state = "clearing";
        this.clearTimer = 0;
        this.emit("clearstart", rows);
      } else {
        this.spawn();
      }
    }

    scoreClear(n, tspin) {
      const lv = this.level;
      let base = 0, difficult = false, label = null;

      if (tspin === "full") {
        base = [400, 800, 1200, 1600][n];
        difficult = n > 0;
        label = ["T-SPIN", "T-SPIN\nSINGLE", "T-SPIN\nDOUBLE", "T-SPIN\nTRIPLE"][n];
      } else if (tspin === "mini") {
        base = [100, 200, 400][n] || 400;
        difficult = n > 0;
        label = n > 0 ? "T-SPIN MINI\n×" + n : "T-SPIN MINI";
      } else if (n > 0) {
        base = [0, 100, 300, 500, 800][n];
        difficult = n === 4;
        label = [null, "SINGLE", "DOUBLE", "TRIPLE", "TETRIS"][n];
      }

      let points = base * lv;
      let b2bApplied = false;
      if (n > 0) {
        if (difficult && this.backToBack) { points = Math.floor(points * 1.5); b2bApplied = true; }
        this.backToBack = difficult;
        this.combo++;
        if (this.combo > 0) points += 50 * this.combo * lv;
      } else {
        this.combo = -1;
        if (tspin) this.backToBack = true; // T-spin with no lines keeps B2B alive
      }

      // perfect clear bonus
      if (n > 0) {
        const willBeEmpty = this.grid.every((row, y) =>
          row.every(c => !c) || this.grid[y].every(c => c));
        if (willBeEmpty) {
          points += [0, 800, 1200, 1800, 2000][n] * lv;
          label = "PERFECT\nCLEAR!";
          this.emit("perfectclear");
        }
      }

      this.score += points;
      if (label && (n > 0 || tspin)) {
        this.emit("callout", label + (b2bApplied ? "\nBACK-TO-BACK" : "") +
          (this.combo > 1 ? "\n" + this.combo + " COMBO" : ""));
      }

      if (n > 0) {
        this.lines += n;
        const newLevel = Math.floor(this.lines / 10) + 1;
        if (newLevel > this.level) {
          this.level = newLevel;
          this.emit("levelup", newLevel);
        }
      }
    }

    finishClear() {
      // remove full rows, add empty rows on top
      this.grid = this.grid.filter((_, y) => !this.pendingRows.includes(y));
      while (this.grid.length < this.ROWS + this.HIDDEN) {
        this.grid.unshift(new Array(this.COLS).fill(null));
      }
      this.pendingRows = [];
      this.state = "playing";
      this.spawn();
    }

    // ---- per-frame update ----
    update(dt, softDropHeld) {
      if (this.state === "clearing") {
        this.clearTimer += dt * 1000;
        if (this.clearTimer >= CLEAR_ANIM_MS) this.finishClear();
        return;
      }
      if (this.state !== "playing" || !this.piece) return;

      this.playTime += dt;

      if (this.isOnGround()) {
        this.lockTimer += dt * 1000;
        if (this.lockTimer >= LOCK_DELAY_MS) this.lockPiece();
        return;
      }
      this.lockTimer = 0;

      const interval = softDropHeld
        ? Math.min(this.gravitySeconds() / 20, 0.05)
        : this.gravitySeconds();
      this.dropAcc += dt;
      while (this.dropAcc >= interval) {
        this.dropAcc -= interval;
        if (!this.collides({ ...this.piece, y: this.piece.y + 1 })) {
          this.piece.y++;
          if (softDropHeld) { this.score += 1; this.emit("softdrop"); }
        } else break;
      }
    }

    togglePause() {
      if (this.state === "playing" || this.state === "clearing") {
        this._pausedFrom = this.state;
        this.state = "paused";
        this.emit("pause");
      } else if (this.state === "paused") {
        this.state = this._pausedFrom || "playing";
        this.emit("resume");
      }
    }
  }

  window.Game = Game;
})();
