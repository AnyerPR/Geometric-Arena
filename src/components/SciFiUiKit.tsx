import React, { useEffect } from 'react';
import {
  getAuxiliarySkillIconSpec,
  getSciFiButtonCssVars,
  getSciFiSurfaceCssVars,
  getSpecialAbilityIconSpec,
  GREEN_PACK_BADGE_ICONS,
  GREEN_PACK_CHROME_ASSETS,
  GreenBadgeIconName,
  preloadSciFiButtonSprites,
  resolvePublicAssetUrl,
  UI_CHROME_ASSETS,
  UI_ICON_ASSETS,
  UiIconName,
} from '../game/config/UiAssetsConfig';
import { SpecialAbilityKind } from '../game/types/GameTypes';

interface UiIconProps {
  readonly name: UiIconName;
  readonly alt?: string;
  readonly size?: number;
  readonly className?: string;
  readonly filter?: string;
}

/**
 * Icono de interfaz vectorial/sprite del pack sci-fi menta (01..35).
 */
export const UiIcon: React.FC<UiIconProps> = ({
  name,
  alt = '',
  size = 14,
  className = '',
  filter,
}) => {
  return (
    <img
      src={resolvePublicAssetUrl(UI_ICON_ASSETS[name])}
      alt={alt}
      aria-hidden={alt === ''}
      data-ui-hover="true"
      referrerPolicy="no-referrer"
      draggable={false}
      width={size}
      height={size}
      className={`inline-block shrink-0 object-contain select-none ${className}`}
      style={{
        width: size,
        height: size,
        filter,
      }}
    />
  );
};

export type GreenBadgeTone =
  | 'emerald'
  | 'cyan'
  | 'amber'
  | 'violet'
  | 'rose'
  | 'slate';

const GREEN_BADGE_TONE_FILTERS: Readonly<Record<GreenBadgeTone, string>> = {
  emerald: 'saturate(1.08) brightness(0.98) drop-shadow(0 2px 6px rgba(16,185,129,0.28))',
  cyan: 'hue-rotate(48deg) saturate(1.22) brightness(1.02) drop-shadow(0 2px 6px rgba(34,211,238,0.3))',
  amber: 'hue-rotate(-78deg) saturate(1.38) brightness(1.04) drop-shadow(0 2px 6px rgba(245,158,11,0.28))',
  violet: 'hue-rotate(142deg) saturate(1.25) brightness(1.02) drop-shadow(0 2px 6px rgba(167,139,250,0.3))',
  rose: 'hue-rotate(-132deg) saturate(1.32) brightness(1.0) drop-shadow(0 2px 6px rgba(244,63,94,0.28))',
  slate: 'grayscale(0.75) brightness(0.84) contrast(1.05)',
};

interface GreenBadgeIconProps {
  readonly name: GreenBadgeIconName;
  readonly tone?: GreenBadgeTone;
  readonly alt?: string;
  readonly size?: number;
  readonly className?: string;
}

/**
 * Insignia vectorial enmarcada del nuevo pack Green UI (*__3_Green.png, 63×63px).
 * Aporta iconos de alto contraste (glifo blanco sobre marco esmeralda/táctico).
 */
export const GreenBadgeIcon: React.FC<GreenBadgeIconProps> = ({
  name,
  tone = 'emerald',
  alt = '',
  size = 24,
  className = '',
}) => {
  return (
    <img
      src={resolvePublicAssetUrl(GREEN_PACK_BADGE_ICONS[name])}
      alt={alt}
      aria-hidden={alt === ''}
      data-ui-hover="true"
      referrerPolicy="no-referrer"
      draggable={false}
      width={size}
      height={size}
      className={`inline-block shrink-0 object-contain select-none ${className}`}
      style={{
        width: size,
        height: size,
        filter: GREEN_BADGE_TONE_FILTERS[tone],
      }}
    />
  );
};

interface TacticalPipsProps {
  readonly filled: number;
  readonly total: number;
  readonly variant?: 'dots' | 'hearts' | 'stars';
  readonly size?: number;
  readonly tone?: GreenBadgeTone;
  readonly className?: string;
  readonly ariaLabel?: string;
}

