import mongoose from "mongoose";
import Skill from "./skill.js";
import weirdoSkillSchema from "./weirdoskill.js";
import { allAtMax } from "../services/perfection.js";
const { Schema } = mongoose;

// Une partie du design : { style, color }
const designPartSchema = new Schema(
  {
    style: { type: String, required: true },
    color: { type: String, required: true, match: /^#[0-9A-Fa-f]{6}$/ },
  },
  { _id: false },
);

const weirdoSchema = new Schema(
  {
    playerId: {
      type: Schema.Types.ObjectId,
      ref: "Player",
      required: true,
      index: true,
    },
    gameId: {
      type: Schema.Types.ObjectId,
      ref: "Game",
      required: true,
      index: true,
    },
    name: { type: String, required: true, trim: true, maxLength: 30 },
    generation: { type: Number, required: true, min: 1, default: 1 },
    parents: {
      type: [{ type: Schema.Types.ObjectId, ref: "Weirdo" }],
      validate: {
        validator: (value) => value.length <= 2,
        message: "A weirdo has at most 2 parents",
      },
    },
    characterDesign: {
      hair: designPartSchema,
      skin: designPartSchema,
      top: designPartSchema,
      bottom: designPartSchema,
      accessory: designPartSchema,
    },
    skills: {
      type: [weirdoSkillSchema],
      validate: {
        validator: (skills) =>
          new Set(skills.map((s) => String(s.skillId))).size === skills.length,
        message: "A weirdo cannot have the same skill twice",
      },
    },
    isPerfect: { type: Boolean, default: false },
    // Maison de retraite : nombre d'accouplements réussis en tant que weirdo du demandeur
    // (créateur de la room). À 2, le weirdo part en retraite (services/retirement.js).
    // Les anciens documents n'ont pas ces champs : filtrer avec { retired: { $ne: true } }.
    matingCount: { type: Number, default: 0, min: 0 },
    retired: { type: Boolean, default: false },
  },
  { timestamps: { createdAt: true, updatedAt: false } },
);

// Avant chaque validation : contrôle les compétences par rapport au catalogue et recalcule isPerfect
weirdoSchema.pre("validate", async function () {
  if (!this.isNew && !this.isModified("skills")) {
    return;
  }

  const catalog = await Skill.find().lean().exec();
  const byId = new Map(catalog.map((skill) => [String(skill._id), skill]));

  for (const entry of this.skills) {
    const skill = byId.get(String(entry.skillId));
    if (!skill) {
      this.invalidate("skills", `Unknown skill ${entry.skillId}`);
    } else if (entry.level > skill.maxLevel) {
      this.invalidate(
        "skills",
        `${skill.name} cannot exceed level ${skill.maxLevel}`,
      );
    }
  }

  this.isPerfect = allAtMax(catalog, this.skills);
});

export default mongoose.model("Weirdo", weirdoSchema);
