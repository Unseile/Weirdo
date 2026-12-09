import mongoose from 'mongoose';
const { Schema } = mongoose;

// Sous-schéma : décrit une ligne du tableau « skills » d'un Weirdo.
// Pas de mongoose.model() ici, donc aucune collection « weirdoskills ».
export default new Schema(
  {
    skillId: { type: Schema.Types.ObjectId, ref: 'Skill', required: true },
    level: { type: Number, required: true, min: 1, max: 5 }
  },
  { _id: false } // pas besoin d'un _id pour chaque ligne
);