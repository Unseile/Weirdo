import assert from 'node:assert/strict';
import { after, beforeEach, describe, it } from 'node:test';

import mongoose from 'mongoose';
import supertest from 'supertest';

import app from '../app.js';
import Game from '../models/game.js';
import Player from '../models/player.js';
import Room from '../models/room.js';
import Weirdo from '../models/weirdo.js';
import { startGame } from '../services/gameService.js';
import { cleanUpDatabase, generateValidJwt } from './utils.js';

beforeEach(cleanUpDatabase);
after(() => mongoose.disconnect());

// Un joueur et sa partie en cours (4 weirdos de départ)
async function createPlayerWithGame(pseudo) {
  const player = await Player.create({ pseudo, passwordHash: 'not-a-real-hash' });
  const game = await startGame(player._id);
  const weirdos = await Weirdo.find({ gameId: game._id }).exec();
  return { player, game, weirdos };
}

// Une room entre deux joueurs, avec un weirdo de chacun comme parents
function createRoom(creator, guest, status) {
  return Room.create({
    creator: creator.player._id,
    guest: guest.player._id,
    status,
    weirdoParents: [creator.weirdos[0]._id, guest.weirdos[0]._id]
  });
}

describe('GET /games/:id/candidates', function () {
  let me, myToken;
  beforeEach(async function () {
    me = await createPlayerWithGame('MyPlayer');
    myToken = generateValidJwt(me.player);
  });

  // Raccourci : les candidats de ma partie, avec mon token
  function getCandidates(gameId = me.game.id) {
    return supertest(app).get(`/games/${gameId}/candidates`).set('Authorization', `Bearer ${myToken}`);
  }

  // Les ids des candidats renvoyés, triés pour comparer facilement
  function idsOf(res) {
    return res.body.map((weirdo) => weirdo._id).sort();
  }

  function idsOfWeirdos(weirdos) {
    return weirdos.map((weirdo) => weirdo.id).sort();
  }

  it('should return 401 without a token', async function () {
    await supertest(app).get(`/games/${me.game.id}/candidates`).expect(401);
  });

  it('should return 403 for the game of another player', async function () {
    const other = await createPlayerWithGame('Other');
    await getCandidates(other.game.id).expect(403);
  });

  it('should return 409 if my game is finished', async function () {
    await Game.updateOne({ _id: me.game._id }, { status: 'finished', finishedAt: new Date() }).exec();
    await getCandidates().expect(409);
  });

  it('should propose the weirdos of other players with a game in progress, never mine', async function () {
    const other = await createPlayerWithGame('Other');

    const res = await getCandidates().expect(200).expect('Content-Type', /json/);

    assert.deepEqual(idsOf(res), idsOfWeirdos(other.weirdos));
  });

  it('should not propose the weirdos of a player whose game is finished', async function () {
    const finished = await createPlayerWithGame('Finished');
    await Game.updateOne({ _id: finished.game._id }, { status: 'finished', finishedAt: new Date() }).exec();

    const res = await getCandidates().expect(200);

    assert.deepEqual(res.body, []);
  });

  it('should not propose the weirdos of players in a waiting or playing room', async function () {
    const free = await createPlayerWithGame('Free');
    const waitingCreator = await createPlayerWithGame('WaitingCreator');
    const waitingGuest = await createPlayerWithGame('WaitingGuest');
    const playingCreator = await createPlayerWithGame('PlayingCreator');
    const playingGuest = await createPlayerWithGame('PlayingGuest');
    await createRoom(waitingCreator, waitingGuest, 'waiting');
    await createRoom(playingCreator, playingGuest, 'playing');

    const res = await getCandidates().expect(200);

    // Ni le créateur ni l'invité : seuls les weirdos du joueur libre restent
    assert.deepEqual(idsOf(res), idsOfWeirdos(free.weirdos));
  });

  it('should not propose a locked weirdo', async function () {
    // Cas artificiel : la room est entre deux autres joueurs, mais un de ses parents est un weirdo
    // d'un joueur libre. Ça vérifie que le filtre « verrouillé » marche seul, sans le filtre sur les joueurs.
    const owner = await createPlayerWithGame('Owner');
    const a = await createPlayerWithGame('PlayerA');
    const b = await createPlayerWithGame('PlayerB');
    await Room.create({
      creator: a.player._id,
      guest: b.player._id,
      status: 'waiting',
      weirdoParents: [owner.weirdos[0]._id, b.weirdos[0]._id]
    });

    const res = await getCandidates().expect(200);

    assert.deepEqual(idsOf(res), idsOfWeirdos(owner.weirdos.slice(1)));
  });

  it('should not propose a retired weirdo', async function () {
    const owner = await createPlayerWithGame('Owner');
    await Weirdo.updateOne({ _id: owner.weirdos[0]._id }, { retired: true }).exec();

    const res = await getCandidates().expect(200);

    assert.deepEqual(idsOf(res), idsOfWeirdos(owner.weirdos.slice(1)));
  });

  it('should propose again the weirdos of rooms that are over', async function () {
    const players = [];
    for (const status of ['finished', 'failed', 'declined', 'expired']) {
      const creator = await createPlayerWithGame(`Creator-${status}`);
      const guest = await createPlayerWithGame(`Guest-${status}`);
      await createRoom(creator, guest, status);
      players.push(creator, guest);
    }

    // 8 joueurs × 4 weirdos = 32 possibles, la route en renvoie au plus 10
    const res = await getCandidates().expect(200);

    assert.equal(res.body.length, 10);
    const allowed = new Set(players.flatMap((p) => p.weirdos.map((w) => w.id)));
    for (const weirdo of res.body) {
      assert.ok(allowed.has(weirdo._id));
    }
  });

  it('should return at most 10 candidates, without duplicates', async function () {
    // 3 joueurs × 4 weirdos = 12 possibles
    for (const pseudo of ['Player1', 'Player2', 'Player3']) {
      await createPlayerWithGame(pseudo);
    }

    const res = await getCandidates().expect(200);

    assert.equal(res.body.length, 10);
    assert.equal(new Set(idsOf(res)).size, 10);
  });
});
