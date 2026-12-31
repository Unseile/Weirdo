import assert from 'node:assert/strict';
import { once } from 'node:events';
import http from 'node:http';
import { after, before, beforeEach, describe, it } from 'node:test';

import mongoose from 'mongoose';
import { WSClient } from 'wsmini/client';

import Game from '../models/game.js';
import Player from '../models/player.js';
import Room from '../models/room.js';
import Skill from '../models/skill.js';
import Weirdo from '../models/weirdo.js';
import { startRealtime, stopRealtime } from '../realtime/wsServer.js';
import { startGame } from '../services/gameService.js';
import { finishMating } from '../services/matingService.js';
import { cleanUpDatabase, generateValidJwt, startReplicaSet } from './utils.js';

// finishMating utilise une transaction, que MongoDB refuse hors d'un replica set. Ce fichier lance donc
// son propre MongoDB temporaire (startReplicaSet), sans toucher à celui de la machine.
// Il n'importe pas app.js, qui se connecterait à la base de .env-test.

const MINIGAME = { startedAt: new Date(), endedAt: new Date(), result: 'success', score: 80 };

describe('finishMating', function () {
  let database, creator, guest, room;

  before(async function () {
    database = await startReplicaSet();
    await mongoose.connect(database.url);
    // Crée les collections et les index avant les tests, comme dans app.js
    await Promise.all(Object.values(mongoose.models).map((model) => model.init()));
  });

  beforeEach(async function () {
    await cleanUpDatabase();
    creator = await createPlayerWithGame('Creator');
    guest = await createPlayerWithGame('Guest');
    room = await Room.create({
      creator: creator.player._id,
      guest: guest.player._id,
      weirdoParents: [creator.weirdos[0]._id, guest.weirdos[1]._id],
      status: 'playing'
    });
  });

  after(async function () {
    await mongoose.disconnect();
    await database?.stop();
  });

  async function createPlayerWithGame(pseudo) {
    const player = await Player.create({ pseudo, passwordHash: 'not-a-real-hash' });
    const game = await startGame(player._id);
    const weirdos = await Weirdo.find({ gameId: game._id }).sort({ _id: 1 }).exec();
    return { player, game, weirdos };
  }

  // Fait naître un enfant parfait : parents au maximum partout sauf en Charisme (donc pas parfaits),
  // et un hasard bloqué au plus haut, qui donne le Charisme maximum à l'enfant.
  async function preparePerfectChild(t) {
    const catalog = await Skill.find().exec();
    for (const parent of [creator.weirdos[0], guest.weirdos[1]]) {
      parent.skills = catalog.map((skill) => ({
        skillId: skill._id,
        level: skill.name === 'Charisme' ? 1 : skill.maxLevel
      }));
      await parent.save();
    }
    t.mock.method(Math, 'random', () => 0.99);
  }

  async function gameStatus(user) {
    return (await Game.findById(user.game._id).exec()).status;
  }

  function countChildren() {
    return Weirdo.countDocuments({ generation: { $gt: 1 } }).exec();
  }

  it('should create the child in the game of the creator and finish the room', async function () {
    await finishMating(room._id, MINIGAME);

    const finished = await Room.findById(room._id).exec();
    assert.equal(finished.status, 'finished');
    assert.ok(finished.finishedAt instanceof Date);
    assert.equal(finished.minigame.result, 'success');
    assert.equal(finished.minigame.score, 80);

    const child = await Weirdo.findById(finished.weirdoChild).exec();
    assert.equal(String(child.playerId), creator.player.id);
    assert.equal(String(child.gameId), creator.game.id);
    assert.equal(child.generation, 2);
    assert.deepEqual(child.parents.map(String), [creator.weirdos[0].id, guest.weirdos[1].id]);
    assert.equal(child.skills.length, 5);
    assert.equal(await countChildren(), 1);
  });

  it('should count the mating only for the weirdo of the creator', async function () {
    await finishMating(room._id, MINIGAME);

    const creatorWeirdo = await Weirdo.findById(creator.weirdos[0]._id).exec();
    const guestWeirdo = await Weirdo.findById(guest.weirdos[1]._id).exec();
    assert.equal(creatorWeirdo.matingCount, 1);
    assert.equal(creatorWeirdo.retired, false);
    assert.equal(guestWeirdo.matingCount, 0);
  });

  it('should retire the weirdo of the creator after its second mating', async function () {
    await finishMating(room._id, MINIGAME);
    // Deuxième accouplement du même weirdo du créateur, avec un autre weirdo de l'invité
    const secondRoom = await Room.create({
      creator: creator.player._id,
      guest: guest.player._id,
      weirdoParents: [creator.weirdos[0]._id, guest.weirdos[2]._id],
      status: 'playing'
    });
    await finishMating(secondRoom._id, MINIGAME);

    const creatorWeirdo = await Weirdo.findById(creator.weirdos[0]._id).exec();
    assert.equal(creatorWeirdo.matingCount, 2);
    assert.equal(creatorWeirdo.retired, true);
  });

  it('should not count the mating when the mating fails', async function () {
    // Même scénario que « change nothing when the last step fails » : la transaction annule tout
    await assert.rejects(finishMating(room._id, { ...MINIGAME, score: 500 }), { name: 'ValidationError' });

    const creatorWeirdo = await Weirdo.findById(creator.weirdos[0]._id).exec();
    assert.equal(creatorWeirdo.matingCount, 0);
  });

  it('should keep the game in progress when the child is not perfect', async function () {
    // Bloop et Zorblat : Créativité à 1 chez les deux, l'enfant ne peut pas être parfait
    const { gameFinished } = await finishMating(room._id, MINIGAME);

    assert.equal(gameFinished, false);
    assert.equal(await gameStatus(creator), 'in_game');
  });

  it('should finish the game of the creator only when the child is perfect', async function (t) {
    await preparePerfectChild(t);

    const { child, gameFinished } = await finishMating(room._id, MINIGAME);

    assert.equal(child.isPerfect, true);
    assert.equal(gameFinished, true);
    assert.equal(await gameStatus(creator), 'finished');
    assert.equal(await gameStatus(guest), 'in_game');
  });

  it('should change nothing when the last step fails', async function (t) {
    await preparePerfectChild(t);

    // Score invalide : l'enregistrement de la room échoue, après la création de l'enfant et la fin de la partie
    await assert.rejects(finishMating(room._id, { ...MINIGAME, score: 500 }), { name: 'ValidationError' });

    assert.equal(await countChildren(), 0);
    assert.equal(await gameStatus(creator), 'in_game');
    assert.equal((await Room.findById(room._id).exec()).status, 'playing');
  });

  it('should do nothing when the room is no longer playing', async function () {
    await Room.updateOne({ _id: room._id }, { status: 'expired' }).exec();

    assert.equal(await finishMating(room._id, MINIGAME), null);

    assert.equal(await countChildren(), 0);
    assert.equal((await Room.findById(room._id).exec()).status, 'expired');
  });

  it('should create only one child when called twice at the same time', async function () {
    const outcomes = await Promise.all([finishMating(room._id, MINIGAME), finishMating(room._id, MINIGAME)]);

    assert.equal(outcomes.filter((outcome) => outcome !== null).length, 1);
    assert.equal(await countChildren(), 1);
  });

  it('should send room:finished to both players', async function () {
    const server = http.createServer().listen(0);
    await once(server, 'listening');
    startRealtime(server);

    try {
      const messages = [];
      for (const { player } of [creator, guest]) {
        const client = new WSClient(`ws://127.0.0.1:${server.address().port}/ws`);
        await client.connect(generateValidJwt(player));
        messages.push(new Promise((resolve) => client.once(`ws:chan:player:${player.id}`, resolve)));
      }

      const { child } = await finishMating(room._id, MINIGAME);

      for (const { type, payload } of await Promise.all(messages)) {
        assert.equal(type, 'room:finished');
        assert.equal(payload.room._id, room.id);
        assert.equal(payload.room.status, 'finished');
        assert.equal(payload.child._id, child.id);
        assert.equal(payload.gameFinished, false);
      }
    } finally {
      stopRealtime();
      server.close();
    }
  });
});
