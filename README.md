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

## Versions

- **v1** : Accueil, recharges, relevés hebdomadaires, dépenses, import / export JSON, photo.
- **v1.1** : modification des saisies, fenêtres de confirmation et message « C'est fait », tarif borne au kWh entamé, décimales libres, centrage grand écran, pied de page, cadrage de la photo.
- **v1.2** : listes Recharges, Relevés et Dépenses regroupées par mois (sections repliables avec totaux), catégorie de dépense « Financement » comptée à part de l'entretien.
- **v2 (à venir)** : statistiques et graphiques, saisie des tarifs et du véhicule, bilan de revente.
