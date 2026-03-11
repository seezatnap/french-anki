function normalizeLookupText(input: string) {
  return input.trim().replace(/\s+/g, " ").replace(/[’]/g, "'");
}

const informalSecondPersonPattern =
  /(^|[^\p{L}])(tu|toi|te|ton|ta|tes)([^\p{L}]|$)|\bt['’]|s['’]il te plaît/iu;

const formalExampleRewriteEntries = [
  ["Tu aimes le chocolat.", "Vous aimez le chocolat."],
  ["Que fais-tu aujourd'hui ?", "Que faites-vous aujourd'hui ?"],
  ["Je veux te montrer quelque chose.", "Je veux vous montrer quelque chose."],
  ["C'est un cadeau pour toi.", "C'est un cadeau pour vous."],
  ["Qui est ton ami ?", "Qui est votre ami ?"],
  ["Donne-moi le livre, s'il te plaît.", "Donnez-moi le livre, s'il vous plaît."],
  ["Si tu veux, je viens.", "Si vous voulez, je viens."],
  ["Je te vois au parc.", "Je vous vois au parc."],
  ["Je viens avec toi.", "Je viens avec vous."],
  ["Toi, tu es mon ami.", "Vous êtes mon ami."],
  ["Tu arrives à six heures.", "Vous arrivez à six heures."],
  ["Quoi, tu pars déjà ?", "Quoi, vous partez déjà ?"],
  ["Viens ici, s'il te plaît.", "Venez ici, s'il vous plaît."],
  ["Pourquoi tu ris ?", "Pourquoi riez-vous ?"],
  ["Quand pars-tu ?", "Quand partez-vous ?"],
  ["Ton café est prêt.", "Votre café est prêt."],
  ["Je vais te dire la vérité.", "Je vais vous dire la vérité."],
  ["Comment tu vas ?", "Comment allez-vous ?"],
  ["Tu veux du thé ou du café ?", "Voulez-vous du thé ou du café ?"],
  ["Merci pour ton aide.", "Merci pour votre aide."],
  ["Tu es encore à la maison ?", "Vous êtes encore à la maison ?"],
  ["Tu peux venir avec nous ce week-end.", "Vous pouvez venir avec nous ce week-end."],
  ["Peux-tu me donner ton adresse ?", "Pouvez-vous me donner votre adresse ?"],
] as const;

const formalExampleRewriteMap = new Map(
  formalExampleRewriteEntries.map(([informal, formal]) => [
    normalizeLookupText(informal),
    formal,
  ]),
);

export function hasInformalSecondPerson(text: string): boolean {
  return informalSecondPersonPattern.test(normalizeLookupText(text));
}

export function rewriteInformalExampleToFormal(text: string): string | null {
  return formalExampleRewriteMap.get(normalizeLookupText(text)) ?? null;
}
