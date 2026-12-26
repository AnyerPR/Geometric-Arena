import React, { useId, useMemo } from 'react';
import type {
  MecaResolvedCombatProfile,
  MecaSlotType,
} from '../../shared/meca/MecaTypes';
import type { EvolutionDefinitionSpec } from '../../shared/types/SimulationTypes';
import {
  buildMecaRenderPlan,
  polygonPointsToSvgAttr,
  type MecaRenderedSlotModule,
  type MecaRenderedWeaponVisual,
  type MecaVisualPalette,
} from '../game/rendering/MecaRenderer';
import { TankPreviewSvg } from './TankPreviewSvg';

export interface MecaShipPreviewSvgProps {
  readonly profile: MecaResolvedCombatProfile;
  readonly evolution?: EvolutionDefinitionSpec;
  readonly skinId?: string | null;
  readonly size?: number;
  readonly className?: string;
  readonly selectedSlotId?: string | null;
  readonly onSelectSlot?: (slotId: string) => void;
  readonly showSlotAnchors?: boolean;
  readonly showCollisionRing?: boolean;
  readonly orientationDeg?: number;
}

export const SLOT_ANCHOR_COLORS: Readonly<Record<MecaSlotType, string>> = {
  WEAPON: '#38bdf8',
  THRUSTER: '#fb923c',
  ELECTRIC: '#22d3ee',
  MISSILE: '#f87171',
  TURRET: '#34d399',
  DEFENSE: '#cbd5e1',
  SPECIAL: '#c084fc',
  UNIVERSAL: '#fbbf24',
};

function radToDeg(rad: number): number {
  return (rad * 180) / Math.PI;
}

