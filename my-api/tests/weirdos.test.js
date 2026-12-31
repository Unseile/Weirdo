import assert from 'node:assert/strict';
import { after, beforeEach, describe, it } from 'node:test';

import mongoose from 'mongoose';
import supertest from 'supertest';

import app from '../app.js';
import Game from '../models/game.js';
import Player from '../models/player.js';
import Room from '../models/room.js';
import Skill from '../models/skill.js';
import Weirdo from '../models/weirdo.js';
import { startGame } from '../services/gameService.js';
import { cleanUpDatabase, generateValidJwt } from './utils.js';

beforeEach(cleanUpDatabase);
after(() => mongoose.disconnect());

// Ajoute un weirdo à une partie, avec toutes les compétences du catalogue au niveau donné
async function createWeirdo(game, { generation = 1, level = 1 } = {}) {
  const skills = await Skill.find().exec();
  return Weirdo.create({
    playerId: game.playerId,
    gameId: game._id,
    name: `Gen ${generation} level ${level}`,
    generation,
    skills: skills.map((skill) => ({ skillId: skill._id, level }))
  });
}

describe('GET /weirdos', function () {
  // Deux joueurs, chacun avec une vraie partie de 4 weirdos de départ
  let me, myGame, myToken, otherGame;
  beforeEach(async function () {
    me = await Player.create({ pseudo: 'Player1', passwordHash: 'not-a-real-hash' });
    const other = await Player.create({ pseudo: 'Player2', passwordHash: 'not-a-real-hash' });
    myGame = await startGame(me._id);
    otherGame = await startGame(other._id);
    myToken = generateValidJwt(me);
  });

  // Raccourci : GET /weirdos avec mon token et des paramètres d'URL
  function listMyWeirdos(query = {}) {
    return supertest(app).get('/weirdos').query(query).set('Authorization', `Bearer ${myToken}`);
  }

  it('should return 401 without a token', async function () {
    await supertest(app).get('/weirdos').expect(401);
  });

  it('should list only my weirdos, newest first', async function () {
    const res = await listMyWeirdos().expect(200).expect('Content-Type', /json/);

    assert.equal(res.get('X-Total-Count'), '4');
    assert.equal(res.body.length, 4);
    for (const weirdo of res.body) {
      assert.equal(weirdo.playerId, me.id);
      // skillId est un simple id (pas peuplé), comme dans la doc
      assert.match(weirdo.skills[0].skillId, /^[0-9a-f]{24}$/);
    }

    // Du plus récent au plus ancien
    const dates = res.body.map((weirdo) => new Date(weirdo.createdAt).getTime());
    for (let i = 1; i < dates.length; i++) {
      assert.ok(dates[i - 1] >= dates[i], 'weirdos are not sorted by createdAt descending');
    }

    // Base de données : ce sont bien tous mes weirdos
    const myIds = (await Weirdo.find({ playerId: me._id }).exec()).map((w) => w.id).sort();
    assert.deepEqual(res.body.map((w) => w._id).sort(), myIds);
  });

  it('should paginate without duplicates', async function () {
    const page1 = await listMyWeirdos({ page: 1, pageSize: 3 }).expect(200);
    const page2 = await listMyWeirdos({ page: 2, pageSize: 3 }).expect(200);

    assert.equal(page1.body.length, 3);
    assert.equal(page2.body.length, 1);
    // Le total compte tous les weirdos, pas seulement ceux de la page
    assert.equal(page1.get('X-Total-Count'), '4');
    assert.equal(page2.get('X-Total-Count'), '4');

    const ids = [...page1.body, ...page2.body].map((w) => w._id);
    assert.equal(new Set(ids).size, 4);
  });

  it('should filter by generation', async function () {
    const child = await createWeirdo(myGame, { generation: 2 });

    const res = await listMyWeirdos({ generation: 2 }).expect(200);

    assert.deepEqual(res.body.map((w) => w._id), [child.id]);
    assert.equal(res.get('X-Total-Count'), '1');
  });

  it('should filter by isPerfect', async function () {
    const perfect = await createWeirdo(myGame, { generation: 3, level: 5 });
    assert.equal(perfect.isPerfect, true);

    const perfectRes = await listMyWeirdos({ isPerfect: 'true' }).expect(200);
    assert.deepEqual(perfectRes.body.map((w) => w._id), [perfect.id]);

    const notPerfectRes = await listMyWeirdos({ isPerfect: 'false' }).expect(200);
    assert.equal(notPerfectRes.body.length, 4);
    assert.ok(notPerfectRes.body.every((w) => w.isPerfect === false));
  });

  it('should filter by gameId, and never show weirdos of another player', async function () {
    const mine = await listMyWeirdos({ gameId: myGame.id }).expect(200);
    assert.equal(mine.body.length, 4);
    assert.ok(mine.body.every((w) => w.gameId === myGame.id));

    // La partie d'un autre joueur : ses weirdos ne sont pas à moi
    const other = await listMyWeirdos({ gameId: otherGame.id }).expect(200);
    assert.deepEqual(other.body, []);
    assert.equal(other.get('X-Total-Count'), '0');
  });

  it('should filter by retired, and list retired weirdos by default', async function () {
    const retired = await createWeirdo(myGame, { generation: 2 });
    await Weirdo.updateOne({ _id: retired._id }, { retired: true }).exec();
    // Un ancien weirdo, sans le champ retired : il compte comme « pas en retraite »
    const old = await createWeirdo(myGame, { generation: 2 });
    await Weirdo.collection.updateOne({ _id: old._id }, { $unset: { retired: '' } });

    const all = await listMyWeirdos().expect(200);
    assert.equal(all.get('X-Total-Count'), '6');

    const retiredRes = await listMyWeirdos({ retired: 'true' }).expect(200);
    assert.deepEqual(retiredRes.body.map((w) => w._id), [retired.id]);

    const activeRes = await listMyWeirdos({ retired: 'false' }).expect(200);
    assert.equal(activeRes.get('X-Total-Count'), '5');
    assert.ok(activeRes.body.every((w) => w._id !== retired.id));
  });

  it('should return 422 for invalid filters', async function () {
    const cases = [
      [{ gameId: 'abc' }, 'gameId'],
      [{ generation: '0' }, 'generation'],
      [{ generation: 'abc' }, 'generation'],
      [{ isPerfect: 'oui' }, 'isPerfect'],
      [{ retired: 'oui' }, 'retired']
    ];
    for (const [query, field] of cases) {
      const res = await listMyWeirdos(query).expect(422).expect('Content-Type', /json/);
      assert.deepEqual(Object.keys(res.body.errors), [field]);
    }
  });

  it('should return 422 for invalid pagination', async function () {
    const res = await listMyWeirdos({ page: 0 }).expect(422);

    assert.deepEqual(Object.keys(res.body.errors), ['page']);
  });
});

