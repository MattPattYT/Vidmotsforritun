// Set up the physics engine and connect to the page.
const { Engine, Bodies, Body, Composite, Events } = Matter;
const { animate } = anime;

const engine = Engine.create();
engine.gravity.y = 0.7;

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
const pistonX = 86.985;
const pistonStartY = 115.94;
const pistonWidth = 11.23;
const pistonHeight = 6.81;
const pistonOrbitRadius = 2.05;
const pistonOrbit = { angle: 0 };
animate(pistonOrbit, {
  angle: Math.PI * 2,
  duration: 2400,
  ease: "linear",
  loop: true
});
const piston = Bodies.rectangle(pistonX, pistonStartY, pistonWidth, pistonHeight, {
  density: 0.004,
  friction: 0.8,
  restitution: 0,
  inertia: Infinity,
  frictionAir: 0.05
});
const pegRadius = 2.25;
const ballRadius = 1.6;
const cannonBalls = [];
const cannonBallMotion = new Map();
const trailParticles = [];
const SHOT_STUCK_TIME = 3000;

// Create and animate a fading trail particle.
function addTrailParticle(x, y) {
  const particle = { x, y, radius: 1.1, opacity: 0.22 };
  trailParticles.push(particle);
  animate(particle, {
    radius: 0.05,
    opacity: 0,
    duration: 320,
    ease: "linear",
    onComplete: () => {
      const index = trailParticles.indexOf(particle);
      if (index !== -1) trailParticles.splice(index, 1);
    }
  });
}

// Create the ball that starts on the piston.
function createLauncherBall() {
  const ballStartY = piston.position.y - pistonHeight / 2 - 15;
  return Bodies.circle(pistonX, ballStartY, ballRadius, {
    density: 0.0005,
    friction: 0,
    restitution: 0.1
  });
}

let ball = createLauncherBall();

// Build the solid board walls and curved arch.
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

// Create the centered, alternating peg rows.
const pegStates = [];
const pegStateByBodyId = new Map();
const evenRowX = [13, 21, 29, 37, 45, 53, 61, 69];
const oddRowX = [17, 25, 33, 41, 49, 57, 65];
for (let row = 0; row < 10; row++) {
  const xs = row % 2 === 0 ? evenRowX : oddRowX;
  for (const x of xs) {
    const y = 47 + row * 9.2;
    const body = Bodies.circle(x, y, pegRadius, {
      friction: 0,
      restitution: 0.96
    });
    Body.setStatic(body, true);
    const peg = { body, x, y, lit: false, active: true };
    pegStates.push(peg);
    pegStateByBodyId.set(body.id, peg);
  }
}

Composite.add(engine.world, [...walls, piston, ball, ...pegStates.map((peg) => peg.body)]);

// Light a peg when a ball hits it.
Events.on(engine, "collisionStart", (event) => {
  for (const pair of event.pairs) {
    const peg = pegStateByBodyId.get(pair.bodyA.id) || pegStateByBodyId.get(pair.bodyB.id);
    if (peg?.active) peg.lit = true;
  }
});

// Track separate touch or mouse pointers for the piston and cannon.
let pistonPointerId = null;
let cannonPointerId = null;
let cannonHoldTimer = null;
let cannonHoldPoint = null;
let previousTime = 0;
let pegClear = null;

// Convert pointer positions from the screen to board coordinates.
function pointerPosition(event) {
  const rect = board.getBoundingClientRect();
  return {
    x: ((event.clientX - rect.left) / rect.width) * 100,
    y: ((event.clientY - rect.top) / rect.height) * 150
  };
}

// Find points on the cannon's curved track.
function pointOnTrack(angle) {
  return {
    x: mountTrack.x + mountTrack.rx * Math.cos(angle),
    y: mountTrack.y + mountTrack.ry * Math.sin(angle)
  };
}

// Fire a ball in the cannon's current direction.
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
    trailX: shot.position.x,
    trailY: shot.position.y,
    lastMovedAt: performance.now(),
    pegClearStarted: false
  });
  Composite.add(engine.world, shot);
}

// Point the cannon toward a place on the board.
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

// Draw the small semicircle that moves with the cannon.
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

