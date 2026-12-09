import mongoose from 'mongoose';
const { Schema } = mongoose;

const roomSchema = new Schema(
  {
    requester: { type: Schema.Types.ObjectId, ref: 'Player', required: true },
    requesterWeirdo: { type: Schema.Types.ObjectId, ref: 'Weirdo', required: true },
    target: { type: Schema.Types.ObjectId, ref: 'Player', required: true },
    targetWeirdo: { type: Schema.Types.ObjectId, ref: 'Weirdo', required: true },
    status: {
      type: String,
      enum: ['pending', 'accepted', 'declined', 'expired', 'completed'],
      default: 'pending'
    },
    child: { type: Schema.Types.ObjectId, ref: 'Weirdo', default: null },
    expiresAt: { type: Date, required: true }
  },
  { timestamps: { createdAt: true, updatedAt: false } }
);

roomSchema.index({ target: 1, status: 1 }); // demandes reçues
roomSchema.index({ requester: 1, status: 1 }); // demandes envoyées

export default mongoose.model('Room', roomSchema);