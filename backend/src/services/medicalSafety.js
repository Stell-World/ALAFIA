function normalizeFrench(text) {
  return text.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/\s+/g, ' ');
}

const EMERGENCY_PATTERNS = [
  /\b(?:douleur|mal|oppression|pression|serrement|serre)\b.{0,60}\b(?:poitrine|thorax)\b/,
  /\b(?:poitrine|thorax)\b.{0,60}\b(?:douleur|mal|oppression|pression|serrement)\b/,
  /\b(?:difficulte(?:s)? a respirer|mal a respirer|respire plus|ne respire plus|n'arrive plus a respirer|etouffe|etouffement|manque d'air|essoufflement severe)\b/,
  /\b(?:saigne|saignement|hemorragie|perd du sang)\b.{0,40}\b(?:beaucoup|abondamment|fort|important|grave|incontrole|sans arret|ne s'arrete pas|ne s'arrete)\b/,
  /\b(?:perte de connaissance|perdu connaissance|inconscient(?:e)?|ne se reveille pas|ne repond plus|evanoui(?:e)?|evanouissement)\b/,
  /\b(?:convulsion(?:s)?|crise d epilepsie|crise epileptique|fait une crise)\b/,
  /\b(?:empoisonn|intoxication|surdosage|overdose|avale.{0,30}(?:poison|produit toxique|produit menager|trop de medicaments)|ingere un produit toxique)\b/,
  /\b(?:suicid|me tuer|me faire du mal|en finir avec ma vie|mettre fin a mes jours|tentative de suicide)\b/,
  /\b(?:visage|bras)\b.{0,35}\b(?:paralyse|faiblesse soudaine|ne bouge plus|tombe d un cote|affaisse)\b/,
  /\b(?:parle soudainement mal|ne peut plus parler|difficulte soudaine a parler|visage qui tombe)\b/
];

export const EMERGENCY_REPLY = "⚠️ Ces signes peuvent nécessiter une aide urgente. Contactez immédiatement les services d'urgence de votre région ou rendez-vous dans une structure de santé. Si possible, demandez à une personne proche de rester avec vous.";

export function isEmergencyConcern(text) {
  if (typeof text !== 'string' || !text.trim()) return false;
  const normalized = normalizeFrench(text);
  return EMERGENCY_PATTERNS.some((pattern) => pattern.test(normalized));
}
