/* =====================================================================
   storage.js — la SEULE partie de l'appli qui sait OÙ sont les données.
   ---------------------------------------------------------------------
   Aujourd'hui : dans le navigateur (localStorage).
   Demain (NAS + base de données) : on réécrit uniquement ce fichier,
   en gardant les mêmes fonctions (charger, sauvegarder, ...).
   Les écrans et les calculs (app.js) ne changeront pas.
   ===================================================================== */

const Storage = (() => {
  const CLE_DONNEES = 'suivi-r5:donnees';
  const CLE_PHOTO = 'suivi-r5:photo'; // la photo reste à part : jamais exportée
  const CLE_CADRAGE = 'suivi-r5:cadrage'; // position de la photo, reste aussi sur l'appareil
  const CLE_ILLISIBLE = 'suivi-r5:illisible';    // copie de données qu'on n'a pas su lire (jamais effacée par l'appli)
  const CLE_SAUVEGARDE_V1 = 'suivi-r5:avant-v2'; // copie de sécurité faite une seule fois, avant la migration 1 -> 2
  const VERSION_SCHEMA = 2;           // à incrémenter si la structure change

  // Structure vide : c'est le "plan" de toutes les données de l'appli.
  function donneesVides() {
    return {
      schema: VERSION_SCHEMA,
      vehicule: {
        nom: 'Ma R5',
        dateAchat: '',     // AAAA-MM-JJ
        prixVehicule: 0,   // € TTC
        remise: 0,         // € TTC, déduite
        aides: 0,          // € (bonus, prime), déduites
        carteGrise: 0,     // € , ajoutée
        reprise: 0,        // € , affichée pour information seulement
        kmAchat: 0,
        batterie: null,    // kWh utiles (facultatif, schéma 2)
        revente: null,     // { date, prix, km } le jour où tu vends
        reventeEstimee: null // € : simulation « si je la vendais » (facultatif, ajouté en v2.1, n'entre pas dans le coût)
      },
      recharges: [],       // { id, date, type: 'borne'|'maison', kwh, cout, km, note }
      releves: [],         // { id, date, km, kmSemaine, batterie, autonomie }
      depenses: [],        // { id, date, categorie, description, montant, km }
      tarifs: {
        maison: [],        // { id, depuis: AAAA-MM-JJ, prix: €/kWh }
        borne: [],         // { id, depuis: AAAA-MM-JJ, prix: €/kWh, arrondi?: true si chaque kWh entamé est facturé }
        gazole: []         // { id, mois: AAAA-MM, prix: €/L }
      },
      reglages: {
        consoDiesel: 6.3,  // L/100 km de la voiture thermique de référence
        pertesMaison: 0    // % ajouté aux kWh maison (pertes de recharge)
      },
      dernierExport: null  // date ISO du dernier export JSON
    };
  }

  // Complète un objet incomplet avec les valeurs par défaut (robustesse).
  function completer(d) {
    const vide = donneesVides();
    return {
      ...vide,
      ...d,
      vehicule: { ...vide.vehicule, ...(d.vehicule || {}) },
      tarifs: { ...vide.tarifs, ...(d.tarifs || {}) },
      reglages: { ...vide.reglages, ...(d.reglages || {}) },
      recharges: d.recharges || [],
      releves: d.releves || [],
      depenses: d.depenses || [],
      schema: VERSION_SCHEMA
    };
  }

  // Donne un id à tout élément qui n'en aurait pas (saisies ET tarifs).
  function ajouterIds(d) {
    ['recharges', 'releves', 'depenses'].forEach((liste) => {
      (d[liste] || []).forEach((x) => { if (!x.id) x.id = nouvelId(); });
    });
    ['maison', 'borne', 'gazole'].forEach((liste) => {
      ((d.tarifs || {})[liste] || []).forEach((x) => { if (!x.id) x.id = nouvelId(); });
    });
  }

  // MIGRATION : met à niveau un fichier créé par une version plus ancienne.
  // Schéma 1 -> 2 : les tarifs reçoivent un id (pour pouvoir les modifier), le véhicule un champ « batterie ».
  // v2.1 reste au schéma 2 : « reventeEstimee » est un champ FACULTATIF ajouté par completer(), il ne sert qu’à l’écran « Bilan de revente ».
  // Rien n'est supprimé ni recalculé : on ne fait qu'AJOUTER. Un fichier plus récent que l'appli est refusé.
  function migrer(d) {
    const version = Number(d.schema) || 1;
    if (version > VERSION_SCHEMA) {
      throw new Error('Ce fichier vient d’une version plus récente de l’appli (schéma ' + version + '). Mets l’appli à jour.');
    }
    const complet = completer(d);
    ajouterIds(complet);
    return complet;
  }

  // Lecture au démarrage. Règle d'or : on ne remplace JAMAIS des données illisibles par du vide sans en garder une copie.
  let erreurChargement = null;       // message à montrer à l'utilisateur si la lecture a échoué
  function charger() {
    const brut = localStorage.getItem(CLE_DONNEES);
    if (!brut) return donneesVides();
    try {
      const d = JSON.parse(brut);
      const aMigrer = (Number(d.schema) || 1) < VERSION_SCHEMA;
      // Copie intacte AVANT de migrer (une seule fois). Si elle échoue (stockage plein), on migre quand même en mémoire.
      if (aMigrer && !localStorage.getItem(CLE_SAUVEGARDE_V1)) {
        try { localStorage.setItem(CLE_SAUVEGARDE_V1, brut); } catch (e) { console.warn('Copie de sécurité impossible', e); }
      }
      const migre = migrer(d);
      if (aMigrer) {
        try { localStorage.setItem(CLE_DONNEES, JSON.stringify(migre)); } catch (e) { console.warn('Écriture migrée impossible', e); }
      }
      return migre;
    } catch (e) {
      console.error('Lecture impossible', e);
      // Le fichier d'origine reste intact dans le navigateur ; on en garde une copie à part, puis on démarre à vide.
      try { if (!localStorage.getItem(CLE_ILLISIBLE)) localStorage.setItem(CLE_ILLISIBLE, brut); } catch (e2) { /* stockage plein */ }
      erreurChargement = e.message;
      return donneesVides();
    }
  }

  function sauvegarder(donnees) {
    localStorage.setItem(CLE_DONNEES, JSON.stringify(donnees));
  }

  // Identifiant unique pour chaque élément (utile pour une future base).
  function nouvelId() {
    return (crypto.randomUUID && crypto.randomUUID()) ||
      Date.now().toString(36) + Math.random().toString(36).slice(2);
  }

  // --- Import / export du fichier JSON (sauvegarde iCloud Drive) ---
  function exporterTexte(donnees) {
    return JSON.stringify(donnees, null, 2);
  }

  function importerTexte(texte) {
    const d = JSON.parse(texte); // lève une erreur si le fichier est invalide
    if (typeof d !== 'object' || d === null || !('vehicule' in d)) {
      throw new Error("Ce fichier ne ressemble pas à une sauvegarde Suivi R5.");
    }
    return migrer(d);
  }

  // --- Photo d'accueil : stockée seule, jamais dans l'export ---
  function chargerPhoto() { return localStorage.getItem(CLE_PHOTO); }
  function sauvegarderPhoto(dataUrl) { localStorage.setItem(CLE_PHOTO, dataUrl); }
  function supprimerPhoto() { localStorage.removeItem(CLE_PHOTO); }

  // Cadrage de la photo : { x, y } en % (50/62 = réglage d'origine). null = remise par défaut.
  function chargerCadrage() {
    try { return { x: 50, y: 62, ...JSON.parse(localStorage.getItem(CLE_CADRAGE) || '{}') }; }
    catch (e) { return { x: 50, y: 62 }; }
  }
  function sauvegarderCadrage(c) {
    if (c) localStorage.setItem(CLE_CADRAGE, JSON.stringify(c)); else localStorage.removeItem(CLE_CADRAGE);
  }

  return {
    charger, sauvegarder, nouvelId, donneesVides, erreurLecture: () => erreurChargement,
    exporterTexte, importerTexte,
    chargerPhoto, sauvegarderPhoto, supprimerPhoto, chargerCadrage, sauvegarderCadrage
  };
})();
