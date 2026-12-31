import mongoose from 'mongoose';

import Game from '../models/game.js';
import Room from '../models/room.js';
import Skill from '../models/skill.js';
import Weirdo from '../models/weirdo.js';

import { COUNTDOWN_MS } from '../realtime/minigameRoom.js';
import { openMinigameRoom, sendToPlayer } from '../realtime/wsServer.js';

import { BASE_WEIRDOS } from '../seed/baseWeirdos.js';

import { DURATION_MS } from './minigame.js';
import { recordMating } from './retirement.js';

// Marge ajoutée à la durée du jeu avant l'expiration de la room, le temps d'enregistrer le résultat
const END_MARGIN_MS = 30 * 1000;

// Longueur maximale du nom d'un weirdo (limite du modèle Weirdo)
const MAX_NAME_LENGTH = 30;

// Parties du design dont le style et la couleur viennent des parents
const INHERITED_DESIGN_PARTS = ['hair', 'skin', 'top', 'bottom'];

// Styles possibles pour l'accessoire d'un enfant (tiré au hasard) : ceux des weirdos de départ.
// À compléter avec les styles dont l'app a les images.
const ACCESSORY_STYLES = [...new Set(BASE_WEIRDOS.map((weirdo) => weirdo.characterDesign.accessory.style))];

// ---------- Règles de création de l'enfant (fonctions sans base de données, faciles à tester) ----------

// Un élément au hasard. random est injecté pour pouvoir fixer le hasard dans les tests.
function pick(list, random) {
  return list[Math.floor(random() * list.length)];
}

// Couleur au hasard au format #RRGGBB
function randomColor(random) {
  return '#' + Math.floor(random() * 0x1000000).toString(16).padStart(6, '0').toUpperCase();
}

// "Enfant de <parent 1> et <parent 2>", coupé à 30 caractères : sans cela, le nom d'un enfant de
// weirdos eux-mêmes enfants dépasserait la limite du modèle Weirdo et la création échouerait.
export function childName(parentA, parentB) {
  return `Enfant de ${parentA.name} et ${parentB.name}`.slice(0, MAX_NAME_LENGTH).trimEnd();
}

// Compétence toujours tirée au hasard chez l'enfant, sans tenir compte des parents (« le rizz »).
// Repérée par son nom : à changer ici si la compétence est renommée dans le catalogue.
const RANDOM_SKILL_NAME = 'Charisme';

// Entier au hasard entre min et max, bornes comprises (ex. 3 et 5 -> 3, 4 ou 5)
function randomInt(min, max, random) {
  return min + Math.floor(random() * (max - min + 1));
}

// Pour chaque compétence du catalogue :
// - Charisme : niveau au hasard entre 1 et maxLevel ;
// - les autres : niveau au hasard entre ceux des deux parents (bornes comprises), sans dépasser maxLevel.
// Une compétence absente chez un parent compte pour le niveau 1.
// random est injecté pour pouvoir fixer le hasard dans les tests.
export function childSkills(parentA, parentB, catalog, random = Math.random) {
  const levelOf = (weirdo, skill) =>
    weirdo.skills.find((entry) => String(entry.skillId) === String(skill._id))?.level ?? 1;

  return catalog.map((skill) => {
    if (skill.name === RANDOM_SKILL_NAME) {
      return { skillId: skill._id, level: randomInt(1, skill.maxLevel, random) };
    }

    const levelA = levelOf(parentA, skill);
    const levelB = levelOf(parentB, skill);
    const level = randomInt(Math.min(levelA, levelB), Math.max(levelA, levelB), random);
    return { skillId: skill._id, level: Math.min(level, skill.maxLevel) };
  });
}

// hair, skin, top, bottom : le style vient d'un des deux parents, et la couleur aussi, par un tirage
// séparé. accessory : style et couleur tirés au hasard.
export function childDesign(designA, designB, random = Math.random) {
  const design = {};

  for (const part of INHERITED_DESIGN_PARTS) {
    design[part] = {
      style: pick([designA, designB], random)[part].style,
      color: pick([designA, designB], random)[part].color
    };
  }
  design.accessory = { style: pick(ACCESSORY_STYLES, random), color: randomColor(random) };

  return design;
}

// ---------- Mini-jeu ----------

// Ouvre le salon du mini-jeu d'une room qui vient d'être acceptée (statut playing), et le relie à la base.
export function startMating(room) {
  return openMinigameRoom(room._id, {
    creatorId: room.creator,
    guestId: room.guest,
    onStart: () => postponeExpiration(room._id),
    onEnd: (minigame) =>
      minigame.result === 'success' ? finishMating(room._id, minigame) : failMating(room._id, minigame)
  });
}