describe('GET /weirdos/:id', function () {
  // Moi et un autre joueur, chacun avec une vraie partie de 4 weirdos
  let myToken, myWeirdo, otherWeirdo;
  beforeEach(async function () {
    const me = await Player.create({ pseudo: 'Player1', passwordHash: 'not-a-real-hash' });
    const other = await Player.create({ pseudo: 'Player2', passwordHash: 'not-a-real-hash' });
    await startGame(me._id);
    await startGame(other._id);
    myToken = generateValidJwt(me);
    myWeirdo = await Weirdo.findOne({ playerId: me._id }).exec();
    otherWeirdo = await Weirdo.findOne({ playerId: other._id }).exec();
  });

  it('should return one of my weirdos', async function () {
    const res = await supertest(app)
      .get(`/weirdos/${myWeirdo.id}`)
      .set('Authorization', `Bearer ${myToken}`)
      .expect(200)
      .expect('Content-Type', /json/);

    // Réponse identique à ce qui est en base
    assert.equal(res.body._id, myWeirdo.id);
    assert.equal(res.body.name, myWeirdo.name);
    assert.equal(res.body.playerId, String(myWeirdo.playerId));
    assert.equal(res.body.gameId, String(myWeirdo.gameId));
    assert.equal(res.body.generation, myWeirdo.generation);
    assert.equal(res.body.isPerfect, myWeirdo.isPerfect);
    // skillId est un simple id (pas peuplé), comme dans la doc
    assert.deepEqual(
      res.body.skills,
      myWeirdo.skills.map((s) => ({ skillId: String(s.skillId), level: s.level }))
    );
  });

  it("should return another player's weirdo", async function () {
    const res = await supertest(app)
      .get(`/weirdos/${otherWeirdo.id}`)
      .set('Authorization', `Bearer ${myToken}`)
      .expect(200);

    assert.equal(res.body._id, otherWeirdo.id);
    assert.equal(res.body.playerId, String(otherWeirdo.playerId));
  });

  it('should return 401 without a token', async function () {
    await supertest(app).get(`/weirdos/${myWeirdo.id}`).expect(401);
  });

  it('should return 404 for an unknown id', async function () {
    const res = await supertest(app)
      .get(`/weirdos/${new mongoose.Types.ObjectId()}`)
      .set('Authorization', `Bearer ${myToken}`)
      .expect(404)
      .expect('Content-Type', /json/);

    assert.deepEqual(res.body, { message: 'Weirdo not found' });
  });

  it('should return 404 for a malformed id', async function () {
    const res = await supertest(app)
      .get('/weirdos/abc')
      .set('Authorization', `Bearer ${myToken}`)
      .expect(404);

    assert.deepEqual(res.body, { message: 'Weirdo not found' });
  });
});

