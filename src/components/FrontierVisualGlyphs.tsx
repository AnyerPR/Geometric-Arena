import React from 'react';
import {
  getEnemyVisualSpec,
  getPoiVisualSpec,
  getResourceVisualSpec,
  getStructureVisualSpec,
  type FrontierEnemyArchetype,
  type FrontierPoiArchetype,
  type FrontierResourceVisualKey,
  type FrontierStructureKind,
  type FrontierVisualPoint,
  type FrontierVisualPrimitive,
} from '../frontier';

function formatPoints(points: readonly FrontierVisualPoint[]): string {
  return points.map(([x, y]) => `${x},${y}`).join(' ');
}

function renderSvgPrimitive(
  prim: FrontierVisualPrimitive,
  idx: number,
  keyPrefix: string
): React.ReactNode {
  const key = `${keyPrefix}-${idx}`;
  switch (prim.kind) {
    case 'rect': {
      const fillOpacity =
        prim.fillAlpha !== undefined
          ? prim.fillAlpha
          : prim.pulseAlphaMax !== undefined
            ? (prim.pulseAlphaMin ?? 0.5) * 0.4 + prim.pulseAlphaMax * 0.6
            : undefined;
      return (
        <rect
          key={key}
          x={prim.x}
          y={prim.y}
          width={prim.w}
          height={prim.h}
          rx={prim.rx}
          fill={prim.fill ?? 'none'}
          fillOpacity={fillOpacity}
          stroke={prim.stroke ?? 'none'}
          strokeOpacity={prim.strokeAlpha}
          strokeWidth={prim.strokeWidth}
        />
      );
    }

    case 'circle': {
      const fillOpacity =
        prim.fillAlpha !== undefined
          ? prim.fillAlpha
          : prim.pulseAlphaMax !== undefined
            ? (prim.pulseAlphaMin ?? 0.5) * 0.35 + prim.pulseAlphaMax * 0.65
            : undefined;
      return (
        <circle
          key={key}
          cx={prim.cx}
          cy={prim.cy}
          r={prim.r}
          fill={prim.fill ?? 'none'}
          fillOpacity={fillOpacity}
          stroke={prim.stroke ?? 'none'}
          strokeOpacity={prim.strokeAlpha}
          strokeWidth={prim.strokeWidth}
        />
      );
    }

    case 'polygon': {
      const fillOpacity =
        prim.fillAlpha !== undefined
          ? prim.fillAlpha
          : prim.pulseAlphaMax !== undefined
            ? (prim.pulseAlphaMin ?? 0.5) * 0.4 + prim.pulseAlphaMax * 0.6
            : undefined;
      return (
        <polygon
          key={key}
          points={formatPoints(prim.points)}
          fill={prim.fill ?? 'none'}
          fillOpacity={fillOpacity}
          stroke={prim.stroke ?? 'none'}
          strokeOpacity={prim.strokeAlpha}
          strokeWidth={prim.strokeWidth}
          strokeLinejoin="round"
        />
      );
    }

    case 'line':
      return (
        <line
          key={key}
          x1={prim.x1}
          y1={prim.y1}
          x2={prim.x2}
          y2={prim.y2}
          stroke={prim.stroke}
          strokeOpacity={prim.strokeAlpha}
          strokeWidth={prim.strokeWidth}
          strokeLinecap="round"
        />
      );
  }
}

export interface FrontierStructureGlyphProps {
  readonly kind: FrontierStructureKind;
  readonly size?: number;
  readonly locked?: boolean;
  readonly showFrame?: boolean;
  readonly className?: string;
}

/**
 * Renders the 1:1 top-down technical illustration of any Frontier structure directly
 * from `FrontierVisualSpecs.ts` — matching its live Phaser representation in the world.
 */
