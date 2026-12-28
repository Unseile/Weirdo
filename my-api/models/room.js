import mongoose from 'mongoose';
const { Schema } = mongoose;

const ROOM_LIFETIME_MS = 3 * 60 * 1000;

// Après l'acceptation, temps laissé aux deux joueurs pour être prêts à jouer (doc v3)
export const READY_DELAY_MS = 30 * 1000;

// Une room dans l'un de ces statuts « occupe » ses deux joueurs et verrouille ses deux weirdos (doc v3)
export const BUSY_ROOM_STATUSES = ['waiting', 'playing'];

// Résultat du mini-jeu de la balance (schéma MinigameResult de la doc v3)
const minigameSchema = new Schema(
  {
    startedAt: { type: Date, required: true },
    endedAt: { type: Date, required: true },
    result: { type: String, enum: ['success', 'failure'], required: true },
    // Pourcentage du temps passé à l'équilibre
    score: {
      type: Number,
      required: true,
      min: 0,
      max: 100,
      validate: { validator: Number.isInteger, message: 'score must be an integer' }
    }
  },
  { _id: false }
);

const roomSchema = new Schema(
  {
    creator: { type: Schema.Types.ObjectId, ref: 'Player', required: true },
    guest: { type: Schema.Types.ObjectId, ref: 'Player', required: true },
    status: { type: String, enum: ['waiting', 'playing', 'finished', 'failed', 'declined', 'expired'], default: 'waiting' },
    // [weirdo du créateur, weirdo de l'invité], toujours dans cet ordre
    weirdoParents: {
      type: [{ type: Schema.Types.ObjectId, ref: 'Weirdo' }],
      validate: {
        validator: (value) => value.length === 2,
        message: 'A room has exactly 2 parent weirdos'
      }
    },
    weirdoChild: { type: Schema.Types.ObjectId, ref: 'Weirdo', default: null },
    // Date limite pour répondre : création + 3 minutes (v2.0.0)
    expiresAt: { type: Date, default: () => new Date(Date.now() + ROOM_LIFETIME_MS) },
    finishedAt: { type: Date, default: null },
    // null tant que le mini-jeu n'est pas terminé
    minigame: { type: minigameSchema, default: null }
  },
  { timestamps: { createdAt: true, updatedAt: false } }
);

roomSchema.index({ creator: 1, status: 1 });
roomSchema.index({ guest: 1, status: 1 });

// Un joueur crée au plus une room en cours, et est invité dans au plus une : garanti par la base,
// même si deux requêtes arrivent en même temps (ex. double clic). La seconde échoue -> 409 (app.js).
roomSchema.index(
  { creator: 1 },
  { unique: true, partialFilterExpression: { status: { $in: BUSY_ROOM_STATUSES } } }
);
roomSchema.index(
  { guest: 1 },
  { unique: true, partialFilterExpression: { status: { $in: BUSY_ROOM_STATUSES } } }
);

export default mongoose.model('Room', roomSchema);