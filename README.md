# Conception d'un jeu pour le cours d'ArchiOWeb et DevMobil à l'HEIG-VD

## Concept de jeu
Vous êtes à Weirdocity, une ville peuplée de « weirdos », des superhéros un peu nuls. Chaque partie débute avec 4 weirdos, dont les cinq compétences sont notées sur une échelle de 1 à 5 et démarrent à un niveau très bas. Pour obtenir un weirdo parfait, le joueur doit choisir d'accoupler des weirdos ensemble (en tenant compte de leurs compétences respectives) pour créer l'enfant parfait. 

### Objectif et fin du jeu 
Créer le weirdo final avec toutes les compétences au niveau maximum (10/10).

### Déroulement du jeu
Info : Le joueur est “dieu” (décide quels weirdos s’accouplent).
1. Le joueur se crée un compte
2. Générique de début (spermatozoïde super héro) - OPTIONNEL
3. Pop-up explicatif du jeu
3. Le joueur tombe dans un monde qui contient des weirdos
4. Il peut choisir deux weirdos pour faire un date (peut voir leur fiche de compétences)
5. Lancement du date minigame
6. Le date minigame est une préparation de cocktail. Il doit secouer le téléphone pour préparer le verre du date. Il faut s’arrêter juste dans la jauge.
7. Accouplement réussi → donne un enfant (update la toile de compétences)
8. Puis on retourne à l'étape 4

## Ressources REST
- à compléter

## Instructions d'installation 
### 1. Cloner le dépôt

```bash
git clone git@github.com:Unseile/Weirdo.git
cd <depot>
```

### 2. Installer les dépendances

```bash
npm install
```

### 3. Lancer l'application

Faire cette commande dans le dossier `my-api`, ça run le backend:

```bash
npm run dev
```

> À relancer après chaque `git pull` qui modifie `package.json`, sinon erreur `Cannot find module`.

## Déploiement

- API déployée sur **Render** : `https://weirdo-14wu.onrender.com`
- Base de données sur **MongoDB Atlas** (MongoDB 8.0)
- La variable `DATABASE_URL` est déjà définie dans les variables d'environnement de Render.
- Documentation de l'API : `https://weirdo-14wu.onrender.com/api-docs`

### Créer le premier administrateur

Le plan gratuit de Render n'a pas de terminal : on lance le script depuis sa machine, directement sur Atlas.
Créer dans `my-api/` un fichier `.env-atlas` (**jamais commité**, ignoré par `/.env*` dans `.gitignore`) :

```bash
DATABASE_URL="mongodb+srv://<utilisateur>:<mot de passe>@<cluster>/Prod"
ADMIN_PSEUDO="<pseudo de l'admin>"
ADMIN_PASSWORD="<mot de passe de l'admin>"
```

Puis, dans `my-api/` :

```bash
npm run admin:create
```

- Mettre les valeurs entre guillemets : sans guillemets, `#` commence un commentaire.
- Ne pas écrire ces variables dans la ligne de commande : l'historique du terminal garderait les mots de passe.
- Le script ne fait rien si un administrateur existe déjà : on peut le relancer sans risque.


## Technologies utilisées

### Backend
- **Node.js** : environnement d'exécution JavaScript
- **Express** : framework web pour l'API REST
- **MongoDB 8.0** : base de données NoSQL
- **Mongoose 9.12** : modélisation des données (schémas, validation)
- **Swagger (swagger-ui-express)** : documentation interactive de l'API

### Authentification et sécurité
JWT et bcrypt

### Temps réel
WsMini (WebSocket, chemin /ws)

### Outils de développement et de test
- **Postman** : test manuel des routes de l'API
- **mongosh** : shell MongoDB
- **MongoDB Compass** : interface graphique (optionnel)
- **GitHub** : gestion de version

### Déploiement
- **Render** : hébergement de l'API
- **MongoDB Atlas** : base de données dans le cloud


## Liens utiles
- Instructions partie ArchiOWeb : https://github.com/MediaComem/comem-archioweb#project-roadmap
- Instructions partie DevMobil : https://chabloz.eu/devmobil/index.html
- FigJam (privé) : https://www.figma.com/board/QBPahGbmvWJFmnXWyEjZlP/brainstorm-archioweb?node-id=0-1&t=nKbcA1XfUSrFUM0A-1
