import assert from 'node:assert/strict';
import { once } from 'node:events';
import http from 'node:http';
import { after, afterEach, before, beforeEach, describe, it } from 'node:test';

import mongoose from 'mongoose';
import supertest from 'supertest';
import { WSClient } from 'wsmini/client';

import app from '../app.js';
import Game from '../models/game.js';
import Player from '../models/player.js';
import Room from '../models/room.js';
import Weirdo from '../models/weirdo.js';
import { sendToPlayer, startRealtime, stopRealtime } from '../realtime/wsServer.js';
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

  it('should return 422 if my weirdo is retired', async function () {
    await Weirdo.updateOne({ _id: me.weirdos[1]._id }, { retired: true }).exec();

    const res = await postRoom().expect(422);
    assert.deepEqual(Object.keys(res.body.errors), ['ownWeirdoId']);
    assert.equal(await Room.countDocuments(), 0);
  });

  it('should return 422 if the other weirdo is retired', async function () {
    await Weirdo.updateOne({ _id: other.weirdos[1]._id }, { retired: true }).exec();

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

describe('PUT /rooms/:id', function () {
  let server, creator, guest, outsider, room;
  let clients = [];

  before(async function () {
    server = http.createServer(app).listen(0);
    await once(server, 'listening');
    startRealtime(server);
  });

  beforeEach(async function () {
    creator = await createPlayerWithGame('Creator');
    guest = await createPlayerWithGame('Guest');
    outsider = await createPlayerWithGame('Outsider');
    room = await createRoom(creator, guest);
  });

  afterEach(function () {
    clients.forEach((client) => client.close());
    clients = [];
  });

  after(function () {
    stopRealtime();
    server.close();
  });

  // Raccourci : PUT /rooms/:id avec le token d'un joueur
  function putRoom(user, status, id = room.id) {
    return supertest(app).put(`/rooms/${id}`).set('Authorization', `Bearer ${user.token}`).send({ status });
  }

  async function statusInDb() {
    return (await Room.findById(room._id).exec()).status;
  }

  // Connecte un joueur au WebSocket. La fonction renvoyée donne tous les messages reçus depuis :
  // elle envoie un message 'end' et l'attend, donc tout ce qui a été envoyé avant est déjà arrivé.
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

  it('should let the guest accept: playing, 30 seconds to be ready, both players notified', async function () {
    const creatorMessages = await listen(creator);
    const guestMessages = await listen(guest);
    const start = Date.now();

    const res = await putRoom(guest, 'accepted').expect(200).expect('Content-Type', /json/);

    assert.equal(res.body._id, room.id);
    assert.equal(res.body.status, 'playing');
    assert.equal(res.body.weirdoChild, null);
    // 30 secondes, à 1 seconde près
    assert.ok(Math.abs(new Date(res.body.expiresAt) - start - 30 * 1000) < 1000);
    assert.equal(await statusInDb(), 'playing');

    const expected = [{ type: 'room:accepted', payload: res.body }];
    assert.deepEqual(await creatorMessages(), expected);
    assert.deepEqual(await guestMessages(), expected);
  });

  it('should let the guest decline and notify only the creator', async function () {
    const creatorMessages = await listen(creator);
    const guestMessages = await listen(guest);

    const res = await putRoom(guest, 'declined').expect(200);

    assert.equal(res.body.status, 'declined');
    assert.equal(await statusInDb(), 'declined');
    assert.deepEqual(await creatorMessages(), [{ type: 'room:declined', payload: res.body }]);
    assert.deepEqual(await guestMessages(), []);
  });

  it('should let the creator cancel and notify only the guest', async function () {
    const creatorMessages = await listen(creator);
    const guestMessages = await listen(guest);

    const res = await putRoom(creator, 'declined').expect(200);

    assert.equal(res.body.status, 'declined');
    assert.deepEqual(await creatorMessages(), []);
    assert.deepEqual(await guestMessages(), [{ type: 'room:declined', payload: res.body }]);
  });

  it('should return 401 without a token', async function () {
    await supertest(app).put(`/rooms/${room.id}`).send({ status: 'accepted' }).expect(401);
  });

  it('should return 404 for an unknown or malformed id', async function () {
    await putRoom(guest, 'accepted', new mongoose.Types.ObjectId()).expect(404);
    await putRoom(guest, 'accepted', 'abc').expect(404);
  });

  it('should return 403 for a player who is not in the room', async function () {
    await putRoom(outsider, 'accepted').expect(403);
    assert.equal(await statusInDb(), 'waiting');
  });

  it('should return 403 if the creator accepts their own room', async function () {
    await putRoom(creator, 'accepted').expect(403);
    assert.equal(await statusInDb(), 'waiting');
  });

  it('should return 422 for a missing or invalid status', async function () {
    // Les vrais statuts d'une room ne sont pas des réponses : le client ne peut pas les imposer
    for (const status of [undefined, 'playing', 'finished']) {
      const res = await putRoom(guest, status).expect(422);
      assert.deepEqual(Object.keys(res.body.errors), ['status']);
    }
    assert.equal(await statusInDb(), 'waiting');
  });

  it('should return 409 if the room is no longer waiting', async function () {
    for (const status of ['playing', 'finished', 'failed', 'declined', 'expired']) {
      await Room.updateOne({ _id: room._id }, { status }).exec();

      await putRoom(guest, 'accepted').expect(409);
      await putRoom(creator, 'declined').expect(409);

      assert.equal(await statusInDb(), status);
    }
  });

  it('should return 409, expire the room and notify both players if the answer is too late', async function () {
    await Room.updateOne({ _id: room._id }, { expiresAt: new Date(Date.now() - 1000) }).exec();
    const creatorMessages = await listen(creator);
    const guestMessages = await listen(guest);

    await putRoom(guest, 'accepted').expect(409);

    assert.equal(await statusInDb(), 'expired');
    for (const messages of [await creatorMessages(), await guestMessages()]) {
      assert.deepEqual(messages.map((m) => [m.type, m.payload.status]), [['room:expired', 'expired']]);
    }
  });

  it('should accept only one answer when both players answer at once', async function () {
    const responses = await Promise.all([putRoom(guest, 'accepted'), putRoom(creator, 'declined')]);

    assert.deepEqual(responses.map((res) => res.status).sort(), [200, 409]);
    const winner = responses.find((res) => res.status === 200);
    assert.equal(await statusInDb(), winner.body.status);
  });
});
