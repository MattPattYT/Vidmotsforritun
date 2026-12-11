const { Engine, Bodies, Body, Composite, Events } = Matter;

const engine = Engine.create();
engine.gravity.y = 0.5;

const board = document.getElementById("board");
const canvas = document.getElementById("physics");
const context = canvas.getContext("2d");
const gameOverlay = document.getElementById("game-overlay");
const overlayTitle = document.getElementById("overlay-title");
const overlayButton = document.getElementById("overlay-button");

const channel = { left: 79.39, right: 94.36, top: 71.37, bottom: 144.56 };
const boardArch = { x: 41.46, y: 36.46, rx: 36.04, ry: 31.04 };
const mountTrack = { x: 41.5, y: 6.89, rx: 10.22, ry: 8.44 };
const tinyArcHalfWidth = 3.5;
const CANNON_LAUNCH_SPEED = 3.6;
let cannonAngle = Math.PI / 2;
let ballsLeft = 10;
let gameState = "ready";
const pistonStartY = 115.94;
const piston = Bodies.rectangle(86.985, pistonStartY, 11.23, 6.81, {
  density: 0.004,
  friction: 0.8,
  restitution: 0,
  inertia: Infinity,
  frictionAir: 0.05
});
const pegRadius = 2.25;
const ballRadius = 1.6;
let ball = null;
const cannonBalls = [];
const cannonBallMotion = new Map();
const SHOT_STUCK_TIME = 3000;

function createLauncherBall() {
  const pistonTop = piston.position.y - 6.81 / 2;
  const ballStartY = pistonTop - 15;
  return Bodies.circle(86.985, ballStartY, ballRadius, {
    density: 0.0005,
    friction: 0,
    restitution: 0.1
  });
}

ball = createLauncherBall();

const wallThickness = 1;
const walls = [
  Bodies.rectangle(channel.left, (channel.top + channel.bottom) / 2, wallThickness, channel.bottom - channel.top),
  Bodies.rectangle(channel.right, (channel.top + channel.bottom) / 2, wallThickness, channel.bottom - channel.top),
  Bodies.rectangle((channel.left + channel.right) / 2, channel.bottom, channel.right - channel.left, wallThickness),
  Bodies.rectangle(5.42, 90.5, wallThickness, 108),
  Bodies.rectangle(77.5, 90.5, wallThickness, 108)
];

const archSegments = [];
const archSegmentCount = 40;
function pointOnBoardArch(angle) {
  return {
    x: boardArch.x + boardArch.rx * Math.cos(angle),
    y: boardArch.y - boardArch.ry * Math.sin(angle)
  };
}

for (let i = 0; i < archSegmentCount; i++) {
  const start = pointOnBoardArch((Math.PI * i) / archSegmentCount);
  const end = pointOnBoardArch((Math.PI * (i + 1)) / archSegmentCount);
  const centerX = (start.x + end.x) / 2;
  const centerY = (start.y + end.y) / 2;
  const length = Math.hypot(end.x - start.x, end.y - start.y);
  const angle = Math.atan2(end.y - start.y, end.x - start.x);
  archSegments.push(Bodies.rectangle(centerX, centerY, length + 0.25, 1.2, {
    angle,
    friction: 0,
    restitution: 0.75
  }));
}
walls.push(...archSegments);
walls.forEach((wall) => Body.setStatic(wall, true));

const pegStates = [];
const pegStateByBodyId = new Map();
const evenRowX = [13, 21, 29, 37, 45, 53, 61, 69];
const oddRowX = [17, 25, 33, 41, 49, 57, 65];
for (let row = 0; row < 10; row++) {
  const xs = row % 2 === 0 ? evenRowX : oddRowX;
  for (const x of xs) {
    const body = Bodies.circle(x, 47 + row * 9.2, pegRadius, {
      label: "peg",
      friction: 0,
      restitution: 0.96
    });
    Body.setStatic(body, true);
    const peg = { body, x, y: 47 + row * 9.2, lit: false, active: true };
    pegStates.push(peg);
    pegStateByBodyId.set(body.id, peg);
  }
}

Composite.add(engine.world, [...walls, piston, ball, ...pegStates.map((peg) => peg.body)]);

Events.on(engine, "collisionStart", (event) => {
  for (const pair of event.pairs) {
    const pegA = pegStateByBodyId.get(pair.bodyA.id);
    const pegB = pegStateByBodyId.get(pair.bodyB.id);
    if (pegA?.active) pegA.lit = true;
    if (pegB?.active) pegB.lit = true;
  }
});

let dragging = false;
let previousTime = 0;
let pegClear = null;

