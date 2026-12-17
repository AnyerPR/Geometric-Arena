import { SpecialAbilityKind } from '../types/GameTypes';

/**
 * Catálogo centralizado de assets gráficos subidos por el usuario (public/assets/aistudio/).
 * Usa rutas relativas ("assets/aistudio/...") como base canónica y `resolvePublicAssetUrl`
 * para construir URLs absolutas en tiempo de ejecución (compatible con Vite dev,
 * despliegue raíz y GitHub Pages con `base: './'`, evitando que CSS externo en
 * `dist/assets/*.css` duplique el prefijo `assets/assets/`).
 */

export const UI_CHROME_ASSETS = {
  CARD_MODAL: 'assets/aistudio/Card_X101_7923d609.png',
  CARD_PANEL: 'assets/aistudio/Card_X102_e1abd1a9.png',
  CARD_CLEAN: 'assets/aistudio/Card_X102_e1abd1a9.png',
  CARD_HEADER_GLOW: 'assets/aistudio/Card_X101_7923d609.png',
  CARD_HEADER_SLOT: 'assets/aistudio/Card_X100_72d569ed.png',
  TILE_NORMAL: 'assets/aistudio/Button_Normal_1e6c2fcf.png',
  TILE_HOVER: 'assets/aistudio/Button_Hover_e90ae5b9.png',
  HEADER_BAR: 'assets/aistudio/Panel_f67d9642.png',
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

export interface ResolvePublicAssetUrlOptions {
  readonly moduleUrl?: string;
  readonly baseUri?: string;
  readonly isProd?: boolean;
}

interface BrowserGlobalLike {
  readonly location?: { readonly href?: string };
  readonly document?: {
    readonly baseURI?: string;
    readonly documentElement?: {
      readonly style?: {
        setProperty(name: string, value: string): void;
      };
    };
  };
  readonly Image?: new () => { decoding: string; src: string };
}

function getBrowserGlobal(): BrowserGlobalLike | null {
  const g = globalThis as unknown as BrowserGlobalLike;
  if (!g || typeof g.document === 'undefined') {
    return null;
  }
  return g;
}

/**
 * Resuelve una ruta relativa de `public/` a una URL absoluta en navegador.
 *
 * Por qué es crítico para los botones y paneles en producción:
 * En `vite build` con `base: './'`, `src/index.css` se extrae a `dist/assets/index-*.css`.
 * Según la especificación de CSS Custom Properties, un `url("assets/...")` relativo dentro
 * de una variable `--scifi-*` se resuelve contra el archivo CSS (`./assets/index-*.css`),
 * generando `./assets/assets/aistudio/...` (404). Al resolver a URL absoluta desde la raíz
 * real de la app (`../` del bundle `assets/*.js` en producción o `document.baseURI` en dev),
 * el navegador carga siempre la imagen real tanto en dominio raíz como en GitHub Pages (`/repo/`).
 */
export function resolvePublicAssetUrl(
  relativePath: string,
  options?: ResolvePublicAssetUrlOptions
): string {
  const cleanPath = relativePath.replace(/^\/+/, '');
  if (/^(?:[a-z]+:)?\/\//i.test(relativePath) || relativePath.startsWith('data:')) {
    return relativePath;
  }

  const browserGlobal = getBrowserGlobal();
  const hasBrowserBase =
    typeof options?.baseUri === 'string' || browserGlobal !== null;

  if (!hasBrowserBase) {
    return cleanPath;
  }

  try {
    const isProd =
      options?.isProd ??
      (typeof import.meta !== 'undefined' &&
        Boolean((import.meta as unknown as { env?: { PROD?: boolean } }).env?.PROD));

    const moduleUrl =
      options?.moduleUrl ??
      (typeof import.meta !== 'undefined' && typeof import.meta.url === 'string'
        ? import.meta.url
        : '');

    if (isProd && /\/assets\/[^/]+(?:\?.*)?$/.test(moduleUrl)) {
      return new URL(`../${cleanPath}`, moduleUrl).href;
    }

    const baseUri =
      options?.baseUri ??
      browserGlobal?.document?.baseURI ??
      browserGlobal?.location?.href;

    if (!baseUri) {
      return cleanPath;
    }

    return new URL(cleanPath, baseUri).href;
  } catch {
    return cleanPath;
  }
}

export interface SciFiButtonCssVars {
  readonly '--scifi-btn-normal': string;
  readonly '--scifi-btn-hover': string;
  readonly '--scifi-btn-active': string;
  readonly '--scifi-btn-disable': string;
}

export interface SciFiSurfaceCssVars {
  readonly '--scifi-tile-normal': string;
  readonly '--scifi-tile-hover': string;
  readonly '--scifi-header-bar': string;
  readonly '--scifi-scroll-track': string;
  readonly '--scifi-scroll-thumb': string;
}

let cachedSciFiButtonCssVars: SciFiButtonCssVars | null = null;
let cachedSciFiSurfaceCssVars: SciFiSurfaceCssVars | null = null;
let buttonSpritesPreloaded = false;

export function getSciFiButtonCssVars(
  options?: ResolvePublicAssetUrlOptions
): SciFiButtonCssVars {
  if (!options && cachedSciFiButtonCssVars) {
    return cachedSciFiButtonCssVars;
  }

  const vars: SciFiButtonCssVars = {
    '--scifi-btn-normal': `url("${resolvePublicAssetUrl(UI_CHROME_ASSETS.BUTTON_NORMAL, options)}")`,
    '--scifi-btn-hover': `url("${resolvePublicAssetUrl(UI_CHROME_ASSETS.BUTTON_HOVER, options)}")`,
    '--scifi-btn-active': `url("${resolvePublicAssetUrl(UI_CHROME_ASSETS.BUTTON_ACTIVE, options)}")`,
    '--scifi-btn-disable': `url("${resolvePublicAssetUrl(UI_CHROME_ASSETS.BUTTON_DISABLE, options)}")`,
  };

  if (!options && getBrowserGlobal() !== null) {
    cachedSciFiButtonCssVars = vars;
  }

  return vars;
}

export function getSciFiSurfaceCssVars(
  options?: ResolvePublicAssetUrlOptions
): SciFiSurfaceCssVars {
  if (!options && cachedSciFiSurfaceCssVars) {
    return cachedSciFiSurfaceCssVars;
  }

  const vars: SciFiSurfaceCssVars = {
    '--scifi-tile-normal': `url("${resolvePublicAssetUrl(UI_CHROME_ASSETS.TILE_NORMAL, options)}")`,
    '--scifi-tile-hover': `url("${resolvePublicAssetUrl(UI_CHROME_ASSETS.TILE_HOVER, options)}")`,
    '--scifi-header-bar': `url("${resolvePublicAssetUrl(UI_CHROME_ASSETS.HEADER_BAR, options)}")`,
    '--scifi-scroll-track': `url("${resolvePublicAssetUrl(UI_CHROME_ASSETS.BAR_TRACK, options)}")`,
    '--scifi-scroll-thumb': `url("${resolvePublicAssetUrl(UI_CHROME_ASSETS.SLIDER_FILL, options)}")`,
  };

  if (!options && getBrowserGlobal() !== null) {
    cachedSciFiSurfaceCssVars = vars;
  }

  return vars;
}

/**
 * Precarga los sprites de botones (`Normal`, `Hover`, `Active`, `Disable`) y las superficies
 * UI (`Card_X102`, `Card_X101`, `Card_X100`, `Panel`, `Tile_Normal/Hover`, `Bar_1`, `Slider_1`)
 * y registra sus variables CSS en `:root` para garantizar transiciones inmediatas en producción.
 */
export function preloadSciFiButtonSprites(): void {
  const browserGlobal = getBrowserGlobal();
  if (buttonSpritesPreloaded || !browserGlobal) {
    return;
  }
  buttonSpritesPreloaded = true;

  const btnVars = getSciFiButtonCssVars();
  const surfaceVars = getSciFiSurfaceCssVars();
  const rootStyle = browserGlobal.document?.documentElement?.style;
  if (rootStyle) {
    rootStyle.setProperty('--scifi-btn-normal', btnVars['--scifi-btn-normal']);
    rootStyle.setProperty('--scifi-btn-hover', btnVars['--scifi-btn-hover']);
    rootStyle.setProperty('--scifi-btn-active', btnVars['--scifi-btn-active']);
    rootStyle.setProperty('--scifi-btn-disable', btnVars['--scifi-btn-disable']);
    rootStyle.setProperty('--scifi-tile-normal', surfaceVars['--scifi-tile-normal']);
    rootStyle.setProperty('--scifi-tile-hover', surfaceVars['--scifi-tile-hover']);
    rootStyle.setProperty('--scifi-header-bar', surfaceVars['--scifi-header-bar']);
    rootStyle.setProperty('--scifi-scroll-track', surfaceVars['--scifi-scroll-track']);
    rootStyle.setProperty('--scifi-scroll-thumb', surfaceVars['--scifi-scroll-thumb']);
  }

  const ImageCtor = browserGlobal.Image;
  if (!ImageCtor) {
    return;
  }

  const urls = [
    resolvePublicAssetUrl(UI_CHROME_ASSETS.BUTTON_NORMAL),
    resolvePublicAssetUrl(UI_CHROME_ASSETS.BUTTON_HOVER),
    resolvePublicAssetUrl(UI_CHROME_ASSETS.BUTTON_ACTIVE),
    resolvePublicAssetUrl(UI_CHROME_ASSETS.BUTTON_DISABLE),
    resolvePublicAssetUrl(UI_CHROME_ASSETS.CARD_CLEAN),
    resolvePublicAssetUrl(UI_CHROME_ASSETS.CARD_HEADER_GLOW),
    resolvePublicAssetUrl(UI_CHROME_ASSETS.CARD_HEADER_SLOT),
    resolvePublicAssetUrl(UI_CHROME_ASSETS.TILE_NORMAL),
    resolvePublicAssetUrl(UI_CHROME_ASSETS.TILE_HOVER),
    resolvePublicAssetUrl(UI_CHROME_ASSETS.HEADER_BAR),
    resolvePublicAssetUrl(UI_CHROME_ASSETS.BAR_TRACK),
    resolvePublicAssetUrl(UI_CHROME_ASSETS.SLIDER_FILL),
  ];

  for (const url of urls) {
    const img = new ImageCtor();
    img.decoding = 'async';
    img.src = url;
  }
}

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

/**
 * Catálogo del nuevo pack vectorial Green UI (public/assets/aistudio/).
 * Usa rutas relativas ("assets/aistudio/...") para compatibilidad total con Vite dev y GitHub Pages.
 */
export const GREEN_PACK_CHROME_ASSETS = {
  BAR_SEGMENTED_TRACK: 'assets/aistudio/BqBarGreen_38be402f.png',
  BAR_FILL_GREEN: 'assets/aistudio/BarGreen_1cee3872.png',
  BAR_TRACK_SMOOTH: 'assets/aistudio/Bar__2_Green_7eabfb9e.png',
  SWITCH_TRACK_ROUND: 'assets/aistudio/Switch_2Green_ca6a834c.png',
  SWITCH_THUMB_ROUND: 'assets/aistudio/Switch_2_BtnGreen_1720f033.png',
  SWITCH_TRACK_SQUARE: 'assets/aistudio/Switch_1Green_b347a965.png',
  SWITCH_THUMB_SQUARE: 'assets/aistudio/Switch_1_BtnGreen_03233376.png',
  PIP_ACTIVE: 'assets/aistudio/POINTGreen_a5b15124.png',
  PIP_INACTIVE: 'assets/aistudio/POINT_NOTGreen_1c35cc57.png',
  HEART_ACTIVE: 'assets/aistudio/LiveGreen_016ab55a.png',
  HEART_EMPTY: 'assets/aistudio/Live_NotGreen_ef57fa7f.png',
  STAR_BADGE: 'assets/aistudio/StarGreen_9a64571a.png',
  BUTTON_EMERALD_WIDE: 'assets/aistudio/Button__18_Green_c4d172e8.png',
  MINI_PANEL_CYAN: 'assets/aistudio/MiniPanel_3Green_7053f95e.png',
  MINI_PANEL_EMERALD: 'assets/aistudio/MiniPanel_4Green_46f735de.png',
  MINI_PANEL_PILL: 'assets/aistudio/PanelMiniGreen_386999de.png',
  CARD_EMERALD_FRAME: 'assets/aistudio/Panel5Green_219398bf.png',
  CLOSE_BTN_GREEN: 'assets/aistudio/BtnCloseGreen_04846641.png',
} as const;

/**
 * Insignias vectoriales cuadradas con marco esmeralda y glifo blanco (variante __3_Green, 63×63px).
 * Alto contraste sobre fondos oscuros de la arena y menús.
 */
export const GREEN_PACK_BADGE_ICONS = {
  PLUS: 'assets/aistudio/01_IconPlus__3_Green_a122f227.png',
  MINUS: 'assets/aistudio/02_IconSubtraction__3_Green_cf3b341c.png',
  CLOSE: 'assets/aistudio/03_IconClose__3_Green_7c74acd2.png',
  HEART: 'assets/aistudio/04_IconLive_Heart_Love__3_Green_ad41f04c.png',
  INFO: 'assets/aistudio/05_IconInfo__3_Green_faedcffd.png',
  QUESTION: 'assets/aistudio/06_IconQuestion__3_Green_45649fea.png',
  STAR: 'assets/aistudio/07_IconStar__3_Green_055ae2d1.png',
  ENERGY: 'assets/aistudio/08_IconZap_Energy__3_Green_06b258bc.png',
  ARROW_LEFT: 'assets/aistudio/09_IconArrowLeft__3_Green_49736e64.png',
  ARROW_RIGHT: 'assets/aistudio/09_IconArrowRigh__3_Green_8a339363.png',
  RECYCLER: 'assets/aistudio/10_IconRecycler__3_Green_295c10bc.png',
  SOUND: 'assets/aistudio/11_IconSound__3_Green_c08f1519.png',
  PORTFOLIO: 'assets/aistudio/12_IconPortfolio__3_Green_dfc1e579.png',
  PADLOCK: 'assets/aistudio/13_Icon_Padlock__3_Green_d35b0413.png',
  DOLLAR: 'assets/aistudio/14_IconDollar__3_Green_3d15e46f.png',
  ATTACK_CROSSHAIR: 'assets/aistudio/15_IconAttack_V1__3_Green_09317bfc.png',
  ATTACK_COMBAT: 'assets/aistudio/16_Attack_V2__3_Green_1261a3e3.png',
  SHIELD: 'assets/aistudio/17_Shield__3_Green_50a42a15.png',
  MARKER: 'assets/aistudio/18_Marker__3_Green_66a63051.png',
  MENU: 'assets/aistudio/19_Menu__3_Green_c260bc96.png',
  EXIT: 'assets/aistudio/20_Exit__3_Green_be082f11.png',
  RESTART: 'assets/aistudio/21_Restart__3_Green_cd8aca95.png',
  HOME: 'assets/aistudio/22_Home__3_Green_2ccd3eb0.png',
  OPTIONS: 'assets/aistudio/22_Options__3_Green_3d5fc242.png',
  DISCORD: 'assets/aistudio/26_Discord__3_Green_9486c010.png',
  ARROW_TOP: 'assets/aistudio/27_IconArrowTop__3_Green_0fd29a26.png',
  ARROW_BOTTOM: 'assets/aistudio/28_IconArrowBottom__3_Green_c0faede5.png',
  CHECK: 'assets/aistudio/29_Check__3_Green_29c0490b.png',
  EXPERIENCE: 'assets/aistudio/30_Experience__3_Green_d2d6d8f5.png',
  SHARE: 'assets/aistudio/31_Share__3_Green_1fcee893.png',
  SHOP: 'assets/aistudio/32_Shop__3_Green_993a5db5.png',
  MUSIC_OFF: 'assets/aistudio/33_Music_Disable__3_Green_9fd092b4.png',
  MUSIC_ON: 'assets/aistudio/34_Music__3_Green_ab5f0675.png',
} as const;

export type GreenBadgeIconName = keyof typeof GREEN_PACK_BADGE_ICONS;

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
  KINETIC_IMPULSE: {
    url: 'assets/aistudio/42_Icon_de7116d5.png',
    filter: 'hue-rotate(180deg) saturate(1.3) brightness(1.12)',
    ringColor: 'rgba(56, 189, 248, 0.78)',
  },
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
