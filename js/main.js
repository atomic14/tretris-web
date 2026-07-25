/* Wiring: input (DAS/ARR), game loop, HUD, overlays, audio hookup. */
(function () {
  "use strict";

  const DAS_MS = 140; // delay before auto-repeat
  const ARR_MS = 30;  // auto-repeat rate

  const game = new window.Game();
  const renderer = new window.Renderer(game);
  const audio = new window.AudioEngine();

  // ---- HUD ----
  const $ = (id) => document.getElementById(id);
  const overlay = $("overlay"), overlayMsg = $("overlay-msg"), overlaySub = $("overlay-sub");
  const callout = $("callout");
  let best = Number(localStorage.getItem("tetris-best") || 0);
  $("best").textContent = best.toLocaleString();

  function updateHUD() {
    $("score").textContent = game.score.toLocaleString();
    $("level").textContent = game.level;
    $("lines").textContent = game.lines;
    const t = Math.floor(game.playTime);
    $("time").textContent = Math.floor(t / 60) + ":" + String(t % 60).padStart(2, "0");
    if (game.score > best) {
      best = game.score;
      localStorage.setItem("tetris-best", String(best));
      $("best").textContent = best.toLocaleString();
    }
  }

  function showOverlay(msg, sub) {
    overlayMsg.innerHTML = msg;
    overlaySub.textContent = sub || "";
    overlay.classList.remove("hidden");
  }
  function hideOverlay() { overlay.classList.add("hidden"); }

  function showCallout(text) {
    callout.textContent = text;
    callout.classList.remove("show");
    void callout.offsetWidth; // restart animation
    callout.classList.add("show");
  }

  // ---- game events -> audio & fx ----
  game.on("move", () => audio.move());
  game.on("rotate", () => audio.rotate());
  game.on("softdrop", () => audio.softDrop());
  game.on("hold", () => audio.hold());
  game.on("harddrop", (dist) => { audio.hardDrop(); renderer.addShake(3 + Math.min(5, dist * 0.3)); });
  game.on("lock", (n, tspin) => {
    if (tspin) audio.tspin();
    else if (n === 0) audio.lock();
  });
  game.on("clearstart", (rows) => {
    audio.clear(rows.length);
    renderer.flashRows(rows, 300);
    if (rows.length === 4) renderer.addShake(6);
  });
  game.on("perfectclear", () => { audio.perfectClear(); renderer.addShake(8); });
  game.on("callout", (label) => showCallout(label));
  game.on("levelup", (lv) => { audio.levelUp(); audio.setLevel(lv); showCallout("LEVEL " + lv); });
  game.on("start", () => { hideOverlay(); audio.setLevel(1); audio.startMusic(); });
  game.on("pause", () => { audio.stopMusic(); showOverlay("Paused", "P or Esc to resume"); });
  game.on("resume", () => { hideOverlay(); audio.startMusic(); });
  game.on("gameover", () => {
    audio.gameOver();
    const isBest = game.score >= best && game.score > 0;
    showOverlay(
      "Game over" + (isBest ? " — <b>new best!</b>" : ""),
      "Score " + game.score.toLocaleString() + "  ·  " + game.lines + " lines  ·  level " + game.level +
      "\nPress Enter to play again"
    );
  });

  // ---- keyboard input with DAS/ARR ----
  const keys = { left: false, right: false, down: false };
  let dasDir = 0, dasTimer = 0, arrTimer = 0;

  function startDAS(dir) {
    dasDir = dir;
    dasTimer = 0;
    arrTimer = 0;
    game.move(dir);
  }

  function handleAction(action) {
    switch (action) {
      case "left": startDAS(-1); keys.left = true; break;
      case "right": startDAS(1); keys.right = true; break;
      case "down": keys.down = true; break;
      case "cw": game.rotate(1); break;
      case "ccw": game.rotate(-1); break;
      case "flip": game.rotate(2); break;
      case "drop": game.hardDrop(); break;
      case "hold": game.hold(); break;
    }
  }

  const KEYMAP = {
    ArrowLeft: "left", ArrowRight: "right", ArrowDown: "down",
    ArrowUp: "cw", KeyX: "cw", KeyZ: "ccw", ControlLeft: "ccw", ControlRight: "ccw",
    KeyA: "flip", Space: "drop", KeyC: "hold", ShiftLeft: "hold", ShiftRight: "hold",
  };

  document.addEventListener("keydown", (e) => {
    if (e.repeat) { if (KEYMAP[e.code]) e.preventDefault(); return; }

    if (e.code === "Enter" && (game.state === "menu" || game.state === "gameover")) {
      game.start(); e.preventDefault(); return;
    }
    if (e.code === "KeyP" || e.code === "Escape") {
      if (game.state !== "menu" && game.state !== "gameover") game.togglePause();
      e.preventDefault(); return;
    }
    if (e.code === "KeyM") { toggleMute(); return; }
    if (e.code === "KeyR" && game.state !== "menu") { game.start(); return; }

    const action = KEYMAP[e.code];
    if (!action) return;
    e.preventDefault();
    if (game.state !== "playing") return;
    handleAction(action);
  });

  document.addEventListener("keyup", (e) => {
    const action = KEYMAP[e.code];
    if (action === "left") { keys.left = false; if (dasDir === -1) dasDir = keys.right ? 1 : 0; }
    if (action === "right") { keys.right = false; if (dasDir === 1) dasDir = keys.left ? -1 : 0; }
    if (action === "down") keys.down = false;
  });

  window.addEventListener("blur", () => {
    keys.left = keys.right = keys.down = false;
    dasDir = 0;
    if (game.state === "playing") game.togglePause();
  });

  function updateInput(dt) {
    if (dasDir !== 0 && game.state === "playing") {
      dasTimer += dt * 1000;
      if (dasTimer >= DAS_MS) {
        arrTimer += dt * 1000;
        while (arrTimer >= ARR_MS) {
          arrTimer -= ARR_MS;
          if (!game.move(dasDir)) { arrTimer = 0; break; }
        }
      }
    }
  }

  // ---- mute ----
  const muteBtn = $("mute-btn");
  function toggleMute() {
    audio.setMuted(!audio.muted);
    muteBtn.textContent = audio.muted ? "♪ off" : "♪ on";
    muteBtn.classList.toggle("off", audio.muted);
    muteBtn.setAttribute("aria-pressed", String(audio.muted));
  }
  muteBtn.addEventListener("click", (e) => { toggleMute(); e.target.blur(); });

  // ---- touch controls ----
  document.querySelectorAll("#touch-bar button").forEach((btn) => {
    const act = btn.dataset.act;
    const press = (e) => {
      e.preventDefault();
      if (game.state === "menu" || game.state === "gameover") { game.start(); return; }
      if (game.state !== "playing") return;
      if (act === "rotate") game.rotate(1);
      else handleAction(act);
    };
    const release = () => {
      if (act === "left") { keys.left = false; if (dasDir === -1) dasDir = 0; }
      if (act === "right") { keys.right = false; if (dasDir === 1) dasDir = 0; }
      if (act === "down") keys.down = false;
    };
    btn.addEventListener("touchstart", press, { passive: false });
    btn.addEventListener("touchend", release);
    btn.addEventListener("touchcancel", release);
  });

  // tap board to start (mobile & mouse)
  $("overlay").addEventListener("click", () => {
    if (game.state === "menu" || game.state === "gameover") game.start();
    else if (game.state === "paused") game.togglePause();
  });

  // ---- main loop ----
  let last = performance.now();
  function frame(now) {
    const dt = Math.min((now - last) / 1000, 0.1);
    last = now;
    updateInput(dt);
    game.update(dt, keys.down);
    renderer.render(now, dt);
    updateHUD();
    requestAnimationFrame(frame);
  }

  showOverlay("Press <b>Enter</b> to play", "or click / tap here");
  requestAnimationFrame(frame);

  window.__tetris = { game, renderer, audio }; // debug/console handle
})();
