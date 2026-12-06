import React from 'react';
import {
  getAuxiliarySkillIconSpec,
  getSpecialAbilityIconSpec,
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
      src={UI_ICON_ASSETS[name]}
      alt={alt}
      aria-hidden={alt === ''}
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
        <UiIcon
          name={locked ? 'LOCK' : 'BOLT'}
          size={Math.max(12, Math.round(size * 0.46))}
          className={locked ? 'opacity-50' : 'opacity-45'}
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
        src={spec.url}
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
  readonly variant?: 'hud' | 'modal' | 'modal-header-line';
  readonly children: React.ReactNode;
}

/**
 * Contenedor con el marco estelar verde-menta del kit UI (Card_X3 / Card_X2)
 * escalado limpiamente con 9-slice para mantener esquinas y brillo nítidos en cualquier proporción.
 */
export const SciFiPanel: React.FC<SciFiPanelProps> = ({
  variant = 'hud',
  className = '',
  style,
  children,
  ...rest
}) => {
  const frameUrl =
    variant === 'modal-header-line'
      ? UI_CHROME_ASSETS.CARD_MODAL
      : UI_CHROME_ASSETS.CARD_PANEL;

  const isModal = variant !== 'hud';

  return (
    <div
      className={`relative rounded-xl ${className}`}
      style={{
        backgroundColor: 'rgba(4, 15, 17, 0.88)',
        borderStyle: 'solid',
        borderWidth: isModal ? '2px' : '1.5px',
        borderColor: 'transparent',
        borderImageSource: `url("${frameUrl}")`,
        borderImageSlice: isModal ? '44 fill' : '38 fill',
        borderImageWidth: isModal ? '24px' : '15px',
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

  return (
    <button
      type="button"
      disabled={disabled}
      className={`scifi-btn relative inline-flex items-center justify-center gap-1.5 font-semibold tracking-wide whitespace-nowrap transition-transform duration-150 active:scale-[0.98] cursor-pointer disabled:cursor-not-allowed ${
        active ? 'scifi-btn--active text-emerald-100' : 'text-teal-50'
      } ${disabled ? 'text-slate-400' : ''} ${sizeClass} ${className}`}
      style={{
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
        src={spriteUrl}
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
  readonly thresholdMarkerPercent?: number;
}

/**
 * Barra de progreso inspirada en Bar_1 + Slider_1 con acabado sci-fi de alto contraste.
 */
export const SciFiBar: React.FC<SciFiBarProps> = ({
  percent,
  heightClass = 'h-2',
  fillClassName = 'bg-teal-400',
  useMintSpriteFill = false,
  thresholdMarkerPercent,
}) => {
  const clamped = Math.min(100, Math.max(0, percent));

  return (
    <div
      className={`relative w-full ${heightClass} rounded-full bg-[#041113] border border-teal-500/30 overflow-hidden shadow-inner`}
    >
      <div
        className={`h-full rounded-full transition-all duration-100 ${
          useMintSpriteFill ? '' : fillClassName
        }`}
        style={{
          width: `${clamped}%`,
          ...(useMintSpriteFill
            ? {
                backgroundImage: `linear-gradient(90deg, #14b8a6 0%, #5eead4 65%, #a7f3d0 100%)`,
                boxShadow: '0 0 10px rgba(94, 234, 212, 0.55)',
              }
            : {}),
        }}
      />
      {thresholdMarkerPercent !== undefined && (
        <div
          className="absolute top-0 bottom-0 w-0.5 bg-yellow-300/85"
          style={{ left: `${thresholdMarkerPercent}%` }}
        />
      )}
    </div>
  );
};
