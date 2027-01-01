import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Crosshair,
  Flame,
  RefreshCw,
  Shield,
  Sparkles,
  Zap,
} from 'lucide-react';
import {
  PVP_AMMO_CONFIGS,
  PVP_TANK_ABILITIES,
} from '../../shared/config/PvpConfig';
import { useHudLayout } from '../game/systems/HudLayoutStore';
import type { PvpPlayerSnapshot } from '../network/PvpClientService';

export interface MobilePvpLockedTargetInfo {
  readonly label: string;
  readonly rankIndex: number;
  readonly totalCandidates: number;
}

export interface MobilePvpTouchControlsProps {
  visible: boolean;
  localPlayer: PvpPlayerSnapshot | null;
  /** Solo true en PVP contra CPU (nunca en PVP Online). */
  allowAutoTargetLock: boolean;
  lockedTargetInfo?: MobilePvpLockedTargetInfo | null;
  isShortLandscape?: boolean;
  isVeryNarrow?: boolean;
  onMoveChange: (x: number, y: number) => void;
  onAimChange: (x: number, y: number, isFiring: boolean) => void;
  onTriggerAction: (
    action: 'DASH' | 'ABILITY' | 'LASER' | 'CYCLE_AMMO' | 'TARGET_LOCK'
  ) => void;
}

interface StickOffset {
  x: number;
  y: number;
}

const STICK_DEADZONE = 0.14;

/**
 * Controles táctiles Twin-Stick ergonómicos para PVP 1 vs 1 (Online y CPU) en móviles y tablets.
 * Incluye joysticks de movimiento/apuntado, Dash, Habilidad de Tanque, Láser/Parry, cambio de balas
 * y botón extra de fijado de objetivo (exclusivo de PVP contra CPU).
 */