export function renderWeaponSvg(
  weapon: MecaRenderedWeaponVisual,
  palette: MecaVisualPalette
): React.ReactNode {
  const { mount } = weapon;
  const rotDeg = radToDeg(mount.angleOffsetRad);
  const L = mount.length;
  const W = mount.width;
  const halfW = W / 2;

  if (weapon.source === 'CLASSIC_EVOLUTION' || !weapon.visualModuleId) {
    return (
      <g
        key={`w-${weapon.slotId}`}
        transform={`translate(${mount.offsetX.toFixed(2)}, ${mount.offsetY.toFixed(2)}) rotate(${rotDeg.toFixed(2)})`}
      >
        <rect
          x={-4}
          y={-halfW}
          width={L + 4}
          height={W}
          rx={Math.min(2.6, W * 0.24)}
          fill={palette.barrelFillHex}
          stroke={palette.barrelStrokeHex}
          strokeWidth={1.7}
        />
        <rect
          x={L - 6}
          y={-halfW + 1.5}
          width={5}
          height={Math.max(2, W - 3)}
          rx={1}
          fill={palette.accentHex}
          fillOpacity={0.8}
        />
      </g>
    );
  }

  switch (weapon.visualModuleId) {
    case 'vmod_weapon_twin_pulse': {
      const barrelW = Math.max(3.6, W * 0.34);
      const gap = Math.max(2.6, W * 0.26);
      return (
        <g
          key={`w-${weapon.slotId}`}
          transform={`translate(${mount.offsetX.toFixed(2)}, ${mount.offsetY.toFixed(2)}) rotate(${rotDeg.toFixed(2)})`}
        >
          {/* Bloque de anclaje trasero */}
          <rect
            x={-5}
            y={-halfW - 1}
            width={13}
            height={W + 2}
            rx={2}
            fill="#0f172a"
            stroke={weapon.secondaryHex}
            strokeWidth={1.3}
          />
          {/* Cañón superior */}
          <rect
            x={2}
            y={-gap / 2 - barrelW}
            width={L - 2}
            height={barrelW}
            rx={1.5}
            fill={palette.barrelFillHex}
            stroke={weapon.primaryHex}
            strokeWidth={1.5}
          />
          {/* Cañón inferior */}
          <rect
            x={2}
            y={gap / 2}
            width={L - 2}
            height={barrelW}
            rx={1.5}
            fill={palette.barrelFillHex}
            stroke={weapon.primaryHex}
            strokeWidth={1.5}
          />
          {/* Anillos luminosos de pulso sincronizado */}
          <line
            x1={L * 0.56}
            y1={-gap / 2 - barrelW}
            x2={L * 0.56}
            y2={gap / 2 + barrelW}
            stroke={weapon.secondaryHex}
            strokeWidth={1.6}
          />
          <rect
            x={L - 4.5}
            y={-gap / 2 - barrelW + 0.8}
            width={4}
            height={barrelW - 1.6}
            rx={0.8}
            fill={weapon.glowHex}
          />
          <rect
            x={L - 4.5}
            y={gap / 2 + 0.8}
            width={4}
            height={barrelW - 1.6}
            rx={0.8}
            fill={weapon.glowHex}
          />
        </g>
      );
    }

    case 'vmod_weapon_heavy_rail': {
      const railW = Math.max(3.4, W * 0.28);
      const innerChannel = Math.max(2.8, W * 0.22);
      return (
        <g
          key={`w-${weapon.slotId}`}
          transform={`translate(${mount.offsetX.toFixed(2)}, ${mount.offsetY.toFixed(2)}) rotate(${rotDeg.toFixed(2)})`}
        >
          {/* Cámara inductora */}
          <polygon
            points={`-6,${(-halfW - 2).toFixed(1)} 11,${(-halfW - 0.5).toFixed(1)} 14,${(halfW + 0.5).toFixed(1)} -6,${(halfW + 2).toFixed(1)}`}
            fill="#1e1b4b"
            stroke={weapon.primaryHex}
            strokeWidth={1.6}
          />
          {/* Canal electromagnético central */}
          <rect
            x={4}
            y={-innerChannel / 2}
            width={L - 6}
            height={innerChannel}
            fill={weapon.primaryHex}
            fillOpacity={0.55}
          />
          {/* Riel superior e inferior */}
          <rect
            x={2}
            y={-innerChannel / 2 - railW}
            width={L - 1}
            height={railW}
            rx={1}
            fill={palette.barrelFillHex}
            stroke={weapon.secondaryHex}
            strokeWidth={1.4}
          />
          <rect
            x={2}
            y={innerChannel / 2}
            width={L - 1}
            height={railW}
            rx={1}
            fill={palette.barrelFillHex}
            stroke={weapon.secondaryHex}
            strokeWidth={1.4}
          />
          {/* Bobinas aceleradoras transversales */}
          {[0.32, 0.56, 0.78].map((t) => (
            <rect
              key={t}
              x={L * t - 1.5}
              y={-innerChannel / 2 - railW - 1}
              width={3}
              height={innerChannel + railW * 2 + 2}
              rx={0.8}
              fill={weapon.glowHex}
              fillOpacity={0.85}
            />
          ))}
        </g>
      );
    }

    case 'vmod_weapon_kinetic_scatter': {
      const rearHalf = halfW * 0.68;
      const frontHalf = halfW * 1.18;
      return (
        <g
          key={`w-${weapon.slotId}`}
          transform={`translate(${mount.offsetX.toFixed(2)}, ${mount.offsetY.toFixed(2)}) rotate(${rotDeg.toFixed(2)})`}
        >
          {/* Boca acampanada de dispersión */}
          <polygon
            points={`-5,${(-rearHalf).toFixed(1)} ${L.toFixed(1)},${(-frontHalf).toFixed(1)} ${L.toFixed(1)},${frontHalf.toFixed(1)} -5,${rearHalf.toFixed(1)}`}
            fill={palette.barrelFillHex}
            stroke={weapon.primaryHex}
            strokeWidth={1.7}
          />
          {/* Deflectores térmicos laterales */}
          <line
            x1={6}
            y1={-rearHalf * 0.55}
            x2={L - 3}
            y2={-frontHalf * 0.55}
            stroke={weapon.secondaryHex}
            strokeWidth={1.3}
          />
          <line
            x1={6}
            y1={rearHalf * 0.55}
            x2={L - 3}
            y2={frontHalf * 0.55}
            stroke={weapon.secondaryHex}
            strokeWidth={1.3}
          />
          {/* Triple boca de salida */}
          {[-frontHalf * 0.56, 0, frontHalf * 0.56].map((yPos, idx) => (
            <rect
              key={idx}
              x={L - 4.5}
              y={yPos - 1.6}
              width={4.2}
              height={3.2}
              rx={0.8}
              fill={weapon.glowHex}
            />
          ))}
        </g>
      );
    }

    case 'vmod_weapon_plasma_stream': {
      const r = halfW * 0.85;
      return (
        <g
          key={`w-${weapon.slotId}`}
          transform={`translate(${mount.offsetX.toFixed(2)}, ${mount.offsetY.toFixed(2)}) rotate(${rotDeg.toFixed(2)})`}
        >
          {/* Cuerpo cilíndrico de contención */}
          <rect
            x={-4}
            y={-r}
            width={L + 1}
            height={r * 2}
            rx={r * 0.75}
            fill="#082f49"
            stroke={weapon.primaryHex}
            strokeWidth={1.6}
          />
          {/* Núcleo de plasma continuo */}
          <rect
            x={2}
            y={-r * 0.36}
            width={L - 4}
            height={r * 0.72}
            rx={r * 0.35}
            fill={weapon.secondaryHex}
            fillOpacity={0.85}
          />
          {/* Anillos de enfoque criogénico */}
          {[0.3, 0.58, 0.84].map((t) => (
            <line
              key={t}
              x1={L * t}
              y1={-r - 1.4}
              x2={L * t}
              y2={r + 1.4}
              stroke={weapon.glowHex}
              strokeWidth={1.8}
              strokeLinecap="round"
            />
          ))}
          {/* Boquilla frontal brillante */}
          <circle
            cx={L - 1}
            cy={0}
            r={Math.max(2.2, r * 0.48)}
            fill={weapon.glowHex}
            stroke={weapon.primaryHex}
            strokeWidth={1.2}
          />
        </g>
      );
    }

    default:
      return null;
  }
}

