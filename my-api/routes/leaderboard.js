import express from 'express';

import { authenticate } from '../middlewares/auth.js';

import Game from '../models/game.js';
import Player from '../models/player.js';
import Weirdo from '../models/weirdo.js';

import { parsePagination } from '../utils/pagination.js';

const router = express.Router();

// Classement des joueurs selon la génération de leur meilleur weirdo parfait, dans leur partie
// en cours uniquement (une seule partie in_game par joueur). Moins de générations = meilleur rang ;
// à égalité, le premier arrivé gagne. Seuls les joueurs avec au moins un weirdo parfait apparaissent.
router.get('/', authenticate, async function (req, res) {
  const { skip, limit } = parsePagination(req.query);

  // Parties en cours de tous les joueurs
  const gameIds = await Game.distinct('_id', { status: 'in_game' }).exec();

  const [result] = await Weirdo.aggregate([
    // 1. Les weirdos parfaits des parties en cours
    { $match: { isPerfect: true, gameId: { $in: gameIds } } },
    // 2. Le meilleur d'abord : génération la plus basse, puis le plus ancien (_id départage)
    { $sort: { generation: 1, createdAt: 1, _id: 1 } },
    // 3. Une ligne par joueur : $first garde son meilleur weirdo (grâce au tri juste avant)
    {
      $group: {
        _id: '$playerId',
        bestGeneration: { $first: '$generation' },
        weirdoId: { $first: '$_id' },
        gameId: { $first: '$gameId' },
        achievedAt: { $first: '$createdAt' }
      }
    },
    // 4. Classement des joueurs (_id = playerId départage une égalité parfaite)
    { $sort: { bestGeneration: 1, achievedAt: 1, _id: 1 } },
    // 5. En une seule requête : le total et la page demandée.
    //    Le $lookup vient après $skip/$limit : on ne cherche que les pseudos de la page.
    {
      $facet: {
        total: [{ $count: 'count' }],
        entries: [
          { $skip: skip },
          { $limit: limit },
          {
            $lookup: { from: Player.collection.name, localField: '_id', foreignField: '_id', as: 'player' }
          },
          { $unwind: '$player' },
          {
            $project: {
              _id: 0,
              playerId: '$_id',
              pseudo: '$player.pseudo',
              bestGeneration: 1,
              weirdoId: 1,
              gameId: 1,
              achievedAt: 1
            }
          }
        ]
      }
    }
  ]);

  const total = result.total[0]?.count ?? 0;
  // rank = (page - 1) * pageSize + position dans la page + 1, et skip = (page - 1) * pageSize
  const entries = result.entries.map((entry, index) => ({ rank: skip + index + 1, ...entry }));

  res.set('X-Total-Count', String(total)).send(entries);
});

export default router;
