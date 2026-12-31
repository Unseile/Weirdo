import express from 'express';
import createError from 'http-errors';
import mongoose from 'mongoose';

import { authenticate } from '../middlewares/auth.js';
import { loadRoom, requireRoomParticipant } from '../middlewares/loaders.js';

import Game from '../models/game.js';
import Room, { BUSY_ROOM_STATUSES, READY_DELAY_MS } from '../models/room.js';
import Weirdo from '../models/weirdo.js';

import { sendToPlayer } from '../realtime/wsServer.js';

import { startMating } from '../services/matingService.js';
import { expireOverdueRooms } from '../services/roomExpiration.js';

import { parsePagination } from '../utils/pagination.js';

const router = express.Router();

// Mêmes valeurs que le champ status du modèle Room
const ROOM_STATUSES = ['waiting', 'playing', 'finished', 'failed', 'declined', 'expired'];
const ROOM_ROLES = ['creator', 'guest'];

// Réponses possibles à une demande (PUT /rooms/:id)
const ROOM_ANSWERS = ['accepted', 'declined'];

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

// Proposer un accouplement : crée une room waiting entre moi (creator) et le propriétaire de
// otherWeirdoId (guest), puis prévient l'invité par WebSocket.
// Limite connue : deux demandes simultanées peuvent passer si un joueur est créateur dans l'une et
// invité dans l'autre (les index uniques de Room vérifient chaque rôle séparément).
router.post('/', authenticate, async function (req, res) {
  const { ownWeirdo, otherWeirdo } = await loadParents(req.body);
  const creator = req.currentPlayer.id;
  const guest = String(otherWeirdo.playerId);

  if (String(ownWeirdo.playerId) !== creator) {
    throw createError(403, 'You are not the owner of this weirdo');
  }
  if (guest === creator) {
    throw validationError({ otherWeirdoId: 'otherWeirdoId must belong to another player' });
  }
  await checkGamesInProgress(ownWeirdo, otherWeirdo);
  checkNotRetired(ownWeirdo, otherWeirdo);

  // Sans attendre le minuteur : une room dépassée ne doit pas bloquer cette demande
  const players = [creator, guest];
  await expireOverdueRooms({ $or: [{ creator: { $in: players } }, { guest: { $in: players } }] });
  await checkAvailability(players, [ownWeirdo._id, otherWeirdo._id]);

  // status (waiting) et expiresAt (+ 3 minutes) viennent des valeurs par défaut du modèle
  const room = await Room.create({ creator, guest, weirdoParents: [ownWeirdo._id, otherWeirdo._id] });

  // Si l'invité n'est pas connecté, le message est perdu : il verra la room avec GET /rooms
  sendToPlayer(guest, 'room:invitation', room);

  res.status(201).set('Location', `/rooms/${room.id}`).send(room);
});

// Lire UNE room, réservé à ses deux participants (créateur et invité). loadRoom renvoie 404 si l'id est
// mal formé ou inconnu ; requireRoomParticipant renvoie 403 si je ne suis ni le créateur ni l'invité.
router.get('/:id', authenticate, loadRoom, requireRoomParticipant, function (req, res) {
  res.send(req.room);
});

// Répondre à une demande : accepted (invité uniquement) lance la phase de jeu, declined la refuse (invité)
// ou l'annule (créateur). L'enfant n'est pas créé ici : il le sera à la fin du mini-jeu.
router.put('/:id', authenticate, loadRoom, requireRoomParticipant, async function (req, res) {
  const answer = req.body?.status;
  if (!ROOM_ANSWERS.includes(answer)) {
    throw validationError({ status: `status must be one of: ${ROOM_ANSWERS.join(', ')}` });
  }

  const creator = String(req.room.creator);
  const guest = String(req.room.guest);
  const isCreator = req.currentPlayer.id === creator;
  if (answer === 'accepted' && isCreator) {
    throw createError(403, 'Only the guest can accept this room');
  }

  const changes =
    answer === 'accepted'
      ? { status: 'playing', expiresAt: new Date(Date.now() + READY_DELAY_MS) }
      : { status: 'declined' };
  const room = await updateWaitingRoom(req.room._id, changes);
  if (!room) {
    await expireOverdueRooms({ _id: req.room._id });
    throw createError(409, 'This room is no longer waiting for an answer');
  }

  if (answer === 'accepted') {
    // Avant room:accepted : le salon existe déjà quand les joueurs reçoivent le message
    startMating(room);
    sendToPlayer(creator, 'room:accepted', room);
    sendToPlayer(guest, 'room:accepted', room);
  } else {
    sendToPlayer(isCreator ? guest : creator, 'room:declined', room);
  }

  res.send(room);
});

