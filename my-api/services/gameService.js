<<<<<<< HEAD
import Game from '../models/game.js';
import Skill from '../models/skill.js';
import Weirdo from '../models/weirdo.js';
import WeirdoSkill from '../models/weirdoskill.js';
=======
import createError from 'http-errors';
import Game from '../models/Game.js';
import Skill from '../models/Skill.js';
import Weirdo from '../models/Weirdo.js';
import WeirdoSkill from '../models/WeirdoSkill.js';
>>>>>>> 014d8e59850c9044e08a8870c8c90f46183e0fea
import { BASE_WEIRDOS } from '../seed/baseWeirdos.js';

export async function startGame(playerId) {
  // 1. règle métier : une seule partie en cours -> 409 explicite
  if (await Game.exists({ playerId, status: 'in_game' })) {
    throw createError(409, 'You already have a game in progress');
  }

  const skills = await Skill.find();
  const skillByName = new Map(skills.map(s => [s.name, s]));

  // 2. seed manquant -> erreur claire plutôt qu'un TypeError obscur
  for (const base of BASE_WEIRDOS) {
    for (const name of Object.keys(base.levels)) {
      if (!skillByName.has(name)) {
        throw createError(500, `Skill "${name}" missing in database (run the seed)`);
      }
    }
  }

  const game = await Game.create({ playerId });
  try {
    for (const base of BASE_WEIRDOS) {
      const weirdo = await Weirdo.create({
        playerId, gameId: game._id, name: base.name, characterDesign: base.characterDesign,
      });
      await WeirdoSkill.insertMany(
        Object.entries(base.levels).map(([name, level]) => ({
          weirdoId: weirdo._id, skillId: skillByName.get(name)._id, level,
        }))
      );
    }
  } catch (err) {
    // pas de transaction : nettoyage manuel
    const ids = (await Weirdo.find({ gameId: game._id }).select('_id')).map(w => w._id);
    await WeirdoSkill.deleteMany({ weirdoId: { $in: ids } });
    await Weirdo.deleteMany({ gameId: game._id });
    await Game.deleteOne({ _id: game._id });
    throw err;
  }
  return game;
}