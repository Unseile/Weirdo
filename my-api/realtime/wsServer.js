import { WSServerPubSub } from 'wsmini/server';

import { verifyToken } from '../middlewares/auth.js';

// Temps réel avec WsMini. Un « canal » est une liste de connexions : publier dans un canal envoie
// le message à toutes ses connexions. Chaque joueur a le sien, player:<id>, où le serveur le prévient.

function playerChannel(playerId) {
  return `player:${playerId}`;
}

// WsMini laisse normalement le client s'abonner aux canaux. Ici, c'est le serveur qui ajoute chaque
// connexion au canal de son joueur : on complète donc deux méthodes de WSServerPubSub.
class PlayerWsServer extends WSServerPubSub {
  // Appelée par WsMini quand le token est accepté, avant l'envoi de auth-success.
  // metadata = ce que renvoie authenticateSocket.
  createClientMetadata(client, metadata) {
    super.createClientMetadata(client, metadata);

    const channel = playerChannel(metadata.playerId);
    // Ne fait rien si le canal existe déjà (joueur connecté sur un autre appareil)
    this.addChannel(channel, {
      usersCanPub: false, // seul le serveur envoie des messages dans ce canal
      hookSub: (other) => other.playerId === metadata.playerId // interdit aux autres joueurs
    });
    this.getChannel(channel).clients.add(client);
  }

  // Appelée par WsMini à la déconnexion : super.onClose retire la connexion de ses canaux,
  // puis on supprime le canal si c'était le dernier appareil du joueur.
  onClose(client) {
    const channel = playerChannel(this.clients.get(client).playerId);
    super.onClose(client);

    if (this.getChannel(channel)?.clients.size === 0) {
      this.removeChannel(channel);
    }
  }
}

// Appelée par WsMini à chaque connexion, avec le token donné à wsClient.connect(token) (null sans token).
// Renvoie les infos à garder sur la connexion, ou false pour la refuser.
// Le champ s'appelle playerId et pas id : id est déjà l'identifiant de la connexion dans WsMini.
function authenticateSocket(token) {
  try {
    const player = verifyToken(token);
    return { playerId: player.id, role: player.role };
  } catch {
    return false;
  }
}

const wsServer = new PlayerWsServer({
  authCallback: authenticateSocket,
  logLevel: process.env.NODE_ENV === 'test' ? 'none' : 'info'
});

// Branche le WebSocket sur le serveur HTTP de l'API, sur le chemin /ws
export function startRealtime(httpServer) {
  wsServer.start({ server: httpServer, path: '/ws' });
}

export function stopRealtime() {
  wsServer.close();
}

// Envoie un message à tous les appareils connectés d'un joueur, ex. sendToPlayer(guestId, 'room:invitation', room).
// Renvoie false si le joueur n'est pas connecté : le message est perdu, l'app relit l'état avec l'API REST.
export function sendToPlayer(playerId, type, payload) {
  return wsServer.pub(playerChannel(playerId), { type, payload });
}
