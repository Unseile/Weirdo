import assert from 'node:assert/strict';
import { after, before, beforeEach, describe, it } from 'node:test';

import mongoose from 'mongoose';

import Player from '../models/player.js';
import Weirdo from '../models/weirdo.js';
import { startGame } from '../services/gameService.js';
import { MAX_MATINGS, recordMating } from '../services/retirement.js';
import { cleanUpDatabase } from './utils.js';

// Test du service seul : pas besoin de l'app, on se connecte directement à la base de .env-test.
// Sans session, recordMating n'a pas besoin de transaction (donc pas de replica set).

describe('recordMating', function () {
  let weirdo;

  before(async function () {
    await mongoose.connect(process.env.DATABASE_URL);
  });

  beforeEach(async function () {
    await cleanUpDatabase();
    const player = await Player.create({ pseudo: 'Player1', passwordHash: 'not-a-real-hash' });
    const game = await startGame(player._id);
    weirdo = await Weirdo.findOne({ gameId: game._id }).exec();
  });

  after(() => mongoose.disconnect());

  it('should start with no mating and not retired', function () {
    assert.equal(weirdo.matingCount, 0);
    assert.equal(weirdo.retired, false);
  });

  it('should count one mating without retiring the weirdo', async function () {
    await recordMating(weirdo._id);

    const updated = await Weirdo.findById(weirdo._id).exec();
    assert.equal(updated.matingCount, 1);
    assert.equal(updated.retired, false);
  });

  it(`should retire the weirdo after ${MAX_MATINGS} matings`, async function () {
    await recordMating(weirdo._id);
    await recordMating(weirdo._id);

    const updated = await Weirdo.findById(weirdo._id).exec();
    assert.equal(updated.matingCount, 2);
    assert.equal(updated.retired, true);
  });

  it('should work on an old weirdo without the new fields', async function () {
    // Simule un weirdo créé avant l'ajout de matingCount et retired
    await Weirdo.collection.updateOne({ _id: weirdo._id }, { $unset: { matingCount: '', retired: '' } });

    await recordMating(weirdo._id);

    const updated = await Weirdo.collection.findOne({ _id: weirdo._id });
    assert.equal(updated.matingCount, 1);
    assert.equal(updated.retired, undefined);
  });

  it('should not change the other weirdos', async function () {
    await recordMating(weirdo._id);
    await recordMating(weirdo._id);

    const others = await Weirdo.find({ _id: { $ne: weirdo._id } }).exec();
    assert.ok(others.every((w) => w.matingCount === 0 && w.retired === false));
  });
});
