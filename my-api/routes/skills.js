import express from 'express';
import createError from 'http-errors';

import { authenticate, requireAdmin } from '../middlewares/auth.js';
import { loadSkill } from '../middlewares/loaders.js';
import Skill from '../models/skill.js';
import Weirdo from '../models/weirdo.js';

const router = express.Router();

// Lecture publique (pas d'authenticate), écriture réservée aux admins.
// Les documents sont envoyés tels quels (avec _id et __v), comme dans le cours.
// Routes admin : authenticate et requireAdmin passent AVANT loadSkill, pour qu'un
// non-admin reçoive 401/403 sans apprendre si le skill existe.

// Liste complète du catalogue, triée par nom (pas de pagination : il n'y a que quelques skills)
router.get('/', async function (req, res) {
  const skills = await Skill.find().sort('name').exec();
  res.send(skills);
});

// Un skill ; loadSkill renvoie 404 si l'id est mal formé ou inconnu
router.get('/:id', loadSkill, function (req, res) {
  res.send(req.skill);
});

// Créer un skill. On ne prend que name et maxLevel : avec req.body tel quel, le
// client pourrait choisir le _id. Doublon -> 409, champ manquant/invalide -> 422 (app.js).
router.post('/', authenticate, requireAdmin, async function (req, res) {
  const { name, maxLevel } = req.body ?? {};
  const skill = await Skill.create({ name, maxLevel });

  res.status(201).set('Location', `/skills/${skill.id}`).send(skill);
});

// Remplacer un skill : name et maxLevel sont tous deux obligatoires (PUT = remplacement).
// Un champ absent devient undefined, donc la validation required échoue -> 422.
router.put('/:id', authenticate, requireAdmin, loadSkill, async function (req, res) {
  const { name, maxLevel } = req.body ?? {};
  req.skill.name = name;
  req.skill.maxLevel = maxLevel;
  await req.skill.save();

  res.send(req.skill);
});

// Supprimer un skill, sauf s'il est encore utilisé par au moins un weirdo
router.delete('/:id', authenticate, requireAdmin, loadSkill, async function (req, res) {
  if (await Weirdo.exists({ 'skills.skillId': req.skill._id })) {
    throw createError(409, 'Skill is still used by weirdos');
  }

  await req.skill.deleteOne();
  res.sendStatus(204);
});

export default router;
