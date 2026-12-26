import React, { useId, useMemo } from 'react';
import { EVOLUTION_DEFINITIONS } from '../../shared/config/EvolutionConfig';
import { getMecaComponent } from '../../shared/config/MecaCatalogConfig';
import type { MecaPurchaseItemKind } from '../../shared/meca/MecaPersistence';
import { resolveMecaCombatProfile } from '../../shared/meca/MecaStatResolver';
import {
  MECA_VISUAL_MODULE_SPECS,
  buildMecaRenderPlan,
  polygonPointsToSvgAttr,
  resolveMecaVisualPalette,
  type MecaRenderedSlotModule,
  type MecaRenderedWeaponVisual,
  type MecaVisualPalette,
} from '../game/rendering/MecaRenderer';
import {
  getMecaThumbnailDescriptor,
  verifyThumbnailCatalogCoverage,
  type MecaThumbnailDescriptor,
} from '../game/rendering/MecaMarketPreviewHelper';
import {
  SLOT_ANCHOR_COLORS,
  renderSlotModuleSvg,
  renderWeaponSvg,
} from './MecaShipPreviewSvg';

export {
  getMecaThumbnailDescriptor,
  verifyThumbnailCatalogCoverage,
  type MecaThumbnailDescriptor,
};

export interface MecaItemThumbnailSvgProps {
  readonly itemKind: MecaPurchaseItemKind;
  readonly itemId: string;
  readonly skinId?: string | null;
  readonly size?: number;
  readonly className?: string;
}

const DEFAULT_THUMBNAIL_EVOLUTION = EVOLUTION_DEFINITIONS[0];

function buildBareChassisPlan(chassisId: string, skinId: string | null) {
  const profile = resolveMecaCombatProfile({
    evolution: DEFAULT_THUMBNAIL_EVOLUTION,
    preset: {
      id: 'meca_thumb',
      name: 'Miniatura',
      chassisId,
      slots: [],
      updatedAt: 0,
    },
    gameMode: 'SURVIVAL_OFFLINE',
    ownership: { enforceOwnership: false },
  });
  return buildMecaRenderPlan(profile, {
    evolution: DEFAULT_THUMBNAIL_EVOLUTION,
    skinId,
  });
}

function buildWeaponThumbnailVisual(
  componentId: string,
  palette: MecaVisualPalette
): MecaRenderedWeaponVisual | null {
  const component = getMecaComponent(componentId);
  if (!component || component.slotType !== 'WEAPON') return null;
  const spec = MECA_VISUAL_MODULE_SPECS[component.visualModuleId];
  if (!spec) return null;

  const wSpec = component.weaponSpec;
  const hullBaseR = 27;
  const length = wSpec
    ? Math.max(26, Math.min(40, wSpec.barrelLengthNorm * hullBaseR))
    : 32;
  const width = wSpec
    ? Math.max(10, Math.min(18, wSpec.barrelWidthNorm * hullBaseR))
    : 12;

  return {
    slotId: `thumb-${component.id}`,
    componentId: component.id,
    visualModuleId: component.visualModuleId,
    source: 'MECA_COMPONENT',
    mount: {
      slotId: `thumb-${component.id}`,
      offsetX: -length * 0.44,
      offsetY: 0,
      length,
      width,
      angleOffsetRad: 0,
      recoilDistance: wSpec?.recoilDistancePx ?? 2.5,
      cooldownMs: wSpec?.baseCooldownMs ?? 250,
    },
    primaryHex: spec.primaryHex,
    secondaryHex: spec.secondaryHex,
    glowHex: spec.glowHex ?? palette.accentHex,
  };
}

function buildModuleThumbnailVisual(componentId: string): MecaRenderedSlotModule | null {
  const component = getMecaComponent(componentId);
  if (!component || component.slotType === 'WEAPON') return null;
  const spec = MECA_VISUAL_MODULE_SPECS[component.visualModuleId];
  if (!spec) return null;

  return {
    slotId: `thumb-${component.id}`,
    slotType: component.slotType,
    componentId: component.id,
    componentName: component.name,
    visualModuleId: component.visualModuleId,
    offsetX: 0,
    offsetY: 0,
    angleOffsetRad: 0,
    visualLayer: 'OVER',
    spec,
    isWeaponMount: false,
  };
}

/**
 * Miniatura SVG vectorial memoizada para cualquier chasis o componente de MECA UNION.
 * Reutiliza exactamente los polígonos, estilos y primitivos SVG de `MecaRenderer.ts`
 * y `MecaShipPreviewSvg.tsx` sin duplicar geometría ni usar sprites externos.
 */
