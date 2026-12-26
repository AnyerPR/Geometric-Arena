/**
 * Motor Canvas 2D puramente visual para la presentación animada del
 * MERCADO MECA UNION (hangar futurista).
 *
 * Garantías estrictas:
 * - Consume exclusivamente `buildMecaRenderPlan`, `MECA_CHASSIS_CATALOG`,
 *   `MECA_COMPONENT_CATALOG` y los parámetros reales (`weaponSpec`, `subsystemBehavior`).
 * - No duplica lógica de combate ni muta daño, energía, inventario, presets ni partidas.
 * - Preserva geometría, proporciones, puntos de anclaje y orden de capas
 *   (`UNDER -> WEAPON -> HULL -> MID -> OVER`) de los 4 chasis y los 18 componentes.
 * - Distingue visualmente piezas/chasis proyectados no poseídos o no instalados
 *   mediante renderizado holográfico translúcido con líneas de escaneo.
 */

import {
  getMecaChassis,
  getMecaComponent,
} from '../../../shared/config/MecaCatalogConfig';
import type { MecaPurchaseItemKind } from '../../../shared/meca/MecaPersistence';
import type {
  MecaChassisDefinition,
  MecaComponentDefinition,
  MecaResolvedCombatProfile,
  MecaSlotType,
} from '../../../shared/meca/MecaTypes';
import type {
  EvolutionDefinitionSpec,
  Vector2D,
} from '../../../shared/types/SimulationTypes';
import {
  MECA_CHASSIS_VISUAL_STYLES,
  MECA_VISUAL_MODULE_SPECS,
  buildMecaRenderPlan,
  mecaHexNumberToCss,
  type MecaRenderedSlotModule,
  type MecaRenderedWeaponVisual,
  type MecaVisualPalette,
  type MecaVisualRenderPlan,
} from './MecaRenderer';
import {
  getMecaItemAnimationDescriptor,
  verifyMecaAnimationCatalogCoverage,
  type MecaHangarAnimationCategory,
  type MecaItemAnimationDescriptor,
} from './MecaHangarAnimationCatalog';

export {
  getMecaItemAnimationDescriptor,
  verifyMecaAnimationCatalogCoverage,
  type MecaHangarAnimationCategory,
  type MecaItemAnimationDescriptor,
};

const SLOT_ANCHOR_COLORS: Readonly<Record<MecaSlotType, string>> = {
  WEAPON: '#38bdf8',
  THRUSTER: '#fb923c',
  ELECTRIC: '#22d3ee',
  MISSILE: '#f87171',
  TURRET: '#34d399',
  DEFENSE: '#cbd5e1',
  SPECIAL: '#c084fc',
  UNIVERSAL: '#fbbf24',
};

export interface MecaHangarVehicleFrameOptions {
  readonly ctx: CanvasRenderingContext2D;
  readonly width: number;
  readonly height: number;
  readonly timeMs: number;
  readonly demoBurstTimeMs: number;
  readonly transitionProgress: number; // 0..1 (1 = settled)
  readonly vehicleAngleRad: number;
  readonly profile: MecaResolvedCombatProfile;
  readonly evolution: EvolutionDefinitionSpec;
  readonly skinId?: string | null;
  readonly selectedSlotId?: string | null;
  readonly selectedSlotLabel?: string | null;
  readonly showSlotAnchors: boolean;
  readonly holographicSlotIds: ReadonlySet<string>;
  readonly isChassisHolographic: boolean;
  readonly reducedMotion: boolean;
}

export interface MecaComponentShowcaseFrameOptions {
  readonly ctx: CanvasRenderingContext2D;
  readonly width: number;
  readonly height: number;
  readonly timeMs: number;
  readonly demoBurstTimeMs: number;
  readonly transitionProgress: number;
  readonly angleRad: number;
  readonly itemKind: MecaPurchaseItemKind;
  readonly itemId: string;
  readonly evolution: EvolutionDefinitionSpec;
  readonly skinId?: string | null;
  readonly isHolographic: boolean;
  readonly reducedMotion: boolean;
}

const SLOT_SHORT_LABELS: Readonly<Record<MecaSlotType, string>> = {
  WEAPON: 'Cañón',
  THRUSTER: 'Propulsor',
  ELECTRIC: 'Eléctrico',
  MISSILE: 'Misiles',
  TURRET: 'Torreta',
  DEFENSE: 'Defensa',
  SPECIAL: 'Especial',
  UNIVERSAL: 'Universal',
};

// ============================================================================
// UTILIDADES CANVAS 2D
// ============================================================================

function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

function drawRoundedRectPath(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
): void {
  const radius = Math.max(0, Math.min(r, Math.abs(w) / 2, Math.abs(h) / 2));
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.lineTo(x + w - radius, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + radius);
  ctx.lineTo(x + w, y + h - radius);
  ctx.quadraticCurveTo(x + w, y + h, x + w - radius, y + h);
  ctx.lineTo(x + radius, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - radius);
  ctx.lineTo(x, y + radius);
  ctx.quadraticCurveTo(x, y, x + radius, y);
  ctx.closePath();
}

function drawPolygonPath(
  ctx: CanvasRenderingContext2D,
  pts: readonly Vector2D[]
): void {
  if (pts.length === 0) return;
  ctx.beginPath();
  ctx.moveTo(pts[0].x, pts[0].y);
  for (let i = 1; i < pts.length; i += 1) {
    ctx.lineTo(pts[i].x, pts[i].y);
  }
  ctx.closePath();
}

function drawPolyCoords(
  ctx: CanvasRenderingContext2D,
  coords: readonly (readonly [number, number])[]
): void {
  if (coords.length === 0) return;
  ctx.beginPath();
  ctx.moveTo(coords[0][0], coords[0][1]);
  for (let i = 1; i < coords.length; i += 1) {
    ctx.lineTo(coords[i][0], coords[i][1]);
  }
  ctx.closePath();
}

function drawHexagonAt(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  r: number,
  rotRad = 0
): void {
  ctx.beginPath();
  for (let i = 0; i < 6; i += 1) {
    const a = rotRad + (i * Math.PI) / 3;
    const px = x + Math.cos(a) * r;
    const py = y + Math.sin(a) * r;
    if (i === 0) ctx.moveTo(px, py);
    else ctx.lineTo(px, py);
  }
  ctx.closePath();
}

function drawDiamondAt(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  rx: number,
  ry: number
): void {
  ctx.beginPath();
  ctx.moveTo(x + rx, y);
  ctx.lineTo(x, y + ry);
  ctx.lineTo(x - rx, y);
  ctx.lineTo(x, y - ry);
  ctx.closePath();
}

function drawJitteredLightning(
  ctx: CanvasRenderingContext2D,
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  colorHex: string,
  alpha: number,
  seed: number,
  amplitude = 6.5
): void {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const dist = Math.hypot(dx, dy) || 1;
  const nx = -dy / dist;
  const ny = dx / dist;
  const steps = 6;

  // Resplandor exterior (idéntico al estilo de MecaOfflineSubsystemRenderer)
  ctx.save();
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.strokeStyle = colorHex;
  ctx.globalAlpha = clamp01(alpha * 0.48);
  ctx.lineWidth = 4.2;
  ctx.beginPath();
  ctx.moveTo(x1, y1);
  for (let k = 1; k < steps; k += 1) {
    const t = k / steps;
    const jitter = Math.sin(seed + k * 2.3) * amplitude;
    ctx.lineTo(x1 + dx * t + nx * jitter, y1 + dy * t + ny * jitter);
  }
  ctx.lineTo(x2, y2);
  ctx.stroke();

  // Núcleo eléctrico brillante
  ctx.strokeStyle = '#e0f2fe';
  ctx.globalAlpha = clamp01(alpha);
  ctx.lineWidth = 1.65;
  ctx.beginPath();
  ctx.moveTo(x1, y1);
  for (let k = 1; k < steps; k += 1) {
    const t = k / steps;
    const jitter = Math.sin(seed + k * 2.3) * (amplitude * 0.65);
    ctx.lineTo(x1 + dx * t + nx * jitter, y1 + dy * t + ny * jitter);
  }
  ctx.lineTo(x2, y2);
  ctx.stroke();
  ctx.restore();
}

function drawHoloTargetNode(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  radius: number,
  accentHex: string,
  timeMs: number,
  hitPulse: number
): void {
  ctx.save();
  ctx.translate(x, y);

  const pulse = 0.72 + 0.28 * Math.sin(timeMs * 0.008);
  if (hitPulse > 0.02) {
    ctx.strokeStyle = '#ffffff';
    ctx.globalAlpha = hitPulse * 0.75;
    ctx.lineWidth = 1.8;
    ctx.beginPath();
    ctx.arc(0, 0, radius + (1 - hitPulse) * 14, 0, Math.PI * 2);
    ctx.stroke();
  }

  ctx.rotate(timeMs * 0.0014);
  ctx.strokeStyle = accentHex;
  ctx.globalAlpha = 0.55 * pulse + hitPulse * 0.4;
  ctx.lineWidth = 1.25;
  ctx.setLineDash([4, 3]);
  ctx.beginPath();
  ctx.arc(0, 0, radius + 3.5, 0, Math.PI * 2);
  ctx.stroke();
  ctx.setLineDash([]);

  drawHexagonAt(ctx, 0, 0, radius, 0);
  ctx.fillStyle = hitPulse > 0.2 ? accentHex : 'rgba(6, 28, 38, 0.8)';
  ctx.globalAlpha = hitPulse > 0.2 ? 0.55 : 0.85;
  ctx.fill();
  ctx.strokeStyle = hitPulse > 0.2 ? '#ffffff' : accentHex;
  ctx.globalAlpha = 0.9;
  ctx.lineWidth = 1.4;
  ctx.stroke();

  ctx.fillStyle = '#e0f2fe';
  ctx.globalAlpha = 0.9;
  ctx.beginPath();
  ctx.arc(0, 0, Math.max(1.8, radius * 0.25), 0, Math.PI * 2);
  ctx.fill();

  ctx.restore();
}

// ============================================================================
// FONDO DE HANGAR FUTURISTA
// ============================================================================

function drawHangarBackdrop(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  cx: number,
  cy: number,
  platformRadius: number,
  accentHex: string,
  timeMs: number,
  isHolographicMode: boolean,
  reducedMotion: boolean
): void {
  // Base profunda de hangar industrial-espacial
  const bgGrad = ctx.createRadialGradient(
    cx,
    cy,
    platformRadius * 0.08,
    cx,
    cy,
    Math.max(width, height) * 0.78
  );
  bgGrad.addColorStop(0, isHolographicMode ? '#092434' : '#082630');
  bgGrad.addColorStop(0.5, '#04141c');
  bgGrad.addColorStop(1, '#02080d');
  ctx.fillStyle = bgGrad;
  ctx.fillRect(0, 0, width, height);

  // Rejilla táctica sutil con atenuación radial
  ctx.save();
  const gridStep = 28;
  ctx.strokeStyle = 'rgba(45, 212, 191, 0.055)';
  ctx.lineWidth = 1;
  ctx.beginPath();
  for (let x = cx % gridStep; x < width; x += gridStep) {
    ctx.moveTo(x, 0);
    ctx.lineTo(x, height);
  }
  for (let y = cy % gridStep; y < height; y += gridStep) {
    ctx.moveTo(0, y);
    ctx.lineTo(width, y);
  }
  ctx.stroke();
  ctx.restore();

  // Iluminación holográfica inferior bajo la plataforma giratoria
  const glowGrad = ctx.createRadialGradient(
    cx,
    cy,
    platformRadius * 0.12,
    cx,
    cy,
    platformRadius * 1.48
  );
  glowGrad.addColorStop(0, `${accentHex}30`);
  glowGrad.addColorStop(0.55, `${accentHex}10`);
  glowGrad.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = glowGrad;
  ctx.beginPath();
  ctx.arc(cx, cy, platformRadius * 1.48, 0, Math.PI * 2);
  ctx.fill();

  const slowSpin = reducedMotion ? 0 : timeMs * 0.00022;

  // Anillo exterior graduado de plataforma de ensamblaje
  ctx.save();
  ctx.translate(cx, cy);

  ctx.strokeStyle = 'rgba(56, 189, 248, 0.22)';
  ctx.lineWidth = 1.2;
  ctx.beginPath();
  ctx.arc(0, 0, platformRadius * 1.12, 0, Math.PI * 2);
  ctx.stroke();

  // Segmentos de escáner giratorios
  ctx.save();
  ctx.rotate(slowSpin);
  ctx.strokeStyle = accentHex;
  ctx.globalAlpha = 0.34;
  ctx.lineWidth = 2.2;
  for (let i = 0; i < 4; i += 1) {
    const start = i * (Math.PI / 2) + 0.25;
    ctx.beginPath();
    ctx.arc(0, 0, platformRadius * 1.04, start, start + 0.58);
    ctx.stroke();
  }
  ctx.restore();

  // Marcas radiales de precisión (24 ticks)
  ctx.save();
  ctx.rotate(-slowSpin * 0.55);
  for (let i = 0; i < 24; i += 1) {
    const a = (i * Math.PI * 2) / 24;
    const isMajor = i % 6 === 0;
    const r0 = platformRadius * (isMajor ? 0.9 : 0.95);
    const r1 = platformRadius * 1.01;
    ctx.strokeStyle = isMajor ? 'rgba(94, 234, 212, 0.42)' : 'rgba(94, 234, 212, 0.16)';
    ctx.lineWidth = isMajor ? 1.5 : 1;
    ctx.beginPath();
    ctx.moveTo(Math.cos(a) * r0, Math.sin(a) * r0);
    ctx.lineTo(Math.cos(a) * r1, Math.sin(a) * r1);
    ctx.stroke();
  }
  ctx.restore();

  // Anillo interior de mesa giratoria
  ctx.strokeStyle = 'rgba(45, 212, 191, 0.16)';
  ctx.lineWidth = 1;
  ctx.setLineDash([5, 6]);
  ctx.beginPath();
  ctx.arc(0, 0, platformRadius * 0.72, 0, Math.PI * 2);
  ctx.stroke();
  ctx.setLineDash([]);

  // Ejes cardinales tenues
  ctx.strokeStyle = 'rgba(56, 189, 248, 0.11)';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(-platformRadius * 1.24, 0);
  ctx.lineTo(platformRadius * 1.24, 0);
  ctx.moveTo(0, -platformRadius * 1.24);
  ctx.lineTo(0, platformRadius * 1.24);
  ctx.stroke();

  ctx.restore();

  // Escuadras HUD minimalistas en las 4 esquinas del visor
  const pad = 12;
  const cornerLen = 16;
  ctx.save();
  ctx.strokeStyle = 'rgba(45, 212, 191, 0.34)';
  ctx.lineWidth = 1.4;
  ctx.beginPath();
  // Top-left
  ctx.moveTo(pad, pad + cornerLen);
  ctx.lineTo(pad, pad);
  ctx.lineTo(pad + cornerLen, pad);
  // Top-right
  ctx.moveTo(width - pad - cornerLen, pad);
  ctx.lineTo(width - pad, pad);
  ctx.lineTo(width - pad, pad + cornerLen);
  // Bottom-left
  ctx.moveTo(pad, height - pad - cornerLen);
  ctx.lineTo(pad, height - pad);
  ctx.lineTo(pad + cornerLen, height - pad);
  // Bottom-right
  ctx.moveTo(width - pad - cornerLen, height - pad);
  ctx.lineTo(width - pad, height - pad);
  ctx.lineTo(width - pad, height - pad - cornerLen);
  ctx.stroke();
  ctx.restore();
}

