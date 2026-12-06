import { SpecialAbilityKind } from '../types/GameTypes';

/**
 * Catálogo centralizado de assets gráficos subidos por el usuario (public/assets/aistudio/).
 * Usa rutas relativas ("assets/aistudio/...") para compatibilidad total con Vite dev y GitHub Pages (base: './').
 */

export const UI_CHROME_ASSETS = {
  CARD_MODAL: 'assets/aistudio/Card_X2_635a459b.png',
  CARD_PANEL: 'assets/aistudio/Card_X3_8d88590f.png',
  BUTTON_NORMAL: 'assets/aistudio/Button_Normal_5a348b7d.png',
  BUTTON_HOVER: 'assets/aistudio/Button_Hover_d568d935.png',
  BUTTON_ACTIVE: 'assets/aistudio/Button_Active_20feccce.png',
  BUTTON_DISABLE: 'assets/aistudio/Button_Disable_28635318.png',
  CHECKBOX_DISABLED: 'assets/aistudio/CheckBox_Disabled_c2ca722e.png',
  CHECKBOX_FALSE: 'assets/aistudio/CheckBox_False_47d4f784.png',
  CHECKBOX_TRUE: 'assets/aistudio/CheckBox_True_95aae8da.png',
  BAR_TRACK: 'assets/aistudio/Bar_1_f975930e.png',
  SLIDER_FILL: 'assets/aistudio/Slider_1_859e78dd.png',
} as const;

export const UI_ICON_ASSETS = {
  PLUS: 'assets/aistudio/01_76e0afce.png',
  MINUS: 'assets/aistudio/02_5d6d9a58.png',
  CLOSE: 'assets/aistudio/03_84c5fca4.png',
  HEART: 'assets/aistudio/04_cbe0e037.png',
  ALERT: 'assets/aistudio/05_39e5c862.png',
  HELP: 'assets/aistudio/06_bcf44128.png',
  STAR: 'assets/aistudio/07_a72bc716.png',
  BOLT: 'assets/aistudio/08_ecdcbb0f.png',
  ARROW_LEFT: 'assets/aistudio/09_e1272eac.png',
  ARROW_RIGHT: 'assets/aistudio/10_63bc793f.png',
  TRASH: 'assets/aistudio/11_36685790.png',
  MUSIC: 'assets/aistudio/12_3a88d1a1.png',
  UNLOCK: 'assets/aistudio/13_aaa24c7a.png',
  LOCK: 'assets/aistudio/14_0a0c6b29.png',
  MODULES: 'assets/aistudio/15_1c12f5aa.png',
  TARGET: 'assets/aistudio/16_338d5fb1.png',
  CROSSHAIR: 'assets/aistudio/17_13c63427.png',
  SHIELD: 'assets/aistudio/18_3622d771.png',
  PIN: 'assets/aistudio/19_55c0fd8e.png',
  MENU: 'assets/aistudio/20_f87900c6.png',
  EXIT: 'assets/aistudio/21_9af18f43.png',
  RESTART: 'assets/aistudio/22_6298cfe3.png',
  HOME: 'assets/aistudio/23_c0084b4c.png',
  PARTS: 'assets/aistudio/24_0ffb3c20.png',
  PLAY_BOX: 'assets/aistudio/25_1ece7303.png',
  SOCIAL: 'assets/aistudio/26_9393012a.png',
  GAMEPAD_CHAT: 'assets/aistudio/27_05df147d.png',
  ARROW_UP: 'assets/aistudio/28_e2278a86.png',
  ARROW_DOWN: 'assets/aistudio/29_5666da02.png',
  CHECK: 'assets/aistudio/30_4cf9547c.png',
  XP: 'assets/aistudio/31_62912e66.png',
  TREE: 'assets/aistudio/32_33c4ca87.png',
  SHOP: 'assets/aistudio/33_07444987.png',
  SOUND_OFF: 'assets/aistudio/34_bd3d7eeb.png',
  SOUND_ON: 'assets/aistudio/35_529022a0.png',
} as const;

export type UiIconName = keyof typeof UI_ICON_ASSETS;

export interface SkillIconVisualSpec {
  readonly url: string;
  readonly filter?: string;
  readonly ringColor: string;
}

/**
 * Iconos de arte 64×64 para habilidades originales de evolución [ESPACIO].
 */
export const SPECIAL_ABILITY_ICON_MAP: Readonly<
  Record<SpecialAbilityKind, SkillIconVisualSpec>
> = {
  KINETIC_OVERDRIVE: {
    url: 'assets/aistudio/43_Icon_d93188f6.png',
    filter: 'hue-rotate(165deg) saturate(1.25) brightness(1.08)',
    ringColor: 'rgba(34, 211, 238, 0.72)',
  },
  DEVASTATOR_CANNON: {
    url: 'assets/aistudio/44_Icon_7b04eaf5.png',
    filter: 'hue-rotate(245deg) saturate(1.25) brightness(1.06)',
    ringColor: 'rgba(167, 139, 250, 0.75)',
  },
  ENERGY_SHIELD: {
    url: 'assets/aistudio/56_Icon_d0d8a840.png',
    filter: 'hue-rotate(115deg) saturate(1.2) brightness(1.08)',
    ringColor: 'rgba(52, 211, 153, 0.75)',
  },
};

