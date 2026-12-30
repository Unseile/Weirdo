import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import mongoose from 'mongoose';

import { BASE_WEIRDOS } from '../seed/baseWeirdos.js';
import { childDesign, childName, childSkills } from '../services/matingService.js';

// Tests unitaires des règles de création de l'enfant : pas d'app ni de base de données,
// donc pas de mongoose.disconnect(). finishMating (avec la base) n'est pas testé ici.

const DESIGN_PARTS = ['hair', 'skin', 'top', 'bottom'];
const COLOR_FORMAT = /^#[0-9A-F]{6}$/;
const ACCESSORY_STYLES = BASE_WEIRDOS.map((weirdo) => weirdo.characterDesign.accessory.style);

// Faux hasard : renvoie les valeurs données une par une, puis recommence au début.
// pick() choisit le 1er élément d'une liste avec 0, le dernier avec 0.99.
function fakeRandom(...values) {
  let i = 0;
  return () => values[i++ % values.length];
}

describe('childName', function () {
  it('should combine the names of both parents', function () {
    assert.equal(childName({ name: 'Bloop' }, { name: 'Zorblat' }), 'Enfant de Bloop et Zorblat');
  });

  it('should cut the name to 30 characters', function () {
    const name = childName({ name: 'Enfant de Bloop et Zorblat' }, { name: 'Gloumi' });

    assert.equal(name.length, 30);
    assert.equal(name, 'Enfant de Enfant de Bloop et Z');
  });

  it('should not end with a space after cutting', function () {
    // "Enfant de " (10) + 16 caractères + " et " : le 30e caractère est l'espace après "et"
    const name = childName({ name: 'A'.repeat(16) }, { name: 'Zorblat' });

    assert.equal(name, `Enfant de ${'A'.repeat(16)} et`);
    assert.equal(name.length, 29);
  });
});