// ============================================================================
// RENDERIZADO DE ARMAS (CANVAS 2D FIDELIDAD 1:1 CON MecaShipPreviewSvg)
// ============================================================================

function drawWeaponModuleCanvas(
  ctx: CanvasRenderingContext2D,
  weapon: MecaRenderedWeaponVisual,
  palette: MecaVisualPalette,
  recoilOffsetPx: number,
  muzzleFlashAlpha: number,
  isHolographic: boolean,
  timeMs: number
): void {
  const { mount } = weapon;
  const L = mount.length;
  const W = mount.width;
  const halfW = W / 2;

  ctx.save();
  ctx.translate(mount.offsetX, mount.offsetY);
  ctx.rotate(mount.angleOffsetRad);
  ctx.translate(-recoilOffsetPx, 0);

  const holoAlpha = isHolographic
    ? 0.54 + 0.14 * Math.sin(timeMs * 0.008)
    : 1;
  ctx.globalAlpha = holoAlpha;

  const fillMain = isHolographic ? 'rgba(14, 116, 144, 0.34)' : palette.barrelFillHex;
  const strokeAccent = isHolographic ? '#67e8f9' : weapon.primaryHex;
  const strokeSec = isHolographic ? '#a5f3fc' : weapon.secondaryHex;
  const glowCol = isHolographic ? '#ecfeff' : weapon.glowHex;

  if (weapon.source === 'CLASSIC_EVOLUTION' || !weapon.visualModuleId) {
    drawRoundedRectPath(ctx, -4, -halfW, L + 4, W, Math.min(2.6, W * 0.24));
    ctx.fillStyle = fillMain;
    ctx.fill();
    ctx.strokeStyle = isHolographic ? '#67e8f9' : palette.barrelStrokeHex;
    ctx.lineWidth = 1.7;
    ctx.stroke();

    drawRoundedRectPath(ctx, L - 6, -halfW + 1.5, 5, Math.max(2, W - 3), 1);
    ctx.fillStyle = isHolographic ? '#a5f3fc' : palette.accentHex;
    ctx.fill();
  } else {
    switch (weapon.visualModuleId) {
      case 'vmod_weapon_twin_pulse': {
        const barrelW = Math.max(3.6, W * 0.34);
        const gap = Math.max(2.6, W * 0.26);
        drawRoundedRectPath(ctx, -5, -halfW - 1, 13, W + 2, 2);
        ctx.fillStyle = isHolographic ? 'rgba(8, 51, 68, 0.45)' : '#0f172a';
        ctx.fill();
        ctx.strokeStyle = strokeSec;
        ctx.lineWidth = 1.3;
        ctx.stroke();

        // Superior & inferior
        drawRoundedRectPath(ctx, 2, -gap / 2 - barrelW, L - 2, barrelW, 1.5);
        ctx.fillStyle = fillMain;
        ctx.fill();
        ctx.strokeStyle = strokeAccent;
        ctx.lineWidth = 1.5;
        ctx.stroke();

        drawRoundedRectPath(ctx, 2, gap / 2, L - 2, barrelW, 1.5);
        ctx.fillStyle = fillMain;
        ctx.fill();
        ctx.strokeStyle = strokeAccent;
        ctx.lineWidth = 1.5;
        ctx.stroke();

        // Puente sincronizador
        ctx.strokeStyle = strokeSec;
        ctx.lineWidth = 1.6;
        ctx.beginPath();
        ctx.moveTo(L * 0.56, -gap / 2 - barrelW);
        ctx.lineTo(L * 0.56, gap / 2 + barrelW);
        ctx.stroke();

        // Bocas brillantes
        ctx.fillStyle = glowCol;
        drawRoundedRectPath(ctx, L - 4.5, -gap / 2 - barrelW + 0.8, 4, barrelW - 1.6, 0.8);
        ctx.fill();
        drawRoundedRectPath(ctx, L - 4.5, gap / 2 + 0.8, 4, barrelW - 1.6, 0.8);
        ctx.fill();
        break;
      }

      case 'vmod_weapon_heavy_rail': {
        const railW = Math.max(3.4, W * 0.28);
        const innerChannel = Math.max(2.8, W * 0.22);
        drawPolyCoords(ctx, [
          [-6, -halfW - 2],
          [11, -halfW - 0.5],
          [14, halfW + 0.5],
          [-6, halfW + 2],
        ]);
        ctx.fillStyle = isHolographic ? 'rgba(49, 46, 129, 0.35)' : '#1e1b4b';
        ctx.fill();
        ctx.strokeStyle = strokeAccent;
        ctx.lineWidth = 1.6;
        ctx.stroke();

        // Canal electromagnético energizado
        ctx.fillStyle = strokeAccent;
        ctx.globalAlpha = holoAlpha * (0.55 + 0.35 * muzzleFlashAlpha);
        ctx.fillRect(4, -innerChannel / 2, L - 6, innerChannel);
        ctx.globalAlpha = holoAlpha;

        drawRoundedRectPath(ctx, 2, -innerChannel / 2 - railW, L - 1, railW, 1);
        ctx.fillStyle = fillMain;
        ctx.fill();
        ctx.strokeStyle = strokeSec;
        ctx.lineWidth = 1.4;
        ctx.stroke();

        drawRoundedRectPath(ctx, 2, innerChannel / 2, L - 1, railW, 1);
        ctx.fillStyle = fillMain;
        ctx.fill();
        ctx.strokeStyle = strokeSec;
        ctx.lineWidth = 1.4;
        ctx.stroke();

        // Bobinas aceleradoras
        for (const t of [0.32, 0.56, 0.78]) {
          drawRoundedRectPath(
            ctx,
            L * t - 1.5,
            -innerChannel / 2 - railW - 1,
            3,
            innerChannel + railW * 2 + 2,
            0.8
          );
          ctx.fillStyle = glowCol;
          ctx.fill();
        }
        break;
      }

      case 'vmod_weapon_kinetic_scatter': {
        const rearHalf = halfW * 0.68;
        const frontHalf = halfW * 1.18;
        drawPolyCoords(ctx, [
          [-5, -rearHalf],
          [L, -frontHalf],
          [L, frontHalf],
          [-5, rearHalf],
        ]);
        ctx.fillStyle = fillMain;
        ctx.fill();
        ctx.strokeStyle = strokeAccent;
        ctx.lineWidth = 1.7;
        ctx.stroke();

        ctx.strokeStyle = strokeSec;
        ctx.lineWidth = 1.3;
        ctx.beginPath();
        ctx.moveTo(6, -rearHalf * 0.55);
        ctx.lineTo(L - 3, -frontHalf * 0.55);
        ctx.moveTo(6, rearHalf * 0.55);
        ctx.lineTo(L - 3, frontHalf * 0.55);
        ctx.stroke();

        ctx.fillStyle = glowCol;
        for (const yPos of [-frontHalf * 0.56, 0, frontHalf * 0.56]) {
          drawRoundedRectPath(ctx, L - 4.5, yPos - 1.6, 4.2, 3.2, 0.8);
          ctx.fill();
        }
        break;
      }

      case 'vmod_weapon_plasma_stream': {
        const r = halfW * 0.85;
        drawRoundedRectPath(ctx, -4, -r, L + 1, r * 2, r * 0.75);
        ctx.fillStyle = isHolographic ? 'rgba(8, 47, 73, 0.42)' : '#082f49';
        ctx.fill();
        ctx.strokeStyle = strokeAccent;
        ctx.lineWidth = 1.6;
        ctx.stroke();

        drawRoundedRectPath(ctx, 2, -r * 0.36, L - 4, r * 0.72, r * 0.35);
        ctx.fillStyle = strokeSec;
        ctx.fill();

        ctx.strokeStyle = glowCol;
        ctx.lineWidth = 1.8;
        ctx.lineCap = 'round';
        for (const t of [0.3, 0.58, 0.84]) {
          ctx.beginPath();
          ctx.moveTo(L * t, -r - 1.4);
          ctx.lineTo(L * t, r + 1.4);
          ctx.stroke();
        }

        ctx.beginPath();
        ctx.arc(L - 1, 0, Math.max(2.2, r * 0.48), 0, Math.PI * 2);
        ctx.fillStyle = glowCol;
        ctx.fill();
        ctx.strokeStyle = strokeAccent;
        ctx.lineWidth = 1.2;
        ctx.stroke();
        break;
      }
    }
  }

  // Destello de boca al disparar
  if (muzzleFlashAlpha > 0.02) {
    const flashR = Math.max(6, W * 0.85) * (0.7 + 0.5 * muzzleFlashAlpha);
    const fGrad = ctx.createRadialGradient(L + 1, 0, 0.5, L + 1, 0, flashR * 1.4);
    fGrad.addColorStop(0, '#ffffff');
    fGrad.addColorStop(0.4, glowCol);
    fGrad.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.globalAlpha = clamp01(muzzleFlashAlpha * 0.95);
    ctx.fillStyle = fGrad;
    ctx.beginPath();
    ctx.arc(L + 1, 0, flashR * 1.4, 0, Math.PI * 2);
    ctx.fill();
  }

  // Contorno holográfico punteado si la pieza es proyección no poseída
  if (isHolographic) {
    ctx.globalAlpha = 0.72;
    ctx.strokeStyle = '#67e8f9';
    ctx.lineWidth = 1;
    ctx.setLineDash([3, 2]);
    ctx.strokeRect(-7, -halfW - 3.5, L + 11, W + 7);
    ctx.setLineDash([]);
  }

  ctx.restore();
}

// ============================================================================
// RENDERIZADO DE LOS 14 MÓDULOS NO-ARMA (CANVAS 2D + ANIMACIONES VIVAS)
// ============================================================================

