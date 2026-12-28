import assert from 'node:assert/strict';
import { once } from 'node:events';
import http from 'node:http';
import { after, beforeEach, describe, it } from 'node:test';

import mongoose from 'mongoose';
import supertest from 'supertest';
import { WSClient } from 'wsmini/client';

import app from '../app.js';
import Game from '../models/game.js';
import Player from '../models/player.js';
import Room from '../models/room.js';
import Weirdo from '../models/weirdo.js';
import { startRealtime, stopRealtime } from '../realtime/wsServer.js';
import { startGame } from '../services/gameService.js';
import { cleanUpDatabase, generateValidJwt } from './utils.js';

beforeEach(cleanUpDatabase);
after(() => mongoose.disconnect());

// Un joueur, son token et sa partie en cours (4 weirdos de départ)
async function createPlayerWithGame(pseudo) {
  const player = await Player.create({ pseudo, passwordHash: 'not-a-real-hash' });
  const game = await startGame(player._id);
  const weirdos = await Weirdo.find({ gameId: game._id }).exec();
  return { player, game, weirdos, token: generateValidJwt(player) };
}

// Une room déjà en base entre deux joueurs, avec leur premier weirdo comme parents
function createRoom(creator, guest, fields = {}) {
  return Room.create({
    creator: creator.player._id,
    guest: guest.player._id,
    weirdoParents: [creator.weirdos[0]._id, guest.weirdos[0]._id],
    ...fields
  });
}

function finishGame(game) {
  return Game.updateOne({ _id: game._id }, { status: 'finished', finishedAt: new Date() }).exec();
}

describe('POST /rooms', function () {
  let me, other, third;
  beforeEach(async function () {
    me = await createPlayerWithGame('MyPlayer');
    other = await createPlayerWithGame('Other');
    third = await createPlayerWithGame('Third');
  });

  // Raccourci : POST /rooms avec mon token. Par défaut, une demande valide (mon weirdo + celui de l'autre)
  function postRoom(body = {}) {
    return supertest(app)
      .post('/rooms')
      .set('Authorization', `Bearer ${me.token}`)
      .send({ ownWeirdoId: me.weirdos[1].id, otherWeirdoId: other.weirdos[1].id, ...body });
  }

  it('should create a waiting room that expires in 3 minutes', async function () {
    const res = await postRoom().expect(201).expect('Content-Type', /json/);

    assert.equal(res.get('Location'), `/rooms/${res.body._id}`);
    const { _id, __v, createdAt, expiresAt, ...rest } = res.body;
    assert.deepEqual(rest, {
      creator: me.player.id,
      guest: other.player.id,
      status: 'waiting',
      weirdoParents: [me.weirdos[1].id, other.weirdos[1].id],
      weirdoChild: null,
      finishedAt: null,
      minigame: null
    });
    // 3 minutes, à 1 seconde près
    const lifetime = new Date(expiresAt) - new Date(createdAt);
    assert.ok(Math.abs(lifetime - 3 * 60 * 1000) < 1000);
    assert.ok(await Room.exists({ _id }));
  });

  it('should return 401 without a token', async function () {
    await supertest(app).post('/rooms').send({}).expect(401);
  });

  it('should return 422 for missing, malformed or unknown ids', async function () {
    const missing = await supertest(app).post('/rooms').set('Authorization', `Bearer ${me.token}`).expect(422);
    assert.deepEqual(Object.keys(missing.body.errors), ['ownWeirdoId', 'otherWeirdoId']);

    const malformed = await postRoom({ ownWeirdoId: 'abc' }).expect(422);
    assert.deepEqual(Object.keys(malformed.body.errors), ['ownWeirdoId']);

    const unknown = await postRoom({ otherWeirdoId: new mongoose.Types.ObjectId() }).expect(422);
    assert.deepEqual(Object.keys(unknown.body.errors), ['otherWeirdoId']);

    assert.equal(await Room.countDocuments(), 0);
  });

  it('should return 403 if ownWeirdoId is not mine', async function () {
    await postRoom({ ownWeirdoId: third.weirdos[0].id }).expect(403);
  });

  it('should return 422 if otherWeirdoId is mine', async function () {
    const res = await postRoom({ otherWeirdoId: me.weirdos[2].id }).expect(422);
    assert.deepEqual(Object.keys(res.body.errors), ['otherWeirdoId']);
  });

  it('should return 422 if my weirdo is not in a game in progress', async function () {
    await finishGame(me.game);

    const res = await postRoom().expect(422);
    assert.deepEqual(Object.keys(res.body.errors), ['ownWeirdoId']);
  });

  it('should return 422 for a weirdo of an old game, even if its owner has a new one', async function () {
    await finishGame(other.game);
    await startGame(other.player._id);

    const res = await postRoom().expect(422);
    assert.deepEqual(Object.keys(res.body.errors), ['otherWeirdoId']);
  });

  it('should return 409 if one of the players is already in a waiting or playing room', async function () {
    for (const status of ['waiting', 'playing']) {
      // Chaque joueur, dans chaque rôle. Les parents de ces rooms ne sont pas ceux de ma demande.
      for (const [creator, guest] of [[me, third], [third, me], [other, third], [third, other]]) {
        const room = await createRoom(creator, guest, { status });
        await postRoom().expect(409);
        await room.deleteOne();
      }
    }
    assert.equal(await Room.countDocuments(), 0);
  });

  it('should return 409 if one of the weirdos is locked', async function () {
    // Cas artificiel : la room est entre deux autres joueurs, mais mon weirdo en est un parent.
    // Ça vérifie que le contrôle des weirdos marche seul, sans celui des joueurs.
    const fourth = await createPlayerWithGame('Fourth');
    await createRoom(third, fourth, { weirdoParents: [me.weirdos[1]._id, fourth.weirdos[0]._id] });

    await postRoom().expect(409);
  });

  it('should ignore the rooms that are over', async function () {
    for (const status of ['finished', 'failed', 'declined', 'expired']) {
      await createRoom(me, other, { status });
    }

    await postRoom().expect(201);
  });

  it('should expire an overdue waiting room instead of being blocked by it', async function () {
    const overdue = await createRoom(other, third, { expiresAt: new Date(Date.now() - 1000) });

    await postRoom().expect(201);

    assert.equal((await Room.findById(overdue._id).exec()).status, 'expired');
  });

  it('should create only one room when the same request is sent twice at once', async function () {
    const responses = await Promise.all([postRoom(), postRoom()]);

    assert.deepEqual(responses.map((res) => res.status).sort(), [201, 409]);
    assert.equal(await Room.countDocuments(), 1);
  });

  it('should send room:invitation to the guest', async function () {
    const server = http.createServer(app).listen(0);
    await once(server, 'listening');
    startRealtime(server);
    const guestClient = new WSClient(`ws://127.0.0.1:${server.address().port}/ws`);

    try {
      await guestClient.connect(other.token);
      const invitation = new Promise((resolve) => {
        guestClient.once(`ws:chan:player:${other.player.id}`, resolve);
      });

      const res = await postRoom().expect(201);

      assert.deepEqual(await invitation, { type: 'room:invitation', payload: res.body });
    } finally {
      guestClient.close();
      stopRealtime();
      server.close();
    }
  });
});
