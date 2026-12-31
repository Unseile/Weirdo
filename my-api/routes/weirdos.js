import express from 'express';
import createError from 'http-errors';
import mongoose from 'mongoose';

import { authenticate } from '../middlewares/auth.js';
import { loadWeirdo, requireWeirdoOwner } from '../middlewares/loaders.js';
import Game from '../models/game.js';
import Room, { BUSY_ROOM_STATUSES } from '../models/room.js';
import Weirdo from '../models/weirdo.js';
import { parsePagination } from '../utils/pagination.js';

const router = express.Router();

// Les documents sont envoyés tels quels (avec _id et __v), comme pour les skills.
// skillId n'est pas peuplé : la doc annonce un simple id (schéma WeirdoSkill).

// Lister MES weirdos (paginé), avec les filtres optionnels gameId, generation, isPerfect et retired.
// Sans filtre retired, les weirdos en maison de retraite sont inclus : c'est l'inventaire du joueur.
router.get('/', authenticate, async function (req, res) {
  const { skip, limit } = parsePagination(req.query);
  const filters = parseWeirdoFilters(req.query);
  // Toujours limité au joueur connecté, quels que soient les filtres
  filters.playerId = req.currentPlayer.id;

  // Les weirdos de la page et le total, en parallèle.
  // Tri stable : _id départage deux weirdos créés à la même milliseconde.
  const [weirdos, total] = await Promise.all([
    Weirdo.find(filters).sort({ createdAt: -1, _id: -1 }).skip(skip).limit(limit).exec(),
    Weirdo.countDocuments(filters).exec()
  ]);

  res.set('X-Total-Count', String(total)).send(weirdos);
});

// Lire un weirdo : tout joueur connecté peut lire n'importe quel weirdo (pas seulement les siens).
// loadWeirdo renvoie 404 si l'id est mal formé ou inconnu.
router.get('/:id', authenticate, loadWeirdo, function (req, res) {
  res.send(req.weirdo);
});

// Renommer un de MES weirdos : seul name est modifiable. Les autres champs du body
// (playerId, generation, skills, isPerfect...) sont ignorés.
// requireWeirdoOwner -> 403 si le weirdo est à un autre joueur.
// name absent, vide ou > 30 caractères -> validation du modèle -> 422 (app.js).
router.put('/:id', authenticate, loadWeirdo, requireWeirdoOwner, async function (req, res) {
  req.weirdo.name = req.body?.name;
  await req.weirdo.save();

  res.send(req.weirdo);
});

// Supprimer un de MES weirdos (un admin ne peut pas supprimer ceux des autres : 403).
// Refus 409 avec un code, pour que l'app affiche le bon message :
// - WEIRDO_PERFECT : un weirdo parfait est le résultat final d'une partie ;
// - WEIRDO_LOCKED : le weirdo est parent dans une room waiting ou playing ;
// - MIN_WEIRDOS : une partie en cours garde au moins 4 weirdos non retraités (pas de limite si finished).
//   Un weirdo retraité ne peut plus s'accoupler : il ne compte pas, et on peut toujours le supprimer.
// Limite connue : deux suppressions simultanées peuvent passer sous 4 (il faudrait une transaction).
router.delete('/:id', authenticate, loadWeirdo, requireWeirdoOwner, async function (req, res) {
  const weirdo = req.weirdo;

  if (weirdo.isPerfect) {
    throw createError(409, 'A perfect weirdo cannot be deleted', { code: 'WEIRDO_PERFECT' });
  }

  // weirdoParents est un tableau : MongoDB cherche si le weirdo est l'un des deux parents
  if (await Room.exists({ weirdoParents: weirdo._id, status: { $in: BUSY_ROOM_STATUSES } })) {
    throw createError(409, 'This weirdo is used in a room in progress', { code: 'WEIRDO_LOCKED' });
  }

  const game = await Game.findById(weirdo.gameId).exec();
  if (game?.status === 'in_game' && !weirdo.retired) {
    // retired: { $ne: true } compte aussi les anciens weirdos qui n'ont pas le champ
    const activeWeirdos = await Weirdo.countDocuments({ gameId: weirdo.gameId, retired: { $ne: true } }).exec();
    if (activeWeirdos <= 4) {
      throw createError(409, 'A game in progress must keep at least 4 weirdos', {
        code: 'MIN_WEIRDOS'
      });
    }
  }

  await weirdo.deleteOne();
  res.sendStatus(204);
});

// Transforme les paramètres de l'URL (toujours des chaînes) en filtre MongoDB.
// Valeur invalide -> 422 au même format que les erreurs de validation.
function parseWeirdoFilters(query) {
  const filters = {};
  const errors = {};

  if (query.gameId !== undefined) {
    if (mongoose.isObjectIdOrHexString(query.gameId)) {
      filters.gameId = query.gameId;
    } else {
      errors.gameId = 'gameId must be a valid id';
    }
  }

  if (query.generation !== undefined) {
    const generation = Number(query.generation);
    if (Number.isSafeInteger(generation) && generation >= 1) {
      filters.generation = generation;
    } else {
      errors.generation = 'generation must be an integer greater than or equal to 1';
    }
  }

  if (query.isPerfect !== undefined) {
    if (query.isPerfect === 'true' || query.isPerfect === 'false') {
      filters.isPerfect = query.isPerfect === 'true';
    } else {
      errors.isPerfect = 'isPerfect must be true or false';
    }
  }

  if (query.retired !== undefined) {
    if (query.retired === 'true') {
      filters.retired = true;
    } else if (query.retired === 'false') {
      // $ne: true plutôt que false : inclut les anciens weirdos qui n'ont pas le champ
      filters.retired = { $ne: true };
    } else {
      errors.retired = 'retired must be true or false';
    }
  }

  if (Object.keys(errors).length > 0) {
    throw createError(422, 'Invalid filters', { errors });
  }
  return filters;
}

export default router;
