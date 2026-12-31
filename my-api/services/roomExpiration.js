import Room, { BUSY_ROOM_STATUSES } from '../models/room.js';

import { closeMinigameRoom, sendToPlayer } from '../realtime/wsServer.js';

// Temps entre deux vérifications : une room expire donc au plus tard environ 5 secondes après expiresAt
const CHECK_INTERVAL_MS = 5 * 1000;

// Passe en expired les rooms dont la date limite est dépassée, et prévient leurs deux joueurs :
// - waiting : l'invité n'a pas répondu dans les 3 minutes ;
// - playing : les joueurs n'étaient pas prêts 30 secondes après l'acceptation.
// Les joueurs et les weirdos sont alors libérés, car seules les rooms waiting et playing les bloquent.
// filter limite la recherche, ex. { _id: roomId } ; sans filtre, toutes les rooms sont vérifiées.
// Un mini-jeu en cours n'est pas concerné : expiresAt est repoussé quand il démarre (matingService.js).
export async function expireOverdueRooms(filter = {}) {
  const overdue = () => ({
    ...filter,
    status: { $in: BUSY_ROOM_STATUSES },
    expiresAt: { $lte: new Date() }
  });
  const rooms = await Room.find(overdue()).select('_id').lean().exec();

  for (const { _id } of rooms) {
    // On revérifie la room au moment de la modifier : si elle a changé entre-temps (réponse, autre
    // vérification en même temps), on obtient null et personne n'est prévenu à tort ou deux fois.
    const room = await Room.findOneAndUpdate(
      { $and: [overdue(), { _id }] },
      { status: 'expired' },
      { returnDocument: 'after' }
    ).exec();

    if (room) {
      closeMinigameRoom(room._id); // ne fait rien si le salon n'a jamais été ouvert (room waiting)
      sendToPlayer(room.creator, 'room:expired', room);
      sendToPlayer(room.guest, 'room:expired', room);
    }
  }
}

// Lance la vérification régulière (appelée par bin/start.js). Renvoie le minuteur, à arrêter avec clearInterval.
export function startRoomExpiration(interval = CHECK_INTERVAL_MS) {
  return setInterval(async function () {
    try {
      await expireOverdueRooms();
    } catch (error) {
      // Une erreur passagère (ex. base injoignable) ne doit pas arrêter le serveur : on réessaie au tour suivant
      console.error('Room expiration failed:', error);
    }
  }, interval);
}
