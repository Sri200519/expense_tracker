import budgetConfig from "../../budgets.config.json" with { type: "json" }

// "Spent For" is who the money was spent for / with, kept separate from the
// expense Category (Food, Groceries, ...). Reply in Telegram with the emoji
// or the word, e.g. "12 🤡", "12 me", "all ❤️", "12.50 friends | Food".
export const SPENT_FOR_OPTIONS = budgetConfig.spentFor

const stripVariationSelectors = (value) => String(value || "").replace(/\uFE0F/g, "")

export function spentForOption(value) {
  if (!value) return null
  const wanted = stripVariationSelectors(value).trim().toLowerCase()
  return (
    SPENT_FOR_OPTIONS.find(
      (option) =>
        option.value.toLowerCase() === wanted ||
        stripVariationSelectors(option.emoji) === wanted ||
        option.aliases.includes(wanted),
    ) || null
  )
}

export function spentForLabel(value) {
  const option = spentForOption(value)
  return option ? `${option.emoji} ${option.value}` : value || "Untagged"
}

export function spentForNames() {
  return SPENT_FOR_OPTIONS.map((option) => `${option.emoji} ${option.value}`).join(", ")
}

/**
 * Pull a spent-for emoji/word out of a reply fragment.
 * Returns { spentFor, rest } where rest is the fragment with the tag removed,
 * or null when the fragment contains no tag. Emoji may be attached to the
 * amount ("12🤡") and ❤ works with or without the variation selector.
 */
export function extractSpentFor(fragment) {
  const text = stripVariationSelectors(fragment)
  for (const option of SPENT_FOR_OPTIONS) {
    const emoji = stripVariationSelectors(option.emoji)
    if (text.includes(emoji)) {
      return { spentFor: option.value, rest: text.replace(emoji, " ").trim() }
    }
  }
  const words = text.trim().split(/\s+/).filter(Boolean)
  const index = words.findIndex((word) => spentForOption(word.replace(/^[^\p{L}]+|[^\p{L}]+$/gu, "")))
  if (index === -1) return null
  const option = spentForOption(words[index].replace(/^[^\p{L}]+|[^\p{L}]+$/gu, ""))
  const rest = words.filter((_, i) => i !== index).join(" ").trim()
  return { spentFor: option.value, rest }
}
