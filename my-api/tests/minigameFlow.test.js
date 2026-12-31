import assert from 'node:assert/strict';
import { once } from 'node:events';
import http from 'node:http';
import { after, afterEach, before, beforeEach, describe, it } from 'node:test';

import mongoose from 'mongoose';
import supertest from 'supertest';
import { WSClientRoom } from 'wsmini/client';

import app from '../app.js';
import Player from '../models/player.js';
import Room from '../models/room.js';
import Weirdo from '../models/weirdo.js';
import { COUNTDOWN_MS } from '../realtime/minigameRoom.js';
import { startRealtime, stopRealtime } from '../realtime/wsServer.js';
import { startGame } from '../services/gameService.js';
import { startMating } from '../services/matingService.js';
import { DURATION_MS } from '../services/minigame.js';
import { expireOverdueRooms } from '../services/roomExpiration.js';
import { cleanUpDatabase, generateValidJwt } from './utils.js';

// Le lien entre le salon du mini-jeu et la base : acceptation, début, fin ratée, expiration.

describe('Minigame of a room', function () {
  let server, creator, guest;
  let clients = [];

  before(async function () {
    server = http.createServer(app).listen(0);
    await once(server, 'listening');
    startRealtime(server);
  });

  beforeEach(async function () {
    await cleanUpDatabase();
    creator = await createPlayerWithGame('Creator');
    guest = await createPlayerWithGame('Guest');
  });

  afterEach(function () {
    clients.forEach((client) => client.close());
    clients = [];
  });

  after(async function () {
    stopRealtime();
    server.close();
    await mongoose.disconnect();
  });

  async function createPlayerWithGame(pseudo) {
    const player = await Player.create({ pseudo, passwordHash: 'not-a-real-hash' });
    const game = await startGame(player._id);
    const weirdos = await Weirdo.find({ gameId: game._id }).exec();
    return { player, weirdos, token: generateValidJwt(player) };
  }

  function createRoom(fields = {}) {
    return Room.create({
      creator: creator.player._id,
      guest: guest.player._id,
      weirdoParents: [creator.weirdos[0]._id, guest.weirdos[0]._id],
      ...fields
    });
  }

  async function connect(user) {
    const client = new WSClientRoom(`ws://127.0.0.1:${server.address().port}/ws`);
    clients.push(client);
    await client.connect(user.token);
    return client;
  }

  // Attend le prochain message de ce type dans le canal du joueur
  function nextEvent(client, user, type) {
    return new Promise((resolve) =>
      client.on(`ws:chan:player:${user.player.id}`, (message) => message.type === type && resolve(message.payload))
    );
  }

  // Les deux joueurs entrent dans le salon et sont prêts ; attend le message start
  async function playersReady(room) {
    const users = [creator, guest];
    const sockets = await Promise.all(users.map(connect));
    const salons = await Promise.all(sockets.map((client) => client.roomJoin(room.id)));
    const started = Promise.all(salons.map((salon) => new Promise((resolve) => salon.onCmd('start', resolve))));
    salons.forEach((salon) => salon.sendCmd('ready'));
    await started;
    return sockets;
  }

  it('should open the minigame room when the guest accepts', async function () {
    const room = await createRoom();
    const client = await connect(creator);
    await assert.rejects(client.roomJoin(room.id), { message: 'Room not found' });

    const accepted = nextEvent(client, creator, 'room:accepted');
    await supertest(app)
      .put(`/rooms/${room.id}`)
      .set('Authorization', `Bearer ${guest.token}`)
      .send({ status: 'accepted' })
      .expect(200);

    await accepted;
    assert.equal((await client.roomJoin(room.id)).name, room.id);
  });

  it('should postpone the expiration after the end of the game when it starts', async function () {
    const room = await createRoom({ status: 'playing', expiresAt: new Date(Date.now() + 10 * 1000) });
    startMating(room);

    await playersReady(room);

    const { status, expiresAt } = await Room.findById(room._id).exec();
    assert.equal(status, 'playing');
    assert.ok(expiresAt > Date.now() + COUNTDOWN_MS + DURATION_MS);
  });

  it('should not start once the room is overdue', async function () {
    const room = await createRoom({ status: 'playing', expiresAt: new Date(Date.now() - 1000) });
    const salon = startMating(room);

    assert.equal(await salon.onStart(), false);
  });

  it('should fail the room without a child when the game is lost', async function () {
    const room = await createRoom({ status: 'playing', expiresAt: new Date(Date.now() + 10 * 1000) });
    const salon = startMating(room);
    const [creatorSocket, guestSocket] = await playersReady(room);
    const failed = Promise.all([
      nextEvent(creatorSocket, creator, 'room:failed'),
      nextEvent(guestSocket, guest, 'room:failed')
    ]);
    const weirdosBefore = await Weirdo.countDocuments();

    // Le cœur reste dans un coin, et la partie est jouée d'un coup
    Object.assign(salon.game, { x: 1, y: 1, drift: { x: 0, y: 0 }, nextDriftAt: Infinity });
    for (let t = 0; t < DURATION_MS; t += 50) {
      salon.onTick(50, COUNTDOWN_MS + 50 + t);
    }

    for (const payload of await failed) {
      assert.equal(payload._id, room.id);
      assert.equal(payload.status, 'failed');
      assert.equal(payload.weirdoChild, null);
      assert.equal(payload.minigame.result, 'failure');
      assert.equal(payload.minigame.score, 0);
    }
    assert.equal((await Room.findById(room._id).exec()).status, 'failed');
    assert.equal(await Weirdo.countDocuments(), weirdosBefore);

    // Joueurs et weirdos sont libérés : la même demande est de nouveau possible
    await supertest(app)
      .post('/rooms')
      .set('Authorization', `Bearer ${creator.token}`)
      .send({ ownWeirdoId: creator.weirdos[0].id, otherWeirdoId: guest.weirdos[0].id })
      .expect(201);
  });

  it('should close the minigame room when the room expires', async function () {
    const room = await createRoom({ status: 'playing', expiresAt: new Date(Date.now() - 1000) });
    const salon = startMating(room);

    await expireOverdueRooms();

    assert.equal(salon.isClosed, true);
    await assert.rejects((await connect(creator)).roomJoin(room.id), { message: 'Room not found' });
  });
});
