import assert from 'node:assert/strict';
import { after, beforeEach, describe, it } from 'node:test';

import mongoose from 'mongoose';
import supertest from 'supertest';

import app from '../app.js';
import Player from '../models/player.js';
import Skill from '../models/skill.js';
import { SKILLS } from '../seed/skills.js';
import { startGame } from '../services/gameService.js';
import { cleanUpDatabase, generateValidJwt } from './utils.js';

// cleanUpDatabase réinsère le catalogue SKILLS avant chaque test.
beforeEach(cleanUpDatabase);
after(() => mongoose.disconnect());

// Crée un admin et un joueur normal, et renvoie leurs tokens (pour les routes admin)
async function createTokens() {
  const admin = await Player.create({ pseudo: 'Admin1', passwordHash: 'not-a-real-hash', role: 'admin' });
  const player = await Player.create({ pseudo: 'Player1', passwordHash: 'not-a-real-hash' });
  return { adminToken: generateValidJwt(admin), playerToken: generateValidJwt(player) };
}

describe('GET /skills', function () {
  it('should list all skills sorted by name, without a token', async function () {
    const res = await supertest(app)
      .get('/skills')
      .expect(200)
      .expect('Content-Type', /json/);

    // Tous les skills du catalogue, triés par nom
    const expectedNames = SKILLS.map((skill) => skill.name).sort();
    assert.deepEqual(
      res.body.map((skill) => skill.name),
      expectedNames
    );

    // Chaque élément a un _id et le bon maxLevel
    for (const skill of res.body) {
      assert.match(skill._id, /^[0-9a-f]{24}$/);
      const fromCatalog = SKILLS.find((s) => s.name === skill.name);
      assert.equal(skill.maxLevel, fromCatalog.maxLevel);
    }
  });
});

describe('GET /skills/:id', function () {
  it('should return one skill, without a token', async function () {
    const skill = await Skill.findOne().exec();

    const res = await supertest(app)
      .get(`/skills/${skill.id}`)
      .expect(200)
      .expect('Content-Type', /json/);

    assert.equal(res.body._id, skill.id);
    assert.equal(res.body.name, skill.name);
    assert.equal(res.body.maxLevel, skill.maxLevel);
  });

  it('should return 404 for an unknown id', async function () {
    const unknownId = new mongoose.Types.ObjectId();

    const res = await supertest(app)
      .get(`/skills/${unknownId}`)
      .expect(404)
      .expect('Content-Type', /json/);

    assert.deepEqual(res.body, { message: 'Skill not found' });
  });

  it('should return 404 for a malformed id', async function () {
    const res = await supertest(app)
      .get('/skills/abc')
      .expect(404)
      .expect('Content-Type', /json/);

    assert.deepEqual(res.body, { message: 'Skill not found' });
  });
});

describe('POST /skills', function () {
  let adminToken, playerToken;
  beforeEach(async function () {
    ({ adminToken, playerToken } = await createTokens());
  });

  it('should create a skill as an admin', async function () {
    const res = await supertest(app)
      .post('/skills')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ name: 'Endurance', maxLevel: 3 })
      .expect(201)
      .expect('Content-Type', /json/);

    // Réponse : le skill créé, et Location pointe vers lui
    assert.match(res.body._id, /^[0-9a-f]{24}$/);
    assert.equal(res.body.name, 'Endurance');
    assert.equal(res.body.maxLevel, 3);
    assert.equal(res.get('Location'), `/skills/${res.body._id}`);

    // Base de données : le skill est enregistré
    const skill = await Skill.findById(res.body._id).exec();
    assert.ok(skill, 'the skill was not saved to the database');
    assert.equal(skill.name, 'Endurance');
    assert.equal(skill.maxLevel, 3);
  });

  it('should return 401 without a token', async function () {
    await supertest(app).post('/skills').send({ name: 'Endurance', maxLevel: 3 }).expect(401);

    assert.equal(await Skill.exists({ name: 'Endurance' }), null);
  });

  it('should return 403 for a player who is not an admin', async function () {
    await supertest(app)
      .post('/skills')
      .set('Authorization', `Bearer ${playerToken}`)
      .send({ name: 'Endurance', maxLevel: 3 })
      .expect(403);

    assert.equal(await Skill.exists({ name: 'Endurance' }), null);
  });

  it('should return 409 if the name already exists', async function () {
    const res = await supertest(app)
      .post('/skills')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ name: SKILLS[0].name, maxLevel: 3 })
      .expect(409)
      .expect('Content-Type', /json/);

    assert.deepEqual(res.body, { message: 'name already exists' });
    assert.equal(await Skill.countDocuments({ name: SKILLS[0].name }), 1);
  });

  it('should return 422 if fields are missing', async function () {
    const res = await supertest(app)
      .post('/skills')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({})
      .expect(422)
      .expect('Content-Type', /json/);

    assert.deepEqual(Object.keys(res.body.errors).sort(), ['maxLevel', 'name']);
    assert.equal(await Skill.countDocuments(), SKILLS.length);
  });

  it('should return 422 if maxLevel is out of range or not an integer', async function () {
    for (const maxLevel of [0, 6, 2.5]) {
      const res = await supertest(app)
        .post('/skills')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ name: 'Endurance', maxLevel })
        .expect(422);

      assert.deepEqual(Object.keys(res.body.errors), ['maxLevel']);
    }
    assert.equal(await Skill.exists({ name: 'Endurance' }), null);
  });
});

