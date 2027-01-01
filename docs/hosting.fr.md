# Héberger Heritage

[Guide d’utilisation](guide.fr.md) · [Confidentialité](../SECURITY.md) · [Sauvegarde et restauration](#sauvegarder-et-tester-une-restauration) · [Migration d’une base Debian héritée](#migrer-une-base-debian-héritée) · [Retour à la version conservée](#revenir-à-la-version-conservée) · [Dépannage](#dépannage)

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

Utilisez Docker Engine 28 ou plus récent avec des conteneurs Linux, Docker Compose 2.24 ou plus récent, Python 3.11 ou plus récent et un interpréteur de commandes compatible POSIX. Les compilations locales exigent aussi Buildx avec le pilote `docker-container`, ainsi qu’un accès Internet pour les images de base et les paquets. Travaillez sur l’hôte, dans un dossier dont vous contrôlez les accès et qui accepte les permissions Unix.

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

Vous êtes maintenant dans le dossier d’installation, le dossier source de confiance. Lors des compilations, Heritage génère lui-même l’archive source à partir de `release-files.txt` ; ne créez et ne téléversez pas d’archive tar. Les sauvegardes copient l’archive source de la version en cours sans la régénérer. Pour revenir ici dans un nouveau terminal, exécutez `cd ~/family-site/heritage`.

### Démarrer sur un seul ordinateur

Exécutez les commandes dans l’ordre. Attendez la fin de chaque commande avant de lancer la suivante.

```sh
./heritage check
./heritage start
./heritage status
```

La commande `check` vérifie les fichiers de la version et les outils. Pour un nouveau site, `start` construit les images manquantes à partir du dossier extrait et démarre les services. Sur un site existant, `start` n’accepte aucune option d’image et démarre seulement les images locales enregistrées. La commande `status` vérifie les volumes et l’application, puis affiche l’adresse, l’identifiant de version et les options de connexion. Si vous voyez **Sign in** à la place de l’adresse d’installation, vérifiez si quelqu’un a déjà créé le premier compte.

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

### Facultatif : images précompilées vérifiées

La compilation depuis les sources est le mode par défaut. Les images précompilées sont facultatives. N’utilisez que celles d’une version après avoir vérifié le verrou et son empreinte. Une version qui fournit des images précompilées comprend `heritage-vX.Y.Z-images.json` et son attestation signée `image-lock.jsonl` sur la [page des versions](https://github.com/qbattersby/heritage/releases).

Le mode pull est facultatif pour `check`, un nouveau `start`, `restore`, `upgrade` et `migrate-database` avec `--images pull --image-lock PATH --lock-sha256 HEX`. Il exige Docker Engine 28 ou plus récent et Compose 2.24 ou plus récent, sans Buildx.

Un verrou et son empreinte ne sont fiables qu’après votre vérification. Sur un poste de confiance, contrôlez hors bande l’empreinte SHA-256 des octets exacts du verrou, le workflow, le dépôt, la référence, le commit et les sujets des attestations, ainsi que l’attestation de l’archive source, avec des outils de confiance. Fournissez l’empreinte vérifiée, jamais une valeur recopiée du verrou ou d’un exemple.

Pour `v0.7.1`, vérifiez les attestations SPDX avec le prédicat versionné exact `https://spdx.dev/Document/v2.3`. La CLI ne récupère aucun verrou et ne confirme pas sa provenance.

Pour un nouveau site, utilisez le même verrou et la même empreinte vérifiés :

```sh
./heritage check --images pull --image-lock PATH --lock-sha256 HEX
./heritage start --images pull --image-lock PATH --lock-sha256 HEX
```

`check` sans option vérifie les outils, dont Buildx. En mode pull, il exige le verrou et son empreinte, puis valide le dossier extrait, les octets exacts du verrou, ses champs et la plateforme locale sans télécharger, compiler ni modifier l’installation. `start` télécharge les images manquantes par leur empreinte exacte, vérifie les cinq images et les enregistre pour cette installation seulement. Un premier téléchargement demande réseau et espace pour un second jeu d’images ; si les cinq images sont déjà locales, aucune connexion n’est nécessaire. Prévoyez l’espace des anciens et nouveaux jeux d’images et de leurs sauvegardes lors d’une mise à niveau ou d’un retour arrière.

Le verrou couvre les cinq composants (`db`, `backup`, `api`, `migrate`, `app`) sous `ghcr.io/qbattersby/heritage-<composant>`, avec l’empreinte d’index et celles du manifeste et de la configuration pour `linux/amd64` et `linux/arm64`, une étiquette stable `vMAJEUR.MINEUR.CORRECTIF`, un commit de 40 caractères et un nom `heritage-<étiquette>.tar.gz` dont l’empreinte SHA-256 égale celle de l’archive source générée depuis ce dossier. Toute recompression ou modification des octets change l’empreinte et est refusée. Le mode pull suppose un moteur Linux amd64 ou arm64. Il accepte l’identifiant de configuration classique ou l’identifiant du manifeste de plateforme avec un descripteur d’image unique concordant, cas vérifié avec le magasin containerd de Docker 29. Aucune promesse n’est faite pour toutes les plateformes : validez sur votre moteur et votre plateforme avant d’utiliser le mode pull, sinon compilez localement (`--images build` sur une installation saine en marche, ou compilation par défaut).

Chaque image téléchargée doit correspondre au dépôt et à l’empreinte verrouillés, à la plateforme, à l’identifiant d’image (configuration classique ou manifeste avec descripteur unique concordant) et aux étiquettes pour l’archive source, le composant, le dépôt source, le commit et l’étiquette sans le `v`. L’identifiant et la plateforme du moteur ne doivent pas changer pendant le téléchargement. `deploy/prebuilt.yaml` épingle ensuite les cinq services sur leur dépôt et leur empreinte, et Compose maintient `pull_policy: never`. Un `start` sur une installation existante, `stop` et les redémarrages ordinaires ne téléchargent jamais ; un nouveau `start`, `restore`, `upgrade` ou `migrate-database` en mode pull, ou `repull` sur un site arrêté, peut télécharger les images manquantes.

Tout écart de verrou, d’archive source, d’image, d’étiquette, de plateforme, de moteur ou de magasin est refusé avant de créer ou modifier une installation ; les images ou couches déjà téléchargées peuvent rester dans Docker. Ne modifiez pas `.local`, ne réétiquetez pas les images et ne changez ni somme de contrôle ni verrou pour contourner un contrôle.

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

Un service distinct prend un instantané de la base de données, copie uniquement les médias référencés et copie l’archive source de la version en cours au lieu de la régénérer. Les modifications aux médias peuvent attendre brièvement. Une fois terminée, la nouvelle sauvegarde rapide remplace la précédente dans un volume Docker privé sur l’hôte. En cas d’échec, la dernière archive complète reste intacte. Attendez au moins une minute entre deux lancements. Prévoyez de la place pour la sauvegarde précédente, les fichiers temporaires et la nouvelle archive.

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

Pour restaurer avec des images précompilées vérifiées, ajoutez `--images pull --image-lock PATH --lock-sha256 HEX` pour la version correspondante. Pour revenir sur un site mis à niveau à la version qui a créé une sauvegarde, consultez [Revenir à la version conservée](#revenir-à-la-version-conservée).

## Mettre à niveau ou redémarrer

Exécutez `./heritage status` et notez la version active. Créez une sauvegarde distincte et testez la restauration. Gardez une copie de la version correspondante. Lisez les [notes de version](https://github.com/qbattersby/heritage/releases/latest) et [vérifiez la nouvelle archive](#télécharger-et-vérifier-heritage) dans un autre dossier, avec le nom du fichier et la somme de contrôle de cette nouvelle version. Copiez tout le contenu du dossier `heritage/` que vous venez d’extraire dans le dossier existant, y compris les fichiers sources cachés. Gardez vos personnalisations à part. Laissez en place `.local/`, les volumes Docker et le moteur Docker d’origine. Lancez la mise à niveau pendant que le site fonctionne.

```sh
./heritage check
./heritage upgrade
./heritage status
```

`./heritage upgrade` conserve le mode d’images de l’installation et sauvegarde avant de basculer un site en marche. En mode build, il construit les images du nouveau dossier extrait. En mode pull, fournissez un nouveau verrou et son empreinte vérifiés : `./heritage check --images pull --image-lock PATH --lock-sha256 HEX` puis `./heritage upgrade --image-lock PATH --lock-sha256 HEX` (vous pouvez aussi ajouter `--images pull` à cette commande). Pour changer de mode, passez `--images build` depuis le mode pull ou `--images pull --image-lock PATH --lock-sha256 HEX` depuis le mode build ; les options de verrou sont refusées en mode build. Si source et reçu d’images sont inchangés, la commande affiche `Already on this release` sans sauvegarde. Elle peut migrer la base sans imposer d’ordre de versions ni annuler de migration : ne l’utilisez pas pour rétrograder. Elle refuse une installation créée avec l’ancienne image PostgreSQL 18 sous Debian et ne la modifie pas ; conservez cette installation sur sa version d’origine et [migrez-la vers une nouvelle installation Alpine](#migrer-une-base-debian-héritée). Vérifiez la version dans `status`, connectez-vous, contrôlez un événement cité, une photo originale et un accès révoqué, puis créez une nouvelle sauvegarde.

Si la version ou le reçu d’images change, la mise à niveau sauvegarde le site et conserve le reçu précédent dans `<sauvegarde>.receipt.json` en affichant son empreinte SHA-256. Conservez cette sauvegarde, le reçu, l’empreinte notée à part, les images et les sources vérifiées de l’ancienne version. En cas d’échec après la bascule, les services s’arrêtent mais les nouveaux réglages et volumes restent ; utilisez la sauvegarde et le reçu pour [revenir à la version conservée](#revenir-à-la-version-conservée) dans une nouvelle installation, sans toucher aux volumes ni à la sauvegarde d’origine.

Pour un redémarrage ordinaire, exécutez `./heritage stop` puis `./heritage start`. Sur un site existant, `start` refuse les options d’image et ne télécharge ni ne compile rien ; il vérifie le moteur, l’identité des volumes et les images locales enregistrées au démarrage. Après un redémarrage de l’hôte, vérifiez que Docker fonctionne puis `./heritage status`.

### Revenir à la version conservée

`./heritage upgrade` ne vérifie pas l’ordre des versions et n’annule pas les migrations. Ne rétrogradez jamais par `upgrade` : restaurez la sauvegarde préalable dans une nouvelle installation, sans modifier l’installation existante. Avant une mise à niveau, conservez les sources vérifiées de la version de confiance et le moteur Docker d’origine avec ses images : étiquettes locales des images compilées, y compris le suffixe `-<reconstruction>`, et images téléchargées locales. Conservez aussi la sauvegarde préalable, le fichier `<sauvegarde>.receipt.json` écrit à côté par `upgrade` et l’empreinte SHA-256 du reçu notée séparément sur un canal de confiance. Le reçu reste une donnée non fiable : il décrit la version compilée précédente, ses identifiants d’images et son jeton de reconstruction éventuel, ou le mode pull, le verrou, son empreinte et les identifiants d’images. La restauration vérifie l’empreinte exacte avec `--receipt-sha256` avant d’en analyser le contenu, exige un fichier ordinaire sans lien symbolique et valide chaque champ. Ne copiez jamais l’empreinte depuis le reçu ou un exemple.

Restaurez la sauvegarde préalable dans une nouvelle installation, sur un port libre différent de celui du site en marche, avec la version actuelle vérifiée et compatible de l’outil :

```sh
./heritage restore /path/to/pre-upgrade-backup.tar --instance rollback --port 4389 \
  --previous-receipt /path/to/pre-upgrade-backup.tar.receipt.json --receipt-sha256 HEX
./heritage status --instance rollback
```

`--previous-receipt` et `--receipt-sha256` vont ensemble et excluent `--images`, `--image-lock` et `--lock-sha256`. La restauration vérifie la sauvegarde (structure, sommes de contrôle, médias) et exige que l’empreinte SHA-256 de son archive source corresponde à la version du reçu. Elle vérifie localement les cinq images conservées par rapport au reçu (étiquettes de compilation avec éventuel suffixe de reconstruction, ou empreintes verrouillées téléchargées, étiquettes, plateforme et identifiants) sans compiler, télécharger ni exécuter de fichiers de la sauvegarde ou d’un ancien installateur. La version actuelle vérifiée de l’outil orchestre la restauration et crée une installation distincte avec ses propres volumes et base, sans modifier le site existant.

**Quarantaine.** Si l’instance est déjà créée, un échec ou une interruption la laisse en quarantaine : `status` la signale et seul `stop` reste disponible pour arrêter les services. Arrêtez les services restants avec `./heritage stop --instance rollback`, puis réessayez avec un autre nom inédit. Ne modifiez pas `.local`, ne réutilisez pas ce nom et ne supprimez pas les volumes. Un échec avant la création de l’instance ne laisse rien en quarantaine.

**Contrôles d’acceptation.** Vérifiez le nom et l’adresse localhost dans `status`, connectez-vous avec un mot de passe valide à la date de la sauvegarde, puis contrôlez une photo originale, un lien de filiation, un événement cité et une tâche connue. Sur ce site isolé, examinez tous les administrateurs et affectations d’arbres, les comptes révoqués ou suspendus, les clés d’accès et les invitations. N’y faites pas d’écritures courantes avant la fin de ces contrôles. Ensuite, créez une nouvelle sauvegarde, puis dirigez les utilisateurs ou votre mandataire vers la nouvelle instance, en modifiant la configuration avec `configure` si nécessaire. Notez la date de la sauvegarde et vos vérifications.

**Limites.** Le site restauré contient les données de la date de la sauvegarde, sans les modifications ultérieures ; sessions, demandes de clé d’accès et invitations étaient exclues : reconnectez-vous et créez de nouveaux liens. La récupération exacte d’une installation v0.6.0 n’est pas prouvée. Les images précédentes ne sont ni retéléchargées ni reconstruites : une image manquante ou modifiée est refusée. Le moteur Docker et la plateforme compatibles d’origine sont requis, les images téléchargées doivent passer les contrôles du mode pull (configuration classique ou manifeste de plateforme avec descripteur unique concordant), l’outil doit accepter le reçu et le format de sauvegarde, et il ne faut pas exécuter une ancienne copie de `./heritage`. Prévoyez l’espace des images et sauvegardes conservées et nouvelles. Les clés d’accès sont liées au nom d’hôte. La version conservée ne reçoit plus les correctifs de sécurité : protégez l’ancien site et ses sauvegardes, et laissez l’installation mise à niveau intacte pendant l’examen.

### Migrer une base Debian héritée

Les installations antérieures utilisent une image de base de données PostgreSQL 18 sous Debian. Les nouvelles installations utilisent PostgreSQL 18 sous Alpine. Ce changement de distribution est une frontière : ne remplacez pas l’image de la base, ne réétiquetez pas les images et n’attachez pas l’ancien volume de base à l’autre image. `./heritage upgrade` refuse une installation Debian héritée et ne la modifie pas. `./heritage migrate-database` sert uniquement à franchir cette frontière Debian–Alpine pour PostgreSQL 18 ; utilisez la mise à niveau ordinaire pour les autres mises à jour. Pour migrer, partez d’une installation héritée saine et en marche et créez une nouvelle installation Alpine :

```sh
./heritage status --instance OLD
./heritage migrate-database --instance OLD --to NEW
./heritage status --instance NEW
```

Remplacez `OLD` par le nom de l’installation héritée en marche et choisissez un nom `NEW` inutilisé en minuscules. La source doit être saine et en marche sur sa version d’origine ; la destination ne doit pas exister. La migration crée une nouvelle installation avec ses propres volumes et identités, en reprenant les paramètres et l’origine du site `OLD` (mode, adresse, port ou réseau, options de clés d’accès et d’invitations). Elle ne réutilise pas les anciens volumes. Conservez `.local/`, le moteur Docker d’origine, l’installation héritée, ses images et ses volumes sans modification.

Ajoutez `--images build` ou `--images pull --image-lock PATH --lock-sha256 HEX` pour le dossier extrait actuel, selon les mêmes règles que pour une nouvelle installation et la [mise à niveau](#mettre-à-niveau-ou-redémarrer) : la compilation locale est le choix par défaut, le mode pull exige un verrou que vous avez vérifié vous-même et les options de verrou sont refusées en mode build. Le téléchargement éventuel des images manquantes demande réseau et espace ; validez nativement les moteurs et magasins non pris en charge avant de l’utiliser.

**Prévoyez une interruption et de l’espace.** La migration copie et vérifie les fiches, les médias et les paramètres pendant que les écritures sont suspendues. Elle demande de l’espace libre pour la sauvegarde préalable, les fichiers temporaires, les volumes et sauvegardes des deux installations et les deux jeux d’images. Prévoyez assez de temps et ne purgez pas les anciennes images ou volumes. Conservez l’installation d’origine et sa version vérifiée pour pouvoir y revenir.

Avant de vous fier à la migration, créez une sauvegarde distincte de `OLD` et vérifiez que vous pouvez la restaurer. Gardez une copie des sources et des images de la version héritée. Comme pour une mise à niveau, conservez la sauvegarde préalable, le reçu d’images précédent enregistré à côté sous `<sauvegarde>.receipt.json` et l’empreinte SHA-256 du reçu notée séparément sur un canal de confiance ; ne recopiez jamais l’empreinte depuis le reçu ou un exemple. Gardez l’installation d’origine, ses volumes et ses images intacts jusqu’à l’acceptation de `NEW`.

Après la migration, `./heritage status --instance NEW` indique la nouvelle installation et toute nouvelle destination du mandataire inverse. Laissez `OLD` arrêtée. Si votre mandataire inverse utilise un alias de réseau Docker, faites-le pointer vers la nouvelle destination `http://…-web:8080` affichée pour `NEW` ; une installation locale ou un mandataire sur l’hôte garde la même adresse et le même port. Les sessions et invitations en attente ne sont pas reprises : reconnectez-vous avec votre mot de passe actuel et créez de nouvelles invitations. Vérifiez `status`, ouvrez le site à l’origine configurée, contrôlez une photo originale, un lien de filiation, un événement cité et une tâche connue, puis examinez tous les administrateurs et affectations d’arbres, les comptes suspendus ou révoqués, les clés d’accès enregistrées et les paramètres des invitations. Créez une nouvelle sauvegarde une fois satisfait. Ne dirigez jamais le mandataire ou les utilisateurs vers les deux installations et ne les exécutez pas en même temps : les écritures faites sur `NEW` sont absentes de `OLD` et les données divergeraient.

**En cas de retour arrière :** arrêtez `NEW` (`./heritage stop --instance NEW`), puis démarrez `OLD` (`./heritage start --instance OLD`) avec sa version d’origine, ses paramètres et ses volumes inchangés. Faites pointer le mandataire inverse ou le réseau Docker vers `OLD` (en mode réseau, vers l’ancien alias affiché par `status --instance OLD`). Les fiches écrites sur `NEW` après la bascule ne sont pas dans `OLD` ; conservez une sauvegarde si vous en avez besoin. Ne restaurez pas par-dessus l’une ou l’autre installation, ne modifiez ni l’une ni l’autre, et n’utilisez pas `upgrade` pour rétrograder. Si la migration échoue ou est interrompue, gardez les volumes des deux installations intacts ; arrêtez toute destination `NEW` incomplète, vérifiez les deux états et réessayez avec un autre nom de destination inédit.

### Récupérer les images Docker absentes ou remplacées

Si une image manque ou si son identifiant a changé, sélectionnez d’abord le moteur Docker local d’origine, utilisez les sources de confiance de la version exactement installée et préservez `.local/`. Examinez tout changement inattendu avant de poursuivre. La récupération suit le mode d’images : ne réparez pas une image compilée par un nouveau téléchargement ni une image téléchargée par une reconstruction.

Pour une installation compilée par défaut, exécutez ces commandes dans l’ordre. Ajoutez `--instance research` à chaque commande pour un site nommé `research`.

```sh
./heritage stop
./heritage rebuild
./heritage start
./heritage status
./heritage backup
```

La reconstruction vérifie la somme SHA-256 des sources, le moteur Docker et l’identité des trois volumes. Elle construit de nouvelles images sous de nouvelles étiquettes avec un suffixe de reconstruction, les vérifie et enregistre leurs identifiants pour cette installation seulement. Le site doit être arrêté ; prévoyez temps, espace disque et réseau. Elle refuse une installation en mode pull et indique `./heritage upgrade --images build`, à utiliser uniquement sur un site sain en marche ; sinon, utilisez `repull` ou restaurez une sauvegarde de confiance dans une nouvelle installation. `./heritage build` ordinaire conserve les identifiants d’images des installations existantes.

Pour une installation en mode pull, arrêtez le site et retéléchargez seulement les images manquantes depuis le verrou enregistré et vérifié :

```sh
./heritage stop
./heritage repull
./heritage start
./heritage status
./heritage backup
```

`repull` vérifie le moteur, les volumes et la correspondance de la source avec la version enregistrée, puis télécharge seulement les images manquantes via l’empreinte et la plateforme verrouillées. Chaque identifiant observé doit correspondre au reçu enregistré avant la vérification des cinq images ; elle ne reconstruit jamais, ne change pas le verrou et n’accepte aucune autre image. Elle refuse une installation compilée et indique `rebuild`. Pour passer aux images compilées, exécutez `./heritage upgrade --images build` uniquement sur un site sain en marche ; si le site est arrêté ou incomplet, utilisez `repull` ou restaurez une sauvegarde de confiance dans une nouvelle installation.

Si les sources diffèrent, comparez l’empreinte SHA-256 de `./heritage check` à celle enregistrée dans l’installation ou demandée par `rebuild`. Un échec de reconstruction ou de `repull` laisse les réglages précédents. Ne modifiez jamais les identifiants d’images, ne supprimez pas les volumes, ne réétiquetez rien et ne créez pas de remplacements vides pour contourner un contrôle. En cas de stockage perdu ou de restauration interrompue, [restaurez une sauvegarde de confiance dans une nouvelle installation](#restaurer-sur-un-site-distinct).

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
| Échec d’un contrôle de verrou, de somme de contrôle ou de source | Comparez l’option `--lock-sha256` à l’empreinte vérifiée sur votre poste de confiance et utilisez le dossier extrait correspondant. Ne modifiez ni verrou, ni somme de contrôle, ni identifiant d’image, ni `.local/`. |
| Image téléchargée, plateforme ou magasin refusé | Le mode pull exige un moteur Linux amd64 ou arm64 et vérifie l’identité locale de l’image (configuration classique ou manifeste de plateforme avec descripteur unique concordant). Validez nativement sur votre moteur. Après `./heritage stop`, exécutez `./heritage repull` pour les images manquantes ; pour passer aux images compilées, n’utilisez `./heritage upgrade --images build` que sur un site sain en marche, sinon restaurez une sauvegarde de confiance dans une nouvelle installation. Les valeurs non prises en charge sont refusées. |
| Une restauration signalée en quarantaine | Gardez les volumes intacts. Arrêtez cette instance avec `./heritage stop --instance NOM`, puis réessayez avec un nom inédit et une archive de confiance. |
| Mise à niveau refusée sur une installation Debian héritée | Ne contournez pas le contrôle de distribution. Conservez sa version d’origine et [migrez vers une nouvelle installation Alpine](#migrer-une-base-debian-héritée), ou revenez à une version conservée. |
| Migration refusée ou interrompue | Vérifiez que la source est saine, en marche et héritée, et que `--to` désigne une destination inutilisée. Gardez les volumes intacts, arrêtez toute destination partielle et réessayez avec un autre nom inédit. |

Pour obtenir de l’aide, indiquez l’identifiant de version, le mode, les étapes et le message d’erreur exact après en avoir retiré les renseignements privés. Utilisez un exemple fictif. Gardez vos codes, invitations, données familiales, journaux et sauvegardes confidentiels. [Signalez un problème de sécurité en privé](../SECURITY.md#report-a-security-problem-privately).
