import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Compass,
  Crosshair,
  Flame,
  Lock,
  Shield,
  Sparkles,
  Swords,
  Wind,
} from 'lucide-react';
import {
  MEDIEVAL_HEAVY_ATTACK_UNLOCK_LEVEL,
  MEDIEVAL_SPECIAL_SKILL_UNLOCK_LEVEL,
  getBowChargeRatio,
  getBowChargeTierFromMs,
  getMedievalWeaponSpec,
  type MedievalAttackKind,
} from '../../shared/config/MedievalArenaConfig';
import { useHudLayout } from '../game/systems/HudLayoutStore';
import { useMedievalMobileAimMode } from '../game/systems/MedievalControlSettings';
import type { MedievalGladiatorSnapshot } from '../network/MedievalPvpClientService';

export interface MobileMedievalTouchControlsProps {
  readonly visible: boolean;
  readonly localGladiator: MedievalGladiatorSnapshot | null;
  readonly isShortLandscape: boolean;
  readonly isVeryNarrow: boolean;
  readonly onMoveChange: (x: number, y: number) => void;
  readonly onAimChange: (x: number, y: number, active: boolean) => void;
  readonly onQuickAttack: (kind: MedievalAttackKind) => void;
  readonly onNormalPressStart?: () => void;
  readonly onNormalPressEnd?: () => void;
  readonly onNormalPressCancel?: () => void;
  readonly onDodge: () => void;
  readonly onBlockChange: (blocking: boolean) => void;
}

const DEADZONE = 0.14;

function clampUnit(dx: number, dy: number, maxRadius: number) {
  const dist = Math.hypot(dx, dy);
  if (dist < 0.001) return { nx: 0, ny: 0, px: 0, py: 0, mag: 0 };
  const clampedDist = Math.min(dist, maxRadius);
  const ratio = clampedDist / maxRadius;
  const ux = dx / dist;
  const uy = dy / dist;
  const mag = ratio < DEADZONE ? 0 : (ratio - DEADZONE) / (1 - DEADZONE);
  return {
    nx: ux * mag,
    ny: uy * mag,
    px: ux * clampedDist,
    py: uy * clampedDist,
    mag,
  };
}

/**
 * Controles táctiles optimizados para ARENA MEDIEVAL (móviles y tablets).
 *
 * Distribución independiente y multi-touch con aislamiento estricto por `pointerId`:
 *  - Izquierda: Joystick de movimiento (DOM transform sin re-renders por frame).
 *  - Derecha:
 *      • Zona dedicada de apuntado/orientación (arrastrar para orientar 360° sin disparar por accidente).
 *      • 5 botones independientes con seguimiento individual de `pointerId`:
 *          1. Ataque Normal (combo 1-2-3)
 *          2. Ataque Fuerte (Nv.5, muestra bloqueo o estado de resistencia)
 *          3. Habilidad Especial (Nv.12, muestra bloqueo o enfriamiento)
 *          4. Escudo (mantener pulsado; utilizable simultáneamente al moverse)
 *          5. Esquiva (con indicador de enfriamiento)
 *
 * Compatible con el editor de HUD personalizable (`useHudLayout('MOBILE')`)
 * y respeta safe-area insets en móviles pequeños, grandes y tablets.
 */