/**
 * Indicador táctico de puntos, corazones o estrellas usando los sprites reales
 * POINTGreen / POINT_NOTGreen, LiveGreen / Live_NotGreen y StarGreen.
 */
export const TacticalPips: React.FC<TacticalPipsProps> = ({
  filled,
  total,
  variant = 'dots',
  size = 12,
  tone = 'emerald',
  className = '',
  ariaLabel,
}) => {
  const safeTotal = Math.max(1, Math.min(12, Math.round(total)));
  const safeFilled = Math.max(0, Math.min(safeTotal, Math.round(filled)));

  const activeSrc =
    variant === 'hearts'
      ? GREEN_PACK_CHROME_ASSETS.HEART_ACTIVE
      : variant === 'stars'
        ? GREEN_PACK_CHROME_ASSETS.STAR_BADGE
        : GREEN_PACK_CHROME_ASSETS.PIP_ACTIVE;

  const inactiveSrc =
    variant === 'hearts'
      ? GREEN_PACK_CHROME_ASSETS.HEART_EMPTY
      : variant === 'stars'
        ? GREEN_PACK_CHROME_ASSETS.STAR_BADGE
        : GREEN_PACK_CHROME_ASSETS.PIP_INACTIVE;

  const activeFilter =
    variant === 'hearts' && tone === 'rose'
      ? 'hue-rotate(-130deg) saturate(1.45) brightness(1.02)'
      : variant === 'stars' && tone === 'amber'
        ? 'hue-rotate(-78deg) saturate(1.55) brightness(1.08)'
        : tone === 'cyan'
          ? 'hue-rotate(48deg) saturate(1.25) brightness(1.05)'
          : tone === 'violet'
            ? 'hue-rotate(142deg) saturate(1.25) brightness(1.05)'
            : tone === 'amber'
              ? 'hue-rotate(-78deg) saturate(1.45) brightness(1.05)'
              : tone === 'rose'
                ? 'hue-rotate(-132deg) saturate(1.4) brightness(1.0)'
                : undefined;

  return (
    <span
      className={`inline-flex items-center gap-1 select-none ${className}`}
      aria-label={ariaLabel}
      aria-hidden={!ariaLabel}
    >
      {Array.from({ length: safeTotal }).map((_, idx) => {
        const isActive = idx < safeFilled;
        return (
          <img
            key={idx}
            src={resolvePublicAssetUrl(isActive ? activeSrc : inactiveSrc)}
            alt=""
            aria-hidden="true"
            referrerPolicy="no-referrer"
            draggable={false}
            width={size}
            height={size}
            className={`object-contain shrink-0 transition-opacity duration-150 ${
              isActive
                ? 'opacity-100'
                : variant === 'stars'
                  ? 'opacity-25 grayscale'
                  : 'opacity-55'
            }`}
            style={{
              width: size,
              height: size,
              filter: isActive ? activeFilter : undefined,
            }}
          />
        );
      })}
    </span>
  );
};

interface SciFiSwitchProps {
  readonly checked: boolean;
  readonly disabled?: boolean;
  readonly onChange: () => void;
  readonly label: string;
  readonly description?: string;
}

/**
 * Interruptor táctico deslizante con los sprites reales Switch_2Green + Switch_2_BtnGreen.
 */
