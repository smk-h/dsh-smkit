/**
 * The platform layer's own stylesheets, and the injection helper.
 *
 * The rules live in the `.css` files under `style/`, imported here as strings:
 * the build compiles each of them to a string module (see the `cssTextPlugin`
 * in `tsdown.config.ts`), because the client half ships as one script that the
 * browser cannot fetch a stylesheet for.
 *
 * These rules go in first. They carry what every feature shares — the round
 * icon-button skeleton, the button and the check chip, the dialog card, the
 * error line, the spinner arc, the status dot, the disclosure card, the refresh
 * button, the settings-nav glyph paint — so a feature stylesheet injected
 * afterwards wins wherever the two overlap, which is the same direction the
 * single concatenated stylesheet had.
 */

import buttonCss from './style/button.css'
import checkChipCss from './style/check-chip.css'
import dialogCss from './style/dialog.css'
import disclosureCardCss from './style/disclosure-card.css'
import fieldErrorCss from './style/field-error.css'
import iconButtonCss from './style/icon-button.css'
import menuMarkCss from './style/menu-mark.css'
import pickerCss from './style/picker.css'
import refreshButtonCss from './style/refresh-button.css'
import settingsNavCss from './style/settings-nav.css'
import spinCss from './style/spin.css'
import stateDotCss from './style/state-dot.css'
import tabsCss from './style/tabs.css'
import tipCss from './style/tip.css'
import versionBadgeCss from './style/version-badge.css'

/** The platform layer's rules, in cascade order. */
export const PLATFORM_CSS = [
  iconButtonCss,
  buttonCss,
  checkChipCss,
  refreshButtonCss,
  dialogCss,
  fieldErrorCss,
  spinCss,
  stateDotCss,
  tabsCss,
  tipCss,
  menuMarkCss,
  versionBadgeCss,
  pickerCss,
  disclosureCardCss,
  settingsNavCss,
].join('\n')

/**
 * Idempotently install one stylesheet in the document head, keyed by `name`.
 *
 * A second call with the same name reuses the tag instead of stacking a
 * duplicate, and rewrites its text when the rules changed — otherwise a hot-
 * reloaded bundle would keep the old stylesheet while its new markup expects
 * new classes (a pending spinner that loses its absolute positioning and
 * stretches its button, for one).
 * @param name - the `data-smkit-css` key.
 * @param css - the rules to inject.
 */
export function installStylesheet(name: string, css: string): void {
  if (typeof document === 'undefined') return
  const existing = document.querySelector(`style[data-smkit-css="${name}"]`)
  if (existing !== null) {
    if (existing.textContent !== css) existing.textContent = css
    return
  }
  const tag = document.createElement('style')
  // The key has to match the selector above character for character. It did
  // not once: the query took `data-smkit-css` while this line still wrote
  // `data-plugin-css` (a camel tail the rename never touched), so the guard
  // could not find the tag it had just made and every mount stacked another
  // copy — the exact thing the line above promises cannot happen.
  tag.dataset.plugin = 'smkit'
  tag.dataset.smkitCss = name
  tag.textContent = css
  document.head.appendChild(tag)
}