// Handle mouse and touch input for both controls.
canvas.addEventListener("pointerdown", (event) => {
  const point = pointerPosition(event);
  canvas.setPointerCapture(event.pointerId);

  if (Math.abs(point.x - piston.position.x) < 8 && Math.abs(point.y - piston.position.y) < 9) {
    if (pistonPointerId === null) {
      pistonPointerId = event.pointerId;
      Body.setStatic(piston, true);
    }
  } else if (cannonPointerId === null) {
    aimAt(point);
    cannonPointerId = event.pointerId;
    cannonHoldPoint = point;
    cannonHoldTimer = window.setTimeout(() => {
      if (cannonPointerId === event.pointerId) {
        cannonHoldTimer = null;
        aimAt(cannonHoldPoint);
      }
    }, 1000);
  }
});

canvas.addEventListener("pointermove", (event) => {
  const point = pointerPosition(event);
  if (event.pointerId === pistonPointerId) {
    const y = Math.max(pistonStartY, Math.min(136, point.y));
    Body.setPosition(piston, { x: pistonX, y });
    Body.setVelocity(piston, { x: 0, y: 0 });
  } else if (cannonPointerId === event.pointerId) {
    cannonHoldPoint = point;
    if (cannonHoldTimer === null) aimAt(point);
  }
});

function releasePointer(event) {
  if (pistonPointerId === event.pointerId) {
    const compression = piston.position.y - pistonStartY;
    pistonPointerId = null;
    Body.setStatic(piston, false);
    const launchSpeed = compression > 1 ? Math.min(8, 2 + compression * 0.3) : 0;
    Body.setVelocity(piston, { x: 0, y: -launchSpeed });
    return;
  }
  if (cannonPointerId !== event.pointerId) return;

  if (cannonHoldTimer !== null) {
    clearTimeout(cannonHoldTimer);
    aimAt(cannonHoldPoint);
  }
  cannonHoldTimer = null;
  cannonPointerId = null;
  cannonHoldPoint = null;
}

canvas.addEventListener("pointerup", releasePointer);
canvas.addEventListener("pointercancel", releasePointer);

// Draw filled circles used by the pegs, balls, and trail.
function drawCircle(x, y, radius, color) {
  context.beginPath();
  context.arc(x, y, radius, 0, Math.PI * 2);
  context.fillStyle = color;
  context.fill();
}

function drawPeg(peg) {
  if (!peg.active) return;

  context.save();
  drawCircle(peg.x, peg.y, pegRadius + 0.2, "#07142f");
  drawCircle(peg.x, peg.y, pegRadius - 0.17, "#79bdff");
  drawCircle(peg.x, peg.y, pegRadius - 0.7, "#133875");

  if (peg.lit) {
    context.shadowColor = "#83edff";
    context.shadowBlur = 3;
    drawCircle(peg.x, peg.y, pegRadius * 0.42, "#c4fbff");
  } else {
    drawCircle(peg.x - 0.55, peg.y - 0.6, 0.42, "#b7e3ff");
  }
  context.restore();
}

// Start clearing hit pegs after a ball finishes its turn.
function startPegClear(time) {
  if (!pegClear) {
    pegClear = { index: 0, nextAt: time };
  }
}

// Remove hit pegs in order, then decide what happens next.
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

// Show the win or loss message and prepare the replay button.
function showEndOverlay(message) {
  gameState = "ended";
  overlayTitle.textContent = message;
  overlayTitle.hidden = false;
  overlayButton.textContent = "Play Again";
  gameOverlay.hidden = false;
}

// Hide the start screen and begin the game.
function startGame() {
  gameState = "playing";
  gameOverlay.hidden = true;
}

// Reset the board and start a new game.
function restartGame() {
  cannonBalls.forEach((shot) => Composite.remove(engine.world, shot));
  cannonBalls.length = 0;
  cannonBallMotion.clear();
  trailParticles.length = 0;

  if (ball) Composite.remove(engine.world, ball);
  for (const peg of pegStates) {
    Composite.remove(engine.world, peg.body);
    peg.lit = false;
    peg.active = true;
  }
  Composite.add(engine.world, pegStates.map((peg) => peg.body));

  Body.setStatic(piston, false);
  Body.setPosition(piston, { x: pistonX, y: pistonStartY });
  Body.setVelocity(piston, { x: 0, y: 0 });
  Body.setAngle(piston, 0);
  Body.setAngularVelocity(piston, 0);
  ball = createLauncherBall();
  Composite.add(engine.world, ball);

  ballsLeft = 10;
  cannonAngle = Math.PI / 2;
  pegClear = null;
  pistonPointerId = null;
  if (cannonHoldTimer !== null) clearTimeout(cannonHoldTimer);
  cannonHoldTimer = null;
  cannonPointerId = null;
  cannonHoldPoint = null;
  previousTime = 0;
  startGame();
}