function pointerPosition(event) {
  const rect = board.getBoundingClientRect();
  return {
    x: ((event.clientX - rect.left) / rect.width) * 100,
    y: ((event.clientY - rect.top) / rect.height) * 150
  };
}

function pointOnTrack(angle) {
  return {
    x: mountTrack.x + mountTrack.rx * Math.cos(angle),
    y: mountTrack.y + mountTrack.ry * Math.sin(angle)
  };
}

function fireCannonBall() {
  const start = pointOnTrack(cannonAngle);
  let directionX = Math.cos(cannonAngle) / mountTrack.rx;
  let directionY = Math.sin(cannonAngle) / mountTrack.ry;
  const directionLength = Math.hypot(directionX, directionY);
  directionX /= directionLength;
  directionY /= directionLength;

  const muzzleDistance = tinyArcHalfWidth + ballRadius + 0.5;
  const shot = Bodies.circle(
    start.x + directionX * muzzleDistance,
    start.y + directionY * muzzleDistance,
    ballRadius,
    { density: 0.0005, friction: 0, restitution: 0.75 }
  );
  Body.setVelocity(shot, {
    x: directionX * CANNON_LAUNCH_SPEED,
    y: directionY * CANNON_LAUNCH_SPEED
  });
  cannonBalls.push(shot);
  cannonBallMotion.set(shot.id, {
    x: shot.position.x,
    y: shot.position.y,
    lastMovedAt: performance.now(),
    pegClearStarted: false
  });
  Composite.add(engine.world, shot);
}

function aimAt(point) {
  const dx = point.x - mountTrack.x;
  const dy = point.y - mountTrack.y;
  let angle;

  if (Math.abs(dx) < 0.001 && Math.abs(dy) < 0.001) {
    angle = Math.PI / 2;
  } else if (dx >= 0) {
    angle = Math.atan2(dy / mountTrack.ry, dx / mountTrack.rx);
  } else {
    angle = Math.PI - Math.atan2(dy / mountTrack.ry, Math.abs(dx) / mountTrack.rx);
  }

  const endMargin = tinyArcHalfWidth / mountTrack.rx;
  cannonAngle = Math.max(endMargin, Math.min(Math.PI - endMargin, angle));
}

function drawTinyArc(angle, halfWidth) {
  const left = pointOnTrack(angle + halfWidth / mountTrack.rx);
  const right = pointOnTrack(angle - halfWidth / mountTrack.rx);
  const middleX = (left.x + right.x) / 2;
  const middleY = (left.y + right.y) / 2;
  const radius = Math.hypot(right.x - left.x, right.y - left.y) / 2;
  const startAngle = Math.atan2(left.y - middleY, left.x - middleX);
  let normalX = Math.cos(angle) / mountTrack.rx;
  let normalY = Math.sin(angle) / mountTrack.ry;
  const normalLength = Math.hypot(normalX, normalY);
  normalX /= normalLength;
  normalY /= normalLength;

  const clockwiseX = Math.cos(startAngle + Math.PI / 2);
  const clockwiseY = Math.sin(startAngle + Math.PI / 2);
  const clockwise = clockwiseX * normalX + clockwiseY * normalY > 0;
  const endAngle = startAngle + (clockwise ? Math.PI : -Math.PI);

  context.beginPath();
  context.arc(middleX, middleY, radius, startAngle, endAngle, !clockwise);
  context.stroke();
}

canvas.addEventListener("pointerdown", (event) => {
  const point = pointerPosition(event);
  if (Math.abs(point.x - piston.position.x) < 8 && Math.abs(point.y - piston.position.y) < 9) {
    dragging = true;
    Body.setStatic(piston, true);
    canvas.setPointerCapture(event.pointerId);
  } else {
    aimAt(point);
  }
});

canvas.addEventListener("pointermove", (event) => {
  if (!dragging) return;
  const point = pointerPosition(event);
  const y = Math.max(pistonStartY, Math.min(136, point.y));
  Body.setPosition(piston, { x: 86.985, y });
  Body.setVelocity(piston, { x: 0, y: 0 });
});

function releasePiston() {
  if (!dragging) return;
  const compression = piston.position.y - pistonStartY;
  dragging = false;
  Body.setStatic(piston, false);
  const launchSpeed = compression > 1 ? Math.min(8, 2 + compression * 0.3) : 0;
  Body.setVelocity(piston, { x: 0, y: -launchSpeed });
}

canvas.addEventListener("pointerup", releasePiston);
canvas.addEventListener("pointercancel", releasePiston);

