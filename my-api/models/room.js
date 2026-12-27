import mongoose from 'mongoose';
const { Schema } = mongoose;

const ROOM_LIFETIME_MS = 3 * 60 * 1000;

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
    finishedAt: { type: Date, default: null }
  },
  { timestamps: { createdAt: true, updatedAt: false } }
);

roomSchema.index({ creator: 1, status: 1 });
roomSchema.index({ guest: 1, status: 1 });

export default mongoose.model('Room', roomSchema);