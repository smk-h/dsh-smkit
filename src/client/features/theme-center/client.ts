/**
 * The theme-center feature's client half, and the whole of what the plugin
 * does about themes: one row on the built-in Settings → General page.
 *
 * The row's seat is deliberately not the plugin's merged settings section: a
 * theme is appearance, and the shell already groups appearance on Settings →
 * General — the row joins that group rather than opening a shop of its own,
 * which is also why the `theme` page the plugin used to seat in its own
 * settings section is gone. The whole surface is read-only over the state in
 * `apply.ts`, which the mount effect restores before the dialog is ever opened.
 *
 * Two things this registration sets up, in the order the seat needs them: the
 * restored choice with the theme's colors stacked (so the row renders against
 * the truth), then the workbench board (so the skin is on before the row offers
 * to switch it) and the row itself.
 */

import { registerThemeCenter } from './apply'
import { registerWorkbench } from './workbench'
import { createThemeCenterRow } from './components/ThemeCenterRow'
import { THEME_CENTER_LOCALE_EN } from './i18n/en'
import { THEME_CENTER_LOCALE_ZH } from './i18n/zh'
import rowCss from './style/row.css'
import workbenchCss from './style/workbench.css'
import floatingCss from './style/floating.css'
import checkChipCss from './style/check-chip.css'
import stripCss from './style/strip.css'
import primaryHoverCss from './style/primary-hover.css'
import type { ClientContext, ClientDeps, ClientFeature, Translator } from '../../platform/types'

/** The built-in Settings → General item list the shell's own rows use. */
const SETTINGS_GENERAL_ITEM = 'settings.general.item'

export const themeCenterFeature: ClientFeature = {
  id: 'theme-center',
  locale: { namespace: 'theme-center', zh: THEME_CENTER_LOCALE_ZH, en: THEME_CENTER_LOCALE_EN },
  // Each half rides its own stylesheet. The row's chrome stays apart from every
  // theme's — no theme swap can touch it, and no theme reaches into it. The
  // workbench sheet is scoped on its own body attribute, so it rides along
  // unconditionally and paints nothing until the switch puts that attribute on.
  //
  // A theme's *colors* are not here at all: they are the `tokens/` tables the
  // shell's override layer paints (see `apply.ts`). What can be here is a rule
  // that points a hardcoded host color back at those tokens — the hover-card
  // sheet is that one: the harness paints the HoverCard surface from a custom
  // property it ships fixed to a dark of its own, and the sheet re-points it
  // at the theme's panel surface so the card reads on every theme's ladder.
  styles: [
    { name: 'theme-center/row', css: rowCss },
    { name: 'theme-center/workbench', css: workbenchCss },
    { name: 'theme-center/floating', css: floatingCss },
    { name: 'theme-center/check-chip', css: checkChipCss },
    { name: 'theme-center/strip', css: stripCss },
    // Last on purpose: this sheet re-points one platform rule, and it has to be
    // the sheet the cascade reads after `platform/button` and after the
    // dark-theme branch that rule carries.
    { name: 'theme-center/primary-hover', css: primaryHoverCss },
  ],
  register(ctx: ClientContext, deps: ClientDeps, t: Translator): void {
    // The restored theme and its colors, and the programmatic API first; the
    // row is only one reader of what this call sets up.
    registerThemeCenter(ctx)
    // Then the skin over the frame, which is independent of the theme,
    // restored at mount, and retracted whole on unload.
    registerWorkbench(ctx)
    // Built per apply, as the other seats are: the components close over the
    // bound dictionary and keep no state of their own between mounts.
    const ThemeCenterRow = createThemeCenterRow(deps, t)
    ctx.slots.inject(SETTINGS_GENERAL_ITEM, () =>
      ctx.slots.register(
        {
          name: SETTINGS_GENERAL_ITEM,
          id: 'theme-center',
          order: 20,
          locale: 'theme-center',
        },
        ThemeCenterRow,
      ),
    )
  },
}
