import assert from 'node:assert/strict';
import { after, beforeEach, describe, it } from 'node:test';

import mongoose from 'mongoose';
import supertest from 'supertest';

import app from '../app.js';
import Game from '../models/game.js';
import Player from '../models/player.js';
import Skill from '../models/skill.js';
import Weirdo from '../models/weirdo.js';
import { startGame } from '../services/gameService.js';
import { cleanUpDatabase, generateValidJwt } from './utils.js';

beforeEach(cleanUpDatabase);
after(() => mongoose.disconnect());

// Un joueur et sa partie en cours (avec ses 4 weirdos de départ, non parfaits)
async function createPlayerWithGame(pseudo) {
  const player = await Player.create({ pseudo, passwordHash: 'not-a-real-hash' });
  const game = await startGame(player._id);
  return { player, game };
}

// Ajoute à une partie un weirdo de la génération donnée, parfait (toutes les compétences au max) ou non
async function createWeirdo(game, generation, { perfect = true } = {}) {
  const skills = await Skill.find().exec();
  return Weirdo.create({
    playerId: game.playerId,
    gameId: game._id,
    name: `Gen ${generation}`,
    generation,
    skills: skills.map((skill) => ({ skillId: skill._id, level: perfect ? skill.maxLevel : 1 }))
  });
}

describe('GET /leaderboard', function () {
  let me, myToken;
  beforeEach(async function () {
    me = await createPlayerWithGame('MyPlayer');
    myToken = generateValidJwt(me.player);
  });

  // Raccourci : GET /leaderboard avec mon token et des paramètres d'URL
  function getLeaderboard(query = {}) {
    return supertest(app).get('/leaderboard').query(query).set('Authorization', `Bearer ${myToken}`);
  }

  it('should return 401 without a token', async function () {
    await supertest(app).get('/leaderboard').expect(401);
  });

  it('should return 422 for an invalid pagination', async function () {
    await getLeaderboard({ page: 0 }).expect(422);
    await getLeaderboard({ pageSize: 101 }).expect(422);
  });

  it('should be empty when nobody has a perfect weirdo', async function () {
    await createWeirdo(me.game, 3, { perfect: false });

    const res = await getLeaderboard().expect(200).expect('Content-Type', /json/);

    assert.deepEqual(res.body, []);
    assert.equal(res.get('X-Total-Count'), '0');
  });

  it('should return one entry per player with their best perfect weirdo', async function () {
    await createWeirdo(me.game, 7);
    const best = await createWeirdo(me.game, 4);
    await createWeirdo(me.game, 2, { perfect: false });

    const res = await getLeaderboard().expect(200);

    assert.equal(res.get('X-Total-Count'), '1');
    assert.deepEqual(res.body, [
      {
        rank: 1,
        playerId: me.player.id,
        pseudo: 'MyPlayer',
        bestGeneration: 4,
        weirdoId: best.id,
        gameId: me.game.id,
        achievedAt: best.createdAt.toISOString()
      }
    ]);
  });

  it('should count finished games too', async function () {
    // Cas réel : un weirdo parfait termine la partie de son joueur, qui reste classé
    const perfect = await createWeirdo(me.game, 3);
    await Game.updateOne({ _id: me.game._id }, { status: 'finished', finishedAt: new Date() }).exec();

    const res = await getLeaderboard().expect(200);

    assert.equal(res.get('X-Total-Count'), '1');
    assert.equal(res.body[0].weirdoId, perfect.id);
    assert.equal(res.body[0].gameId, me.game.id);
    assert.equal(res.body[0].bestGeneration, 3);
  });

  it('should keep the best weirdo across all games of a player', async function () {
    // Une ancienne partie terminée avec un très bon weirdo parfait…
    const best = await createWeirdo(me.game, 2);
    await Game.updateOne({ _id: me.game._id }, { status: 'finished', finishedAt: new Date() }).exec();
    // … et la nouvelle partie en cours, avec un weirdo parfait moins bon
    const newGame = await startGame(me.player._id);
    await createWeirdo(newGame, 5);

    const res = await getLeaderboard().expect(200);

    // Une seule ligne pour le joueur, avec le meilleur weirdo et la partie où il l'a obtenu
    assert.equal(res.body.length, 1);
    assert.equal(res.body[0].weirdoId, best.id);
    assert.equal(res.body[0].gameId, me.game.id);
    assert.equal(res.body[0].bestGeneration, 2);
  });

  it('should rank by generation, then the first to get there', async function () {
    const slow = await createPlayerWithGame('Slow');
    const first = await createPlayerWithGame('First');
    const second = await createPlayerWithGame('Second');
    // Créés dans cet ordre : First atteint la génération 3 avant Second
    await createWeirdo(slow.game, 6);
    await createWeirdo(first.game, 3);
    await createWeirdo(second.game, 3);

    const res = await getLeaderboard().expect(200);

    assert.deepEqual(
      res.body.map((entry) => [entry.rank, entry.pseudo, entry.bestGeneration]),
      [
        [1, 'First', 3],
        [2, 'Second', 3],
        [3, 'Slow', 6]
      ]
    );
  });

  it('should paginate with a rank that continues across pages', async function () {
    // 5 joueurs classés : générations 1 à 5
    for (let generation = 1; generation <= 5; generation++) {
      const other = await createPlayerWithGame(`Player${generation}`);
      await createWeirdo(other.game, generation);
    }

    const page1 = await getLeaderboard({ page: 1, pageSize: 2 }).expect(200);
    const page3 = await getLeaderboard({ page: 3, pageSize: 2 }).expect(200);

    assert.equal(page1.get('X-Total-Count'), '5');
    assert.deepEqual(page1.body.map((entry) => entry.rank), [1, 2]);
    assert.deepEqual(page3.body.map((entry) => [entry.rank, entry.pseudo]), [[5, 'Player5']]);
  });
});
