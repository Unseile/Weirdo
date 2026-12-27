import express from 'express';
import createError from 'http-errors';

import { authenticate } from '../middlewares/auth.js';
import { loadGame, requireGameOwner } from '../middlewares/loaders.js';
import Game from '../models/game.js';
import Weirdo from '../models/weirdo.js';
import { startGame } from '../services/gameService.js';
import { parsePagination } from '../utils/pagination.js';

const router = express.Router();

// Mêmes valeurs que le champ status du modèle Game
const GAME_STATUSES = ['in_game', 'finished'];

// Les documents sont envoyés tels quels (avec _id et __v), comme pour les skills et les weirdos.

// Lister MES parties (paginé, les plus récentes d'abord), avec le filtre optionnel status
router.get('/', authenticate, async function (req, res) {
  const { skip, limit } = parsePagination(req.query);
  const filters = parseGameFilters(req.query);
  // Toujours limité au joueur connecté, quel que soit le filtre
  filters.playerId = req.currentPlayer.id;

  // Les parties de la page et le total, en parallèle.
  // Tri stable : _id départage deux parties créées à la même milliseconde.
  const [games, total] = await Promise.all([
    Game.find(filters).sort({ createdAt: -1, _id: -1 }).skip(skip).limit(limit).exec(),
    Game.countDocuments(filters).exec()
  ]);

  res.set('X-Total-Count', String(total)).send(games);
});

// Démarrer une nouvelle partie : crée la partie et ses 4 weirdos de départ (mêmes règles qu'à l'inscription).
// 409 si le joueur a déjà une partie in_game. Le test ci-dessous donne un message clair ; si deux
// requêtes arrivent en même temps, l'index unique de Game fait échouer la seconde (409 aussi, via app.js).
router.post('/', authenticate, async function (req, res) {
  const playerId = req.currentPlayer.id;

  if (await Game.exists({ playerId, status: 'in_game' })) {
    throw createError(409, 'You already have a game in progress');
  }

  const game = await startGame(playerId);

  res.status(201).set('Location', `/games/${game.id}`).send(await withWeirdos(game));
});

// Lire UNE de mes parties, avec ses weirdos. loadGame renvoie 404 si l'id est mal formé ou inconnu ;
// requireGameOwner renvoie 403 si la partie est à un autre joueur.
router.get('/:id', authenticate, loadGame, requireGameOwner, async function (req, res) {
  res.send(await withWeirdos(req.game));
});

// La partie et ses weirdos dans l'ordre de création (forme GameWithWeirdos de la doc)
async function withWeirdos(game) {
  const weirdos = await Weirdo.find({ gameId: game._id }).sort({ createdAt: 1, _id: 1 }).exec();
  return { ...game.toJSON(), weirdos };
}

// Transforme les paramètres de l'URL (toujours des chaînes) en filtre MongoDB.
// Valeur invalide -> 422 au même format que les erreurs de validation.
function parseGameFilters(query) {
  const filters = {};

  if (query.status !== undefined) {
    if (GAME_STATUSES.includes(query.status)) {
      filters.status = query.status;
    } else {
      throw createError(422, 'Invalid filters', {
        errors: { status: `status must be one of: ${GAME_STATUSES.join(', ')}` }
      });
    }
  }

  return filters;
}

export default router;