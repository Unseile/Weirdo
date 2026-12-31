// Règles du mini-jeu : garder le cœur dans le cercle, à deux.
// Seulement des calculs, sans WebSocket ni base de données : faciles à tester et à expliquer.
//
// Le cœur a une position x et y, chacune entre -1 et 1. Le centre du cercle est (0, 0).
// - x : gauche (-) / droite (+), contrôlé par le créateur de la room ;
// - y : arrière (-) / avant (+), contrôlé par l'invité.

// Réglages du jeu, à ajuster après des essais sur de vrais téléphones
export const DURATION_MS = 20 * 1000;
export const CIRCLE_RADIUS = 0.3;
export const SUCCESS_SCORE = 65; // % du temps à passer dans le cercle
const START_DISTANCE = 0.6; // distance entre le centre et le cœur au départ (donc hors du cercle)
const TILT_SPEED = 0.9; // vitesse du cœur avec un téléphone incliné au maximum, en unités par seconde
const DRIFT_SPEED = 0.35; // vitesse de la dérive, plus faible : les joueurs peuvent toujours la compenser
const MIN_DRIFT_MS = 2 * 1000; // la dérive change de direction toutes les 2 à 4 secondes
const MAX_DRIFT_MS = 4 * 1000;

// Ramène une valeur entre -1 et 1
export function clamp(value) {
  return Math.max(-1, Math.min(1, value));
}

// Une direction au hasard : un point du cercle de rayon 1
function randomDirection(random) {
  const angle = random() * 2 * Math.PI;
  return { x: Math.cos(angle), y: Math.sin(angle) };
}

function randomDriftDuration(random) {
  return MIN_DRIFT_MS + random() * (MAX_DRIFT_MS - MIN_DRIFT_MS);
}

// État du jeu au départ. random est injecté pour pouvoir fixer le hasard dans les tests.
export function createGame(random = Math.random) {
  const start = randomDirection(random);
  return {
    x: start.x * START_DISTANCE,
    y: start.y * START_DISTANCE,
    drift: randomDirection(random),
    nextDriftAt: randomDriftDuration(random), // moment du prochain changement de direction
    elapsedMs: 0,
    insideMs: 0 // temps passé dans le cercle
  };
}

// Fait avancer le jeu de deltaMs millisecondes.
// tilts = inclinaison des deux joueurs, entre -1 et 1 : { x: créateur, y: invité }
export function updateGame(game, tilts, deltaMs, random = Math.random) {
  game.elapsedMs += deltaMs;

  if (game.elapsedMs >= game.nextDriftAt) {
    game.drift = randomDirection(random);
    game.nextDriftAt = game.elapsedMs + randomDriftDuration(random);
  }

  // Déplacement = vitesse x temps. Le cœur s'arrête au bord du terrain.
  const seconds = deltaMs / 1000;
  game.x = clamp(game.x + (tilts.x * TILT_SPEED + game.drift.x * DRIFT_SPEED) * seconds);
  game.y = clamp(game.y + (tilts.y * TILT_SPEED + game.drift.y * DRIFT_SPEED) * seconds);

  if (isInside(game)) {
    game.insideMs += deltaMs;
  }
}

// Vrai si le cœur est dans le cercle (distance au centre, avec Pythagore)
export function isInside(game) {
  return Math.hypot(game.x, game.y) <= CIRCLE_RADIUS;
}

export function isOver(game) {
  return game.elapsedMs >= DURATION_MS;
}

// Pourcentage du temps passé dans le cercle : un entier de 0 à 100
export function getScore(game) {
  return Math.min(100, Math.round((game.insideMs / DURATION_MS) * 100));
}

export function isSuccess(game) {
  return getScore(game) >= SUCCESS_SCORE;
}
