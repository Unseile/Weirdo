import assert from 'node:assert/strict';
import { after, beforeEach, describe, it } from 'node:test';

import bcrypt from 'bcrypt';
import jwt from 'jsonwebtoken';
import mongoose from 'mongoose';
import supertest from 'supertest';

import app from '../app.js';
import Game from '../models/game.js';
import Player from '../models/player.js';
import Weirdo from '../models/weirdo.js';
import { cleanUpDatabase } from './utils.js';

const credentials = { pseudo: 'Player1', password: 'motdepasse1' };

beforeEach(cleanUpDatabase);
after(() => mongoose.disconnect());

describe('POST /auth/register', function () {
  it('should create a player with a game and 4 weirdos', async function () {
    const res = await supertest(app)
      .post('/auth/register')
      .send(credentials)
      .expect(201)
      .expect('Content-Type', /json/);

    // Réponse : ids au bon format, aucune autre propriété (surtout pas le hash).
    const { _id: id, gameId, ...rest } = res.body;
    assert.match(id, /^[0-9a-f]{24}$/);
    assert.match(gameId, /^[0-9a-f]{24}$/);
    assert.deepEqual(rest, { pseudo: 'Player1', role: 'player' });

    // Base de données : le mot de passe est haché, pas stocké tel quel.
    const player = await Player.findById(id).select('+passwordHash').exec();
    assert.ok(player, 'the player was not saved to the database');
    assert.notEqual(player.passwordHash, 'motdepasse1');
    assert.ok(await bcrypt.compare('motdepasse1', player.passwordHash));

    // Une partie et 4 weirdos, chacun avec les 5 compétences.
    assert.equal(await Game.countDocuments({ playerId: id }).exec(), 1);
    const weirdos = await Weirdo.find({ gameId }).exec();
    assert.equal(weirdos.length, 4);
    for (const weirdo of weirdos) {
      assert.equal(weirdo.skills.length, 5);
    }
  });

  it('should not create a player with a pseudo that already exists', async function () {
    await supertest(app).post('/auth/register').send(credentials).expect(201);

    const res = await supertest(app)
      .post('/auth/register')
      .send(credentials)
      .expect(409)
      .expect('Content-Type', /json/);

    assert.deepEqual(res.body, { message: 'pseudo already exists' });
    assert.equal(await Player.countDocuments().exec(), 1);
    assert.equal(await Game.countDocuments().exec(), 1);
  });

  it('should not create a player with invalid data', async function () {
    const res = await supertest(app)
      .post('/auth/register')
      .send({ pseudo: 'Pl' })
      .expect(422)
      .expect('Content-Type', /json/);

    assert.deepEqual(Object.keys(res.body.errors).sort(), ['password', 'pseudo']);
    assert.equal(await Player.countDocuments().exec(), 0);
  });
});

describe('POST /auth/login', function () {
  let playerId;
  beforeEach(async function () {
    // Fixture : un joueur inscrit (chaque test prépare ses propres données).
    const res = await supertest(app).post('/auth/register').send(credentials);
    playerId = res.body._id;
  });

  it('should return a valid token', async function () {
    const res = await supertest(app)
      .post('/auth/login')
      .send(credentials)
      .expect(200)
      .expect('Content-Type', /json/);

    const payload = jwt.verify(res.body.token, process.env.JWT_SECRET);
    assert.equal(payload.sub, playerId);
    assert.equal(payload.role, 'player');
    assert.ok(payload.exp > payload.iat, 'the token must expire');
  });

  it('should reject a wrong password', async function () {
    const res = await supertest(app)
      .post('/auth/login')
      .send({ ...credentials, password: 'faux' })
      .expect(401);
    assert.deepEqual(res.body, { message: 'Invalid pseudo or password' });
  });

  it('should reject an unknown pseudo with the same response', async function () {
    const res = await supertest(app)
      .post('/auth/login')
      .send({ ...credentials, pseudo: 'Inconnu' })
      .expect(401);
    assert.deepEqual(res.body, { message: 'Invalid pseudo or password' });
  });

  it('should reject a missing field', async function () {
    await supertest(app).post('/auth/login').send({ pseudo: 'Player1' }).expect(422);
  });
});