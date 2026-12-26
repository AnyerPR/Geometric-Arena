import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Flame,
  Lock,
  Play,
  Repeat,
  Sparkles,
  Swords,
} from 'lucide-react';
import {
  GLADIATOR_COLOR_BY_ID,
  MEDIEVAL_HEAVY_ATTACK_UNLOCK_LEVEL,
  MEDIEVAL_SPECIAL_SKILL_UNLOCK_LEVEL,
  computeWeaponStatsAtLevel,
  getMedievalWeaponSpec,
  type GladiatorColorId,
  type MedievalAttackKind,
  type MedievalAttackPhase,
  type MedievalBowChargeTier,
  type MedievalWeaponId,
} from '../../shared/config/MedievalArenaConfig';
import {
  MEDIEVAL_IMAGE_ASSETS,
  ROGUE_CRESCENT_SLASH_VFX_SPEC,
  ROGUE_CROSS_SLASH_VFX_SPEC,
  ROGUE_SLAM_IMPACT_VFX_SPEC,
  ROGUE_THRUST_PIERCE_VFX_SPEC,
  ROGUE_WIDE_SWEEP_VFX_SPEC,
} from '../game/config/MedievalAssetsConfig';
import {
  PUNCH_SWOOSH_VFX_SPEC,
  type FrameSequenceAssetSpec,
} from '../game/config/SpaceVfxAndMeteorAssets';
import { resolvePublicAssetUrl } from '../game/config/UiAssetsConfig';
import {
  evaluateMedievalCombatPose,
  evaluateMedievalLocomotion,
  resolveMedievalMoveChoreography,
  type MedievalVfxAnimPresetId,
} from '../game/systems/MedievalCombatAnimationSystem';

export interface MedievalWeaponAnimationPreviewProps {
  readonly colorId: GladiatorColorId;
  readonly weaponId: MedievalWeaponId;
  readonly weaponLevel: number;
  readonly selectedAbility: MedievalAttackKind;
  readonly onSelectAbility: (kind: MedievalAttackKind) => void;
  /** Incrementar para forzar reproducción inmediata al seleccionar arma o habilidad */
  readonly playTrigger: number;
}

// Caché global ligera de imágenes para evitar parpadeos al cambiar de arma o habilidad
const PREVIEW_IMAGE_CACHE = new Map<string, HTMLImageElement>();

function getOrLoadPreviewImage(relativePath: string): HTMLImageElement | null {
  if (typeof Image === 'undefined') return null;
  const resolvedUrl = resolvePublicAssetUrl(relativePath);
  const cached = PREVIEW_IMAGE_CACHE.get(resolvedUrl);
  if (cached) return cached;

  const img = new Image();
  img.decoding = 'async';
  img.referrerPolicy = 'no-referrer';
  img.src = resolvedUrl;
  PREVIEW_IMAGE_CACHE.set(resolvedUrl, img);
  return img;
}

function getVfxSpecForPreset(
  preset: MedievalVfxAnimPresetId
): FrameSequenceAssetSpec {
  switch (preset) {
    case 'CRESCENT_SLASH':
      return ROGUE_CRESCENT_SLASH_VFX_SPEC;
    case 'WIDE_SWEEP':
      return ROGUE_WIDE_SWEEP_VFX_SPEC;
    case 'CROSS_SLASH':
      return ROGUE_CROSS_SLASH_VFX_SPEC;
    case 'THRUST_PIERCE':
    case 'BOW_PIERCE':
      return ROGUE_THRUST_PIERCE_VFX_SPEC;
    case 'SLAM_IMPACT':
      return ROGUE_SLAM_IMPACT_VFX_SPEC;
    case 'PUNCH_SWOOSH':
    case 'BOW_SHOT':
    case 'BOW_VOLLEY':
    default:
      return PUNCH_SWOOSH_VFX_SPEC;
  }
}

function hexNumberToRgb(num: number): { r: number; g: number; b: number } {
  return {
    r: (num >> 16) & 255,
    g: (num >> 8) & 255,
    b: num & 255,
  };
}

function rgbaFromNum(num: number, alpha: number): string {
  const { r, g, b } = hexNumberToRgb(num);
  return `rgba(${r}, ${g}, ${b}, ${Math.max(0, Math.min(1, alpha))})`;
}

interface ActiveVfxInstance {
  readonly spec: FrameSequenceAssetSpec;
  readonly startedAtMs: number;
  readonly durationMs: number;
  readonly x: number;
  readonly y: number;
  readonly angleRad: number;
  readonly scale: number;
  readonly flipY: boolean;
  readonly colorHex: string;
}

interface ShockwaveInstance {
  readonly x: number;
  readonly y: number;
  readonly startRadius: number;
  readonly endRadius: number;
  readonly colorNum: number;
  readonly lineWidth: number;
  readonly startedAtMs: number;
  readonly durationMs: number;
}

interface SparkInstance {
  x: number;
  y: number;
  vx: number;
  vy: number;
  colorNum: number;
  size: number;
  ageMs: number;
  lifeMs: number;
}

interface ArrowProjectileInstance {
  x: number;
  y: number;
  vx: number;
  vy: number;
  angleRad: number;
  colorNum: number;
  piercing: boolean;
  hitDummy: boolean;
  ageMs: number;
  lifeMs: number;
}

interface TrailSample {
  tipX: number;
  tipY: number;
  baseX: number;
  baseY: number;
  colorNum: number;
  width: number;
  createdAtMs: number;
}

const STAGE_WIDTH = 380;
const STAGE_HEIGHT = 178;

const PHASE_BADGE_LABELS: Readonly<
  Record<MedievalAttackPhase | 'CHARGE', { readonly label: string; readonly tone: string }>
> = {
  IDLE: {
    label: 'Guardia',
    tone: 'border-stone-600/70 bg-stone-950/80 text-stone-300',
  },
  CHARGE: {
    label: 'Tensión',
    tone: 'border-lime-400/60 bg-lime-950/80 text-lime-200',
  },
  WINDUP: {
    label: 'Preparación',
    tone: 'border-amber-400/60 bg-amber-950/80 text-amber-200',
  },
  ACTIVE: {
    label: 'Impacto',
    tone: 'border-rose-400/70 bg-rose-950/85 text-rose-100',
  },
  RECOVERY: {
    label: 'Recuperación',
    tone: 'border-sky-400/55 bg-sky-950/80 text-sky-200',
  },
};

export const MedievalWeaponAnimationPreview: React.FC<
  MedievalWeaponAnimationPreviewProps
