import express from 'express';

import { authenticate, requireAdmin } from '../middlewares/auth.js';

import Game from '../models/game.js';
import Player from '../models/player.js';
import Weirdo from '../models/weirdo.js';

import { parsePagination } from '../utils/pagination.js';

const router = express.Router();

// Lister tous les joueurs avec leurs statistiques (admin uniquement), triés par pseudo.
// gamesPlayed = nombre de parties (en cours et terminées), weirdoCount = nombre de weirdos.
router.get('/', authenticate, requireAdmin, async function (req, res) {
  const { skip, limit } = parsePagination(req.query);

  const [result] = await Player.aggregate([
    // 1. Tri stable : _id départage deux pseudos identiques (ne devrait pas arriver, pseudo est unique)
    { $sort: { pseudo: 1, _id: 1 } },
    // 2. En une seule requête : le total et la page demandée.
    //    Les $lookup viennent après $skip/$limit : on ne compte que pour les joueurs de la page.
    {
      $facet: {
        total: [{ $count: 'count' }],
        players: [
          { $skip: skip },
          { $limit: limit },
          // Toutes les parties et tous les weirdos du joueur, dans des tableaux games et weirdos
          { $lookup: { from: Game.collection.name, localField: '_id', foreignField: 'playerId', as: 'games' } },
          { $lookup: { from: Weirdo.collection.name, localField: '_id', foreignField: 'playerId', as: 'weirdos' } },
          // 3. Seulement les champs de la doc (PlayerWithStats).
          //    Indispensable : dans un aggregate, le select: false du modèle ne s'applique pas,
          //    sans ce $project le passwordHash serait envoyé au client.
          {
            $project: {
              pseudo: 1,
              role: 1,
              createdAt: 1,
              gamesPlayed: { $size: '$games' },
              weirdoCount: { $size: '$weirdos' }
            }
          }
        ]
      }
    }
  ]);

  const total = result.total[0]?.count ?? 0;
  res.set('X-Total-Count', String(total)).send(result.players);
});

export default router;
