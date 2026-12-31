import assert from 'node:assert/strict';
import { once } from 'node:events';
import http from 'node:http';
import { after, afterEach, before, beforeEach, describe, it } from 'node:test';

import { WSClientRoom } from 'wsmini/client';

import { COUNTDOWN_MS } from '../realtime/minigameRoom.js';
import { closeMinigameRoom, openMinigameRoom, startRealtime, stopRealtime } from '../realtime/wsServer.js';
import { CIRCLE_RADIUS, DURATION_MS } from '../services/minigame.js';
import { generateValidJwt } from './utils.js';

// Tests du salon avec de vraies connexions WebSocket, mais sans base de données :
// onStart et onEnd sont remplacés par des fonctions de test.

const ROOM_ID = 'room-1';
const creator = { id: 'creator-id', role: 'player' };
const guest = { id: 'guest-id', role: 'player' };
const stranger = { id: 'stranger-id', role: 'player' };

describe('Minigame room', function () {
  let server, url, room, starts, results, canPlay;
  let clients = [];

  before(async function () {
    server = http.createServer().listen(0);
    await once(server, 'listening');
    startRealtime(server);
    url = `ws://127.0.0.1:${server.address().port}/ws`;
  });

  beforeEach(function () {
    starts = 0;
    results = [];
    canPlay = true;
    room = openMinigameRoom(ROOM_ID, {
      creatorId: creator.id,
      guestId: guest.id,
      onStart: async () => {
        starts++;
        return canPlay;
      },
      onEnd: async (minigame) => results.push(minigame)
    });
  });

  afterEach(function () {
    closeMinigameRoom(ROOM_ID);
    clients.forEach((client) => client.close());
    clients = [];
  });

  after(function () {
    stopRealtime();
    server.close();
  });

  async function connect(player) {
    const client = new WSClientRoom(url);
    clients.push(client);
    await client.connect(generateValidJwt(player));
    return client;
  }

  async function join(player) {
    return (await connect(player)).roomJoin(ROOM_ID);
  }

  // Attend que condition() soit vraie, pendant 2 secondes au plus
  async function waitFor(condition) {
    for (let i = 0; i < 200 && !condition(); i++) {
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    assert.ok(condition(), `Still false after 2 seconds: ${condition}`);
  }

  // Les deux joueurs entrent, sont prêts, et le jeu est lancé (compte à rebours)
  async function startGame() {
    const players = { creator: await join(creator), guest: await join(guest) };
    const started = Promise.all(
      Object.values(players).map((player) => new Promise((resolve) => player.onCmd('start', resolve)))
    );
    players.creator.sendCmd('ready');
    players.guest.sendCmd('ready');
    return { ...players, startMessages: await started };
  }

  // Joue toute la partie d'un coup, sans attendre 23 secondes
  function playToTheEnd() {
    for (let t = 0; t < DURATION_MS; t += 50) {
      room.onTick(50, COUNTDOWN_MS + 50 + t);
    }
  }

  it('should let both players join, but not another player', async function () {
    assert.equal((await join(creator)).name, ROOM_ID);
    assert.equal((await join(guest)).name, ROOM_ID);
    await assert.rejects(join(stranger), { message: 'Room join aborted' });
    assert.equal(room.clients.length, 2);
  });

  it('should not let a client create a room', async function () {
    const client = await connect(stranger);

    await assert.rejects(client.roomCreate('my-room'), { message: 'Unknown rpc' });
    await assert.rejects(client.roomCreateOrJoin('my-room'), { message: 'Unknown rpc' });
    await assert.rejects(client.roomJoin('my-room'), { message: 'Room not found' });
  });

  it('should wait for both players to be ready', async function () {
    const mine = await join(creator);
    await join(guest);

    mine.sendCmd('ready');
    mine.sendCmd('ready'); // deux fois le même joueur ne compte pas pour deux
    await waitFor(() => room.readyPlayers.size === 1);
    await new Promise((resolve) => setTimeout(resolve, 50));

    assert.equal(starts, 0);
    assert.equal(room.isRunning, false);
  });

  it('should send start, then the state, to both players', async function () {
    const { creator: mine, guest: theirs, startMessages } = await startGame();

    assert.equal(starts, 1);
    assert.deepEqual(startMessages[0], startMessages[1]);
    assert.equal(startMessages[0].durationMs, DURATION_MS);
    assert.equal(startMessages[0].radius, CIRCLE_RADIUS);

    const states = await Promise.all(
      [mine, theirs].map((player) => new Promise((resolve) => player.onMessage(resolve)))
    );
    assert.deepEqual(states[0], states[1]);
    assert.deepEqual(Object.keys(states[0]), ['t', 'x', 'y', 'drift', 'insideMs']);
    assert.equal(states[0].t, 0); // compte à rebours : le jeu n'a pas commencé
    assert.equal(states[0].x, startMessages[0].x);
  });

  it('should not start when the room can no longer be played', async function () {
    canPlay = false;
    const mine = await join(creator);
    const theirs = await join(guest);

    mine.sendCmd('ready');
    theirs.sendCmd('ready');
    await waitFor(() => starts === 1);
    await waitFor(() => room.startsAt === null);

    assert.equal(room.isRunning, false);
  });

  it('should use the tilt of the creator on x and of the guest on y', async function () {
    const { creator: mine, guest: theirs } = await startGame();

    mine.sendCmd('input', { tilt: 0.5 });
    theirs.sendCmd('input', { tilt: -7 }); // ramené à -1
    await waitFor(() => room.tilts.x === 0.5 && room.tilts.y === -1);
  });

  it('should ignore an invalid tilt, and any tilt before the game', async function () {
    const waiting = await join(creator);
    waiting.sendCmd('input', { tilt: 1 });
    waiting.sendCmd('ready'); // traité après : quand il arrive, l'input est déjà passé
    await waitFor(() => room.readyPlayers.has(creator.id));
    assert.equal(room.tilts.x, 0);
    waiting.leave();
    await waitFor(() => room.clients.length === 0);

    const { creator: mine } = await startGame();
    for (const msg of [{ tilt: 'left' }, { tilt: null }, {}, null]) {
      mine.sendCmd('input', msg);
    }
    mine.sendCmd('input', { tilt: 0.25 });
    await waitFor(() => room.tilts.x !== 0);
    assert.equal(room.tilts.x, 0.25);
  });

  it('should count a disconnected player as a tilt of 0 and let them come back', async function () {
    const { creator: mine } = await startGame();
    mine.sendCmd('input', { tilt: 1 });
    await waitFor(() => room.tilts.x === 1);

    mine.wsClient.close();
    await waitFor(() => room.tilts.x === 0);
    assert.equal(room.isRunning, true);

    const back = await join(creator);
    back.sendCmd('input', { tilt: -0.5 });
    await waitFor(() => room.tilts.x === -0.5);
  });

  it('should no longer count a player who left as ready', async function () {
    const mine = await join(creator);
    mine.sendCmd('ready');
    await waitFor(() => room.readyPlayers.size === 1);

    mine.leave();

    await waitFor(() => room.readyPlayers.size === 0);
  });

  it('should report a success once, then close the room', async function () {
    const { creator: mine } = await startGame();
    // Le cœur au centre, sans dérive : il reste dans le cercle
    Object.assign(room.game, { x: 0, y: 0, drift: { x: 0, y: 0 }, nextDriftAt: Infinity });

    playToTheEnd();
    await waitFor(() => room.isClosed);

    assert.equal(results.length, 1);
    assert.equal(results[0].result, 'success');
    assert.equal(results[0].score, 100);
    assert.ok(results[0].startedAt instanceof Date);
    assert.ok(results[0].endedAt instanceof Date);
    assert.equal(room.isRunning, false);
    await assert.rejects(mine.wsClient.roomJoin(ROOM_ID), { message: 'Room not found' });
  });

  it('should report a failure when the heart stays outside the circle', async function () {
    await startGame();
    Object.assign(room.game, { x: 1, y: 1, drift: { x: 0, y: 0 }, nextDriftAt: Infinity });

    playToTheEnd();
    await waitFor(() => room.isClosed);

    assert.equal(results[0].result, 'failure');
    assert.equal(results[0].score, 0);
  });

  it('should stop the game when the room is closed', async function () {
    await startGame();

    closeMinigameRoom(ROOM_ID);

    assert.equal(room.isRunning, false);
    assert.equal(results.length, 0);
  });
});
