# Héberger Heritage

[Guide d’utilisation](guide.fr.md) · [Confidentialité](../SECURITY.md) · [Sauvegarde et restauration](#sauvegarder-et-tester-une-restauration) · [Dépannage](#dépannage)

Vous avez reçu une invitation à consulter un arbre ? Ouvrez le lien et [rejoignez l’arbre](guide.fr.md). Seule la personne qui héberge le site doit installer Heritage.

**Heritage est déjà installé ?** Dans le dossier d’origine, exécutez `./heritage status`. Si vous avez nommé votre installation, ajoutez `--instance` suivi de son nom. Pour mettre le logiciel à jour, consultez [Mettre à niveau ou redémarrer](#mettre-à-niveau-ou-redémarrer). Gardez le dossier caché `.local/`, le moteur Docker d’origine et ses volumes. Donner le même nom à une installation vide ne suffit pas pour retrouver vos fiches.

## Choisir une installation

L’hôte est l’ordinateur qui conserve vos données et exécute Heritage. Docker y fait fonctionner le site, la base de données et les services associés. Choisissez un ordinateur que vous contrôlez, avec de la place pour vos photos et vos sauvegardes. Un portable convient pour un usage individuel. Pour un site familial, privilégiez un serveur à domicile qui reste allumé, connecté et hors veille pendant les visites.

Commencez en mode **local** pour vous connecter et vérifier le site en privé. Avant de le partager, [configurez HTTPS](#partager-par-https).

| Où se connecter | Mode | Accès au site |
| --- | --- | --- |
| Sur le même ordinateur | `local` | Port accessible sur cet ordinateur seulement, à l’adresse `http://localhost:4387` par défaut |
| Par un mandataire HTTPS sur l’hôte | `proxy` | Port local réservé au mandataire |
| Par un mandataire dans Docker | `network` | Alias du service web sur un réseau existant du mandataire, sans port publié sur l’hôte |

Chaque installation a ses propres paramètres, mots de passe et volumes. Le nom par défaut est `main`. Pour créer un deuxième site indépendant, exécutez `./heritage start --instance research --port 4388`, puis ajoutez `--instance research` à chaque commande visant ce site. Attribuez à chaque installation un port libre distinct.

### Préparer votre ordinateur

Utilisez Docker Engine 28 ou plus récent avec des conteneurs Linux, Docker Compose 2.24 ou plus récent, Buildx avec le pilote `docker-container`, Python 3.11 ou plus récent et un interpréteur de commandes compatible POSIX. La première compilation nécessite une connexion Internet. Travaillez sur l’hôte, dans un dossier dont vous contrôlez les accès et qui accepte les permissions Unix.

- **macOS.** Installez [Docker Desktop pour Mac](https://docs.docker.com/desktop/setup/install/mac-install/) selon le processeur de votre Mac. Ouvrez Docker et attendez le démarrage du moteur. Ouvrez Terminal. Si votre version de Python est trop ancienne, installez [Python pour macOS](https://www.python.org/downloads/macos/).
- **Linux ou serveur à domicile.** Ouvrez un terminal sur le serveur ou connectez-vous par SSH. Suivez les [instructions de Docker Engine pour votre distribution](https://docs.docker.com/engine/install/), y compris pour les modules Compose et Buildx. Installez Python 3 à partir de votre distribution. Utilisez un seul compte de confiance pour Docker et Heritage. Les membres du [groupe Docker](https://docs.docker.com/engine/install/linux-postinstall/) disposent de droits très étendus sur l’hôte.
- **Windows.** Suivez le [guide d’installation de WSL de Microsoft](https://learn.microsoft.com/fr-fr/windows/wsl/install) pour installer une distribution Linux sous WSL 2, par exemple Ubuntu. Installez [Docker Desktop pour Windows](https://docs.docker.com/desktop/setup/install/windows-install/) avec les conteneurs Linux et le moteur WSL 2. Activez la distribution dans **Settings** › **Resources** › [WSL Integration](https://docs.docker.com/desktop/features/wsl/). Ouvrez le terminal Linux et vérifiez la version de Python. Gardez le projet dans votre [dossier personnel Linux](https://docs.docker.com/desktop/features/wsl/best-practices/), par exemple `~/family-site`. Exécutez toutes les commandes Heritage dans ce terminal.

Vérifiez les outils dans ce terminal. La commande `docker version` doit afficher la version du serveur (**Server**) en plus de celle du client. Si une commande échoue, [corrigez le problème](#dépannage) avant de poursuivre.

```sh
python3 --version
docker version
docker compose version
docker buildx version
```

### Télécharger et vérifier Heritage

Pour un nouveau site, créez un dossier vide pour la version à installer. Choisissez un emplacement hors des répertoires web publics et des dossiers synchronisés en ligne. Si le dossier existe déjà, choisissez un autre nom.

```sh
mkdir -m 700 ~/family-site
cd ~/family-site
```

Ouvrez la [dernière version de Heritage](https://github.com/qbattersby/heritage/releases/latest). Sous **Assets**, téléchargez l’archive dont le nom commence par `heritage-` et se termine par `.tar.gz`, ainsi que le fichier `SHA256SUMS` de la même version. Enregistrez les deux fichiers dans ce dossier sans les renommer ni décompresser l’archive. Évitez les archives **Source code** générées par GitHub.

Vous pouvez aussi utiliser le terminal. Ces commandes repèrent la dernière version une seule fois pour télécharger les deux fichiers correspondants.

```sh
base=https://github.com/qbattersby/heritage/releases
url=$(curl -fsSL -o /dev/null -w '%{url_effective}' "$base/latest") &&
tag=${url##*/} &&
curl -fLO "$base/download/$tag/heritage-$tag.tar.gz" &&
curl -fLO "$base/download/$tag/SHA256SUMS"
```

Vérifiez l’archive avec la somme de contrôle de cette même version. Exécutez **une seule** des deux commandes suivantes.

**Sur macOS**

```sh
shasum -a 256 -c SHA256SUMS
```

**Sous Linux ou WSL**

```sh
sha256sum -c SHA256SUMS
```

Attendez la confirmation `OK` à côté du nom de l’archive avant de continuer. Si la vérification échoue, arrêtez-vous et téléchargez les deux fichiers à nouveau depuis la page officielle de la même version.

```sh
tar -xzf heritage-*.tar.gz
cd heritage
```

Vous êtes maintenant dans le dossier d’installation. Pour y revenir dans un nouveau terminal, exécutez `cd ~/family-site/heritage`.

### Démarrer sur un seul ordinateur

Exécutez les commandes dans l’ordre. Attendez la fin de chaque commande avant de lancer la suivante.

```sh
./heritage check
./heritage start
./heritage status
```

La commande `check` vérifie les fichiers de la version et les outils. La commande `start` construit les images manquantes et démarre les services. La commande `status` vérifie les volumes et l’application, puis affiche l’adresse, l’identifiant de version et les options de connexion. Si vous voyez **Sign in** à la place de l’adresse d’installation, vérifiez si quelqu’un a déjà créé le premier compte.

**Votre serveur à domicile n’a pas de navigateur ?** Sur votre ordinateur personnel, ouvrez un autre terminal et remplacez `user@server` par votre destination SSH habituelle. Le tunnel relie le port local au port privé du serveur tant que la connexion SSH reste ouverte. Utilisez le port choisi pour Heritage aux deux extrémités. Si votre ordinateur utilise déjà le port 4387, [configurez HTTPS](#partager-par-https) ou choisissez à l’installation un autre port libre sur les deux ordinateurs.

```sh
ssh -o ExitOnForwardFailure=yes -N -L 127.0.0.1:4387:127.0.0.1:4387 user@server
```

Gardez le tunnel ouvert. Il est normal que le terminal reste silencieux. Les adresses `127.0.0.1` servent à la commande SSH. Dans le navigateur, utilisez **`http://localhost:4387/signup`** ou l’adresse exacte indiquée par `status` si vous avez choisi un autre port.

Revenez au **terminal d’origine sur l’hôte**. Exécutez la commande suivante. Gardez le code confidentiel et évitez de l’inclure dans vos messages ou captures d’écran.

```sh
./heritage setup-code
```

1. Ouvrez l’adresse d’installation indiquée par `status`, normalement `http://localhost:4387/signup`. Utilisez un navigateur sur l’hôte ou sur l’ordinateur qui maintient le tunnel SSH. Sur un téléphone, `localhost` désigne le téléphone lui-même.
2. Sous **Installer Heritage**, saisissez votre adresse courriel, un mot de passe unique d’au moins 12 caractères et le **Code d’installation**. Choisissez **Créer le compte**. Ce compte administre tous les arbres. Le code cesse de fonctionner.
3. Déconnectez-vous, reconnectez-vous avec votre mot de passe, puis choisissez **Essayer l’arbre fictif**. Pour conserver vos propres fiches, choisissez **Nouvel arbre** et ajoutez une personne ou [importez un fichier GEDCOM](gedcom.fr.md) dans l’arbre vide.
4. Utilisez des fiches fictives dans un arbre enregistré pour [tester une restauration](#sauvegarder-et-tester-une-restauration) avant de confier vos recherches au site. Choisissez le nom d’hôte définitif avant de sélectionner **Compte** › **Ajouter une clé d’accès**. Gardez votre mot de passe pour récupérer votre compte et autoriser les opérations sensibles.

Une fois la visite terminée, vous pouvez fermer le tunnel SSH avec Ctrl+C. Gardez Docker et l’hôte en marche lorsque vous avez besoin du site.

### Estimer l’espace et les temps de réponse

Lors d’une installation à partir des sources sur un Mac à puce Apple, l’espace utilisé par Docker a augmenté de **2,283 Go** après suppression du cache temporaire de compilation. La hausse maximale observée en cours de compilation était de **8,632 Go**. Prévoyez une marge pour cette étape, puis ajoutez l’espace occupé par les images existantes, la base de données, les fichiers originaux, les fichiers temporaires de sauvegarde, les archives conservées et un deuxième jeu de volumes pour les essais de restauration. Ces observations portent sur une seule machine et ne fixent aucun minimum de stockage ou de mémoire.

Les [essais d’interaction](https://github.com/qbattersby/heritage/blob/main/tests/browser/check-large.cjs) utilisaient Chromium 159 et des réponses simulées localement pour 13 419 personnes fictives. Le tableau donne les médianes de 14 essais chronométrés en deux séries, chacune précédée d’un essai de préparation.

| Action | Délai avant affichage |
| --- | ---: |
| Choisir **Arbre** et voir la fiche sélectionnée | 128,9 ms |
| Saisir le dernier caractère et voir la seule personne correspondante | 24,95 ms |
| Ouvrir **Profil** et voir l’acte de naissance | 48,9 ms |

Le navigateur utilisait les liens familiaux déjà chargés pour la recherche et les graphiques. Ces durées excluent la première visite et la latence réelle du réseau. Mesurez séparément le chargement initial, la recherche et l’ouverture d’une photo sur l’appareil et la connexion de vos proches.

Lors d’un autre [essai de première visite](reference.fr.md#pourquoi-la-première-visite-prend-plus-de-temps), le navigateur a reçu 1,36 Mo jusqu’à l’affichage du premier nom correspondant dans un arbre fictif sans photos. Cet essai inclut l’ouverture de l’arbre. Les durées du tableau concernent un arbre déjà chargé.

## Partager par HTTPS

Un mandataire inverse reçoit la connexion chiffrée du navigateur et transmet les requêtes à Heritage. Un réseau privé ou un VPN permet d’accueillir vos proches sans rendre le site public sur Internet.

1. Choisissez un nom DNS stable que vous contrôlez, par exemple `tree.example.org`. Vérifiez que ce nom mène au mandataire depuis les appareils de vos proches. Configurez le réseau ou le VPN pour que ces appareils puissent le joindre.
2. Obtenez un certificat reconnu par ces appareils. Avec Caddy, consultez les [conditions d’activation automatique de HTTPS](https://caddyserver.com/docs/automatic-https) selon votre DNS et votre réseau. Une adresse privée ne garantit pas à elle seule la validité du certificat.
3. Choisissez **une** des deux méthodes ci-dessous. Saisissez une adresse HTTPS en minuscules, sans chemin ni barre oblique finale. Indiquez le port uniquement s’il diffère de 443. Fixez le nom définitif avant d’enregistrer des clés d’accès.

**Prévoyez une brève interruption.** Une modification de configuration sauvegarde le site en marche, ferme les sessions et invalide les invitations en attente. Gardez votre mot de passe à portée de main et créez de nouvelles invitations après la modification.

### Mandataire sur l’hôte

Pour une installation locale existante, remplacez le nom de l’exemple par le vôtre.

```sh
./heritage configure --mode proxy --origin https://tree.example.org
./heritage status
```

Pour un nouveau site, remplacez `configure` par `start`. Utilisez l’adresse locale affichée par `status` comme destination du mandataire. Dans cet exemple de [configuration de Caddy](https://caddyserver.com/docs/quick-starts/reverse-proxy) sur le même hôte, indiquez votre nom DNS et le port affiché.

```caddyfile
tree.example.org {
    reverse_proxy 127.0.0.1:4387
}
```

### Mandataire dans Docker

Créez ou choisissez un réseau dédié au mandataire de confiance et au service web de Heritage. Connectez-y le mandataire, puis indiquez le nom de ce réseau existant.

```sh
./heritage configure --mode network --network tree-proxy --origin https://tree.example.org
./heritage status
```

Utilisez la destination `http://…-web:8080` propre à votre installation que fournit `status`. Dans un conteneur, `localhost` désigne le conteneur lui-même. Gardez les autres conteneurs à l’écart de ce réseau.

### Vérifier le mandataire

Conservez l’en-tête HTTP `Host` d’origine, y compris tout port public inhabituel, et l’en-tête `Origin` du navigateur. Transmettez le site entier. Désactivez la mise en cache des réponses et la journalisation des données sensibles. Acceptez les envois de fichiers jusqu’à 65 Mio et prévoyez assez de temps pour les importations. L’application ignore les en-têtes d’identité. Vous pouvez ajouter un contrôle d’accès devant le site entier. Chaque personne devra aussi se connecter à Heritage.

Sur un autre appareil, ouvrez l’adresse HTTPS. Vérifiez le certificat, connectez-vous, ajoutez une clé d’accès et déconnectez-vous. Vérifiez qu’une fenêtre de navigation privée demande de vous connecter. Gardez PostgreSQL, le port de l’API et la socket Docker hors de portée du public. Si de nombreuses personnes utilisent le mandataire, limitez le débit par client au niveau de ce dernier. Heritage voit seulement la connexion qui lui parvient directement.

## Gérer les invitations et les clés d’accès

### Choisir qui peut voir l’arbre

Un **Lecteur** peut consulter l’arbre partagé avec lui, y compris les personnes vivantes, les coordonnées, les notes, les photos et les sources. Il peut copier des renseignements, ouvrir les originaux, imprimer des rapports et extraire du texte imprimé des images sur son appareil. Heritage ne masque pas automatiquement les personnes vivantes. Le filtre historique de la vue **Lieux** change uniquement ce que les éditeurs et les administrateurs voient dans cette vue. Pour partager moins de fiches, préparez un arbre distinct et vérifiez son contenu avant d’inviter qui que ce soit.

Un **Éditeur** peut aussi modifier les fiches et consulter les tâches de recherche partagées, les transcriptions enregistrées et l’historique des corrections. Les anciennes valeurs peuvent subsister dans les révisions et les sauvegardes. Un **Administrateur** a accès à tous les arbres et gère les comptes et les droits. Utilisez des installations distinctes si vous devez séparer les droits de plusieurs administrateurs.

1. Ouvrez **Menu de l’arbre** › **Membres**. Sous **Rôle dans l’arbre**, choisissez **Lecteur** ou **Éditeur**. Saisissez une valeur de 1 à 90 sous **Validité (jours)**, puis choisissez **Créer un lien d’invitation**. Envoyez-le en privé à une seule personne. Le lien expire, mais l’accès accordé demeure.
2. Vérifiez le compte qui a rejoint l’arbre. Le premier compte qui utilise le lien obtient l’accès. Heritage ne vérifie pas que l’adresse courriel appartient à la personne qui s’inscrit. Choisissez **Révoquer** pour annuler une invitation inutilisée ou **Retirer l’accès** pour retirer les droits déjà accordés sur l’arbre.
3. Dans **Personnes et accès**, gérez les rôles sur le site et les arbres, suspendez un compte ou fermez ses sessions. Vérifiez chaque rôle avec un compte distinct et des fiches fictives. Un lecteur doit voir l’arbre prévu et ses sources sans les commandes **Modifier**, **Recherche** ou de transfert GEDCOM. Après un retrait d’accès, essayez de rouvrir l’arbre avec ce compte. Les fichiers déjà copiés restent en possession du destinataire.

### Modifier les paramètres du site

Les invitations et les clés d’accès sont activées par défaut. Sur un site en marche, choisissez une seule action. Chaque commande s’applique immédiatement.

| Action | Commande |
| --- | --- |
| Suspendre les invitations | `./heritage configure --invites off` |
| Suspendre la connexion par clé d’accès | `./heritage configure --passkeys off` |
| Activer les deux | `./heritage configure --passkeys on --invites on` |

La modification crée une sauvegarde, interrompt brièvement le service, déconnecte les utilisateurs et invalide les liens d’invitation. Vérifiez les options actives avec `./heritage status`. La suspension des invitations conserve les accès déjà accordés. Celle des clés d’accès conserve les clés enregistrées et la connexion par mot de passe. Après un changement de nom d’hôte, connectez-vous avec votre mot de passe et enregistrez une nouvelle clé pour ce nom. [Fonctionnement des clés d’accès](https://developer.mozilla.org/fr/docs/Web/API/Web_Authentication_API).

Pour revenir à un usage sur un seul ordinateur, supprimez la route publique du mandataire et exécutez `./heritage configure --mode local`. Pour vous connecter et utiliser vos clés d’accès, ouvrez l’adresse `localhost` indiquée par `status`. L’API accepte uniquement le nom d’hôte et le port configurés.

## Récupérer un compte

Ouvrez **Compte** pour ajouter ou supprimer une clé d’accès, changer votre mot de passe ou fermer toutes vos sessions. L’ajout et le retrait d’une clé exigent votre mot de passe. Conservez-le en lieu sûr.

Si vous avez perdu l’accès au compte, utilisez un terminal interactif privé sur l’hôte. Pendant que le site fonctionne, exécutez `./heritage recover` et saisissez l’adresse courriel du compte, puis un nouveau mot de passe de 12 à 200 caractères. La commande ferme les sessions du compte. Pour retirer aussi ses clés d’accès, utilisez `./heritage recover --remove-passkeys`. Cette procédure ne peut ni créer un compte, ni lui accorder des droits supplémentaires, ni lever une suspension. Un autre administrateur peut réactiver un compte suspendu.

## Sauvegarder et tester une restauration

Lancez une sauvegarde depuis le site, puis exécutez `./heritage collect`, ou créez une archive distincte avec `./heritage backup`. Les deux méthodes produisent un fichier sensible **non chiffré** sur l’hôte. Chiffrez les copies conservées ailleurs. Gardez plusieurs copies datées pour éviter qu’une erreur récente ne remplace votre seule bonne sauvegarde.

| Inclus dans l’archive | À conserver ou à recréer séparément |
| --- | --- |
| Tous les arbres, liens familiaux, événements, sources, citations, médias référencés et code source de l’application correspondante | DNS, mandataire, certificats, paramètres de l’installation et copies indépendantes des documents originaux |
| Comptes, empreintes des mots de passe, clés d’accès enregistrées et droits | Les sessions actives, les demandes d’authentification par clé en attente et les invitations sont exclues. Reconnectez-vous et créez de nouvelles invitations au besoin. |
| Tâches partagées, révisions conservées, favoris personnels et transcriptions enregistrées | Fichier JSON du journal privé, texte reconnu non enregistré, exportations et tout autre espace de recherche indépendant |

Les [échanges GEDCOM](gedcom.fr.md) couvrent certains champs d’un seul arbre. Le téléchargement **Code source** fournit le logiciel. La restauration complète du site exige une sauvegarde.

### Depuis le site

Avec un compte administrateur, ouvrez **Compte**, puis choisissez **Créer une sauvegarde** sous **Sauvegardes**. Dans **Confirmer la sauvegarde**, saisissez votre mot de passe actuel et choisissez de nouveau **Créer une sauvegarde**. Vous pouvez quitter la page et revenir plus tard vérifier l’heure de fin. Le site indique la progression et l’heure de la dernière réussite. Le téléchargement et la restauration à distance sont indisponibles.

Un service distinct prend un instantané de la base de données, copie uniquement les médias référencés et inclut le code source correspondant. Les modifications aux médias peuvent attendre brièvement. Une fois terminée, la nouvelle sauvegarde rapide remplace la précédente dans un volume Docker privé sur l’hôte. En cas d’échec, la dernière archive complète reste intacte. Attendez au moins une minute entre deux lancements. Prévoyez de la place pour la sauvegarde précédente, les fichiers temporaires et la nouvelle archive.

Attendez que **Dernière sauvegarde réussie** affiche la nouvelle heure de fin. Exécutez `./heritage collect` sur l’hôte pour copier la dernière sauvegarde rapide terminée dans un nouveau fichier privé. Si une sauvegarde est en cours, la commande peut récupérer une archive plus ancienne. Elle vérifie d’abord la structure et les sommes de contrôle. Utilisez `--instance` pour une installation nommée. Chiffrez le fichier avant d’en conserver une copie sur un autre appareil. Une seule sauvegarde sur le même disque ne vous protège pas d’une panne de disque.

### Depuis le terminal

1. Exécutez `./heritage backup` sur le site en marche. Les écritures s’interrompent pendant la copie de la base de données et des médias. La commande affiche l’emplacement d’un fichier tar non chiffré dans `.local/main/backups/` pour l’installation par défaut. Cette sauvegarde inclut le dossier des médias à l’exception des fichiers temporaires. Elle peut contenir plus de fichiers que la sauvegarde web.
2. Conservez une copie chiffrée sur un autre appareil. Vérifiez que vous pouvez récupérer et déchiffrer cette copie.

### Restaurer sur un site distinct

Utilisez le fichier provenant de l’une ou l’autre méthode. Choisissez un nom d’installation inutilisé et un port libre. Par défaut, le site restauré est accessible sur localhost. Remplacez le chemin de l’exemple par celui de votre archive de confiance.

```sh
./heritage restore /path/to/backup.tar --instance rehearsal --port 4389
./heritage status --instance rehearsal
```

1. Vérifiez que `status` indique **rehearsal** et le port local prévu. Ouvrez cette adresse et connectez-vous avec un mot de passe valide à la date de la sauvegarde.
2. Vérifiez une photo originale, un lien de filiation, un événement et la page de sa source. Retrouvez une tâche connue et son résultat. Comparez les fiches à ce que vous attendiez à la date de la sauvegarde.
3. Vérifiez les arbres accessibles à un membre et un compte suspendu ou dont l’accès a été retiré. Examinez les paramètres des clés d’accès et des invitations. Le nouveau site possède sa propre configuration.
4. Notez la date de l’archive et vos vérifications. Arrêtez le site d’essai avec `./heritage stop --instance rehearsal`. Vous pourrez encore examiner ses volumes. Utilisez un autre nom pour le prochain essai.

**Avant de remettre en ligne un site restauré**, vérifiez les administrateurs, les droits sur chaque arbre et les comptes suspendus. La restauration rétablit les empreintes des mots de passe, les clés d’accès enregistrées et les droits du jour de la sauvegarde. Retirez les accès révoqués depuis. Si un appareil ou un mot de passe a été compromis, [récupérez le compte et retirez ses clés d’accès](#récupérer-un-compte) pendant que le site reste isolé.

La restauration vérifie la structure et les sommes de contrôle de l’archive, puis utilise votre copie actuelle et vérifiée de Heritage pour démarrer un site distinct. Elle n’exécute jamais automatiquement le code sauvegardé. Restaurez uniquement vos propres archives de confiance. Conservez la version qui a créé chaque sauvegarde pour assurer la compatibilité. Protégez les anciennes sauvegardes selon la sensibilité des données qu’elles contiennent. Après une interruption, vérifiez `./heritage status --instance rehearsal`, arrêtez cette installation et réessayez avec un nom inédit. Gardez l’installation d’origine et l’archive intactes.

## Mettre à niveau ou redémarrer

Exécutez `./heritage status` et notez la version active. Créez une sauvegarde distincte et testez la restauration. Gardez une copie de la version correspondante. Lisez les [notes de version](https://github.com/qbattersby/heritage/releases/latest) et [vérifiez la nouvelle archive](#télécharger-et-vérifier-heritage) dans un autre dossier, avec le nom du fichier et la somme de contrôle de cette nouvelle version. Copiez tout le contenu du dossier `heritage/` que vous venez d’extraire dans le dossier existant, y compris les fichiers sources cachés. Gardez vos personnalisations à part. Laissez en place `.local/`, les volumes et le moteur Docker d’origine. Lancez la mise à niveau pendant que le site fonctionne.

```sh
./heritage check
./heritage upgrade
./heritage status
```

La mise à niveau construit les nouvelles images et crée une sauvegarde avant de faire basculer le site vers la nouvelle version. Elle peut modifier la structure de la base de données. Vérifiez la version indiquée par `status`, connectez-vous, retrouvez un événement et sa citation, ouvrez une photo originale et vérifiez qu’un accès révoqué reste bloqué. Créez ensuite une nouvelle sauvegarde. En cas d’échec, gardez les volumes d’origine et restaurez la sauvegarde préalable sous un nouveau nom avec la version correspondante.

Pour un redémarrage ordinaire, utilisez `./heritage stop` puis `./heritage start`. Une installation existante vérifie l’identité du moteur et des volumes avant le démarrage. Après un redémarrage de l’hôte, assurez-vous que Docker fonctionne et vérifiez de nouveau `./heritage status`.

### Récupérer les images Docker absentes ou remplacées

Si une image manque ou si son identifiant a changé, sélectionnez d’abord le moteur Docker local d’origine. Utilisez les sources de confiance de la version exacte installée sur ce site. Si vous prépariez une mise à niveau, remettez en place les anciens fichiers sources en préservant `.local/`. Examinez tout changement inattendu des images avant de poursuivre.

Pour le site par défaut, exécutez ces commandes dans l’ordre. Ajoutez `--instance research` à chaque commande pour un site nommé `research`.

```sh
./heritage stop
./heritage rebuild
./heritage start
./heritage status
./heritage backup
```

La reconstruction vérifie la somme SHA-256 de l’ensemble des sources, le moteur Docker et l’identité des trois volumes. Elle construit les images sous de nouvelles étiquettes, les vérifie et enregistre leurs nouveaux identifiants uniquement pour cette installation. Prévoyez du temps, de l’espace disque et une connexion réseau pour une compilation complète. Le site reste arrêté jusqu’à ce que vous le redémarriez. La commande ordinaire `./heritage build` conserve les identifiants d’images des installations existantes.

Si les sources diffèrent, comparez la somme SHA-256 affichée par `./heritage check` à celle demandée par `rebuild`. En cas d’échec, la configuration précédente reste en place. Ne modifiez jamais les identifiants d’images et ne supprimez ni ne remplacez les volumes pour contourner une vérification. Si vous avez perdu les volumes d’origine ou si une restauration a été interrompue, [restaurez une sauvegarde de confiance dans une nouvelle installation](#restaurer-sur-un-site-distinct).

## Dépannage

Sur l’hôte, exécutez `./heritage status` depuis le dossier d’installation d’origine. Ajoutez `--instance` suivi du nom de l’installation si vous l’avez nommée. Si le site n’a jamais démarré, commencez par [vérifier les outils](#préparer-votre-ordinateur).

| Symptôme | Première vérification |
| --- | --- |
| Commande introuvable ou seule la version du client Docker apparaît | Démarrez Docker Desktop ou le service Docker de Linux. Vérifiez le serveur, Compose et Buildx dans le même terminal. Sous WSL, vérifiez l’intégration de la distribution. |
| Accès refusé ou avertissement concernant un dossier privé | Utilisez le compte d’origine sur un système de fichiers compatible avec les permissions Unix. Pour un nouveau site, extrayez l’archive vérifiée dans votre dossier personnel. Gardez les accès à `.local/` et à la socket Docker restreints. |
| Moteur distant ou changement de volumes détecté | Vérifiez `docker context show` et sélectionnez le moteur local d’origine. Gardez tous les volumes. Ne contournez pas le contrôle d’identité en créant des volumes de remplacement. |
| Port déjà occupé | Pour un nouveau site, essayez `./heritage start --port 4388`. Pour un site en marche, utilisez `./heritage configure --port 4388`. Si le site est arrêté, libérez son port d’origine et démarrez-le avant de le modifier. |
| « Impossible de vérifier l’état de l’installation » par SSH | Gardez le tunnel ouvert et ouvrez dans votre navigateur l’adresse `localhost` indiquée par `./heritage status`. Avec la version 0.6.0, si le port correspond et que les services sont prêts, remplacez simplement `127.0.0.1` par `localhost`. Vous pouvez terminer l’installation sans réinstaller ni mettre à jour Heritage. |
| Code d’installation indisponible | Utilisez un terminal interactif sur l’hôte. Vérifiez l’installation et le résultat de `status`. Si le premier compte existe déjà, connectez-vous ou [récupérez le compte](#récupérer-un-compte). |
| Page indisponible ou connexion refusée | Reprenez l’adresse et le port exacts de `status`. Depuis un autre appareil, vérifiez le DNS, le VPN, le certificat et les en-têtes du mandataire. Si un service manque, exécutez `./heritage start` sur l’installation d’origine. |
| Sauvegarde récupérée trop ancienne | Attendez que l’heure de **Dernière sauvegarde réussie** change, puis relancez `./heritage collect`. Vérifiez l’espace libre et l’état du service de sauvegarde dans `status`. |
| Image manquante | Suivez les [étapes de récupération des images](#récupérer-les-images-docker-absentes-ou-remplacées) avec les sources de la version exacte installée. Gardez les volumes de données intacts. |

Pour obtenir de l’aide, indiquez l’identifiant de version, le mode, les étapes et le message d’erreur exact après en avoir retiré les renseignements privés. Utilisez un exemple fictif. Gardez vos codes, invitations, données familiales, journaux et sauvegardes confidentiels. [Signalez un problème de sécurité en privé](../SECURITY.md#report-a-security-problem-privately).