export const MobilePvpTouchControls: React.FC<MobilePvpTouchControlsProps> =
  React.memo(
    ({
      visible,
      localPlayer,
      allowAutoTargetLock,
      lockedTargetInfo = null,
      isShortLandscape = false,
      isVeryNarrow = false,
      onMoveChange,
      onAimChange,
      onTriggerAction,
    }) => {
      const moveZoneRef = useRef<HTMLDivElement | null>(null);
      const aimZoneRef = useRef<HTMLDivElement | null>(null);
      const moveKnobRef = useRef<HTMLDivElement | null>(null);
      const aimKnobRef = useRef<HTMLDivElement | null>(null);
      const movePointerIdRef = useRef<number | null>(null);
      const aimPointerIdRef = useRef<number | null>(null);
      const moveCenterRef = useRef<StickOffset | null>(null);
      const aimCenterRef = useRef<StickOffset | null>(null);
      const lastMoveSentRef = useRef<StickOffset>({ x: 0, y: 0 });
      const lastAimSentRef = useRef<{ x: number; y: number; firing: boolean }>({
        x: 0,
        y: 0,
        firing: false,
      });

      const [moveActive, setMoveActive] = useState(false);
      const [aimActive, setAimActive] = useState(false);

      const hudLayout = useHudLayout('MOBILE');
      const moveStickLayout = hudLayout.elements.moveStick;
      const aimClusterLayout = hudLayout.elements.aimCluster;
      const pvpAmmoLayout = hudLayout.elements.pvpAmmoBtn;
      const targetLockLayout = hudLayout.elements.targetLockBtn;

      const hasLockedTarget = Boolean(allowAutoTargetLock && lockedTargetInfo);
      const compactSticks = isShortLandscape || isVeryNarrow;
      const stickMaxRadiusPx = compactSticks ? 32 : 38;
      const stickSizeClass = compactSticks
        ? 'w-[92px] h-[92px]'
        : 'w-[110px] h-[110px]';
      const knobSizeClass = compactSticks
        ? 'w-[38px] h-[38px]'
        : 'w-[44px] h-[44px]';

      const applyKnobTransform = useCallback(
        (knobEl: HTMLDivElement | null, x: number, y: number) => {
          if (!knobEl) return;
          knobEl.style.transform = `translate3d(${x.toFixed(1)}px, ${y.toFixed(1)}px, 0)`;
        },
        []
      );

      const resetAllSticks = useCallback(() => {
        movePointerIdRef.current = null;
        aimPointerIdRef.current = null;
        moveCenterRef.current = null;
        aimCenterRef.current = null;
        setMoveActive(false);
        setAimActive(false);
        applyKnobTransform(moveKnobRef.current, 0, 0);
        applyKnobTransform(aimKnobRef.current, 0, 0);
        lastMoveSentRef.current.x = 0;
        lastMoveSentRef.current.y = 0;
        lastAimSentRef.current.x = 0;
        lastAimSentRef.current.y = 0;
        lastAimSentRef.current.firing = false;
        onMoveChange(0, 0);
        onAimChange(0, 0, false);
      }, [applyKnobTransform, onAimChange, onMoveChange]);

      const wasVisibleRef = useRef<boolean>(visible);

      useEffect(() => {
        const wasVisible = wasVisibleRef.current;
        wasVisibleRef.current = visible;
        if (wasVisible && !visible) {
          resetAllSticks();
        }
      }, [visible, resetAllSticks]);

      useEffect(() => {
        if (typeof window === 'undefined' || typeof document === 'undefined') {
          return () => {
            onMoveChange(0, 0);
            onAimChange(0, 0, false);
          };
        }
        const handleSafeReset = () => {
          resetAllSticks();
        };
        const handleVisibilityChange = () => {
          if (document.hidden) {
            resetAllSticks();
          }
        };
        window.addEventListener('blur', handleSafeReset);
        window.addEventListener('pagehide', handleSafeReset);
        document.addEventListener('visibilitychange', handleVisibilityChange);
        return () => {
          window.removeEventListener('blur', handleSafeReset);
          window.removeEventListener('pagehide', handleSafeReset);
          document.removeEventListener('visibilitychange', handleVisibilityChange);
          onMoveChange(0, 0);
          onAimChange(0, 0, false);
        };
      }, [onAimChange, onMoveChange, resetAllSticks]);

      const computeStickVectorFromCenter = useCallback(
        (
          center: StickOffset | null,
          clientX: number,
          clientY: number
        ): { normX: number; normY: number; knobX: number; knobY: number; mag: number } => {
          if (!center) {
            return { normX: 0, normY: 0, knobX: 0, knobY: 0, mag: 0 };
          }
          const dx = clientX - center.x;
          const dy = clientY - center.y;
          const dist = Math.hypot(dx, dy);
          const clampedDist = Math.min(dist, stickMaxRadiusPx);
          const angle = Math.atan2(dy, dx);
          const knobX = dist > 0 ? Math.cos(angle) * clampedDist : 0;
          const knobY = dist > 0 ? Math.sin(angle) * clampedDist : 0;
          const mag = clampedDist / stickMaxRadiusPx;
          if (mag < STICK_DEADZONE) {
            return { normX: 0, normY: 0, knobX, knobY, mag };
          }
          const scaled = (mag - STICK_DEADZONE) / (1 - STICK_DEADZONE);
          return {
            normX: Math.cos(angle) * scaled,
            normY: Math.sin(angle) * scaled,
            knobX,
            knobY,
            mag,
          };
        },
        [stickMaxRadiusPx]
      );

      const handleMovePointerDown = useCallback(
        (e: React.PointerEvent<HTMLDivElement>) => {
          e.preventDefault();
          e.stopPropagation();
          if (movePointerIdRef.current !== null) return;
          movePointerIdRef.current = e.pointerId;
          try {
            e.currentTarget.setPointerCapture(e.pointerId);
          } catch {
            // Ignorar si el puntero táctil ya no está activo
          }
          const rect = moveZoneRef.current?.getBoundingClientRect();
          const center = rect
            ? { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 }
            : null;
          moveCenterRef.current = center;
          setMoveActive(true);
          const vec = computeStickVectorFromCenter(center, e.clientX, e.clientY);
          applyKnobTransform(moveKnobRef.current, vec.knobX, vec.knobY);
          lastMoveSentRef.current.x = vec.normX;
          lastMoveSentRef.current.y = vec.normY;
          onMoveChange(vec.normX, vec.normY);
        },
        [applyKnobTransform, computeStickVectorFromCenter, onMoveChange]
      );

      const handleMovePointerMove = useCallback(
        (e: React.PointerEvent<HTMLDivElement>) => {
          if (movePointerIdRef.current !== e.pointerId) return;
          e.preventDefault();
          let center = moveCenterRef.current;
          if (!center && moveZoneRef.current) {
            const rect = moveZoneRef.current.getBoundingClientRect();
            center = { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
            moveCenterRef.current = center;
          }
          const vec = computeStickVectorFromCenter(center, e.clientX, e.clientY);
          applyKnobTransform(moveKnobRef.current, vec.knobX, vec.knobY);
          const prev = lastMoveSentRef.current;
          if (
            Math.abs(vec.normX - prev.x) >= 0.004 ||
            Math.abs(vec.normY - prev.y) >= 0.004 ||
            ((vec.normX === 0 && vec.normY === 0) && (prev.x !== 0 || prev.y !== 0))
          ) {
            prev.x = vec.normX;
            prev.y = vec.normY;
            onMoveChange(vec.normX, vec.normY);
          }
        },
        [applyKnobTransform, computeStickVectorFromCenter, onMoveChange]
      );

      const handleMovePointerUp = useCallback(
        (e: React.PointerEvent<HTMLDivElement>) => {
          if (movePointerIdRef.current !== e.pointerId) return;
          e.preventDefault();
          movePointerIdRef.current = null;
          moveCenterRef.current = null;
          setMoveActive(false);
          applyKnobTransform(moveKnobRef.current, 0, 0);
          lastMoveSentRef.current.x = 0;
          lastMoveSentRef.current.y = 0;
          onMoveChange(0, 0);
        },
        [applyKnobTransform, onMoveChange]
      );

      const handleAimPointerDown = useCallback(
        (e: React.PointerEvent<HTMLDivElement>) => {
          e.preventDefault();
          e.stopPropagation();
          if (aimPointerIdRef.current !== null) return;
          aimPointerIdRef.current = e.pointerId;
          try {
            e.currentTarget.setPointerCapture(e.pointerId);
          } catch {
            // Ignorar si el puntero táctil ya no está activo
          }
          const rect = aimZoneRef.current?.getBoundingClientRect();
          const center = rect
            ? { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 }
            : null;
          aimCenterRef.current = center;
          setAimActive(true);
          const vec = computeStickVectorFromCenter(center, e.clientX, e.clientY);
          applyKnobTransform(aimKnobRef.current, vec.knobX, vec.knobY);
          const shouldFire = vec.mag >= STICK_DEADZONE || hasLockedTarget;
          lastAimSentRef.current.x = vec.normX;
          lastAimSentRef.current.y = vec.normY;
          lastAimSentRef.current.firing = shouldFire;
          onAimChange(vec.normX, vec.normY, shouldFire);
        },
        [applyKnobTransform, computeStickVectorFromCenter, hasLockedTarget, onAimChange]
      );

      const handleAimPointerMove = useCallback(
        (e: React.PointerEvent<HTMLDivElement>) => {
          if (aimPointerIdRef.current !== e.pointerId) return;
          e.preventDefault();
          let center = aimCenterRef.current;
          if (!center && aimZoneRef.current) {
            const rect = aimZoneRef.current.getBoundingClientRect();
            center = { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
            aimCenterRef.current = center;
          }
          const vec = computeStickVectorFromCenter(center, e.clientX, e.clientY);
          applyKnobTransform(aimKnobRef.current, vec.knobX, vec.knobY);
          const shouldFire = vec.mag >= STICK_DEADZONE || hasLockedTarget;
          const prev = lastAimSentRef.current;
          if (
            shouldFire !== prev.firing ||
            Math.abs(vec.normX - prev.x) >= 0.004 ||
            Math.abs(vec.normY - prev.y) >= 0.004
          ) {
            prev.x = vec.normX;
            prev.y = vec.normY;
            prev.firing = shouldFire;
            onAimChange(vec.normX, vec.normY, shouldFire);
          }
        },
        [applyKnobTransform, computeStickVectorFromCenter, hasLockedTarget, onAimChange]
      );

      const handleAimPointerUp = useCallback(
        (e: React.PointerEvent<HTMLDivElement>) => {
          if (aimPointerIdRef.current !== e.pointerId) return;
          e.preventDefault();
          aimPointerIdRef.current = null;
          aimCenterRef.current = null;
          setAimActive(false);
          applyKnobTransform(aimKnobRef.current, 0, 0);
          lastAimSentRef.current.x = 0;
          lastAimSentRef.current.y = 0;
          lastAimSentRef.current.firing = false;
          onAimChange(0, 0, false);
        },
        [applyKnobTransform, onAimChange]
      );

      if (!visible || !localPlayer) return null;

      const dashReady = localPlayer.dashCooldownRemainingMs <= 0;
      const dashSec = (localPlayer.dashCooldownRemainingMs / 1000).toFixed(1);
      const laserReady = localPlayer.laserCooldownRemainingMs <= 0;
      const laserSec = (localPlayer.laserCooldownRemainingMs / 1000).toFixed(1);
      const abilitySpec = PVP_TANK_ABILITIES[localPlayer.activeTankId];
      const abilityActive = localPlayer.abilityActiveRemainingMs > 0;
      const abilityReady =
        !abilityActive && localPlayer.abilityCooldownRemainingMs <= 0;
      const abilityTimerSec = abilityActive
        ? (localPlayer.abilityActiveRemainingMs / 1000).toFixed(1)
        : (localPlayer.abilityCooldownRemainingMs / 1000).toFixed(1);
      const selectedAmmoCfg = PVP_AMMO_CONFIGS[localPlayer.selectedAmmo];
      const ammoReserve =
        localPlayer.selectedAmmo === 'NORMAL'
          ? '∞'
          : `${localPlayer.ammoReserves[localPlayer.selectedAmmo] ?? 0}`;

      const btnSize = compactSticks ? 'w-[48px] h-[48px]' : 'w-[54px] h-[54px]';

      return (
        <div
          className="pointer-events-none fixed inset-0 z-30 select-none"
          data-testid="mobile-pvp-touch-controls"
          style={{
            paddingLeft: 'max(0.65rem, env(safe-area-inset-left))',
            paddingRight: 'max(0.65rem, env(safe-area-inset-right))',
            paddingBottom: 'max(0.65rem, env(safe-area-inset-bottom))',
          }}
        >
          {/* Joystick Izquierdo: Movimiento */}
          <div
            className="pointer-events-auto fixed flex flex-col items-center gap-1"
            style={{
              left: `${moveStickLayout.xPct}%`,
              top: `${moveStickLayout.yPct}%`,
              opacity: moveStickLayout.opacity,
              transform: `translate(-50%, -50%) scale(${moveStickLayout.scale})`,
            }}
          >
            <div
              ref={moveZoneRef}
              data-touch-combat-control="true"
              onPointerDown={handleMovePointerDown}
              onPointerMove={handleMovePointerMove}
              onPointerUp={handleMovePointerUp}
              onPointerCancel={handleMovePointerUp}
              onLostPointerCapture={handleMovePointerUp}
              className={`relative ${stickSizeClass} rounded-full border-2 flex items-center justify-center touch-none transition-colors ${
                moveActive
                  ? 'border-cyan-300/90 bg-cyan-950/75 shadow-[0_0_20px_rgba(34,211,238,0.32)]'
                  : 'border-teal-400/50 bg-[#041418]/80'
              }`}
              aria-label="Joystick táctil de movimiento PVP"
            >
              <div className="w-[54%] h-[54%] rounded-full border border-teal-400/25 pointer-events-none" />
              <div
                ref={moveKnobRef}
                className={`absolute ${knobSizeClass} rounded-full border-2 border-cyan-200/90 bg-gradient-to-br from-cyan-400/85 to-teal-600/90 shadow-[0_0_12px_rgba(34,211,238,0.5)] pointer-events-none will-change-transform`}
                style={{
                  transform: 'translate3d(0px, 0px, 0)',
                }}
              />
            </div>
            <span className="text-[9px] font-mono-tabular uppercase tracking-widest text-teal-200/80 bg-[#031014]/75 px-1.5 py-0.5 rounded">
              Mover
            </span>
          </div>

          {/* Botón rápido de cambio de munición PVP */}
          {pvpAmmoLayout.visible && (
            <button
              type="button"
              data-touch-combat-control="true"
              data-testid="mobile-pvp-cycle-ammo-btn"
              onPointerDown={(e) => {
                e.preventDefault();
                e.stopPropagation();
                onTriggerAction('CYCLE_AMMO');
              }}
              style={{
                left: `${pvpAmmoLayout.xPct}%`,
                top: `${pvpAmmoLayout.yPct}%`,
                opacity: pvpAmmoLayout.opacity,
                transform: `translate(-50%, -50%) scale(${pvpAmmoLayout.scale})`,
              }}
              className="pointer-events-auto fixed min-w-[48px] min-h-[44px] px-2.5 py-1.5 rounded-xl border border-amber-400/60 bg-[#0c161b]/88 active:scale-95 flex items-center gap-1.5 shadow-lg touch-none"
              aria-label="Cambiar tipo de munición"
            >
              <RefreshCw className="w-3.5 h-3.5 text-amber-300 shrink-0" />
              <div className="text-left leading-tight">
                <div className="text-[9px] font-mono-tabular uppercase font-bold text-amber-200">
                  {selectedAmmoCfg.shortLabel}
                </div>
                <div className="text-[10px] font-mono-tabular font-extrabold text-white">
                  {ammoReserve}
                </div>
              </div>
            </button>
          )}

          {/* Botón APUNTAR (exclusivo de PVP contra CPU, nunca en PVP Online) */}
          {allowAutoTargetLock && targetLockLayout.visible && (
            <button
              type="button"
              data-touch-combat-control="true"
              data-testid="mobile-target-lock-btn"
              onPointerDown={(e) => {
                e.preventDefault();
                e.stopPropagation();
                onTriggerAction('TARGET_LOCK');
              }}
              style={{
                left: `${targetLockLayout.xPct}%`,
                top: `${targetLockLayout.yPct}%`,
                opacity: targetLockLayout.opacity,
                transform: `translate(-50%, -50%) scale(${targetLockLayout.scale})`,
              }}
              className={`pointer-events-auto fixed min-w-[48px] min-h-[44px] px-2.5 py-1.5 rounded-xl border active:scale-95 flex items-center gap-1.5 shadow-lg touch-none transition-colors ${
                hasLockedTarget
                  ? 'border-cyan-300 bg-cyan-900/85 text-cyan-50 shadow-[0_0_16px_rgba(34,211,238,0.55)]'
                  : 'border-cyan-400/55 bg-[#041820]/88 text-cyan-200'
              }`}
              aria-label="Fijar o cambiar objetivo enemigo"
            >
              <Crosshair
                className={`w-4 h-4 shrink-0 ${
                  hasLockedTarget ? 'text-amber-300 animate-spin' : 'text-cyan-300'
                }`}
                style={hasLockedTarget ? { animationDuration: '5s' } : undefined}
              />
              <div className="text-left leading-tight">
                <div className="text-[9px] font-mono-tabular uppercase font-extrabold">
                  {hasLockedTarget ? 'Fijado' : 'Apuntar'}
                </div>
                <div className="text-[9px] font-mono-tabular opacity-85 truncate max-w-[66px]">
                  {lockedTargetInfo ? lockedTargetInfo.label : 'Auto'}
                </div>
              </div>
            </button>
          )}

          {/* Bloque Derecho: Arco ergonómico de habilidades + Joystick de Apuntado y Disparo */}
          <div
            className="pointer-events-none fixed flex items-end gap-2.5"
            style={{
              left: `${aimClusterLayout.xPct}%`,
              top: `${aimClusterLayout.yPct}%`,
              opacity: aimClusterLayout.opacity,
              transform: `translate(-50%, -50%) scale(${aimClusterLayout.scale})`,
            }}
          >
            {/* Columna táctica izquierda del pulgar derecho: DASH + LÁSER */}
            <div className="pointer-events-auto flex flex-col gap-2 pb-1">
              <button
                type="button"
                data-touch-combat-control="true"
                data-testid="mobile-pvp-dash-btn"
                onPointerDown={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  onTriggerAction('DASH');
                }}
                className={`${btnSize} rounded-full border-2 flex flex-col items-center justify-center active:scale-95 touch-none transition-all ${
                  dashReady
                    ? 'border-cyan-300/90 bg-cyan-950/85 text-cyan-100 shadow-[0_0_14px_rgba(34,211,238,0.4)]'
                    : 'border-slate-500/55 bg-slate-950/80 text-slate-400'
                }`}
                aria-label="Impulso Dash"
              >
                <Zap className="w-4 h-4" />
                <span className="text-[8px] font-mono-tabular font-bold uppercase leading-none mt-0.5">
                  {dashReady ? 'Dash' : `${dashSec}s`}
                </span>
              </button>

              <button
                type="button"
                data-touch-combat-control="true"
                data-testid="mobile-pvp-laser-btn"
                onPointerDown={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  onTriggerAction('LASER');
                }}
                className={`${btnSize} rounded-full border-2 flex flex-col items-center justify-center active:scale-95 touch-none transition-all ${
                  laserReady
                    ? 'border-emerald-300/90 bg-emerald-950/85 text-emerald-100 shadow-[0_0_14px_rgba(52,211,153,0.4)]'
                    : 'border-slate-500/55 bg-slate-950/80 text-slate-400'
                }`}
                aria-label="Láser y Parry"
              >
                <Flame className="w-4 h-4" />
                <span className="text-[8px] font-mono-tabular font-bold uppercase leading-none mt-0.5">
                  {laserReady ? 'Láser' : `${laserSec}s`}
                </span>
              </button>
            </div>

            {/* Columna derecha: HABILIDAD encima del joystick de Apuntado/Disparo */}
            <div className="pointer-events-auto flex flex-col items-center gap-2">
              <button
                type="button"
                data-touch-combat-control="true"
                data-testid="mobile-pvp-ability-btn"
                onPointerDown={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  onTriggerAction('ABILITY');
                }}
                className={`min-h-[44px] px-3 py-1.5 rounded-full border-2 flex items-center gap-1.5 active:scale-95 touch-none transition-all ${
                  abilityActive
                    ? 'border-amber-300 bg-amber-900/90 text-amber-50 shadow-[0_0_16px_rgba(251,191,36,0.5)]'
                    : abilityReady
                      ? 'border-violet-300/90 bg-violet-950/85 text-violet-100 shadow-[0_0_14px_rgba(167,139,250,0.4)]'
                      : 'border-slate-500/55 bg-slate-950/80 text-slate-400'
                }`}
                aria-label={`Habilidad especial: ${abilitySpec.name}`}
              >
                {localPlayer.abilityKind === 'ENERGY_SHIELD' ? (
                  <Shield className="w-4 h-4 shrink-0" />
                ) : (
                  <Sparkles className="w-4 h-4 shrink-0" />
                )}
                <span className="text-[9px] font-mono-tabular font-extrabold uppercase whitespace-nowrap">
                  {abilityActive
                    ? `${abilityTimerSec}s`
                    : abilityReady
                      ? abilitySpec.shortLabel
                      : `${abilityTimerSec}s`}
                </span>
              </button>

              <div className="flex flex-col items-center gap-1">
                <div
                  ref={aimZoneRef}
                  data-touch-combat-control="true"
                  onPointerDown={handleAimPointerDown}
                  onPointerMove={handleAimPointerMove}
                  onPointerUp={handleAimPointerUp}
                  onPointerCancel={handleAimPointerUp}
                  onLostPointerCapture={handleAimPointerUp}
                  className={`relative ${stickSizeClass} rounded-full border-2 flex items-center justify-center touch-none transition-colors ${
                    aimActive
                      ? 'border-rose-300/95 bg-rose-950/75 shadow-[0_0_20px_rgba(244,63,94,0.36)]'
                      : hasLockedTarget
                        ? 'border-amber-300/80 bg-amber-950/65 shadow-[0_0_16px_rgba(251,191,36,0.28)]'
                        : 'border-rose-400/55 bg-[#1a0810]/80'
                  }`}
                  aria-label="Joystick táctil de apuntado y disparo PVP"
                >
                  <Crosshair className="w-5 h-5 text-rose-200/60 pointer-events-none" />
                  <div
                    ref={aimKnobRef}
                    className={`absolute ${knobSizeClass} rounded-full border-2 border-rose-200/95 bg-gradient-to-br from-rose-500/90 to-amber-500/90 shadow-[0_0_12px_rgba(244,63,94,0.5)] pointer-events-none flex items-center justify-center will-change-transform`}
                    style={{
                      transform: 'translate3d(0px, 0px, 0)',
                    }}
                  >
                    <div className="w-2 h-2 rounded-full bg-white/95" />
                  </div>
                </div>
                <span className="text-[9px] font-mono-tabular uppercase tracking-widest text-rose-200/85 bg-[#12070c]/80 px-1.5 py-0.5 rounded">
                  {hasLockedTarget ? 'Tocar: Disparar' : 'Apuntar / Fuego'}
                </span>
              </div>
            </div>
          </div>
        </div>
      );
    }
  );

MobilePvpTouchControls.displayName = 'MobilePvpTouchControls';
