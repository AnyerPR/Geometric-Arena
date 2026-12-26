import React from 'react';
import type { MecaRarity, MecaSlotType } from '../../shared/meca/MecaTypes';
import { resolvePublicAssetUrl } from '../game/config/UiAssetsConfig';

export type MecaMarketCategoryIconKey = 'ALL' | 'CHASSIS' | MecaSlotType;
export type MecaBarTone = 'cyan' | 'emerald' | 'lime' | 'crimson';

/**
 * Registro centralizado de assets visuales verificados para el Mercado MECA.
 * Rutas relativas canónicas respecto a `/public/` para resolverse correctamente
 * tanto en desarrollo local como en producción y subrutas de GitHub Pages (`base: './'`).
 */
export const MECA_MARKET_UI_ASSETS = {
  // Marcos, navegación y acentos HUD
  arrowChevron: 'assets/aistudio/Arrow_6a11bdf2.png',
  bracketsWide: 'assets/aistudio/Arrows_e5884835.png',
  bracketLeft: 'assets/aistudio/ArrowsLeft_516541af.png',
  bracketRight: 'assets/aistudio/ArrowsRight_ecc3bf1d.png',
  navPrev: 'assets/aistudio/ArrowsLeft2_078ba46f.png',
  navNext: 'assets/aistudio/ArrowsRight2_1272be9c.png',
  closeMark: 'assets/aistudio/Close_12fd15c2.png',
  reticleCircle: 'assets/aistudio/Circle01_143c5523.png',

  // Iconos de categorías del catálogo
  categories: {
    ALL: 'assets/aistudio/Icon26_3d49d896.png',
    CHASSIS: 'assets/aistudio/Icon15_6c41b8d3.png',
    WEAPON: 'assets/aistudio/Icon29_6867fcb1.png',
    THRUSTER: 'assets/aistudio/Icon38_7df6ffef.png',
    ELECTRIC: 'assets/aistudio/Icon13_23001627.png',
    MISSILE: 'assets/aistudio/Icon34_ea5a28fa.png',
    TURRET: 'assets/aistudio/Icon35_59bfd9f5.png',
    DEFENSE: 'assets/aistudio/Icon28_befbab29.png',
    SPECIAL: 'assets/aistudio/Icon20_0c4d9552.png',
    UNIVERSAL: 'assets/aistudio/Icon14_478da07b.png',
  } as const satisfies Record<MecaMarketCategoryIconKey, string>,

  // Iconos semánticos de telemetría, estadísticas y estados
  stats: {
    defense: 'assets/aistudio/Icon28_befbab29.png',
    mobility: 'assets/aistudio/Icon38_7df6ffef.png',
    firepower: 'assets/aistudio/Icon36_49fa26da.png',
    weapon: 'assets/aistudio/Icon29_6867fcb1.png',
    cooling: 'assets/aistudio/Icon18_edd539f6.png',
    target: 'assets/aistudio/Icon37_e0a26a78.png',
    reactor: 'assets/aistudio/Icon24_107e9d72.png',
    telemetry: 'assets/aistudio/Icon21_bda8cdc2.png',
    compare: 'assets/aistudio/Icon25_e6b98446.png',
    radar: 'assets/aistudio/Icon19_460dda89.png',
    alert: 'assets/aistudio/Icon33_10e14d94.png',
    armorRing: 'assets/aistudio/Icon23_c4afbce9.png',
    electric: 'assets/aistudio/Icon13_23001627.png',
    missile: 'assets/aistudio/Icon34_ea5a28fa.png',
    turret: 'assets/aistudio/Icon35_59bfd9f5.png',
  } as const,

  // Estrellas de rareza
  rarityStar: 'assets/aistudio/Icon05_182d8e5a.png',
  rarityStarHighlight: 'assets/aistudio/Icon06_931b863d.png',

  // Juegos de barras segmentadas (track + relleno + borde segmentado)
  bars: {
    cyan: {
      track: 'assets/aistudio/BarV8_Bar_96277ba7.png',
      fill: 'assets/aistudio/BarV8_ProgressBar_992733d1.png',
      border: 'assets/aistudio/BarV1_ProgressBarBorder_7638332d.png',
    },
    emerald: {
      track: 'assets/aistudio/BarV1_Bar_20ec142d.png',
      fill: 'assets/aistudio/BarV1_ProgressBar_ca2e6844.png',
      border: 'assets/aistudio/BarV1_ProgressBarBorder_7638332d.png',
    },
    lime: {
      track: 'assets/aistudio/BarV2_Bar_20ec142d.png',
      fill: 'assets/aistudio/BarV2_ProgressBar_7e427146.png',
      border: 'assets/aistudio/BarV2_ProgressBarBorder_bdab453e.png',
    },
    crimson: {
      track: 'assets/aistudio/BarV6_Bar_d994eeaf.png',
      fill: 'assets/aistudio/BarV6_ProgressBar_e068e33c.png',
      border: 'assets/aistudio/BarV1_ProgressBarBorder_7638332d.png',
    },
  } as const satisfies Record<
    MecaBarTone,
    { readonly track: string; readonly fill: string; readonly border: string }
  >,
} as const;

