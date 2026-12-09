import mongoose from 'mongoose';
const { Schema } = mongoose;

const playerSchema = new Schema(
  {
    pseudo: { type: String, required: true, unique: true, trim: true, minLength: 3, maxLength: 20 },
    role: { type: String, enum: ['player', 'admin'], default: 'player' },
    // Hash bcrypt : jamais renvoyé par défaut dans les requêtes
    password: { type: String, required: true, select: false }
  },
  { timestamps: { createdAt: true, updatedAt: false } }
);

export default mongoose.model('Player', playerSchema);