export const FrontierStructureGlyph: React.FC<FrontierStructureGlyphProps> = React.memo(
  ({ kind, size = 44, locked = false, showFrame = true, className = '' }) => {
    const spec = getStructureVisualSpec(kind);
    const half = spec.halfExtentPx;
    const span = half * 2;

    return (
      <div
        data-testid={`frontier-glyph-structure-${kind}`}
        className={`relative shrink-0 inline-flex items-center justify-center rounded-xl overflow-hidden ${
          showFrame
            ? 'border border-teal-500/30 bg-[#020c14] shadow-[inset_0_0_16px_rgba(6,182,212,0.08)]'
            : ''
        } ${locked ? 'opacity-65 grayscale-[0.45]' : ''} ${className}`}
        style={{ width: size, height: size }}
        aria-hidden="true"
      >
        <svg
          width={size}
          height={size}
          viewBox={`${-half} ${-half} ${span} ${span}`}
          className="block"
        >
          {/* Subtle technical blueprint reticle behind structure */}
          {showFrame && (
            <g opacity={0.18}>
              <line x1={-half + 4} y1={0} x2={half - 4} y2={0} stroke={spec.palette.accent} strokeWidth={0.8} />
              <line x1={0} y1={-half + 4} x2={0} y2={half - 4} stroke={spec.palette.accent} strokeWidth={0.8} />
            </g>
          )}
          {/* Subtle radial glow matching structure accent */}
          <circle cx={0} cy={0} r={half * 0.62} fill={spec.palette.accent} fillOpacity={0.09} />
          {/* Exact shared static + dynamic + catalog primitives */}
          {spec.staticPrimitives.map((p, i) => renderSvgPrimitive(p, i, 's'))}
          {spec.dynamicPrimitives.map((p, i) => renderSvgPrimitive(p, i, 'd'))}
          {spec.catalogOnlyPrimitives?.map((p, i) => renderSvgPrimitive(p, i, 'c'))}
        </svg>
      </div>
    );
  }
);
FrontierStructureGlyph.displayName = 'FrontierStructureGlyph';

export interface FrontierResourceGlyphProps {
  readonly resourceKey: FrontierResourceVisualKey | string;
  readonly size?: number;
  readonly showFrame?: boolean;
  readonly className?: string;
}

/**
 * Renders the dedicated vector emblem for any Frontier base resource or crafted component.
 */
export const FrontierResourceGlyph: React.FC<FrontierResourceGlyphProps> = React.memo(
  ({ resourceKey, size = 18, showFrame = false, className = '' }) => {
    const spec = getResourceVisualSpec(resourceKey);
    const half = spec.halfExtentPx;
    const span = half * 2;

    if (showFrame) {
      return (
        <div
          data-testid={`frontier-glyph-resource-${spec.id}`}
          className={`shrink-0 inline-flex items-center justify-center rounded-lg border border-teal-500/25 bg-[#020c14] ${className}`}
          style={{ width: size, height: size }}
          aria-hidden="true"
        >
          <svg
            width={Math.round(size * 0.8)}
            height={Math.round(size * 0.8)}
            viewBox={`${-half} ${-half} ${span} ${span}`}
            className="block"
          >
            {spec.primitives.map((p, i) => renderSvgPrimitive(p, i, 'r'))}
          </svg>
        </div>
      );
    }

    return (
      <svg
        data-testid={`frontier-glyph-resource-${spec.id}`}
        width={size}
        height={size}
        viewBox={`${-half} ${-half} ${span} ${span}`}
        className={`shrink-0 inline-block ${className}`}
        aria-hidden="true"
      >
        {spec.primitives.map((p, i) => renderSvgPrimitive(p, i, 'r'))}
      </svg>
    );
  }
);
FrontierResourceGlyph.displayName = 'FrontierResourceGlyph';

export interface FrontierEnemyGlyphProps {
  readonly archetype: FrontierEnemyArchetype;
  readonly size?: number;
  readonly showFrame?: boolean;
  readonly className?: string;
}

/**
 * Renders the exact 1:1 hull silhouette of a Frontier enemy archetype from `FrontierVisualSpecs.ts`.
 */
