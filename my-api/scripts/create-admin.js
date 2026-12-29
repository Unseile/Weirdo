import mongoose from 'mongoose';
import bcrypt from 'bcrypt';
import Player from '../models/player.js';

// Variables chargées par Node, comme dans le cours (pas de dotenv) :
// npm run admin:create  =  node --env-file=.env-atlas scripts/create-admin.js

async function createFirstAdmin() {
  try {
    const { DATABASE_URL, ADMIN_PSEUDO, ADMIN_PASSWORD } = process.env;

    if (!DATABASE_URL || !ADMIN_PSEUDO || !ADMIN_PASSWORD) {
      throw new Error('Définir DATABASE_URL, ADMIN_PSEUDO et ADMIN_PASSWORD dans .env-atlas');
    }

    await mongoose.connect(DATABASE_URL);

    // Vérifier si un administrateur existe déjà
    const existingAdmin = await Player.findOne({ role: 'admin' });

    if (existingAdmin) {
      console.log('Un administrateur existe déjà.');
      return;
    }

    // Hacher le mot de passe
    // Coût 10, comme register et le cours (OWASP : au moins 10)
    const passwordHash = await bcrypt.hash(ADMIN_PASSWORD, 10);

    // Créer le premier administrateur
    const admin = new Player({
      pseudo: ADMIN_PSEUDO,
      role: 'admin',
      passwordHash
    });

    await admin.save();

    console.log('Premier administrateur créé !');

  } catch (error) {
    console.error('Erreur :', error.message);
    process.exitCode = 1;
  } finally {
    await mongoose.disconnect();
  }
}

createFirstAdmin();