// Start a round or replay it when the button is pressed.
overlayButton.addEventListener("click", () => {
  if (gameState === "ready") {
    overlayTitle.hidden = true;
    startGame();
  } else {
    restartGame();
  }
});

// Draw the board, physics objects, and animated details.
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

  const top = piston.position.y + pistonHeight / 2;
  const center = pistonX;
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

  context.strokeRect(piston.position.x - pistonWidth / 2, piston.position.y - pistonHeight / 2, pistonWidth, pistonHeight);
  context.beginPath();
  context.arc(piston.position.x, piston.position.y, 1.55, 0, Math.PI * 2);
  context.stroke();

  context.beginPath();
  context.arc(piston.position.x, piston.position.y, pistonOrbitRadius, 0, Math.PI * 2);
  context.strokeStyle = "#ff3030";
  context.lineWidth = 0.25;
  context.stroke();

  context.beginPath();
  context.arc(
    piston.position.x + Math.cos(pistonOrbit.angle) * pistonOrbitRadius,
    piston.position.y + Math.sin(pistonOrbit.angle) * pistonOrbitRadius,
    0.5,
    0,
    Math.PI * 2
  );
  context.fillStyle = "#ff3030";
  context.fill();

  for (const peg of pegStates) {
    drawPeg(peg);
  }

  for (const particle of trailParticles) {
    drawCircle(particle.x, particle.y, particle.radius, `rgba(255, 255, 255, ${particle.opacity})`);
  }

  if (ball) {
    context.save();
    context.beginPath();
    context.rect(channel.left, channel.top, channel.right - channel.left, channel.bottom - channel.top);
    context.clip();
    drawCircle(ball.position.x, ball.position.y, ballRadius, "#fff");
    context.restore();
  }

  for (const shot of cannonBalls) {
    drawCircle(shot.position.x, shot.position.y, ballRadius, "#fff");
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

// Update physics and redraw the game on every frame.
function frame(time) {
  if (gameState === "playing") {
    const delta = previousTime ? Math.min(time - previousTime, 1000 / 60) : 1000 / 60;
    previousTime = time;
    const substeps = 4;
    const stepDelta = delta / substeps;
    for (let i = 0; i < substeps; i++) {
      if (pistonPointerId === null && piston.position.y > pistonStartY) {
        const compression = piston.position.y - pistonStartY;
        const springForce = compression * 0.00149;
        const dampingForce = Math.max(0, piston.velocity.y) * 0.0039;
        piston.force.y -= (springForce + dampingForce) * piston.mass;
      }

      Body.setPosition(piston, { x: pistonX, y: piston.position.y });
      Body.setAngle(piston, 0);
      Body.setAngularVelocity(piston, 0);

      Engine.update(engine, stepDelta);

      for (const shot of cannonBalls) {
        const motion = cannonBallMotion.get(shot.id);
        const distance = Math.hypot(shot.position.x - motion.trailX, shot.position.y - motion.trailY);
        if (distance > 0.45) {
          addTrailParticle(shot.position.x, shot.position.y);
          motion.trailX = shot.position.x;
          motion.trailY = shot.position.y;
        }
      }

      if (ball && ball.velocity.y < -5.8) {
        Body.setVelocity(ball, { x: 0, y: -5.8 });
      }

      if (pistonPointerId === null && piston.position.y < pistonStartY) {
        Body.setPosition(piston, { x: pistonX, y: pistonStartY });
        Body.setVelocity(piston, { x: 0, y: 0 });
      }
    }

    const restingY = pistonStartY + 0.67;
    if (pistonPointerId === null && Math.abs(piston.position.y - restingY) < 0.2 && Math.abs(piston.velocity.y) < 0.2) {
      Body.setPosition(piston, { x: pistonX, y: restingY });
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
