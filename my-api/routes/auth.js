import express from 'express';
import bcrypt from 'bcrypt';
import Player from '../models/Player.js';
import { startGame } from '../services/gameService.js';

const router = express.Router();

router.post('/register', async (req, res, next) => {
  try {
    const { pseudo, password } = req.body ?? {};
    const errors = [];
    if (typeof pseudo !== 'string' || pseudo.trim().length < 3) {
      errors.push({ field: 'pseudo', message: 'pseudo is required (min 3 characters)' });
    }
    if (typeof password !== 'string' || password.length < 8) {
      errors.push({ field: 'password', message: 'password is required (min 8 characters)' });
    }
    if (errors.length) return res.status(422).json({ errors });

    const passwordHash = await bcrypt.hash(password, 10);
    const player = await Player.create({ pseudo: pseudo.trim(), passwordHash });

    let game;
    try {
      game = await startGame(player._id);
    } catch (err) {
      await Player.deleteOne({ _id: player._id });
      throw err;
    }

    res.status(201).json({ id: player.id, pseudo: player.pseudo, role: player.role, gameId: game.id });
  } catch (err) {
    next(err); // un pseudo déjà pris (code 11000) devient un 409 via le gestionnaire central
  }
});

export default router;