describe('PUT /skills/:id', function () {
  let adminToken, playerToken, skill;
  beforeEach(async function () {
    ({ adminToken, playerToken } = await createTokens());
    skill = await Skill.findOne().exec();
  });

  it('should replace a skill as an admin', async function () {
    const res = await supertest(app)
      .put(`/skills/${skill.id}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ name: 'Endurance', maxLevel: 4 })
      .expect(200)
      .expect('Content-Type', /json/);

    assert.equal(res.body._id, skill.id);
    assert.equal(res.body.name, 'Endurance');
    assert.equal(res.body.maxLevel, 4);

    const updated = await Skill.findById(skill.id).exec();
    assert.equal(updated.name, 'Endurance');
    assert.equal(updated.maxLevel, 4);
  });

  it('should return 401 without a token', async function () {
    await supertest(app).put(`/skills/${skill.id}`).send({ name: 'Endurance', maxLevel: 4 }).expect(401);

    const unchanged = await Skill.findById(skill.id).exec();
    assert.equal(unchanged.name, skill.name);
  });

  it('should return 403 for a player who is not an admin', async function () {
    await supertest(app)
      .put(`/skills/${skill.id}`)
      .set('Authorization', `Bearer ${playerToken}`)
      .send({ name: 'Endurance', maxLevel: 4 })
      .expect(403);

    const unchanged = await Skill.findById(skill.id).exec();
    assert.equal(unchanged.name, skill.name);
  });

  it('should return 404 for an unknown id', async function () {
    await supertest(app)
      .put(`/skills/${new mongoose.Types.ObjectId()}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ name: 'Endurance', maxLevel: 4 })
      .expect(404);
  });

  it('should return 409 if another skill has this name', async function () {
    const other = await Skill.findOne({ _id: { $ne: skill._id } }).exec();

    const res = await supertest(app)
      .put(`/skills/${skill.id}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ name: other.name, maxLevel: 4 })
      .expect(409);

    assert.deepEqual(res.body, { message: 'name already exists' });
    const unchanged = await Skill.findById(skill.id).exec();
    assert.equal(unchanged.name, skill.name);
  });

  it('should return 422 if a field is missing', async function () {
    const res = await supertest(app)
      .put(`/skills/${skill.id}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ name: 'Endurance' })
      .expect(422);

    assert.deepEqual(Object.keys(res.body.errors), ['maxLevel']);
    const unchanged = await Skill.findById(skill.id).exec();
    assert.equal(unchanged.name, skill.name);
    assert.equal(unchanged.maxLevel, skill.maxLevel);
  });
});

describe('DELETE /skills/:id', function () {
  let adminToken, playerToken, skill;
  beforeEach(async function () {
    ({ adminToken, playerToken } = await createTokens());
    skill = await Skill.findOne().exec();
  });

  it('should delete an unused skill as an admin', async function () {
    const res = await supertest(app)
      .delete(`/skills/${skill.id}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(204);

    assert.equal(res.text, '');
    assert.equal(await Skill.findById(skill.id).exec(), null);
  });

  it('should return 401 without a token', async function () {
    await supertest(app).delete(`/skills/${skill.id}`).expect(401);

    assert.ok(await Skill.exists({ _id: skill._id }));
  });

  it('should return 403 for a player who is not an admin', async function () {
    await supertest(app)
      .delete(`/skills/${skill.id}`)
      .set('Authorization', `Bearer ${playerToken}`)
      .expect(403);

    assert.ok(await Skill.exists({ _id: skill._id }));
  });

  it('should return 404 for an unknown id', async function () {
    await supertest(app)
      .delete(`/skills/${new mongoose.Types.ObjectId()}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(404);
  });

  it('should return 409 if weirdos still use the skill', async function () {
    // Une vraie partie : ses 4 weirdos de départ utilisent tout le catalogue
    const owner = await Player.create({ pseudo: 'Owner1', passwordHash: 'not-a-real-hash' });
    await startGame(owner._id);

    const res = await supertest(app)
      .delete(`/skills/${skill.id}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(409)
      .expect('Content-Type', /json/);

    assert.deepEqual(res.body, { message: 'Skill is still used by weirdos' });
    assert.ok(await Skill.exists({ _id: skill._id }));
  });
});
