import mongoose from 'mongoose';
const { Schema } = mongoose;

const weirdoSkillSchema = new Schema({
  weirdoId: { type: Schema.Types.ObjectId, ref: 'Weirdo', required: true },
  skillId: { type: Schema.Types.ObjectId, ref: 'Skill', required: true },
  level: { type: Number, required: true, min: 1, max: 5 }
});

// Un Weirdo a au plus une ligne par compétence ; sert aussi à retrouver ses compétences
weirdoSkillSchema.index({ weirdoId: 1, skillId: 1 }, { unique: true });

export default mongoose.model('WeirdoSkill', weirdoSkillSchema);