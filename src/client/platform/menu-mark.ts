/**
 * The source mark on this plugin's rows in the shell's shared context menu.
 *
 * The shared menu (`ui-context-menu`) renders plugin rows as host data through
 * the same entry component as its own, so a plugin owns no row markup — the one
 * element it controls inside a row is the glyph answered by the
 * `contextMenu.icon` seat. Wrapping that glyph in a span carrying
 * {@link MENU_MARK_ATTR} is how `style/menu-mark.css` finds the rows this
 * plugin contributed and paints the small source dot beside them (no layout
 * change, host classes untouched).
 *
 * Both shared-menu features — the explorer's rows and the tab menu's one row —
 * wrap their glyphs here, so every row this plugin adds wears the same mark.
 */

import type { ClientDeps } from './types'
import type { IconFactory, IconProps } from './icons/Icon'

/** Attribute on the glyph wrapper of a shared-menu row this plugin contributed. */
export const MENU_MARK_ATTR = 'data-smkit-menu-mark'

/**
 * Wrap one shared-menu glyph so its host row carries the plugin's source mark.
 *
 * @param deps - the client deps, for the element factory.
 * @param Icon - the glyph factory the `contextMenu.icon` seat answers with.
 * @param attributes - extra attributes for the wrapper (e.g. the explorer's
 *   leading-row hairline mark).
 * @returns the component the icon seat renders.
 */
export function markMenuIcon(
  deps: ClientDeps,
  Icon: IconFactory,
  attributes: Readonly<Record<string, string>> = {},
): IconFactory {
  const { h } = deps
  return function MarkedMenuIcon(props: IconProps): JSX.Element {
    // IconProps is an interface, which carries no implicit index signature;
    // widen it for the factory, which passes it straight to React.
    const glyphProps = props as unknown as Record<string, unknown>
    return h('span', { [MENU_MARK_ATTR]: '', ...attributes }, h(Icon, glyphProps))
  }
}
