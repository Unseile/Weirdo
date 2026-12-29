import assert from 'node:assert/strict';
import { after, beforeEach, describe, it } from 'node:test';

import mongoose from 'mongoose';
import supertest from 'supertest';

import app from '../app.js';
import Game from '../models/game.js';
import Player from '../models/player.js';
import { startGame } from '../services/gameService.js';
import { cleanUpDatabase, generateValidJwt } from './utils.js';

beforeEach(cleanUpDatabase);
after(() => mongoose.disconnect());

describe('GET /players', function () {
  // Un admin (sans partie) et deux joueurs avec une partie de 4 weirdos chacun.
  // Pseudos choisis pour que l'ordre alphabétique soit : Admin1, Alice, Bob
  let admin, alice, bob, adminToken;
  beforeEach(async function () {
    admin = await Player.create({ pseudo: 'Admin1', passwordHash: 'not-a-real-hash', role: 'admin' });
    alice = await Player.create({ pseudo: 'Alice', passwordHash: 'not-a-real-hash' });
    bob = await Player.create({ pseudo: 'Bob', passwordHash: 'not-a-real-hash' });
    await startGame(alice._id);
    await startGame(bob._id);
    adminToken = generateValidJwt(admin);
  });

  // Raccourci : GET /players avec le token admin et des paramètres d'URL
  function listPlayers(query = {}) {
    return supertest(app).get('/players').query(query).set('Authorization', `Bearer ${adminToken}`);
  }

  it('should return 401 without a token', async function () {
    await supertest(app).get('/players').expect(401);
  });

  it('should return 403 for a player who is not an admin', async function () {
    await supertest(app)
      .get('/players')
      .set('Authorization', `Bearer ${generateValidJwt(alice)}`)
      .expect(403);
  });

  it('should list all players sorted by pseudo, with their stats', async function () {
    const res = await listPlayers().expect(200).expect('Content-Type', /json/);

    assert.equal(res.get('X-Total-Count'), '3');
    assert.deepEqual(
      res.body.map((p) => [p.pseudo, p.role, p.gamesPlayed, p.weirdoCount]),
      [
        ['Admin1', 'admin', 0, 0],
        ['Alice', 'player', 1, 4],
        ['Bob', 'player', 1, 4]
      ]
    );

    // Exactement les champs de la doc (PlayerWithStats), et surtout pas le hash
    const [first] = res.body;
    assert.equal(first._id, admin.id);
    assert.deepEqual(Object.keys(first).sort(), [
      '_id',
      'createdAt',
      'gamesPlayed',
      'pseudo',
      'role',
      'weirdoCount'
    ]);
    assert.ok(res.body.every((p) => !('passwordHash' in p)));
  });

  it('should count finished games too', async function () {
    // Alice termine sa partie et en commence une nouvelle : 2 parties, 8 weirdos
    await Game.updateOne({ playerId: alice._id }, { status: 'finished', finishedAt: new Date() });
    await startGame(alice._id);

    const res = await listPlayers().expect(200);

    const aliceStats = res.body.find((p) => p.pseudo === 'Alice');
    assert.equal(aliceStats.gamesPlayed, 2);
    assert.equal(aliceStats.weirdoCount, 8);
  });

  it('should paginate', async function () {
    const page2 = await listPlayers({ page: 2, pageSize: 1 }).expect(200);

    assert.equal(page2.get('X-Total-Count'), '3');
    assert.deepEqual(
      page2.body.map((p) => p.pseudo),
      ['Alice']
    );
  });

  it('should return 422 for invalid pagination', async function () {
    const res = await listPlayers({ page: 0 }).expect(422);

    assert.deepEqual(Object.keys(res.body.errors), ['page']);
  });
});