export const MobileMedievalTouchControls: React.FC<MobileMedievalTouchControlsProps> =
  React.memo(
    ({
      visible,
      localGladiator,
      isShortLandscape,
      isVeryNarrow,
      onMoveChange,
      onAimChange,
      onQuickAttack,
      onNormalPressStart,
      onNormalPressEnd,
      onNormalPressCancel,
      onDodge,
      onBlockChange,
    }) => {
      const hudLayout = useHudLayout('MOBILE');
      const { isAutoAim } = useMedievalMobileAimMode();
      const isBowEquipped =
        localGladiator !== null &&
        getMedievalWeaponSpec(localGladiator.weaponId).attackStyle === 'RANGED';

      // Refs de nodos DOM para mover los joysticks a 60/120 FPS sin provocar re-renders de React
      const moveBaseRef = useRef<HTMLDivElement | null>(null);
      const moveKnobRef = useRef<HTMLDivElement | null>(null);
      const aimBaseRef = useRef<HTMLDivElement | null>(null);
      const aimKnobRef = useRef<HTMLDivElement | null>(null);
      const aimArrowRef = useRef<HTMLDivElement | null>(null);

      // Aislamiento estricto por pointerId (multi-touch simultáneo sin interferencias cruzadas)
      const movePointerIdRef = useRef<number | null>(null);
      const aimPointerIdRef = useRef<number | null>(null);
      const normalPointerIdRef = useRef<number | null>(null);
      const heavyPointerIdRef = useRef<number | null>(null);
      const specialPointerIdRef = useRef<number | null>(null);
      const blockPointerIdRef = useRef<number | null>(null);
      const dodgePointerIdRef = useRef<number | null>(null);

      // Estados visuales discretos (solo cambian al pulsar/soltar, nunca en pointermove)
      const [moveEngaged, setMoveEngaged] = useState(false);
      const [aimEngaged, setAimEngaged] = useState(false);
      const [normalPressed, setNormalPressed] = useState(false);
      const [heavyPressed, setHeavyPressed] = useState(false);
      const [specialPressed, setSpecialPressed] = useState(false);
      const [blockPressed, setBlockPressed] = useState(false);
      const [dodgePressed, setDodgePressed] = useState(false);

      // Detección ligera de tablet para dimensionar cómodamente sin tapar al gladiador
      const isTabletViewport =
        typeof window !== 'undefined' &&
        Math.min(window.innerWidth, window.innerHeight) >= 680;

      const moveStickSize = isShortLandscape
        ? 92
        : isVeryNarrow
          ? 96
          : isTabletViewport
            ? 122
            : 110;
      const moveMaxRadius = moveStickSize * 0.36;

      const aimPadSize = isShortLandscape
        ? 82
        : isVeryNarrow
          ? 84
          : isTabletViewport
            ? 106
            : 94;
      const aimMaxRadius = aimPadSize * 0.35;

      const normalBtnSize = isShortLandscape
        ? 62
        : isVeryNarrow
          ? 64
          : isTabletViewport
            ? 78
            : 72;
      const secondaryBtnSize = isShortLandscape
        ? 46
        : isVeryNarrow
          ? 48
          : isTabletViewport
            ? 58
            : 54;

      const setKnobTransform = useCallback(
        (el: HTMLDivElement | null, px: number, py: number) => {
          if (!el) return;
          el.style.transform = `translate3d(${px.toFixed(1)}px, ${py.toFixed(1)}px, 0)`;
        },
        []
      );

      const releaseAll = useCallback(() => {
        const wasHoldingNormal = normalPointerIdRef.current !== null;
        movePointerIdRef.current = null;
        aimPointerIdRef.current = null;
        normalPointerIdRef.current = null;
        heavyPointerIdRef.current = null;
        specialPointerIdRef.current = null;
        blockPointerIdRef.current = null;
        dodgePointerIdRef.current = null;

        setKnobTransform(moveKnobRef.current, 0, 0);
        setKnobTransform(aimKnobRef.current, 0, 0);
        if (aimArrowRef.current) {
          aimArrowRef.current.style.opacity = '0';
        }

        setMoveEngaged(false);
        setAimEngaged(false);
        setNormalPressed(false);
        setHeavyPressed(false);
        setSpecialPressed(false);
        setBlockPressed(false);
        setDodgePressed(false);

        if (wasHoldingNormal) {
          onNormalPressCancel?.();
        }
        onMoveChange(0, 0);
        onAimChange(0, 0, false);
        onBlockChange(false);
      }, [
        onAimChange,
        onBlockChange,
        onMoveChange,
        onNormalPressCancel,
        setKnobTransform,
      ]);

      useEffect(() => {
        if (!visible) {
          releaseAll();
        }
      }, [visible, releaseAll]);

      useEffect(() => {
        if (!isAutoAim) return;
        aimPointerIdRef.current = null;
        setAimEngaged(false);
        setKnobTransform(aimKnobRef.current, 0, 0);
        if (aimArrowRef.current) {
          aimArrowRef.current.style.opacity = '0';
        }
        onAimChange(0, 0, false);
      }, [isAutoAim, onAimChange, setKnobTransform]);

      useEffect(() => {
        const handleBlur = () => releaseAll();
        const handleVisibility = () => {
          if (document.hidden) releaseAll();
        };
        window.addEventListener('blur', handleBlur);
        window.addEventListener('pagehide', handleBlur);
        document.addEventListener('visibilitychange', handleVisibility);
        return () => {
          window.removeEventListener('blur', handleBlur);
          window.removeEventListener('pagehide', handleBlur);
          document.removeEventListener('visibilitychange', handleVisibility);
          releaseAll();
        };
      }, [releaseAll]);

      // =========================================================================
      // JOYSTICK IZQUIERDO: MOVIMIENTO
      // =========================================================================

      const moveCenterRef = useRef<{ cx: number; cy: number } | null>(null);
      const aimCenterRef = useRef<{ cx: number; cy: number } | null>(null);

      const updateMoveFromPointer = useCallback(
        (clientX: number, clientY: number) => {
          let center = moveCenterRef.current;
          if (!center) {
            const el = moveBaseRef.current;
            if (!el) return;
            const rect = el.getBoundingClientRect();
            center = {
              cx: rect.left + rect.width * 0.5,
              cy: rect.top + rect.height * 0.5,
            };
            moveCenterRef.current = center;
          }
          const { nx, ny, px, py } = clampUnit(
            clientX - center.cx,
            clientY - center.cy,
            moveMaxRadius
          );
          setKnobTransform(moveKnobRef.current, px, py);
          onMoveChange(nx, ny);
        },
        [moveMaxRadius, onMoveChange, setKnobTransform]
      );

      const handleMoveDown = (e: React.PointerEvent<HTMLDivElement>) => {
        if (movePointerIdRef.current !== null) return;
        e.preventDefault();
        e.stopPropagation();
        movePointerIdRef.current = e.pointerId;
        const rect = moveBaseRef.current?.getBoundingClientRect();
        moveCenterRef.current = rect
          ? {
              cx: rect.left + rect.width * 0.5,
              cy: rect.top + rect.height * 0.5,
            }
          : null;
        setMoveEngaged(true);
        try {
          e.currentTarget.setPointerCapture(e.pointerId);
        } catch {
          // Ignorar
        }
        updateMoveFromPointer(e.clientX, e.clientY);
      };

      const handleMoveMove = (e: React.PointerEvent<HTMLDivElement>) => {
        if (movePointerIdRef.current !== e.pointerId) return;
        e.preventDefault();
        e.stopPropagation();
        updateMoveFromPointer(e.clientX, e.clientY);
      };

      const handleMoveUp = (e: React.PointerEvent<HTMLDivElement>) => {
        if (movePointerIdRef.current !== e.pointerId) return;
        e.preventDefault();
        e.stopPropagation();
        movePointerIdRef.current = null;
        moveCenterRef.current = null;
        setMoveEngaged(false);
        setKnobTransform(moveKnobRef.current, 0, 0);
        onMoveChange(0, 0);
      };

      // =========================================================================
      // ZONA DERECHA DE APUNTADO: ORIENTACIÓN 360° SIN ATAQUE ACCIDENTAL
      // =========================================================================

      const updateAimFromPointer = useCallback(
        (clientX: number, clientY: number) => {
          let center = aimCenterRef.current;
          if (!center) {
            const el = aimBaseRef.current;
            if (!el) return;
            const rect = el.getBoundingClientRect();
            center = {
              cx: rect.left + rect.width * 0.5,
              cy: rect.top + rect.height * 0.5,
            };
            aimCenterRef.current = center;
          }
          const { nx, ny, px, py, mag } = clampUnit(
            clientX - center.cx,
            clientY - center.cy,
            aimMaxRadius
          );
          setKnobTransform(aimKnobRef.current, px, py);
          if (aimArrowRef.current) {
            if (mag > 0.05) {
              const deg = (Math.atan2(ny, nx) * 180) / Math.PI;
              aimArrowRef.current.style.opacity = '1';
              aimArrowRef.current.style.transform = `rotate(${deg.toFixed(1)}deg)`;
            } else {
              aimArrowRef.current.style.opacity = '0';
            }
          }
          onAimChange(nx, ny, mag > 0.05);
        },
        [aimMaxRadius, onAimChange, setKnobTransform]
      );

      const handleAimDown = (e: React.PointerEvent<HTMLDivElement>) => {
        if (aimPointerIdRef.current !== null) return;
        e.preventDefault();
        e.stopPropagation();
        aimPointerIdRef.current = e.pointerId;
        const rect = aimBaseRef.current?.getBoundingClientRect();
        aimCenterRef.current = rect
          ? {
              cx: rect.left + rect.width * 0.5,
              cy: rect.top + rect.height * 0.5,
            }
          : null;
        setAimEngaged(true);
        try {
          e.currentTarget.setPointerCapture(e.pointerId);
        } catch {
          // Ignorar
        }
        updateAimFromPointer(e.clientX, e.clientY);
      };

      const handleAimMove = (e: React.PointerEvent<HTMLDivElement>) => {
        if (aimPointerIdRef.current !== e.pointerId) return;
        e.preventDefault();
        e.stopPropagation();
        updateAimFromPointer(e.clientX, e.clientY);
      };

      const handleAimUp = (e: React.PointerEvent<HTMLDivElement>) => {
        if (aimPointerIdRef.current !== e.pointerId) return;
        e.preventDefault();
        e.stopPropagation();
        aimPointerIdRef.current = null;
        setAimEngaged(false);
        setKnobTransform(aimKnobRef.current, 0, 0);
        if (aimArrowRef.current) {
          aimArrowRef.current.style.opacity = '0';
        }
        onAimChange(0, 0, false);
      };

      // =========================================================================
      // 5 BOTONES INDEPENDIENTES CON AISLAMIENTO POR pointerId
      // =========================================================================

      const handleNormalDown = (e: React.PointerEvent<HTMLButtonElement>) => {
        if (normalPointerIdRef.current !== null) return;
        e.preventDefault();
        e.stopPropagation();
        normalPointerIdRef.current = e.pointerId;
        setNormalPressed(true);
        try {
          e.currentTarget.setPointerCapture(e.pointerId);
        } catch {
          // Ignorar
        }
        if (isBowEquipped && onNormalPressStart) {
          onNormalPressStart();
        } else {
          onQuickAttack('NORMAL');
        }
      };

      const handleNormalUp = (e: React.PointerEvent<HTMLButtonElement>) => {
        if (normalPointerIdRef.current !== e.pointerId) return;
        e.preventDefault();
        e.stopPropagation();
        normalPointerIdRef.current = null;
        setNormalPressed(false);
        if (isBowEquipped) {
          onNormalPressEnd?.();
        }
      };

      const handleNormalCancel = (e: React.PointerEvent<HTMLButtonElement>) => {
        if (normalPointerIdRef.current !== e.pointerId) return;
        e.preventDefault();
        e.stopPropagation();
        normalPointerIdRef.current = null;
        setNormalPressed(false);
        if (isBowEquipped) {
          onNormalPressCancel?.();
        }
      };

      const handleHeavyDown = (e: React.PointerEvent<HTMLButtonElement>) => {
        if (heavyPointerIdRef.current !== null) return;
        e.preventDefault();
        e.stopPropagation();
        heavyPointerIdRef.current = e.pointerId;
        setHeavyPressed(true);
        try {
          e.currentTarget.setPointerCapture(e.pointerId);
        } catch {
          // Ignorar
        }
        onQuickAttack('HEAVY');
      };

      const handleHeavyUp = (e: React.PointerEvent<HTMLButtonElement>) => {
        if (heavyPointerIdRef.current !== e.pointerId) return;
        e.preventDefault();
        e.stopPropagation();
        heavyPointerIdRef.current = null;
        setHeavyPressed(false);
      };

      const handleSpecialDown = (e: React.PointerEvent<HTMLButtonElement>) => {
        if (specialPointerIdRef.current !== null) return;
        e.preventDefault();
        e.stopPropagation();
        specialPointerIdRef.current = e.pointerId;
        setSpecialPressed(true);
        try {
          e.currentTarget.setPointerCapture(e.pointerId);
        } catch {
          // Ignorar
        }
        onQuickAttack('SPECIAL');
      };

      const handleSpecialUp = (e: React.PointerEvent<HTMLButtonElement>) => {
        if (specialPointerIdRef.current !== e.pointerId) return;
        e.preventDefault();
        e.stopPropagation();
        specialPointerIdRef.current = null;
        setSpecialPressed(false);
      };

      const handleBlockDown = (e: React.PointerEvent<HTMLButtonElement>) => {
        if (blockPointerIdRef.current !== null) return;
        e.preventDefault();
        e.stopPropagation();
        blockPointerIdRef.current = e.pointerId;
        setBlockPressed(true);
        try {
          e.currentTarget.setPointerCapture(e.pointerId);
        } catch {
          // Ignorar
        }
        onBlockChange(true);
      };

      const handleBlockUp = (e: React.PointerEvent<HTMLButtonElement>) => {
        if (blockPointerIdRef.current !== e.pointerId) return;
        e.preventDefault();
        e.stopPropagation();
        blockPointerIdRef.current = null;
        setBlockPressed(false);
        onBlockChange(false);
      };

      const handleDodgeDown = (e: React.PointerEvent<HTMLButtonElement>) => {
        if (dodgePointerIdRef.current !== null) return;
        e.preventDefault();
        e.stopPropagation();
        dodgePointerIdRef.current = e.pointerId;
        setDodgePressed(true);
        try {
          e.currentTarget.setPointerCapture(e.pointerId);
        } catch {
          // Ignorar
        }
        onDodge();
      };

      const handleDodgeUp = (e: React.PointerEvent<HTMLButtonElement>) => {
        if (dodgePointerIdRef.current !== e.pointerId) return;
        e.preventDefault();
        e.stopPropagation();
        dodgePointerIdRef.current = null;
        setDodgePressed(false);
      };

      if (!visible) return null;

      // Acotado seguro del editor HUD para que nunca se corten botones ni se tape al gladiador
      const moveLayout = hudLayout.elements.moveStick;
      const aimLayout = hudLayout.elements.aimCluster;
      const moveX = Math.max(10, Math.min(34, moveLayout?.xPct ?? 14));
      const moveY = Math.max(66, Math.min(86, moveLayout?.yPct ?? 78));
      const moveScale = Math.max(0.75, Math.min(1.18, moveLayout?.scale ?? 1));

      const aimX = Math.max(64, Math.min(86, aimLayout?.xPct ?? 81));
      const aimY = Math.max(60, Math.min(84, aimLayout?.yPct ?? 74));
      const aimScale = Math.max(0.74, Math.min(1.12, aimLayout?.scale ?? 1));

      const guardBroken = (localGladiator?.guardBrokenRemainingMs ?? 0) > 0;
      const blockingActive = Boolean(localGladiator?.blocking) || blockPressed;
      const heavyUnlocked = localGladiator?.unlockedHeavyAttack ?? false;
      const specialUnlocked = localGladiator?.unlockedSpecialSkill ?? false;
      const specialCdSec = (localGladiator?.specialCooldownRemainingMs ?? 0) / 1000;
      const dodgeCdSec = (localGladiator?.dodgeCooldownRemainingMs ?? 0) / 1000;
      const comboStep = localGladiator?.comboStep ?? 0;

      const weapon = localGladiator
        ? getMedievalWeaponSpec(localGladiator.weaponId)
        : null;
      const isBow = weapon?.attackStyle === 'RANGED';
      const bowCharging = Boolean(isBow && (localGladiator?.bowCharging || normalPressed));
      const bowChargeMs = localGladiator?.bowCharging
        ? (localGladiator.bowChargeMs ?? 0)
        : 0;
      const bowChargeRatio = bowCharging ? getBowChargeRatio(bowChargeMs) : 0;
      const bowChargeTier = bowCharging
        ? getBowChargeTierFromMs(bowChargeMs)
        : 'QUICK';
      const bowRingRadius = normalBtnSize * 0.5 - 3;
      const bowRingCircumference = 2 * Math.PI * bowRingRadius;
      const bowRingOffset =
        bowRingCircumference * (1 - Math.max(0.06, bowChargeRatio));
      const bowRingColor =
        bowChargeTier === 'FULL'
          ? '#a3e635'
          : bowChargeTier === 'MEDIUM'
            ? '#fbbf24'
            : '#fef3c7';

      const staminaNow = localGladiator?.guardStamina ?? 100;
      const heavyLowStamina =
        heavyUnlocked &&
        weapon !== null &&
        staminaNow < Math.max(8, Math.floor(weapon.moves.HEAVY.staminaCost * 0.72));
      const specialReady = specialUnlocked && specialCdSec <= 0.05;

      const preventContext = (e: React.MouseEvent) => e.preventDefault();

      return (
        <div
          className="pointer-events-none fixed inset-0 z-30 select-none overflow-hidden touch-none"
          data-testid="mobile-medieval-touch-controls"
          onContextMenu={preventContext}
          style={{
            touchAction: 'none',
            paddingTop: 'env(safe-area-inset-top)',
            paddingBottom: 'env(safe-area-inset-bottom)',
            paddingLeft: 'env(safe-area-inset-left)',
            paddingRight: 'env(safe-area-inset-right)',
          }}
        >
          {/* JOYSTICK IZQUIERDO: MOVIMIENTO */}
          <div
            className="pointer-events-auto fixed touch-none"
            style={{
              left: `max(calc(env(safe-area-inset-left) + ${Math.round(moveStickSize * 0.56)}px), ${moveX}%)`,
              top: `min(calc(100% - env(safe-area-inset-bottom) - ${Math.round(moveStickSize * 0.58)}px), ${moveY}%)`,
              transform: `translate(-50%, -50%) scale(${moveScale})`,
              opacity: moveLayout?.opacity ?? 0.94,
              touchAction: 'none',
            }}
          >
            <div
              ref={moveBaseRef}
              onPointerDown={handleMoveDown}
              onPointerMove={handleMoveMove}
              onPointerUp={handleMoveUp}
              onPointerCancel={handleMoveUp}
              onLostPointerCapture={handleMoveUp}
              onContextMenu={preventContext}
              data-testid="mobile-medieval-move-stick"
              aria-label="Joystick de movimiento"
              style={{
                width: moveStickSize,
                height: moveStickSize,
                touchAction: 'none',
              }}
              className={`relative rounded-full border-2 flex items-center justify-center shadow-[0_6px_22px_rgba(0,0,0,0.5)] transition-colors ${
                moveEngaged
                  ? 'border-amber-300/90 bg-[#2a1c0f]/80'
                  : 'border-amber-500/55 bg-[#1b120a]/70'
              }`}
            >
              <div className="absolute inset-2.5 rounded-full border border-amber-400/20 pointer-events-none" />
              <div
                ref={moveKnobRef}
                className="w-11 h-11 rounded-full bg-gradient-to-br from-amber-300 to-amber-600 border-2 border-amber-100/80 shadow-lg pointer-events-none will-change-transform"
              />
              <span className="absolute -bottom-4 text-[9px] font-bold uppercase tracking-wider text-amber-200/85 pointer-events-none">
                Mover
              </span>
            </div>
          </div>

          {/* CLÚSTER DERECHO: 5 BOTONES INDEPENDIENTES (+ ZONA DE APUNTADO EN MODO MANUAL) */}
          <div
            className="pointer-events-auto fixed touch-none flex flex-col items-end gap-2"
            style={{
              left: `min(calc(100% - env(safe-area-inset-right) - ${
                isAutoAim
                  ? isShortLandscape
                    ? 88
                    : isVeryNarrow
                      ? 92
                      : 102
                  : isShortLandscape
                    ? 116
                    : isVeryNarrow
                      ? 118
                      : 132
              }px), ${aimX}%)`,
              top: `min(calc(100% - env(safe-area-inset-bottom) - ${isShortLandscape ? 92 : 108}px), ${aimY}%)`,
              transform: `translate(-50%, -50%) scale(${aimScale})`,
              opacity: aimLayout?.opacity ?? 0.96,
              touchAction: 'none',
            }}
          >
            {/* FILA SUPERIOR: ESQUIVAR · ATAQUE FUERTE (Nv.5) · HABILIDAD ESPECIAL (Nv.12) */}
            <div className="flex items-center gap-2">
              {/* 1. Esquivar */}
              <button
                type="button"
                onPointerDown={handleDodgeDown}
                onPointerUp={handleDodgeUp}
                onPointerCancel={handleDodgeUp}
                onLostPointerCapture={handleDodgeUp}
                onContextMenu={preventContext}
                data-testid="mobile-medieval-dodge-btn"
                aria-label="Esquivar"
                style={{
                  width: secondaryBtnSize,
                  height: secondaryBtnSize,
                  touchAction: 'none',
                }}
                className={`rounded-full border-2 flex flex-col items-center justify-center shadow-lg touch-none transition-transform ${
                  dodgePressed ? 'scale-90' : ''
                } ${
                  dodgeCdSec > 0.05
                    ? 'border-stone-600 bg-stone-900/85 text-stone-400'
                    : 'border-emerald-400/85 bg-emerald-950/85 text-emerald-100'
                }`}
              >
                <Wind className="w-4 h-4 pointer-events-none" />
                <span className="text-[8px] font-black font-mono-tabular uppercase leading-none mt-0.5 pointer-events-none">
                  {dodgeCdSec > 0.05 ? `${dodgeCdSec.toFixed(1)}s` : 'ESQ'}
                </span>
              </button>

              {/* 2. Ataque Fuerte (Nv.5) */}
              <button
                type="button"
                onPointerDown={handleHeavyDown}
                onPointerUp={handleHeavyUp}
                onPointerCancel={handleHeavyUp}
                onLostPointerCapture={handleHeavyUp}
                onContextMenu={preventContext}
                data-testid="mobile-medieval-heavy-btn"
                aria-label={
                  heavyUnlocked
                    ? 'Ataque Fuerte'
                    : `Ataque Fuerte bloqueado, requiere nivel ${MEDIEVAL_HEAVY_ATTACK_UNLOCK_LEVEL}`
                }
                style={{
                  width: secondaryBtnSize,
                  height: secondaryBtnSize,
                  touchAction: 'none',
                }}
                className={`rounded-full border-2 flex flex-col items-center justify-center shadow-lg touch-none transition-transform ${
                  heavyPressed ? 'scale-90' : ''
                } ${
                  !heavyUnlocked
                    ? 'border-stone-700 bg-stone-950/88 text-stone-500'
                    : heavyLowStamina
                      ? 'border-orange-700/70 bg-orange-950/60 text-orange-300/70'
                      : 'border-orange-400/90 bg-orange-950/88 text-orange-100 shadow-[0_0_12px_rgba(251,146,60,0.3)]'
                }`}
              >
                {heavyUnlocked ? (
                  <Flame className="w-4 h-4 text-orange-300 pointer-events-none" />
                ) : (
                  <Lock className="w-3.5 h-3.5 pointer-events-none" />
                )}
                <span className="text-[8px] font-black font-mono-tabular uppercase leading-none mt-0.5 pointer-events-none">
                  {heavyUnlocked
                    ? 'FUERTE'
                    : `NV.${MEDIEVAL_HEAVY_ATTACK_UNLOCK_LEVEL}`}
                </span>
              </button>

              {/* 3. Habilidad Especial (Nv.12) */}
              <button
                type="button"
                onPointerDown={handleSpecialDown}
                onPointerUp={handleSpecialUp}
                onPointerCancel={handleSpecialUp}
                onLostPointerCapture={handleSpecialUp}
                onContextMenu={preventContext}
                data-testid="mobile-medieval-special-btn"
                aria-label={
                  specialUnlocked
                    ? 'Habilidad Especial'
                    : `Habilidad Especial bloqueada, requiere nivel ${MEDIEVAL_SPECIAL_SKILL_UNLOCK_LEVEL}`
                }
                style={{
                  width: secondaryBtnSize,
                  height: secondaryBtnSize,
                  touchAction: 'none',
                }}
                className={`rounded-full border-2 flex flex-col items-center justify-center shadow-lg touch-none transition-transform ${
                  specialPressed ? 'scale-90' : ''
                } ${
                  !specialUnlocked
                    ? 'border-stone-700 bg-stone-950/88 text-stone-500'
                    : specialReady
                      ? 'border-sky-300 bg-sky-900/90 text-sky-50 shadow-[0_0_16px_rgba(56,189,248,0.55)]'
                      : 'border-sky-700/70 bg-sky-950/75 text-sky-300/80'
                }`}
              >
                {specialUnlocked ? (
                  <Sparkles className="w-4 h-4 text-sky-200 pointer-events-none" />
                ) : (
                  <Lock className="w-3.5 h-3.5 pointer-events-none" />
                )}
                <span className="text-[8px] font-black font-mono-tabular uppercase leading-none mt-0.5 pointer-events-none">
                  {!specialUnlocked
                    ? `NV.${MEDIEVAL_SPECIAL_SKILL_UNLOCK_LEVEL}`
                    : specialCdSec > 0.05
                      ? `${specialCdSec.toFixed(1)}s`
                      : 'ESP'}
                </span>
              </button>
            </div>

            {/* FILA INFERIOR: ESCUDO (mantener) · ZONA DE APUNTADO (arrastrar) · ATAQUE NORMAL */}
            <div className="flex items-end gap-2">
              {/* 4. Escudo (mantener pulsado; utilizable simultáneamente al moverse) */}
              <button
                type="button"
                onPointerDown={handleBlockDown}
                onPointerUp={handleBlockUp}
                onPointerCancel={handleBlockUp}
                onLostPointerCapture={handleBlockUp}
                onContextMenu={preventContext}
                data-testid="mobile-medieval-shield-btn"
                aria-label="Mantener Escudo"
                style={{
                  width: secondaryBtnSize + 6,
                  height: secondaryBtnSize + 6,
                  touchAction: 'none',
                }}
                className={`rounded-full border-2 flex flex-col items-center justify-center shadow-lg touch-none transition-transform ${
                  blockPressed ? 'scale-95' : ''
                } ${
                  guardBroken
                    ? 'border-rose-500/80 bg-rose-950/85 text-rose-200'
                    : blockingActive
                      ? 'border-yellow-300 bg-amber-500/45 text-yellow-100 shadow-[0_0_18px_rgba(250,204,21,0.5)]'
                      : 'border-amber-500/65 bg-[#20140a]/85 text-amber-200'
                }`}
              >
                <Shield className="w-4 h-4 pointer-events-none" />
                <span className="text-[8px] font-black uppercase tracking-wider mt-0.5 leading-none pointer-events-none">
                  {guardBroken ? 'ROTA' : 'ESCUDO'}
                </span>
              </button>

              {/* Zona dedicada de apuntado derecho (solo visible en modo de apuntado Manual) */}
              {!isAutoAim && (
                <div
                  ref={aimBaseRef}
                  onPointerDown={handleAimDown}
                  onPointerMove={handleAimMove}
                  onPointerUp={handleAimUp}
                  onPointerCancel={handleAimUp}
                  onLostPointerCapture={handleAimUp}
                  onContextMenu={preventContext}
                  data-testid="mobile-medieval-aim-zone"
                  aria-label="Zona de apuntado del gladiador"
                  style={{
                    width: aimPadSize,
                    height: aimPadSize,
                    touchAction: 'none',
                  }}
                  className={`relative rounded-full border-2 flex items-center justify-center shadow-[0_6px_22px_rgba(0,0,0,0.5)] touch-none transition-colors ${
                    aimEngaged
                      ? 'border-cyan-300 bg-cyan-950/75 shadow-[0_0_18px_rgba(34,211,238,0.35)]'
                      : 'border-amber-400/55 bg-[#20130a]/75'
                  }`}
                >
                  <div className="absolute inset-2 rounded-full border border-dashed border-amber-300/25 pointer-events-none" />
                  {/* Indicador direccional de orientación */}
                  <div
                    ref={aimArrowRef}
                    style={{ opacity: 0 }}
                    className="absolute inset-0 pointer-events-none flex items-center justify-end pr-1"
                  >
                    <span className="w-2.5 h-2.5 rounded-full bg-cyan-300 shadow-[0_0_8px_rgba(34,211,238,0.9)]" />
                  </div>
                  <div
                    ref={aimKnobRef}
                    className="w-9 h-9 rounded-full bg-gradient-to-br from-stone-200/90 to-amber-500/90 border-2 border-amber-100/80 shadow-md flex items-center justify-center pointer-events-none will-change-transform"
                  >
                    <Compass className="w-4 h-4 text-stone-950" />
                  </div>
                  <span className="absolute -bottom-4 text-[8px] font-bold uppercase tracking-wider text-cyan-200/85 pointer-events-none">
                    Apuntar
                  </span>
                </div>
              )}

              {/* 5. Botón dedicado de Ataque Normal (combo 1-2-3 cuerpo a cuerpo / mantener-soltar para arco) */}
              <button
                type="button"
                onPointerDown={handleNormalDown}
                onPointerUp={handleNormalUp}
                onPointerCancel={handleNormalCancel}
                onLostPointerCapture={handleNormalCancel}
                onContextMenu={preventContext}
                data-testid="mobile-medieval-normal-btn"
                aria-label={
                  isBow
                    ? 'Mantener para tensar arco y soltar para disparar'
                    : 'Ataque Normal'
                }
                style={{
                  width: normalBtnSize,
                  height: normalBtnSize,
                  touchAction: 'none',
                }}
                className={`relative rounded-full border-2 flex flex-col items-center justify-center shadow-[0_6px_24px_rgba(217,119,6,0.45)] touch-none transition-transform ${
                  bowCharging
                    ? bowChargeTier === 'FULL'
                      ? 'scale-95 border-lime-300 bg-gradient-to-br from-lime-500/95 to-emerald-700/95 text-stone-950 shadow-[0_0_24px_rgba(163,230,53,0.65)]'
                      : 'scale-95 border-amber-200 bg-gradient-to-br from-amber-400/95 to-orange-600/95 text-stone-950'
                    : normalPressed
                      ? 'scale-90 border-yellow-200 bg-gradient-to-br from-amber-400 to-orange-600 text-stone-950'
                      : isBow
                        ? 'border-lime-300/85 bg-gradient-to-br from-emerald-700/92 to-amber-700/92 text-lime-50'
                        : 'border-amber-300/90 bg-gradient-to-br from-amber-500/92 to-red-700/92 text-amber-50'
                }`}
              >
                {/* Anillo SVG circular de carga progresiva exclusivo del Arco de Cazador */}
                {isBow && bowCharging && (
                  <svg
                    width={normalBtnSize}
                    height={normalBtnSize}
                    className="absolute inset-0 -rotate-90 pointer-events-none"
                    data-testid="mobile-medieval-bow-charge-ring"
                  >
                    <circle
                      cx={normalBtnSize * 0.5}
                      cy={normalBtnSize * 0.5}
                      r={bowRingRadius}
                      fill="none"
                      stroke="rgba(12, 10, 9, 0.55)"
                      strokeWidth={4}
                    />
                    <circle
                      cx={normalBtnSize * 0.5}
                      cy={normalBtnSize * 0.5}
                      r={bowRingRadius}
                      fill="none"
                      stroke={bowRingColor}
                      strokeWidth={4.5}
                      strokeLinecap="round"
                      strokeDasharray={bowRingCircumference}
                      strokeDashoffset={bowRingOffset}
                    />
                  </svg>
                )}
                {isBow ? (
                  <Crosshair className="w-6 h-6 pointer-events-none" />
                ) : (
                  <Swords className="w-6 h-6 pointer-events-none" />
                )}
                <span className="text-[8px] font-black uppercase tracking-wider mt-0.5 leading-none pointer-events-none">
                  {isBow
                    ? bowCharging
                      ? bowChargeTier === 'FULL'
                        ? '¡LISTA!'
                        : bowChargeTier === 'MEDIUM'
                          ? 'MEDIA'
                          : 'TENSA'
                      : 'TENSAR'
                    : 'NORMAL'}
                </span>
                {isAutoAim && (
                  <span
                    data-testid="mobile-medieval-auto-aim-badge"
                    className="absolute -bottom-2.5 px-1.5 py-0.5 rounded-full bg-emerald-950/95 border border-emerald-400/80 text-emerald-200 text-[7px] font-black uppercase tracking-wider flex items-center gap-0.5 shadow pointer-events-none"
                  >
                    <Crosshair className="w-2.5 h-2.5" />
                    AUTO
                  </span>
                )}
                {!isBow && comboStep > 1 && (
                  <span className="absolute -top-1.5 -right-1 px-1.5 py-0.5 rounded-full bg-amber-300 text-stone-950 text-[9px] font-black font-mono-tabular shadow pointer-events-none">
                    x{comboStep}
                  </span>
                )}
              </button>
            </div>
          </div>
        </div>
      );
    }
  );

MobileMedievalTouchControls.displayName = 'MobileMedievalTouchControls';
