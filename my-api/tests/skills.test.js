import assert from 'node:assert/strict';
import { after, beforeEach, describe, it } from 'node:test';

import mongoose from 'mongoose';
import supertest from 'supertest';

import app from '../app.js';
import Skill from '../models/skill.js';
import { SKILLS } from '../seed/skills.js';
import { cleanUpDatabase } from './utils.js';

// cleanUpDatabase réinsère le catalogue SKILLS avant chaque test.
beforeEach(cleanUpDatabase);
after(() => mongoose.disconnect());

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