/**
 * Resuelve cualquier ruta del Mercado MECA a una URL pública segura para
 * desarrollo local, producción raíz y subrutas de GitHub Pages.
 */
export function resolveMecaMarketAssetUrl(assetPath: string): string {
  return resolvePublicAssetUrl(assetPath);
}

/**
 * Devuelve la lista deduplicada de todos los archivos de imagen usados en el Mercado MECA.
 */
export function getAllMecaMarketUiAssetPaths(): readonly string[] {
  const paths = new Set<string>([
    MECA_MARKET_UI_ASSETS.arrowChevron,
    MECA_MARKET_UI_ASSETS.bracketsWide,
    MECA_MARKET_UI_ASSETS.bracketLeft,
    MECA_MARKET_UI_ASSETS.bracketRight,
    MECA_MARKET_UI_ASSETS.navPrev,
    MECA_MARKET_UI_ASSETS.navNext,
    MECA_MARKET_UI_ASSETS.closeMark,
    MECA_MARKET_UI_ASSETS.reticleCircle,
    MECA_MARKET_UI_ASSETS.rarityStar,
    MECA_MARKET_UI_ASSETS.rarityStarHighlight,
    ...Object.values(MECA_MARKET_UI_ASSETS.categories),
    ...Object.values(MECA_MARKET_UI_ASSETS.stats),
  ]);
  for (const barSet of Object.values(MECA_MARKET_UI_ASSETS.bars)) {
    paths.add(barSet.track);
    paths.add(barSet.fill);
    paths.add(barSet.border);
  }
  return Array.from(paths);
}

export const RARITY_TIER_STARS: Readonly<Record<MecaRarity, number>> = {
  'ESTÁNDAR': 1,
  RARO: 2,
  'ÉPICO': 3,
  LEGENDARIO: 4,
};

export interface MecaHudIconProps {
  readonly src: string;
  readonly alt?: string;
  readonly size?: number;
  readonly className?: string;
}

export const MecaHudIcon: React.FC<MecaHudIconProps> = React.memo(
  ({ src, alt = '', size = 18, className = '' }) => {
    const resolvedSrc = resolveMecaMarketAssetUrl(src);
    return (
      <img
        src={resolvedSrc}
        alt={alt}
        width={size}
        height={size}
        draggable={false}
        decoding="async"
        referrerPolicy="no-referrer"
        aria-hidden={alt === '' ? true : undefined}
        className={`shrink-0 object-contain select-none pointer-events-none ${className}`}
        style={{ width: size, height: size }}
      />
    );
  }
);
MecaHudIcon.displayName = 'MecaHudIcon';

export interface MecaCategoryIconProps {
  readonly category: MecaMarketCategoryIconKey;
  readonly size?: number;
  readonly className?: string;
}

export const MecaCategoryIcon: React.FC<MecaCategoryIconProps> = React.memo(
  ({ category, size = 18, className = '' }) => {
    const src = MECA_MARKET_UI_ASSETS.categories[category];
    return <MecaHudIcon src={src} size={size} className={className} />;
  }
);
MecaCategoryIcon.displayName = 'MecaCategoryIcon';

export interface MecaRarityStarsProps {
  readonly rarity: MecaRarity;
  readonly size?: number;
}

export const MecaRarityStars: React.FC<MecaRarityStarsProps> = React.memo(
  ({ rarity, size = 11 }) => {
    const count = RARITY_TIER_STARS[rarity];
    const isTopTier = rarity === 'LEGENDARIO';
    const src = isTopTier
      ? MECA_MARKET_UI_ASSETS.rarityStarHighlight
      : MECA_MARKET_UI_ASSETS.rarityStar;

    const filterClass =
      rarity === 'LEGENDARIO'
        ? 'brightness-125 drop-shadow-[0_0_4px_rgba(251,191,36,0.7)]'
        : rarity === 'ÉPICO'
        ? 'brightness-150 saturate-150 drop-shadow-[0_0_3px_rgba(192,132,252,0.55)]'
        : rarity === 'RARO'
        ? 'brightness-150 drop-shadow-[0_0_3px_rgba(56,189,248,0.55)]'
        : 'brightness-125 opacity-80';

    return (
      <span
        className="inline-flex items-center gap-0.5 shrink-0"
        aria-hidden="true"
      >
        {Array.from({ length: count }).map((_, index) => (
          <MecaHudIcon
            key={index}
            src={src}
            size={size}
            className={filterClass}
          />
        ))}
      </span>
    );
  }
);
MecaRarityStars.displayName = 'MecaRarityStars';