function drawPeg(peg) {
  if (!peg.active) return;

  context.save();
  context.beginPath();
  context.arc(peg.x, peg.y, pegRadius + 0.2, 0, Math.PI * 2);
  context.fillStyle = "#07142f";
  context.fill();

  context.beginPath();
  context.arc(peg.x, peg.y, pegRadius - 0.17, 0, Math.PI * 2);
  context.fillStyle = "#79bdff";
  context.fill();

  context.beginPath();
  context.arc(peg.x, peg.y, pegRadius - 0.7, 0, Math.PI * 2);
  context.fillStyle = "#133875";
  context.fill();

  if (peg.lit) {
    context.shadowColor = "#83edff";
    context.shadowBlur = 3;
    context.beginPath();
  context.arc(peg.x, peg.y, pegRadius * 0.42, 0, Math.PI * 2);
    context.fillStyle = "#c4fbff";
    context.fill();
  } else {
    context.beginPath();
    context.arc(peg.x - 0.55, peg.y - 0.6, 0.42, 0, Math.PI * 2);
    context.fillStyle = "#b7e3ff";
    context.fill();
  }
  context.restore();
}

function startPegClear(time) {
  if (!pegClear) {
    pegClear = { index: 0, nextAt: time };
  }
}

function updatePegClear(time) {
  if (!pegClear || time < pegClear.nextAt) return;

  while (pegClear.index < pegStates.length) {
    const peg = pegStates[pegClear.index++];
    if (!peg.active || !peg.lit) continue;

    peg.active = false;
    Composite.remove(engine.world, peg.body);
    pegClear.nextAt = time + 35;
    return;
  }

  pegClear = null;

  const pegsRemain = pegStates.some((peg) => peg.active);
  if (!pegsRemain) {
    showEndOverlay("You Win!");
  } else if (ballsLeft === 0) {
    showEndOverlay("Game Over");
  } else if (!ball) {
    ball = createLauncherBall();
    Composite.add(engine.world, ball);
  }
}

function showEndOverlay(message) {
  gameState = "ended";
  overlayTitle.textContent = message;
  overlayTitle.hidden = false;
  overlayButton.textContent = "Play Again";
  gameOverlay.hidden = false;
}

function startGame() {
  gameState = "playing";
  gameOverlay.hidden = true;
}

function restartGame() {
  cannonBalls.forEach((shot) => Composite.remove(engine.world, shot));
  cannonBalls.length = 0;
  cannonBallMotion.clear();

  if (ball) Composite.remove(engine.world, ball);
  for (const peg of pegStates) {
    Composite.remove(engine.world, peg.body);
    peg.lit = false;
    peg.active = true;
  }
  Composite.add(engine.world, pegStates.map((peg) => peg.body));

  Body.setStatic(piston, false);
  Body.setPosition(piston, { x: 86.985, y: pistonStartY });
  Body.setVelocity(piston, { x: 0, y: 0 });
  Body.setAngle(piston, 0);
  Body.setAngularVelocity(piston, 0);
  ball = createLauncherBall();
  Composite.add(engine.world, ball);

  ballsLeft = 10;
  pegClear = null;
  dragging = false;
  previousTime = 0;
  startGame();
}

overlayButton.addEventListener("click", () => {
  if (gameState === "ready") {
    overlayTitle.hidden = true;
    startGame();
  } else {
    restartGame();
  }
});

