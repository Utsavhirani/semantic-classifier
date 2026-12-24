// Finds messages that say the same thing in almost the same words. A test message that
// nearly repeats a training message makes the test score look better than it is.

/** Case, punctuation and spacing don't make a different message. */
const plain = (text: string) =>
  text
    .toLowerCase()
    .replace(/[^\p{L}\p{M}\p{N}]+/gu, ' ')
    .trim() || text.trim()

function trigrams(text: string): Set<string> {
  const padded = ` ${plain(text)} `
  const out = new Set<string>()
  for (let i = 0; i + 3 <= padded.length; i++) out.add(padded.slice(i, i + 3))
  return out
}

/** Shared trigrams needed to count as a repeat: 1 is the same text, 0 has nothing in common. */
export const NEAR = 0.8

export class SimilarIndex {
  private sizes: number[] = []
  private byGram = new Map<string, number[]>()

  constructor(texts: string[]) {
    for (const text of texts) {
      const grams = trigrams(text)
      const id = this.sizes.push(grams.size) - 1
      for (const g of grams) {
        const ids = this.byGram.get(g)
        if (ids) ids.push(id)
        else this.byGram.set(g, [id])
      }
    }
  }

  has(text: string): boolean {
    const grams = trigrams(text)
    const shared = new Map<number, number>()
    for (const g of grams)
      for (const id of this.byGram.get(g) ?? []) shared.set(id, (shared.get(id) ?? 0) + 1)
    for (const [id, n] of shared) if ((2 * n) / (grams.size + this.sizes[id]) >= NEAR) return true
    return false
  }
}
