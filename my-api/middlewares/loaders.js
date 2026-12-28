import createError from 'http-errors';
import mongoose from 'mongoose';

import Skill from '../models/skill.js';
import Weirdo from '../models/weirdo.js';
import Game from '../models/game.js';
import Room from '../models/room.js';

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

// Pour les routes /games/:id : met la partie dans req.game, 404 sinon
export async function loadGame(req, res, next) {
  const { id } = req.params;
  if (!mongoose.isObjectIdOrHexString(id)) {
    throw createError(404, 'Game not found');
  }

  const game = await Game.findById(id).exec();
  if (!game) {
    throw createError(404, 'Game not found');
  }

  req.game = game;
  next();
}

// À placer après authenticate et loadGame : 403 si la partie n'est pas au joueur connecté
export function requireGameOwner(req, res, next) {
  if (String(req.game.playerId) !== req.currentPlayer.id) {
    throw createError(403, 'You are not the owner of this game');
  }

  next();
}

// Pour les routes /rooms/:id : met la room dans req.room, 404 sinon
export async function loadRoom(req, res, next) {
  const { id } = req.params;
  if (!mongoose.isObjectIdOrHexString(id)) {
    throw createError(404, 'Room not found');
  }

  const room = await Room.findById(id).exec();
  if (!room) {
    throw createError(404, 'Room not found');
  }

  req.room = room;
  next();
}

// À placer après authenticate et loadRoom : 403 si le joueur connecté n'est ni le créateur ni l'invité
export function requireRoomParticipant(req, res, next) {
  const playerId = req.currentPlayer.id;
  if (String(req.room.creator) !== playerId && String(req.room.guest) !== playerId) {
    throw createError(403, 'You are not a participant of this room');
  }

  next();
}
