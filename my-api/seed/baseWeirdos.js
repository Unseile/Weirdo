// Les 4 weirdos que reçoit chaque joueur au début d'une partie.
// Les clés de `levels` doivent être exactement les noms de seed/skills.js.
// Niveaux de départ bas (1 ou 2), avec au moins une compétence à 5 par weirdo,
// et chaque compétence du catalogue est à 5 chez au moins un weirdo.
export const BASE_WEIRDOS = [
  {
    name: 'Bloop',
    characterDesign: {
      hair: { style: 'boucles', color: '#FF8800' },
      skin: { style: 'lisse', color: '#F2C9A0' },
      top: { style: 'cape', color: '#CC2233' },
      bottom: { style: 'collant', color: '#222222' },
      accessory: { style: 'masque', color: '#000000' }
    },
    levels: { Force: 5, Agilité: 1, Intelligence: 2, Charisme: 1, Créativité: 1 }
  },
  {
    name: 'Zorblat',
    characterDesign: {
      hair: { style: 'pique', color: '#33AA55' },
      skin: { style: 'lisse', color: '#A8D5A2' },
      top: { style: 'combinaison', color: '#3366CC' },
      bottom: { style: 'pantalon', color: '#1B2A49' },
      accessory: { style: 'lunettes', color: '#FFD700' }
    },
    levels: { Force: 1, Agilité: 5, Intelligence: 1, Charisme: 2, Créativité: 1 }
  },
  {
    name: 'Pipouille',
    characterDesign: {
      hair: { style: 'long', color: '#9B59B6' },
      skin: { style: 'lisse', color: '#E8B4A0' },
      top: { style: 'gilet', color: '#F4D03F' },
      bottom: { style: 'jupe', color: '#8E44AD' },
      accessory: { style: 'casque', color: '#BBBBBB' }
    },
    levels: { Force: 2, Agilité: 1, Intelligence: 5, Charisme: 1, Créativité: 1 }
  },
  {
    name: 'Gloumi',
    characterDesign: {
      hair: { style: 'chauve', color: '#6B4423' },
      skin: { style: 'lisse', color: '#C68642' },
      top: { style: 'tshirt', color: '#FF69B4' },
      bottom: { style: 'short', color: '#2E86C1' },
      accessory: { style: 'cape', color: '#E74C3C' }
    },
    levels: { Force: 1, Agilité: 2, Intelligence: 1, Charisme: 5, Créativité: 5 }
  }
];