export const SciFiSwitch: React.FC<SciFiSwitchProps> = ({
  checked,
  disabled = false,
  onChange,
  label,
  description,
}) => {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      disabled={disabled}
      onClick={onChange}
      className={`w-full flex items-center justify-between gap-3 px-3 py-2 rounded-lg bg-[#051518]/88 border transition-colors text-left cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed ${
        checked
          ? 'border-emerald-400/55 hover:border-emerald-300/85'
          : 'border-teal-950 hover:border-teal-700/60'
      }`}
    >
      <div className="min-w-0">
        <span className="block text-xs font-semibold text-teal-50 truncate">
          {label}
        </span>
        {description && (
          <span className="block text-[10px] text-teal-200/65 truncate">
            {description}
          </span>
        )}
      </div>

      <span
        aria-hidden="true"
        className="relative inline-flex items-center shrink-0 w-[44px] h-[23px] rounded-full transition-all duration-150"
        style={{
          backgroundImage: `url("${resolvePublicAssetUrl(GREEN_PACK_CHROME_ASSETS.SWITCH_TRACK_ROUND)}")`,
          backgroundSize: '100% 100%',
          filter: checked
            ? 'saturate(1.15) brightness(0.92) drop-shadow(0 0 6px rgba(52,211,153,0.4))'
            : 'grayscale(0.85) brightness(0.58)',
        }}
      >
        <img
          src={resolvePublicAssetUrl(GREEN_PACK_CHROME_ASSETS.SWITCH_THUMB_ROUND)}
          alt=""
          referrerPolicy="no-referrer"
          draggable={false}
          className="absolute top-[2px] w-[24px] h-[18px] object-contain transition-transform duration-150"
          style={{
            transform: checked ? 'translateX(18px)' : 'translateX(2px)',
          }}
        />
      </span>
    </button>
  );
};

interface SkillArtIconProps {
  readonly skillId?: string | null;
  readonly abilityKind?: SpecialAbilityKind | null;
  readonly alt?: string;
  readonly size?: number;
  readonly dimmed?: boolean;
  readonly active?: boolean;
  readonly locked?: boolean;
  readonly className?: string;
}

/**
 * Icono artístico 64×64 para habilidades auxiliares [1]/[2], habilidades únicas de jefes
 * y habilidades originales de evolución [ESPACIO].
 */
export const SkillArtIcon: React.FC<SkillArtIconProps> = ({
  skillId,
  abilityKind,
  alt = '',
  size = 34,
  dimmed = false,
  active = false,
  locked = false,
  className = '',
}) => {
  const spec = skillId
    ? getAuxiliarySkillIconSpec(skillId)
    : abilityKind
      ? getSpecialAbilityIconSpec(abilityKind)
      : null;

  if (locked || !spec) {
    return (
      <span
        className={`inline-flex items-center justify-center rounded-lg bg-[#051214]/90 border border-teal-500/25 shrink-0 ${className}`}
        style={{ width: size, height: size }}
      >
        <GreenBadgeIcon
          name={locked ? 'PADLOCK' : 'ENERGY'}
          tone={locked ? 'slate' : 'emerald'}
          size={Math.max(14, Math.round(size * 0.62))}
          className={locked ? 'opacity-65' : 'opacity-60'}
        />
      </span>
    );
  }

  return (
    <span
      className={`relative inline-flex items-center justify-center rounded-lg overflow-hidden shrink-0 transition-transform duration-150 ${
        active ? 'scale-105' : ''
      } ${className}`}
      style={{
        width: size,
        height: size,
        border: `1.5px solid ${active ? '#5eead4' : spec.ringColor}`,
        boxShadow: active
          ? `0 0 12px ${spec.ringColor}, inset 0 0 8px rgba(94, 234, 212, 0.35)`
          : `0 0 8px ${spec.ringColor.replace('0.7', '0.28')}`,
        backgroundColor: '#050c12',
      }}
    >
      <img
        src={resolvePublicAssetUrl(spec.url)}
        alt={alt}
        aria-hidden={alt === ''}
        referrerPolicy="no-referrer"
        draggable={false}
        className="w-full h-full object-cover select-none"
        style={{
          filter: dimmed
            ? `${spec.filter ?? ''} grayscale(0.65) brightness(0.62)`
            : spec.filter,
        }}
      />
    </span>
  );
};

interface SciFiPanelProps extends React.HTMLAttributes<HTMLDivElement> {
  readonly variant?:
    | 'hud'
    | 'modal'
    | 'modal-header-line'
    | 'modal-header-slot'
    | 'bar';
  readonly children: React.ReactNode;
}