export const FrontierEnemyGlyph: React.FC<FrontierEnemyGlyphProps> = React.memo(
  ({ archetype, size = 40, showFrame = true, className = '' }) => {
    const spec = getEnemyVisualSpec(archetype);
    const half = spec.halfExtentPx + 4;
    const span = half * 2;
    const plumePts: readonly FrontierVisualPoint[] = [
      [spec.plumeOriginX, -spec.plumeHalfWidth * 0.72],
      [spec.plumeOriginX - spec.plumeBaseLen * 0.7, 0],
      [spec.plumeOriginX, spec.plumeHalfWidth * 0.72],
    ];

    return (
      <div
        data-testid={`frontier-glyph-enemy-${archetype}`}
        className={`relative shrink-0 inline-flex items-center justify-center rounded-xl overflow-hidden ${
          showFrame ? 'border border-rose-500/35 bg-[#12060e]' : ''
        } ${className}`}
        style={{ width: size, height: size }}
        aria-hidden="true"
      >
        <svg
          width={size}
          height={size}
          viewBox={`${-half} ${-half} ${span} ${span}`}
          className="block"
        >
          <circle cx={0} cy={0} r={spec.auraRadiusPx * 0.72} fill={spec.palette.coreGlow} fillOpacity={0.14} />
          <g transform="rotate(-24)">
            <polygon points={formatPoints(plumePts)} fill={spec.palette.plumeColor} fillOpacity={0.55} />
            <polygon
              points={formatPoints(spec.hullPoints)}
              fill={spec.palette.hullFill}
              fillOpacity={0.96}
              stroke={spec.palette.hullStroke}
              strokeWidth={2}
              strokeLinejoin="round"
            />
            {spec.detailPrimitives.map((p, i) => renderSvgPrimitive(p, i, 'e'))}
            <circle cx={0} cy={0} r={spec.coreRadiusPx} fill={spec.palette.coreGlow} fillOpacity={0.95} />
          </g>
        </svg>
      </div>
    );
  }
);
FrontierEnemyGlyph.displayName = 'FrontierEnemyGlyph';

export interface FrontierPoiGlyphProps {
  readonly archetype: FrontierPoiArchetype;
  readonly size?: number;
  readonly claimed?: boolean;
  readonly showFrame?: boolean;
  readonly className?: string;
}

/**
 * Renders the 1:1 top-down illustration of a Frontier Point of Interest directly
 * from `FRONTIER_POI_VISUAL_SPECS` — matching its live Phaser world rendering.
 */
export const FrontierPoiGlyph: React.FC<FrontierPoiGlyphProps> = React.memo(
  ({ archetype, size = 40, claimed = false, showFrame = true, className = '' }) => {
    const spec = getPoiVisualSpec(archetype);
    const half = spec.halfExtentPx;
    const span = half * 2;

    return (
      <div
        data-testid={`frontier-glyph-poi-${archetype}`}
        className={`relative shrink-0 inline-flex items-center justify-center rounded-xl overflow-hidden ${
          showFrame ? 'border bg-[#030d16]' : ''
        } ${claimed ? 'opacity-55 saturate-50' : ''} ${className}`}
        style={{
          width: size,
          height: size,
          borderColor: showFrame ? `${spec.palette.accent}55` : undefined,
        }}
        aria-hidden="true"
      >
        <svg
          width={size}
          height={size}
          viewBox={`${-half} ${-half} ${span} ${span}`}
          className="block"
        >
          {!claimed && (
            <circle cx={0} cy={0} r={half * 0.72} fill={spec.palette.accent} fillOpacity={0.12} />
          )}
          {spec.staticPrimitives.map((p, i) => renderSvgPrimitive(p, i, 'ps'))}
          {!claimed && spec.dynamicPrimitives.map((p, i) => renderSvgPrimitive(p, i, 'pd'))}
        </svg>
      </div>
    );
  }
);
FrontierPoiGlyph.displayName = 'FrontierPoiGlyph';

export interface FrontierResourceCostChipProps {
  readonly resourceKey: FrontierResourceVisualKey | string;
  readonly amount: number;
  readonly sufficient?: boolean;
  readonly prefix?: string;
  readonly showLabel?: boolean;
  readonly className?: string;
}

/**
 * Clean, high-contrast cost or reward datum pairing the dedicated resource illustration
 * with tabular numerals and clear semantic status without generic text-only chips.
 */
export const FrontierResourceCostChip: React.FC<FrontierResourceCostChipProps> = ({
  resourceKey,
  amount,
  sufficient = true,
  prefix = '',
  showLabel = true,
  className = '',
}) => {
  const spec = getResourceVisualSpec(resourceKey);
  return (
    <span
      title={`${spec.label}: ${prefix}${amount}`}
      className={`inline-flex items-center gap-1 rounded-md border px-1.5 py-0.5 font-mono-tabular text-[10px] font-bold leading-none ${
        sufficient
          ? 'border-teal-500/30 bg-[#03111a] text-slate-100'
          : 'border-rose-500/55 bg-rose-950/75 text-rose-200'
      } ${className}`}
    >
      <FrontierResourceGlyph resourceKey={spec.id} size={13} />
      <span>
        {prefix}
        {amount}
      </span>
      {showLabel && <span className="text-[9px] font-semibold opacity-80">{spec.shortLabel}</span>}
    </span>
  );
};
