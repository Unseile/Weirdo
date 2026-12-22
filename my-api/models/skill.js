import mongoose from 'mongoose';
const { Schema } = mongoose;

const skillSchema = new Schema({
  name: { type: String, required: true, unique: true, trim: true },
  maxLevel: {
    type: Number,
    required: true,
    min: 1,
    max: 5,
    // min/max acceptent 2.5 : on exige un entier, comme dans la doc
    validate: { validator: Number.isInteger, message: 'maxLevel must be an integer' }
  }
});

export default mongoose.model('Skill', skillSchema);