import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
  CIRCLE_RADIUS,
  DURATION_MS,
  clamp,
  createGame,
  getScore,
  isInside,
  isOver,
  isSuccess,
  updateGame
} from '../services/minigame.js';

// Tests unitaires des règles du mini-jeu : pas d'app, de WebSocket ni de base de données.

const NO_TILT = { x: 0, y: 0 };

// Une partie au centre et sans dérive, à modifier selon le test
function gameWith(changes = {}) {
  return { x: 0, y: 0, drift: { x: 0, y: 0 }, nextDriftAt: Infinity, elapsedMs: 0, insideMs: 0, ...changes };
}

describe('createGame', function () {
  it('should start outside the circle, with nothing elapsed', function () {
    for (const value of [0, 0.3, 0.7, 0.99]) {
      const game = createGame(() => value);

      assert.equal(isInside(game), false);
      assert.equal(game.elapsedMs, 0);
      assert.equal(game.insideMs, 0);
    }
  });
});

describe('updateGame', function () {
  it('should move the heart on x with the creator and on y with the guest', function () {
    const game = gameWith();

    updateGame(game, { x: 1, y: 0 }, 100);
    assert.ok(game.x > 0);
    assert.equal(game.y, 0);

    const x = game.x;
    updateGame(game, { x: 0, y: -1 }, 100);
    assert.equal(game.x, x);
    assert.ok(game.y < 0);
  });

  it('should move the heart with the drift when nobody tilts', function () {
    const game = gameWith({ drift: { x: -1, y: 0 } });

    updateGame(game, NO_TILT, 100);

    assert.ok(game.x < 0);
  });

  it('should let a full tilt win against the drift', function () {
    const game = gameWith({ drift: { x: -1, y: 0 } });

    updateGame(game, { x: 1, y: 0 }, 100);

    assert.ok(game.x > 0);
  });

  it('should keep the heart on the field', function () {
    const game = gameWith();

    updateGame(game, { x: 1, y: -1 }, 60 * 1000);

    assert.equal(game.x, 1);
    assert.equal(game.y, -1);
  });

  it('should change the drift direction only once its time has come', function () {
    const drift = { x: 1, y: 0 };
    const game = gameWith({ drift, nextDriftAt: 2000 });

    updateGame(game, NO_TILT, 1999, () => 0.5);
    assert.equal(game.drift, drift);

    // 0.5 -> demi-tour (vers la gauche), et prochain changement dans 3 secondes
    updateGame(game, NO_TILT, 1, () => 0.5);
    assert.equal(game.drift.x, -1);
    assert.equal(game.nextDriftAt, 5000);
  });

  it('should only count the time spent inside the circle', function () {
    const game = gameWith();

    updateGame(game, NO_TILT, 100);
    game.x = CIRCLE_RADIUS + 0.01;
    updateGame(game, NO_TILT, 100);

    assert.equal(game.insideMs, 100);
    assert.equal(game.elapsedMs, 200);
  });
});

describe('isInside', function () {
  it('should measure the distance to the center on both axes', function () {
    assert.equal(isInside({ x: CIRCLE_RADIUS, y: 0 }), true);
    // Chaque axe est sous la limite, mais pas la distance (environ 0.35)
    assert.equal(isInside({ x: 0.25, y: 0.25 }), false);
  });
});

describe('end of the game', function () {
  it('should be over after the full duration', function () {
    assert.equal(isOver(gameWith({ elapsedMs: DURATION_MS - 1 })), false);
    assert.equal(isOver(gameWith({ elapsedMs: DURATION_MS })), true);
  });

  it('should succeed from 65 % of the time inside the circle', function () {
    const failed = gameWith({ insideMs: DURATION_MS * 0.64 });
    const succeeded = gameWith({ insideMs: DURATION_MS * 0.65 });

    assert.equal(getScore(failed), 64);
    assert.equal(isSuccess(failed), false);
    assert.equal(getScore(succeeded), 65);
    assert.equal(isSuccess(succeeded), true);
  });

  it('should never score more than 100', function () {
    assert.equal(getScore(gameWith({ insideMs: DURATION_MS + 50 })), 100);
  });
});

describe('clamp', function () {
  it('should bring a value back between -1 and 1', function () {
    assert.deepEqual([-3, -0.5, 0, 0.5, 3].map(clamp), [-1, -0.5, 0, 0.5, 1]);
  });
});
