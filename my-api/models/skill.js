import mongoose from 'mongoose';
const { Schema } = mongoose;

const skillSchema = new Schema({
  name: { type: String, required: true, unique: true, trim: true },
  maxLevel: { type: Number, required: true, min: 1, max: 5 }
});

export default mongoose.model('Skill', skillSchema);