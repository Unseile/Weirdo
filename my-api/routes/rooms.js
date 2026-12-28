import express from 'express';
import createError from 'http-errors';

import { authenticate } from '../middlewares/auth.js';
import { loadRoom, requireRoomParticipant } from '../middlewares/loaders.js';

import Room from '../models/room.js';

import { parsePagination } from '../utils/pagination.js';

const router = express.Router();

// Mêmes valeurs que le champ status du modèle Room
const ROOM_STATUSES = ['waiting', 'playing', 'finished', 'failed', 'declined', 'expired'];
const ROOM_ROLES = ['creator', 'guest'];

// Les documents sont envoyés tels quels (avec _id et __v), comme pour les games et les weirdos.

// Lister MES rooms (paginé, les plus récentes d'abord) : celles que j'ai créées et celles où je suis invité.
// Filtres optionnels : status, et role (creator = que j'ai créées, guest = où je suis invité).
router.get('/', authenticate, async function (req, res) {
  const { skip, limit } = parsePagination(req.query);
  const { status, role } = parseRoomFilters(req.query);
  const playerId = req.currentPlayer.id;

  // Toujours limité aux rooms du joueur connecté : sans role, créateur OU invité
  const filters = {};
  if (status) {
    filters.status = status;
  }
  if (role === 'creator') {
    filters.creator = playerId;
  } else if (role === 'guest') {
    filters.guest = playerId;
  } else {
    filters.$or = [{ creator: playerId }, { guest: playerId }];
  }

  // Les rooms de la page et le total, en parallèle.
  // Tri stable : _id départage deux rooms créées à la même milliseconde.
  const [rooms, total] = await Promise.all([
    Room.find(filters).sort({ createdAt: -1, _id: -1 }).skip(skip).limit(limit).exec(),
    Room.countDocuments(filters).exec()
  ]);

  res.set('X-Total-Count', String(total)).send(rooms);
});

// Lire UNE room, réservé à ses deux participants (créateur et invité). loadRoom renvoie 404 si l'id est
// mal formé ou inconnu ; requireRoomParticipant renvoie 403 si je ne suis ni le créateur ni l'invité.
router.get('/:id', authenticate, loadRoom, requireRoomParticipant, function (req, res) {
  res.send(req.room);
});

// Vérifie les paramètres de l'URL (toujours des chaînes).
// Valeur invalide -> 422 au même format que les erreurs de validation, avec une entrée par paramètre fautif.
function parseRoomFilters(query) {
  const errors = {};

  if (query.status !== undefined && !ROOM_STATUSES.includes(query.status)) {
    errors.status = `status must be one of: ${ROOM_STATUSES.join(', ')}`;
  }
  if (query.role !== undefined && !ROOM_ROLES.includes(query.role)) {
    errors.role = `role must be one of: ${ROOM_ROLES.join(', ')}`;
  }
  if (Object.keys(errors).length > 0) {
    throw createError(422, 'Invalid filters', { errors });
  }

  return { status: query.status, role: query.role };
}

export default router;