/**
 * English dictionary for the `theme-center` locale namespace.
 *
 * The settings row's chrome, its cards' sample strings and one name plus one
 * description per theme. See `zh.ts` for the full note.
 *
 * Key set must stay identical to `zh.ts`.
 */

import type { LocaleDict } from '../../../platform/types'

export const THEME_CENTER_LOCALE_EN: LocaleDict = {
  title: "Theme Center",
  themeCount: "{count} themes",
  hint: "Selection is saved automatically",
  unavailable: "This host ships no theme service",
  reset: "Reset",
  workbenchCard: "Card workbench",
  workbenchCardHint: "Draw each column as its own board, the way the modern VS Code window separates its panes",
  bubbleSample: "User message…",
  lineSample: "Sample body text, previewing this palette",
  nightGrade: "Night {grade}",
  "name_one-dark-pro": "One Dark Pro",
  "desc_one-dark-pro": "The canonical Atom One Dark, verbatim: #282c34 canvas, #abb2bf ink.",
}
