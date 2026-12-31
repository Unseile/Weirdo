import Weirdo from '../models/weirdo.js';

// Nombre d'accouplements réussis (en tant que weirdo du demandeur) avant la maison de retraite
export const MAX_MATINGS = 2;

// Compte un accouplement réussi pour ce weirdo, et l'envoie en retraite s'il a atteint MAX_MATINGS.
// Appelée par finishMating avec la session de sa transaction : si la création de l'enfant échoue,
// le compteur est annulé lui aussi. session est facultative (ex. tests sans transaction).
// Un weirdo retraité reste dans l'inventaire de son joueur, mais ne peut plus s'accoupler.
export async function recordMating(weirdoId, session = null) {
  // $inc crée le champ à 1 sur un ancien weirdo qui n'a pas encore matingCount
  await Weirdo.updateOne({ _id: weirdoId }, { $inc: { matingCount: 1 } }, { session }).exec();
  await Weirdo.updateOne(
    { _id: weirdoId, matingCount: { $gte: MAX_MATINGS } },
    { retired: true },
    { session }
  ).exec();
}