export const MecaItemThumbnailSvg: React.FC<MecaItemThumbnailSvgProps> = React.memo(
  ({ itemKind, itemId, skinId = null, size = 56, className = '' }) => {
    const uid = useId().replace(/:/g, '');
    const descriptor = useMemo(
      () => getMecaThumbnailDescriptor(itemKind, itemId),
      [itemKind, itemId]
    );

    const chassisPlan = useMemo(() => {
      if (itemKind !== 'chassis') return null;
      return buildBareChassisPlan(itemId, skinId);
    }, [itemKind, itemId, skinId]);

    const componentPalette = useMemo(
      () => resolveMecaVisualPalette(DEFAULT_THUMBNAIL_EVOLUTION, skinId, null),
      [skinId]
    );

    const weaponVisual = useMemo(() => {
      if (itemKind !== 'component') return null;
      return buildWeaponThumbnailVisual(itemId, componentPalette);
    }, [itemKind, itemId, componentPalette]);

    const moduleVisual = useMemo(() => {
      if (itemKind !== 'component') return null;
      return buildModuleThumbnailVisual(itemId);
    }, [itemKind, itemId]);

    if (!descriptor) {
      return null;
    }

    if (itemKind === 'chassis' && chassisPlan && chassisPlan.hullPolygonPx) {
      const hullR = chassisPlan.hullRadiusPx;
      const vbR = Math.ceil(hullR * 1.48);
      const vb = `${-vbR} ${-vbR} ${vbR * 2} ${vbR * 2}`;
      const trimHex = chassisPlan.palette.chassisTrimHex;

      return (
        <svg
          width={size}
          height={size}
          viewBox={vb}
          className={className}
          role="img"
          aria-label={`Miniatura chasis ${descriptor.name}`}
          data-testid={`meca-thumb-${itemId}`}
        >
          <defs>
            <radialGradient id={`mthumb-bg-${uid}`} cx="50%" cy="50%" r="50%">
              <stop offset="0%" stopColor={trimHex} stopOpacity="0.26" />
              <stop offset="100%" stopColor={trimHex} stopOpacity="0" />
            </radialGradient>
          </defs>
          <circle cx={0} cy={0} r={vbR * 0.92} fill={`url(#mthumb-bg-${uid})`} />

          <g transform="rotate(-18)">
            <polygon
              points={polygonPointsToSvgAttr(chassisPlan.hullPolygonPx)}
              fill={chassisPlan.palette.fillHex}
              stroke={chassisPlan.palette.strokeHex}
              strokeWidth={2.4}
              strokeLinejoin="round"
            />
            {chassisPlan.armorPlatePolygonsPx.map((plate, idx) => (
              <polygon
                key={`tp-${idx}`}
                points={polygonPointsToSvgAttr(plate)}
                fill={chassisPlan.palette.chassisPlateFillHex}
                fillOpacity={chassisPlan.chassisStyle?.plateOpacity ?? 0.85}
                stroke={trimHex}
                strokeOpacity={0.72}
                strokeWidth={1.15}
                strokeLinejoin="round"
              />
            ))}
            {chassisPlan.chassisStyle?.seamLinesNorm.map(([a, b], idx) => (
              <line
                key={`ts-${idx}`}
                x1={(a.x * hullR).toFixed(2)}
                y1={(a.y * hullR).toFixed(2)}
                x2={(b.x * hullR).toFixed(2)}
                y2={(b.y * hullR).toFixed(2)}
                stroke={chassisPlan.palette.strokeHex}
                strokeOpacity={0.34}
                strokeWidth={1.0}
              />
            ))}
            {chassisPlan.innerCorePolygonPx && (
              <polygon
                points={polygonPointsToSvgAttr(chassisPlan.innerCorePolygonPx)}
                fill={chassisPlan.palette.innerCoreHex}
                stroke={chassisPlan.palette.accentHex}
                strokeWidth={1.4}
                strokeLinejoin="round"
              />
            )}
            {chassisPlan.slotModules.map((slot) => (
              <circle
                key={`tanchor-${slot.slotId}`}
                cx={slot.offsetX.toFixed(2)}
                cy={slot.offsetY.toFixed(2)}
                r={2.5}
                fill={SLOT_ANCHOR_COLORS[slot.slotType]}
                fillOpacity={0.85}
                stroke="#020617"
                strokeWidth={0.8}
              />
            ))}
          </g>
        </svg>
      );
    }

    if (weaponVisual) {
      return (
        <svg
          width={size}
          height={size}
          viewBox="-26 -26 52 52"
          className={className}
          role="img"
          aria-label={`Miniatura arma ${descriptor.name}`}
          data-testid={`meca-thumb-${itemId}`}
        >
          <defs>
            <radialGradient id={`mthumb-w-${uid}`} cx="50%" cy="50%" r="50%">
              <stop offset="0%" stopColor={descriptor.accentHex} stopOpacity="0.28" />
              <stop offset="100%" stopColor={descriptor.accentHex} stopOpacity="0" />
            </radialGradient>
          </defs>
          <circle cx={0} cy={0} r={23} fill={`url(#mthumb-w-${uid})`} />
          <g transform="rotate(-24) scale(1.04)">
            {renderWeaponSvg(weaponVisual, componentPalette)}
          </g>
        </svg>
      );
    }

    if (moduleVisual) {
      const isThruster = moduleVisual.slotType === 'THRUSTER';
      const moduleTransform = isThruster
        ? 'translate(-4, 0) rotate(-18) scale(1.25)'
        : 'rotate(-12) scale(1.42)';

      return (
        <svg
          width={size}
          height={size}
          viewBox="-24 -24 48 48"
          className={className}
          role="img"
          aria-label={`Miniatura componente ${descriptor.name}`}
          data-testid={`meca-thumb-${itemId}`}
        >
          <defs>
            <radialGradient id={`mthumb-m-${uid}`} cx="50%" cy="50%" r="50%">
              <stop offset="0%" stopColor={descriptor.accentHex} stopOpacity="0.28" />
              <stop offset="100%" stopColor={descriptor.accentHex} stopOpacity="0" />
            </radialGradient>
          </defs>
          <circle cx={0} cy={0} r={21} fill={`url(#mthumb-m-${uid})`} />
          <g transform={moduleTransform}>{renderSlotModuleSvg(moduleVisual, 27)}</g>
        </svg>
      );
    }

    return null;
  }
);

MecaItemThumbnailSvg.displayName = 'MecaItemThumbnailSvg';
