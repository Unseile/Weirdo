import mongoose from 'mongoose';
import Skill from '../models/skill.js';
import { SKILLS } from './skills.js';

await mongoose.connect(process.env.DATABASE_URL);
console.log(`Base : « ${mongoose.connection.name} »`);

for (const skill of SKILLS) {
  // $setOnInsert : crée la compétence si elle n'existe pas, ne modifie pas celles qui existent
  await Skill.updateOne({ name: skill.name }, { $setOnInsert: skill }, { upsert: true });
}

console.log(`Catalogue : ${await Skill.countDocuments()} compétences`);
await mongoose.disconnect();