function draw() {
  const rect = canvas.getBoundingClientRect();
  const pixelRatio = window.devicePixelRatio || 1;
  const width = Math.round(rect.width * pixelRatio);
  const height = Math.round(rect.height * pixelRatio);
  if (canvas.width !== width || canvas.height !== height) {
    canvas.width = width;
    canvas.height = height;
  }

  const scale = Math.min(width / 100, height / 150);
  const offsetX = (width - 100 * scale) / 2;
  const offsetY = (height - 150 * scale) / 2;
  context.setTransform(scale, 0, 0, scale, offsetX, offsetY);
  context.clearRect(0, 0, 100, 150);

  context.fillStyle = "#000";
  context.fillRect(channel.left, channel.top, channel.right - channel.left, channel.bottom - channel.top);
  context.strokeStyle = "#fff";
  context.lineWidth = 1;
  context.strokeRect(channel.left, channel.top, channel.right - channel.left, channel.bottom - channel.top);

  const top = piston.position.y + 3.405;
  const center = 86.985;
  const turns = 7;
  const step = (channel.bottom - top) / (turns * 2 + 1);
  let previousX = center;

  context.beginPath();
  context.moveTo(center, top);
  for (let i = 0; i < turns * 2; i++) {
    const y = top + step * i;
    const nextX = i % 2 === 0 ? 82.5 : 91.47;
    context.bezierCurveTo(
      previousX, y + step * 0.35,
      nextX, y + step * 0.65,
      nextX, y + step
    );
    previousX = nextX;
  }
  context.bezierCurveTo(
    previousX, channel.bottom - step * 0.35,
    center, channel.bottom - step * 0.35,
    center, channel.bottom
  );
  context.stroke();

  context.strokeRect(piston.position.x - 11.23 / 2, piston.position.y - 6.81 / 2, 11.23, 6.81);
  context.beginPath();
  context.arc(piston.position.x, piston.position.y, 1.55, 0, Math.PI * 2);
  context.stroke();

  for (const peg of pegStates) {
    drawPeg(peg);
  }

  if (ball) {
    context.save();
    context.beginPath();
    context.rect(channel.left, channel.top, channel.right - channel.left, channel.bottom - channel.top);
    context.clip();
    context.beginPath();
    context.arc(ball.position.x, ball.position.y, ballRadius, 0, Math.PI * 2);
    context.fillStyle = "#fff";
    context.fill();
    context.restore();
  }

  for (const shot of cannonBalls) {
    context.beginPath();
    context.arc(shot.position.x, shot.position.y, ballRadius, 0, Math.PI * 2);
    context.fillStyle = "#fff";
    context.fill();
  }

  context.strokeStyle = "#fff";
  context.strokeRect(channel.left, channel.top, channel.right - channel.left, channel.bottom - channel.top);

  context.lineWidth = 1;
  drawTinyArc(cannonAngle, tinyArcHalfWidth);

  context.fillStyle = "#fff";
  context.font = "10px Consolas, monospace";
  context.textAlign = "center";
  context.direction = "ltr";
  context.textBaseline = "middle";
  context.fillText(String(ballsLeft), 83.875, 15.97);
}

function frame(time) {
  if (gameState === "playing") {
    const delta = previousTime ? Math.min(time - previousTime, 1000 / 60) : 1000 / 60;
    previousTime = time;

    const substeps = 4;
    const stepDelta = delta / substeps;
    for (let i = 0; i < substeps; i++) {
      if (!dragging && piston.position.y > pistonStartY) {
        const compression = piston.position.y - pistonStartY;
        const springForce = compression * 0.00149;
        const dampingForce = Math.max(0, piston.velocity.y) * 0.0039;
        piston.force.y -= (springForce + dampingForce) * piston.mass;
      }

      Body.setPosition(piston, { x: 86.985, y: piston.position.y });
      Body.setAngle(piston, 0);
      Body.setAngularVelocity(piston, 0);

      Engine.update(engine, stepDelta);

      if (ball && ball.velocity.y < -5.8) {
        Body.setVelocity(ball, { x: 0, y: -5.8 });
      }

      if (!dragging && piston.position.y < pistonStartY) {
        Body.setPosition(piston, { x: 86.985, y: pistonStartY });
        Body.setVelocity(piston, { x: 0, y: 0 });
      }
    }

    const restingY = pistonStartY + 0.67;
    if (!dragging && Math.abs(piston.position.y - restingY) < 0.2 && Math.abs(piston.velocity.y) < 0.2) {
      Body.setPosition(piston, { x: 86.985, y: restingY });
      Body.setVelocity(piston, { x: 0, y: 0 });
    }

    if (ball && ball.position.y + ballRadius < channel.top) {
      Composite.remove(engine.world, ball);
      ball = null;
      fireCannonBall();
    }

    for (let i = cannonBalls.length - 1; i >= 0; i--) {
      const shot = cannonBalls[i];
      const motion = cannonBallMotion.get(shot.id);
      const movedDistance = Math.hypot(shot.position.x - motion.x, shot.position.y - motion.y);
      if (movedDistance > 0.05) {
        motion.x = shot.position.x;
        motion.y = shot.position.y;
        motion.lastMovedAt = time;
      }

      const fellOut = shot.position.y - ballRadius > 144.58;
      const gotStuck = time - motion.lastMovedAt >= SHOT_STUCK_TIME;
      if (fellOut) {
        Composite.remove(engine.world, shot);
        cannonBallMotion.delete(shot.id);
        cannonBalls.splice(i, 1);
        ballsLeft = Math.max(0, ballsLeft - 1);
        startPegClear(time);
      } else if (gotStuck && !motion.pegClearStarted) {
        motion.pegClearStarted = true;
        startPegClear(time);
      }
    }

    updatePegClear(time);
  }

  draw();
  requestAnimationFrame(frame);
}

requestAnimationFrame(frame);
