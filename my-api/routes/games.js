import express from 'express';
import createError from 'http-errors';

import { authenticate } from '../middlewares/auth.js';
import Game from '../models/game.js';
import Weirdo from '../models/weirdo.js';
import { startGame } from '../services/gameService.js';

const router = express.Router();

router.post('/', authenticate, async function (req, res) {
  const playerId = req.currentPlayer.id;

  if (await Game.exists({ playerId, status: 'in_game' })) {
    throw createError(409, 'You already have a game in progress');
  }

  const game = await startGame(playerId);
  const weirdos = await Weirdo.find({ gameId: game._id }).sort({ createdAt: 1, _id: 1 }).exec();

  res.status(201).set('Location', `/games/${game.id}`).send({ ...game.toJSON(), weirdos });
});

export default router;