function drawSlotModuleCanvas(
  ctx: CanvasRenderingContext2D,
  mod: MecaRenderedSlotModule,
  hullRadiusPx: number,
  timeMs: number,
  isHolographic: boolean,
  reducedMotion: boolean,
  turretLocalAimRad = 0,
  effectIntensity = 0
): void {
  if (!mod.spec || mod.isWeaponMount) return;
  const { spec } = mod;
  const scale = (hullRadiusPx / 27) * spec.scaleFactor;

  ctx.save();
  ctx.translate(mod.offsetX, mod.offsetY);
  ctx.rotate(mod.angleOffsetRad);
  ctx.scale(scale, scale);

  const holoAlpha = isHolographic
    ? 0.56 + 0.14 * Math.sin(timeMs * 0.008)
    : 1;
  ctx.globalAlpha = holoAlpha;

  const primary = isHolographic ? '#38bdf8' : spec.primaryHex;
  const secondary = isHolographic ? '#a5f3fc' : spec.secondaryHex;
  const glow = isHolographic ? '#ecfeff' : spec.glowHex;
  const flicker = reducedMotion ? 0.92 : 0.78 + 0.26 * Math.sin(timeMs * 0.036 + mod.offsetX);
  const pulse = reducedMotion ? 0.7 : 0.5 + 0.5 * Math.sin(timeMs * 0.007 + mod.offsetY);

  switch (spec.silhouetteKind) {
    case 'THRUSTER_VECTOR': {
      const lenBoost = (1 + effectIntensity * 0.45) * flicker;
      // Llamas vectoriales animadas
      ctx.fillStyle = secondary;
      ctx.globalAlpha = holoAlpha * 0.82;
      drawPolyCoords(ctx, [
        [6, -9],
        [6 + 14 * lenBoost, -6],
        [6 + 14 * lenBoost, -2],
        [6, -3],
      ]);
      ctx.fill();
      drawPolyCoords(ctx, [
        [6, 9],
        [6 + 14 * lenBoost, 6],
        [6 + 14 * lenBoost, 2],
        [6, 3],
      ]);
      ctx.fill();

      ctx.fillStyle = glow;
      ctx.globalAlpha = holoAlpha * 0.96;
      drawPolyCoords(ctx, [
        [6, -6],
        [6 + 9.5 * lenBoost, -4.5],
        [6, -3],
      ]);
      ctx.fill();
      drawPolyCoords(ctx, [
        [6, 6],
        [6 + 9.5 * lenBoost, 4.5],
        [6, 3],
      ]);
      ctx.fill();

      // Partículas de escape vectoriales
      if (!reducedMotion) {
        for (let i = 0; i < 4; i += 1) {
          const p = ((timeMs * 0.0024 + i * 0.25) % 1);
          const px = 12 + p * 18 * (1 + effectIntensity * 0.35);
          const py = (i % 2 === 0 ? -4.5 : 4.5) + Math.sin(timeMs * 0.01 + i) * 1.4;
          ctx.globalAlpha = holoAlpha * (1 - p) * 0.85;
          ctx.fillStyle = glow;
          ctx.beginPath();
          ctx.arc(px, py, 1.5 * (1 - p * 0.5), 0, Math.PI * 2);
          ctx.fill();
        }
      }

      // Dos toberas
      ctx.globalAlpha = holoAlpha;
      drawRoundedRectPath(ctx, -5, -10, 12, 7.5, 2);
      ctx.fillStyle = isHolographic ? 'rgba(8, 47, 73, 0.48)' : '#0f172a';
      ctx.fill();
      ctx.strokeStyle = secondary;
      ctx.lineWidth = 1.5;
      ctx.stroke();

      drawRoundedRectPath(ctx, -5, 2.5, 12, 7.5, 2);
      ctx.fill();
      ctx.stroke();
      break;
    }

    case 'THRUSTER_OVERDRIVE': {
      const lenBoost = (1 + effectIntensity * 0.5) * flicker;
      // Triple llama intensa ámbar-naranja
      ctx.fillStyle = primary;
      ctx.globalAlpha = holoAlpha * 0.88;
      drawPolyCoords(ctx, [
        [6, -11],
        [6 + 19 * lenBoost, -5.2],
        [6 + 13 * lenBoost, 0],
        [6 + 19 * lenBoost, 5.2],
        [6, 11],
      ]);
      ctx.fill();

      ctx.fillStyle = glow;
      ctx.globalAlpha = holoAlpha * 0.98;
      drawPolyCoords(ctx, [
        [6, -6],
        [6 + 14.5 * lenBoost, 0],
        [6, 6],
      ]);
      ctx.fill();

      if (!reducedMotion) {
        for (let i = 0; i < 6; i += 1) {
          const p = ((timeMs * 0.003 + i * 0.17) % 1);
          const px = 14 + p * 24 * (1 + effectIntensity * 0.35);
          const py = ((i % 3) - 1) * 4.4 + Math.sin(timeMs * 0.018 + i * 2) * 1.6;
          ctx.globalAlpha = holoAlpha * (1 - p) * 0.9;
          ctx.fillStyle = i % 2 === 0 ? glow : secondary;
          ctx.beginPath();
          ctx.arc(px, py, 1.8 * (1 - p * 0.45), 0, Math.PI * 2);
          ctx.fill();
        }
      }

      ctx.globalAlpha = holoAlpha;
      drawPolyCoords(ctx, [
        [-6, -12],
        [7, -10],
        [9, 0],
        [7, 10],
        [-6, 12],
      ]);
      ctx.fillStyle = isHolographic ? 'rgba(67, 20, 7, 0.48)' : '#1c1917';
      ctx.fill();
      ctx.strokeStyle = secondary;
      ctx.lineWidth = 1.6;
      ctx.stroke();

      ctx.strokeStyle = glow;
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      ctx.moveTo(-2, -7);
      ctx.lineTo(5, -7);
      ctx.moveTo(-2, 7);
      ctx.lineTo(5, 7);
      ctx.stroke();
      break;
    }

    case 'ELECTRIC_TESLA_ARC': {
      ctx.beginPath();
      ctx.arc(0, 0, 7.5, 0, Math.PI * 2);
      ctx.fillStyle = isHolographic ? 'rgba(8, 47, 73, 0.45)' : '#082f49';
      ctx.fill();
      ctx.strokeStyle = secondary;
      ctx.lineWidth = 1.5;
      ctx.stroke();

      ctx.save();
      ctx.rotate(reducedMotion ? 0 : timeMs * 0.004);
      ctx.beginPath();
      ctx.arc(0, 0, 4.4, 0, Math.PI * 2);
      ctx.strokeStyle = glow;
      ctx.lineWidth = 1.4;
      ctx.setLineDash([3, 2]);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.restore();

      ctx.beginPath();
      ctx.arc(0, 0, 2.2 + effectIntensity * 1.1, 0, Math.PI * 2);
      ctx.fillStyle = glow;
      ctx.fill();

      // Chispa perimetral
      ctx.strokeStyle = glow;
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      ctx.moveTo(5, -4);
      ctx.lineTo(9, -1 + (reducedMotion ? 0 : Math.sin(timeMs * 0.03) * 1.5));
      ctx.lineTo(7, 2);
      ctx.lineTo(12, 0);
      ctx.stroke();
      break;
    }

    case 'ELECTRIC_CHAIN_CAPACITOR': {
      drawPolyCoords(ctx, [
        [-6, -7],
        [7, -5],
        [9, 0],
        [7, 5],
        [-6, 7],
        [-8, 0],
      ]);
      ctx.fillStyle = isHolographic ? 'rgba(30, 27, 75, 0.45)' : '#1e1b4b';
      ctx.fill();
      ctx.strokeStyle = secondary;
      ctx.lineWidth = 1.5;
      ctx.stroke();

      ctx.fillStyle = glow;
      ctx.beginPath();
      ctx.arc(-3, -3.4, 2, 0, Math.PI * 2);
      ctx.arc(-3, 3.4, 2, 0, Math.PI * 2);
      ctx.fill();

      ctx.beginPath();
      ctx.arc(4.2, 0, 2.4 + effectIntensity * 0.9, 0, Math.PI * 2);
      ctx.fillStyle = primary;
      ctx.fill();
      ctx.strokeStyle = glow;
      ctx.lineWidth = 1;
      ctx.stroke();

      ctx.strokeStyle = glow;
      ctx.lineWidth = 1.3;
      ctx.beginPath();
      ctx.moveTo(-1, -3);
      ctx.lineTo(2.5, -0.5);
      ctx.lineTo(-1, 3);
      ctx.stroke();
      break;
    }

    case 'MISSILE_MICRO_HOMING': {
      drawRoundedRectPath(ctx, -7, -6.5, 13, 13, 2.2);
      ctx.fillStyle = isHolographic ? 'rgba(31, 41, 55, 0.45)' : '#1f2937';
      ctx.fill();
      ctx.strokeStyle = primary;
      ctx.lineWidth = 1.5;
      ctx.stroke();

      ctx.fillStyle = secondary;
      drawPolyCoords(ctx, [
        [4, -4.5],
        [10, -2.6],
        [4, -0.8],
      ]);
      ctx.fill();
      drawPolyCoords(ctx, [
        [4, 0.8],
        [10, 2.6],
        [4, 4.5],
      ]);
      ctx.fill();

      ctx.strokeStyle = glow;
      ctx.lineWidth = 1.1;
      ctx.beginPath();
      ctx.moveTo(-4, 0);
      ctx.lineTo(4, 0);
      ctx.stroke();
      break;
    }

    case 'MISSILE_TACTICAL_SALVO': {
      drawRoundedRectPath(ctx, -8.5, -8.5, 16, 17, 2);
      ctx.fillStyle = isHolographic ? 'rgba(39, 18, 22, 0.45)' : '#271216';
      ctx.fill();
      ctx.strokeStyle = primary;
      ctx.lineWidth = 1.6;
      ctx.stroke();

      for (const yPos of [-5.2, -1.8, 1.8, 5.2]) {
        ctx.fillStyle = isHolographic ? 'rgba(69, 10, 10, 0.45)' : '#450a0a';
        ctx.fillRect(-5.5, yPos - 1.1, 9.5, 2.2);
        ctx.fillStyle = secondary;
        drawPolyCoords(ctx, [
          [4, yPos - 1.3],
          [9.5, yPos],
          [4, yPos + 1.3],
        ]);
        ctx.fill();
      }
      break;
    }

    case 'TURRET_LASER_SENTINEL': {
      // Base octogonal fija
      drawPolyCoords(ctx, [
        [7, -3],
        [3, -7],
        [-3, -7],
        [-7, -3],
        [-7, 3],
        [-3, 7],
        [3, 7],
        [7, 3],
      ]);
      ctx.fillStyle = isHolographic ? 'rgba(6, 78, 59, 0.45)' : '#064e3b';
      ctx.fill();
      ctx.strokeStyle = secondary;
      ctx.lineWidth = 1.6;
      ctx.stroke();

      // Cañón rotatorio que sigue objetivos
      ctx.save();
      ctx.rotate(turretLocalAimRad);
      drawRoundedRectPath(ctx, 3, -2.2, 12, 4.4, 1.4);
      ctx.fillStyle = isHolographic ? 'rgba(15, 23, 42, 0.5)' : '#0f172a';
      ctx.fill();
      ctx.strokeStyle = primary;
      ctx.lineWidth = 1.3;
      ctx.stroke();

      ctx.beginPath();
      ctx.arc(14.5, 0, 1.7 + effectIntensity * 1.1, 0, Math.PI * 2);
      ctx.fillStyle = glow;
      ctx.fill();
      ctx.restore();

      ctx.beginPath();
      ctx.arc(0, 0, 3, 0, Math.PI * 2);
      ctx.fillStyle = glow;
      ctx.fill();
      break;
    }

    case 'TURRET_ORBITAL_DRONE': {
      // Enlace central de control orbital
      ctx.beginPath();
      ctx.arc(0, 0, 6.4, 0, Math.PI * 2);
      ctx.fillStyle = isHolographic ? 'rgba(46, 16, 101, 0.45)' : '#2e1065';
      ctx.fill();
      ctx.strokeStyle = secondary;
      ctx.lineWidth = 1.4;
      ctx.stroke();

      ctx.beginPath();
      ctx.arc(0, 0, 2.3 + pulse * 0.7, 0, Math.PI * 2);
      ctx.fillStyle = glow;
      ctx.fill();

      // Anillo guía orbital (el dron vivo se anima sobre la órbita completa del vehículo)
      ctx.beginPath();
      ctx.arc(0, 0, 16, 0, Math.PI * 2);
      ctx.strokeStyle = secondary;
      ctx.globalAlpha = holoAlpha * 0.42;
      ctx.lineWidth = 1;
      ctx.setLineDash([3, 3]);
      ctx.stroke();
      ctx.setLineDash([]);
      break;
    }

    case 'DEFENSE_REACTIVE_PLATES': {
      drawPolyCoords(ctx, [
        [-9, -4],
        [9, -4],
        [12, 3],
        [-12, 3],
      ]);
      ctx.fillStyle = isHolographic ? 'rgba(51, 65, 85, 0.45)' : '#334155';
      ctx.fill();
      ctx.strokeStyle = effectIntensity > 0.25 ? '#ffffff' : secondary;
      ctx.lineWidth = 1.6 + effectIntensity * 0.9;
      ctx.stroke();

      ctx.strokeStyle = glow;
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.moveTo(-6, -4);
      ctx.lineTo(-7, 3);
      ctx.moveTo(0, -4);
      ctx.lineTo(0, 3);
      ctx.moveTo(6, -4);
      ctx.lineTo(7, 3);
      ctx.stroke();

      // Onda reactiva ERA en activación
      if (effectIntensity > 0.05) {
        const push = (1 - effectIntensity) * 9;
        ctx.strokeStyle = '#fde68a';
        ctx.globalAlpha = holoAlpha * effectIntensity * 0.9;
        ctx.lineWidth = 1.8;
        ctx.beginPath();
        ctx.moveTo(-11, 5 + push);
        ctx.lineTo(0, 10 + push);
        ctx.lineTo(11, 5 + push);
        ctx.stroke();
      }
      break;
    }

    case 'DEFENSE_AUX_SHIELD': {
      drawRoundedRectPath(ctx, -7, -3.5, 14, 6, 2);
      ctx.fillStyle = isHolographic ? 'rgba(12, 74, 110, 0.45)' : '#0c4a6e';
      ctx.fill();
      ctx.strokeStyle = secondary;
      ctx.lineWidth = 1.4;
      ctx.stroke();

      ctx.strokeStyle = secondary;
      ctx.lineWidth = 2.4;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(-11, 4.5);
      ctx.quadraticCurveTo(0, 11.5 + pulse * 1.4, 11, 4.5);
      ctx.stroke();

      ctx.strokeStyle = glow;
      ctx.lineWidth = 1.1;
      ctx.beginPath();
      ctx.moveTo(-8, 6);
      ctx.quadraticCurveTo(0, 10.5 + pulse * 1.4, 8, 6);
      ctx.stroke();
      break;
    }

    case 'SPECIAL_CRYO_SINK': {
      drawRoundedRectPath(ctx, -8, -5.5, 16, 11, 2);
      ctx.fillStyle = isHolographic ? 'rgba(8, 51, 68, 0.45)' : '#083344';
      ctx.fill();
      ctx.strokeStyle = primary;
      ctx.lineWidth = 1.5;
      ctx.stroke();

      ctx.strokeStyle = secondary;
      ctx.lineWidth = 1.5;
      ctx.lineCap = 'round';
      for (const xPos of [-4.5, -1.5, 1.5, 4.5]) {
        ctx.beginPath();
        ctx.moveTo(xPos, -4.2);
        ctx.lineTo(xPos, 4.2);
        ctx.stroke();
      }

      ctx.beginPath();
      ctx.arc(0, 0, 2.2 + pulse * 0.7, 0, Math.PI * 2);
      ctx.fillStyle = glow;
      ctx.fill();

      // Anillo de ventilación fría
      if (!reducedMotion) {
        const wave = ((timeMs * 0.00085) % 1);
        ctx.strokeStyle = glow;
        ctx.globalAlpha = holoAlpha * (1 - wave) * 0.65;
        ctx.lineWidth = 1.2;
        ctx.beginPath();
        ctx.arc(0, 0, 6 + wave * 13, 0, Math.PI * 2);
        ctx.stroke();
      }
      break;
    }

    case 'SPECIAL_CADENCE_AMP': {
      drawPolyCoords(ctx, [
        [0, -7.5],
        [7.5, 0],
        [0, 7.5],
        [-7.5, 0],
      ]);
      ctx.fillStyle = isHolographic ? 'rgba(59, 7, 100, 0.45)' : '#3b0764';
      ctx.fill();
      ctx.strokeStyle = secondary;
      ctx.lineWidth = 1.5;
      ctx.stroke();

      ctx.beginPath();
      ctx.arc(0, 0, 3.8 + pulse * 0.8, 0, Math.PI * 2);
      ctx.strokeStyle = glow;
      ctx.lineWidth = 1.3;
      ctx.stroke();

      ctx.beginPath();
      ctx.arc(0, 0, 1.8, 0, Math.PI * 2);
      ctx.fillStyle = secondary;
      ctx.fill();

      if (!reducedMotion) {
        const wave = ((timeMs * 0.0011) % 1);
        ctx.strokeStyle = secondary;
        ctx.globalAlpha = holoAlpha * (1 - wave) * 0.6;
        ctx.lineWidth = 1.2;
        drawPolyCoords(ctx, [
          [0, -(8 + wave * 10)],
          [8 + wave * 10, 0],
          [0, 8 + wave * 10],
          [-(8 + wave * 10), 0],
        ]);
        ctx.stroke();
      }
      break;
    }

    case 'UNIVERSAL_CAPACITOR_CORE': {
      drawHexagonAt(ctx, 0, 0, 6.5, 0);
      ctx.fillStyle = isHolographic ? 'rgba(4, 47, 46, 0.45)' : '#042f2e';
      ctx.fill();
      ctx.strokeStyle = secondary;
      ctx.lineWidth = 1.5;
      ctx.stroke();

      ctx.beginPath();
      ctx.arc(0, 0, 2.8 + pulse * 0.65, 0, Math.PI * 2);
      ctx.fillStyle = primary;
      ctx.fill();
      ctx.strokeStyle = glow;
      ctx.lineWidth = 1;
      ctx.stroke();

      if (!reducedMotion) {
        const wave = ((timeMs * 0.00095) % 1);
        ctx.strokeStyle = glow;
        ctx.globalAlpha = holoAlpha * (1 - wave) * 0.65;
        ctx.lineWidth = 1.1;
        drawHexagonAt(ctx, 0, 0, 7 + wave * 9, wave * 0.4);
        ctx.stroke();
      }
      break;
    }

    case 'UNIVERSAL_STABILIZER_MATRIX': {
      ctx.beginPath();
      ctx.arc(0, 0, 6.8, 0, Math.PI * 2);
      ctx.fillStyle = isHolographic ? 'rgba(69, 26, 3, 0.45)' : 'rgba(69, 26, 3, 0.85)';
      ctx.fill();
      ctx.strokeStyle = secondary;
      ctx.lineWidth = 1.5;
      ctx.stroke();

      ctx.save();
      ctx.rotate(reducedMotion ? 0 : timeMs * 0.0022);
      ctx.strokeStyle = glow;
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.moveTo(-6, 0);
      ctx.lineTo(6, 0);
      ctx.moveTo(0, -6);
      ctx.lineTo(0, 6);
      ctx.stroke();
      ctx.restore();

      ctx.beginPath();
      ctx.arc(0, 0, 2.4, 0, Math.PI * 2);
      ctx.fillStyle = secondary;
      ctx.fill();
      break;
    }
  }

  // Marco holográfico para pieza no instalada / no poseída
  if (isHolographic) {
    ctx.globalAlpha = 0.72;
    ctx.strokeStyle = '#67e8f9';
    ctx.lineWidth = 0.9;
    ctx.setLineDash([2.5, 2]);
    ctx.beginPath();
    ctx.arc(0, 0, 12.5, 0, Math.PI * 2);
    ctx.stroke();
    ctx.setLineDash([]);
  }

  ctx.restore();
}