> = ({
  colorId,
  weaponId,
  weaponLevel,
  selectedAbility,
  onSelectAbility,
  playTrigger,
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [autoLoop, setAutoLoop] = useState<boolean>(true);
  const [manualReplayCount, setManualReplayCount] = useState<number>(0);
  const [livePhaseBadge, setLivePhaseBadge] = useState<
    MedievalAttackPhase | 'CHARGE'
  >('IDLE');
  const [liveMoveLabel, setLiveMoveLabel] = useState<string>('');
  const [liveComboIndex, setLiveComboIndex] = useState<number>(1);

  const colorSpec = GLADIATOR_COLOR_BY_ID[colorId] ?? GLADIATOR_COLOR_BY_ID.RED;
  const weaponSpec = getMedievalWeaponSpec(weaponId);
  const moveSpec = weaponSpec.moves[selectedAbility] ?? weaponSpec.moves.NORMAL;
  const statsAtLevel = useMemo(
    () => computeWeaponStatsAtLevel(weaponId, weaponLevel),
    [weaponId, weaponLevel]
  );

  // Precargar sprites del arma, gladiador y secuencias VFX asociadas
  useEffect(() => {
    getOrLoadPreviewImage(colorSpec.bodyAssetPath);
    getOrLoadPreviewImage(colorSpec.handAssetPath);
    getOrLoadPreviewImage(weaponSpec.assetPath);
    getOrLoadPreviewImage(weaponSpec.shieldAssetPath);
    if (weaponSpec.attackStyle === 'RANGED') {
      getOrLoadPreviewImage(MEDIEVAL_IMAGE_ASSETS.weaponBowIdle);
      getOrLoadPreviewImage(MEDIEVAL_IMAGE_ASSETS.weaponBowDrawn);
      getOrLoadPreviewImage(MEDIEVAL_IMAGE_ASSETS.weaponArrow);
    }

    const presetsToPreload = new Set<MedievalVfxAnimPresetId>();
    for (const kind of ['NORMAL', 'HEAVY', 'SPECIAL'] as const) {
      for (let step = 1; step <= 3; step++) {
        const res = resolveMedievalMoveChoreography({
          weaponId,
          attackKind: kind,
          comboStep: step,
          attackId: step,
          attackPhase: 'ACTIVE',
        });
        presetsToPreload.add(res.move.vfxPreset);
      }
    }
    if (weaponId === 'ROYAL_HALBERD') {
      presetsToPreload.add('WIDE_SWEEP');
    }
    for (const preset of presetsToPreload) {
      const spec = getVfxSpecForPreset(preset);
      for (const frame of spec.frames) {
        getOrLoadPreviewImage(frame.path);
      }
    }
  }, [colorSpec, weaponId, weaponSpec]);

  // Motor de simulación visual 60fps basado en evaluateMedievalCombatPose real
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const prefersReducedMotion =
      typeof window !== 'undefined' &&
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    const isRanged = weaponSpec.attackStyle === 'RANGED';
    const gladiatorBaseX = isRanged ? 94 : weaponId === 'ROYAL_HALBERD' || weaponId === 'GREATSWORD' ? 114 : 124;
    const gladiatorBaseY = 95;
    const dummyBaseX = isRanged ? 306 : weaponId === 'ROYAL_HALBERD' || weaponId === 'GREATSWORD' ? 258 : 238;
    const dummyBaseY = 95;
    const stageScale = isRanged ? 1.02 : 1.08;

    const bowChargeDurationMs = isRanged && selectedAbility === 'NORMAL' ? 620 : 0;
    const windupMs = Math.max(95, moveSpec.windupMs);
    const activeMs = Math.max(115, moveSpec.activeMs);
    const recoveryMs = Math.max(170, moveSpec.recoveryMs);
    const idleGapMs =
      selectedAbility === 'NORMAL'
        ? isRanged
          ? 520
          : 260
        : selectedAbility === 'HEAVY'
          ? 640
          : 780;

    const singleCycleMs = bowChargeDurationMs + windupMs + activeMs + recoveryMs + idleGapMs;
    const pulseCount = Math.max(1, moveSpec.pulseCount || 1);

    let rafId = 0;
    let lastFrameMs = performance.now();
    let cycleElapsedMs = 0;
    let comboStep = 1;
    let attackId = 1;
    let triggeredPulseIndex = -1;
    let hasCompletedOnce = false;
    let lastReportedPhase: MedievalAttackPhase | 'CHARGE' = 'IDLE';
    let lastReportedCombo = 1;
    let lastReportedMoveLabel = '';

    // Efectos activos en el escenario
    const activeVfx: ActiveVfxInstance[] = [];
    const shockwaves: ShockwaveInstance[] = [];
    const sparks: SparkInstance[] = [];
    const arrows: ArrowProjectileInstance[] = [];
    const trails: TrailSample[] = [];

    // Reacción física del muñeco de pruebas
    let dummyHitFlashMs = 0;
    let dummyRecoilX = 0;
    let dummyWobblePhase = 0;
    let dummyWobbleAmp = 0;
    let stageShakeMs = 0;
    let stageShakeAmp = 0;

    const spawnSparks = (
      x: number,
      y: number,
      baseAngleRad: number,
      colorNum: number,
      count: number,
      speed: number
    ) => {
      for (let i = 0; i < count; i++) {
        const spread = (Math.random() - 0.5) * 1.45;
        const ang = baseAngleRad + spread;
        const spd = speed * (0.45 + Math.random() * 0.75);
        sparks.push({
          x,
          y,
          vx: Math.cos(ang) * spd,
          vy: Math.sin(ang) * spd,
          colorNum,
          size: 2.2 + Math.random() * 2.4,
          ageMs: 0,
          lifeMs: 180 + Math.random() * 190,
        });
      }
    };

    const triggerDummyHit = (intensity: number, colorNum: number) => {
      dummyHitFlashMs = Math.max(dummyHitFlashMs, 145 + intensity * 60);
      dummyRecoilX = Math.min(18, dummyRecoilX + 6 + intensity * 6);
      dummyWobbleAmp = Math.min(0.32, dummyWobbleAmp + 0.14 + intensity * 0.08);
      dummyWobblePhase = 0;
      stageShakeMs = Math.max(stageShakeMs, 80 + intensity * 70);
      stageShakeAmp = Math.max(stageShakeAmp, 1.5 + intensity * 2.4);
      spawnSparks(dummyBaseX - 8, dummyBaseY - 4, 0, colorNum, Math.round(7 + intensity * 6), 145);
    };

    const triggerPulseEffects = (nowMs: number, pulseIdx: number, stepForMove: number) => {
      const resolved = resolveMedievalMoveChoreography({
        weaponId,
        attackKind: selectedAbility,
        comboStep: stepForMove,
        attackId,
        attackPhase: 'ACTIVE',
        bowChargeTier: isRanged ? 'FULL' : 'QUICK',
      });
      const { move, flipVfxY } = resolved;
      const spec = getVfxSpecForPreset(move.vfxPreset);
      const durationMs = Math.max(
        210,
        Math.round((spec.frames.length / Math.max(12, spec.frameRate)) * 1000)
      );

      const vfxX = gladiatorBaseX + move.vfxOffsetPx * stageScale;
      const vfxY = gladiatorBaseY;

      activeVfx.push({
        spec,
        startedAtMs: nowMs,
        durationMs,
        x: vfxX,
        y: vfxY,
        angleRad: 0,
        scale: move.vfxScaleMultiplier * stageScale,
        flipY: flipVfxY || pulseIdx % 2 === 1,
        colorHex: moveSpec.vfxColorHex,
      });

      if (isRanged) {
        const count = Math.max(1, moveSpec.projectileCount ?? 1);
        const spreadDeg = moveSpec.projectileSpreadDeg ?? 0;
        const speedPx =
          selectedAbility === 'HEAVY'
            ? 560
            : selectedAbility === 'SPECIAL'
              ? 460
              : 430;
        for (let i = 0; i < count; i++) {
          const offsetDeg =
            count === 1
              ? 0
              : -spreadDeg / 2 + (spreadDeg / (count - 1)) * i;
          const rad = (offsetDeg * Math.PI) / 180;
          arrows.push({
            x: gladiatorBaseX + 26,
            y: gladiatorBaseY + Math.sin(rad) * 8,
            vx: Math.cos(rad) * speedPx,
            vy: Math.sin(rad) * speedPx,
            angleRad: rad,
            colorNum: moveSpec.vfxColorNumber,
            piercing: selectedAbility === 'HEAVY',
            hitDummy: false,
            ageMs: 0,
            lifeMs: 650,
          });
        }
        spawnSparks(
          gladiatorBaseX + 28,
          gladiatorBaseY,
          0,
          moveSpec.vfxColorNumber,
          selectedAbility === 'NORMAL' ? 5 : 9,
          140
        );
      } else {
        const hitIntensity =
          selectedAbility === 'SPECIAL'
            ? 1.35
            : selectedAbility === 'HEAVY'
              ? 1.15
              : 0.65;
        triggerDummyHit(hitIntensity, moveSpec.vfxColorNumber);
      }

      if (selectedAbility === 'SPECIAL') {
        if (weaponId === 'WAR_MACE') {
          shockwaves.push({
            x: gladiatorBaseX + 18,
            y: gladiatorBaseY,
            startRadius: 16,
            endRadius: 108,
            colorNum: 0xfbbf24,
            lineWidth: 4.5,
            startedAtMs: nowMs,
            durationMs: 360,
          });
          shockwaves.push({
            x: gladiatorBaseX + 18,
            y: gladiatorBaseY,
            startRadius: 10,
            endRadius: 76,
            colorNum: 0xfef3c7,
            lineWidth: 2.5,
            startedAtMs: nowMs,
            durationMs: 280,
          });
        } else if (weaponId === 'ROYAL_HALBERD') {
          activeVfx.push({
            spec: ROGUE_WIDE_SWEEP_VFX_SPEC,
            startedAtMs: nowMs,
            durationMs,
            x: gladiatorBaseX - 18,
            y: gladiatorBaseY,
            angleRad: Math.PI,
            scale: move.vfxScaleMultiplier * 0.9 * stageScale,
            flipY: !flipVfxY,
            colorHex: '#fde68a',
          });
          shockwaves.push({
            x: gladiatorBaseX,
            y: gladiatorBaseY,
            startRadius: 22,
            endRadius: 104,
            colorNum: 0xf59e0b,
            lineWidth: 3.5,
            startedAtMs: nowMs,
            durationMs: 310,
          });
        } else if (move.hasShockwave) {
          shockwaves.push({
            x: gladiatorBaseX + move.vfxOffsetPx * 0.72,
            y: gladiatorBaseY,
            startRadius: 14,
            endRadius: 78,
            colorNum: moveSpec.vfxColorNumber,
            lineWidth: 3.5,
            startedAtMs: nowMs,
            durationMs: 280,
          });
        }
      } else if (selectedAbility === 'HEAVY' && move.hasShockwave) {
        shockwaves.push({
          x: gladiatorBaseX + move.vfxOffsetPx * 0.68,
          y: gladiatorBaseY,
          startRadius: 12,
          endRadius: 62,
          colorNum: moveSpec.vfxColorNumber,
          lineWidth: 3,
          startedAtMs: nowMs,
          durationMs: 230,
        });
      }
    };

    const drawScaledSprite = (
      img: HTMLImageElement | null,
      x: number,
      y: number,
      targetMaxSize: number,
      rotation: number,
      scaleX = 1,
      scaleY = 1,
      originX = 0.5,
      originY = 0.5,
      alpha = 1
    ) => {
      if (!img || !img.complete || img.naturalWidth === 0) return;
      const ratio = img.naturalWidth / Math.max(1, img.naturalHeight);
      const baseW = ratio >= 1 ? targetMaxSize : targetMaxSize * ratio;
      const baseH = ratio >= 1 ? targetMaxSize / ratio : targetMaxSize;
      const w = baseW * Math.abs(scaleX);
      const h = baseH * Math.abs(scaleY);

      ctx.save();
      ctx.globalAlpha = Math.max(0, Math.min(1, alpha));
      ctx.translate(x, y);
      ctx.rotate(rotation);
      if (scaleX < 0 || scaleY < 0) {
        ctx.scale(scaleX < 0 ? -1 : 1, scaleY < 0 ? -1 : 1);
      }
      ctx.drawImage(img, -w * originX, -h * originY, w, h);
      ctx.restore();
    };

    const renderFrame = (nowMs: number) => {
      const dtMs = Math.min(48, Math.max(0, nowMs - lastFrameMs));
      lastFrameMs = nowMs;

      const dpr = Math.min(2, window.devicePixelRatio || 1);
      const targetW = Math.round(STAGE_WIDTH * dpr);
      const targetH = Math.round(STAGE_HEIGHT * dpr);
      if (canvas.width !== targetW || canvas.height !== targetH) {
        canvas.width = targetW;
        canvas.height = targetH;
      }

      // Determinar fase actual de simulación
      let attackPhase: MedievalAttackPhase = 'IDLE';
      let phaseRemainingMs = 0;
      let isBowCharging = false;
      let bowChargeRatio = 0;
      let bowChargeTier: MedievalBowChargeTier = 'QUICK';
      let currentPulseStep = comboStep;

      if (prefersReducedMotion) {
        // Pose congelada representativa en pleno impacto para accesibilidad
        attackPhase = 'ACTIVE';
        phaseRemainingMs = activeMs * 0.45;
        currentPulseStep = 1;
        if (triggeredPulseIndex === -1) {
          triggeredPulseIndex = 0;
          const resolved = resolveMedievalMoveChoreography({
            weaponId,
            attackKind: selectedAbility,
            comboStep: 1,
            attackId: 1,
            attackPhase: 'ACTIVE',
            bowChargeTier: 'FULL',
          });
          setLivePhaseBadge('ACTIVE');
          setLiveMoveLabel(resolved.move.label);
        }
      } else {
        if (!hasCompletedOnce || autoLoop) {
          cycleElapsedMs += dtMs;
          if (cycleElapsedMs >= singleCycleMs) {
            if (autoLoop) {
              cycleElapsedMs = cycleElapsedMs % singleCycleMs;
              comboStep = selectedAbility === 'NORMAL' ? (comboStep % 3) + 1 : 1;
              attackId += 1;
              triggeredPulseIndex = -1;
            } else {
              cycleElapsedMs = singleCycleMs;
              hasCompletedOnce = true;
            }
          }
        }

        const tCycle = cycleElapsedMs;
        if (bowChargeDurationMs > 0 && tCycle < bowChargeDurationMs) {
          isBowCharging = true;
          bowChargeRatio = Math.min(1, tCycle / bowChargeDurationMs);
          bowChargeTier =
            bowChargeRatio >= 0.78
              ? 'FULL'
              : bowChargeRatio >= 0.4
                ? 'MEDIUM'
                : 'QUICK';
          attackPhase = 'IDLE';
          phaseRemainingMs = 0;
        } else if (tCycle < bowChargeDurationMs + windupMs) {
          attackPhase = 'WINDUP';
          phaseRemainingMs = bowChargeDurationMs + windupMs - tCycle;
        } else if (tCycle < bowChargeDurationMs + windupMs + activeMs) {
          attackPhase = 'ACTIVE';
          const activeElapsed = tCycle - (bowChargeDurationMs + windupMs);
          phaseRemainingMs = Math.max(0, activeMs - activeElapsed);
          const pulseIdx = Math.min(
            pulseCount - 1,
            Math.floor((activeElapsed / Math.max(1, activeMs)) * pulseCount)
          );
          currentPulseStep =
            selectedAbility === 'NORMAL' ? comboStep : pulseIdx + 1;
          if (pulseIdx > triggeredPulseIndex) {
            triggeredPulseIndex = pulseIdx;
            triggerPulseEffects(nowMs, pulseIdx, currentPulseStep);
          }
        } else if (
          tCycle <
          bowChargeDurationMs + windupMs + activeMs + recoveryMs
        ) {
          attackPhase = 'RECOVERY';
          phaseRemainingMs =
            bowChargeDurationMs + windupMs + activeMs + recoveryMs - tCycle;
        } else {
          attackPhase = 'IDLE';
          phaseRemainingMs = 0;
        }
      }

      // Evaluar pose real del motor de Arena Medieval
      const locomotion = evaluateMedievalLocomotion({
        vx: 0,
        vy: 0,
        prevVx: 0,
        prevVy: 0,
        aimAngle: 0,
        prevAimAngle: 0,
        dtSec: Math.max(0.008, dtMs / 1000),
        timeMs: nowMs,
        alive: true,
        knockedOut: false,
        celebrating: false,
        blocking: false,
        dodging: false,
        guardBroken: false,
        staggered: false,
        hitFlinchRemainingMs: 0,
        hitFlinchAngle: 0,
        bowCharging: isBowCharging,
        walkPhase: 0,
      });

      const pose = evaluateMedievalCombatPose({
        weaponId,
        attackPhase,
        attackKind: selectedAbility,
        phaseRemainingMs,
        comboStep: currentPulseStep,
        attackId,
        blocking: false,
        dodging: false,
        guardBroken: false,
        staggered: false,
        celebrating: false,
        knockedOut: false,
        bowCharging: isBowCharging,
        bowChargeRatio,
        bowChargeTier,
        timeMs: nowMs,
        locomotion,
      });

      const badgeState: MedievalAttackPhase | 'CHARGE' = isBowCharging
        ? 'CHARGE'
        : attackPhase;
      if (
        badgeState !== lastReportedPhase ||
        comboStep !== lastReportedCombo ||
        pose.moveSelection.move.label !== lastReportedMoveLabel
      ) {
        lastReportedPhase = badgeState;
        lastReportedCombo = comboStep;
        lastReportedMoveLabel = pose.moveSelection.move.label;
        setLivePhaseBadge(badgeState);
        setLiveComboIndex(comboStep);
        setLiveMoveLabel(pose.moveSelection.move.label);
      }

      // Actualizar avance sutil del cuerpo en ataques con embestida (lunge)
      const lungeRatio =
        attackPhase === 'ACTIVE'
          ? Math.sin((1 - phaseRemainingMs / Math.max(1, activeMs)) * Math.PI)
          : attackPhase === 'WINDUP'
            ? -0.25 * (1 - phaseRemainingMs / Math.max(1, windupMs))
            : 0;
      const lungePx =
        Math.max(-14, Math.min(24, (moveSpec.lungeForce || 0) * 0.1)) * lungeRatio;
      const renderGladX = gladiatorBaseX + lungePx;
      const renderGladY = gladiatorBaseY;

      // Actualizar estela del arma durante ACTIVE
      if (pose.trailActive && !isRanged) {
        trails.push({
          tipX: renderGladX + pose.trailTipLocalX * stageScale,
          tipY: renderGladY + pose.trailTipLocalY * stageScale,
          baseX: renderGladX + pose.trailBaseLocalX * stageScale,
          baseY: renderGladY + pose.trailBaseLocalY * stageScale,
          colorNum: pose.trailColor,
          width: pose.trailWidth,
          createdAtMs: nowMs,
        });
        if (trails.length > 14) trails.shift();
      } else if (trails.length > 0) {
        const cutoff = nowMs - 110;
        while (trails.length > 0 && trails[0].createdAtMs < cutoff) {
          trails.shift();
        }
      }

      // Actualizar flechas en vuelo
      for (let i = arrows.length - 1; i >= 0; i--) {
        const arrow = arrows[i];
        arrow.ageMs += dtMs;
        arrow.x += arrow.vx * (dtMs / 1000);
        arrow.y += arrow.vy * (dtMs / 1000);
        if (
          !arrow.hitDummy &&
          Math.abs(arrow.x - dummyBaseX) <= 18 &&
          Math.abs(arrow.y - dummyBaseY) <= 34
        ) {
          arrow.hitDummy = true;
          triggerDummyHit(arrow.piercing ? 1.25 : 0.75, arrow.colorNum);
          if (!arrow.piercing) {
            arrows.splice(i, 1);
            continue;
          }
        }
        if (arrow.ageMs >= arrow.lifeMs || arrow.x > STAGE_WIDTH + 30) {
          arrows.splice(i, 1);
        }
      }

      // Actualizar chispas y físicas del muñeco
      for (let i = sparks.length - 1; i >= 0; i--) {
        const sp = sparks[i];
        sp.ageMs += dtMs;
        sp.x += sp.vx * (dtMs / 1000);
        sp.y += sp.vy * (dtMs / 1000);
        sp.vx *= 0.94;
        sp.vy *= 0.94;
        if (sp.ageMs >= sp.lifeMs) sparks.splice(i, 1);
      }

      dummyHitFlashMs = Math.max(0, dummyHitFlashMs - dtMs);
      dummyRecoilX *= Math.pow(0.001, dtMs / 1000);
      dummyWobblePhase += dtMs * 0.025;
      dummyWobbleAmp *= Math.pow(0.004, dtMs / 1000);
      stageShakeMs = Math.max(0, stageShakeMs - dtMs);

      // Limpiar VFX y ondas finalizadas
      for (let i = activeVfx.length - 1; i >= 0; i--) {
        if (nowMs - activeVfx[i].startedAtMs >= activeVfx[i].durationMs) {
          activeVfx.splice(i, 1);
        }
      }
      for (let i = shockwaves.length - 1; i >= 0; i--) {
        if (nowMs - shockwaves[i].startedAtMs >= shockwaves[i].durationMs) {
          shockwaves.splice(i, 1);
        }
      }

      // =====================================================================
      // RENDERIZADO DEL ESCENARIO DE PRUEBAS DEL COLISEO
      // =====================================================================
      ctx.save();
      ctx.scale(dpr, dpr);

      if (stageShakeMs > 0 && !prefersReducedMotion) {
        const sx = (Math.random() - 0.5) * stageShakeAmp;
        const sy = (Math.random() - 0.5) * stageShakeAmp;
        ctx.translate(sx, sy);
      }

      // 1. Fondo cálido de piedra y arena del Coliseo
      const bgGrad = ctx.createRadialGradient(
        STAGE_WIDTH * 0.45,
        STAGE_HEIGHT * 0.52,
        14,
        STAGE_WIDTH * 0.5,
        STAGE_HEIGHT * 0.52,
        STAGE_WIDTH * 0.65
      );
      bgGrad.addColorStop(0, '#2a1d11');
      bgGrad.addColorStop(0.58, '#171009');
      bgGrad.addColorStop(1, '#0b0704');
      ctx.fillStyle = bgGrad;
      ctx.fillRect(0, 0, STAGE_WIDTH, STAGE_HEIGHT);

      // Anillos grabados en la piedra del suelo
      ctx.save();
      ctx.strokeStyle = 'rgba(245, 158, 11, 0.14)';
      ctx.lineWidth = 1.25;
      ctx.beginPath();
      ctx.ellipse(STAGE_WIDTH * 0.5, 96, 154, 66, 0, 0, Math.PI * 2);
      ctx.stroke();

      ctx.strokeStyle = 'rgba(245, 158, 11, 0.08)';
      ctx.setLineDash([5, 5]);
      ctx.beginPath();
      ctx.ellipse(STAGE_WIDTH * 0.5, 96, 108, 46, 0, 0, Math.PI * 2);
      ctx.stroke();
      ctx.setLineDash([]);

      // Línea guía de eje de combate
      ctx.strokeStyle = 'rgba(217, 119, 6, 0.12)';
      ctx.beginPath();
      ctx.moveTo(46, 95);
      ctx.lineTo(336, 95);
      ctx.stroke();
      ctx.restore();

      // 2. Telégrafo táctico de arco / trayectoria durante WINDUP o carga de arco
      const effectiveArcDeg = moveSpec.arcDegOverride ?? weaponSpec.arcDeg;
      const previewRadius = isRanged
        ? Math.min(205, (weaponSpec.reachPx + moveSpec.reachBonusPx) * 0.42)
        : Math.min(138, (weaponSpec.reachPx + moveSpec.reachBonusPx) * 0.94);

      if (attackPhase === 'WINDUP' || attackPhase === 'ACTIVE' || isBowCharging) {
        ctx.save();
        const alphaBase =
          attackPhase === 'ACTIVE'
            ? 0.24
            : isBowCharging
              ? 0.16 + bowChargeRatio * 0.22
              : 0.14 + (1 - phaseRemainingMs / windupMs) * 0.2;

        if (isRanged) {
          const spreadCount = Math.max(1, moveSpec.projectileCount ?? 1);
          const spreadDeg =
            spreadCount > 1
              ? moveSpec.projectileSpreadDeg ?? 22
              : isBowCharging
                ? Math.max(2, (1 - bowChargeRatio) * 14)
                : 3;

          if (spreadCount > 1) {
            for (let i = 0; i < spreadCount; i++) {
              const deg = -spreadDeg / 2 + (spreadDeg / (spreadCount - 1)) * i;
              const rad = (deg * Math.PI) / 180;
              ctx.strokeStyle = rgbaFromNum(moveSpec.vfxColorNumber, alphaBase * 2.1);
              ctx.lineWidth = 2;
              ctx.setLineDash([6, 4]);
              ctx.beginPath();
              ctx.moveTo(renderGladX + 22, renderGladY);
              ctx.lineTo(
                renderGladX + Math.cos(rad) * previewRadius,
                renderGladY + Math.sin(rad) * previewRadius
              );
              ctx.stroke();
            }
            ctx.setLineDash([]);
          } else {
            const halfRad = (spreadDeg * Math.PI) / 360;
            ctx.fillStyle = rgbaFromNum(moveSpec.vfxColorNumber, alphaBase * 0.85);
            ctx.beginPath();
            ctx.moveTo(renderGladX + 20, renderGladY);
            ctx.arc(renderGladX + 20, renderGladY, previewRadius, -halfRad, halfRad);
            ctx.closePath();
            ctx.fill();

            ctx.strokeStyle = rgbaFromNum(moveSpec.vfxColorNumber, alphaBase * 2.2);
            ctx.lineWidth = selectedAbility === 'HEAVY' ? 2.5 : 1.75;
            ctx.beginPath();
            ctx.moveTo(renderGladX + 20, renderGladY);
            ctx.lineTo(renderGladX + 20 + previewRadius, renderGladY);
            ctx.stroke();
          }
        } else {
          const halfArcRad = Math.min(Math.PI, (effectiveArcDeg * Math.PI) / 360);
          ctx.fillStyle = rgbaFromNum(moveSpec.vfxColorNumber, alphaBase);
          ctx.beginPath();
          if (effectiveArcDeg >= 355) {
            ctx.arc(renderGladX, renderGladY, previewRadius, 0, Math.PI * 2);
          } else {
            ctx.moveTo(renderGladX, renderGladY);
            ctx.arc(renderGladX, renderGladY, previewRadius, -halfArcRad, halfArcRad);
            ctx.closePath();
          }
          ctx.fill();

          ctx.strokeStyle = rgbaFromNum(moveSpec.vfxColorNumber, alphaBase * 2.3);
          ctx.lineWidth = selectedAbility === 'SPECIAL' ? 2.4 : 1.6;
          ctx.beginPath();
          if (effectiveArcDeg >= 355) {
            ctx.arc(renderGladX, renderGladY, previewRadius, 0, Math.PI * 2);
          } else {
            ctx.arc(renderGladX, renderGladY, previewRadius, -halfArcRad, halfArcRad);
          }
          ctx.stroke();
        }
        ctx.restore();
      }

      // 3. Ondas de choque expansivas en el suelo
      for (const sw of shockwaves) {
        const p = Math.min(1, (nowMs - sw.startedAtMs) / Math.max(1, sw.durationMs));
        const eased = 1 - Math.pow(1 - p, 3);
        const r = sw.startRadius + (sw.endRadius - sw.startRadius) * eased;
        ctx.save();
        ctx.strokeStyle = rgbaFromNum(sw.colorNum, (1 - p) * 0.85);
        ctx.lineWidth = Math.max(1, sw.lineWidth * (1 - p * 0.6));
        ctx.beginPath();
        ctx.arc(sw.x, sw.y, r, 0, Math.PI * 2);
        ctx.stroke();
        ctx.restore();
      }

      // 4. Muñeco de pruebas medieval (reacciona a impactos)
      const dummyX = dummyBaseX + dummyRecoilX;
      const dummyY = dummyBaseY;
      const dummyAngle = Math.sin(dummyWobblePhase) * dummyWobbleAmp;

      // Sombra del muñeco
      ctx.fillStyle = 'rgba(0,0,0,0.48)';
      ctx.beginPath();
      ctx.ellipse(dummyX, dummyY + 23, 18, 7, 0, 0, Math.PI * 2);
      ctx.fill();

      ctx.save();
      ctx.translate(dummyX, dummyY);
      ctx.rotate(dummyAngle);
      // Travesaño horizontal de madera
      ctx.fillStyle = dummyHitFlashMs > 0 ? '#fef3c7' : '#57361e';
      ctx.strokeStyle = '#925c31';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.roundRect(-7, -23, 14, 46, 4);
      ctx.fill();
      ctx.stroke();
      // Cuerpo / blanco concéntrico top-down
      ctx.fillStyle = dummyHitFlashMs > 0 ? '#fde68a' : '#784824';
      ctx.beginPath();
      ctx.arc(0, 0, 15, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = dummyHitFlashMs > 0 ? '#ffffff' : '#d97706';
      ctx.lineWidth = 2.2;
      ctx.stroke();
      // Diana interior
      ctx.fillStyle = dummyHitFlashMs > 0 ? '#fb7185' : '#991b1b';
      ctx.beginPath();
      ctx.arc(0, 0, 7.5, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#fef3c7';
      ctx.beginPath();
      ctx.arc(0, 0, 2.5, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();

      // 5. Aura de preparación / Maestría Suprema del gladiador
      if (
        attackPhase === 'WINDUP' ||
        selectedAbility === 'SPECIAL' && attackPhase === 'ACTIVE' ||
        isBowCharging
      ) {
        const pulse = 0.6 + 0.4 * Math.sin(nowMs * 0.02);
        const auraColor = isBowCharging
          ? bowChargeTier === 'FULL'
            ? 0xa3e635
            : bowChargeTier === 'MEDIUM'
              ? 0xfbbf24
              : 0xfef3c7
          : moveSpec.vfxColorNumber;
        ctx.save();
        ctx.strokeStyle = rgbaFromNum(auraColor, 0.72 * pulse);
        ctx.lineWidth = selectedAbility === 'SPECIAL' ? 3 : 2.2;
        ctx.beginPath();
        if (isBowCharging) {
          ctx.arc(
            renderGladX,
            renderGladY,
            30,
            -Math.PI / 2,
            -Math.PI / 2 + Math.max(0.25, bowChargeRatio * Math.PI * 2)
          );
        } else {
          ctx.arc(renderGladX, renderGladY, 29, 0, Math.PI * 2);
        }
        ctx.stroke();
        ctx.restore();
      }

      // 6. Estela de arma (Weapon Trail)
      if (trails.length >= 2) {
        ctx.save();
        ctx.globalCompositeOperation = 'lighter';
        for (let i = 1; i < trails.length; i++) {
          const prev = trails[i - 1];
          const curr = trails[i];
          const ratio = i / trails.length;
          ctx.fillStyle = rgbaFromNum(curr.colorNum, ratio * 0.42);
          ctx.beginPath();
          ctx.moveTo(prev.baseX, prev.baseY);
          ctx.lineTo(prev.tipX, prev.tipY);
          ctx.lineTo(curr.tipX, curr.tipY);
          ctx.lineTo(curr.baseX, curr.baseY);
          ctx.closePath();
          ctx.fill();
        }
        ctx.restore();
      }

      // 7. Sombra y sprites compuestos del Gladiador (cuerpo, escudo, arma y manos)
      ctx.fillStyle = 'rgba(0,0,0,0.52)';
      ctx.beginPath();
      ctx.ellipse(renderGladX, renderGladY + 24, 24, 9, 0, 0, Math.PI * 2);
      ctx.fill();

      const bodyImg = getOrLoadPreviewImage(colorSpec.bodyAssetPath);
      const handImg = getOrLoadPreviewImage(colorSpec.handAssetPath);
      const shieldImg = getOrLoadPreviewImage(weaponSpec.shieldAssetPath);
      const weaponPath =
        pose.weaponTextureMode === 'BOW_DRAWN'
          ? MEDIEVAL_IMAGE_ASSETS.weaponBowDrawn
          : pose.weaponTextureMode === 'BOW_IDLE'
            ? MEDIEVAL_IMAGE_ASSETS.weaponBowIdle
            : weaponSpec.assetPath;
      const weaponImg = getOrLoadPreviewImage(weaponPath);

      // Escudo
      drawScaledSprite(
        shieldImg,
        renderGladX + pose.shieldX * stageScale,
        renderGladY + pose.shieldY * stageScale,
        34 * stageScale,
        pose.shieldRotation,
        pose.shieldScale,
        pose.shieldScale,
        0.5,
        0.5,
        pose.shieldAlpha
      );

      // Mano izquierda
      drawScaledSprite(
        handImg,
        renderGladX + pose.leftHandX * stageScale,
        renderGladY + pose.leftHandY * stageScale,
        17 * stageScale,
        0,
        1,
        1
      );

      // Cuerpo del gladiador
      drawScaledSprite(
        bodyImg,
        renderGladX + pose.bodyOffsetX * stageScale,
        renderGladY + pose.bodyOffsetY * stageScale,
        46 * stageScale,
        pose.bodyRotationOffset,
        pose.bodyScaleX,
        pose.bodyScaleY
      );

      // Arma equipada con pivote exacto del motor
      const weaponBasePx =
        weaponId === 'ROYAL_HALBERD'
          ? 74
          : weaponId === 'GREATSWORD' || weaponId === 'SPEAR_BASIC'
            ? 66
            : weaponId === 'DAGGER_GLADIATOR'
              ? 44
              : 56;
      drawScaledSprite(
        weaponImg,
        renderGladX + pose.weaponX * stageScale,
        renderGladY + pose.weaponY * stageScale,
        weaponBasePx * stageScale,
        pose.weaponRotation,
        pose.weaponScaleX,
        pose.weaponScaleY,
        pose.weaponOriginX,
        pose.weaponOriginY
      );

      // Mano derecha sobre empuñadura
      drawScaledSprite(
        handImg,
        renderGladX + pose.rightHandX * stageScale,
        renderGladY + pose.rightHandY * stageScale,
        17 * stageScale,
        0,
        1,
        1
      );

      // 8. Proyectiles de flecha (Arco de Cazador)
      const arrowImg = isRanged
        ? getOrLoadPreviewImage(MEDIEVAL_IMAGE_ASSETS.weaponArrow)
        : null;
      for (const arrow of arrows) {
        // Estela luminosa de la flecha
        ctx.save();
        ctx.strokeStyle = rgbaFromNum(
          arrow.colorNum,
          arrow.piercing ? 0.9 : 0.72
        );
        ctx.lineWidth = arrow.piercing ? 3.5 : 2;
        ctx.beginPath();
        ctx.moveTo(arrow.x, arrow.y);
        ctx.lineTo(
          arrow.x - Math.cos(arrow.angleRad) * (arrow.piercing ? 42 : 24),
          arrow.y - Math.sin(arrow.angleRad) * (arrow.piercing ? 42 : 24)
        );
        ctx.stroke();
        ctx.restore();

        drawScaledSprite(
          arrowImg,
          arrow.x,
          arrow.y,
          30,
          arrow.angleRad + Math.PI / 2,
          arrow.piercing ? 1.18 : 1,
          arrow.piercing ? 1.18 : 1
        );
      }

      // 9. Secuencias verificadas de VFX (`rogue_skill1..5` + `punch_swoosh`)
      if (prefersReducedMotion) {
        const resolved = resolveMedievalMoveChoreography({
          weaponId,
          attackKind: selectedAbility,
          comboStep: 1,
          attackId: 1,
          attackPhase: 'ACTIVE',
          bowChargeTier: 'FULL',
        });
        const spec = getVfxSpecForPreset(resolved.move.vfxPreset);
        const peakIdx = Math.min(
          spec.frames.length - 1,
          Math.floor(spec.frames.length * 0.45)
        );
        const vfxImg = getOrLoadPreviewImage(spec.frames[peakIdx].path);
        ctx.save();
        ctx.globalCompositeOperation = 'lighter';
        drawScaledSprite(
          vfxImg,
          renderGladX + resolved.move.vfxOffsetPx * stageScale,
          renderGladY,
          94 * resolved.move.vfxScaleMultiplier,
          0,
          1,
          resolved.flipVfxY ? -1 : 1,
          0.5,
          0.5,
          0.9
        );
        ctx.restore();
      } else {
        for (const vfx of activeVfx) {
          const progress = Math.min(
            0.999,
            Math.max(0, (nowMs - vfx.startedAtMs) / Math.max(1, vfx.durationMs))
          );
          const frameIdx = Math.min(
            vfx.spec.frames.length - 1,
            Math.floor(progress * vfx.spec.frames.length)
          );
          const frameImg = getOrLoadPreviewImage(vfx.spec.frames[frameIdx].path);
          if (!frameImg || !frameImg.complete || frameImg.naturalWidth === 0) {
            continue;
          }
          ctx.save();
          ctx.globalCompositeOperation = 'lighter';
          ctx.filter = `drop-shadow(0 0 8px ${vfx.colorHex})`;
          drawScaledSprite(
            frameImg,
            vfx.x,
            vfx.y,
            92 * vfx.scale,
            vfx.angleRad,
            1,
            vfx.flipY ? -1 : 1,
            0.5,
            0.5,
            0.94
          );
          ctx.restore();
        }
      }

      // 10. Chispas de impacto
      if (sparks.length > 0) {
        ctx.save();
        ctx.globalCompositeOperation = 'lighter';
        for (const sp of sparks) {
          const alpha = 1 - sp.ageMs / Math.max(1, sp.lifeMs);
          ctx.fillStyle = rgbaFromNum(sp.colorNum, alpha);
          ctx.beginPath();
          ctx.arc(sp.x, sp.y, sp.size * alpha, 0, Math.PI * 2);
          ctx.fill();
        }
        ctx.restore();
      }

      ctx.restore();

      if (!prefersReducedMotion) {
        rafId = window.requestAnimationFrame(renderFrame);
      }
    };

    rafId = window.requestAnimationFrame(renderFrame);
    return () => {
      if (rafId) window.cancelAnimationFrame(rafId);
    };
  }, [
    autoLoop,
    colorSpec,
    manualReplayCount,
    moveSpec,
    playTrigger,
    selectedAbility,
    weaponId,
    weaponSpec,
  ]);

  // Telemetría exacta de la habilidad seleccionada al nivel actual del arma
  const abilityTelemetry = useMemo(() => {
    const specialMult =
      selectedAbility === 'SPECIAL' ? statsAtLevel.specialPowerMultiplier : 1;
    const perHitDamage = Math.round(
      statsAtLevel.damage * moveSpec.damageMultiplier * specialMult
    );
    const hits =
      weaponSpec.attackStyle === 'RANGED'
        ? Math.max(1, moveSpec.projectileCount ?? 1)
        : Math.max(1, moveSpec.pulseCount ?? 1);
    const damageLabel =
      hits > 1 ? `${perHitDamage} ×${hits}` : `${perHitDamage}`;

    const reach = statsAtLevel.reachPx + moveSpec.reachBonusPx;
    const arc = moveSpec.arcDegOverride ?? statsAtLevel.arcDeg;

    const staminaCost =
      selectedAbility === 'NORMAL'
        ? statsAtLevel.normalStaminaCost
        : selectedAbility === 'HEAVY'
          ? statsAtLevel.heavyStaminaCost
          : statsAtLevel.specialStaminaCost;

    const cooldownMs =
      selectedAbility === 'NORMAL'
        ? statsAtLevel.cooldownMs
        : selectedAbility === 'SPECIAL'
          ? statsAtLevel.specialCooldownMs
          : moveSpec.cooldownMs;

    const unlocked =
      selectedAbility === 'NORMAL'
        ? true
        : selectedAbility === 'HEAVY'
          ? statsAtLevel.unlockedHeavyAttack
          : statsAtLevel.unlockedSpecialSkill;

    return {
      damageLabel,
      reachLabel: `${reach}px · ${arc}°`,
      staminaLabel: `${staminaCost} RES`,
      cooldownLabel:
        cooldownMs >= 1000
          ? `${(cooldownMs / 1000).toFixed(1)}s`
          : `${cooldownMs}ms`,
      unlocked,
    };
  }, [moveSpec, selectedAbility, statsAtLevel, weaponSpec.attackStyle]);

  const phaseStyle = PHASE_BADGE_LABELS[livePhaseBadge];

  const abilityTabs: readonly {
    readonly kind: MedievalAttackKind;
    readonly shortLabel: string;
    readonly keyHint: string;
    readonly unlockLevel: number;
    readonly unlocked: boolean;
    readonly activeClasses: string;
  }[] = [
    {
      kind: 'NORMAL',
      shortLabel: 'Normal',
      keyHint: 'Click',
      unlockLevel: 1,
      unlocked: true,
      activeClasses:
        'border-amber-400 bg-amber-950/75 text-amber-100 shadow-[0_0_12px_rgba(245,158,11,0.28)]',
    },
    {
      kind: 'HEAVY',
      shortLabel: 'Fuerte',
      keyHint: 'Q',
      unlockLevel: MEDIEVAL_HEAVY_ATTACK_UNLOCK_LEVEL,
      unlocked: statsAtLevel.unlockedHeavyAttack,
      activeClasses:
        'border-orange-400 bg-orange-950/75 text-orange-100 shadow-[0_0_12px_rgba(251,146,60,0.28)]',
    },
    {
      kind: 'SPECIAL',
      shortLabel: 'Especial',
      keyHint: 'R',
      unlockLevel: MEDIEVAL_SPECIAL_SKILL_UNLOCK_LEVEL,
      unlocked: statsAtLevel.unlockedSpecialSkill,
      activeClasses:
        'border-sky-400 bg-sky-950/75 text-sky-100 shadow-[0_0_12px_rgba(56,189,248,0.3)]',
    },
  ];

  return (
    <div
      className="rounded-xl border border-amber-500/40 bg-[#0e0905]/95 overflow-hidden"
      data-testid="medieval-weapon-animation-preview"
    >
      {/* Cabecera compacta del arma y controles de reproducción */}
      <div className="px-3 py-2 border-b border-amber-500/20 bg-[#171009]/95 flex items-center justify-between gap-2">
        <div className="min-w-0">
          <div className="flex items-center gap-1.5">
            <h3 className="text-sm sm:text-base font-extrabold text-amber-50 truncate">
              {weaponSpec.name}
            </h3>
            <span className="text-[10px] font-semibold text-amber-300/85 truncate hidden sm:inline">
              · {weaponSpec.subtitle}
            </span>
          </div>
          <p
            className="text-[11px] font-mono-tabular text-amber-200/90 truncate"
            data-testid="medieval-preview-active-move-label"
          >
            {moveSpec.name}
            {selectedAbility === 'NORMAL' && weaponSpec.attackStyle !== 'RANGED'
              ? ` · Combo ${liveComboIndex}/3`
              : liveMoveLabel && liveMoveLabel !== moveSpec.name
                ? ` · ${liveMoveLabel}`
                : ''}
          </p>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            onClick={() => setManualReplayCount((c) => c + 1)}
            data-testid="medieval-preview-replay-btn"
            title="Reproducir animación de nuevo"
            className="px-2 py-1 rounded-md border border-amber-400/50 bg-amber-950/60 hover:bg-amber-900/70 text-amber-100 text-[10px] font-bold font-mono-tabular inline-flex items-center gap-1 cursor-pointer transition-colors"
          >
            <Play className="w-3 h-3 fill-current" />
            <span>Ver</span>
          </button>
          <button
            type="button"
            onClick={() => setAutoLoop((v) => !v)}
            data-testid="medieval-preview-loop-btn"
            aria-pressed={autoLoop}
            title={autoLoop ? 'Desactivar bucle automático' : 'Activar bucle automático'}
            className={`px-2 py-1 rounded-md border text-[10px] font-bold font-mono-tabular inline-flex items-center gap-1 cursor-pointer transition-colors ${
              autoLoop
                ? 'border-emerald-400/60 bg-emerald-950/60 text-emerald-200'
                : 'border-stone-700 bg-stone-900/80 text-stone-400 hover:text-stone-200'
            }`}
          >
            <Repeat className="w-3 h-3" />
            <span className="hidden sm:inline">Bucle</span>
          </button>
        </div>
      </div>

      {/* Escenario animado de pruebas del Coliseo */}
      <div className="relative w-full aspect-[380/178] bg-[#0b0704] select-none overflow-hidden">
        <canvas
          ref={canvasRef}
          className="w-full h-full block"
          aria-label={`Animación de combate de ${weaponSpec.name}: ${moveSpec.name}`}
        />

        {/* Indicador de fase en vivo */}
        <div className="pointer-events-none absolute top-2 left-2.5 flex items-center gap-1.5">
          <span
            className={`px-1.5 py-0.5 rounded border text-[9px] font-mono-tabular font-bold uppercase tracking-wide ${phaseStyle.tone}`}
          >
            {phaseStyle.label}
          </span>
          {!abilityTelemetry.unlocked && (
            <span className="px-1.5 py-0.5 rounded border border-stone-600/80 bg-stone-950/85 text-stone-200 text-[9px] font-mono-tabular font-bold inline-flex items-center gap-1">
              <Lock className="w-2.5 h-2.5 text-amber-300" />
              Vista previa Nv.{moveSpec.unlockLevel}
            </span>
          )}
        </div>

        {/* Etiqueta discreta del muñeco de entrenamiento */}
        <span className="pointer-events-none absolute bottom-1.5 right-2.5 text-[9px] font-mono-tabular uppercase tracking-wider text-stone-400/80">
          Objetivo de pruebas
        </span>
      </div>

      {/* Selector interactivo de las 3 habilidades del arma */}
      <div className="p-2.5 bg-[#120c07] border-t border-amber-500/20 space-y-2">
        <div
          className="grid grid-cols-3 gap-1.5"
          role="tablist"
          aria-label="Seleccionar habilidad para previsualizar animación"
        >
          {abilityTabs.map((tab) => {
            const isActive = selectedAbility === tab.kind;
            return (
              <button
                key={tab.kind}
                type="button"
                role="tab"
                aria-selected={isActive}
                onClick={() => {
                  onSelectAbility(tab.kind);
                  setManualReplayCount((c) => c + 1);
                }}
                data-testid={`medieval-ability-tab-${tab.kind}`}
                className={`rounded-lg border px-2 py-1.5 text-left transition-all cursor-pointer flex flex-col gap-0.5 ${
                  isActive
                    ? tab.activeClasses
                    : 'border-stone-700/80 bg-stone-950/70 text-stone-300 hover:border-amber-500/50 hover:text-amber-100'
                }`}
              >
                <div className="flex items-center justify-between gap-1 text-[11px] font-extrabold leading-none">
                  <span className="inline-flex items-center gap-1 truncate">
                    {tab.kind === 'NORMAL' ? (
                      <Swords className="w-3 h-3 shrink-0 text-amber-300" />
                    ) : tab.kind === 'HEAVY' ? (
                      <Flame className="w-3 h-3 shrink-0 text-orange-300" />
                    ) : (
                      <Sparkles className="w-3 h-3 shrink-0 text-sky-300" />
                    )}
                    <span className="truncate">{tab.shortLabel}</span>
                  </span>
                  <span className="text-[9px] font-mono-tabular opacity-80 shrink-0">
                    {tab.keyHint}
                  </span>
                </div>
                <div className="flex items-center justify-between gap-1 text-[9px] font-mono-tabular">
                  <span className="truncate opacity-80">
                    {tab.unlocked ? 'Activa' : `Nv.${tab.unlockLevel}`}
                  </span>
                  {!tab.unlocked && (
                    <Lock className="w-2.5 h-2.5 shrink-0 opacity-75" />
                  )}
                </div>
              </button>
            );
          })}
        </div>

        {/* Telemetría rápida de la habilidad activa */}
        <div className="grid grid-cols-4 gap-1.5 rounded-lg border border-amber-500/20 bg-black/45 px-2 py-1.5 text-center font-mono-tabular">
          <div>
            <div className="text-[9px] uppercase text-stone-400">Daño</div>
            <div className="text-[11px] font-extrabold text-amber-100">
              {abilityTelemetry.damageLabel}
            </div>
          </div>
          <div>
            <div className="text-[9px] uppercase text-stone-400">Alcance</div>
            <div className="text-[11px] font-extrabold text-amber-100 truncate">
              {abilityTelemetry.reachLabel}
            </div>
          </div>
          <div>
            <div className="text-[9px] uppercase text-stone-400">Coste</div>
            <div className="text-[11px] font-extrabold text-emerald-200">
              {abilityTelemetry.staminaLabel}
            </div>
          </div>
          <div>
            <div className="text-[9px] uppercase text-stone-400">Recarga</div>
            <div className="text-[11px] font-extrabold text-sky-200">
              {abilityTelemetry.cooldownLabel}
            </div>
          </div>
        </div>

        {/* Descripción breve del arma seleccionada */}
        <p className="text-[11px] text-stone-300/90 leading-snug">
          {weaponSpec.description}
        </p>
      </div>
    </div>
  );
};
