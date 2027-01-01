# Transférer un arbre avec GEDCOM

[English](gedcom.md) · [Ancestry](#ancestry) · [MyHeritage](#myheritage) · [Importer une copie](#importer-une-copie) · [Exporter un arbre](#exporter-un-arbre) · [Données transférées](#données-transférées) · [Autres téléchargements](#choisir-le-bon-fichier)

Un fichier GEDCOM contient du texte qui permet de transférer **un arbre** d’un logiciel de généalogie à un autre. Heritage lit et écrit une partie des données prévues par la [norme GEDCOM 5.5.1 de FamilySearch](https://gedcom.io/specifications/ged551.pdf). Seul un administrateur de Heritage peut importer ou exporter un arbre. La copie est indépendante. Les modifications apportées sur un site restent sur ce site.

**Conservez le fichier d’origine, les médias et une [sauvegarde complète du site](hosting.fr.md#sauvegarder-et-tester-une-restauration).** L’importation peut réussir même si certains champs ne sont pas pris en charge. Heritage ne fournit pas de relevé des champs omis. Vérifiez [les données transférées](#données-transférées) avant de déplacer un arbre.

## Obtenir votre fichier GEDCOM

Téléchargez l’arbre sur le site où il se trouve. Vous n’avez jamais à communiquer le mot de passe de ce site à Heritage. Gardez le fichier confidentiel, même si le site masque les personnes en vie. Notez la date de l’exportation, le nombre de personnes et quelques détails à vérifier après le transfert.

### Ancestry

1. Connectez-vous avec le compte propriétaire de l’arbre. Sous **Arbres**, sélectionnez l’arbre voulu.
2. Dans la barre d’outils à gauche, choisissez **Plus** (trois points), puis **Configuration de l’arbre**.
3. Sous **Gérer votre arbre**, choisissez **Exporter l’arbre**, puis confirmez avec **Exporter**. Si le téléchargement est déjà disponible, passez à l’étape suivante.
4. Choisissez **Télécharger votre fichier GEDCOM**. Si vous obtenez une archive ZIP, décompressez-la pour en extraire le fichier `.ged`.

Ancestry peut inclure des références à des médias hébergés sur son site. Enregistrez les photos et les documents originaux séparément. Heritage ne les récupère pas sur Ancestry. [Instructions d’Ancestry](https://redir.ancestry.help/hc/fr-ca/articles/53933352542867-Importer-et-exporter-des-arbres-g%C3%A9n%C3%A9alogiques)

### MyHeritage

1. Connectez-vous au site familial. Sous **Arbre généalogique**, sélectionnez **Gérer les arbres**.
2. Repérez l’arbre voulu et choisissez **Exporter un GEDCOM** à côté de son nom.
3. Vérifiez l’option relative aux photos, puis choisissez **Commencer l’exportation**. Enregistrez le fichier GEDCOM obtenu.

L’option relative aux photos ajoute des liens. Conservez une copie distincte des images qui vous intéressent. [Instructions de MyHeritage](https://www.myheritage.com/help/fr/articles/12851866-comment-puis-je-telecharger-exporter-un-fichier-gedcom-de-mon-arbre-genealogique-depuis-mon-site-familial)

Si vous utilisez le logiciel **Family Tree Builder** sur votre ordinateur, ouvrez votre projet, choisissez **Fichier**, puis **Exporter un GEDCOM** et indiquez où enregistrer le fichier. L’assistant permet de sauvegarder les photos dans un dossier séparé et de limiter l’exportation aux personnes sélectionnées. [Instructions de Family Tree Builder](https://www.myheritage.com/help/fr/articles/12851975-comment-puis-je-exporter-un-fichier-gedcom-depuis-family-tree-builder)

### Autres logiciels de généalogie

Utilisez la fonction d’exportation GEDCOM du logiciel. Sélectionnez la version **5.5.1** et l’encodage **UTF-8** si le logiciel propose ces options. Heritage ne peut pas importer un arbre à partir d’une sauvegarde de projet, de données ADN brutes, d’un tableur ou d’un PDF. Renommer un fichier ou modifier son numéro de version ne le convertit pas.

Pour vérifier le format, ouvrez une copie du fichier dans un éditeur de texte sur votre ordinateur. Au début du fichier, cherchez `2 VERS 5.5.1` sous `1 GEDC` ainsi que `1 CHAR UTF-8`. Ces indications aident à reconnaître le format sans garantir le transfert de tous les champs. Si la version ou l’encodage diffère, exportez une copie compatible depuis le logiciel d’origine.

## Importer une copie

1. Vérifiez la taille du fichier texte `.ged` ou `.gedcom` décompressé. La limite est de **25 Mio**. Au-delà, exportez une branche depuis le logiciel d’origine si possible. Découper le fichier à la main risque de rompre des liens familiaux et des références aux sources.
2. Sous **Vos arbres généalogiques**, choisissez **Nouvel arbre**. Ouvrez-le et laissez-le vide. Une seule source, famille, personne ou pièce jointe suffit à empêcher l’importation.
3. Sélectionnez le nom de l’arbre pour ouvrir le **Menu de l’arbre**, puis choisissez **Importer un fichier GEDCOM**. Sélectionnez le fichier. Dans **Confirmer l’importation GEDCOM**, vérifiez le nom du fichier et l’arbre de destination avant de choisir **Importer**.
4. Notez le nombre de personnes, de familles, de sources et de citations indiqué à la fin de l’importation. Comparez ces chiffres avec ceux de l’arbre d’origine. Faites les vérifications ci-dessous avant d’inviter des proches ou de poursuivre vos recherches.

Heritage enregistre toutes les fiches en une seule transaction. L’importation ne peut ni fusionner des arbres, ni modifier une fiche existante, ni écraser un arbre qui contient déjà des données. Si deux importations démarrent en même temps dans un arbre vide, une seule peut réussir. En cas d’échec de l’écriture dans la base de données, Heritage annule l’importation. Si vous perdez la connexion, rouvrez l’arbre pour vérifier si les données ont été enregistrées avant de réessayer.

### Vérifier l’arbre importé

1. Cherchez une personne dont le nom est facile à reconnaître. Comparez les accents, les variantes du nom, les dates et une note avec l’original. Ouvrez les fiches des parents et des enfants pour vérifier les liens, y compris ceux d’adoption ou d’accueil.
2. Ouvrez une naissance et un événement familial comme un mariage. Remontez de chaque citation à sa source et comparez la page ou la ligne. Plusieurs citations d’un même registre peuvent renvoyer à des pages différentes.
3. Dans le **Menu de l’arbre**, choisissez **Vérifier l’arbre**. Examinez les citations manquantes et les liens en double. Si un renseignement manque, cherchez-le dans le fichier d’origine avant de modifier le nouvel arbre.
4. Joignez les originaux que vous avez conservés aux bonnes fiches. Dans **Profil**, choisissez **Modifier**, puis **Médias** et **Téléverser un fichier**. Relisez les notes, les coordonnées et les fiches des personnes en vie avant d’[inviter un proche](guide.fr.md#inviter-un-proche). Les paramètres de confidentialité du site d’origine ne sont pas transférés.
5. Une fois les vérifications terminées, [créez une sauvegarde](hosting.fr.md#sauvegarder-et-tester-une-restauration). Pour tester une autre exportation, créez un autre arbre vide. Gardez la première copie jusqu’à ce que vous sachiez quelles fiches conserver.

## Exporter un arbre

Ouvrez le **Menu de l’arbre** et choisissez **Exporter en GEDCOM (.ged)**. Le fichier contient les données prises en charge pour l’ensemble de l’arbre, même si vous ne consultez qu’une branche. Il porte le nom de l’arbre.

**Relisez le fichier avant de le partager.** Heritage ne masque pas automatiquement les personnes en vie. Le fichier peut contenir des noms, des dates, des lieux, des indications de religion, des notes et des détails de citations. Les filtres d’affichage de la rubrique **Lieux** n’ont aucun effet sur le fichier. Pour transmettre une seule famille, vous pouvez [imprimer une fiche](#choisir-le-bon-fichier) après en avoir vérifié le contenu.

### Vérifier un aller-retour

Importez le fichier dans un deuxième arbre vide ou dans un projet d’essai du logiciel de destination. Vérifiez une fiche individuelle et un événement familial, puis remontez de chaque citation à sa source. Si possible, vérifiez une note sur plusieurs lignes, un accent, une date approximative et un lien de filiation autre que la naissance. Comparez les faits et les liens même si les totaux concordent.

L’[exemple fictif utilisé pour les tests](../tests/gedcom.test.cjs) comprend trois personnes, une famille, deux sources et quatre citations. La naissance d’August Reed à Montréal le 14 mars 1930 comporte deux citations du même registre. L’une renvoie à la page 12, ligne 9, et l’autre à la page 15. Les deux doivent être présentes. Vérifiez aussi le lien d’adoption et la date approximative du mariage des parents, `ABT 1928`. L’une des citations du mariage a une cote de fiabilité de 3. L’autre n’a pas de cote.

## Données transférées

| Donnée | À l’importation | À l’exportation |
| --- | --- | --- |
| Identifiants | Les personnes, les familles et les sources reçoivent de nouveaux identifiants internes. Les références GEDCOM relient les fiches dans le fichier. | Heritage réutilise les références importées valides et uniques. Il en crée de nouvelles pour les autres fiches. |
| Noms | Le premier champ `NAME` fournit les prénoms et le nom de famille, en priorité à partir de `GIVN` et `SURN`. Heritage lit le préfixe, le suffixe et le surnom. Un autre `NAME` marqué `TYPE birth` fournit le nom de naissance entre barres obliques. | Le nom principal comprend ses composantes. Si le nom de naissance est différent, Heritage ajoute un second nom. Les autres variantes se perdent lors d’un aller-retour. |
| Sexe et religion | Heritage accepte `M`, `F`, `U` et l’extension `X`. Si le champ du sexe manque ou est vide, il prend la valeur **Inconnu**. Heritage reconnaît les termes anglais `Catholic`, `Jewish` et `Muslim` dans `RELI`, en majuscules ou en minuscules. Les autres valeurs deviennent neutres. | Un sexe inconnu donne `U` et un sexe non binaire donne `X`. Heritage omet la religion si sa valeur est neutre. |
| Familles | `HUSB` et `WIFE` désignent au plus deux partenaires. `CHIL` relie les enfants à la famille. La présence d’un mariage détermine le type d’union. Sinon, le type reste inconnu. | Les deux champs GEDCOM accueillent les partenaires, y compris les couples de même sexe. Les liens vers les familles figurent dans les fiches individuelles sous `FAMS` et `FAMC`. Les mentions d’union civile et de partenariat se perdent. |
| Filiation | Le champ `FAMC` d’un enfant peut préciser la filiation avec `PEDI` (naissance, adoption, accueil ou filiation inconnue). Par défaut, Heritage retient la naissance. | Les autres types de filiation sont indiqués explicitement. Vérifiez comment le logiciel de destination interprète les liens. |
| Événements | Le texte de la date, le lieu, la description, les notes et les citations de l’événement restent ensemble. Heritage peut déduire une date approximative du texte pour le tri. | Heritage reprend le texte de la date. La description figure dans `TYPE` ou dans la valeur de `OCCU` ou `EDUC`. Voir les [types d’événements](#types-dévénements). |
| Sources | Heritage lit le titre, l’auteur, la publication, le nom du dépôt d’archives et les notes. Un titre manquant devient « Untitled source ». Une description intégrée à la citation crée une nouvelle source. | Chaque source a sa propre fiche. Les dépôts portant le même nom partagent une fiche qui ne contient que ce nom. |
| Citations d’événements | Une référence peut préciser une page ou un autre repère (`PAGE`) et une cote de fiabilité (`QUAY`) de 0 à 3. Les références identiques à la même source et à la même page pour un événement sont regroupées. | Chaque citation renvoie à sa source. Une cote de zéro reste à zéro. Une cote absente reste absente. |
| Notes | Heritage regroupe les notes de chaque personne, famille, événement ou source sur la fiche correspondante. Une note partagée donne lieu à des copies distinctes. | `CONC` et `CONT` indiquent les prolongements de ligne et les sauts de ligne. Les liens entre les copies d’une note partagée se perdent. |

### Types d’événements

- **Événements individuels** — Des balises spécifiques existent pour la naissance, le baptême, le décès, l’inhumation, la crémation, la profession, la résidence, les études, l’émigration, l’immigration et la naturalisation.
- **Événements familiaux** — Des balises spécifiques existent pour le mariage, la publication des bans, les fiançailles, le divorce et l’annulation du mariage.
- **Autre** — Cette catégorie comprend les événements génériques `EVEN`. Les balises individuelles `CHR`, `ADOP`, `BARM`, `BASM`, `BLES`, `CHRA`, `CONF`, `FCOM`, `ORDN`, `CENS`, `PROB`, `WILL`, `GRAD` et `RETI` ainsi que les balises familiales `CENS`, `DIVF`, `MARC`, `MARL`, `MARS` et `RESI` deviennent des événements nommés. Un recensement, par exemple, est exporté sous `EVEN` avec une description. Sa balise d’origine change. Un événement d’adoption ne suffit pas à établir la filiation de l’enfant.

## Limites

Le transfert exclut les médias joints, le texte enregistré par reconnaissance optique de caractères (OCR), les coordonnées du profil, les sources liées directement à une personne ou à un nom, les transcriptions des citations, les cotes d’archives et les champs propres à d’autres logiciels que Heritage ne prend pas en charge. Les notes peuvent néanmoins contenir des coordonnées. Les comptes, les autorisations, les favoris, les tâches et les révisions restent en dehors du fichier GEDCOM.

### En cas d’échec de l’importation

Si Heritage indique un numéro de ligne, examinez cette ligne et l’enregistrement dont elle dépend dans un éditeur de texte local. Corrigez une copie ou relancez l’exportation depuis le logiciel d’origine. Ne joignez aucune donnée personnelle à un signalement de bogue.

| Point à vérifier | Exemples |
| --- | --- |
| Importation inaccessible | Connectez-vous avec un compte administrateur. Ouvrez un nouvel arbre vide. Conservez l’arbre existant intact. |
| Fichier trop volumineux | Vérifiez que le fichier décompressé ne dépasse pas 25 Mio. Si un fichier plus petit échoue également, demandez à la personne qui gère le serveur de vérifier la taille maximale autorisée par le proxy inverse. |
| Structure du fichier | Utilisez l’encodage UTF-8 et incluez au moins une personne. Un fichier qui commence par `0 HEAD` doit se terminer par `0 TRLR`. Recherchez les sauts de niveau, les identifiants manquants ou en double et les références de sources invalides. |
| Personnes | Utilisez un seul champ `SEX` au maximum par personne. Une valeur non prise en charge bloque l’importation. Heritage ne peut pas enregistrer les événements niés `BIRT N`, `DEAT N` et `MARR N` comme des faits. |
| Liens familiaux | Recherchez les membres en double, les familles de plus de deux partenaires, les liens contradictoires entre les fiches individuelles et familiales, les filiations non prises en charge ou une personne inscrite parmi ses propres ancêtres. Un ancêtre peut figurer à juste titre dans plusieurs branches. |
| Citations | Une citation d’événement exige une référence valide ou une description non vide. Les champs de page ou de fiabilité répétés, les cotes invalides et les cotes contradictoires pour le même événement, la même source et la même page bloquent l’importation. |

## Choisir le bon fichier

| Objectif | Où aller | Résultat |
| --- | --- | --- |
| Transférer un arbre | Administrateur · **Menu de l’arbre**, puis **Exporter en GEDCOM (.ged)** | Données prises en charge pour un arbre |
| Imprimer une fiche avec ses citations | Tout lecteur · **Profil**, puis **Options** | Profil individuel ou fiche de famille pour une famille liée |
| Enregistrer une transcription | Tout lecteur · ouvrir une image de la galerie, choisir **Lire le texte (OCR)**, puis **Télécharger .txt** | Texte affiché dans le panneau |
| Analyser une sélection | Éditeur ou administrateur · **Recherche**, puis **Tâches**, ou **Menu de l’arbre**, puis **Chronologie** | Résultats filtrés au format CSV |
| Examiner les résultats d’une vérification | Éditeur ou administrateur · **Menu de l’arbre**, puis **Vérifier l’arbre** et **Télécharger la sélection** | Fichier texte avec les noms et les identifiants des fiches |
| Conserver des recherches privées | Éditeur ou administrateur · **Recherche**, puis **Journal privé**, **Fichiers** et **Télécharger** | Fichier JSON à rouvrir pour cet arbre. Enregistrez-le avant de quitter ou d’actualiser la page. |
| Restaurer l’installation | Administrateur · **Compte**, puis **Sauvegardes** et **Créer une sauvegarde**, puis `./heritage collect` sur le serveur | [Archive du site](hosting.fr.md#sauvegarder-et-tester-une-restauration) contenant les comptes, les droits d’accès, la base de données, les médias référencés et le code source de l’application. Conservez les fichiers de recherche privés séparément. |

## Vérifications pour les développeurs

Depuis le répertoire de l’API compilée, exécutez `node --test /absolute/path/to/tests/gedcom.test.cjs`. Les vérifications courantes utilisent des fiches fictives en mémoire.

Définissez `GEDCOM_TEST_DOCKER=1` pour lancer un test distinct avec PostgreSQL. L’image PostgreSQL 18.7 prévue par le test doit déjà être disponible dans votre environnement Docker local. Le test applique les migrations à une base temporaire accessible uniquement sur l’interface de bouclage, vérifie les importations simultanées et l’annulation des transactions, puis supprime son propre conteneur. Il n’utilise pas la connexion à la base de données de l’application. Ajoutez `GEDCOM_TEST_LARGE=1` pour inclure l’exemple de 13 419 personnes et comparer chaque citation après une nouvelle importation.