// Erreur 422 au même format que les erreurs de validation Mongoose
function validationError(errors) {
  return createError(422, 'Validation failed', { errors });
}

// Lit ownWeirdoId et otherWeirdoId dans le body et charge les deux weirdos.
// Champ manquant, id mal formé ou weirdo inexistant -> 422, avec une entrée par champ fautif.
async function loadParents(body) {
  const { ownWeirdoId, otherWeirdoId } = body ?? {};
  const [ownWeirdo, otherWeirdo] = await Promise.all([findWeirdo(ownWeirdoId), findWeirdo(otherWeirdoId)]);

  const errors = {};
  if (!ownWeirdo) {
    errors.ownWeirdoId = 'ownWeirdoId must be the id of an existing weirdo';
  }
  if (!otherWeirdo) {
    errors.otherWeirdoId = 'otherWeirdoId must be the id of an existing weirdo';
  }
  if (Object.keys(errors).length > 0) {
    throw validationError(errors);
  }

  return { ownWeirdo, otherWeirdo };
}

// Le weirdo avec cet id, ou null si l'id est absent, mal formé ou inconnu
async function findWeirdo(id) {
  return mongoose.isObjectIdOrHexString(id) ? Weirdo.findById(id).exec() : null;
}

// Les deux weirdos doivent être dans une partie en cours, sinon 422
async function checkGamesInProgress(ownWeirdo, otherWeirdo) {
  const [ownGame, otherGame] = await Promise.all([
    Game.exists({ _id: ownWeirdo.gameId, status: 'in_game' }),
    Game.exists({ _id: otherWeirdo.gameId, status: 'in_game' })
  ]);

  const errors = {};
  if (!ownGame) {
    errors.ownWeirdoId = 'ownWeirdoId must be in a game in progress';
  }
  if (!otherGame) {
    errors.otherWeirdoId = 'otherWeirdoId must be in a game in progress';
  }
  if (Object.keys(errors).length > 0) {
    throw validationError(errors);
  }
}

// Un weirdo en maison de retraite ne peut plus s'accoupler, sinon 422 (comme les autres weirdos qui
// ne conviennent pas). La retraite est définitive : ce n'est pas un 409 « occupé pour le moment ».
function checkNotRetired(ownWeirdo, otherWeirdo) {
  const errors = {};
  if (ownWeirdo.retired) {
    errors.ownWeirdoId = 'ownWeirdoId is retired';
  }
  if (otherWeirdo.retired) {
    errors.otherWeirdoId = 'otherWeirdoId is retired';
  }
  if (Object.keys(errors).length > 0) {
    throw validationError(errors);
  }
}

// Modifie la room seulement si elle attend encore une réponse, et renvoie la room modifiée (null sinon).
// Le test et la modification sont une seule opération MongoDB : si l'invité accepte pendant que le
// créateur annule, un seul des deux réussit.
function updateWaitingRoom(roomId, changes) {
  return Room.findOneAndUpdate(
    { _id: roomId, status: 'waiting', expiresAt: { $gt: new Date() } },
    changes,
    { returnDocument: 'after' }
  ).exec();
}

// 409 si un des joueurs est déjà dans une room waiting ou playing, ou si un des weirdos est verrouillé
async function checkAvailability(playerIds, weirdoIds) {
  const busyRoom = await Room.exists({
    status: { $in: BUSY_ROOM_STATUSES },
    $or: [
      { creator: { $in: playerIds } },
      { guest: { $in: playerIds } },
      { weirdoParents: { $in: weirdoIds } }
    ]
  });

  if (busyRoom) {
    throw createError(409, 'One of the players or weirdos is already in a room in progress');
  }
}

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