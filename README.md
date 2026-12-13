# Suivi R5

Application web personnelle pour suivre les recharges, la consommation et le coût
réel d'une Renault 5 E-Tech sur toute sa durée de détention, et l'économie réalisée
par rapport à une voiture diesel.

## Principes

- **Aucune installation** : 4 fichiers texte, ouverts dans Safari (Mac ou iPhone).
- **Données privées** : elles restent dans le navigateur de chaque appareil. Rien de
  personnel n'est publié ici. Sauvegarde et partage Mac/iPhone par fichier JSON (iCloud Drive).
- **Évolutif** : tout l'accès aux données est isolé dans `storage.js`, pour pouvoir
  passer plus tard à une base de données (NAS) sans toucher au reste.

## Fichiers

| Fichier | Rôle |
| --- | --- |
| `index.html` | Structure des écrans et des formulaires |
| `style.css` | Apparence : couleurs, mise en page Mac / iPhone, mode clair et sombre |
| `app.js` | Logique : calculs, affichage, formulaires, import / export |
| `storage.js` | Stockage des données (aujourd'hui : le navigateur) |
| `assets/accueil-defaut.svg` | Image neutre de l'accueil (la vraie photo se choisit dans Réglages) |
| `assets/apple-touch-icon.png` | Icône de l'appli (illustration d'une R5 de nuit, sans logo), pour l'écran d'accueil de l'iPhone et l'onglet du navigateur |

## Versions

- **v1** : Accueil, recharges, relevés hebdomadaires, dépenses, import / export JSON, photo.
- **v1.1** : modification des saisies, fenêtres de confirmation et message « C'est fait », tarif borne au kWh entamé, décimales libres, centrage grand écran, pied de page, cadrage de la photo.
- **v1.2** : listes Recharges, Relevés et Dépenses regroupées par mois (sections repliables avec totaux), catégorie de dépense « Financement » comptée à part de l'entretien.
- **v2.0** : véhicule, tarifs (maison, borne, gazole) et réglages de calcul modifiables dans Réglages ; carte « Coût total » cliquable avec écran Détail ligne par ligne ; icône de l'appli ; format de données passé au schéma 2 (migration automatique, copie de sécurité faite avant).
- **v2.1** : écran Statistiques (graphiques dessinés sans bibliothèque, gain mensuel diesel contre électrique), bilan de revente (simulation puis vente réelle), Accueil avec le coût total seul (détail au toucher), Réglages : un toucher sur une ligne ouvre une petite fenêtre pour modifier ce seul paramètre.
- **v2.2** : sauvegarde par la feuille de partage de l'iPhone (« Enregistrer dans Fichiers »), restauration vérifiée champ par champ avec comparaison avant remplacement et copie de secours, rappel de sauvegarde sur l'Accueil après 7 jours (réglable), stockage persistant demandé au navigateur ; 3e type de recharge « Route » (coût saisi, prix au kWh affiché), option « kWh entamé » choisie à chaque recharge borne, champ « Lieu ou note » ; Statistiques : total énergie depuis l'achat, tableau « Où je recharge » (kWh, €, €/kWh, part) et surcoût maison moyen par mois ; bouton « + Relevé » dans l'onglet Relevés, tarif gazole à un seul champ mois ; nouvelle icône ; format de données passé au schéma 3 (migration automatique, copie de sécurité faite avant).
- **v2.3** : retours de l'audit UX : accueil recentré sur l'économie (phrase « gagné chaque jour », rappel de sauvegarde compact placé sous les boutons, photo moins haute sur iPhone), message après chaque recharge comparant le plein au diesel (estimation), liste des recharges avec icône colorée par type et notes répétées masquées, type de recharge mémorisé, Statistiques : « Économisé » en premier et unité collée au nombre.
- **v2.4** : bouton « + » permanent (barre d'onglets iPhone, haut de la colonne sur Mac) ; balayage vers la gauche pour supprimer une ligne ; affichage en 3 colonnes sur très grand écran ; prochain jalon et série de relevés sur l'Accueil ; sélection du contenu des champs chiffrés au toucher ; suggestions de lieux ; catégories Assurance, Contrôle technique, Carte grise ; thème des éléments natifs (color-scheme) ; corrections : saisie conservée si le stockage est plein, copie de sécurité d'import non effacée avant la nouvelle.
- **v2.5** : Réglages en liste groupée (carte d'état de la sauvegarde, lignes à icône ouvrant un écran dédié où se trouvent les explications) ; saisie de recharge simplifiée (type en grands boutons, raccourcis Aujourd'hui / Hier / « Même que la dernière », coût estimé et comparaison diesel en direct, champs facultatifs repliés) ; étiquettes de statut sur les lignes (type de recharge, financement) ; 3 dernières recharges sur l'Accueil ; ligne de sauvegarde toujours visible (jaune seulement si en retard) ; bouton « Annuler » dans le message après un ajout, une modification ou une suppression ; avertissement si la catégorie « Carte grise » double celle du véhicule.
- **v2.6** : écran Statistiques allégé (4 blocs au lieu de 9 : économie + gain par mois repliable, 3 chiffres clés, énergie par mois + répartition, détail par lieu replié ; graphique « Km par semaine » retiré) ; échelle typographique unique (6 tailles en variables `--t-xs` à `--t-heros`) ; jaune lisible en mode clair (`--accent-lisible`, aplats `--serie-borne` plus foncés) ; cartes plus sobres (rayon 18 px, carte Coût total sans cadre jaune, carte « héros » légèrement teintée, cartes Mac à hauteur de contenu, bandeau d'Accueil iPhone plus bas) ; balayage de suppression qui n'ouvre plus la modification ; économie non affichée tant qu'aucun prix du gazole n'est saisi ; barre du bas iPhone à 4 onglets avec le « + » au centre exact : l'onglet Entretien est fusionné dans « Historique » (filtres Recharges / Relevés / Dépenses), l'ancien lien #entretien y renvoie.