describe('PUT /weirdos/:id', function () {
  // Moi et un autre joueur, chacun avec une vraie partie de 4 weirdos
  let myToken, myWeirdo, otherWeirdo;
  beforeEach(async function () {
    const me = await Player.create({ pseudo: 'Player1', passwordHash: 'not-a-real-hash' });
    const other = await Player.create({ pseudo: 'Player2', passwordHash: 'not-a-real-hash' });
    await startGame(me._id);
    await startGame(other._id);
    myToken = generateValidJwt(me);
    myWeirdo = await Weirdo.findOne({ playerId: me._id }).exec();
    otherWeirdo = await Weirdo.findOne({ playerId: other._id }).exec();
  });

  // Raccourci : PUT /weirdos/:id avec mon token
  function renameWeirdo(id, body) {
    return supertest(app).put(`/weirdos/${id}`).set('Authorization', `Bearer ${myToken}`).send(body);
  }

  it('should rename my weirdo', async function () {
    const res = await renameWeirdo(myWeirdo.id, { name: '  Nouveau nom  ' })
      .expect(200)
      .expect('Content-Type', /json/);

    // Les espaces autour sont retirés (trim dans le modèle)
    assert.equal(res.body._id, myWeirdo.id);
    assert.equal(res.body.name, 'Nouveau nom');

    const updated = await Weirdo.findById(myWeirdo.id).exec();
    assert.equal(updated.name, 'Nouveau nom');
  });

  it('should ignore every field except name', async function () {
    const otherSkillId = new mongoose.Types.ObjectId();
    await renameWeirdo(myWeirdo.id, {
      name: 'Nouveau nom',
      playerId: otherWeirdo.playerId,
      gameId: otherWeirdo.gameId,
      generation: 99,
      parents: [otherWeirdo.id],
      skills: [{ skillId: otherSkillId, level: 5 }],
      isPerfect: true
    }).expect(200);

    // Base de données : seul le nom a changé
    const updated = await Weirdo.findById(myWeirdo.id).exec();
    assert.equal(updated.name, 'Nouveau nom');
    assert.equal(String(updated.playerId), String(myWeirdo.playerId));
    assert.equal(String(updated.gameId), String(myWeirdo.gameId));
    assert.equal(updated.generation, myWeirdo.generation);
    assert.deepEqual(updated.parents, myWeirdo.parents);
    assert.deepEqual(updated.toObject().skills, myWeirdo.toObject().skills);
    assert.equal(updated.isPerfect, myWeirdo.isPerfect);
  });

  it('should return 401 without a token', async function () {
    await supertest(app).put(`/weirdos/${myWeirdo.id}`).send({ name: 'Nouveau nom' }).expect(401);

    const unchanged = await Weirdo.findById(myWeirdo.id).exec();
    assert.equal(unchanged.name, myWeirdo.name);
  });

  it("should return 403 for another player's weirdo", async function () {
    const res = await renameWeirdo(otherWeirdo.id, { name: 'Volé' }).expect(403);

    assert.deepEqual(res.body, { message: 'You are not the owner of this weirdo' });
    const unchanged = await Weirdo.findById(otherWeirdo.id).exec();
    assert.equal(unchanged.name, otherWeirdo.name);
  });

  it('should return 404 for an unknown or malformed id', async function () {
    await renameWeirdo(new mongoose.Types.ObjectId(), { name: 'Nouveau nom' }).expect(404);
    await renameWeirdo('abc', { name: 'Nouveau nom' }).expect(404);
  });

  it('should return 422 if name is missing, empty or too long', async function () {
    for (const body of [{}, { name: '' }, { name: '   ' }, { name: 'a'.repeat(31) }]) {
      const res = await renameWeirdo(myWeirdo.id, body).expect(422).expect('Content-Type', /json/);
      assert.deepEqual(Object.keys(res.body.errors), ['name']);
    }

    const unchanged = await Weirdo.findById(myWeirdo.id).exec();
    assert.equal(unchanged.name, myWeirdo.name);
  });

  it('should accept a name of exactly 30 characters', async function () {
    const res = await renameWeirdo(myWeirdo.id, { name: 'a'.repeat(30) }).expect(200);

    assert.equal(res.body.name, 'a'.repeat(30));
  });
});

