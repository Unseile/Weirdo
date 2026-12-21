import express from 'express';

import { loadSkill } from '../middlewares/loaders.js';
import Skill from '../models/skill.js';

const router = express.Router();

// Routes publiques : pas d'authenticate.
// Les documents sont envoyés tels quels (avec _id et __v), comme dans le cours.

// Liste complète du catalogue, triée par nom (pas de pagination : il n'y a que quelques skills)
router.get('/', async function (req, res) {
  const skills = await Skill.find().sort('name').exec();
  res.send(skills);
});

// Un skill ; loadSkill renvoie 404 si l'id est mal formé ou inconnu
router.get('/:id', loadSkill, function (req, res) {
  res.send(req.skill);
});

export default router;
