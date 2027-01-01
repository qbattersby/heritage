# Référence technique

Pour installer un arbre sur votre ordinateur ou votre serveur, commencez par le [guide d’auto-hébergement](hosting.fr.md). Les outils de développement présentés ici sont facultatifs.

## Architecture et performances

### Où sont conservées vos données

La [configuration Compose](https://github.com/qbattersby/heritage/blob/main/compose.yaml) lance quatre services. Une tâche de migration distincte prépare la base de données avant le démarrage de l’API.

| Service | Fonction |
| --- | --- |
| Application web | Nginx sert l’interface React et transmet les requêtes à l’API. Dirigez votre mandataire inverse HTTPS vers l’application web. |
| API | NestJS vérifie la session et les droits d’accès à l’arbre, lit et enregistre les fiches et gère les médias. |
| Base de données | PostgreSQL conserve les arbres, les comptes, les droits d’accès et les recherches partagées. |
| Service de sauvegarde | Le service lit la base de données et les fichiers originaux référencés pour produire la dernière sauvegarde rapide. Son accès aux médias est en lecture seule. |

La base de données, les fichiers originaux et la sauvegarde rapide occupent des volumes Docker distincts. Conservez le dossier privé `.local/` avec les fichiers de l’installation. Le code source seul ne permet pas de récupérer vos données. Gardez des copies chiffrées sur un autre appareil et testez la restauration.

### Pourquoi la première visite prend plus de temps

À l’ouverture d’un arbre, Heritage charge les personnes et les liens nécessaires à son affichage. **Rechercher** peut ensuite trouver un nom dans le navigateur. Il faut charger des données supplémentaires pour ouvrir un profil détaillé, afficher une photo ou lire du texte imprimé. Le serveur vérifie les droits d’accès à l’arbre avant d’envoyer les premières fiches. La [configuration web](https://github.com/qbattersby/heritage/blob/main/application/apps/heritage-app/nginx.conf) indique que cette réponse est privée et demande aux caches de ne pas la conserver.

Lors d’un essai avec un arbre fictif, la compression gzip et une requête dédiée à l’arbre ont réduit le volume de données transférées entre l’ouverture de l’arbre et l’affichage du premier nom recherché.

| Mesure | Avant optimisation | Avec compression et requête dédiée |
| --- | ---: | ---: |
| Volume transféré jusqu’au premier résultat | 5,77 Mo | 1,36 Mo |
| Durée médiane sur le même ordinateur | 405 ms | 344 ms |
| Durée médiane avec un débit simulé de 10 Mbit/s et une latence de 40 ms | 5,16 s | 1,51 s |

L’essai portait sur 13 419 personnes fictives réparties en de nombreuses petites familles, sans photos. Le serveur fonctionnait déjà et le compte était connecté. Chaque essai utilisait un nouveau contexte de navigation. Les mesures portent sur huit essais en local et quatre avec un débit limité. Les temps excluent une pause fixe de 600 ms avant la saisie. Pour repérer un ralentissement, chronométrez séparément l’ouverture de l’arbre, la recherche d’un deuxième nom et le chargement d’une image originale.

### Compatibilité avec les anciens noms

- `HERITAGE_MODE` et `HERITAGE_SETUP_CODE` ont la priorité lorsqu’ils sont définis ; `HEIRLOOM_MODE` et `HEIRLOOM_SETUP_CODE` restent acceptés si les nouveaux noms sont absents.
- Les préférences du navigateur utilisent les nouvelles clés `heritage-theme`, `heritage-lang` et `heritage-collapsed-<arbre>`.
- Les sauvegardes utilisent `.heritage` ; les anciennes sauvegardes `.heirloom` restent prises en charge. Le contrôle des fichiers sources refuse ces deux extensions.
- Les instantanés de recherche acceptent `heritage-research/v1` et l’ancien `heirloom-research/v1` ; les livres de recherche utilisent toujours `heritage-research-book/v1`.

## Recherche locale avec MCP

Le serveur facultatif MCP (Model Context Protocol) permet à un logiciel compatible de consulter un fichier de recherche ou de modifier une copie de travail distincte. Il ne se connecte pas automatiquement à la base de données du site. L’exercice fictif ci-dessous fonctionne sans modèle d’intelligence artificielle ni compte Heritage.

Le [connecteur d’archives pour les sites hébergés](../mcp/README.md#hosted-archive-upserts) (guide en anglais) permet de publier des modifications vérifiées sur les personnes et leurs sources dans un arbre existant. Il nécessite un site HTTPS, une autorisation distincte pour un compte éditeur et la confirmation de chaque modification par le propriétaire sur le serveur.

### Connecter votre agent à un arbre en ligne

[Sauvegardez et mettez à jour votre site](hosting.fr.md). Avec la version v0.8.0, envoyez ce message à votre agent :

> Configure Heritage à l’aide de https://github.com/qbattersby/heritage/blob/v0.8.0/mcp/SETUP.md. Guide-moi en français pour les étapes privées, vérifie l’accès et arrête-toi là. Ne modifie aucune fiche.

1. **Votre agent** prépare le client avec votre accord. `node mcp/config.mjs --hosted` affiche la configuration sans secret.
2. **Vous** exécutez `./heritage archive setup` sur le serveur puis `node mcp/connect.mjs` sur l’ordinateur du client. Collez le JSON privé uniquement à l’invite masquée, jamais dans la conversation.
3. **Votre agent** appelle `get_archive_connection`. Vérifiez l’identifiant de l’arbre et la date d’expiration. Aucune fiche familiale n’est consultée.

Pour modifier une fiche, l’agent prépare un aperçu avec la source (`preview_archive_upsert`). Vous exécutez `./heritage archive approve PREVIEW_ID` sur le serveur. L’agent peut ensuite appliquer cette modification précise (`apply_archive_upsert`) et vérifier son état (`get_archive_upsert_status`). Réutilisez les mêmes identifiants d’archive, de personne et de source. Un nom seul ne suffit pas à identifier une personne.

### Vérifier l’exemple sans le modifier

Utilisez Node.js 22.23.1 ou une version ultérieure. À la racine d’une copie de développement du projet, installez les dépendances de MCP et validez l’exemple fourni, Meadow Family.

```sh
npm --prefix mcp ci --ignore-scripts
node mcp/validate.mjs --demo
```

Vous devriez obtenir 28 personnes, 11 groupes familiaux, 56 événements, cinq sources et huit citations. La validation vérifie la structure du fichier. Elle ne permet pas de confirmer une identité ni de déterminer si vous pouvez partager une note sans risque.

### Essayer une modification sur une copie fictive

Choisissez un nouveau dossier en dehors du projet. L’exercice enregistre six modifications, dont la naissance de Clara Reed et une citation qui renvoie au ménage 27, ligne 4. Exécutez-le une seule fois sur une copie neuve.

```sh
node mcp/workspace.mjs init "$HOME/Heritage Practice" --demo
node mcp/demo-write.mjs "$HOME/Heritage Practice"
node mcp/workspace.mjs status "$HOME/Heritage Practice"
```

Vérifiez que le résultat indique la révision 1, 29 personnes et `backupVerified: true`. Pour vérifier de nouveau une copie existante, exécutez uniquement la dernière commande. Les sauvegardes compressées au format `.heritage` se trouvent par défaut à côté du dossier de travail. Elles contiennent des données de recherche. Elles ne sont pas chiffrées et ne permettent pas de restaurer le site.

### Choisir ce que le logiciel client peut voir

Exécutez `node mcp/config.mjs` pour afficher la configuration de démonstration en lecture seule. Pour afficher celle qui permet de modifier la copie de l’exercice, utilisez la commande suivante.

```sh
node mcp/config.mjs --workspace "$HOME/Heritage Practice"
```

La commande laisse les paramètres du logiciel client intacts. Le logiciel peut conserver les résultats ou les transmettre à un service. Limitez son accès aux outils nécessaires et gardez les données privées hors des logiciels non approuvés. Vérifiez les modifications proposées et les proches concernés. Pour une correction ou une annulation, le propriétaire doit confirmer l’aperçu précis dans un terminal local. Un aperçu expire après 15 minutes et devient invalide si la connexion se ferme ou si la révision change.

Le [guide de l’espace de travail en anglais](https://github.com/qbattersby/heritage/blob/main/mcp/README.md) explique les formats de fichiers, la confirmation et la restauration.

## Développement et tests

### Ouvrir un aperçu fictif

Utilisez une copie de développement distincte avec Python 3.11 ou une version ultérieure, Node.js 22.23.1 et pnpm 12.23.0. À la racine du projet, préparez les dépendances des tests et compilez l’application web. La première compilation peut nécessiter le téléchargement de paquets.

```sh
npm ci --ignore-scripts
npm run preview:build
npm run preview
```

Ouvrez `http://127.0.0.1:4183/trees` sur cet ordinateur. Dans un deuxième terminal, exécutez `npm run preview:guest`, puis ouvrez `http://127.0.0.1:4184/trees`. Les deux aperçus utilisent des données temporaires distinctes. Vérifiez que le lecteur peut trouver August Reed et ouvrir la citation de sa naissance sans voir les outils de modification. Arrêtez chaque aperçu avec Ctrl+C.

### Choisir un test

Après avoir recompilé l’aperçu, choisissez le test qui correspond à votre modification. Les tests de navigation utilisent les navigateurs fournis par Playwright. S’ils manquent, exécutez `./node_modules/.bin/playwright install chromium webkit` à la racine du projet.

| Commande | Vérifications |
| --- | --- |
| `npm test` | Taille des fichiers chargés au départ, requêtes, lecture de l’arbre, données régionales et mise en page |
| `node tests/browser/check-guide.cjs` | Exercice fictif, recherche dans le guide et navigation au clavier |
| `node tests/browser/check-review.cjs` | Vérification de l’arbre et comparaison de fiches fictives contradictoires |
| `npm run test:performance` | Taille des fichiers initiaux, interactions avec un grand arbre et navigation répétée |
| `npm --prefix mcp test` | Outils de recherche et restauration de la copie de travail après installation des dépendances de MCP |

Réservez un environnement Docker jetable aux tests d’installation et de restauration. Excluez des rapports de bogue les données familiales, les identifiants de connexion et les liens privés. Consultez le [guide de contribution](https://github.com/qbattersby/heritage/blob/main/CONTRIBUTING.md) et la [politique de sécurité](https://github.com/qbattersby/heritage/blob/main/SECURITY.md), en anglais.

## Dernière version

Ouvrez la [dernière version de Heritage sur GitHub](https://github.com/qbattersby/heritage/releases/latest) pour consulter les nouveautés et les instructions de mise à niveau. Sous **Assets**, téléchargez l’archive `heritage-*.tar.gz` et le fichier `SHA256SUMS` de la même version.

- **Première installation.** [Préparez votre ordinateur](hosting.fr.md#préparer-votre-ordinateur), puis [vérifiez le téléchargement](hosting.fr.md#télécharger-et-vérifier-heritage) avant d’extraire l’archive.
- **Site existant.** Exécutez `./heritage status` dans le dossier de l’installation. Notez la version en cours et conservez son archive. [Testez la restauration d’une sauvegarde](hosting.fr.md#sauvegarder-et-tester-une-restauration) avant de [mettre Heritage à niveau](hosting.fr.md#mettre-à-niveau-ou-redémarrer).

La publication d’une nouvelle version ne modifie pas votre installation.
