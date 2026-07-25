/* Canvas rendering: playfield, ghost, hold/next previews, particles, shake. */
(function () {
  "use strict";

  const { PIECES } = window.Tetromino;
  const CELL = 30; // CSS pixels per cell

  function scaleForDPR(canvas) {
    const dpr = window.devicePixelRatio || 1;
    const w = canvas.width, h = canvas.height;
    canvas.style.width = w + "px";
    canvas.style.height = h + "px";
    canvas.width = w * dpr;
    canvas.height = h * dpr;
    const ctx = canvas.getContext("2d");
    ctx.scale(dpr, dpr);
    return ctx;
  }

  function shade(hex, amt) {
    const n = parseInt(hex.slice(1), 16);
    const r = Math.min(255, Math.max(0, (n >> 16) + amt));
    const g = Math.min(255, Math.max(0, ((n >> 8) & 0xff) + amt));
    const b = Math.min(255, Math.max(0, (n & 0xff) + amt));
    return `rgb(${r},${g},${b})`;
  }

  class Renderer {
    constructor(game) {
      this.game = game;
      this.boardCtx = scaleForDPR(document.getElementById("board"));
      this.fxCtx = scaleForDPR(document.getElementById("fx"));
      this.holdCtx = scaleForDPR(document.getElementById("hold"));
      this.nextCtx = scaleForDPR(document.getElementById("next"));
      this.particles = [];
      this.shake = 0;
      this.clearFlash = null; // { rows: [...], until: timestamp }
    }

    // ---- effects API (called by game) ----
    addShake(amount) { this.shake = Math.min(10, this.shake + amount); }

    flashRows(rows, durationMs) {
      this.clearFlash = { rows, until: performance.now() + durationMs };
      for (const row of rows) {
        for (let x = 0; x < this.game.COLS; x++) {
          const color = this.game.grid[row][x] ? PIECES[this.game.grid[row][x]].color : "#fff";
          for (let i = 0; i < 3; i++) {
            this.particles.push({
              x: (x + 0.5) * CELL,
              y: (row - this.game.HIDDEN + 0.5) * CELL,
              vx: (Math.random() - 0.5) * 260,
              vy: -Math.random() * 200 - 40,
              life: 0.6 + Math.random() * 0.4,
              age: 0,
              color,
              size: 2 + Math.random() * 3,
            });
          }
        }
      }
    }

    // ---- per-frame drawing ----
    drawCell(ctx, px, py, color, size, ghost) {
      const s = size || CELL;
      if (ghost) {
        ctx.strokeStyle = color;
        ctx.globalAlpha = 0.35;
        ctx.lineWidth = 2;
        ctx.strokeRect(px + 2, py + 2, s - 4, s - 4);
        ctx.globalAlpha = 1;
        return;
      }
      ctx.fillStyle = color;
      ctx.fillRect(px + 1, py + 1, s - 2, s - 2);
      // bevel: light top edge, dark bottom edge, inner sheen
      ctx.fillStyle = shade(color, 70);
      ctx.fillRect(px + 1, py + 1, s - 2, 3);
      ctx.fillStyle = shade(color, -60);
      ctx.fillRect(px + 1, py + s - 4, s - 2, 3);
      ctx.fillStyle = "rgba(255,255,255,0.14)";
      ctx.fillRect(px + 3, py + 5, s - 6, (s - 8) / 2);
    }

    render(now, dt) {
      const g = this.game;
      const ctx = this.boardCtx;
      const W = g.COLS * CELL, H = g.ROWS * CELL;

      ctx.save();
      if (this.shake > 0.1) {
        ctx.translate((Math.random() - 0.5) * this.shake, (Math.random() - 0.5) * this.shake);
        this.shake *= Math.pow(0.001, dt); // fast decay
      } else this.shake = 0;

      ctx.clearRect(-10, -10, W + 20, H + 20);

      // subtle grid
      ctx.strokeStyle = "rgba(255,255,255,0.045)";
      ctx.lineWidth = 1;
      ctx.beginPath();
      for (let x = 1; x < g.COLS; x++) { ctx.moveTo(x * CELL + 0.5, 0); ctx.lineTo(x * CELL + 0.5, H); }
      for (let y = 1; y < g.ROWS; y++) { ctx.moveTo(0, y * CELL + 0.5); ctx.lineTo(W, y * CELL + 0.5); }
      ctx.stroke();

      // settled stack
      const flash = this.clearFlash && now < this.clearFlash.until ? this.clearFlash : null;
      if (this.clearFlash && !flash) this.clearFlash = null;
      for (let row = g.HIDDEN; row < g.HIDDEN + g.ROWS; row++) {
        for (let x = 0; x < g.COLS; x++) {
          const type = g.grid[row][x];
          if (!type) continue;
          const py = (row - g.HIDDEN) * CELL;
          if (flash && flash.rows.includes(row)) {
            const blink = Math.floor(now / 60) % 2 === 0;
            ctx.fillStyle = blink ? "#ffffff" : "rgba(255,255,255,0.25)";
            ctx.fillRect(x * CELL + 1, py + 1, CELL - 2, CELL - 2);
          } else {
            this.drawCell(ctx, x * CELL, py, PIECES[type].color);
          }
        }
      }

      if (g.piece && g.state === "playing") {
        // ghost
        const gy = g.ghostY();
        for (const [cx, cy] of g.pieceCells()) {
          const y = cy - g.piece.y + gy;
          if (y >= g.HIDDEN) this.drawCell(ctx, cx * CELL, (y - g.HIDDEN) * CELL, PIECES[g.piece.type].color, CELL, true);
        }
        // active piece with lock-delay pulse
        const onGround = g.isOnGround();
        ctx.globalAlpha = onGround ? 0.75 + 0.25 * Math.sin(now / 60) : 1;
        for (const [cx, cy] of g.pieceCells()) {
          if (cy >= g.HIDDEN) this.drawCell(ctx, cx * CELL, (cy - g.HIDDEN) * CELL, PIECES[g.piece.type].color);
        }
        ctx.globalAlpha = 1;
      }

      // danger tint when the stack is high
      if (g.stackHeight() > g.ROWS - 5 && g.state === "playing") {
        ctx.fillStyle = "rgba(255,40,60,0.06)";
        ctx.fillRect(0, 0, W, H);
      }
      ctx.restore();

      this.renderParticles(dt);
      this.renderHold();
      this.renderNext();
    }

    renderParticles(dt) {
      const ctx = this.fxCtx;
      const g = this.game;
      ctx.clearRect(0, 0, g.COLS * CELL, g.ROWS * CELL);
      this.particles = this.particles.filter(p => (p.age += dt) < p.life);
      for (const p of this.particles) {
        p.x += p.vx * dt;
        p.y += p.vy * dt;
        p.vy += 500 * dt;
        ctx.globalAlpha = 1 - p.age / p.life;
        ctx.fillStyle = p.color;
        ctx.fillRect(p.x, p.y, p.size, p.size);
      }
      ctx.globalAlpha = 1;
    }

    renderPreview(ctx, type, cx, cy, cell) {
      const piece = PIECES[type];
      const cells = piece.states[0];
      let minX = 4, maxX = 0, minY = 4, maxY = 0;
      for (const [x, y] of cells) {
        minX = Math.min(minX, x); maxX = Math.max(maxX, x);
        minY = Math.min(minY, y); maxY = Math.max(maxY, y);
      }
      const ox = cx - ((maxX + minX + 1) / 2) * cell;
      const oy = cy - ((maxY + minY + 1) / 2) * cell;
      for (const [x, y] of cells) this.drawCell(ctx, ox + x * cell, oy + y * cell, piece.color, cell);
    }

    renderHold() {
      const ctx = this.holdCtx;
      ctx.clearRect(0, 0, 120, 90);
      if (!this.game.holdType) return;
      ctx.globalAlpha = this.game.holdUsed ? 0.35 : 1;
      this.renderPreview(ctx, this.game.holdType, 60, 45, 22);
      ctx.globalAlpha = 1;
    }

    renderNext() {
      const ctx = this.nextCtx;
      ctx.clearRect(0, 0, 120, 330);
      const queue = this.game.queue.slice(0, 5);
      queue.forEach((type, i) => {
        this.renderPreview(ctx, type, 60, 38 + i * 64, i === 0 ? 22 : 18);
      });
    }
  }

  window.Renderer = Renderer;
  window.CELL = CELL;
})();
