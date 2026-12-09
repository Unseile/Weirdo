// Vrai si chaque compétence du catalogue est au niveau max
export function allAtMax(catalog, levels) {
  if (catalog.length === 0) return false;
  const bySkill = new Map(levels.map((l) => [String(l.skillId), l.level]));
  return catalog.every((skill) => bySkill.get(String(skill._id)) >= skill.maxLevel);
}