export function renderSlotModuleSvg(
  mod: MecaRenderedSlotModule,
  hullRadiusPx: number
): React.ReactNode {
  if (!mod.spec || mod.isWeaponMount) {
    return null;
  }
  const { spec } = mod;
  const rotDeg = radToDeg(mod.angleOffsetRad);
  const scale = (hullRadiusPx / 27) * spec.scaleFactor;

  return (
    <g
      key={`mod-${mod.slotId}`}
      transform={`translate(${mod.offsetX.toFixed(2)}, ${mod.offsetY.toFixed(2)}) rotate(${rotDeg.toFixed(2)}) scale(${scale.toFixed(3)})`}
    >
      {spec.silhouetteKind === 'THRUSTER_VECTOR' && (
        <g>
          {/* Dos toberas vectoriales orientables + llamas cian */}
          <polygon
            points="6,-9 19,-6 19,-2 6,-3"
            fill={spec.secondaryHex}
            fillOpacity={0.78}
          />
          <polygon
            points="6,9 19,6 19,2 6,3"
            fill={spec.secondaryHex}
            fillOpacity={0.78}
          />
          <polygon
            points="6,-6 14,-4.5 6,-3"
            fill={spec.glowHex}
          />
          <polygon
            points="6,6 14,4.5 6,3"
            fill={spec.glowHex}
          />
          <rect
            x={-5}
            y={-10}
            width={12}
            height={7.5}
            rx={2}
            fill="#0f172a"
            stroke={spec.secondaryHex}
            strokeWidth={1.5}
          />
          <rect
            x={-5}
            y={2.5}
            width={12}
            height={7.5}
            rx={2}
            fill="#0f172a"
            stroke={spec.secondaryHex}
            strokeWidth={1.5}
          />
        </g>
      )}

      {spec.silhouetteKind === 'THRUSTER_OVERDRIVE' && (
        <g>
          {/* Triple campana de sobremarcha + llama intensa ámbar-naranja */}
          <polygon
            points="6,-11 23,-5 17,0 23,5 6,11"
            fill={spec.primaryHex}
            fillOpacity={0.85}
          />
          <polygon
            points="6,-6 18,0 6,6"
            fill={spec.glowHex}
            fillOpacity={0.95}
          />
          <polygon
            points="-6,-12 7,-10 9,0 7,10 -6,12"
            fill="#1c1917"
            stroke={spec.secondaryHex}
            strokeWidth={1.6}
          />
          <line
            x1={-2}
            y1={-7}
            x2={5}
            y2={-7}
            stroke={spec.glowHex}
            strokeWidth={1.4}
          />
          <line
            x1={-2}
            y1={7}
            x2={5}
            y2={7}
            stroke={spec.glowHex}
            strokeWidth={1.4}
          />
        </g>
      )}

      {spec.silhouetteKind === 'ELECTRIC_TESLA_ARC' && (
        <g>
          {/* Base aislante + toroide Tesla + arco eléctrico */}
          <circle
            cx={0}
            cy={0}
            r={7.5}
            fill="#082f49"
            stroke={spec.secondaryHex}
            strokeWidth={1.5}
          />
          <circle
            cx={0}
            cy={0}
            r={4.2}
            fill="none"
            stroke={spec.glowHex}
            strokeWidth={1.4}
            strokeDasharray="3 2"
          />
          <circle cx={0} cy={0} r={2.2} fill={spec.glowHex} />
          <polyline
            points="5,-4 9,-1 7,2 12,0"
            fill="none"
            stroke={spec.glowHex}
            strokeWidth={1.5}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </g>
      )}

      {spec.silhouetteKind === 'ELECTRIC_CHAIN_CAPACITOR' && (
        <g>
          {/* Banco tri-nodo de condensadores de choque en cadena */}
          <polygon
            points="-6,-7 7,-5 9,0 7,5 -6,7 -8,0"
            fill="#1e1b4b"
            stroke={spec.secondaryHex}
            strokeWidth={1.5}
          />
          <circle cx={-3} cy={-3.4} r={2} fill={spec.glowHex} />
          <circle cx={-3} cy={3.4} r={2} fill={spec.glowHex} />
          <circle cx={4.2} cy={0} r={2.4} fill={spec.primaryHex} stroke={spec.glowHex} strokeWidth={1} />
          <polyline
            points="-1,-3 2.5,-0.5 -1,3"
            fill="none"
            stroke={spec.glowHex}
            strokeWidth={1.3}
          />
        </g>
      )}

      {spec.silhouetteKind === 'MISSILE_MICRO_HOMING' && (
        <g>
          {/* Pod doble de micro-misiles con ojivas visibles */}
          <rect
            x={-7}
            y={-6.5}
            width={13}
            height={13}
            rx={2.2}
            fill="#1f2937"
            stroke={spec.primaryHex}
            strokeWidth={1.5}
          />
          <polygon points="4,-4.5 10,-2.6 4,-0.8" fill={spec.secondaryHex} />
          <polygon points="4,0.8 10,2.6 4,4.5" fill={spec.secondaryHex} />
          <line x1={-4} y1={0} x2={4} y2={0} stroke={spec.glowHex} strokeWidth={1.1} />
        </g>
      )}

      {spec.silhouetteKind === 'MISSILE_TACTICAL_SALVO' && (
        <g>
          {/* Batería pesada cuádruple de cohetes tácticos */}
          <rect
            x={-8.5}
            y={-8.5}
            width={16}
            height={17}
            rx={2}
            fill="#271216"
            stroke={spec.primaryHex}
            strokeWidth={1.6}
          />
          {[-5.2, -1.8, 1.8, 5.2].map((yPos, idx) => (
            <g key={idx}>
              <rect x={-5.5} y={yPos - 1.1} width={9.5} height={2.2} fill="#450a0a" />
              <polygon
                points={`4,${(yPos - 1.3).toFixed(1)} 9.5,${yPos.toFixed(1)} 4,${(yPos + 1.3).toFixed(1)}`}
                fill={spec.secondaryHex}
              />
            </g>
          ))}
        </g>
      )}

      {spec.silhouetteKind === 'TURRET_LASER_SENTINEL' && (
        <g>
          {/* Torreta rotatoria octogonal con cañón láser verde esmeralda */}
          <polygon
            points="7,-3 3,-7 -3,-7 -7,-3 -7,3 -3,7 3,7 7,3"
            fill="#064e3b"
            stroke={spec.secondaryHex}
            strokeWidth={1.6}
          />
          <rect
            x={3}
            y={-2.2}
            width={12}
            height={4.4}
            rx={1.4}
            fill="#0f172a"
            stroke={spec.primaryHex}
            strokeWidth={1.3}
          />
          <circle cx={0} cy={0} r={3} fill={spec.glowHex} />
          <circle cx={14.5} cy={0} r={1.6} fill={spec.glowHex} />
        </g>
      )}

      {spec.silhouetteKind === 'TURRET_ORBITAL_DRONE' && (
        <g>
          {/* Anillo de enlace central + dron triangular escolta en órbita */}
          <circle
            cx={0}
            cy={0}
            r={6.4}
            fill="#2e1065"
            stroke={spec.secondaryHex}
            strokeWidth={1.4}
          />
          <circle
            cx={0}
            cy={0}
            r={16}
            fill="none"
            stroke={spec.secondaryHex}
            strokeWidth={1}
            strokeOpacity={0.45}
            strokeDasharray="3 3"
          />
          <g transform="translate(12, -11) rotate(-25)">
            <polygon
              points="7,0 -4,-4.8 -2,0 -4,4.8"
              fill={spec.primaryHex}
              stroke={spec.glowHex}
              strokeWidth={1.3}
            />
            <circle cx={1} cy={0} r={1.5} fill={spec.glowHex} />
          </g>
        </g>
      )}

      {spec.silhouetteKind === 'DEFENSE_REACTIVE_PLATES' && (
        <g>
          {/* Placas compuestas ERA con remaches y biseles */}
          <polygon
            points="-9,-4 9,-4 12,3 -12,3"
            fill="#334155"
            stroke={spec.secondaryHex}
            strokeWidth={1.6}
          />
          <line x1={-6} y1={-4} x2={-7} y2={3} stroke={spec.glowHex} strokeWidth={1.2} />
          <line x1={0} y1={-4} x2={0} y2={3} stroke={spec.glowHex} strokeWidth={1.2} />
          <line x1={6} y1={-4} x2={7} y2={3} stroke={spec.glowHex} strokeWidth={1.2} />
        </g>
      )}

      {spec.silhouetteKind === 'DEFENSE_AUX_SHIELD' && (
        <g>
          {/* Emisor holográfico + arco curvo de escudo auxiliar */}
          <rect
            x={-7}
            y={-3.5}
            width={14}
            height={6}
            rx={2}
            fill="#0c4a6e"
            stroke={spec.secondaryHex}
            strokeWidth={1.4}
          />
          <path
            d="M -11 4.5 Q 0 11.5 11 4.5"
            fill="none"
            stroke={spec.secondaryHex}
            strokeWidth={2.4}
            strokeLinecap="round"
          />
          <path
            d="M -8 6 Q 0 10.5 8 6"
            fill="none"
            stroke={spec.glowHex}
            strokeWidth={1.1}
            strokeLinecap="round"
          />
        </g>
      )}

      {spec.silhouetteKind === 'SPECIAL_CRYO_SINK' && (
        <g>
          {/* Disipador criogénico con aletas refrigerantes */}
          <rect
            x={-8}
            y={-5.5}
            width={16}
            height={11}
            rx={2}
            fill="#083344"
            stroke={spec.primaryHex}
            strokeWidth={1.5}
          />
          {[-4.5, -1.5, 1.5, 4.5].map((xPos, idx) => (
            <line
              key={idx}
              x1={xPos}
              y1={-4.2}
              x2={xPos}
              y2={4.2}
              stroke={spec.secondaryHex}
              strokeWidth={1.5}
              strokeLinecap="round"
            />
          ))}
          <circle cx={0} cy={0} r={2.2} fill={spec.glowHex} />
        </g>
      )}

      {spec.silhouetteKind === 'SPECIAL_CADENCE_AMP' && (
        <g>
          {/* Amplificador táctico con anillos armónicos */}
          <polygon
            points="0,-7.5 7.5,0 0,7.5 -7.5,0"
            fill="#3b0764"
            stroke={spec.secondaryHex}
            strokeWidth={1.5}
          />
          <circle
            cx={0}
            cy={0}
            r={3.8}
            fill="none"
            stroke={spec.glowHex}
            strokeWidth={1.3}
          />
          <circle cx={0} cy={0} r={1.8} fill={spec.secondaryHex} />
        </g>
      )}

      {spec.silhouetteKind === 'UNIVERSAL_CAPACITOR_CORE' && (
        <g>
          {/* Núcleo condensador hexagonal */}
          <polygon
            points="6.5,0 3.25,5.6 -3.25,5.6 -6.5,0 -3.25,-5.6 3.25,-5.6"
            fill="#042f2e"
            stroke={spec.secondaryHex}
            strokeWidth={1.5}
          />
          <circle cx={0} cy={0} r={2.8} fill={spec.primaryHex} stroke={spec.glowHex} strokeWidth={1} />
        </g>
      )}

      {spec.silhouetteKind === 'UNIVERSAL_STABILIZER_MATRIX' && (
        <g>
          {/* Matriz estabilizadora giroscópica */}
          <circle
            cx={0}
            cy={0}
            r={6.8}
            fill="#451a03"
            fillOpacity={0.85}
            stroke={spec.secondaryHex}
            strokeWidth={1.5}
          />
          <line x1={-6} y1={0} x2={6} y2={0} stroke={spec.glowHex} strokeWidth={1.2} />
          <line x1={0} y1={-6} x2={0} y2={6} stroke={spec.glowHex} strokeWidth={1.2} />
          <circle cx={0} cy={0} r={2.4} fill={spec.secondaryHex} />
        </g>
      )}
    </g>
  );
}

