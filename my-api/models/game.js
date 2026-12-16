import mongoose from 'mongoose';
const { Schema } = mongoose;

const gameSchema = new Schema(
  {
    playerId: { type: Schema.Types.ObjectId, ref: 'Player', required: true },
    status: { type: String, enum: ['in_game', 'finished'], default: 'in_game' },
    finishedAt: Date
  },
  { timestamps: { createdAt: true, updatedAt: false } }
);

// Règle « une seule partie en cours par joueur », garantie par la base
gameSchema.index(
  { playerId: 1 },
  { unique: true, partialFilterExpression: { status: 'in_game' } }
);

export default mongoose.model('Game', gameSchema);