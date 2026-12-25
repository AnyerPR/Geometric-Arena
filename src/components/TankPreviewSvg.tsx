import React from 'react';
import {
  EvolutionDefinitionSpec,
  GeometricHullSpec,
} from '../game/types/GameTypes';
import { applySkinPaletteToHullSpec } from '../game/systems/PlayerCosmeticStore';
import { SHIP_SKINS_BY_ID } from '../../shared/config/CosmeticsAndRankingConfig';

interface TankPreviewSvgProps {
  readonly evolution: EvolutionDefinitionSpec;
  readonly size?: number;
  readonly className?: string;
  readonly skinId?: string | null;
  readonly showThrusterFx?: boolean;
}

export function hexNumberToCss(color: number): string {
  return `#${color.toString(16).padStart(6, '0')}`;
}

function buildPolygonPoints(
  sides: number,
  radius: number,
  rotationOffsetRad: number = 0
): string {
  const pts: string[] = [];
  for (let i = 0; i < sides; i++) {
    const angle = (i * 2 * Math.PI) / sides + rotationOffsetRad;
    const x = Math.cos(angle) * radius;
    const y = Math.sin(angle) * radius;
    pts.push(`${x.toFixed(2)},${y.toFixed(2)}`);
  }
  return pts.join(' ');
}

function buildDiamondPoints(radius: number): string {
  const pts: [number, number][] = [
    [radius * 1.28, 0],
    [-radius * 0.12, radius * 0.92],
    [-radius * 1.04, 0],
    [-radius * 0.12, -radius * 0.92],
  ];
  return pts.map(([x, y]) => `${x.toFixed(2)},${y.toFixed(2)}`).join(' ');
}

function renderHullShapeElement(
  spec: GeometricHullSpec,
  radius: number,
  fill: string,
  fillOpacity: number,
  stroke: string,
  strokeWidth: number,
  strokeOpacity: number = 1
) {
  if (spec.shape === 'DIAMOND') {
    return (
      <polygon
        points={buildDiamondPoints(radius)}
        fill={fill}
        fillOpacity={fillOpacity}
        stroke={stroke}
        strokeWidth={strokeWidth}
        strokeOpacity={strokeOpacity}
        strokeLinejoin="round"
      />
    );
  }
  if (spec.shape === 'HEXAGON' || spec.shape === 'OCTAGON') {
    const sides = spec.shape === 'HEXAGON' ? 6 : 8;
    return (
      <polygon
        points={buildPolygonPoints(sides, radius)}
        fill={fill}
        fillOpacity={fillOpacity}
        stroke={stroke}
        strokeWidth={strokeWidth}
        strokeOpacity={strokeOpacity}
        strokeLinejoin="round"
      />
    );
  }
  return (
    <circle
      cx={0}
      cy={0}
      r={radius}
      fill={fill}
      fillOpacity={fillOpacity}
      stroke={stroke}
      strokeWidth={strokeWidth}
      strokeOpacity={strokeOpacity}
    />
  );
}

/**
 * Representación geométrica vectorial fiel al renderizado real de PlayerEntity en Phaser 3:
 * reproduce chasis, radio, capas de blindaje, aletas/estabilizadores, colores y todos los cañones.
 */