/**
 * Contenedor con el marco estelar verde-menta del kit UI (`Card_X102`, `Card_X101`, `Card_X100`, `Panel`).
 *
 * Anti-estiramiento:
 * - El fondo estelar/destello usa `background-size: cover` (relación de aspecto 100% preservada,
 *   sin deformar estrellas ni destellos en tarjetas altas o franjas anchas).
 * - El marco luminoso usa 9-slice SOLO en el borde (sin `fill`), manteniendo esquinas nítidas
 *   y grosor uniforme a cualquier proporción.
 * - La variante `bar` usa `Panel.png` (1001×73) para barras horizontales anchas sin deformación.
 */
export const SciFiPanel: React.FC<SciFiPanelProps> = ({
  variant = 'hud',
  className = '',
  style,
  children,
  ...rest
}) => {
  useEffect(() => {
    preloadSciFiButtonSprites();
  }, []);

  const surfaceVars = getSciFiSurfaceCssVars();

  if (variant === 'bar') {
    const barUrl = resolvePublicAssetUrl(UI_CHROME_ASSETS.HEADER_BAR);
    return (
      <div
        className={`relative rounded-xl ${className}`}
        style={{
          ...(surfaceVars as unknown as React.CSSProperties),
          backgroundColor: 'rgba(4, 17, 21, 0.92)',
          borderStyle: 'solid',
          borderWidth: '1.5px',
          borderColor: 'transparent',
          borderImageSource: `url("${barUrl}")`,
          borderImageSlice: '14 28 14 28 fill',
          borderImageWidth: '10px 20px',
          borderImageRepeat: 'stretch',
          boxShadow:
            '0 10px 26px rgba(0, 0, 0, 0.56), 0 0 14px rgba(45, 212, 191, 0.12)',
          ...style,
        }}
        {...rest}
      >
        {children}
      </div>
    );
  }

  const backdropAsset =
    variant === 'modal-header-slot'
      ? UI_CHROME_ASSETS.CARD_HEADER_SLOT
      : variant === 'modal-header-line'
        ? UI_CHROME_ASSETS.CARD_HEADER_GLOW
        : UI_CHROME_ASSETS.CARD_CLEAN;

  const borderUrl = resolvePublicAssetUrl(UI_CHROME_ASSETS.CARD_CLEAN);
  const backdropUrl = resolvePublicAssetUrl(backdropAsset);
  const isModal = variant !== 'hud';
  const anchorTop =
    variant === 'modal-header-line' || variant === 'modal-header-slot';

  return (
    <div
      className={`relative rounded-xl ${className}`}
      style={{
        ...(surfaceVars as unknown as React.CSSProperties),
        backgroundColor: 'rgba(4, 15, 17, 0.94)',
        backgroundImage: `url("${backdropUrl}")`,
        backgroundSize: 'cover',
        backgroundPosition: anchorTop ? 'center top' : 'center center',
        backgroundRepeat: 'no-repeat',
        backgroundClip: 'padding-box',
        borderStyle: 'solid',
        borderWidth: isModal ? '2px' : '1.5px',
        borderColor: 'transparent',
        borderImageSource: `url("${borderUrl}")`,
        borderImageSlice: isModal ? '34' : '28',
        borderImageWidth: isModal ? '16px' : '12px',
        borderImageRepeat: 'stretch',
        boxShadow: isModal
          ? '0 22px 55px rgba(0, 0, 0, 0.72), 0 0 24px rgba(45, 212, 191, 0.16)'
          : '0 10px 28px rgba(0, 0, 0, 0.58), 0 0 14px rgba(45, 212, 191, 0.12)',
        ...style,
      }}
      {...rest}
    >
      {children}
    </div>
  );
};

interface SciFiHeaderStripProps extends React.HTMLAttributes<HTMLDivElement> {
  readonly children: React.ReactNode;
}

/**
 * Franja horizontal estilizada con `Panel.png` (1001×73) para cabeceras de modales,
 * barras de pestañas y encabezados de tabla sin deformar imágenes de tarjetas.
 */
