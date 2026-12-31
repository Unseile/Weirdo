import { WSServerGameRoom } from 'wsmini/server';

import { CIRCLE_RADIUS, DURATION_MS, clamp, createGame, getScore, isOver, isSuccess, updateGame } from '../services/minigame.js';

// Temps entre « les deux sont prêts » et le début du jeu
export const COUNTDOWN_MS = 3 * 1000;

// Le salon WebSocket d'un mini-jeu. Il porte l'id de la room, et c'est le serveur qui l'ouvre
// (openMinigameRoom dans wsServer.js). WsMini appelle les méthodes on... :
// - onJoin / onLeave : un joueur entre ou sort (ou se déconnecte) ;
// - onCmdReady / onCmdInput : un joueur envoie la commande « ready » ou « input » ;
// - onTick : 60 fois par seconde, pour calculer le jeu ;
// - onPatch : 20 fois par seconde, pour envoyer l'état aux joueurs.
export default class MinigameRoom extends WSServerGameRoom {
  readyPlayers = new Set();
  tilts = { x: 0, y: 0 };
  game = createGame();
  startsAt = null; // null tant que le jeu n'est pas lancé
  isEnded = false;
  isClosed = false;

  // Appelée par openMinigameRoom. onStart et onEnd font le lien avec la base de données :
  // - onStart() : renvoie true si la room peut encore jouer, false sinon (ex. expirée) ;
  // - onEnd(minigame) : enregistre le résultat { startedAt, endedAt, result, score }.
  setUp({ creatorId, guestId, onStart, onEnd }) {
    this.creatorId = String(creatorId);
    this.guestId = String(guestId);
    this.onStart = onStart;
    this.onEnd = onEnd;
  }

  // Refuse tous ceux qui ne sont pas les deux joueurs. playerId vient du JWT vérifié à la connexion.
  // Ne pas rendre cette méthode async : WsMini n'attend pas la réponse et laisserait entrer tout le monde.
  onJoin(msg, clientMeta) {
    return [this.creatorId, this.guestId].includes(clientMeta.playerId) ? {} : false;
  }

  // Un joueur parti compte comme une inclinaison de 0. Il peut revenir : le jeu continue sans lui.
  onLeave(clientMeta) {
    this.tilts[this.axisOf(clientMeta)] = 0;

    // Il n'est plus prêt, sauf s'il est encore là avec un autre appareil
    const { id, playerId } = clientMeta;
    if (!this.clients.some((other) => other.playerId === playerId && other.id !== id)) {
      this.readyPlayers.delete(playerId);
    }
  }

  onCmdReady(msg, clientMeta) {
    this.readyPlayers.add(clientMeta.playerId);
    if (this.readyPlayers.size === 2 && !this.startsAt) {
      this.start();
    }
  }

  // msg = { tilt }, entre -1 et 1. Ignoré si le jeu n'est pas lancé ou si tilt n'est pas un nombre.
  onCmdInput(msg, clientMeta) {
    if (this.isRunning && Number.isFinite(msg?.tilt)) {
      this.tilts[this.axisOf(clientMeta)] = clamp(msg.tilt);
    }
  }

  // Le créateur contrôle x (gauche/droite), l'invité y (arrière/avant)
  axisOf(clientMeta) {
    return clientMeta.playerId === this.creatorId ? 'x' : 'y';
  }

  // Lance le compte à rebours, puis le jeu.
  // WsMini n'attend pas les fonctions async : on attrape donc nous-mêmes les erreurs.
  async start() {
    // Rempli avant l'attente ci-dessous : un second « ready » ne lance pas le jeu deux fois
    this.startsAt = new Date(Date.now() + COUNTDOWN_MS);

    let canPlay = false;
    try {
      canPlay = await this.onStart();
    } catch (error) {
      console.error('Minigame start failed:', error);
    }
    if (!canPlay || this.isClosed) {
      this.startsAt = null; // les joueurs peuvent réessayer tant que la room n'a pas expiré
      return;
    }

    this.startsAt = new Date(Date.now() + COUNTDOWN_MS);
    this.broadcastCmd('start', {
      startsAt: this.startsAt,
      durationMs: DURATION_MS,
      radius: CIRCLE_RADIUS,
      x: this.game.x,
      y: this.game.y
    });
    this.startMainLoop();
  }

  // elapsedMs = temps depuis startMainLoop, compte à rebours compris
  onTick(deltaMs, elapsedMs) {
    if (this.isEnded || elapsedMs <= COUNTDOWN_MS) {
      return;
    }

    updateGame(this.game, this.tilts, deltaMs);
    if (isOver(this.game)) {
      this.end();
    }
  }

  // L'état envoyé aux joueurs. Pendant le compte à rebours, t reste à 0 et le cœur ne bouge pas.
  onPatch() {
    const { x, y, drift, elapsedMs, insideMs } = this.game;
    return { t: Math.round(elapsedMs), x, y, drift, insideMs: Math.round(insideMs) };
  }

  // Fin du jeu : transmet le résultat, puis ferme le salon
  async end() {
    this.isEnded = true;
    this.stopMainLoop();

    try {
      await this.onEnd({
        startedAt: this.startsAt,
        endedAt: new Date(),
        result: isSuccess(this.game) ? 'success' : 'failure',
        score: getScore(this.game)
      });
    } catch (error) {
      // La room reste playing en base : l'expiration automatique libérera les joueurs
      console.error('Minigame end failed:', error);
    } finally {
      this.wsServer.deleteRoom(this.name);
    }
  }

  // Appelée par WsMini quand le salon est supprimé (il arrête aussi la boucle de jeu)
  onDispose() {
    this.isClosed = true;
  }
}
