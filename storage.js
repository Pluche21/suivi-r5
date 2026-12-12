/* =====================================================================
   storage.js — la SEULE partie de l'appli qui sait OÙ sont les données.
   ---------------------------------------------------------------------
   Aujourd'hui : dans le navigateur (localStorage).
   Demain (NAS + base de données) : on réécrit uniquement ce fichier,
   en gardant les mêmes fonctions (charger, sauvegarder, ...).
   Les écrans et les calculs (app.js) ne changeront pas.

   v2.2 : ce fichier sait aussi VÉRIFIER les données (fonction nettoyer) :
   - à l'import d'une sauvegarde, en mode STRICT : un fichier douteux est refusé avec un message clair,
     et les données actuelles ne sont pas touchées ;
   - au démarrage, en mode TOLÉRANT : une valeur abîmée est corrigée au mieux, rien n'est jeté.
   ===================================================================== */

const Storage = (() => {
  const CLE_DONNEES = 'suivi-r5:donnees';
  const CLE_PHOTO = 'suivi-r5:photo'; // la photo reste à part : jamais exportée
  const CLE_CADRAGE = 'suivi-r5:cadrage'; // position de la photo, reste aussi sur l'appareil
  const CLE_ILLISIBLE = 'suivi-r5:illisible';    // copie de données qu'on n'a pas su lire (jamais effacée par l'appli)
  const CLE_AVANT_REMPLACEMENT = 'suivi-r5:avant-import'; // v2.2 : copie des données juste avant un import (une seule, écrasée à chaque fois)
  const CLE_DERNIER_EXPORT = 'suivi-r5:dernier-export';   // v2.2 : date de la dernière sauvegarde, propre à CET appareil (hors fichier)
  const VERSION_SCHEMA = 3;           // à incrémenter si la structure change
  // Copie de sécurité faite une seule fois avant chaque migration : 'suivi-r5:avant-v2', puis 'suivi-r5:avant-v3'...
  const CLE_AVANT_MIGRATION = 'suivi-r5:avant-v' + VERSION_SCHEMA;

  const TAILLE_MAX_FICHIER = 5 * 1024 * 1024; // 5 Mo : une vraie sauvegarde pèse quelques dizaines de Ko
  const MAX_ELEMENTS = 20000;                  // par liste : de quoi tenir des dizaines d'années
  const TYPES_RECHARGE = ['borne', 'maison', 'route'];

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
      // type : 'borne' (travail), 'maison' ou 'route' (v2.2 : borne publique, autoroute, coût toujours saisi)
      // arrondi (v2.2, borne seulement) : true si cette borne facture chaque kWh entamé
      // note : lieu, exploitant ou remarque libre
      recharges: [],       // { id, date, type, kwh, cout, km, note, arrondi? }
      releves: [],         // { id, date, km, kmSemaine, batterie, autonomie }
      depenses: [],        // { id, date, categorie, description, montant, km }
      tarifs: {
        maison: [],        // { id, depuis: AAAA-MM-JJ, prix: €/kWh }
        borne: [],         // { id, depuis: AAAA-MM-JJ, prix: €/kWh }
        gazole: []         // { id, mois: AAAA-MM, prix: €/L }
      },
      reglages: {
        consoDiesel: 6.3,  // L/100 km de la voiture thermique de référence
        pertesMaison: 0,   // % ajouté aux kWh maison (pertes de recharge)
        rappelJours: 7     // v2.2 : bandeau « pense à sauvegarder » au-delà de ce nombre de jours
      }
    };
  }

  /* ---------- Vérification des données (v2.2) ----------
     nettoyer() reconstruit un objet PROPRE champ par champ (liste blanche) :
     un champ inconnu est jeté, un champ absent prend sa valeur par défaut.
     strict = true  : la première valeur invalide lève une erreur qui dit laquelle (import d'un fichier).
     strict = false : la valeur invalide est remplacée par une valeur sûre (lecture au démarrage).
     Règle importante : ce que le mode tolérant produit passe TOUJOURS le mode strict. Sinon une sauvegarde
     faite par l'appli pourrait être refusée à la restauration. Exemple : une date vide est acceptée partout
     (l'élément va dans « Sans date »), une date mal écrite est refusée à l'import et vidée au démarrage. */
  function nettoyer(brut, strict) {
    const probleme = (ou, quoi, secours) => {
      if (strict) throw new Error(`${ou} : ${quoi}.`);
      console.warn('Valeur corrigée', ou, quoi);
      return secours;
    };
    // Nombre ≥ 0 (accepte "12,5" écrit en texte). vide -> null si facultatif.
    // max : seulement là où les formulaires ont la même limite (batterie 100 %, pertes 100 %, rappel 365 jours).
    const num = (v, ou, quoi, { facultatif = true, max = 1e9, defaut = 0 } = {}) => {
      if (v === null || v === undefined || v === '') return facultatif ? null : probleme(ou, quoi + ' manquant', defaut);
      const n = typeof v === 'number' ? v : (typeof v === 'string' ? Number(v.replace(',', '.')) : NaN);
      if (!Number.isFinite(n) || n < 0) return probleme(ou, quoi + ' invalide (' + String(v).slice(0, 20) + ')', facultatif ? null : defaut);
      if (n > max) return probleme(ou, quoi + ' trop grand (' + String(v).slice(0, 20) + ', maximum ' + max + ')', max);
      return n;
    };
    // Date réelle du calendrier : « 2026-02-31 » ou « 2026-13 » sont refusés.
    const existe = (a, m, j = 1) => { const x = new Date(Date.UTC(a, m - 1, j)); return x.getUTCMonth() === m - 1 && x.getUTCDate() === j; };
    // Vide : accepté (rendu ''). Mal écrit : refusé en strict, vidé en tolérant.
    const motif = (v, re, ou, quoi) => {
      if (v === null || v === undefined || v === '') return '';
      if (typeof v === 'string' && re.test(v) && existe(...v.split('-').map(Number))) return v;
      return probleme(ou, quoi + ' invalide (' + String(v).slice(0, 20) + ')', '');
    };
    const date = (v, ou) => motif(v, /^\d{4}-\d{2}-\d{2}$/, ou, 'date');
    const mois = (v, ou) => motif(v, /^\d{4}-\d{2}$/, ou, 'mois');
    const texte = (v, max, defaut = '') => (typeof v === 'string' ? v.trim().slice(0, max) : (typeof v === 'number' ? String(v) : defaut));
    const objet = (v) => (v && typeof v === 'object' && !Array.isArray(v) ? v : {});
    const liste = (v, ou) => {
      if (v === undefined || v === null) return [];
      if (!Array.isArray(v)) return probleme(ou, 'liste attendue', []);
      if (v.length > MAX_ELEMENTS) return probleme(ou, 'trop d’éléments (' + v.length + ')', v.slice(0, MAX_ELEMENTS));
      return v;
    };
    // Identifiants : texte, uniques dans chaque liste (un doublon empêcherait de modifier la bonne ligne).
    const idsVus = new Set();
    const id = (v, nomListe) => {
      let x = (typeof v === 'string' && v) || (typeof v === 'number' && String(v)) || '';
      if (!x || idsVus.has(nomListe + x)) x = nouvelId();
      idsVus.add(nomListe + x);
      return x;
    };
    // « Recharge n°3 (2026-10-05) » : repère lisible pour le message d'erreur.
    const repere = (nom, i, x) => `${nom} n°${i + 1}` + (x && typeof x.date === 'string' && x.date ? ` (${x.date})` : '');

    const vide = donneesVides();
    const v = objet(brut.vehicule);
    const vehicule = {
      nom: texte(v.nom, 40, vide.vehicule.nom) || vide.vehicule.nom,
      dateAchat: date(v.dateAchat, 'Véhicule'),
      prixVehicule: num(v.prixVehicule, 'Véhicule', 'prix') ?? 0,
      remise: num(v.remise, 'Véhicule', 'remise') ?? 0,
      aides: num(v.aides, 'Véhicule', 'aides') ?? 0,
      carteGrise: num(v.carteGrise, 'Véhicule', 'carte grise') ?? 0,
      reprise: num(v.reprise, 'Véhicule', 'reprise') ?? 0,
      kmAchat: num(v.kmAchat, 'Véhicule', 'km à l’achat') ?? 0,
      batterie: num(v.batterie, 'Véhicule', 'batterie'),
      reventeEstimee: num(v.reventeEstimee, 'Véhicule', 'revente estimée'),
      revente: null
    };
    if (v.revente) {
      const r = objet(v.revente);
      vehicule.revente = {
        date: date(r.date, 'Vente'),
        prix: num(r.prix, 'Vente', 'prix', { facultatif: false }),
        km: num(r.km, 'Vente', 'kilométrage')
      };
    }

    const recharges = liste(brut.recharges, 'Recharges').map((x0, i) => {
      const x = objet(x0), ou = repere('Recharge', i, x);
      // Type inconnu (vieux fichier) : avant la v2.2 il était compté à 0 € s'il n'avait pas de coût saisi.
      // En mode tolérant on le range en « borne » AVEC un coût de 0 €, pour que les totaux ne bougent pas.
      const typeInconnu = !TYPES_RECHARGE.includes(x.type);
      const type = typeInconnu ? probleme(ou, 'type inconnu (' + String(x.type).slice(0, 20) + ')', 'borne') : x.type;
      const r = {
        id: id(x.id, 'r'), date: date(x.date, ou), type,
        kwh: num(x.kwh, ou, 'énergie (kWh)', { facultatif: false }),
        cout: num(x.cout, ou, 'coût'),
        km: num(x.km, ou, 'kilométrage'),
        note: texte(x.note, 80)
      };
      if (typeof x.arrondi === 'boolean') r.arrondi = x.arrondi;
      if (typeInconnu) { if (r.cout === null) r.cout = 0; r.arrondi = false; }
      return r;
    });

    const releves = liste(brut.releves, 'Relevés').map((x0, i) => {
      const x = objet(x0), ou = repere('Relevé', i, x);
      return {
        id: id(x.id, 'l'), date: date(x.date, ou),
        km: num(x.km, ou, 'kilométrage', { facultatif: false }),
        kmSemaine: num(x.kmSemaine, ou, 'km de la semaine'),
        batterie: num(x.batterie, ou, 'batterie (%)', { max: 100 }),
        autonomie: num(x.autonomie, ou, 'autonomie')
      };
    });

    const depenses = liste(brut.depenses, 'Dépenses').map((x0, i) => {
      const x = objet(x0), ou = repere('Dépense', i, x);
      return {
        id: id(x.id, 'd'), date: date(x.date, ou),
        categorie: texte(x.categorie, 40) || 'Autre',
        description: texte(x.description, 80),
        montant: num(x.montant, ou, 'montant', { facultatif: false }),
        km: num(x.km, ou, 'kilométrage')
      };
    });

    const t = objet(brut.tarifs);
    const tarifDate = (nom, lib) => liste(t[nom], 'Tarifs ' + lib).map((x0, i) => {
      const x = objet(x0), ou = `Tarif ${lib} n°${i + 1}`;
      const tarif = { id: id(x.id, 't' + nom), depuis: date(x.depuis, ou), prix: num(x.prix, ou, 'prix', { facultatif: false }) };
      if (x.arrondi === true) tarif.arrondi = true;   // ancien emplacement de l'option (schéma 2) : sert à la migration
      return tarif;
    });
    const tarifs = {
      maison: tarifDate('maison', 'maison'),
      borne: tarifDate('borne', 'borne'),
      gazole: liste(t.gazole, 'Tarifs gazole').map((x0, i) => {
        const x = objet(x0), ou = `Tarif gazole n°${i + 1}`;
        return { id: id(x.id, 'tg'), mois: mois(x.mois, ou), prix: num(x.prix, ou, 'prix', { facultatif: false }) };
      })
    };

    const g = objet(brut.reglages);
    const reglages = {
      consoDiesel: num(g.consoDiesel, 'Réglages', 'conso diesel') ?? vide.reglages.consoDiesel,
      pertesMaison: num(g.pertesMaison, 'Réglages', 'pertes maison', { max: 100 }) ?? vide.reglages.pertesMaison,
      rappelJours: Math.round(num(g.rappelJours, 'Réglages', 'rappel de sauvegarde', { max: 365 }) ?? vide.reglages.rappelJours) || vide.reglages.rappelJours
    };

    return { schema: VERSION_SCHEMA, vehicule, recharges, releves, depenses, tarifs, reglages };
  }

  // Tarif borne en vigueur à une date (même règle que tarifObjetA dans app.js) : sert à la migration 2 -> 3.
  function tarifBorneA(liste, date) {
    const tries = liste.filter((x) => x.depuis).sort((a, b) => a.depuis.localeCompare(b.depuis));
    let tarif = {};                     // avant le tout premier tarif : pas d'arrondi (règle de la v1.1)
    tries.forEach((x) => { if (x.depuis <= date) tarif = x; });
    return tarif;
  }

  // MIGRATION : met à niveau un fichier créé par une version plus ancienne. On ne fait qu'AJOUTER ou DÉPLACER.
  // Schéma 1 -> 2 : les tarifs reçoivent un id (fait par nettoyer), le véhicule un champ « batterie ».
  // Schéma 2 -> 3 (v2.2) : l'option « kWh entamé » passe du TARIF borne à CHAQUE RECHARGE borne (retour n°27 :
  //   la règle dépend de la borne utilisée). Chaque ancienne recharge reçoit la valeur de son tarif de l'époque :
  //   les coûts déjà calculés ne bougent donc pas d'un centime. Nouveau type de recharge possible : 'route'.
  // Un fichier plus récent que l'appli est refusé.
  function migrer(brut, strict) {
    if (!brut || typeof brut !== 'object' || Array.isArray(brut)) throw new Error('Ce fichier ne contient pas de données lisibles.');
    const version = Number(brut.schema) || 1;
    if (version > VERSION_SCHEMA) {
      throw new Error('Ce fichier vient d’une version plus récente de l’appli (schéma ' + version + '). Mets l’appli à jour.');
    }
    const d = nettoyer(brut, strict);
    if (version < 3) {
      d.recharges.forEach((r) => {
        if (r.type === 'borne' && r.arrondi === undefined) r.arrondi = !!tarifBorneA(d.tarifs.borne, r.date).arrondi;
      });
    }
    d.tarifs.borne.forEach((x) => { delete x.arrondi; });   // l'option vit désormais sur chaque recharge
    d.recharges.forEach((r) => { if (r.type !== 'borne') delete r.arrondi; });
    return d;
  }

  // Lecture au démarrage. Règle d'or : on ne remplace JAMAIS des données illisibles par du vide sans en garder une copie.
  let erreurChargement = null;       // message à montrer à l'utilisateur si la lecture a échoué
  function charger() {
    const brut = localStorage.getItem(CLE_DONNEES);
    if (!brut) return donneesVides();
    try {
      const d = JSON.parse(brut);
      const aMigrer = d && (Number(d.schema) || 1) < VERSION_SCHEMA;
      // Copie intacte AVANT de migrer (une seule fois). Si elle échoue (stockage plein), on migre quand même en mémoire.
      if (aMigrer && !localStorage.getItem(CLE_AVANT_MIGRATION)) {
        try { localStorage.setItem(CLE_AVANT_MIGRATION, brut); } catch (e) { console.warn('Copie de sécurité impossible', e); }
      }
      // Avant la v2.2, la date du dernier export était rangée dans les données : on la déplace (une seule fois).
      if (d && typeof d.dernierExport === 'string' && !localStorage.getItem(CLE_DERNIER_EXPORT)) {
        try { localStorage.setItem(CLE_DERNIER_EXPORT, d.dernierExport); } catch (e) { /* stockage plein */ }
      }
      const migre = migrer(d, false);   // tolérant : on corrige, on ne jette rien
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

  // Lève une erreur si le navigateur refuse d'écrire (stockage plein) : l'appelant doit le savoir.
  function sauvegarder(donnees) {
    localStorage.setItem(CLE_DONNEES, JSON.stringify(donnees));
  }

  // v2.2 — Remplacement complet (import) : copie de l'ancien contenu, PUIS écriture du nouveau.
  // Une seule copie est gardée (la nouvelle remplace la précédente, sans la détruire avant d'avoir réussi).
  // Si la copie OU l'écriture échoue, l'erreur remonte et les données actuelles restent celles d'avant.
  function remplacer(nouvelles) {
    const ancien = localStorage.getItem(CLE_DONNEES);
    if (ancien) {
      // v2.4 : pas de removeItem avant : écrire PAR-DESSUS l'ancienne copie ; si le stockage est plein, setItem lève une erreur
      // et l'ancienne copie reste intacte (avant, elle était effacée d'abord : un échec la détruisait pour rien).
      localStorage.setItem(CLE_AVANT_REMPLACEMENT, ancien);
    }
    sauvegarder(nouvelles);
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

  // Import STRICT : tout doit être valide, sinon un message dit quoi et où. Rien n'est enregistré ici.
  function importerTexte(texte) {
    if (texte.length > TAILLE_MAX_FICHIER) throw new Error('Fichier trop gros (plus de 5 Mo) : ce n’est pas une sauvegarde Suivi R5.');
    let d;
    try { d = JSON.parse(texte); } catch (e) { throw new Error('Ce fichier n’est pas au format JSON.'); }
    if (typeof d !== 'object' || d === null || Array.isArray(d) || !('vehicule' in d)) {
      throw new Error('Ce fichier ne ressemble pas à une sauvegarde Suivi R5.');
    }
    return migrer(d, true);
  }

  // --- Date de la dernière sauvegarde (propre à cet appareil, jamais dans le fichier) ---
  function dernierExport() { return localStorage.getItem(CLE_DERNIER_EXPORT); }
  function noterExport() {
    try { localStorage.setItem(CLE_DERNIER_EXPORT, new Date().toISOString()); } catch (e) { console.warn('Date d’export non mémorisée', e); }
  }

  // --- Stockage « persistant » : demande au navigateur de ne pas effacer les données s'il manque de place.
  // Safari décide seul (plus facilement pour une app ajoutée à l'écran d'accueil) : aucune garantie.
  // Renvoie 'oui', 'non' ou 'inconnu' (navigateur qui ne sait pas répondre).
  async function demanderPersistance() {
    try {
      if (!navigator.storage || !navigator.storage.persist) return 'inconnu';
      if (await navigator.storage.persisted()) return 'oui';
      return (await navigator.storage.persist()) ? 'oui' : 'non';
    } catch (e) { return 'inconnu'; }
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
    charger, sauvegarder, remplacer, nouvelId, donneesVides, erreurLecture: () => erreurChargement,
    exporterTexte, importerTexte, dernierExport, noterExport, demanderPersistance,
    chargerPhoto, sauvegarderPhoto, supprimerPhoto, chargerCadrage, sauvegarderCadrage
  };
})();
