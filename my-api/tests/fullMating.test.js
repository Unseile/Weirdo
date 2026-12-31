import assert from 'node:assert/strict';
import { once } from 'node:events';
import http from 'node:http';
import { after, before, describe, it } from 'node:test';

import mongoose from 'mongoose';
import supertest from 'supertest';
import { WSClientRoom } from 'wsmini/client';

import Player from '../models/player.js';
import Weirdo from '../models/weirdo.js';
import MinigameRoom from '../realtime/minigameRoom.js';
import { startRealtime, stopRealtime } from '../realtime/wsServer.js';
import { startGame } from '../services/gameService.js';
import { clamp } from '../services/minigame.js';
import { cleanUpDatabase, generateValidJwt, startReplicaSet } from './utils.js';

// Un accouplement complet, comme avec deux vraies apps : demande, acceptation, mini-jeu gagné, enfant.
// La naissance de l'enfant utilise une transaction, donc un MongoDB temporaire (startReplicaSet).

// Le jeu va 20 fois plus vite : environ 1 seconde au lieu de 23
const GAME_SPEED = 20;

describe('Full mating', function () {
  let app, database, server, creator, guest;
  const clients = [];

  before(async function () {
    database = await startReplicaSet();
    // app.js se connecte à DATABASE_URL dès qu'il est importé : on la remplace donc avant l'import
    process.env.DATABASE_URL = database.url;
    app = (await import('../app.js')).default;

    server = http.createServer(app).listen(0);
    await once(server, 'listening');
    startRealtime(server);

    await cleanUpDatabase();
    creator = await createPlayerWithGame('Creator');
    guest = await createPlayerWithGame('Guest');
  });

  after(async function () {
    clients.forEach((client) => client.close());
    stopRealtime();
    server?.close();
    await mongoose.disconnect();
    await database?.stop();
  });

  async function createPlayerWithGame(pseudo) {
    const player = await Player.create({ pseudo, passwordHash: 'not-a-real-hash' });
    const game = await startGame(player._id);
    const weirdos = await Weirdo.find({ gameId: game._id }).exec();
    return { player, game, weirdos, token: generateValidJwt(player) };
  }

  function request(method, path, user) {
    return supertest(app)[method](path).set('Authorization', `Bearer ${user.token}`);
  }

  async function connect(user) {
    const client = new WSClientRoom(`ws://127.0.0.1:${server.address().port}/ws`);
    clients.push(client);
    await client.connect(user.token);
    return client;
  }

  function nextEvent(client, user, type) {
    return new Promise((resolve) =>
      client.on(`ws:chan:player:${user.player.id}`, (message) => message.type === type && resolve(message.payload))
    );
  }

  // Joue comme un bon joueur : à chaque état reçu, penche le téléphone pour ramener le cœur au centre
  async function play(client, roomId, axis) {
    const salon = await client.roomJoin(roomId);
    salon.onMessage((state) => salon.sendCmd('input', { tilt: clamp(-2 * state[axis]) }));
    salon.sendCmd('ready');
  }

  it('should go from the request to the birth of the child', async function (t) {
    t.mock.method(MinigameRoom.prototype, 'hrtimeMs', () => performance.now() * GAME_SPEED);

    // 1. Le créateur fait une demande, l'invité l'accepte
    const { body: room } = await request('post', '/rooms', creator)
      .send({ ownWeirdoId: creator.weirdos[0].id, otherWeirdoId: guest.weirdos[0].id })
      .expect(201);
    await request('put', `/rooms/${room._id}`, guest).send({ status: 'accepted' }).expect(200);

    // 2. Les deux joueurs jouent : le créateur sur x, l'invité sur y
    const creatorClient = await connect(creator);
    const guestClient = await connect(guest);
    const finished = Promise.all([
      nextEvent(creatorClient, creator, 'room:finished'),
      nextEvent(guestClient, guest, 'room:finished')
    ]);
    await play(creatorClient, room._id, 'x');
    await play(guestClient, room._id, 'y');

    // 3. Les deux sont prévenus de la naissance
    const [forCreator, forGuest] = await finished;
    assert.deepEqual(forCreator, forGuest);
    assert.equal(forCreator.room.minigame.result, 'success');
    assert.ok(forCreator.room.minigame.score >= 65);

    // 4. L'API confirme : room terminée, enfant dans la partie du créateur
    const { body: finalRoom } = await request('get', `/rooms/${room._id}`, creator).expect(200);
    assert.equal(finalRoom.status, 'finished');
    assert.equal(finalRoom.weirdoChild, forCreator.child._id);

    const { body: child } = await request('get', `/weirdos/${finalRoom.weirdoChild}`, creator).expect(200);
    assert.equal(child.playerId, creator.player.id);
    assert.equal(child.gameId, creator.game.id);
    assert.equal(child.generation, 2);
    assert.deepEqual(child.parents, [creator.weirdos[0].id, guest.weirdos[0].id]);
  });
});