export const TankPreviewSvg: React.FC<TankPreviewSvgProps> = ({
  evolution,
  size = 64,
  className = '',
  skinId,
  showThrusterFx = true,
}) => {
  const skinSpec = skinId ? SHIP_SKINS_BY_ID[skinId] : undefined;
  const hull =
    skinId !== undefined
      ? applySkinPaletteToHullSpec(evolution.hull, skinId)
      : evolution.hull;
  const mounts = evolution.weaponLoadout.mounts;
  const visualStyle = hull.visualStyle ?? 'STANDARD';
  const armorLayers = hull.armorLayers ?? 0;

  const primaryHex = hexNumberToCss(hull.primaryColor);
  const strokeHex = hexNumberToCss(hull.strokeColor);
  const coreHex = hexNumberToCss(hull.coreColor);
  const barrelFillHex = hexNumberToCss(hull.barrelFillColor ?? 0x1e293b);
  const barrelStrokeHex = hexNumberToCss(
    hull.barrelStrokeColor ?? hull.strokeColor
  );
  const barrelMuzzleHex = hexNumberToCss(hull.barrelMuzzleColor ?? 0x7dd3fc);

  const sides =
    hull.shape === 'HEXAGON'
      ? 6
      : hull.shape === 'OCTAGON'
        ? 8
        : hull.shape === 'DIAMOND'
          ? 4
          : 0;
  const plateSides = sides > 0 ? sides : 8;
  const isDefense = visualStyle.startsWith('DEFENSE_');
  const isAssault = visualStyle.startsWith('ASSAULT_');
  const isArtillery = visualStyle.startsWith('ARTILLERY_');

  // Calcular extensión máxima para encuadrar proporcionalmente cada evolución sin recortes
  let maxExtent = hull.radius + (armorLayers >= 4 ? 18 : armorLayers >= 3 ? 14 : 10);
  for (const mount of mounts) {
    const tipExtent = Math.hypot(
      mount.offsetX + mount.length,
      Math.abs(mount.offsetY) + mount.width / 2
    );
    if (tipExtent > maxExtent) {
      maxExtent = tipExtent;
    }
  }
  const viewHalf = Math.max(66, Math.ceil(maxExtent + 14));

  const showAdvancedCoreRing =
    visualStyle === 'ASSAULT_HYPERION' ||
    visualStyle === 'ARTILLERY_OBELISK' ||
    visualStyle === 'ARTILLERY_NOVA' ||
    visualStyle === 'DEFENSE_CITADEL' ||
    visualStyle === 'DEFENSE_MONOLITH';

  const r = hull.radius;
  const finReach =
    visualStyle === 'ASSAULT_HYPERION'
      ? 14
      : visualStyle === 'ASSAULT_TEMPEST'
        ? 11
        : 8;
  const stabilizerLength =
    visualStyle === 'ARTILLERY_NOVA'
      ? 13
      : visualStyle === 'ARTILLERY_OBELISK'
        ? 11
        : 8;

  return (
    <svg
      width={size}
      height={size}
      viewBox={`${-viewHalf} ${-viewHalf} ${viewHalf * 2} ${viewHalf * 2}`}
      className={`shrink-0 ${className}`}
      role="img"
      aria-label={`Vista geométrica de ${evolution.name}`}
    >
      {/* Rotación ligera (-20°) para que la silueta y cañones destaquen con dinamismo */}
      <g transform="rotate(-20)">
        {/* 0. Aura y estela de propulsor única según skin equipada */}
        {showThrusterFx && (
          <g>
            {skinSpec?.skinGameplay && skinSpec.skinGameplay.auraStyle !== 'NONE' && (
              <circle
                cx={0}
                cy={0}
                r={r + 16}
                fill="none"
                stroke={skinSpec.skinGameplay.thrusterColorHex || coreHex}
                strokeWidth={
                  skinSpec.skinGameplay.auraStyle === 'SOLAR_RING' ||
                  skinSpec.skinGameplay.auraStyle === 'OBSIDIAN_CROWN'
                    ? 2.4
                    : 1.5
                }
                strokeDasharray={
                  skinSpec.skinGameplay.auraStyle === 'COBALT_HEX' ||
                  skinSpec.skinGameplay.auraStyle === 'FROST_CRYSTAL'
                    ? '8 5'
                    : skinSpec.skinGameplay.auraStyle === 'CRIMSON_SPARKS' ||
                        skinSpec.skinGameplay.auraStyle === 'EMERALD_CIRCUIT'
                      ? '4 4'
                      : undefined
                }
                strokeOpacity={0.42}
              />
            )}
            <polygon
              points={`${(-r - 2).toFixed(1)},-6 ${(-r - 22).toFixed(1)},0 ${(-r - 2).toFixed(1)},6`}
              fill={skinSpec?.skinGameplay?.thrusterColorHex || coreHex}
              fillOpacity={0.62}
            />
            <polygon
              points={`${(-r - 1).toFixed(1)},-3 ${(-r - 13).toFixed(1)},0 ${(-r - 1).toFixed(1)},3`}
              fill="#ffffff"
              fillOpacity={0.85}
            />
          </g>
        )}

        {/* 1. Cañones / Monturas modulares (renderizados debajo del chasis igual que en Phaser) */}
        {mounts.map((mount) => {
          const deg = (mount.angleOffsetRad * 180) / Math.PI;
          const startX = mount.offsetX;
          const startY = mount.offsetY - mount.width / 2;
          const muzzleWidth = mount.width >= 20 ? 6 : 4;
          const collarLength = Math.min(14, mount.length * 0.32);

          return (
            <g key={mount.slotId} transform={`rotate(${deg.toFixed(2)})`}>
              <rect
                x={startX}
                y={startY}
                width={mount.length}
                height={mount.width}
                fill={barrelFillHex}
                stroke={barrelStrokeHex}
                strokeWidth={2}
              />

              {isArtillery && (
                <>
                  <rect
                    x={startX}
                    y={startY - 2}
                    width={collarLength}
                    height={mount.width + 4}
                    fill={primaryHex}
                    stroke={barrelStrokeHex}
                    strokeWidth={1.8}
                  />
                  <line
                    x1={startX + collarLength + 2}
                    y1={mount.offsetY}
                    x2={startX + mount.length - 5}
                    y2={mount.offsetY}
                    stroke={barrelMuzzleHex}
                    strokeWidth={2}
                    strokeOpacity={0.8}
                  />
                </>
              )}

              {isDefense && (
                <rect
                  x={startX + mount.length * 0.18}
                  y={startY - 1.5}
                  width={mount.length * 0.42}
                  height={mount.width + 3}
                  fill={primaryHex}
                  fillOpacity={0.95}
                  stroke={barrelStrokeHex}
                  strokeWidth={2}
                />
              )}

              {isAssault && (
                <line
                  x1={startX + 4}
                  y1={mount.offsetY}
                  x2={startX + mount.length - 4}
                  y2={mount.offsetY}
                  stroke={barrelMuzzleHex}
                  strokeWidth={1.5}
                  strokeOpacity={0.7}
                />
              )}

              <rect
                x={startX + mount.length - muzzleWidth}
                y={startY + 2}
                width={muzzleWidth}
                height={Math.max(2, mount.width - 4)}
                fill={barrelMuzzleHex}
                fillOpacity={0.95}
              />
            </g>
          );
        })}

        {/* 2. Capas de blindaje exterior (armorLayers 1..4) */}
        {armorLayers > 0 && (
          <g>
            <polygon
              points={buildPolygonPoints(
                plateSides,
                r + (isDefense ? 6 : 4),
                Math.PI / plateSides
              )}
              fill="none"
              stroke={strokeHex}
              strokeWidth={isDefense ? 3.2 : 2}
              strokeOpacity={0.75}
            />

            {armorLayers >= 2 &&
              Array.from({ length: isDefense ? 4 : 2 }).map((_, idx) => {
                const count = isDefense ? 4 : 2;
                const angle = (idx * 2 * Math.PI) / count + Math.PI / 4;
                const cx = Math.cos(angle) * (r + 3);
                const cy = Math.sin(angle) * (r + 3);
                return (
                  <circle
                    key={idx}
                    cx={cx}
                    cy={cy}
                    r={isDefense ? 6.5 : 4.5}
                    fill={primaryHex}
                    fillOpacity={0.92}
                    stroke={strokeHex}
                    strokeWidth={2}
                  />
                );
              })}

            {armorLayers >= 3 && (
              <polygon
                points={buildPolygonPoints(plateSides, r + 10.5, 0)}
                fill="none"
                stroke={strokeHex}
                strokeWidth={2.4}
                strokeOpacity={0.55}
              />
            )}

            {armorLayers >= 4 && (
              <circle
                cx={0}
                cy={0}
                r={r + 14.5}
                fill="none"
                stroke="#d1fae5"
                strokeWidth={2}
                strokeOpacity={0.65}
              />
            )}
          </g>
        )}

        {/* 3. Aletas / Estabilizadores por rama */}
        {isAssault && (
          <g>
            <polygon
              points={`${(r * 0.2).toFixed(2)},${(-r * 0.65).toFixed(2)} ${(-r * 0.85).toFixed(2)},${(-r - finReach).toFixed(2)} ${(-r * 1.05).toFixed(2)},${(-r * 0.42).toFixed(2)}`}
              fill={primaryHex}
              stroke={strokeHex}
              strokeWidth={2}
            />
            <polygon
              points={`${(r * 0.2).toFixed(2)},${(r * 0.65).toFixed(2)} ${(-r * 0.85).toFixed(2)},${(r + finReach).toFixed(2)} ${(-r * 1.05).toFixed(2)},${(r * 0.42).toFixed(2)}`}
              fill={primaryHex}
              stroke={strokeHex}
              strokeWidth={2}
            />
            {visualStyle !== 'ASSAULT_STRIKER' && (
              <>
                <rect
                  x={-r - 5}
                  y={-9}
                  width={5}
                  height={5}
                  fill={coreHex}
                  fillOpacity={0.85}
                />
                <rect
                  x={-r - 5}
                  y={4}
                  width={5}
                  height={5}
                  fill={coreHex}
                  fillOpacity={0.85}
                />
              </>
            )}
          </g>
        )}

        {isArtillery && (
          <g>
            <rect
              x={-r - stabilizerLength * 0.7}
              y={-r * 0.48}
              width={stabilizerLength}
              height={r * 0.96}
              fill={primaryHex}
              stroke={strokeHex}
              strokeWidth={2}
            />
            {visualStyle !== 'ARTILLERY_RAIL' && (
              <>
                <line
                  x1={-r * 0.6}
                  y1={-r - 4}
                  x2={r * 0.55}
                  y2={-r - 4}
                  stroke={coreHex}
                  strokeWidth={2.5}
                />
                <line
                  x1={-r * 0.6}
                  y1={r + 4}
                  x2={r * 0.55}
                  y2={r + 4}
                  stroke={coreHex}
                  strokeWidth={2.5}
                />
              </>
            )}
          </g>
        )}

        {/* 4. Halo sutil exterior */}
        {renderHullShapeElement(
          hull,
          r + 2,
          'none',
          0,
          strokeHex,
          hull.strokeWidth + 4,
          0.22
        )}

        {/* 5. Chasis geométrico principal */}
        {renderHullShapeElement(
          hull,
          r,
          primaryHex,
          1,
          strokeHex,
          hull.strokeWidth,
          1
        )}

        {/* 6. Núcleo geométrico interno */}
        {renderHullShapeElement(
          hull,
          r * 0.44,
          coreHex,
          0.32,
          strokeHex,
          1.6,
          0.92
        )}

        {/* Anillo de núcleo avanzado (Nv. 15 y 20) */}
        {showAdvancedCoreRing && (
          <circle
            cx={0}
            cy={0}
            r={r * 0.68}
            fill="none"
            stroke={coreHex}
            strokeWidth={1.4}
            strokeOpacity={0.85}
          />
        )}

        {/* Indicador frontal de orientación */}
        <circle cx={r * 0.62} cy={0} r={2.8} fill={strokeHex} fillOpacity={0.95} />
      </g>
    </svg>
  );
};
