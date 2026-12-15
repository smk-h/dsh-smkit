/**
 * Simplified Chinese dictionary for the `theme-center` locale namespace.
 *
 * Everything the feature says: the settings row's chrome copy (title, hint,
 * reset), the sample strings the card previews paint, and one name plus one
 * description per theme, keyed `name_<id>` / `desc_<id>` against the ids in
 * `themes.data.json`. The card tooltip is not here: it always shows both
 * language names, which ride with the data.
 *
 * Key set must stay identical to `en.ts`.
 */

import type { LocaleDict } from '../../../platform/types'

export const THEME_CENTER_LOCALE_ZH: LocaleDict = {
  title: "主题中心",
  themeCount: "{count} 款",
  hint: "选择即保存",
  unavailable: "宿主未提供主题服务",
  reset: "恢复默认",
  workbenchCard: "卡片工作台",
  workbenchCardHint: "把每一列画成独立卡片，还原 VS Code 现代界面的分区感",
  bubbleSample: "用户消息…",
  lineSample: "正文示例，预览该配色的阅读观感",
  nightGrade: "夜间 {grade}",
  "name_one-dark-pro": "One Dark Pro",
  "desc_one-dark-pro": "Atom One Dark 经典暗色原样移植：#282c34 画布，#abb2bf 墨色。",
}
