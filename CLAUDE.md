# Weirdos

Projet de groupe HEIG-VD : une API REST (cours ArchiOWeb, rendu le 29 janvier) et une partie temps réel en WebSocket (cours DevMobil).
Le code est évalué et chaque membre du groupe doit pouvoir l'expliquer. On préfère donc avancer par petites étapes qu'on comprend plutôt que vite.

## Façon de travailler
- Avant une modification qui touche plus d'un fichier ou ajoute une fonctionnalité, propose un plan court et attends notre accord.
- Fais le changement minimal demandé : pas de refacto, de renommage ni de reformatage en dehors de la tâche. Si tu vois autre chose à corriger, signale-le sans le faire.
- Pas de nouvelle dépendance npm sans nous demander d'abord, avec la raison et une alternative sans dépendance si elle existe.
- Après un changement, lance les tests ou le lint concernés et montre la commande et sa sortie.
- Termine par un résumé en français : ce qui a changé, dans quels fichiers, et pourquoi.
- On fait nos commits nous-mêmes.

## Contrat de l'API
- La documentation de l'API (`docs/openapi_v2-0-0.yaml`) fait référence. Les routes, les codes HTTP et la forme des réponses ne changent pas sans notre accord, parce que l'app mobile et la doc en dépendent.
- Si un changement de contrat est validé, mets à jour la doc dans la même modification.

## Décisions qui ne sont pas dans le code
- Temps réel : le serveur fait autorité sur l'état du jeu. Les clients envoient seulement leurs entrées (inclinaison normalisée entre -1 et 1) et affichent l'état reçu.
- [POUR LE GROUPE A AJOUTER : conventions décidées en groupe, ex. langue des noms de variables, format des erreurs, structure des réponses paginées]

## Pièges
- `deviceorientation` ne fonctionne qu'en HTTPS, et iOS exige `DeviceOrientationEvent.requestPermission()` déclenché par un clic. Pour tester sur desktop, utiliser le contrôle de remplacement (slider/clavier).
