import express from 'express';
import bcrypt from 'bcrypt';
import jwt from 'jsonwebtoken';
import Player from '../models/player.js';
import { startGame } from '../services/gameService.js';
import createError from 'http-errors';
import { authenticate, requireAdmin } from '../middlewares/auth.js';

const router = express.Router();



// sert à empêcher qu'un hacker devine quels pseudos existent en mesurant le temps de réponse
const DUMMY_HASH = bcrypt.hashSync('not-a-real-password', 10);

router.get('/', authenticate, listSkills);
                       // tout joueur connecté
router.post('/', authenticate, requireAdmin, createSkill);
       // admin seulement
router.post('/register', async (req, res, next) => {
    const { pseudo, password } = req.body ?? {};

    const errors = [];
    if (typeof pseudo !== 'string' || pseudo.trim().length < 3) {
        errors.push({ field: 'pseudo', message: 'pseudo is required (min 3 characters)' });
    }
    if (typeof password !== 'string' || password.length < 8) {
        errors.push({ field: 'password', message: 'password is required (min 8 characters)' });
    }
    if (errors.length) {
        throw createError(422, 'Invalid data', { errors });
    }

    const passwordHash = await bcrypt.hash(password, 10);
    const player = await Player.create({ pseudo: pseudo.trim(), passwordHash }); // 11000 -> 409 via le handler

    let game;
    try {
        game = await startGame(player._id);
    } catch (err) {
        await Player.deleteOne({ _id: player._id });
        throw err;
    }

    res.status(201).json({ id: player.id, pseudo: player.pseudo, role: player.role, gameId: game.id });
});


router.post('/login', async (req, res, next) => {
    const { pseudo, password } = req.body ?? {};

    if (typeof pseudo !== 'string' || typeof password !== 'string' || !pseudo || !password) {
        throw createError(422, 'pseudo and password are required');
    }

    const player = await Player.findOne({ pseudo: pseudo.trim() }).select('+passwordHash');
    const ok = await bcrypt.compare(password, player?.passwordHash ?? DUMMY_HASH);

    if (!player || !ok) {
        throw createError(401, 'Invalid pseudo or password');
    }

    const token = jwt.sign(
        { role: player.role },
        process.env.JWT_SECRET,
        { subject: player.id, expiresIn: '7d' }
    );
    res.json({ token });
});

export default router;