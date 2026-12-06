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
  const VERSION_SCHEMA = 1;           // à incrémenter si la structure change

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
        revente: null      // { date, prix, km } le jour où tu vends
      },
      recharges: [],       // { id, date, type: 'borne'|'maison', kwh, cout, km, note }
      releves: [],         // { id, date, km, kmSemaine, batterie, autonomie }
      depenses: [],        // { id, date, categorie, description, montant, km }
      tarifs: {
        maison: [],        // { depuis: AAAA-MM-JJ, prix: €/kWh }
        borne: [],         // { depuis: AAAA-MM-JJ, prix: €/kWh, arrondi?: true si chaque kWh entamé est facturé }
        gazole: []         // { mois: AAAA-MM, prix: €/L }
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

  function charger() {
    try {
      const brut = localStorage.getItem(CLE_DONNEES);
      return brut ? completer(JSON.parse(brut)) : donneesVides();
    } catch (e) {
      console.error('Lecture impossible, données vides utilisées', e);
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
    // Donne un id à tout élément qui n'en aurait pas.
    ['recharges', 'releves', 'depenses'].forEach((liste) => {
      (d[liste] || []).forEach((x) => { if (!x.id) x.id = nouvelId(); });
    });
    return completer(d);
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
    charger, sauvegarder, nouvelId, donneesVides,
    exporterTexte, importerTexte,
    chargerPhoto, sauvegarderPhoto, supprimerPhoto, chargerCadrage, sauvegarderCadrage
  };
})();