describe('childSkills', function () {
  // Catalogue de 4 compétences : Charisme (toujours au hasard) et Intelligence (maximum à 3)
  const strength = { _id: new mongoose.Types.ObjectId(), name: 'Force', maxLevel: 5 };
  const agility = { _id: new mongoose.Types.ObjectId(), name: 'Agilité', maxLevel: 5 };
  const intelligence = { _id: new mongoose.Types.ObjectId(), name: 'Intelligence', maxLevel: 3 };
  const charisma = { _id: new mongoose.Types.ObjectId(), name: 'Charisme', maxLevel: 5 };
  const catalog = [strength, agility, intelligence, charisma];

  // Un parent avec ces niveaux : { Force: 3, ... } -> skills: [{ skillId, level }]
  function parentWith(levels) {
    return {
      skills: catalog
        .filter((skill) => levels[skill.name] !== undefined)
        .map((skill) => ({ skillId: skill._id, level: levels[skill.name] }))
    };
  }

  // Parents utilisés par la plupart des tests : Force entre 3 et 5, Agilité entre 1 et 2
  const parentA = parentWith({ Force: 3, Agilité: 2, Intelligence: 1, Charisme: 5 });
  const parentB = parentWith({ Force: 5, Agilité: 1, Intelligence: 3, Charisme: 5 });

  it('should give one entry per skill of the catalog, in the catalog order', function () {
    const skills = childSkills(parentA, parentB, catalog);

    assert.deepEqual(
      skills.map((s) => s.skillId),
      [strength._id, agility._id, intelligence._id, charisma._id]
    );
  });

  it('should give the lowest level of the parents when the random value is 0', function () {
    const skills = childSkills(parentA, parentB, catalog, fakeRandom(0));

    // Force 3/5 -> 3, Agilité 2/1 -> 1, Intelligence 1/3 -> 1, Charisme (au hasard) -> 1
    assert.deepEqual(
      skills.map((s) => s.level),
      [3, 1, 1, 1]
    );
  });

  it('should give the highest level of the parents when the random value is 0.99', function () {
    const skills = childSkills(parentA, parentB, catalog, fakeRandom(0.99));

    // Force 3/5 -> 5, Agilité 2/1 -> 2, Intelligence 1/3 -> 3, Charisme (au hasard) -> 5
    assert.deepEqual(
      skills.map((s) => s.level),
      [5, 2, 3, 5]
    );
  });

  it('should include the levels between the parents', function () {
    // Force entre 3 et 5 : 3 valeurs possibles, 0.5 tombe au milieu -> 4
    const skills = childSkills(parentA, parentB, catalog, fakeRandom(0.5));

    assert.equal(skills[0].level, 4);
  });

  it('should draw Charisme between 1 and maxLevel, whatever the parents', function () {
    // Les deux parents ont Charisme à 5, mais l'enfant peut avoir 1
    const skills = childSkills(parentA, parentB, catalog, fakeRandom(0));

    assert.equal(skills[3].level, 1);
  });

  it('should stay within the rules with the real random', function () {
    for (let i = 0; i < 100; i++) {
      const [force, agilite, intel, charisme] = childSkills(parentA, parentB, catalog).map((s) => s.level);

      assert.ok(Number.isInteger(force) && force >= 3 && force <= 5, `Force ${force}`);
      assert.ok(Number.isInteger(agilite) && agilite >= 1 && agilite <= 2, `Agilité ${agilite}`);
      assert.ok(Number.isInteger(intel) && intel >= 1 && intel <= 3, `Intelligence ${intel}`);
      assert.ok(Number.isInteger(charisme) && charisme >= 1 && charisme <= 5, `Charisme ${charisme}`);
    }
  });

  it('should never exceed maxLevel', function () {
    // Intelligence a maxLevel 3 : même avec deux parents à 5, l'enfant reste à 3
    const skills = childSkills(
      parentWith({ Force: 5, Agilité: 5, Intelligence: 5, Charisme: 5 }),
      parentWith({ Force: 5, Agilité: 5, Intelligence: 5, Charisme: 5 }),
      catalog,
      fakeRandom(0.99)
    );

    assert.equal(skills[2].level, 3);
  });

  it('should count a skill missing on a parent as level 1', function () {
    // Le parent A n'a pas Force : il compte pour 1 -> entre 1 et 4, le tirage 0 donne 1
    const skills = childSkills(
      parentWith({ Agilité: 2, Intelligence: 2, Charisme: 2 }),
      parentWith({ Force: 4, Agilité: 2, Intelligence: 2, Charisme: 2 }),
      catalog,
      fakeRandom(0)
    );

    assert.equal(skills[0].level, 1);
  });
});

describe('childDesign', function () {
  const [designA, designB] = BASE_WEIRDOS.map((weirdo) => weirdo.characterDesign);

  it('should take everything from parent A when the random value is always 0', function () {
    const design = childDesign(designA, designB, fakeRandom(0));

    for (const part of DESIGN_PARTS) {
      assert.deepEqual(design[part], designA[part]);
    }
    // Accessoire : 1er style de la liste, couleur #000000
    assert.deepEqual(design.accessory, { style: ACCESSORY_STYLES[0], color: '#000000' });
  });

  it('should take everything from parent B when the random value is always 0.99', function () {
    const design = childDesign(designA, designB, fakeRandom(0.99));

    for (const part of DESIGN_PARTS) {
      assert.deepEqual(design[part], designB[part]);
    }
  });

  it('should draw the style and the color of a part separately', function () {
    // Pour chaque partie : 1er tirage (style) = parent A, 2e tirage (couleur) = parent B
    const design = childDesign(designA, designB, fakeRandom(0, 0.99));

    for (const part of DESIGN_PARTS) {
      assert.deepEqual(design[part], { style: designA[part].style, color: designB[part].color });
    }
  });

  it('should always give a valid design with the real random', function () {
    for (let i = 0; i < 50; i++) {
      const design = childDesign(designA, designB);

      for (const part of DESIGN_PARTS) {
        assert.ok([designA[part].style, designB[part].style].includes(design[part].style));
        assert.ok([designA[part].color, designB[part].color].includes(design[part].color));
      }
      assert.ok(ACCESSORY_STYLES.includes(design.accessory.style));
      // Même format que le modèle Weirdo : sinon la création de l'enfant échouerait
      assert.match(design.accessory.color, COLOR_FORMAT);
    }
  });
});
