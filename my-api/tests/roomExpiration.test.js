import assert from 'node:assert/strict';
import { once } from 'node:events';
import http from 'node:http';
import { after, afterEach, before, beforeEach, describe, it } from 'node:test';

import mongoose from 'mongoose';
import supertest from 'supertest';
import { WSClient } from 'wsmini/client';

import app from '../app.js';
import Player from '../models/player.js';
import Room from '../models/room.js';
import Weirdo from '../models/weirdo.js';
import { sendToPlayer, startRealtime, stopRealtime } from '../realtime/wsServer.js';
import { startGame } from '../services/gameService.js';
import { expireOverdueRooms, startRoomExpiration } from '../services/roomExpiration.js';
import { cleanUpDatabase, generateValidJwt } from './utils.js';

describe('Room expiration', function () {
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

  // Une room dont la date limite est dans delay millisecondes (négatif = déjà dépassée)
  function createRoom(status, delay) {
    return Room.create({
      creator: creator.player._id,
      guest: guest.player._id,
      weirdoParents: [creator.weirdos[0]._id, guest.weirdos[0]._id],
      status,
      expiresAt: new Date(Date.now() + delay)
    });
  }

  async function statusInDb(room) {
    return (await Room.findById(room._id).exec()).status;
  }

  // Connecte un joueur. La fonction renvoyée donne les messages reçus : elle envoie un message 'end'
  // et l'attend, donc tout ce qui a été envoyé avant est déjà arrivé.
  async function listen(user) {
    const client = new WSClient(`ws://127.0.0.1:${server.address().port}/ws`);
    clients.push(client);
    await client.connect(user.token);

    const messages = [];
    let onEnd;
    const ended = new Promise((resolve) => (onEnd = resolve));
    await client.sub(`player:${user.player.id}`, (message) => {
      if (message.type === 'end') onEnd();
      else messages.push(message);
    });

    return async function received() {
      sendToPlayer(user.player.id, 'end', {});
      await ended;
      return messages;
    };
  }

  function postRoom() {
    return supertest(app)
      .post('/rooms')
      .set('Authorization', `Bearer ${creator.token}`)
      .send({ ownWeirdoId: creator.weirdos[0].id, otherWeirdoId: guest.weirdos[0].id });
  }

  for (const status of ['waiting', 'playing']) {
    it(`should expire an overdue ${status} room and notify both players`, async function () {
      const creatorMessages = await listen(creator);
      const guestMessages = await listen(guest);
      const room = await createRoom(status, -1000);

      await expireOverdueRooms();

      assert.equal(await statusInDb(room), 'expired');
      for (const received of [creatorMessages, guestMessages]) {
        const messages = await received();
        assert.deepEqual(messages.map((message) => message.type), ['room:expired']);
        assert.equal(messages[0].payload._id, room.id);
        assert.equal(messages[0].payload.status, 'expired');
      }
    });

    it(`should not expire a ${status} room that still has time`, async function () {
      const room = await createRoom(status, 60 * 1000);

      await expireOverdueRooms();

      assert.equal(await statusInDb(room), status);
    });
  }

  it('should not change the rooms that are over', async function () {
    const room = await createRoom('finished', -1000);

    await expireOverdueRooms();

    assert.equal(await statusInDb(room), 'finished');
  });

  it('should notify only once when two checks run at the same time', async function () {
    const creatorMessages = await listen(creator);
    await createRoom('waiting', -1000);

    await Promise.all([expireOverdueRooms(), expireOverdueRooms()]);

    assert.equal((await creatorMessages()).length, 1);
  });

  it('should only check the rooms matching the filter', async function () {
    const room = await createRoom('waiting', -1000);

    await expireOverdueRooms({ _id: new mongoose.Types.ObjectId() });
    assert.equal(await statusInDb(room), 'waiting');

    await expireOverdueRooms({ _id: room._id });
    assert.equal(await statusInDb(room), 'expired');
  });

  it('should free the players and weirdos of an expired playing room', async function () {
    const room = await createRoom('playing', 60 * 1000);
    await postRoom().expect(409);

    await Room.updateOne({ _id: room._id }, { expiresAt: new Date(Date.now() - 1000) }).exec();
    await expireOverdueRooms();

    await postRoom().expect(201);
  });

  it('should notify both players when POST /rooms expires their overdue room', async function () {
    const creatorMessages = await listen(creator);
    const guestMessages = await listen(guest);
    await createRoom('waiting', -1000);

    await postRoom().expect(201);

    assert.deepEqual((await creatorMessages()).map((message) => message.type), ['room:expired']);
    assert.deepEqual((await guestMessages()).map((message) => message.type), ['room:expired', 'room:invitation']);
  });

  it('should check the rooms regularly once the timer is started', async function () {
    const creatorMessages = await listen(creator);
    const room = await createRoom('waiting', -1000);
    const timer = startRoomExpiration(20);

    try {
      // Au plus 2 secondes d'attente
      for (let i = 0; i < 100 && (await statusInDb(room)) !== 'expired'; i++) {
        await new Promise((resolve) => setTimeout(resolve, 20));
      }
      assert.equal(await statusInDb(room), 'expired');
    } finally {
      clearInterval(timer);
    }
    assert.ok((await creatorMessages()).length <= 1);
  });
});