/**
 * Vista previa vectorial determinista para MECA UNION.
 * - Modo Clásico (`CLASSIC_EVOLUTION`): delega íntegramente a `<TankPreviewSvg />`
 *   para restaurar el aspecto original exacto de la evolución y la skin equipada.
 * - Modo Modular (`MECA_MODULAR`): renderiza el plan generado por `MecaRenderer.ts`
 *   respetando las capas `UNDER` -> `HULL` -> `MID` -> `OVER` y la hitbox 1:1.
 */
export const MecaShipPreviewSvg: React.FC<MecaShipPreviewSvgProps> = ({
  profile,
  evolution,
  skinId = null,
  size = 180,
  className = '',
  selectedSlotId = null,
  onSelectSlot,
  showSlotAnchors = false,
  showCollisionRing = false,
  orientationDeg = -18,
}) => {
  const uid = useId().replace(/:/g, '');
  const plan = useMemo(
    () => buildMecaRenderPlan(profile, { skinId, evolution }),
    [profile, skinId, evolution]
  );

  if (plan.renderMode === 'CLASSIC_EVOLUTION') {
    return (
      <TankPreviewSvg
        evolution={plan.evolution}
        size={size}
        skinId={skinId}
        className={className}
      />
    );
  }

  const vbR = plan.viewBoxRadiusPx;
  const vb = `${-vbR} ${-vbR} ${vbR * 2} ${vbR * 2}`;
  const hullR = plan.hullRadiusPx;

  return (
    <svg
      width={size}
      height={size}
      viewBox={vb}
      className={className}
      role="img"
      aria-label={`Vista previa modular ${plan.chassisId ?? plan.evolution.name}`}
    >
      <defs>
        <radialGradient id={`meca-aura-${uid}`} cx="50%" cy="50%" r="50%">
          <stop offset="0%" stopColor={plan.palette.accentHex} stopOpacity="0.24" />
          <stop offset="68%" stopColor={plan.palette.fillHex} stopOpacity="0.06" />
          <stop offset="100%" stopColor={plan.palette.fillHex} stopOpacity="0" />
        </radialGradient>
      </defs>

      {/* Aura técnica sutil de plataforma */}
      <circle cx={0} cy={0} r={hullR * 1.42} fill={`url(#meca-aura-${uid})`} />

      {/* Anillo opcional de hitbox 1:1 (`collisionRadiusPx === hullRadiusPx`) */}
      {showCollisionRing && (
        <circle
          cx={0}
          cy={0}
          r={plan.collisionRadiusPx}
          fill="none"
          stroke={plan.palette.chassisTrimHex}
          strokeOpacity={0.38}
          strokeWidth={1.1}
          strokeDasharray="4 3"
        />
      )}

      <g transform={`rotate(${orientationDeg})`}>
        {/* CAPA 1: UNDER (Propulsores y módulos inferiores) */}
        {plan.underModules.map((mod) => renderSlotModuleSvg(mod, hullR))}

        {/* CAPA 2: ARMAS (MID detrás/junto al casco) */}
        {plan.weaponVisuals.map((weapon) =>
          renderWeaponSvg(weapon, plan.palette)
        )}

        {/* CAPA 3: CASCO FÍSICO DEL CHASIS + PLACAS + NÚCLEO */}
        {plan.hullPolygonPx && (
          <g>
            {/* Contorno de resplandor exterior */}
            <polygon
              points={polygonPointsToSvgAttr(plan.hullPolygonPx)}
              fill={plan.palette.fillHex}
              stroke={plan.palette.strokeHex}
              strokeWidth={2.5}
              strokeLinejoin="round"
            />

            {/* Placas estructurales del chasis */}
            {plan.armorPlatePolygonsPx.map((plate, idx) => (
              <polygon
                key={`plate-${idx}`}
                points={polygonPointsToSvgAttr(plate)}
                fill={plan.palette.chassisPlateFillHex}
                fillOpacity={plan.chassisStyle?.plateOpacity ?? 0.85}
                stroke={plan.palette.chassisTrimHex}
                strokeOpacity={0.68}
                strokeWidth={1.25}
                strokeLinejoin="round"
              />
            ))}

            {/* Costuras estructurales por chasis */}
            {plan.chassisStyle?.seamLinesNorm.map(([a, b], idx) => (
              <line
                key={`seam-${idx}`}
                x1={(a.x * hullR).toFixed(2)}
                y1={(a.y * hullR).toFixed(2)}
                x2={(b.x * hullR).toFixed(2)}
                y2={(b.y * hullR).toFixed(2)}
                stroke={plan.palette.strokeHex}
                strokeOpacity={0.34}
                strokeWidth={1.1}
              />
            ))}

            {/* Núcleo interno del chasis (conserva el color de la evolución / skin) */}
            {plan.innerCorePolygonPx && (
              <polygon
                points={polygonPointsToSvgAttr(plan.innerCorePolygonPx)}
                fill={plan.palette.innerCoreHex}
                stroke={plan.palette.accentHex}
                strokeWidth={1.5}
                strokeLinejoin="round"
              />
            )}

            {/* Remaches técnicos del chasis */}
            {plan.chassisStyle?.rivetPointsNorm.map((pt, idx) => (
              <circle
                key={`rivet-${idx}`}
                cx={(pt.x * hullR).toFixed(2)}
                cy={(pt.y * hullR).toFixed(2)}
                r={1.35}
                fill={plan.palette.chassisTrimHex}
                fillOpacity={0.8}
              />
            ))}
          </g>
        )}

        {/* CAPA 4: MID (Defensas y módulos integrados al chasis) */}
        {plan.midModules.map((mod) => renderSlotModuleSvg(mod, hullR))}

        {/* CAPA 5: OVER (Torretas, misiles, bobinas eléctricas, especiales, universales) */}
        {plan.overModules.map((mod) => renderSlotModuleSvg(mod, hullR))}

        {/* PUNTOS DE ANCLAJE INTERACTIVOS EN EL CONSTRUCTOR */}
        {showSlotAnchors &&
          plan.slotModules.map((mod) => {
            const isSelected = selectedSlotId === mod.slotId;
            const isOccupied = mod.componentId !== null;
            const anchorColor = SLOT_ANCHOR_COLORS[mod.slotType];
            return (
              <g
                key={`anchor-${mod.slotId}`}
                transform={`translate(${mod.offsetX.toFixed(2)}, ${mod.offsetY.toFixed(2)})`}
                onClick={onSelectSlot ? () => onSelectSlot(mod.slotId) : undefined}
                className={onSelectSlot ? 'cursor-pointer' : undefined}
              >
                {isSelected && (
                  <circle
                    cx={0}
                    cy={0}
                    r={10.5}
                    fill={anchorColor}
                    fillOpacity={0.18}
                    stroke={anchorColor}
                    strokeWidth={1.8}
                  />
                )}
                <circle
                  cx={0}
                  cy={0}
                  r={isOccupied ? 4.2 : 5.2}
                  fill={isOccupied ? anchorColor : '#020617'}
                  fillOpacity={isOccupied ? 0.9 : 0.85}
                  stroke={isSelected ? '#ffffff' : anchorColor}
                  strokeWidth={isSelected ? 1.8 : 1.3}
                  strokeDasharray={isOccupied ? undefined : '2.2 1.8'}
                />
              </g>
            );
          })}
      </g>
    </svg>
  );
};
