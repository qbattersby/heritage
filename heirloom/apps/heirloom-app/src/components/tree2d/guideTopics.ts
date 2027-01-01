/* Heritage Family, 2026-12-28. AGPL-3.0-only. */
import type { ComponentProps } from 'react';
import type { Icon } from '../Header';
import type { TreeAccess } from './TreeIdentity';

type Topic = {
  icon: ComponentProps<typeof Icon>['name'];
  title: string;
  terms: string;
  steps: string[];
  showLayouts?: boolean;
  tip?: string;
  caution?: string;
};

export type Chapter = { heading: string; topics: Topic[] };

// Keep the exact button labels in the text people search, including in French.
// Only the author's **emphasis** is formatted. No HTML comes from the search field.
export function guideTopics(fr: boolean, access: TreeAccess): Chapter[] {
  const admin = access === 'ADMIN';
  const explore: Topic[] = [
    {
      icon: 'search',
      title: fr ? 'Trouver une personne et revenir' : 'Find someone and get back',
      terms: fr ? 'loupe recherche retrouver noms homonymes revenir accueil moi' : 'search namesakes duplicate names return home go back recent',
      steps: fr ? [
        'Ouvrez **Rechercher** et tapez un nom, une année de naissance ou les deux. Comparez les proches si plusieurs noms se ressemblent.',
        'Choisissez un résultat pour le retrouver dans l’arbre. Dans Famille ou Arbre, sélectionnez un proche pour le voir en aperçu. **Centrer** en fait votre point de départ.',
        'Choisissez **Profil** ou touchez de nouveau la fiche sélectionnée dans Famille ou Arbre. **Retour à l’arbre** retrouve votre branche. **Effacer la sélection** retire la surbrillance.',
      ] : [
        'Open **Find person** and enter a name, a birth year or both. Compare relatives to tell people with the same name apart.',
        'Pick a result to visit that person. In Family or Tree, select a relative to preview them. **Center** makes them the starting person.',
        'Choose **Profile** or tap the selected card again in Family or Tree. **Back to tree** returns to the same branch. **Clear selection** removes the highlight.',
      ],
      tip: fr ? '**Retour** retrouve la personne précédente. ' + (admin ? '**Moi** recentre l’arbre sur votre fiche. ' : '') +
        'Le logo Heritage ouvre la liste des arbres. Votre photo ou l’icône de profil en haut à droite donne accès à **Compte**, **Apparence** et **Déconnexion**.' :
        '**Back** revisits the previous person. ' + (admin ? '**Me** centers the tree on your linked person. ' : '') +
        'The Heritage logo opens the tree list. Select your picture or the person icon at the top right for **Account**, **Appearance** and **Sign out**.',
    },
    {
      icon: 'tree',
      showLayouts: true,
      title: fr ? 'Choisir une vue et zoomer' : 'Switch views and zoom',
      terms: fr ? 'branches agrandir réduire proches déplacement parents vue écran niveaux générations' : 'move pan expand collapse scroll branches parents generations layout full screen',
      steps: fr ? [
        'Faites défiler **Famille** pour voir chaque groupe. Dans **Arbre**, faites glisser un espace vide pour suivre une branche.',
        'Dans **Lignée** ou **Éventail**, touchez un nom pour le centrer. Une petite case s’agrandit au premier toucher. La **Liste des ancêtres** permet de prévisualiser une personne.',
        'Dans ces graphiques, utilisez la molette, pincez l’écran ou appuyez sur **+** ou **−**. **Ajuster** ou **Tout** rétablit la vue d’ensemble.',
      ] : [
        'Scroll through **Family** to see each group. In **Tree**, drag a blank area to follow a branch.',
        'In **Pedigree** or **Fan**, select a name to center it. Small shapes zoom in first. Use **Ancestor list** to preview someone without changing the starting person.',
        'On the charts, use the wheel, pinch or choose **+** or **−** to zoom. **Fit** brings the whole chart back into view.',
      ],
      tip: fr ? '**Plein écran** donne plus de place. Si les onglets sont masqués, touchez le nom de la vue pour en changer.' :
        '**Full screen** gives the tree more space. If the tabs are hidden, tap the view name to switch views.',
    },
    {
      icon: 'connect',
      title: fr ? 'Vérifier un lien de parenté' : 'Check a family connection',
      terms: fr ? 'cousin cousine lien chemin famille parents conjoint mariage filiation' : 'how related relationship path cousin partner parents marriage relatives',
      steps: fr ? [
        'Sélectionnez un proche. Ouvrez le **Menu de l’arbre** en touchant le nom de l’arbre ou les trois points en plein écran. Choisissez **Lien de parenté**.',
        'Choisissez l’autre personne. Suivez les liens familiaux pour vérifier chaque étape. Pour remplacer une personne, choisissez **Changer** sous son portrait.',
        'Consultez les dates et les sources dans chaque **Profil**. Si un lien manque dans l’arbre, le chemin peut être interrompu.',
      ] : [
        'Select a relative. Open the **Tree menu** by choosing the tree name or the three dots in full screen. Choose **Show connection**.',
        'Choose the other person. Open each family link to check the path. Choose **Change** under either portrait to replace one person.',
        'Check dates and sources in each **Profile**. A missing link in the tree can leave a gap in the path.',
      ],
    },
    {
      icon: 'guide',
      title: fr ? 'Lire une fiche et voir les photos' : 'Read a profile and view photos',
      terms: fr ? 'sources citations référence note preuves portrait document image galerie naissance décès' : 'sources citation evidence proof notes documents portrait picture gallery birth death',
      steps: fr ? [
        'Dans **Profil**, trouvez un événement. Lisez le titre de la source et la page indiquée. Si une mention comme **Notes** figure sous le titre, sélectionnez le titre pour en savoir plus.',
        'Choisissez **Afficher plus** pour lire une longue note. Ouvrez le portrait ou une photo dans **Médias**.',
        'Pincez l’écran, utilisez la molette ou appuyez sur **+**. Faites glisser la photo agrandie. **Ajuster** rétablit la photo entière. **Retour** vous ramène au même endroit dans la fiche.',
      ] : [
        'Open **Profile** and find a life event. Read the source title and page. If you see a label such as **Notes** below the title, select the title to see the details.',
        'Use **Show more** to read a long note. Open a portrait or a photo under **Media**.',
        'Pinch, use the wheel or choose **+** to zoom. Drag the enlarged photo. **Fit** shows the whole image again. **Back** returns to the same spot in the profile.',
      ],
      tip: fr ? 'Certaines sources n’indiquent qu’un titre et une page. Cette référence permet de retrouver le document original.' :
        'Some citations give only a title and page. Use that reference to look up the original record.',
    },
    {
      icon: 'sources',
      title: fr ? 'Retrouver les événements qui citent une source' : 'See which events cite a source',
      terms: fr ? 'citation référence page registre dépôt' : 'citations source usage page archive register',
      steps: fr ? [
        'Ouvrez le **Menu de l’arbre**, puis **Sources**. Recherchez le titre du registre.',
        'Sélectionnez le nombre de citations. Choisissez une ligne pour vérifier la personne ou la famille, l’événement et la page indiquée.',
      ] : [
        'Open **Tree menu**, then **Sources**. Search for the title of the register.',
        'Select the citation count. Choose a row to check the person or family, the event and the recorded page.',
      ],
      tip: fr ? 'Le nombre de citations mesure l’utilisation de la source. Vérifiez le document original pour juger de sa fiabilité.' :
        'The count shows how often the source is cited. Check the original record to judge its reliability.',
    },
    {
      icon: 'guide',
      title: fr ? 'Transcrire une image imprimée' : 'Read printed text in a photo',
      terms: fr ? 'OCR reconnaissance transcription numérisation document télécharger' : 'OCR transcription scan document download',
      steps: fr ? [
        'Dans **Profil**, ouvrez une image sous **Médias**. Choisissez **Lire le texte (OCR)**.',
        'Choisissez la langue du document, anglais ou français, puis **Lire l’image**. Vérifiez les noms et les dates sur l’original.',
        'Corrigez la transcription. Choisissez **Copier** ou **Télécharger .txt** avant de fermer.',
        ...(access === 'VIEWER' ? [] : ['Pour communiquer la correction aux éditeurs de cet arbre, choisissez **Enregistrer et partager**.']),
      ] : [
        'Open a photo under **Media** on a **Profile**. Choose **Read text (OCR)**.',
        'Choose English or French to match the document, then **Read image**. Check names and dates against the original.',
        'Correct the transcription. Choose **Copy** or **Download .txt** before closing.',
        ...(access === 'VIEWER' ? [] : ['Choose **Save and share** to share the corrected text with this tree’s editors.']),
      ],
      tip: fr ? 'La lecture se fait sur cet appareil. Elle ne crée ni événement ni citation.' :
        'Reading happens on this device. It creates no events or citations.',
    },
    {
      icon: 'more',
      title: fr ? 'Copier ou imprimer une fiche' : 'Copy or print a record',
      terms: fr ? 'rapport PDF citations famille groupe' : 'reports PDF sheet citations family group',
      steps: fr ? [
        'Dans **Profil**, choisissez **Options** pour ouvrir **Copier et imprimer**.',
        'Choisissez **Copier les détails de la personne** ou **Imprimer la fiche individuelle**. Si la personne est liée à une famille, vous pouvez aussi choisir **Imprimer la fiche familiale**.',
        'Pour imprimer, vérifiez les personnes et les citations dans l’aperçu, puis choisissez **Imprimer**.',
      ] : [
        'On a **Profile**, choose **More** to open **Copy and print**.',
        'Choose **Copy person details** or **Print individual profile**. If the person has a family link, you can also choose **Print family group sheet**.',
        'To print, check the names and citations in the preview, then choose **Print**.',
      ],
      caution: fr ? 'La fiche peut nommer des personnes en vie. Vérifiez le contenu avant de la transmettre.' :
        'A report can name living people. Check the contents before sharing it.',
    },
    {
      icon: 'expand',
      title: fr ? 'Se déplacer au clavier' : 'Navigate with the keyboard',
      terms: fr ? 'raccourcis touches clavier flèches tabulation' : 'shortcuts keys keyboard accessibility arrows tab',
      steps: fr ? [
        'Utilisez **Tab** pour atteindre un bouton ou un graphique. Dans **Arbre**, les flèches déplacent le graphique. **Début** ramène la personne au centre.',
        'Dans **Lignée** ou **Éventail**, les flèches changent de case. Appuyez sur **Entrée** pour centrer la personne ou sur **Espace** pour un aperçu.',
        'Sur le graphique, **+** et **−** changent le zoom. **0** rétablit la vue d’ensemble. **Échap** ferme le panneau actif.',
      ] : [
        'Use **Tab** to reach a control or chart. In **Tree**, the arrow keys pan the chart and **Home** brings the current person back into view.',
        'In **Pedigree** and **Fan**, use the arrow keys to move between ancestors. Press **Enter** to center someone. Press **Space** or Shift-click for a preview.',
        'On the chart, **+** and **−** change the zoom. Press **0** to fit the chart. **Escape** closes the active panel.',
      ],
    },
  ];
  const chapters = [{ heading: fr ? 'Explorer l’arbre' : 'Explore the tree', topics: explore }];
  if (access === 'VIEWER') return chapters;
  chapters.push({
    heading: fr ? 'Vérifier les faits' : 'Check the evidence',
    topics: [
      {
        icon: 'hint',
        title: fr ? 'Vérifier un indice avant de citer une source' : 'Review a hint before citing a source',
        terms: fr ? 'indices feuille sources événements garder écarter' : 'hints leaf suggest match evidence save dismiss citation',
        steps: fr ? [
          'Choisissez **Indices** (la feuille) pour tout l’arbre ou **Ses indices** sur une fiche. Un indice rapproche un événement sans citation et une ligne de vos sources contenant le nom complet, l’année et la localité.',
          'Comparez la fiche et le texte original. Vérifiez la personne, surtout en cas d’homonymie. **Voir l’événement** ouvre la fiche sans la modifier.',
          'Si le document confirme le fait, choisissez **Examiner la citation**. Indiquez la page si vous la connaissez et choisissez **Ajouter la citation**. Vérifiez le résultat dans la fiche.',
        ] : [
          'Choose **Hints** (the leaf) for the tree or **Person hints** on a profile. A hint pairs an uncited event with a line in your sources that contains the full name, year and locality.',
          'Compare the person and the original wording. Check the birth year when names repeat. **View event** opens the record without changing it.',
          'If the document supports the event, choose **Review citation**. Enter a page if you know it and choose **Add citation**. Check the result on the event.',
        ],
        tip: fr ? 'Sur un petit écran ou en plein écran, **Indices** se trouve aussi dans le **Menu de l’arbre**. Aucune recherche externe. **Garder pour plus tard** et **Écarter** ne durent que le temps de cette visite.' :
          'On a small screen or in full screen, **Hints** is also in the **Tree menu**. **Save for later** and **Dismiss** last for this visit. Hints only use this tree’s sources.',
      },
      {
        icon: 'places',
        title: fr ? 'Explorer les lieux' : 'Explore places',
        terms: fr ? 'carte emplacement localiser ville région événement adresse contact Google Maps Street View' : 'map locations towns cities events filter unplaced address contact Google Maps Street View',
        steps: fr ? [
          'Dans **Lieux**, la carte utilise les lieux des événements. Les adresses sous **Contact** restent dans la fiche.',
          'Pour limiter la carte aux profils historiques, ouvrez **Filtres**, décochez **Inclure les personnes possiblement en vie** et choisissez **Appliquer**.',
          'Dans **Localités**, cherchez une ville ou son comté. Les variantes confirmées se retrouvent ensemble. Chaque événement conserve le nom inscrit dans la fiche.',
          'Consultez **Non situés** si un lieu manque. Essayez **Régions** pour élargir la recherche. Ouvrez un événement pour vérifier la source.',
          ...(admin ? ['Sélectionnez un lieu ou une adresse sous **Contact**. Vérifiez le texte. Seul **Ouvrir dans Google Maps** l’envoie à Google dans un nouvel onglet. Vous y trouverez Street View si des images existent.'] : []),
        ] : [
          '**Places** maps event locations. Addresses under **Contact** stay on the profile.',
          'To limit the map to historical profiles, open **Filters**, clear **Include people who may be living** and choose **Apply filters**.',
          'In **Localities**, search for a town or county. Open the town to see matching spellings together. Each event keeps the wording in its record.',
          'Missing a place? Check **Unplaced** or use **Regions** for a wider view. Pins are approximate. Choose **Open event** to check the source.',
          ...(admin ? ['Select a place or the address under **Contact**. Check the wording. Only **Open in Google Maps** sends that text to Google in a new tab. Look there for Street View where available.'] : []),
        ],
      },
      {
        icon: 'search',
        title: fr ? 'Repérer les événements sans source' : 'Find events missing a citation',
        terms: fr ? 'filtres date manquante autre nom recherche preuve sources lacunes' : 'search gaps advanced filters missing dates aliases evidence uncited events',
        steps: fr ? [
          'Ouvrez **Rechercher**, puis **Autres noms, lieux et filtres**.',
          'Dans le filtre des personnes, choisissez **Événement sans citation**. Ajoutez un nom ou un lieu pour préciser la recherche.',
          'Ouvrez le **Profil** d’une personne et lisez ses **Événements de vie**. Vérifiez le document original avant de citer une source.',
        ] : [
          'Open **Find person**, then **Other names, places & filters**.',
          'Set the person filter to **Uncited life event**. Add a name or place to narrow the results.',
          'Choose a person, open **Profile** and read their **Life events**. Check the original record before attaching a citation.',
        ],
      },
    ],
  }, {
    heading: fr ? 'Organiser ses recherches' : 'Organize research',
    topics: [
      {
        icon: 'bookmark',
        title: fr ? 'Retrouver une fiche ou un anniversaire' : 'Find a bookmark, recent change or anniversary',
        terms: fr ? 'signets calendrier mariage modifications récentes' : 'bookmarks calendar birthday wedding recent changes',
        steps: fr ? [
          'Choisissez une personne, puis ouvrez **Menu de l’arbre** et **Signets et dates**.',
          'Sous **Signets**, choisissez un profil, une famille ou un événement, puis **Ajouter**. Vous seul voyez vos signets.',
          '**Modifications** montre les 50 dernières fiches modifiées au maximum. **Calendrier** regroupe les naissances et les mariages dont la date est complète.',
        ] : [
          'Choose a person, then open **Tree menu** and **Bookmarks & dates**.',
          'Under **Bookmarks**, select a profile, family or event, then **Add bookmark**. Only you can see your bookmarks.',
          '**Recent changes** lists up to 50 recently edited profiles. **Calendar** shows births and weddings with a complete date.',
        ],
      },
      {
        icon: 'timeline',
        title: fr ? 'Suivre une branche dans le temps' : 'Follow a branch through time',
        terms: fr ? 'chronologie période années ancêtres descendants exporter CSV' : 'timeline dates period years ancestors descendants export CSV',
        steps: fr ? [
          'Sélectionnez une personne. Ouvrez **Menu de l’arbre**, puis **Chronologie**.',
          'Choisissez une branche et une période. Filtrez les événements sans citation ou cherchez un lieu.',
          'Ouvrez un événement pour le vérifier. Revenez à la liste et choisissez **CSV** pour télécharger tous les résultats filtrés.',
        ] : [
          'Select a person. Open **Tree menu**, then **Timeline**.',
          'Choose a branch and a period. Filter for uncited events or search for a place.',
          'Open an event to check it. Return to the list and choose **CSV** to download all matching results.',
        ],
      },
      {
        icon: 'guide',
        title: fr ? 'Tenir un journal privé' : 'Keep a private research log',
        terms: fr ? 'archives répertoire pistes fichier JSON notes privées importer' : 'archives directory suggestions file JSON private notes import',
        caution: fr ? 'Seul le **Journal privé** reste dans cet onglet. Les éditeurs et administrateurs peuvent lire les entrées de **Recherches**. Téléchargez-le avant de recharger la page ou de quitter l’arbre.' :
          'Only **Private log** stays in this tab. Editors and administrators can read **Search log** entries. Download it before reloading or leaving the tree.',
        steps: fr ? [
          'Dans **Profil**, ouvrez **Recherche**. Sous **Pistes** ou **Répertoire**, choisissez un état pour une collection, par exemple **Consulté**.',
          'Notez les pages et les variantes vérifiées. Sous **Journal privé**, choisissez **Tout l’arbre** pour chercher dans toutes vos notes.',
          'Dans **Fichiers**, choisissez **Télécharger**. Conservez le fichier en lieu sûr. Utilisez **Ouvrir un fichier** dans le même arbre pour reprendre la recherche.',
        ] : [
          'On a **Profile**, open **Research**. Under **Suggestions** or **Directory**, choose a status such as **Checked** on a collection.',
          'Note the pages and spellings you checked. In **Private log**, choose **Whole tree** to search across your notes.',
          'Under **Files**, choose **Download research**. Store the file privately. Use **Open file** in the same tree to resume.',
        ],
      },
      {
        icon: 'check',
        title: fr ? 'Partager une tâche de recherche' : 'Share a research task',
        terms: fr ? 'tâches échéance résultat sans succès contradiction responsable CSV' : 'tasks due date overdue assignment negative search conflict outcome CSV',
        caution: fr ? 'Les éditeurs et administrateurs de cet arbre peuvent lire et modifier les tâches, y compris les notes partagées.' :
          'This tree’s editors and administrators can read and edit tasks, including shared notes.',
        steps: fr ? [
          'Dans **Recherche**, choisissez **Tâches**, puis **Nouvelle tâche**. Posez une question et choisissez l’événement si vous le connaissez.',
          'Indiquez la collection et la page. Pour vous en charger, choisissez **Moi** sous **Responsable**. L’échéance est facultative.',
          'Si la recherche est terminée sans succès, choisissez **Terminée** et **Aucun acte trouvé**. Notez les années vérifiées, puis choisissez **Enregistrer la tâche**.',
          'Dans la liste, choisissez **En retard** sous **État** pour retrouver les tâches dont l’échéance est dépassée.',
        ] : [
          'In **Research**, choose **Tasks**, then **New task**. Ask a question and link the event if known.',
          'Enter the collection and page. To take the task, choose **Me** under **Assigned to**. A due date is optional.',
          'If you finished a search without a match, choose **Done** and **No record found**. Note the years checked, then choose **Save task**.',
          'In the list, choose **Overdue** under **Status** to find unfinished tasks past their due date.',
        ],
      },
      {
        icon: 'check',
        title: fr ? 'Vérifier l’arbre et comparer deux fiches' : 'Check the tree and compare records',
        terms: fr ? 'doublons homonymes fusion anomalies dates citations' : 'review tree checks duplicate namesakes merge conflicts missing citations',
        steps: fr ? [
          'Dans le **Menu de l’arbre**, ouvrez **Vérifier l’arbre**. Sélectionnez **Même nom et année de naissance**.',
          'Choisissez **Comparer**. Vérifiez les dates, les lieux, les proches et les citations avant de conclure.',
          'Choisissez **Retour aux résultats**. Si des événements n’ont aucune citation, choisissez **Voir les événements sans citation**.',
          '**Télécharger la sélection** enregistre les résultats filtrés avec les noms et les identifiants. Gardez ce fichier privé.',
        ] : [
          'Open **Tree menu**, then **Review tree**. Select **Same name and birth year**.',
          'Choose **Compare**. Check dates, places, relatives and citations before deciding whether the records describe one person.',
          'Choose **Back to findings**. If any events lack a citation, choose **Show missing citations**.',
          '**Download results** saves the filtered findings with names and record IDs. Keep the file private.',
        ],
        tip: fr ? 'Les 17 vérifications signalent des pistes. Elles ne corrigent et ne fusionnent aucune fiche.' :
          'The 17 checks flag possible problems. They never change or merge records.',
      },
      {
        icon: 'revisions',
        title: fr ? 'Annuler une correction' : 'Undo a correction',
        terms: fr ? 'historique révisions restaurer avant après' : 'revisions history changes restore before after',
        steps: fr ? [
          'Dans **Profil**, choisissez **Historique**. Comparez les valeurs **Avant** et **Après** de la fiche ou de l’événement personnel.',
          'Pour la dernière correction admissible, choisissez **Annuler cette modification**, puis **Rétablir**. Le rétablissement crée une révision.',
        ] : [
          'Open **Profile**, then **Revisions**. Compare **Before** and **After** for the profile or personal event.',
          'For the latest eligible change, choose **Undo correction**, then **Restore previous values**. Restoring creates a new revision.',
        ],
        caution: fr ? 'L’historique ne rétablit ni les liens familiaux, ni les citations, ni les fiches supprimées.' :
          'Revisions cannot restore family links, citation changes or deleted records.',
      },
    ],
  }, {
    heading: fr ? 'Compléter l’arbre' : 'Add and edit',
    topics: [
      {
        icon: 'family',
        title: fr ? 'Ajouter un proche' : 'Add a relative',
        terms: fr ? 'mère père enfant frère sœur mariage conjoint choix de famille adoption famille d’accueil doublon' : 'mother father son daughter parents child partner spouse sibling marriage family group adoption foster duplicate',
        caution: fr ? 'Recherchez d’abord la personne pour éviter un doublon. Vérifiez les parents et les autres enfants avant de confirmer.' :
          'Search first to avoid duplicates. Check the parents and other children before saving.',
        steps: fr ? [
          'Pour ajouter une fille, ouvrez le **Profil** d’un parent et choisissez **Modifier**.',
          'Dans **Proches rapides**, choisissez **Enfant**. Si plusieurs familles sont proposées, choisissez la bonne **Famille**.',
          'Choisissez **Personne existante** ou **Nouvelle personne**. Pour une nouvelle fiche, sélectionnez **Fille** et saisissez son nom.',
          'Choisissez la **Filiation**, vérifiez les noms et choisissez **Enregistrer le lien**.',
        ] : [
          'To add a daughter, open a parent’s **Profile** and choose **Edit**.',
          'Under **Quick relatives**, choose **Child**. When several families are listed, choose the right **Family group**.',
          'Choose **Existing person** or **New person**. For a new record, select **Daughter** and enter her name.',
          'Choose the **Relationship**, check the names and select **Save relationship**.',
        ],
        tip: admin ? (fr ? 'Pour corriger le lien d’un seul enfant, ouvrez sa fiche. Retirer un parent dans la fiche de la famille touche tous les enfants.' :
          'To correct one child’s link, edit their profile. Removing a parent in the family record affects every child.') : undefined,
      },
      {
        icon: 'connect',
        title: fr ? 'Relier un parent déjà dans l’arbre' : 'Link a parent already in the tree',
        terms: fr ? 'mère père parent doublon enfant relier rattacher' : 'connect existing mother father child duplicate family',
        steps: fr ? [
          'Dans le **Profil** de l’enfant, choisissez **Modifier**.',
          'Sous **Parents**, choisissez **Ajouter une personne existante…** si une place est libre.',
          'Sélectionnez sa fiche, puis **+** pour vérifier la famille. Choisissez la filiation si nécessaire et **Enregistrer le lien**.',
        ] : [
          'Open the child’s **Profile** and choose **Edit**.',
          'Under **Parents**, choose **Add an existing person…** if there’s a free slot.',
          'Select their record and press **+** to review the family. Choose a relationship if asked, then **Save relationship**.',
        ],
      },
      {
        icon: 'tree',
        title: fr ? 'Commencer une branche distincte' : 'Start a separate branch',
        terms: fr ? 'personne isolée arbre vide commencer première fiche' : 'new unlinked unrelated empty first person start',
        steps: fr ? [
          'Sélectionnez le nom de l’arbre pour ouvrir le **Menu de l’arbre**, puis **Ajouter une personne**. Dans un arbre vide, cette commande figure aussi au centre de l’écran.',
          'Vérifiez le nom et le sexe, puis choisissez **Créer**. La nouvelle fiche n’a encore aucun lien familial.',
        ] : [
          'Select the tree name to open the **Tree menu**, then choose **Add a person**. In an empty tree you can also use the button in the centre of the screen.',
          'Check the name and sex, then choose **Create**. This person starts without any family links.',
        ],
      },
      {
        icon: 'family',
        title: fr ? 'Modifier une fiche ou ajouter une photo' : 'Edit a profile or add a photo',
        terms: fr ? 'modifier corriger fichier portrait médias enregistrer échec erreur sauvegarde' : 'change name fix media image portrait upload save failed error retry',
        steps: fr ? [
          'Dans **Profil**, choisissez **Modifier**. Sélectionnez la photo du haut pour changer le portrait ou utilisez **Médias** pour joindre un document.',
          'Les champs de texte s’enregistrent automatiquement. Attendez **Modifications enregistrées**.',
          'En cas d’échec, gardez l’onglet ouvert et choisissez **Réessayer**.',
        ] : [
          'In **Profile**, choose **Edit**. Select the picture at the top to change the portrait or use **Media** to attach a document.',
          'Text fields save automatically. Wait for **Changes saved**.',
          'If the save fails, keep the tab open and choose **Retry save**.',
        ],
      },
      {
        icon: 'guide',
        title: fr ? 'Ajouter un événement et citer sa source' : 'Add an event and cite its source',
        terms: fr ? 'référence citation document acte preuve naissance décès date' : 'reference citations evidence record date birth death',
        steps: fr ? [
          'Pour une nouvelle source, ouvrez le **Menu de l’arbre** sous le nom de l’arbre, puis **Sources**. Choisissez **Ajouter une source**, indiquez le titre et choisissez **Enregistrer**.',
          'Dans **Profil**, choisissez **Modifier**, puis **Ajouter un événement** sous **Événements de vie**. Indiquez le type, la date et le lieu connus, puis choisissez **Enregistrer**.',
          'Sous l’événement enregistré, choisissez **Citer une source** et sélectionnez la source.',
          'Si vous connaissez la référence et la fiabilité, remplissez **Page ou référence** et **Fiabilité de la source**. Choisissez **Ajouter la citation** pour enregistrer le lien.',
        ] : [
          'For a new source, open the **Tree menu** under the tree name and choose **Sources**. Choose **Add a source**, enter the title and choose **Save**.',
          'Open **Profile**, choose **Edit** and select **Add an event** under **Life events**. Enter the type, date and place you know, then choose **Save**.',
          'Under the saved event, choose **Cite a source** and select the source.',
          'Enter **Page or locator** and choose **Source reliability** if known. Choose **Add citation** to save the link.',
        ],
      },
      ...(admin ? [{
        icon: 'tree',
        title: fr ? 'Gérer les arbres et les accès' : 'Manage trees and access',
        terms: fr ? 'inviter invités autorisations renommer partage nouvel arbre' : 'invite guests permissions rename sharing new tree',
        steps: fr ? [
          'Dans la liste des arbres, **Modifier l’arbre** permet de changer le nom et l’icône. **Nouvel arbre** crée un arbre distinct.',
          'Dans le menu de l’arbre, sélectionnez **Membres**. Invitez un lecteur ou un éditeur, ou retirez un accès.',
          'Ouvrez **Personnes et accès** pour gérer les comptes et les rôles dans l’ensemble des arbres.',
        ] : [
          'On the tree list, choose **Edit tree** to change a name or icon. **New tree** creates a separate tree.',
          'Open the tree menu and choose **Members** to invite a Viewer or Editor or remove access to this tree.',
          'Open **People & access** to manage accounts and roles across trees.',
        ],
        caution: fr ? 'Les lecteurs peuvent voir les coordonnées et les personnes en vie, copier des renseignements et imprimer des fiches.' :
          'Viewers can see contact details and living people, copy information and print records.',
      } satisfies Topic, {
        icon: 'download',
        title: fr ? 'Importer ou exporter un arbre' : 'Import or export a tree',
        terms: fr ? 'GEDCOM fichier transfert' : 'GEDCOM file transfer',
        steps: fr ? [
          'Créez un arbre vide. Dans le **Menu de l’arbre**, choisissez **Importer un fichier GEDCOM**. Utilisez un fichier GEDCOM 5.5.1 en UTF-8 de 25 Mio maximum.',
          'Comparez les dates, les liens familiaux et les citations au fichier original. **Exporter en GEDCOM (.ged)** télécharge les données prises en charge, y compris les notes des fiches.',
        ] : [
          'Create an empty tree. In **Tree menu**, choose **Import a GEDCOM file**. Use a UTF-8 GEDCOM 5.5.1 file up to 25 MiB.',
          'Check dates, family links and citations against the original. **Export GEDCOM (.ged)** downloads supported records, including notes from the records.',
        ],
        tip: fr ? 'Conservez l’original. Les photos et les comptes ne sont pas transférés.' :
          'Keep the original. Photos and accounts do not transfer.',
      } satisfies Topic, {
        icon: 'restore',
        title: fr ? 'Sauvegarder toute l’installation' : 'Back up the whole installation',
        terms: fr ? 'sauvegarde serveur restaurer copie' : 'backup recovery restore server copy',
        steps: fr ? [
          'Dans **Compte**, ouvrez **Sauvegardes**. Choisissez **Créer une sauvegarde** et confirmez votre mot de passe.',
          'Vérifiez la date de la **Dernière sauvegarde réussie**. Sur le serveur, utilisez **./heritage collect** pour en conserver une copie distincte.',
          'Chiffrez cette copie avant de la conserver ailleurs. Testez la restauration dans une installation distincte.',
        ] : [
          'Open **Account** and find **Backups**. Choose **Create backup** and confirm your password.',
          'Check the time under **Last successful backup**. On the host, use **./heritage collect** to keep a separate copy.',
          'Encrypt that copy before storing it elsewhere. Test recovery in a separate installation.',
        ],
        caution: fr ? 'Chaque sauvegarde rapide réussie remplace la précédente sur le serveur.' :
          'Each successful quick backup replaces the previous one on the server.',
      } satisfies Topic] : []),
    ],
  });
  return chapters;
}
