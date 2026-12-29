import app from '../app.js';
import { startRealtime } from '../realtime/wsServer.js';
import { startRoomExpiration } from '../services/roomExpiration.js';

const port = process.env.PORT ?? 3000;

const server = app.listen(port, function (error) {
  if (error) {
    throw error;
  }

  // Le WebSocket partage le serveur HTTP de l'API : même port, chemin /ws
  startRealtime(server);

  // Ici et pas dans app.js : les tests importent app.js et ne doivent pas lancer le minuteur
  startRoomExpiration();

  console.log(`Listening on http://localhost:${port}`);
});