describe('DELETE /weirdos/:id', function () {
  // Moi (4 weirdos de départ + 1 en plus) et un autre joueur (4 weirdos de départ)
  let me, myGame, myToken, other, extraWeirdo, otherWeirdo;
  beforeEach(async function () {
    me = await Player.create({ pseudo: 'Player1', passwordHash: 'not-a-real-hash' });
    other = await Player.create({ pseudo: 'Player2', passwordHash: 'not-a-real-hash' });
    myGame = await startGame(me._id);
    await startGame(other._id);
    myToken = generateValidJwt(me);
    extraWeirdo = await createWeirdo(myGame, { generation: 2 });
    otherWeirdo = await Weirdo.findOne({ playerId: other._id }).exec();
  });

  // Raccourci : DELETE /weirdos/:id avec un token (le mien par défaut)
  function deleteWeirdo(id, token = myToken) {
    return supertest(app).delete(`/weirdos/${id}`).set('Authorization', `Bearer ${token}`);
  }

  it('should delete my weirdo when my game keeps at least 4', async function () {
    const res = await deleteWeirdo(extraWeirdo.id).expect(204);

    assert.equal(res.text, '');
    assert.equal(await Weirdo.findById(extraWeirdo.id).exec(), null);
    assert.equal(await Weirdo.countDocuments({ gameId: myGame._id }), 4);
  });

  it('should return 401 without a token', async function () {
    await supertest(app).delete(`/weirdos/${extraWeirdo.id}`).expect(401);

    assert.ok(await Weirdo.exists({ _id: extraWeirdo._id }));
  });

  it("should return 403 for another player's weirdo", async function () {
    await deleteWeirdo(otherWeirdo.id).expect(403);

    assert.ok(await Weirdo.exists({ _id: otherWeirdo._id }));
  });

  it("should return 403 for another player's weirdo, even for an admin", async function () {
    const admin = await Player.create({ pseudo: 'Admin1', passwordHash: 'not-a-real-hash', role: 'admin' });

    await deleteWeirdo(extraWeirdo.id, generateValidJwt(admin)).expect(403);

    assert.ok(await Weirdo.exists({ _id: extraWeirdo._id }));
  });

  it('should return 404 for an unknown or malformed id', async function () {
    await deleteWeirdo(new mongoose.Types.ObjectId()).expect(404);
    await deleteWeirdo('abc').expect(404);
  });

  it('should return 409 WEIRDO_PERFECT for a perfect weirdo', async function () {
    const perfect = await createWeirdo(myGame, { generation: 3, level: 5 });
    assert.equal(perfect.isPerfect, true);

    const res = await deleteWeirdo(perfect.id).expect(409).expect('Content-Type', /json/);

    assert.deepEqual(res.body, {
      code: 'WEIRDO_PERFECT',
      message: 'A perfect weirdo cannot be deleted'
    });
    assert.ok(await Weirdo.exists({ _id: perfect._id }));
  });

  // Une room entre l'autre joueur (créateur) et moi (invité), avec le weirdo donné comme parent
  function createRoomWith(weirdo, status) {
    return Room.create({
      creator: other._id,
      guest: me._id,
      status,
      weirdoParents: [otherWeirdo._id, weirdo._id]
    });
  }

  for (const status of ['waiting', 'playing']) {
    it(`should return 409 WEIRDO_LOCKED for a parent in a ${status} room`, async function () {
      await createRoomWith(extraWeirdo, status);

      const res = await deleteWeirdo(extraWeirdo.id).expect(409).expect('Content-Type', /json/);

      assert.deepEqual(res.body, {
        code: 'WEIRDO_LOCKED',
        message: 'This weirdo is used in a room in progress'
      });
      assert.ok(await Weirdo.exists({ _id: extraWeirdo._id }));
    });
  }

  it('should delete a weirdo whose rooms are all over', async function () {
    for (const status of ['finished', 'failed', 'declined', 'expired']) {
      await createRoomWith(extraWeirdo, status);
    }

    await deleteWeirdo(extraWeirdo.id).expect(204);

    assert.equal(await Weirdo.findById(extraWeirdo.id).exec(), null);
  });

  it('should return WEIRDO_LOCKED before MIN_WEIRDOS when both apply', async function () {
    await Weirdo.deleteOne({ _id: extraWeirdo._id });
    const baseWeirdo = await Weirdo.findOne({ gameId: myGame._id }).exec();
    await createRoomWith(baseWeirdo, 'waiting');

    const res = await deleteWeirdo(baseWeirdo.id).expect(409);

    assert.equal(res.body.code, 'WEIRDO_LOCKED');
  });

  it('should return 409 MIN_WEIRDOS when my game in progress has only 4 weirdos', async function () {
    await Weirdo.deleteOne({ _id: extraWeirdo._id });
    const baseWeirdo = await Weirdo.findOne({ gameId: myGame._id }).exec();

    const res = await deleteWeirdo(baseWeirdo.id).expect(409).expect('Content-Type', /json/);

    assert.deepEqual(res.body, {
      code: 'MIN_WEIRDOS',
      message: 'A game in progress must keep at least 4 weirdos'
    });
    assert.equal(await Weirdo.countDocuments({ gameId: myGame._id }), 4);
  });

  it('should return 409 MIN_WEIRDOS when only 4 weirdos are not retired', async function () {
    // 5 weirdos dont 1 en retraite : il n'en reste que 4 actifs
    const [retired, active] = await Weirdo.find({ gameId: myGame._id }).limit(2).exec();
    await Weirdo.updateOne({ _id: retired._id }, { retired: true }).exec();

    const res = await deleteWeirdo(active.id).expect(409);

    assert.equal(res.body.code, 'MIN_WEIRDOS');
    assert.equal(await Weirdo.countDocuments({ gameId: myGame._id }), 5);
  });

  it('should delete a retired weirdo even when only 4 weirdos are not retired', async function () {
    // 5 weirdos dont 1 en retraite : le supprimer laisse toujours les 4 actifs
    await Weirdo.updateOne({ _id: extraWeirdo._id }, { retired: true }).exec();

    await deleteWeirdo(extraWeirdo.id).expect(204);

    assert.equal(await Weirdo.findById(extraWeirdo.id).exec(), null);
  });

  it('should allow going below 4 weirdos in a finished game', async function () {
    await Weirdo.deleteOne({ _id: extraWeirdo._id });
    await Game.updateOne({ _id: myGame._id }, { status: 'finished', finishedAt: new Date() });
    const baseWeirdo = await Weirdo.findOne({ gameId: myGame._id }).exec();

    await deleteWeirdo(baseWeirdo.id).expect(204);

    assert.equal(await Weirdo.countDocuments({ gameId: myGame._id }), 3);
  });
});
