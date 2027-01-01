# Guide d’utilisation de Heritage

[English](guide.md) · [Exercice](#retrouver-le-bon-august-reed) · [Explorer](#explorer-une-branche) · [Imprimer](#copier-ou-imprimer-une-fiche) · [Modifier](#corriger-une-fiche) · [Chercher](#chercher-un-document) · [Vérifier](#vérifier-les-fiches) · [Inviter](#inviter-un-proche) · [Sauvegarder](#déplacer-un-arbre-ou-garder-une-sauvegarde)

Si vous avez reçu une invitation, ouvrez le lien, connectez-vous ou créez un compte et choisissez **Rejoindre l’arbre**. Si vous hébergez un nouveau site, commencez par [installer Heritage](hosting.fr.md).

| Votre rôle | Ce que vous pouvez faire |
| --- | --- |
| **Lecteur** | Explorer un arbre partagé avec vous, consulter ses sources, ouvrir les originaux, lire du texte imprimé, copier et imprimer des fiches. |
| **Éditeur** | Vous pouvez aussi ajouter et modifier des fiches, joindre des fichiers, partager vos recherches, vérifier l’arbre et annuler certaines corrections. |
| **Administrateur** | Accéder à tous les arbres, gérer les comptes et les invitations, créer des arbres, supprimer des fiches, transférer des fichiers GEDCOM et lancer des sauvegardes. |

Votre rôle peut varier selon l’arbre. Toute personne qui accède à un arbre peut voir les personnes vivantes, les coordonnées, les notes, les sources et les photos. Réservez un arbre distinct aux fiches dont vous souhaitez limiter la diffusion. Consultez les [conseils de confidentialité en anglais](../SECURITY.md) avant d’inviter un proche.

## Installer Heritage

1. Dans le dossier Heritage sur la machine hôte, exécutez `./heritage check`, puis `./heritage start`. Ouvrez l’adresse affichée. Par défaut, Heritage utilise HTTP sur localhost. Pour accéder à Heritage depuis d’autres appareils, suivez les [instructions d’installation](hosting.fr.md#partager-par-https) pour configurer un mandataire inverse HTTPS.
2. Sur la machine hôte, exécutez `./heritage setup-code` et gardez le code confidentiel. Dans **Installer Heritage**, saisissez votre adresse courriel, un mot de passe d’au moins 12 caractères et le **Code d’installation**. Sélectionnez **Créer le compte** pour créer le premier compte administrateur.
3. Dans **Vos arbres généalogiques**, choisissez **Nouvel arbre** et ouvrez-le. Sélectionnez **Ajouter une personne** pour commencer par quelqu’un que vous connaissez, ou importez un fichier dans l’arbre vide.

Le logo Heritage ramène à la liste des arbres. Votre photo ou l’icône de profil ouvre **Compte**, **Apparence**, **Langue** et **Déconnexion**. Sous **Langue**, choisissez **Français** ou **English**. Si votre installation prend en charge les clés d’accès, ouvrez **Compte**, choisissez **Ajouter une clé d’accès**, saisissez un nom et votre mot de passe actuel, puis suivez les instructions du navigateur. Conservez votre mot de passe pour la connexion et la gestion des clés d’accès.

![Liste des arbres Heritage avec deux arbres fictifs et le bouton Essayer l’arbre fictif](screenshots/library-fr.jpg)

## Retrouver le bon August Reed

Dans **Vos arbres généalogiques**, choisissez **Essayer l’arbre fictif**. Dans un arbre, le même exercice se trouve dans le **Guide de l’arbre**, accessible par le **Menu de l’arbre**. L’exercice en quatre étapes utilise une famille inventée et laisse vos arbres intacts. Vous pouvez aussi [lire la leçon illustrée](lesson.html#fr) depuis une copie locale du dépôt.

![Dans l’exercice, les deux August Reed se distinguent par leur année de naissance et le nom de leur conjointe](screenshots/practice-fr.jpg)

1. Recherchez `Reed`. Choisissez August Reed, né en **1930**, dont la conjointe est Émilie Porter.
2. Choisissez **Profil** pour voir sa fiche de naissance.
3. Sous **Naissance**, ouvrez **Meadow register**. À la page 12, la ligne 9 indique le **14 mars 1930** et Montréal.
4. Choisissez **Retour à l’arbre** pour terminer. Sélectionnez **Choisir un arbre** pour retourner à la liste, ou **Rechercher** si vous avez commencé dans un arbre qui contient des personnes.

## Explorer une branche

Choisissez **Rechercher** et saisissez un nom, une année de naissance ou les deux. En cas d’homonymie, comparez les dates et les proches. Sélectionnez un résultat pour retrouver cette personne. Rouvrez la recherche en laissant le champ vide pour voir la liste **Consultés récemment**, si elle est disponible. Sélectionnez une autre fiche pour voir un proche en aperçu, puis choisissez **Centrer** pour explorer sa branche ou **Profil** pour ouvrir sa fiche. Le nom de l’arbre ouvre le **Menu de l’arbre**. En plein écran, utilisez les trois points.

![Vue Arbre montrant les fiches et les liens des familles fictives Reed et Willow](screenshots/tree-fr.jpg)

| Vue | Ce que vous pouvez faire |
| --- | --- |
| **Famille** | Faites défiler les groupes de parents, partenaires, enfants, frères et sœurs. |
| **Arbre** | Faites glisser un espace vide pour suivre les branches. Choisissez **Tout** pour voir tout l’arbre. |
| **Lignée** ou **Éventail** | Suivez les ancêtres en rangées ou en anneaux. La **Liste des ancêtres** affiche les noms complets. |
| **Lieux** | Les administrateurs et les éditeurs peuvent explorer les lieux des événements. Choisissez **Voir l’événement** pour vérifier le texte saisi et les sources. |

### Suivre un lien de parenté

Sélectionnez une personne, ouvrez le **Menu de l’arbre** et choisissez **Lien de parenté**. Sélectionnez l’autre personne. Ouvrez les fiches familiales pour vérifier chaque étape. Le chemin peut passer par un partenaire ou un lien adoptif. Un lien manquant peut interrompre le chemin.

Heritage affiche le lien dans les deux sens si les termes diffèrent. Choisissez **Changer** sous un portrait pour remplacer une personne sans perdre la sélection de l’autre. **Annuler** conserve les deux personnes.

### Préciser une recherche

Les éditeurs et les administrateurs peuvent choisir **Rechercher**, puis **Autres noms, lieux et filtres**. Essayez un nom de naissance, un surnom, un lieu associé à un événement personnel ou un filtre comme **Événement sans citation**. La recherche par nom et année de naissance utilise l’année affichée sur la fiche. Vérifiez dans le profil si d’autres naissances y figurent.

### Vérifier un lieu

Sous **Lieux**, consultez **Localités** pour les villes, **Régions** pour élargir la recherche et **Non situés** pour les lieux non localisés. Les positions sont approximatives. Pour limiter la carte aux profils historiques, ouvrez **Filtres**, décochez **Inclure les personnes possiblement en vie**, puis choisissez **Appliquer**. Seul l’affichage change. Les administrateurs peuvent vérifier un lieu ou une adresse avant de choisir **Ouvrir dans Google Maps**, ce qui transmet le texte affiché à Google.

### Retrouver une fiche ou une date

Après avoir sélectionné une personne, les éditeurs et les administrateurs peuvent ouvrir ces outils dans le **Menu de l’arbre**.

- **Signets et dates**. Sous **Signets**, choisissez un profil, une famille ou un événement, puis **Ajouter**. Vous seul voyez vos signets. **Modifications** affiche jusqu’à 50 profils modifiés récemment, y compris les corrections d’événements personnels. **Calendrier** présente les anniversaires de naissance et de mariage dont la date est complète. Choisissez un mois pour réduire la liste.
- **Chronologie**. Cherchez un nom, un lieu ou un événement. Choisissez l’arbre entier, les ancêtres ou les descendants, une période et les événements avec ou sans citation. Ouvrez un événement pour vérifier le texte, puis revenez à la chronologie. **CSV** télécharge toutes les lignes qui répondent aux critères. Un événement familial partagé compte une seule fois.

## Lire un profil

Les **Événements de vie** regroupent les dates, les lieux et les citations. Sous **Sources**, choisissez un événement pour accéder à sa citation. Ouvrez une citation marquée **Notes** pour lire les détails. Dans **Famille**, sélectionnez le nom d’un proche pour ouvrir son profil. **Retour à l’arbre** vous ramène à la branche.

![Profil fictif d’August Reed avec ses proches, ses événements de vie et ses citations](screenshots/person-fr.jpg)

Sous **Médias**, ouvrez une image dans la galerie. Utilisez **+** ou pincez l’écran pour agrandir l’image. Faites-la glisser pour l’examiner, choisissez **Ajuster** pour la voir en entier, puis **Fermer** pour retrouver le profil.

![Galerie d’un profil fictif affichant une photo de port](screenshots/photo-fr.jpg)

### Remonter à une source

Choisissez **Copier la citation** à côté d’une référence pour copier les renseignements disponibles sur la publication, la page et la fiabilité. Pour partir d’une source, ouvrez le **Menu de l’arbre**, puis **Sources**. Sélectionnez le nombre de citations sous une source et ouvrez un événement de la liste. Ce nombre indique la fréquence d’utilisation de la source. Consultez la page originale pour juger de la valeur de la preuve.

### Lire le texte imprimé sur une image

1. Dans la galerie, choisissez **Lire le texte (OCR)**. Indiquez la langue du document, **Anglais** ou **Français**, puis choisissez **Lire l’image**. Le navigateur traite l’image sur votre appareil. Utilisez l’image d’une page imprimée. La reconnaissance ne prend pas en charge les manuscrits ni les PDF.
2. Comparez la transcription à l’image, surtout les noms et les dates. Corrigez-la, puis choisissez **Copier** ou **Télécharger .txt** avant de fermer le panneau. **Original** ouvre le fichier source.
3. Les éditeurs et les administrateurs peuvent choisir **Enregistrer et partager** pour conserver une transcription par image, accessible aux éditeurs et administrateurs de cet arbre. La limite est de 20 000 caractères. Si une autre personne a enregistré une version entre-temps, gardez une copie locale et comparez les textes avant de réessayer. Cette opération ne crée ni fait ni citation.

### Copier ou imprimer une fiche

Dans **Profil**, choisissez **Options** pour ouvrir **Copier et imprimer**. Sélectionnez **Copier les détails de la personne** pour obtenir un résumé en texte ou **Imprimer la fiche individuelle** pour une fiche avec citations. Si la personne est liée à une famille, choisissez **Imprimer la fiche familiale**. Si plusieurs groupes sont proposés, sélectionnez la bonne **Famille**. Vérifiez les partenaires, les enfants, les événements communs et les références numérotées dans l’aperçu, puis choisissez **Imprimer**. Votre navigateur peut proposer d’enregistrer un PDF.

Les fiches imprimées excluent les coordonnées et les notes. Les noms, les dates, les lieux et les citations peuvent tout de même permettre d’identifier quelqu’un. Relisez le document avant de le partager, même si vous avez un accès en lecture seule.

## Corriger une fiche

Les administrateurs et les éditeurs peuvent ouvrir le **Profil**, puis choisir **Modifier**. Les champs de texte s’enregistrent automatiquement. Attendez **Modifications enregistrées**. Pour corriger un événement, utilisez son bouton de modification, puis choisissez **Enregistrer**.

- **Ajouter une personne ou une photo.** Cherchez d’abord la personne. Dans le **Menu de l’arbre**, **Ajouter une personne** crée une fiche sans lien familial. En mode modification, sélectionnez la photo du haut pour remplacer le portrait ou choisissez **Médias**, puis **Téléverser un fichier** pour joindre un document.
- **Consigner un événement.** Sous **Événements de vie**, choisissez **Ajouter un événement**. Indiquez le type, la date et le lieu connus. Conservez les marques d’incertitude, puis choisissez **Enregistrer**. Pour un événement commun, comme un mariage, utilisez la fiche familiale.
- **Citer une source.** Dans le **Menu de l’arbre**, choisissez **Sources**, puis **Ajouter une source**. Enregistrez le titre et les renseignements disponibles sur la publication et le dépôt. Sous l’événement enregistré, choisissez **Citer une source**, puis sélectionnez la source. Si vous connaissez la référence et la fiabilité, remplissez **Page ou référence** et **Fiabilité de la source**. Choisissez **Ajouter la citation** pour enregistrer le lien.
- **Relier un proche.** Dans le profil d’un parent en mode modification, choisissez **Enfant** sous **Proches rapides**. Vérifiez la **Famille**, choisissez **Personne existante** ou **Nouvelle personne**, puis vérifiez la **Filiation** et choisissez **Enregistrer le lien**. Vérifiez les autres enfants avant de modifier une famille. Pour relier un parent déjà dans l’arbre, modifiez la fiche de l’enfant et choisissez **Ajouter une personne existante…** sous **Parents** si une place est libre.

### Vérifier ou annuler une correction

Dans **Profil**, choisissez **Historique**. Vérifiez l’auteur, la date et l’heure ainsi que les valeurs **Avant** et **Après**. Pour revenir sur la dernière correction admissible du profil ou d’un événement personnel, choisissez **Annuler cette modification**, puis **Rétablir**. Cette opération crée une nouvelle révision. Si la fiche a changé, actualisez l’historique et relisez-le.

Les autres éditeurs peuvent consulter les anciennes valeurs. Coordonnez vos corrections, car l’enregistrement d’un profil peut écraser les modifications d’un collègue. L’historique couvre les corrections de champs depuis l’installation de cette fonction. Il ne permet pas de récupérer une fiche supprimée ni d’annuler une importation ou une modification des événements familiaux, des liens, des citations ou des fichiers.

### Examiner un indice

Les administrateurs et les éditeurs peuvent ouvrir **Indices** pour tout l’arbre ou **Ses indices** depuis un profil. Heritage compare les événements sans citation aux lignes des sources de l’arbre qui contiennent le nom complet, l’année et la localité. Vérifiez la personne et le document original. Si le document confirme l’événement, choisissez **Examiner la citation**, indiquez la page si vous la connaissez, puis choisissez **Ajouter la citation**. Les choix **Garder pour plus tard** et **Écarter** ne valent que pour cette visite de l’arbre.

### Chercher un document

Les éditeurs et les administrateurs peuvent ouvrir **Recherche** depuis un profil ou le **Menu de l’arbre**. Choisissez un événement dans **Pistes**. Vérifiez si le fonds couvre le lieu et la période. **Répertoire** permet de parcourir les collections. Les liens ouvrent le site du fournisseur dans un nouvel onglet sans ajouter les renseignements du profil. Certains services exigent un compte ou un paiement. Consultez la page originale avant de la citer.

### Ajouter des renseignements d’archives à un arbre existant

Transmettez à votre agent le [guide de configuration de Heritage](../mcp/SETUP.md) (en anglais). L’agent peut préparer la connexion et vérifier l’accès sans envoyer de fiche. Vous choisissez l’arbre, gardez le code de connexion confidentiel et approuvez chaque modification sur le serveur.

Si un registre mentionne deux sœurs sur la même page, par exemple, demandez d’abord un aperçu pour une seule sœur. Attribuez un identifiant distinct à chacune et réutilisez le même identifiant de source pour le registre. Vérifiez le nom, la date, le lieu et la page avant de confirmer. Si les données sont identiques, Heritage répond `unchanged`. Toute correction exige une nouvelle vérification. [Voir un exemple](../mcp/README.md#research-and-review).

### Tenir un journal privé

Sur la fiche d’une collection, ouvrez le menu **Journal privé** et choisissez un état, par exemple **Consulté**. Sous **Note privée**, consignez la page, les dates, les variantes du nom et les lacunes relevées. Dans l’onglet **Journal privé**, limitez la recherche à **Cette personne** ou choisissez **Tout l’arbre**. Ces notes restent dans cet onglet. Les éditeurs et administrateurs de l’arbre peuvent lire les entrées de l’onglet **Recherches**.

**Avant de recharger la page ou de quitter l’arbre**, choisissez **Fichiers**, puis **Télécharger**. Gardez le fichier JSON confidentiel. Il contient des notes, des identifiants de fiches et tout répertoire importé. La sauvegarde du serveur ne permet pas de récupérer les notes restées dans un onglet.

Choisissez **Fichiers**, puis **Ouvrir un fichier** pour rouvrir le fichier de recherche de cet arbre ou charger le [répertoire JSON de Dan Munz](https://gist.github.com/danmunz/85b7725536aed8730d5b7f25018d78c2) au format brut. La limite est de 8 Mio. Enregistrez vos notes avant de les remplacer. **Dossier** s’affiche si le fichier contient des questions de recherche. Un nom de famille commun ne suffit pas à identifier un proche.

### Partager une tâche de recherche

1. Depuis le profil visé, choisissez **Recherche**, **Tâches**, puis **Nouvelle tâche**. Vous pouvez aussi choisir **Tâche partagée** sur une ressource suggérée. Relisez les renseignements proposés. Votre note privée ne figure pas dans le brouillon.
2. Posez une question précise, indiquez l’événement si nécessaire et ajoutez la collection ainsi que la page ou le lien. Choisissez une priorité et, si vous le souhaitez, une échéance. Vous pouvez prendre la tâche, la laisser à attribuer ou garder le responsable actuel.
3. Choisissez **Enregistrer la tâche**. Les éditeurs et administrateurs actuels et futurs de cet arbre pourront la lire et la modifier. Si un collègue l’a modifiée, copiez vos notes, annulez et vérifiez sa version.
4. Distinguez l’avancement du résultat. Par exemple, vous avez cherché « Reed » et « Reid » dans l’index fictif de Meadow de 1929 à 1931. Choisissez **Terminée** et **Aucun acte trouvé**. Sous **Notes partagées**, précisez le mois manquant et le prochain registre à consulter. L’absence d’une entrée ne suffit pas à exclure la naissance.
5. Cherchez dans les tâches et les notes partagées. Filtrez par **Mes tâches**, **En retard**, priorité ou résultat, puis ouvrez la fiche liée pour vérifier une piste. **Exporter en CSV** inclut les tâches retenues et leurs notes partagées. Gardez ce fichier confidentiel.

### Vérifier les fiches

Dans le **Menu de l’arbre**, ouvrez **Vérifier l’arbre**. Les éditeurs et les administrateurs disposent de 17 vérifications portant sur les citations, dates et lieux manquants, les âges inhabituels, les incohérences de dates, les actes ou liens répétés, les homonymes et les branches isolées. Le calcul de couverture compte chaque événement distinct ayant au moins une citation. Un signalement invite à vérifier les données et laisse l’arbre intact.

Imaginez deux personnes fictives nommées Rose Martin, nées en 1912. Choisissez **Même nom et année de naissance**. Comparez les parents, les partenaires, les enfants, les lieux et le nombre d’événements avec citation. Ouvrez chaque profil et consultez les originaux. Heritage ne fusionne pas les fiches.

- Choisissez **Comparer** pour ouvrir les deux fiches côte à côte. Si au moins trois fiches correspondent, vous pouvez remplacer celle de gauche ou de droite. Revenez du profil à la comparaison. **Retour aux résultats** rétablit le filtre et la position dans la liste.
- Le filtre **Plusieurs actes de naissance** signale les fiches où plusieurs événements de naissance ont été saisis pour la même personne. Si les dates divergent, gardez les formulations d’origine et créez une tâche partagée avec le résultat **Données contradictoires**. Indiquez les références et les vérifications qui pourraient trancher.
- **Télécharger la sélection** enregistre les résultats filtrés dans un fichier texte qui contient des noms et des identifiants de fiches.

## Inviter un proche

Si vous êtes administrateur, ouvrez le **Menu de l’arbre**, puis **Membres**. Choisissez **Lecteur** pour la consultation ou **Éditeur** pour permettre à un proche de modifier des fiches, d’ajouter des photos, de citer des sources et de consulter les indices et les lieux. Choisissez une durée de validité de 1 à 90 jours et sélectionnez **Créer un lien d’invitation**. Envoyez le lien en privé. Le premier compte qui l’utilise accède à cet arbre, y compris aux renseignements sur les personnes vivantes, aux coordonnées, aux photos et aux sources. Les lecteurs peuvent aussi retrouver les affirmations acceptées et lire des extraits des preuves, des contradictions et du raisonnement dans les résultats de recherche. Heritage ne vérifie pas l’adresse courriel. Vérifiez qui a rejoint l’arbre. La date d’expiration concerne le lien.

Sous **Invitations en attente**, choisissez **Révoquer** pour désactiver un lien inutilisé. Si la personne a déjà accepté l’invitation, choisissez **Retirer l’accès** à côté de son nom. Dans le menu du compte, choisissez **Personnes et accès**. Modifiez le rôle d’un membre pour chaque arbre, suspendez un compte ou nommez un administrateur. Les administrateurs ont accès à tous les arbres et gèrent les suppressions, les fichiers GEDCOM et le partage.

## Déplacer un arbre ou garder une sauvegarde

Avec un compte administrateur, ouvrez un arbre vide. Dans le **Menu de l’arbre**, choisissez **Importer un fichier GEDCOM**, puis sélectionnez un fichier `.ged` au format GEDCOM 5.5.1 en UTF-8, de 25 Mio au maximum. Conservez l’original. L’importation ne fusionne pas les arbres. Vérifiez les personnes, les liens familiaux, les événements et les citations. **Exporter en GEDCOM (.ged)** télécharge une partie des données de cet arbre, y compris des noms et des notes confidentiels. Le fichier exclut les médias, les comptes et les droits d’accès. Le [guide GEDCOM](gedcom.fr.md) précise les formats et les données transférées.

Pour conserver tous les arbres, les comptes et les fichiers médias d’origine, ouvrez **Compte** et choisissez **Créer une sauvegarde** sous **Sauvegardes**. Confirmez avec votre mot de passe et vérifiez l’heure de fin. La dernière sauvegarde réussie remplace la précédente sur le serveur. Exécutez `./heritage collect` sur la machine hôte pour en garder une copie distincte. Chiffrez-la avant de la conserver sur un autre appareil. [Testez la restauration](hosting.fr.md#sauvegarder-et-tester-une-restauration) sous un autre nom d’instance. Vérifiez un lien familial, une citation, une photo et les droits d’accès avant de reconnecter le site restauré. Consultez les sections sur les [mises à niveau](hosting.fr.md#mettre-à-niveau-ou-redémarrer) et la [récupération de compte](hosting.fr.md#récupérer-un-compte) du guide d’hébergement.

## Trouver de l’aide

Ouvrez le **Menu de l’arbre**, puis le **Guide de l’arbre**. Cherchez `photo`, `parenté` ou `zoom` en français, ou `photo`, `connection` ou `zoom` en anglais. Utilisez **Tab** pour atteindre les commandes et **Échap** pour fermer un panneau. Sur un graphique, **+** et **−** règlent le zoom et **0** rétablit la vue d’ensemble. Dans **Lignée** et **Éventail**, déplacez-vous avec les flèches et sélectionnez une personne avec **Entrée**.

Pour essayer des corrections hors ligne, [l’espace de recherche local facultatif](reference.fr.md#recherche-locale-avec-mcp) utilise une copie de travail distincte. Les modifications que vous y apportez ne mettent pas à jour votre arbre en ligne.

Les captures d’écran utilisent des exemples fictifs. Consultez les [crédits photo](../NOTICES.md).
