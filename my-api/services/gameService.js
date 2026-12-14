import Game from "../models/game.js";
import Skill from "../models/skill.js";
import Weirdo from "../models/weirdo.js";
import { BASE_WEIRDOS } from "../seed/baseWeirdos.js";

export async function startGame(playerId) {
  const skills = await Skill.find();
  const skillByName = new Map(skills.map((s) => [s.name, s]));

  const game = await Game.create({ playerId });
  try {
    for (const base of BASE_WEIRDOS) {
      // Les compétences sont imbriquées dans le weirdo : un seul create suffit
      const weirdoSkills = Object.entries(base.levels).map(([name, level]) => {
        const skill = skillByName.get(name);
        if (!skill) {
          throw new Error(
            `Skill "${name}" not found: is the skills catalog seeded?`,
          );
        }
        return { skillId: skill._id, level };
      });

      await Weirdo.create({
        playerId,
        gameId: game._id,
        name: base.name,
        characterDesign: base.characterDesign,
        skills: weirdoSkills,
      });
    }
  } catch (err) {
    // pas de transaction : on nettoie à la main
    await Weirdo.deleteMany({ gameId: game._id });
    await Game.deleteOne({ _id: game._id });
    throw err;
  }
  return game;
}
