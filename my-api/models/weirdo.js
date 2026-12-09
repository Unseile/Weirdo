import mongoose from 'mongoose';
const { Schema } = mongoose;

const weirdoSchema = new Schema({
  playerId: { type: Schema.Types.ObjectId, ref: 'Player', required: true, index: true },
  gameId: { type: Schema.Types.ObjectId, ref: 'Game', required: true, index: true },
  name: { type: String, required: true, trim: true, maxLength: 30 },
  generation: { type: Number, required: true, min: 1, default: 1 },
  parents: {
    type: [{ type: Schema.Types.ObjectId, ref: 'Weirdo' }],
    validate: {
      validator: (value) => value.length <= 2,
      message: 'Un weirdo a au moins 2 parents'
    }
  },
  characterDesign: {
    hair: String,
    skin: String,
    top: String,
    bottom: String,
    accessory: String
  },
  isPerfect: { type: Boolean, default: false }
});

export default mongoose.model('Weirdo', weirdoSchema);