export interface MecaSegmentedBarProps {
  readonly percent: number;
  readonly tone: MecaBarTone;
  readonly height?: 'sm' | 'md';
  readonly label?: string;
  readonly className?: string;
}

/**
 * Barra de progreso segmentada HUD construida con los assets PNG de track, relleno y rejilla.
 */
export const MecaSegmentedBar: React.FC<MecaSegmentedBarProps> = React.memo(
  ({ percent, tone, height = 'md', label, className = '' }) => {
    const clamped = Math.max(0, Math.min(100, Number.isFinite(percent) ? percent : 0));
    const assetSet = MECA_MARKET_UI_ASSETS.bars[tone];
    const trackSrc = resolveMecaMarketAssetUrl(assetSet.track);
    const fillSrc = resolveMecaMarketAssetUrl(assetSet.fill);
    const borderSrc = resolveMecaMarketAssetUrl(assetSet.border);
    const heightClass = height === 'sm' ? 'h-2' : 'h-3.5';

    return (
      <div
        role="progressbar"
        aria-label={label}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={Math.round(clamped)}
        className={`relative w-full ${heightClass} rounded-[3px] overflow-hidden bg-[#020a0e] ${className}`}
      >
        {/* Pista base */}
        <img
          src={trackSrc}
          alt=""
          aria-hidden="true"
          draggable={false}
          decoding="async"
          referrerPolicy="no-referrer"
          className="absolute inset-0 w-full h-full object-fill opacity-75 pointer-events-none select-none"
        />

        {/* Relleno proporcional */}
        <div
          className="absolute inset-y-0 left-0 overflow-hidden transition-[width] duration-200 ease-out"
          style={{ width: `${clamped}%` }}
        >
          <img
            src={fillSrc}
            alt=""
            aria-hidden="true"
            draggable={false}
            decoding="async"
            referrerPolicy="no-referrer"
            className="w-full h-full object-fill pointer-events-none select-none"
          />
        </div>

        {/* Marco segmentado en 4 celdas */}
        <img
          src={borderSrc}
          alt=""
          aria-hidden="true"
          draggable={false}
          decoding="async"
          referrerPolicy="no-referrer"
          className="absolute inset-0 w-full h-full object-fill opacity-85 pointer-events-none select-none"
        />
      </div>
    );
  }
);
MecaSegmentedBar.displayName = 'MecaSegmentedBar';

export function resolveStatAssetIcon(statKey: string): string {
  switch (statKey) {
    case 'maxHealth':
    case 'maxShield':
    case 'armorReduction':
      return MECA_MARKET_UI_ASSETS.stats.defense;
    case 'maxSpeed':
    case 'acceleration':
    case 'turnRate':
      return MECA_MARKET_UI_ASSETS.stats.mobility;
    case 'activationDamage':
    case 'baseDps':
    case 'shotsPerSecond':
    case 'damage':
      return MECA_MARKET_UI_ASSETS.stats.firepower;
    case 'heatPerActivation':
    case 'coolingPerSecond':
      return MECA_MARKET_UI_ASSETS.stats.cooling;
    case 'energyUsed':
    case 'energyCapacity':
      return MECA_MARKET_UI_ASSETS.stats.reactor;
    default:
      return MECA_MARKET_UI_ASSETS.stats.target;
  }
}

export function resolveSubsystemAssetIcon(kind: string): string {
  switch (kind) {
    case 'ELECTRIC_ARC':
      return MECA_MARKET_UI_ASSETS.stats.electric;
    case 'HOMING_MISSILE':
      return MECA_MARKET_UI_ASSETS.stats.missile;
    case 'AUTO_TURRET':
      return MECA_MARKET_UI_ASSETS.stats.turret;
    case 'THRUSTER_VFX':
      return MECA_MARKET_UI_ASSETS.stats.mobility;
    case 'REACTIVE_ARMOR':
      return MECA_MARKET_UI_ASSETS.stats.defense;
    case 'COOLING_CORE':
      return MECA_MARKET_UI_ASSETS.stats.cooling;
    default:
      return MECA_MARKET_UI_ASSETS.stats.radar;
  }
}
