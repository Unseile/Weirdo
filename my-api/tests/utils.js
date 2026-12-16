import jwt from 'jsonwebtoken';
import mongoose from 'mongoose';

import Game from '../models/game.js';
import Player from '../models/player.js';
import Room from '../models/room.js';
import Skill from '../models/skill.js';
import Weirdo from '../models/weirdo.js';
import { SKILLS } from '../seed/skills.js';

export async function cleanUpDatabase() {
  // Refuse de vider une base qui n'est pas une base de test.
  if (!mongoose.connection.name.endsWith('-test')) {
    throw new Error(`Refusing to clean up database ${mongoose.connection.name}`);
  }

  await Promise.all([
    Player.deleteMany().exec(),
    Game.deleteMany().exec(),
    Weirdo.deleteMany().exec(),
    Room.deleteMany().exec(),
    Skill.deleteMany().exec()
  ]);
  // Les inscriptions ont besoin du catalogue de compétences.
  await Skill.insertMany(SKILLS);
}

// Pour les futures routes protégées : un JWT valide, comme celui de /auth/login.
export function generateValidJwt(player) {
  return jwt.sign({ role: player.role }, process.env.JWT_SECRET, {
    subject: player.id,
    expiresIn: '7d'
  });
}