// Quand le jeu démarre, repousse expiresAt après la fin du jeu : sinon la room expirerait en pleine partie.
// Renvoie false si la room n'est plus playing ou si son délai de 30 secondes est déjà dépassé.
async function postponeExpiration(roomId) {
  const now = Date.now();
  const room = await Room.findOneAndUpdate(
    { _id: roomId, status: 'playing', expiresAt: { $gt: new Date(now) } },
    { expiresAt: new Date(now + COUNTDOWN_MS + DURATION_MS + END_MARGIN_MS) }
  ).exec();
  return room !== null;
}

// Mini-jeu raté : pas d'enfant, la room passe en failed (ce qui libère joueurs et weirdos) et les deux
// joueurs reçoivent room:failed. Renvoie la room, ou null si elle n'est plus playing.
async function failMating(roomId, minigame) {
  const room = await Room.findOneAndUpdate(
    { _id: roomId, status: 'playing' },
    { status: 'failed', minigame },
    { returnDocument: 'after', runValidators: true }
  ).exec();

  if (room) {
    sendToPlayer(room.creator, 'room:failed', room);
    sendToPlayer(room.guest, 'room:failed', room);
  }

  return room;
}

// ---------- Fin d'un mini-jeu réussi ----------

// Termine l'accouplement d'une room playing dont le mini-jeu est réussi : crée l'enfant (qui appartient
// au créateur, dans sa partie), passe la room en finished, termine la partie si l'enfant est parfait,
// puis prévient les deux joueurs avec room:finished.
// minigame = { startedAt, endedAt, result: 'success', score }, enregistré dans la room.
// Renvoie { room, child, gameFinished }, ou null si la room n'est plus playing (déjà terminée ou expirée).
export async function finishMating(roomId, minigame) {
  const session = await mongoose.startSession();
  let outcome = null;

  try {
    // Transaction : soit l'enfant est créé ET la room passe en finished, soit rien ne change.
    // MongoDB peut relancer cette fonction après une erreur passagère : elle ne doit donc rien envoyer.
    await session.withTransaction(async () => {
      outcome = await createChild(roomId, minigame, session);
    });
  } finally {
    await session.endSession();
  }

  // Seulement après la validation de la transaction : si elle échoue, personne n'est prévenu à tort
  if (outcome) {
    sendToPlayer(outcome.room.creator, 'room:finished', outcome);
    sendToPlayer(outcome.room.guest, 'room:finished', outcome);
  }

  return outcome;
}

// Les opérations d'une transaction s'enchaînent une par une (pas de Promise.all) : MongoDB ne
// supporte pas deux opérations en parallèle sur la même session.
async function createChild(roomId, minigame, session) {
  const room = await Room.findOne({ _id: roomId, status: 'playing' }).session(session).exec();
  if (!room) {
    return null;
  }

  // weirdoParents = [weirdo du créateur, weirdo de l'invité]
  const parentA = await Weirdo.findById(room.weirdoParents[0]).session(session).lean().exec();
  const parentB = await Weirdo.findById(room.weirdoParents[1]).session(session).lean().exec();

  // L'enfant rejoint la partie en cours du créateur
  const game = await Game.findOne({ _id: parentA.gameId, status: 'in_game' }).session(session).exec();
  if (!game) {
    throw new Error('The creator no longer has a game in progress');
  }

  const catalog = await Skill.find().session(session).lean().exec();

  // isPerfect est calculé par le modèle Weirdo au moment de la validation
  const [child] = await Weirdo.create(
    [
      {
        playerId: parentA.playerId,
        gameId: game._id,
        name: childName(parentA, parentB),
        generation: Math.max(parentA.generation, parentB.generation) + 1,
        parents: [parentA._id, parentB._id],
        characterDesign: childDesign(parentA.characterDesign, parentB.characterDesign),
        skills: childSkills(parentA, parentB, catalog)
      }
    ],
    { session }
  );

  // Maison de retraite : seul le weirdo du demandeur (créateur de la room) compte cet accouplement
  await recordMating(parentA._id, session);

  if (child.isPerfect) {
    game.status = 'finished';
    game.finishedAt = new Date();
    await game.save({ session });
  }

  // Le filtre sur le statut garantit qu'un seul appel termine la room
  const finishedRoom = await Room.findOneAndUpdate(
    { _id: roomId, status: 'playing' },
    { status: 'finished', weirdoChild: child._id, finishedAt: new Date(), minigame },
    { returnDocument: 'after', runValidators: true, session }
  ).exec();
  if (!finishedRoom) {
    throw new Error('The room is no longer playing');
  }

  return { room: finishedRoom, child, gameFinished: child.isPerfect };
}