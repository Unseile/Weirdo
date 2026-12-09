import Game from '../models/Game.js';
import Skill from '../models/Skill.js';
import Weirdo from '../models/Weirdo.js';
import WeirdoSkill from '../models/WeirdoSkill.js';
import { BASE_WEIRDOS } from '../seed/baseWeirdos.js';

export async function startGame(playerId) {
  const skills = await Skill.find();
  const skillByName = new Map(skills.map(s => [s.name, s]));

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
    // pas de transaction (MongoDB local sans replica set) : on nettoie à la main
    const ids = (await Weirdo.find({ gameId: game._id }).select('_id')).map(w => w._id);
    await WeirdoSkill.deleteMany({ weirdoId: { $in: ids } });
    await Weirdo.deleteMany({ gameId: game._id });
    await Game.deleteOne({ _id: game._id });
    throw err;
  }
  return game;
}