export const SciFiHeaderStrip: React.FC<SciFiHeaderStripProps> = ({
  className = '',
  style,
  children,
  ...rest
}) => {
  useEffect(() => {
    preloadSciFiButtonSprites();
  }, []);

  const surfaceVars = getSciFiSurfaceCssVars();

  return (
    <div
      className={`scifi-header-bar ${className}`}
      style={{
        ...(surfaceVars as unknown as React.CSSProperties),
        ...style,
      }}
      {...rest}
    >
      {children}
    </div>
  );
};

interface SciFiGlassTileProps extends React.HTMLAttributes<HTMLDivElement> {
  readonly interactive?: boolean;
  readonly selected?: boolean;
  readonly children: React.ReactNode;
}

/**
 * Loseta táctica de cristal usando `Button_Normal` / `Button_Hover` (146×146)
 * en 9-slice limpio, ideal para tarjetas de logros, métricas, identidad y artículos.
 */
export const SciFiGlassTile: React.FC<SciFiGlassTileProps> = ({
  interactive = false,
  selected = false,
  className = '',
  style,
  children,
  ...rest
}) => {
  useEffect(() => {
    preloadSciFiButtonSprites();
  }, []);

  const surfaceVars = getSciFiSurfaceCssVars();

  return (
    <div
      className={`scifi-tile ${interactive ? 'scifi-tile--interactive' : ''} ${
        selected ? 'scifi-tile--selected' : ''
      } ${className}`}
      style={{
        ...(surfaceVars as unknown as React.CSSProperties),
        ...style,
      }}
      {...rest}
    >
      {children}
    </div>
  );
};

interface SciFiButtonProps
  extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  readonly size?: 'sm' | 'md' | 'lg';
  readonly active?: boolean;
  readonly tone?: 'mint' | 'amber' | 'violet' | 'rose';
}

/**
 * Botón interactivo que utiliza los sprites reales Button_Normal / Button_Hover / Button_Active / Button_Disable.
 */
export const SciFiButton: React.FC<SciFiButtonProps> = ({
  size = 'md',
  active = false,
  tone = 'mint',
  className = '',
  disabled = false,
  children,
  style,
  ...rest
}) => {
  const sizeClass =
    size === 'sm'
      ? 'px-3 py-1.5 text-[11px] min-h-[32px]'
      : size === 'lg'
        ? 'px-5 py-3 text-sm min-h-[46px]'
        : 'px-4 py-2 text-xs min-h-[38px]';

  const toneFilter =
    disabled
      ? undefined
      : tone === 'amber'
        ? 'hue-rotate(-128deg) saturate(1.35) brightness(1.04)'
        : tone === 'violet'
          ? 'hue-rotate(102deg) saturate(1.25) brightness(1.05)'
          : tone === 'rose'
            ? 'hue-rotate(-175deg) saturate(1.35) brightness(1.02)'
            : undefined;

  useEffect(() => {
    preloadSciFiButtonSprites();
  }, []);

  const buttonSpriteVars = getSciFiButtonCssVars();

  return (
    <button
      type="button"
      disabled={disabled}
      className={`scifi-btn relative inline-flex items-center justify-center gap-1.5 font-semibold tracking-wide whitespace-nowrap transition-transform duration-150 active:scale-[0.98] cursor-pointer disabled:cursor-not-allowed ${
        active ? 'scifi-btn--active text-emerald-100' : 'text-teal-50'
      } ${disabled ? 'text-slate-400' : ''} ${sizeClass} ${className}`}
      style={{
        ...(buttonSpriteVars as unknown as React.CSSProperties),
        ...(toneFilter
          ? ({ '--scifi-btn-filter': toneFilter } as React.CSSProperties)
          : {}),
        ...style,
      }}
      {...rest}
    >
      <span className="relative z-10 inline-flex items-center justify-center gap-1.5">
        {children}
      </span>
    </button>
  );
};

interface SciFiCheckboxProps {
  readonly checked: boolean;
  readonly disabled?: boolean;
  readonly onChange: () => void;
  readonly label: string;
  readonly description?: string;
}

/**
 * Checkbox funcional con los sprites reales CheckBox_True / CheckBox_False / CheckBox_Disabled.
 */
