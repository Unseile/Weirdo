import express from 'express';
import bcrypt from 'bcrypt';
import Player from '../models/Player.js';
import { startGame } from '../services/gameService.js';
import jwt from 'jsonwebtoken';
import bcrypt from 'bcrypt';
import Player from '../models/Player.js';

const router = express.Router();

// sert à empêcher qu'un hacker devine quels pseudos existent en mesurant le temps de réponse
const DUMMY_HASH = bcrypt.hashSync('not-a-real-password', 10);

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


router.post('/login', async (req, res, next) => {
  try {
    const { pseudo, password } = req.body ?? {};

    if (typeof pseudo !== 'string' || typeof password !== 'string' || !pseudo || !password) {
      return res.status(422).json({ message: 'pseudo and password are required' });
    }

    // passwordHash est en select: false, il faut le demander explicitement
    const player = await Player.findOne({ pseudo: pseudo.trim() }).select('+passwordHash');

    // On compare toujours un hash, même si le joueur n'existe pas :
    // le temps de réponse ne révèle pas si le pseudo existe.
    const hash = player?.passwordHash ?? DUMMY_HASH;
    const ok = await bcrypt.compare(password, hash);

    if (!player || !ok) {
      return res.status(401).json({ message: 'Invalid pseudo or password' });
    }

    const token = jwt.sign(
      { role: player.role },
      process.env.JWT_SECRET,
      { subject: player.id, expiresIn: '7d' }
    );

    res.json({ token });
  } catch (err) {
    next(err);
  }
});

export default router;