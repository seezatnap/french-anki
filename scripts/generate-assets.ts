import { generateAssetsForCard } from "@/lib/assets";
import { getAllCards } from "@/lib/study";

function parseArgs() {
  const args = process.argv.slice(2);
  let limit: number | null = null;
  let force = false;

  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index];

    if (arg === "--force") {
      force = true;
      continue;
    }

    if (arg === "--limit") {
      const value = args[index + 1];
      if (!value) {
        throw new Error("--limit requires a numeric value.");
      }
      limit = Number(value);
      index += 1;
    }
  }

  return { limit, force };
}

async function main() {
  const { limit, force } = parseArgs();
  const cards = await getAllCards();
  const subset = limit ? cards.slice(0, limit) : cards;

  for (const card of subset) {
    console.log(`Generating media for ${card.id}...`);
    await generateAssetsForCard(card, { force });
  }

  console.log(`Finished generating assets for ${subset.length} cards.`);
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
