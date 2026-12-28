import app from '../app.js';
import { startRealtime } from '../realtime/wsServer.js';

const port = process.env.PORT ?? 3000;

const server = app.listen(port, function (error) {
  if (error) {
    throw error;
  }

  // Le WebSocket partage le serveur HTTP de l'API : même port, chemin /ws
  startRealtime(server);

  console.log(`Listening on http://localhost:${port}`);
});