// ============================================================================
// RENDERIZADO DEL CASCO (MODULAR Y CLÁSICO)
// ============================================================================

function drawModularHullCanvas(
  ctx: CanvasRenderingContext2D,
  plan: MecaVisualRenderPlan,
  isHolographic: boolean,
  timeMs: number,
  reducedMotion: boolean
): void {
  if (!plan.hullPolygonPx) return;
  const hullR = plan.hullRadiusPx;

  ctx.save();
  const holoAlpha = isHolographic
    ? 0.62 + 0.12 * Math.sin(timeMs * 0.006)
    : 1;
  ctx.globalAlpha = holoAlpha;

  // Silueta física exacta del chasis
  drawPolygonPath(ctx, plan.hullPolygonPx);
  ctx.fillStyle = isHolographic ? 'rgba(14, 116, 144, 0.28)' : plan.palette.fillHex;
  ctx.fill();
  ctx.strokeStyle = isHolographic ? '#67e8f9' : plan.palette.strokeHex;
  ctx.lineWidth = 2.5;
  ctx.lineJoin = 'round';
  ctx.stroke();

  // Placas de blindaje estructurales
  for (const plate of plan.armorPlatePolygonsPx) {
    drawPolygonPath(ctx, plate);
    ctx.fillStyle = isHolographic
      ? 'rgba(56, 189, 248, 0.16)'
      : plan.palette.chassisPlateFillHex;
    ctx.globalAlpha = holoAlpha * (plan.chassisStyle?.plateOpacity ?? 0.85);
    ctx.fill();
    ctx.strokeStyle = isHolographic ? '#a5f3fc' : plan.palette.chassisTrimHex;
    ctx.globalAlpha = holoAlpha * 0.74;
    ctx.lineWidth = 1.25;
    ctx.stroke();
  }

  // Costuras estructurales
  if (plan.chassisStyle) {
    ctx.globalAlpha = holoAlpha * 0.36;
    ctx.strokeStyle = isHolographic ? '#e0f2fe' : plan.palette.strokeHex;
    ctx.lineWidth = 1.1;
    for (const [a, b] of plan.chassisStyle.seamLinesNorm) {
      ctx.beginPath();
      ctx.moveTo(a.x * hullR, a.y * hullR);
      ctx.lineTo(b.x * hullR, b.y * hullR);
      ctx.stroke();
    }
  }

  // Núcleo interno con brillo energético suave
  if (plan.innerCorePolygonPx) {
    const corePulse = reducedMotion ? 0.85 : 0.78 + 0.22 * Math.sin(timeMs * 0.005);
    ctx.globalAlpha = holoAlpha * corePulse;
    drawPolygonPath(ctx, plan.innerCorePolygonPx);
    ctx.fillStyle = isHolographic ? 'rgba(34, 211, 238, 0.38)' : plan.palette.innerCoreHex;
    ctx.fill();
    ctx.strokeStyle = isHolographic ? '#ecfeff' : plan.palette.accentHex;
    ctx.lineWidth = 1.5;
    ctx.stroke();
  }

  // Remaches técnicos
  if (plan.chassisStyle) {
    ctx.globalAlpha = holoAlpha * 0.85;
    ctx.fillStyle = isHolographic ? '#a5f3fc' : plan.palette.chassisTrimHex;
    for (const pt of plan.chassisStyle.rivetPointsNorm) {
      ctx.beginPath();
      ctx.arc(pt.x * hullR, pt.y * hullR, 1.35, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  // Barrido holográfico si el chasis es proyección / muestra
  if (isHolographic) {
    ctx.save();
    drawPolygonPath(ctx, plan.hullPolygonPx);
    ctx.clip();
    ctx.strokeStyle = 'rgba(165, 243, 252, 0.22)';
    ctx.lineWidth = 1;
    const scanOffset = reducedMotion ? 0 : ((timeMs * 0.03) % 6);
    for (let y = -hullR - 6; y <= hullR + 6; y += 6) {
      ctx.beginPath();
      ctx.moveTo(-hullR - 6, y + scanOffset);
      ctx.lineTo(hullR + 6, y + scanOffset);
      ctx.stroke();
    }
    ctx.restore();
  }

  ctx.restore();
}

function drawClassicEvolutionHullCanvas(
  ctx: CanvasRenderingContext2D,
  plan: MecaVisualRenderPlan
): void {
  const hull = plan.evolution.hull;
  const r = plan.hullRadiusPx;

  ctx.save();
  ctx.beginPath();
  if (hull.shape === 'CIRCLE') {
    ctx.arc(0, 0, r, 0, Math.PI * 2);
  } else if (hull.shape === 'DIAMOND') {
    ctx.moveTo(r * 1.08, 0);
    ctx.lineTo(0, r * 0.86);
    ctx.lineTo(-r * 1.05, 0);
    ctx.lineTo(0, -r * 0.86);
    ctx.closePath();
  } else {
    const sides = hull.shape === 'HEXAGON' ? 6 : 8;
    for (let i = 0; i < sides; i += 1) {
      const a = (i * Math.PI * 2) / sides;
      const px = Math.cos(a) * r;
      const py = Math.sin(a) * r;
      if (i === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    }
    ctx.closePath();
  }

  ctx.fillStyle = plan.palette.fillHex;
  ctx.fill();
  ctx.strokeStyle = plan.palette.strokeHex;
  ctx.lineWidth = 2.6;
  ctx.lineJoin = 'round';
  ctx.stroke();

  // Núcleo central
  ctx.beginPath();
  ctx.arc(0, 0, r * 0.42, 0, Math.PI * 2);
  ctx.fillStyle = plan.palette.innerCoreHex;
  ctx.fill();
  ctx.strokeStyle = plan.palette.accentHex;
  ctx.lineWidth = 1.6;
  ctx.stroke();
  ctx.restore();
}

// ============================================================================
// PROYECTILES Y EFECTOS SIMULTÁNEOS DE COMBATE DEMO (SIN DAÑO REAL)
// ============================================================================

function drawWeaponProjectileShape(
  ctx: CanvasRenderingContext2D,
  shape: 'CIRCLE' | 'DIAMOND' | 'BOLT' | 'HEXAGON',
  radius: number,
  primaryHex: string,
  strokeHex: string,
  coreHex: string,
  trailLen: number,
  alpha: number
): void {
  ctx.save();
  ctx.globalAlpha = clamp01(alpha);

  // Estela luminosa
  const trailGrad = ctx.createLinearGradient(-trailLen, 0, 0, 0);
  trailGrad.addColorStop(0, 'rgba(0,0,0,0)');
  trailGrad.addColorStop(1, primaryHex);
  ctx.strokeStyle = trailGrad;
  ctx.lineWidth = Math.max(2, radius * 0.9);
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(-trailLen, 0);
  ctx.lineTo(0, 0);
  ctx.stroke();

  ctx.fillStyle = primaryHex;
  ctx.strokeStyle = strokeHex;
  ctx.lineWidth = 1.4;

  switch (shape) {
    case 'BOLT':
      drawRoundedRectPath(ctx, -radius * 1.4, -radius * 0.55, radius * 2.8, radius * 1.1, radius * 0.5);
      ctx.fill();
      ctx.stroke();
      break;
    case 'HEXAGON':
      drawHexagonAt(ctx, 0, 0, radius, 0);
      ctx.fill();
      ctx.stroke();
      break;
    case 'DIAMOND':
      drawDiamondAt(ctx, 0, 0, radius * 1.25, radius * 0.85);
      ctx.fill();
      ctx.stroke();
      break;
    case 'CIRCLE':
    default:
      ctx.beginPath();
      ctx.arc(0, 0, radius, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      break;
  }

  ctx.fillStyle = coreHex;
  ctx.beginPath();
  ctx.arc(0, 0, Math.max(1.4, radius * 0.4), 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

function drawHomingMissileVisual(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  angleRad: number,
  colorHex: string,
  timeMs: number,
  alpha: number
): void {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(angleRad);
  ctx.globalAlpha = clamp01(alpha);

  const flicker = 0.78 + 0.22 * Math.sin(timeMs * 0.06);
  // Estela amarilla (idéntica a MecaOfflineSubsystemRenderer)
  ctx.fillStyle = '#fef08a';
  drawPolyCoords(ctx, [
    [-4.5, 2.2],
    [-4.5, -2.2],
    [-12 * flicker, 0],
  ]);
  ctx.fill();

  // Cuerpo aerodinámico
  ctx.fillStyle = colorHex;
  ctx.strokeStyle = '#ffffff';
  ctx.lineWidth = 1.1;
  drawPolyCoords(ctx, [
    [6.8, 0],
    [-4.5, 3.4],
    [-4.5, -3.4],
  ]);
  ctx.fill();
  ctx.stroke();
  ctx.restore();
}

// ============================================================================
// 1. RENDERIZADOR PRINCIPAL: VEHÍCULO COMPLETO EN HANGAR
// ============================================================================

export function renderMecaHangarVehicleFrame(
  opts: MecaHangarVehicleFrameOptions
): void {
  const {
    ctx,
    width,
    height,
    timeMs,
    demoBurstTimeMs,
    transitionProgress,
    vehicleAngleRad,
    profile,
    evolution,
    skinId = null,
    selectedSlotId = null,
    selectedSlotLabel = null,
    showSlotAnchors,
    holographicSlotIds,
    isChassisHolographic,
    reducedMotion,
  } = opts;

  if (width <= 0 || height <= 0) return;

  const plan = buildMecaRenderPlan(profile, { skinId, evolution });
  const cx = width * 0.5;
  const cy = height * 0.51;
  const minDim = Math.min(width, height);
  const platformRadius = minDim * 0.37;

  // Escala generosa para que el vehículo sea protagonista absoluto
  const baseScale = Math.min(width * 0.42, height * 0.42) / Math.max(48, plan.viewBoxRadiusPx);
  const hoverOffsetY = reducedMotion ? 0 : Math.sin(timeMs * 0.0022) * 2.4;

  // Pulso de demostración manual (reciente en los últimos 1.8 s)
  const burstAge = timeMs - demoBurstTimeMs;
  const burstBoost =
    !reducedMotion && burstAge >= 0 && burstAge < 1800
      ? 1 - burstAge / 1800
      : 0;

  drawHangarBackdrop(
    ctx,
    width,
    height,
    cx,
    cy,
    platformRadius,
    plan.palette.accentHex,
    timeMs,
    isChassisHolographic,
    reducedMotion
  );

  // Anillo de transición al cambiar de chasis o pieza
  if (transitionProgress < 1 && !reducedMotion) {
    ctx.save();
    ctx.translate(cx, cy);
    ctx.strokeStyle = '#67e8f9';
    ctx.globalAlpha = (1 - transitionProgress) * 0.72;
    ctx.lineWidth = 2.4 * (1 - transitionProgress) + 0.8;
    ctx.beginPath();
    ctx.arc(0, 0, platformRadius * (0.28 + transitionProgress * 0.92), 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();
  }

  // Transformación mundial del vehículo
  ctx.save();
  ctx.translate(cx, cy + hoverOffsetY);
  ctx.scale(baseScale, baseScale);

  const hullR = plan.hullRadiusPx;

  // Precalcular estados vivos de armas (retroceso + proyectiles de prueba)
  interface LiveWeaponFrame {
    readonly weapon: MecaRenderedWeaponVisual;
    readonly recoilPx: number;
    readonly flashAlpha: number;
    readonly isHolo: boolean;
  }

  const weaponFrames: LiveWeaponFrame[] = plan.weaponVisuals.map((weapon, idx) => {
    const comp = weapon.componentId ? getMecaComponent(weapon.componentId) : null;
    const isHolo =
      isChassisHolographic || holographicSlotIds.has(weapon.slotId);
    const cadenceMs = Math.max(
      260,
      Math.min(1300, (comp?.weaponSpec?.baseCooldownMs ?? weapon.mount.cooldownMs) * 1.45)
    );
    const phaseMs = (timeMs + idx * 140) % cadenceMs;
    const recoilWindow = Math.min(180, cadenceMs * 0.45);
    const recoilT =
      reducedMotion || phaseMs > recoilWindow ? 0 : 1 - phaseMs / recoilWindow;
    const recoilDist = Math.min(
      8,
      (comp?.weaponSpec?.recoilDistancePx ?? weapon.mount.recoilDistance ?? 5) * 0.7
    );
    const flashAlpha =
      reducedMotion || phaseMs > 95 ? 0 : 1 - phaseMs / 95;

    return {
      weapon,
      recoilPx: recoilDist * recoilT * recoilT,
      flashAlpha,
      isHolo,
    };
  });

  // Precalcular si hay escudo auxiliar / estabilizador / cryo para auras envolventes
  const hasAuxShield = plan.slotModules.some(
    (m) => m.spec?.silhouetteKind === 'DEFENSE_AUX_SHIELD'
  );
  const hasStabilizer = plan.slotModules.some(
    (m) => m.spec?.silhouetteKind === 'UNIVERSAL_STABILIZER_MATRIX'
  );
  const hasCryo = plan.slotModules.some(
    (m) => m.spec?.silhouetteKind === 'SPECIAL_CRYO_SINK'
  );

  // Efectos de fondo alrededor del chasis (sin rotar con el casco)
  if (hasStabilizer) {
    ctx.save();
    ctx.rotate(reducedMotion ? 0 : -timeMs * 0.0009);
    ctx.strokeStyle = 'rgba(251, 191, 36, 0.36)';
    ctx.lineWidth = 1.1;
    ctx.setLineDash([7, 5]);
    ctx.beginPath();
    ctx.arc(0, 0, hullR + 13, 0, Math.PI * 2);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.restore();
  }

  // Rotación del vehículo completo
  ctx.save();
  ctx.rotate(vehicleAngleRad);

  // CAPA 1: UNDER (propulsores y módulos inferiores con flama viva)
  for (const mod of plan.underModules) {
    const isHolo = isChassisHolographic || holographicSlotIds.has(mod.slotId);
    const thrustBoost =
      0.35 +
      burstBoost * 0.65 +
      (reducedMotion ? 0 : 0.25 * Math.sin(timeMs * 0.003));
    drawSlotModuleCanvas(
      ctx,
      mod,
      hullR,
      timeMs,
      isHolo,
      reducedMotion,
      0,
      thrustBoost
    );
  }

  // CAPA 2: ARMAS (MID bajo casco)
  for (const wf of weaponFrames) {
    drawWeaponModuleCanvas(
      ctx,
      wf.weapon,
      plan.palette,
      wf.recoilPx,
      wf.flashAlpha,
      wf.isHolo,
      timeMs
    );
  }

  // CAPA 3: CASCO FÍSICO DEL CHASIS O CLÁSICO
  if (plan.renderMode === 'CLASSIC_EVOLUTION') {
    drawClassicEvolutionHullCanvas(ctx, plan);
  } else {
    drawModularHullCanvas(ctx, plan, isChassisHolographic, timeMs, reducedMotion);
  }

  // CAPA 4: MID (defensas y módulos integrados)
  for (const mod of plan.midModules) {
    const isHolo = isChassisHolographic || holographicSlotIds.has(mod.slotId);
    let effectIntensity = burstBoost;
    if (mod.spec?.silhouetteKind === 'DEFENSE_REACTIVE_PLATES' && !reducedMotion) {
      const cycle = ((timeMs * 0.00055) % 1);
      effectIntensity = Math.max(
        effectIntensity,
        cycle < 0.28 ? 1 - cycle / 0.28 : 0
      );
    }
    drawSlotModuleCanvas(
      ctx,
      mod,
      hullR,
      timeMs,
      isHolo,
      reducedMotion,
      0,
      effectIntensity
    );
  }

  // CAPA 5: OVER (torretas, misiles, bobinas eléctricas, especiales, universales)
  for (const mod of plan.overModules) {
    const isHolo = isChassisHolographic || holographicSlotIds.has(mod.slotId);
    let turretAim = 0;
    let intensity = burstBoost;

    if (mod.spec?.silhouetteKind === 'TURRET_LASER_SENTINEL') {
      const targetAngleWorld = reducedMotion ? 0.3 : timeMs * 0.0011;
      turretAim = targetAngleWorld - vehicleAngleRad - mod.angleOffsetRad;
      const firePhase = ((timeMs % 1100) / 1100);
      intensity = Math.max(intensity, firePhase < 0.2 ? 1 - firePhase / 0.2 : 0);
    } else if (
      mod.spec?.silhouetteKind === 'ELECTRIC_TESLA_ARC' ||
      mod.spec?.silhouetteKind === 'ELECTRIC_CHAIN_CAPACITOR'
    ) {
      const arcPhase = ((timeMs % 1700) / 1700);
      intensity = Math.max(intensity, arcPhase < 0.26 ? 1 - arcPhase / 0.26 : 0);
    }

    drawSlotModuleCanvas(
      ctx,
      mod,
      hullR,
      timeMs,
      isHolo,
      reducedMotion,
      turretAim,
      intensity
    );
  }

  // PROYECTILES VIVOS DE CADA CAÑÓN EQUIPADO (en marco del vehículo)
  if (!reducedMotion) {
    for (let idx = 0; idx < plan.weaponVisuals.length; idx += 1) {
      const weapon = plan.weaponVisuals[idx];
      const comp = weapon.componentId ? getMecaComponent(weapon.componentId) : null;
      const wSpec = comp?.weaponSpec;
      const cadenceMs = Math.max(
        260,
        Math.min(1300, (wSpec?.baseCooldownMs ?? weapon.mount.cooldownMs) * 1.45)
      );
      const pCount = wSpec?.projectilesPerShot ?? 1;
      const spread = wSpec?.spreadAngleRad ?? 0;
      const pSpec = wSpec?.projectileSpec;
      const shape = pSpec?.shape ?? 'CIRCLE';
      const pRadius = Math.min(4.6, (pSpec?.radius ?? 4.8) * 0.62);
      const primaryHex = pSpec
        ? mecaHexNumberToCss(pSpec.primaryColor)
        : weapon.primaryHex;
      const strokeHex = pSpec
        ? mecaHexNumberToCss(pSpec.strokeColor)
        : weapon.secondaryHex;
      const coreHex = pSpec
        ? mecaHexNumberToCss(pSpec.coreColor)
        : weapon.glowHex;
      const trailLen = Math.min(22, (pSpec?.trailLength ?? 18) * 0.55);
      const travelRange = plan.viewBoxRadiusPx * 0.92;

      // Mostrar 1-2 ráfagas en vuelo sincronizadas con el retroceso
      const phaseMs = (timeMs + idx * 140) % cadenceMs;
      const t = phaseMs / cadenceMs;
      const alpha = t < 0.72 ? 0.95 : (1 - t) / 0.28;

      if (alpha > 0.04) {
        const muzzleX =
          weapon.mount.offsetX +
          Math.cos(weapon.mount.angleOffsetRad) * (weapon.mount.length + 2);
        const muzzleY =
          weapon.mount.offsetY +
          Math.sin(weapon.mount.angleOffsetRad) * (weapon.mount.length + 2);

        for (let p = 0; p < pCount; p += 1) {
          const offsetAngle =
            pCount === 1
              ? 0
              : ((p / (pCount - 1)) - 0.5) * Math.max(spread, 0.06);
          const dir = weapon.mount.angleOffsetRad + offsetAngle;
          const dist = t * travelRange;
          const px = muzzleX + Math.cos(dir) * dist;
          const py = muzzleY + Math.sin(dir) * dist;

          ctx.save();
          ctx.translate(px, py);
          ctx.rotate(dir);
          drawWeaponProjectileShape(
            ctx,
            shape,
            pRadius,
            primaryHex,
            strokeHex,
            coreHex,
            trailLen,
            alpha
          );
          ctx.restore();
        }
      }
    }
  }

  // ANILLO DE ESCUDO AUXILIAR MECA (radio exacto hullRadiusPx + 5.5)
  if (hasAuxShield) {
    const shieldPulse = reducedMotion ? 0.8 : 0.62 + 0.38 * Math.sin(timeMs * 0.006);
    const shieldR = hullR + 6.5;
    ctx.save();
    ctx.strokeStyle = '#38bdf8';
    ctx.globalAlpha = 0.58 * shieldPulse + burstBoost * 0.3;
    ctx.lineWidth = 2.1;
    ctx.beginPath();
    ctx.arc(0, 0, shieldR, 0, Math.PI * 2);
    ctx.stroke();

    // Arco de barrido holográfico del escudo
    if (!reducedMotion) {
      const arcStart = timeMs * 0.0024;
      ctx.strokeStyle = '#e0f2fe';
      ctx.globalAlpha = 0.75;
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      ctx.arc(0, 0, shieldR, arcStart, arcStart + 0.9);
      ctx.stroke();
    }
    ctx.restore();
  }

  // CRIOGÉNICO: partículas de refrigeración alrededor del chasis
  if (hasCryo && !reducedMotion) {
    ctx.save();
    for (let i = 0; i < 6; i += 1) {
      const p = ((timeMs * 0.00075 + i / 6) % 1);
      const a = i * ((Math.PI * 2) / 6) + p * 0.5;
      const dist = hullR * 0.55 + p * 26;
      ctx.fillStyle = '#a5f3fc';
      ctx.globalAlpha = (1 - p) * 0.7;
      ctx.beginPath();
      ctx.arc(Math.cos(a) * dist, Math.sin(a) * dist, 1.8 * (1 - p * 0.4), 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }

  // PUNTOS DE ANCLAJE (si están activados)
  if (showSlotAnchors && plan.renderMode === 'MECA_MODULAR') {
    for (const mod of plan.slotModules) {
      const isSelected = selectedSlotId === mod.slotId;
      const isOccupied = mod.componentId !== null;
      const anchorColor = SLOT_ANCHOR_COLORS[mod.slotType];

      ctx.save();
      ctx.translate(mod.offsetX, mod.offsetY);
      if (isSelected) {
        const ringPulse = reducedMotion ? 1 : 0.9 + 0.16 * Math.sin(timeMs * 0.009);
        ctx.beginPath();
        ctx.arc(0, 0, 11.5 * ringPulse, 0, Math.PI * 2);
        ctx.fillStyle = `${anchorColor}28`;
        ctx.fill();
        ctx.strokeStyle = anchorColor;
        ctx.lineWidth = 1.7;
        ctx.stroke();
      }

      ctx.beginPath();
      ctx.arc(0, 0, isOccupied ? 3.8 : 4.8, 0, Math.PI * 2);
      ctx.fillStyle = isOccupied ? anchorColor : '#020617';
      ctx.globalAlpha = isOccupied ? 0.9 : 0.85;
      ctx.fill();
      ctx.strokeStyle = isSelected ? '#ffffff' : anchorColor;
      ctx.lineWidth = isSelected ? 1.8 : 1.25;
      if (!isOccupied) ctx.setLineDash([2, 1.8]);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.restore();
    }
  }

  ctx.restore(); // fin rotación del vehículo

  // ========================================================================
  // EFECTOS AUTÓNOMOS EN ESPACIO MUNDIAL (DRON ORBITAL, TORRETA, MISILES, ARCOS)
  // ========================================================================
  const cosV = Math.cos(vehicleAngleRad);
  const sinV = Math.sin(vehicleAngleRad);

  const toWorldFromShip = (ox: number, oy: number): Vector2D => ({
    x: ox * cosV - oy * sinV,
    y: ox * sinV + oy * cosV,
  });

  if (!reducedMotion) {
    for (const mod of plan.slotModules) {
      if (!mod.spec) continue;
      const origin = toWorldFromShip(mod.offsetX, mod.offsetY);

      if (mod.spec.silhouetteKind === 'TURRET_ORBITAL_DRONE') {
        const orbitR = hullR + 25;
        const orbitAngle = timeMs * 0.0021;
        const droneX = Math.cos(orbitAngle) * orbitR;
        const droneY = Math.sin(orbitAngle) * orbitR;

        // Órbita punteada
        ctx.save();
        ctx.strokeStyle = 'rgba(168, 85, 247, 0.34)';
        ctx.lineWidth = 1;
        ctx.setLineDash([4, 4]);
        ctx.beginPath();
        ctx.arc(0, 0, orbitR, 0, Math.PI * 2);
        ctx.stroke();
        ctx.setLineDash([]);

        // Disparo láser periódico hacia un nodo perimetral
        const beamPhase = (timeMs % 1300) / 1300;
        const targetAngle = orbitAngle + 0.32;
        const targetX = Math.cos(targetAngle) * (orbitR + 22);
        const targetY = Math.sin(targetAngle) * (orbitR + 22);
        const aimAngle = Math.atan2(targetY - droneY, targetX - droneX);

        if (beamPhase < 0.24) {
          const alpha = (1 - beamPhase / 0.24) * 0.92;
          ctx.strokeStyle = '#a855f7';
          ctx.globalAlpha = alpha * 0.5;
          ctx.lineWidth = 3.2;
          ctx.beginPath();
          ctx.moveTo(droneX, droneY);
          ctx.lineTo(targetX, targetY);
          ctx.stroke();

          ctx.strokeStyle = '#ffffff';
          ctx.globalAlpha = alpha;
          ctx.lineWidth = 1.25;
          ctx.beginPath();
          ctx.moveTo(droneX, droneY);
          ctx.lineTo(targetX, targetY);
          ctx.stroke();
        }

        // Cuerpo del dron orbital (MecaOfflineSubsystemRenderer style)
        ctx.globalAlpha = 1;
        ctx.translate(droneX, droneY);
        ctx.rotate(aimAngle);
        ctx.strokeStyle = '#e9d5ff';
        ctx.lineWidth = 2.2;
        ctx.beginPath();
        ctx.moveTo(0, 0);
        ctx.lineTo(9, 0);
        ctx.stroke();

        ctx.beginPath();
        ctx.arc(0, 0, 5.5, 0, Math.PI * 2);
        ctx.fillStyle = '#0f172a';
        ctx.fill();
        ctx.strokeStyle = '#a855f7';
        ctx.lineWidth = 1.6;
        ctx.stroke();
        ctx.beginPath();
        ctx.arc(0, 0, 2, 0, Math.PI * 2);
        ctx.fillStyle = '#e9d5ff';
        ctx.fill();
        ctx.restore();
      } else if (mod.spec.silhouetteKind === 'TURRET_LASER_SENTINEL') {
        const targetAngle = timeMs * 0.0011;
        const targetR = hullR + 40;
        const tx = Math.cos(targetAngle) * targetR;
        const ty = Math.sin(targetAngle) * targetR;
        const firePhase = (timeMs % 1100) / 1100;
        const hitPulse = firePhase < 0.25 ? 1 - firePhase / 0.25 : 0;

        drawHoloTargetNode(ctx, tx, ty, 5, '#34d399', timeMs, hitPulse);

        if (firePhase < 0.2) {
          const alpha = (1 - firePhase / 0.2) * 0.92;
          ctx.save();
          ctx.strokeStyle = '#10b981';
          ctx.globalAlpha = alpha * 0.5;
          ctx.lineWidth = 3.2;
          ctx.beginPath();
          ctx.moveTo(origin.x, origin.y);
          ctx.lineTo(tx, ty);
          ctx.stroke();

          ctx.strokeStyle = '#ffffff';
          ctx.globalAlpha = alpha;
          ctx.lineWidth = 1.3;
          ctx.beginPath();
          ctx.moveTo(origin.x, origin.y);
          ctx.lineTo(tx, ty);
          ctx.stroke();
          ctx.restore();
        }
      } else if (
        mod.spec.silhouetteKind === 'ELECTRIC_TESLA_ARC' ||
        mod.spec.silhouetteKind === 'ELECTRIC_CHAIN_CAPACITOR'
      ) {
        const isChain = mod.spec.silhouetteKind === 'ELECTRIC_CHAIN_CAPACITOR';
        const cycle = (timeMs % 1700) / 1700;
        const activeArc = cycle < 0.28;
        const arcAlpha = activeArc ? 1 - cycle / 0.28 : 0;
        const baseA = vehicleAngleRad + mod.angleOffsetRad;
        const nodes: Vector2D[] = isChain
          ? [
              { x: Math.cos(baseA - 0.45) * (hullR + 34), y: Math.sin(baseA - 0.45) * (hullR + 34) },
              { x: Math.cos(baseA) * (hullR + 46), y: Math.sin(baseA) * (hullR + 46) },
              { x: Math.cos(baseA + 0.48) * (hullR + 36), y: Math.sin(baseA + 0.48) * (hullR + 36) },
            ]
          : [
              { x: Math.cos(baseA + 0.2) * (hullR + 38), y: Math.sin(baseA + 0.2) * (hullR + 38) },
            ];

        for (const n of nodes) {
          drawHoloTargetNode(ctx, n.x, n.y, 4.4, mod.spec.secondaryHex, timeMs, arcAlpha);
        }

        if (activeArc) {
          let from = origin;
          for (let i = 0; i < nodes.length; i += 1) {
            drawJitteredLightning(
              ctx,
              from.x,
              from.y,
              nodes[i].x,
              nodes[i].y,
              mod.spec.primaryHex,
              arcAlpha,
              timeMs * 0.045 + i * 3.1,
              5.5
            );
            from = nodes[i];
          }
        }
      } else if (
        mod.spec.silhouetteKind === 'MISSILE_MICRO_HOMING' ||
        mod.spec.silhouetteKind === 'MISSILE_TACTICAL_SALVO'
      ) {
        const isSalvo = mod.spec.silhouetteKind === 'MISSILE_TACTICAL_SALVO';
        const missileCount = isSalvo ? 4 : 2;
        const cycleMs = 2200;
        const targetAngle = vehicleAngleRad + mod.angleOffsetRad * 0.5 + 0.25;
        const tx = Math.cos(targetAngle) * (hullR + 44);
        const ty = Math.sin(targetAngle) * (hullR + 44);

        let maxImpact = 0;
        for (let m = 0; m < missileCount; m += 1) {
          const mPhase = ((timeMs + m * 170) % cycleMs) / cycleMs;
          if (mPhase < 0.62) {
            const u = mPhase / 0.62;
            const sideSign = m % 2 === 0 ? 1 : -1;
            const spreadMag = isSalvo ? 22 + (m >= 2 ? 12 : 0) : 18;
            const midX = (origin.x + tx) * 0.5 + -Math.sin(targetAngle) * sideSign * spreadMag;
            const midY = (origin.y + ty) * 0.5 + Math.cos(targetAngle) * sideSign * spreadMag;
            const inv = 1 - u;
            const mx = inv * inv * origin.x + 2 * inv * u * midX + u * u * tx;
            const my = inv * inv * origin.y + 2 * inv * u * midY + u * u * ty;
            const dmx = 2 * inv * (midX - origin.x) + 2 * u * (tx - midX);
            const dmy = 2 * inv * (midY - origin.y) + 2 * u * (ty - midY);
            const heading = Math.atan2(dmy, dmx);
            drawHomingMissileVisual(ctx, mx, my, heading, mod.spec.primaryHex, timeMs, 0.96);
          } else if (mPhase < 0.78) {
            maxImpact = Math.max(maxImpact, 1 - (mPhase - 0.62) / 0.16);
          }
        }
        drawHoloTargetNode(ctx, tx, ty, 5.2, mod.spec.secondaryHex, timeMs, maxImpact);
      }
    }
  }

  ctx.restore(); // fin escala mundial del vehículo

  // ========================================================================
  // CALLOUT VERTICAL LEGIBLE DEL ANCLAJE SELECCIONADO (SIEMPRE HORIZONTAL)
  // ========================================================================
  if (selectedSlotId && plan.renderMode === 'MECA_MODULAR') {
    const targetMod = plan.slotModules.find((m) => m.slotId === selectedSlotId);
    if (targetMod) {
      const worldPt = toWorldFromShip(targetMod.offsetX, targetMod.offsetY);
      const sx = cx + worldPt.x * baseScale;
      const sy = cy + hoverOffsetY + worldPt.y * baseScale;
      const anchorColor = SLOT_ANCHOR_COLORS[targetMod.slotType];
      const goRight = sx >= cx;
      const elbowX = sx + (goRight ? 34 : -34);
      const elbowY = Math.max(38, Math.min(height - 34, sy + (sy < cy ? -26 : 26)));
      const labelText = selectedSlotLabel || SLOT_SHORT_LABELS[targetMod.slotType];

      ctx.save();
      ctx.strokeStyle = anchorColor;
      ctx.globalAlpha = 0.85;
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      ctx.moveTo(sx, sy);
      ctx.lineTo(elbowX, elbowY);
      ctx.lineTo(elbowX + (goRight ? 16 : -16), elbowY);
      ctx.stroke();

      ctx.font = '700 10.5px ui-monospace, SFMono-Regular, Menlo, monospace';
      const tw = ctx.measureText(labelText).width;
      const boxW = tw + 14;
      const boxH = 20;
      const bx = goRight
        ? Math.min(width - boxW - 10, elbowX + 16)
        : Math.max(10, elbowX - 16 - boxW);
      const by = elbowY - boxH / 2;

      drawRoundedRectPath(ctx, bx, by, boxW, boxH, 5);
      ctx.fillStyle = 'rgba(2, 16, 22, 0.92)';
      ctx.fill();
      ctx.strokeStyle = anchorColor;
      ctx.lineWidth = 1.2;
      ctx.stroke();

      ctx.fillStyle = '#f8fafc';
      ctx.textBaseline = 'middle';
      ctx.fillText(labelText, bx + 7, by + boxH / 2 + 0.5);
      ctx.restore();
    }
  }
}

// ============================================================================
// 2. RENDERIZADOR INDIVIDUAL DE PIEZA / CHASIS EN BANCO DE PRUEBAS
// ============================================================================

export function renderMecaComponentShowcaseFrame(
  opts: MecaComponentShowcaseFrameOptions
): void {
  const {
    ctx,
    width,
    height,
    timeMs,
    demoBurstTimeMs,
    transitionProgress,
    angleRad,
    itemKind,
    itemId,
    evolution,
    skinId = null,
    isHolographic,
    reducedMotion,
  } = opts;

  if (width <= 0 || height <= 0) return;

  const cx = width * 0.5;
  const cy = height * 0.5;
  const minDim = Math.min(width, height);
  const platformRadius = minDim * 0.36;
  const desc = getMecaItemAnimationDescriptor(itemKind, itemId);
  const accentHex = desc?.accentHex ?? '#22d3ee';

  const burstAge = timeMs - demoBurstTimeMs;
  const burstBoost =
    !reducedMotion && burstAge >= 0 && burstAge < 1800
      ? 1 - burstAge / 1800
      : 0;

  drawHangarBackdrop(
    ctx,
    width,
    height,
    cx,
    cy,
    platformRadius,
    accentHex,
    timeMs,
    isHolographic,
    reducedMotion
  );

  if (transitionProgress < 1 && !reducedMotion) {
    ctx.save();
    ctx.translate(cx, cy);
    ctx.strokeStyle = accentHex;
    ctx.globalAlpha = (1 - transitionProgress) * 0.72;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(0, 0, platformRadius * (0.2 + transitionProgress * 0.9), 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();
  }

  // ---- CHASIS INDIVIDUAL: ESCANEO ESTRUCTURAL 360° + RANURAS ILUMINADAS ----
  if (itemKind === 'chassis') {
    const chassis = getMecaChassis(itemId);
    if (!chassis) return;
    renderChassisShowcaseBench(
      ctx,
      chassis,
      evolution,
      skinId,
      cx,
      cy,
      minDim,
      angleRad,
      timeMs,
      isHolographic,
      reducedMotion
    );
    return;
  }

  // ---- COMPONENTE INDIVIDUAL: BANCO INTERACTIVO POR CATEGORÍA ----
  const component = getMecaComponent(itemId);
  if (!component) return;
  const spec = MECA_VISUAL_MODULE_SPECS[component.visualModuleId];
  if (!spec) return;

  renderSingleComponentBench(
    ctx,
    component,
    spec.silhouetteKind,
    accentHex,
    cx,
    cy,
    width,
    height,
    minDim,
    timeMs,
    burstBoost,
    isHolographic,
    reducedMotion
  );
}

function renderChassisShowcaseBench(
  ctx: CanvasRenderingContext2D,
  chassis: MecaChassisDefinition,
  evolution: EvolutionDefinitionSpec,
  skinId: string | null,
  cx: number,
  cy: number,
  minDim: number,
  angleRad: number,
  timeMs: number,
  isHolographic: boolean,
  reducedMotion: boolean
): void {
  const style = MECA_CHASSIS_VISUAL_STYLES[chassis.id];
  const r = chassis.geometry.baseHullRadiusPx;
  const scale = (minDim * 0.34) / Math.max(26, r);

  const hullPoly = chassis.geometry.hullPolygonNorm.map((p) => ({
    x: p.x * r,
    y: p.y * r,
  }));
  const corePoly = chassis.geometry.innerCorePolygonNorm.map((p) => ({
    x: p.x * r,
    y: p.y * r,
  }));
  const plates = chassis.geometry.armorPlatePolygonsNorm.map((plate) =>
    plate.map((p) => ({ x: p.x * r, y: p.y * r }))
  );

  // Construimos una paleta fiel al chasis + evolución
  const accent = style?.accentHex ?? '#2dd4bf';
  const mockPlan: MecaVisualRenderPlan = {
    renderMode: 'MECA_MODULAR',
    weaponMode: 'CLASSIC_EVOLUTION',
    evolutionId: evolution.id,
    evolution,
    chassisId: chassis.id,
    chassisStyle: style ?? null,
    hullRadiusPx: r,
    collisionRadiusPx: r,
    viewBoxRadiusPx: r * 1.9,
    palette: {
      fillHex: skinId ? '#113044' : '#0f2c3c',
      strokeHex: accent,
      innerCoreHex: '#0c4a6e',
      accentHex: accent,
      barrelFillHex: '#1e293b',
      barrelStrokeHex: accent,
      chassisPlateFillHex: '#162f3e',
      chassisTrimHex: accent,
      skinId,
    },
    hullPolygonPx: hullPoly,
    innerCorePolygonPx: corePoly,
    armorPlatePolygonsPx: plates,
    weaponVisuals: [],
    slotModules: [],
    underModules: [],
    midModules: [],
    overModules: [],
    layerOrder: ['UNDER', 'HULL', 'MID', 'OVER'],
  };

  ctx.save();
  ctx.translate(cx, cy);
  ctx.scale(scale, scale);

  // Anillo estructural de escaneo
  ctx.strokeStyle = `${accent}44`;
  ctx.lineWidth = 1.1;
  ctx.setLineDash([4, 3]);
  ctx.beginPath();
  ctx.arc(0, 0, r * 1.14, 0, Math.PI * 2);
  ctx.stroke();
  ctx.setLineDash([]);

  ctx.save();
  ctx.rotate(angleRad);
  drawModularHullCanvas(ctx, mockPlan, isHolographic, timeMs, reducedMotion);

  // Iluminar secuencialmente los puntos de anclaje del chasis
  const activeSlotIndex = reducedMotion
    ? 0
    : Math.floor((timeMs / 950) % Math.max(1, chassis.slots.length));

  chassis.slots.forEach((slot, idx) => {
    const sx = slot.mountOffsetNorm.x * r;
    const sy = slot.mountOffsetNorm.y * r;
    const col = SLOT_ANCHOR_COLORS[slot.slotType];
    const isHighlighted = idx === activeSlotIndex;

    ctx.save();
    ctx.translate(sx, sy);
    if (isHighlighted) {
      ctx.beginPath();
      ctx.arc(0, 0, 8.5, 0, Math.PI * 2);
      ctx.fillStyle = `${col}30`;
      ctx.fill();
      ctx.strokeStyle = col;
      ctx.lineWidth = 1.4;
      ctx.stroke();
    }
    ctx.beginPath();
    ctx.arc(0, 0, isHighlighted ? 3.8 : 2.9, 0, Math.PI * 2);
    ctx.fillStyle = isHighlighted ? '#ffffff' : col;
    ctx.fill();
    ctx.restore();
  });

  ctx.restore();

  // Etiqueta flotante del anclaje activo en el escaneo
  const activeSlot = chassis.slots[activeSlotIndex];
  if (activeSlot) {
    const cosA = Math.cos(angleRad);
    const sinA = Math.sin(angleRad);
    const ox = activeSlot.mountOffsetNorm.x * r;
    const oy = activeSlot.mountOffsetNorm.y * r;
    const wx = ox * cosA - oy * sinA;
    const wy = ox * sinA + oy * cosA;
    const col = SLOT_ANCHOR_COLORS[activeSlot.slotType];
    const label = `${SLOT_SHORT_LABELS[activeSlot.slotType]} · ${activeSlot.visualLayer}`;

    ctx.restore(); // volver a coordenadas píxel para texto ultra nítido
    const px = cx + wx * scale;
    const py = cy + wy * scale;
    const rightSide = px >= cx;
    const lx = px + (rightSide ? 24 : -24);
    const ly = py + (py < cy ? -20 : 20);

    ctx.save();
    ctx.strokeStyle = col;
    ctx.lineWidth = 1.3;
    ctx.beginPath();
    ctx.moveTo(px, py);
    ctx.lineTo(lx, ly);
    ctx.stroke();

    ctx.font = '700 10.5px ui-monospace, SFMono-Regular, Menlo, monospace';
    const tw = ctx.measureText(label).width;
    const bx = rightSide ? lx + 4 : lx - tw - 16;
    const by = ly - 10;
    drawRoundedRectPath(ctx, bx, by, tw + 12, 20, 5);
    ctx.fillStyle = 'rgba(2, 16, 22, 0.92)';
    ctx.fill();
    ctx.strokeStyle = col;
    ctx.lineWidth = 1.1;
    ctx.stroke();
    ctx.fillStyle = '#f8fafc';
    ctx.textBaseline = 'middle';
    ctx.fillText(label, bx + 6, by + 10.5);
    ctx.restore();
    return;
  }

  ctx.restore();
}

function renderSingleComponentBench(
  ctx: CanvasRenderingContext2D,
  component: MecaComponentDefinition,
  silhouetteKind: NonNullable<MecaRenderedSlotModule['spec']>['silhouetteKind'],
  accentHex: string,
  cx: number,
  cy: number,
  width: number,
  height: number,
  minDim: number,
  timeMs: number,
  burstBoost: number,
  isHolographic: boolean,
  reducedMotion: boolean
): void {
  const spec = MECA_VISUAL_MODULE_SPECS[component.visualModuleId];
  if (!spec) return;

  // ---- CAÑONES: APUNTADO, RETROCESO Y DISPARO HACIA BLANCO HOLOGRÁFICO ----
  if (component.slotType === 'WEAPON' && component.weaponSpec) {
    const wSpec = component.weaponSpec;
    const benchScale = Math.min(width, height) * 0.0086;
    const originX = cx - width * 0.2;
    const originY = cy;
    const targetX = cx + width * 0.28;
    const targetY = cy + (reducedMotion ? 0 : Math.sin(timeMs * 0.0018) * height * 0.12);
    const aimAngle = Math.atan2(targetY - originY, targetX - originX);

    const cadenceMs = Math.max(240, Math.min(1100, wSpec.baseCooldownMs * 1.4));
    const phaseMs = timeMs % cadenceMs;
    const t = phaseMs / cadenceMs;
    const recoilWindow = Math.min(180, cadenceMs * 0.42);
    const recoilT =
      reducedMotion || phaseMs > recoilWindow ? 0 : 1 - phaseMs / recoilWindow;
    const recoilPx = wSpec.recoilDistancePx * 0.85 * recoilT * recoilT;
    const flashAlpha = reducedMotion || phaseMs > 90 ? 0 : 1 - phaseMs / 90;
    const hitPulse = !reducedMotion && t > 0.65 && t < 0.86 ? 1 - (t - 0.65) / 0.21 : 0;

    // Línea láser de calibración
    ctx.save();
    ctx.strokeStyle = `${accentHex}38`;
    ctx.lineWidth = 1;
    ctx.setLineDash([4, 4]);
    ctx.beginPath();
    ctx.moveTo(originX, originY);
    ctx.lineTo(targetX, targetY);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.restore();

    drawHoloTargetNode(ctx, targetX, targetY, 13, accentHex, timeMs, hitPulse);

    // Pedestal circular de montaje del cañón
    ctx.save();
    ctx.translate(originX, originY);
    ctx.fillStyle = '#071a24';
    ctx.strokeStyle = `${accentHex}75`;
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.arc(0, 0, 22, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    ctx.scale(benchScale, benchScale);
    const barrelLen = 28 * wSpec.barrelLengthNorm;
    const barrelW = 28 * wSpec.barrelWidthNorm;

    const fakeWeapon: MecaRenderedWeaponVisual = {
      slotId: 'bench-weapon',
      source: 'MECA_COMPONENT',
      componentId: component.id,
      visualModuleId: component.visualModuleId,
      mount: {
        slotId: 'bench-weapon',
        offsetX: 0,
        offsetY: 0,
        length: barrelLen,
        width: barrelW,
        angleOffsetRad: aimAngle,
        recoilDistance: wSpec.recoilDistancePx,
        cooldownMs: wSpec.baseCooldownMs,
      },
      primaryHex: spec.primaryHex,
      secondaryHex: spec.secondaryHex,
      glowHex: spec.glowHex,
    };

    const benchPalette: MecaVisualPalette = {
      fillHex: '#0f2c3c',
      strokeHex: accentHex,
      innerCoreHex: '#0c4a6e',
      accentHex,
      barrelFillHex: '#1e293b',
      barrelStrokeHex: spec.secondaryHex,
      chassisPlateFillHex: '#162f3e',
      chassisTrimHex: accentHex,
      skinId: null,
    };

    drawWeaponModuleCanvas(
      ctx,
      fakeWeapon,
      benchPalette,
      recoilPx,
      flashAlpha,
      isHolographic,
      timeMs
    );
    ctx.restore();

    // Proyectiles reales en vuelo hacia el blanco
    if (!reducedMotion) {
      const pSpec = wSpec.projectileSpec;
      const pPrimary = mecaHexNumberToCss(pSpec.primaryColor);
      const pStroke = mecaHexNumberToCss(pSpec.strokeColor);
      const pCore = mecaHexNumberToCss(pSpec.coreColor);
      const muzzleDist = barrelLen * benchScale;
      const startX = originX + Math.cos(aimAngle) * muzzleDist;
      const startY = originY + Math.sin(aimAngle) * muzzleDist;
      const distToTarget = Math.hypot(targetX - startX, targetY - startY);
      const flightT = clamp01(t / 0.72);

      if (t < 0.78) {
        const alpha = t < 0.68 ? 1 : 1 - (t - 0.68) / 0.1;
        for (let p = 0; p < wSpec.projectilesPerShot; p += 1) {
          const spreadOff =
            wSpec.projectilesPerShot === 1
              ? 0
              : ((p / (wSpec.projectilesPerShot - 1)) - 0.5) *
                Math.max(wSpec.spreadAngleRad, 0.08);
          const dir = aimAngle + spreadOff;
          const px = startX + Math.cos(dir) * (flightT * distToTarget);
          const py = startY + Math.sin(dir) * (flightT * distToTarget);

          ctx.save();
          ctx.translate(px, py);
          ctx.rotate(dir);
          drawWeaponProjectileShape(
            ctx,
            pSpec.shape,
            Math.max(5.5, pSpec.radius * 1.1),
            pPrimary,
            pStroke,
            pCore,
            pSpec.trailLength * 1.15,
            alpha
          );
          ctx.restore();
        }
      }
    }
    return;
  }

  // ---- RESTO DE COMPONENTES EN BANCO AMPLIADO ----
  const moduleScale = (minDim / 96) * spec.scaleFactor;
  const benchMod: MecaRenderedSlotModule = {
    slotId: 'bench-mod',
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

  // Efectos de entorno del banco según categoría
  if (component.slotType === 'THRUSTER') {
    const thrustCycle = reducedMotion ? 0.7 : 0.45 + 0.55 * (0.5 + 0.5 * Math.sin(timeMs * 0.004));
    const intensity = Math.min(1, thrustCycle + burstBoost * 0.5);

    // Líneas de velocidad en túnel de empuje
    if (!reducedMotion) {
      ctx.save();
      ctx.strokeStyle = `${accentHex}55`;
      ctx.lineWidth = 1.4;
      for (let i = 0; i < 8; i += 1) {
        const p = ((timeMs * 0.0018 + i * 0.13) % 1);
        const yOff = (i - 3.5) * (height * 0.09);
        const xPos = cx - width * 0.1 + p * width * 0.55;
        ctx.globalAlpha = (1 - p) * 0.65;
        ctx.beginPath();
        ctx.moveTo(xPos, cy + yOff);
        ctx.lineTo(xPos + 24 + intensity * 18, cy + yOff);
        ctx.stroke();
      }
      ctx.restore();
    }

    ctx.save();
    ctx.translate(cx - width * 0.08, cy);
    ctx.scale(moduleScale, moduleScale);
    drawSlotModuleCanvas(ctx, benchMod, 27, timeMs, isHolographic, reducedMotion, 0, intensity);
    ctx.restore();
    return;
  }

  if (component.slotType === 'ELECTRIC') {
    const isChain = silhouetteKind === 'ELECTRIC_CHAIN_CAPACITOR';
    const cycle = reducedMotion ? 0.1 : (timeMs % 1600) / 1600;
    const active = cycle < 0.34 || burstBoost > 0.2;
    const alpha = active ? Math.max(burstBoost, 1 - cycle / 0.34) : 0;
    const originX = cx - width * 0.16;
    const originY = cy;
    const targets: Vector2D[] = isChain
      ? [
          { x: cx + width * 0.1, y: cy - height * 0.18 },
          { x: cx + width * 0.25, y: cy + height * 0.02 },
          { x: cx + width * 0.12, y: cy + height * 0.22 },
        ]
      : [{ x: cx + width * 0.22, y: cy }];

    for (const node of targets) {
      drawHoloTargetNode(ctx, node.x, node.y, 11, spec.secondaryHex, timeMs, alpha);
    }

    if (active) {
      let from: Vector2D = { x: originX, y: originY };
      for (let i = 0; i < targets.length; i += 1) {
        drawJitteredLightning(
          ctx,
          from.x,
          from.y,
          targets[i].x,
          targets[i].y,
          spec.primaryHex,
          alpha,
          timeMs * 0.05 + i * 2.7,
          9
        );
        from = targets[i];
      }
    }

    ctx.save();
    ctx.translate(originX, originY);
    ctx.scale(moduleScale, moduleScale);
    drawSlotModuleCanvas(ctx, benchMod, 27, timeMs, isHolographic, reducedMotion, 0, alpha);
    ctx.restore();
    return;
  }

  if (component.slotType === 'MISSILE') {
    const isSalvo = silhouetteKind === 'MISSILE_TACTICAL_SALVO';
    const count = isSalvo ? 4 : 2;
    const originX = cx - width * 0.2;
    const originY = cy;
    const tx = cx + width * 0.25;
    const ty = cy;
    const cycleMs = 2000;
    let impact = 0;

    if (!reducedMotion) {
      for (let m = 0; m < count; m += 1) {
        const phase = ((timeMs + m * 180) % cycleMs) / cycleMs;
        if (phase < 0.64) {
          const u = phase / 0.64;
          const sign = m % 2 === 0 ? -1 : 1;
          const curve = (isSalvo ? 56 : 44) + (m >= 2 ? 26 : 0);
          const midX = (originX + tx) * 0.5;
          const midY = cy + sign * curve;
          const inv = 1 - u;
          const mx = inv * inv * originX + 2 * inv * u * midX + u * u * tx;
          const my = inv * inv * originY + 2 * inv * u * midY + u * u * ty;
          const dmx = 2 * inv * (midX - originX) + 2 * u * (tx - midX);
          const dmy = 2 * inv * (midY - originY) + 2 * u * (ty - midY);
          ctx.save();
          ctx.translate(mx, my);
          ctx.scale(1.45, 1.45);
          drawHomingMissileVisual(ctx, 0, 0, Math.atan2(dmy, dmx), spec.primaryHex, timeMs, 0.98);
          ctx.restore();
        } else if (phase < 0.82) {
          impact = Math.max(impact, 1 - (phase - 0.64) / 0.18);
        }
      }
    }

    drawHoloTargetNode(ctx, tx, ty, 13, spec.secondaryHex, timeMs, impact);

    ctx.save();
    ctx.translate(originX, originY);
    ctx.scale(moduleScale, moduleScale);
    drawSlotModuleCanvas(ctx, benchMod, 27, timeMs, isHolographic, reducedMotion, 0, burstBoost);
    ctx.restore();
    return;
  }

  if (component.slotType === 'TURRET') {
    if (silhouetteKind === 'TURRET_ORBITAL_DRONE') {
      const orbitR = minDim * 0.25;
      const orbitA = reducedMotion ? -0.6 : timeMs * 0.0022;
      const dx = cx + Math.cos(orbitA) * orbitR;
      const dy = cy + Math.sin(orbitA) * orbitR;
      const targetA = orbitA + 0.45;
      const tx = cx + Math.cos(targetA) * (orbitR + minDim * 0.14);
      const ty = cy + Math.sin(targetA) * (orbitR + minDim * 0.14);
      const firePhase = reducedMotion ? 0.05 : (timeMs % 1100) / 1100;
      const firing = firePhase < 0.26;
      const hitPulse = firing ? 1 - firePhase / 0.26 : 0;

      ctx.save();
      ctx.strokeStyle = 'rgba(168, 85, 247, 0.45)';
      ctx.lineWidth = 1.4;
      ctx.setLineDash([5, 4]);
      ctx.beginPath();
      ctx.arc(cx, cy, orbitR, 0, Math.PI * 2);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.restore();

      drawHoloTargetNode(ctx, tx, ty, 10, spec.secondaryHex, timeMs, hitPulse);

      if (firing) {
        ctx.save();
        ctx.strokeStyle = '#a855f7';
        ctx.globalAlpha = hitPulse * 0.55;
        ctx.lineWidth = 4.5;
        ctx.beginPath();
        ctx.moveTo(dx, dy);
        ctx.lineTo(tx, ty);
        ctx.stroke();
        ctx.strokeStyle = '#ffffff';
        ctx.globalAlpha = hitPulse;
        ctx.lineWidth = 1.8;
        ctx.beginPath();
        ctx.moveTo(dx, dy);
        ctx.lineTo(tx, ty);
        ctx.stroke();
        ctx.restore();
      }

      // Enlace central
      ctx.save();
      ctx.translate(cx, cy);
      ctx.scale(moduleScale * 0.9, moduleScale * 0.9);
      drawSlotModuleCanvas(ctx, benchMod, 27, timeMs, isHolographic, reducedMotion, 0, burstBoost);
      ctx.restore();

      // Dron escolta ampliado
      const aimA = Math.atan2(ty - dy, tx - dx);
      ctx.save();
      ctx.translate(dx, dy);
      ctx.rotate(aimA);
      ctx.strokeStyle = '#e9d5ff';
      ctx.lineWidth = 3.2;
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.lineTo(18, 0);
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(0, 0, 10, 0, Math.PI * 2);
      ctx.fillStyle = '#0f172a';
      ctx.fill();
      ctx.strokeStyle = '#a855f7';
      ctx.lineWidth = 2.4;
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(0, 0, 3.6, 0, Math.PI * 2);
      ctx.fillStyle = '#e9d5ff';
      ctx.fill();
      ctx.restore();
      return;
    }

    // Torreta Centinela Láser
    const targetA = reducedMotion ? 0 : Math.sin(timeMs * 0.0018) * 0.65;
    const originX = cx - width * 0.14;
    const originY = cy;
    const tx = originX + Math.cos(targetA) * (width * 0.36);
    const ty = originY + Math.sin(targetA) * (height * 0.34);
    const firePhase = reducedMotion ? 0.06 : (timeMs % 1000) / 1000;
    const firing = firePhase < 0.25;
    const alpha = firing ? 1 - firePhase / 0.25 : 0;

    drawHoloTargetNode(ctx, tx, ty, 11, spec.secondaryHex, timeMs, alpha);

    if (firing) {
      ctx.save();
      ctx.strokeStyle = '#10b981';
      ctx.globalAlpha = alpha * 0.55;
      ctx.lineWidth = 4.6;
      ctx.beginPath();
      ctx.moveTo(originX, originY);
      ctx.lineTo(tx, ty);
      ctx.stroke();
      ctx.strokeStyle = '#ffffff';
      ctx.globalAlpha = alpha;
      ctx.lineWidth = 1.8;
      ctx.beginPath();
      ctx.moveTo(originX, originY);
      ctx.lineTo(tx, ty);
      ctx.stroke();
      ctx.restore();
    }

    ctx.save();
    ctx.translate(originX, originY);
    ctx.scale(moduleScale, moduleScale);
    drawSlotModuleCanvas(
      ctx,
      benchMod,
      27,
      timeMs,
      isHolographic,
      reducedMotion,
      targetA,
      alpha
    );
    ctx.restore();
    return;
  }

  if (component.slotType === 'DEFENSE') {
    const pulseCycle = reducedMotion ? 0.15 : (timeMs % 1800) / 1800;
    const impactFlash = pulseCycle < 0.28 ? 1 - pulseCycle / 0.28 : burstBoost;

    if (silhouetteKind === 'DEFENSE_AUX_SHIELD') {
      const shieldR = minDim * 0.28;
      const glowPulse = reducedMotion ? 0.8 : 0.68 + 0.32 * Math.sin(timeMs * 0.006);
      ctx.save();
      ctx.strokeStyle = '#38bdf8';
      ctx.globalAlpha = 0.72 * glowPulse + impactFlash * 0.28;
      ctx.lineWidth = 3.2;
      ctx.beginPath();
      ctx.arc(cx, cy, shieldR, 0, Math.PI * 2);
      ctx.stroke();

      ctx.fillStyle = 'rgba(56, 189, 248, 0.11)';
      ctx.beginPath();
      ctx.arc(cx, cy, shieldR, 0, Math.PI * 2);
      ctx.fill();

      if (impactFlash > 0.05) {
        ctx.strokeStyle = '#e0f2fe';
        ctx.globalAlpha = impactFlash * 0.9;
        ctx.lineWidth = 2.4;
        ctx.beginPath();
        ctx.arc(cx, cy, shieldR + (1 - impactFlash) * 14, -0.7, 0.7);
        ctx.stroke();
      }
      ctx.restore();
    } else if (impactFlash > 0.04) {
      // Onda de choque deflectora de placas reactivas ERA
      ctx.save();
      ctx.strokeStyle = '#fde68a';
      ctx.globalAlpha = impactFlash * 0.85;
      ctx.lineWidth = 2.5;
      ctx.beginPath();
      ctx.arc(cx, cy, minDim * (0.16 + (1 - impactFlash) * 0.18), 0.2, Math.PI - 0.2);
      ctx.stroke();
      ctx.restore();
    }

    ctx.save();
    ctx.translate(cx, cy);
    ctx.scale(moduleScale * 1.15, moduleScale * 1.15);
    drawSlotModuleCanvas(
      ctx,
      benchMod,
      27,
      timeMs,
      isHolographic,
      reducedMotion,
      0,
      impactFlash
    );
    ctx.restore();
    return;
  }

  // SPECIAL & UNIVERSAL: ondas armónicas, criogénicas, condensador o matriz giroscópica
  if (!reducedMotion) {
    ctx.save();
    ctx.translate(cx, cy);
    for (let i = 0; i < 3; i += 1) {
      const w = ((timeMs * 0.00065 + i / 3) % 1);
      ctx.strokeStyle = spec.secondaryHex;
      ctx.globalAlpha = (1 - w) * (0.52 + burstBoost * 0.35);
      ctx.lineWidth = 1.6;
      const rad = minDim * (0.12 + w * 0.25);
      if (silhouetteKind === 'UNIVERSAL_CAPACITOR_CORE') {
        drawHexagonAt(ctx, 0, 0, rad, w * 0.6);
        ctx.stroke();
      } else if (silhouetteKind === 'SPECIAL_CADENCE_AMP') {
        drawDiamondAt(ctx, 0, 0, rad, rad);
        ctx.stroke();
      } else {
        ctx.beginPath();
        ctx.arc(0, 0, rad, 0, Math.PI * 2);
        ctx.stroke();
      }
    }
    ctx.restore();
  }

  ctx.save();
  ctx.translate(cx, cy);
  ctx.scale(moduleScale * 1.2, moduleScale * 1.2);
  drawSlotModuleCanvas(ctx, benchMod, 27, timeMs, isHolographic, reducedMotion, 0, burstBoost);
  ctx.restore();
}
