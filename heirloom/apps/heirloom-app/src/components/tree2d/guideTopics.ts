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
        'Choisissez la personne de départ. Suivez le chemin d’une fiche à l’autre et ouvrez les liens familiaux pour vérifier chaque étape.',
        'Consultez les dates et les sources dans chaque **Profil**. Si un lien manque dans l’arbre, le chemin peut être interrompu.',
      ] : [
        'Select a relative. Open the **Tree menu** by choosing the tree name or the three dots in full screen. Choose **Show connection**.',
        'Choose a starting person. Follow the path between the two people and open each family link to check that step.',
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
        ] : [
          'For a new source, open the **Tree menu** under the tree name and choose **Sources**. Choose **Add a source**, enter the title and choose **Save**.',
          'Open **Profile**, choose **Edit** and select **Add an event** under **Life events**. Enter the type, date and place you know, then choose **Save**.',
          'Under the saved event, choose **Cite a source** and select the source.',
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
      } satisfies Topic] : []),
    ],
  });
  return chapters;
}