/**
 * Iconos de arte 64×64 para las 4 habilidades auxiliares y las 10 habilidades únicas de jefes.
 */
export const AUXILIARY_SKILL_ICON_MAP: Readonly<
  Record<string, SkillIconVisualSpec>
> = {
  // 4 Habilidades Auxiliares (Máquina de Habilidades)
  'aux-kinetic-pulse': {
    url: 'assets/aistudio/42_Icon_de7116d5.png',
    filter: 'hue-rotate(165deg) saturate(1.25) brightness(1.08)',
    ringColor: 'rgba(34, 211, 238, 0.7)',
  },
  'aux-regenerative-field': {
    url: 'assets/aistudio/47_Icon_9dd1d529.png',
    filter: 'hue-rotate(108deg) saturate(1.2) brightness(1.06)',
    ringColor: 'rgba(52, 211, 153, 0.72)',
  },
  'aux-emp-discharge': {
    url: 'assets/aistudio/49_Icon_b0ebdd23.png',
    filter: 'hue-rotate(248deg) saturate(1.3) brightness(1.06)',
    ringColor: 'rgba(192, 132, 252, 0.75)',
  },
  'aux-temporal-armor': {
    url: 'assets/aistudio/37_Icon_5faff75e.png',
    filter: 'hue-rotate(14deg) saturate(1.1) brightness(1.06)',
    ringColor: 'rgba(251, 191, 36, 0.75)',
  },

  // 10 Habilidades Únicas de Jefes (Inventario)
  'boss-skill-crimson-radial': {
    url: 'assets/aistudio/55_Icon_deefa643.png',
    filter: 'hue-rotate(-14deg) saturate(1.25) brightness(1.04)',
    ringColor: 'rgba(251, 113, 133, 0.78)',
  },
  'boss-skill-crimson-swarm': {
    url: 'assets/aistudio/46_Icon_f0ebd165.png',
    filter: 'hue-rotate(-16deg) saturate(1.25) brightness(1.04)',
    ringColor: 'rgba(244, 63, 94, 0.78)',
  },
  'boss-skill-solar-salvo': {
    url: 'assets/aistudio/50_Icon_0ed24100.png',
    filter: 'saturate(1.15) brightness(1.06)',
    ringColor: 'rgba(251, 146, 60, 0.78)',
  },
  'boss-skill-solar-supernova': {
    url: 'assets/aistudio/54_Icon_0bf34061.png',
    filter: 'saturate(1.2) brightness(1.08)',
    ringColor: 'rgba(249, 115, 22, 0.8)',
  },
  'boss-skill-vortex-lunge': {
    url: 'assets/aistudio/43_Icon_d93188f6.png',
    filter: 'hue-rotate(18deg) saturate(1.15) brightness(1.1)',
    ringColor: 'rgba(250, 204, 21, 0.78)',
  },
  'boss-skill-vortex-spiral': {
    url: 'assets/aistudio/48_Icon_0a8ad44b.png',
    filter: 'hue-rotate(16deg) saturate(1.15) brightness(1.08)',
    ringColor: 'rgba(253, 224, 71, 0.78)',
  },
  'boss-skill-titan-quake': {
    url: 'assets/aistudio/38_Icon_58162e5c.png',
    filter: 'hue-rotate(-10deg) saturate(1.2) brightness(1.05)',
    ringColor: 'rgba(239, 68, 68, 0.78)',
  },
  'boss-skill-titan-fortress': {
    url: 'assets/aistudio/39_Icon_48024be9.png',
    filter: 'hue-rotate(-6deg) saturate(1.25) brightness(1.06)',
    ringColor: 'rgba(248, 113, 113, 0.8)',
  },
  'boss-skill-void-lance': {
    url: 'assets/aistudio/51_Icon_2f85fc78.png',
    filter: 'hue-rotate(258deg) saturate(1.3) brightness(1.08)',
    ringColor: 'rgba(192, 132, 252, 0.8)',
  },
  'boss-skill-void-convergence': {
    url: 'assets/aistudio/44_Icon_7b04eaf5.png',
    filter: 'hue-rotate(272deg) saturate(1.35) brightness(1.08)',
    ringColor: 'rgba(217, 70, 239, 0.8)',
  },
};

export const BOSS_CREST_ICON_URL = 'assets/aistudio/39_Icon_48024be9.png';

export function getAuxiliarySkillIconSpec(
  skillId: string | null | undefined
): SkillIconVisualSpec | null {
  if (!skillId) return null;
  return AUXILIARY_SKILL_ICON_MAP[skillId] ?? null;
}

export function getSpecialAbilityIconSpec(
  kind: SpecialAbilityKind | null | undefined
): SkillIconVisualSpec | null {
  if (!kind) return null;
  return SPECIAL_ABILITY_ICON_MAP[kind] ?? null;
}
