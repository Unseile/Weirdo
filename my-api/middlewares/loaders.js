import createError from 'http-errors';
import mongoose from 'mongoose';

import Skill from '../models/skill.js';
import Weirdo from '../models/weirdo.js';

// isObjectIdOrHexString plutôt que isValidObjectId : ce dernier accepte
// n'importe quelle chaîne de 12 caractères (ex. "abcdefghijkl").

// Pour les routes /skills/:id : met le skill dans req.skill, 404 sinon
export async function loadSkill(req, res, next) {
  const { id } = req.params;
  if (!mongoose.isObjectIdOrHexString(id)) {
    throw createError(404, 'Skill not found');
  }

  const skill = await Skill.findById(id).exec();
  if (!skill) {
    throw createError(404, 'Skill not found');
  }

  req.skill = skill;
  next();
}

// Pour les routes /weirdos/:id : met le weirdo dans req.weirdo, 404 sinon
export async function loadWeirdo(req, res, next) {
  const { id } = req.params;
  if (!mongoose.isObjectIdOrHexString(id)) {
    throw createError(404, 'Weirdo not found');
  }

  const weirdo = await Weirdo.findById(id).exec();
  if (!weirdo) {
    throw createError(404, 'Weirdo not found');
  }

  req.weirdo = weirdo;
  next();
}

// À placer après authenticate et loadWeirdo : 403 si le weirdo n'est pas au joueur connecté
export function requireWeirdoOwner(req, res, next) {
  if (String(req.weirdo.playerId) !== req.currentPlayer.id) {
    throw createError(403, 'You are not the owner of this weirdo');
  }

  next();
}