export const SciFiCheckbox: React.FC<SciFiCheckboxProps> = ({
  checked,
  disabled = false,
  onChange,
  label,
  description,
}) => {
  const spriteUrl = disabled
    ? UI_CHROME_ASSETS.CHECKBOX_DISABLED
    : checked
      ? UI_CHROME_ASSETS.CHECKBOX_TRUE
      : UI_CHROME_ASSETS.CHECKBOX_FALSE;

  return (
    <button
      type="button"
      role="checkbox"
      aria-checked={checked}
      disabled={disabled}
      onClick={onChange}
      className={`w-full flex items-center justify-between gap-3 px-3 py-2 rounded-lg bg-[#051518]/85 border transition-colors text-left cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed ${
        checked
          ? 'border-teal-400/50 hover:border-teal-300/80'
          : 'border-teal-950 hover:border-teal-700/60'
      }`}
    >
      <div className="min-w-0">
        <span className="block text-xs font-semibold text-teal-50 truncate">
          {label}
        </span>
        {description && (
          <span className="block text-[10px] text-teal-200/65 truncate">
            {description}
          </span>
        )}
      </div>
      <img
        src={resolvePublicAssetUrl(spriteUrl)}
        alt=""
        aria-hidden="true"
        referrerPolicy="no-referrer"
        draggable={false}
        width={22}
        height={22}
        className="w-[22px] h-[22px] shrink-0 object-contain select-none"
      />
    </button>
  );
};

interface SciFiBarProps {
  readonly percent: number;
  readonly heightClass?: string;
  readonly fillClassName?: string;
  readonly useMintSpriteFill?: boolean;
  readonly segmented?: boolean;
  readonly thresholdMarkerPercent?: number;
}

/**
 * Barra de progreso táctica con soporte para acabado segmentado (BqBarGreen + BarGreen)
 * y brillo superior para máxima legibilidad en el HUD de combate y menús.
 */
export const SciFiBar: React.FC<SciFiBarProps> = ({
  percent,
  heightClass = 'h-2',
  fillClassName = 'bg-teal-400',
  useMintSpriteFill = false,
  segmented = false,
  thresholdMarkerPercent,
}) => {
  const clamped = Math.min(100, Math.max(0, percent));

  return (
    <div
      className={`relative w-full ${heightClass} rounded-full bg-[#041113] border border-teal-500/35 overflow-hidden shadow-inner`}
    >
      <div
        className={`relative h-full rounded-full transition-all duration-100 ${
          useMintSpriteFill ? '' : fillClassName
        }`}
        style={{
          width: `${clamped}%`,
          ...(useMintSpriteFill
            ? {
                backgroundImage: `url("${resolvePublicAssetUrl(GREEN_PACK_CHROME_ASSETS.BAR_FILL_GREEN)}"), linear-gradient(90deg, #10b981 0%, #34d399 65%, #a7f3d0 100%)`,
                backgroundSize: '100% 100%',
                backgroundBlendMode: 'soft-light',
                boxShadow: '0 0 10px rgba(52, 211, 153, 0.5)',
              }
            : {}),
        }}
      >
        {/* Brillo táctico superior sutil */}
        <span
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-0 top-0 h-[42%] bg-white/22 rounded-t-full"
        />
      </div>

      {/* Superposición de segmentos inspirada en BqBarGreen (10 divisiones limpias) */}
      {segmented && (
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 opacity-35 mix-blend-overlay"
          style={{
            backgroundImage: `url("${resolvePublicAssetUrl(GREEN_PACK_CHROME_ASSETS.BAR_SEGMENTED_TRACK)}")`,
            backgroundSize: '100% 100%',
          }}
        />
      )}

      {thresholdMarkerPercent !== undefined && (
        <div
          className="absolute top-0 bottom-0 w-0.5 bg-yellow-300/90 shadow-[0_0_6px_rgba(253,224,71,0.8)]"
          style={{ left: `${thresholdMarkerPercent}%` }}
        />
      )}
    </div>
  );
};

