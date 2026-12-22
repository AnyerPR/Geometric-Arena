import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Flame, Lock, Shield, Sparkles, Swords, Wind } from 'lucide-react';
import {
  MEDIEVAL_HEAVY_ATTACK_UNLOCK_LEVEL,
  MEDIEVAL_SPECIAL_SKILL_UNLOCK_LEVEL,
  type MedievalAttackKind,
} from '../../shared/config/MedievalArenaConfig';
import { useHudLayout } from '../game/systems/HudLayoutStore';
import type { MedievalGladiatorSnapshot } from '../network/MedievalPvpClientService';

export interface MobileMedievalTouchControlsProps {
  visible: boolean;
  localGladiator: MedievalGladiatorSnapshot | null;
  isShortLandscape?: boolean;
  isVeryNarrow?: boolean;
  onMoveChange: (x: number, y: number) => void;
  onAimChange: (x: number, y: number, attacking: boolean) => void;
  onQuickAttack: (kind?: MedievalAttackKind) => void;
  onDodge?: () => void;
  onBlockChange: (blocking: boolean) => void;
}

interface StickOffset {
  x: number;
  y: number;
}

const STICK_DEADZONE = 0.14;

/**
 * Controles táctiles ergonómicos para Arena Medieval en móviles y tablets:
 *  - Joystick izquierdo de movimiento.
 *  - Clúster derecho compacto y ergonómico con:
 *      • Botón de Esquiva (Dodge)
 *      • Botón de Ataque Fuerte (Nv.5, muestra bloqueo o disponibilidad)
 *      • Botón de Habilidad Especial (Nv.12, muestra bloqueo o cuenta regresiva)
 *      • Botón dedicado de Escudo (mantener pulsado)
 *      • Joystick/Pad de Apuntado y Ataque Normal
 * Compatible con el editor de HUD personalizable (`useHudLayout('MOBILE')`).
 */
export const MobileMedievalTouchControls: React.FC<MobileMedievalTouchControlsProps> =
  React.memo(
    ({
      visible,
      localGladiator,
      isShortLandscape = false,
      isVeryNarrow = false,
      onMoveChange,
      onAimChange,
      onQuickAttack,
      onDodge,
      onBlockChange,
    }) => {
      const moveZoneRef = useRef<HTMLDivElement | null>(null);
      const aimZoneRef = useRef<HTMLDivElement | null>(null);
      const movePointerIdRef = useRef<number | null>(null);
      const aimPointerIdRef = useRef<number | null>(null);
      const blockPointerIdRef = useRef<number | null>(null);

      const [moveKnob, setMoveKnob] = useState<StickOffset>({ x: 0, y: 0 });
      const [aimKnob, setAimKnob] = useState<StickOffset>({ x: 0, y: 0 });
      const [moveActive, setMoveActive] = useState(false);
      const [aimActive, setAimActive] = useState(false);
      const [blockActive, setBlockActive] = useState(false);

      const hudLayout = useHudLayout('MOBILE');
      const moveStickLayout = hudLayout.elements.moveStick;
      const aimClusterLayout = hudLayout.elements.aimCluster;

      const compact = isShortLandscape || isVeryNarrow;
      const stickMaxRadiusPx = compact ? 30 : 36;
      const stickSizeClass = compact
        ? 'w-[86px] h-[86px]'
        : 'w-[104px] h-[104px]';
      const knobSizeClass = compact
        ? 'w-[34px] h-[34px]'
        : 'w-[42px] h-[42px]';
      const actionBtnClass = compact
        ? 'w-[48px] h-[48px]'
        : 'w-[56px] h-[56px]';

      const resetAll = useCallback(() => {
        movePointerIdRef.current = null;
        aimPointerIdRef.current = null;
        blockPointerIdRef.current = null;
        setMoveActive(false);
        setAimActive(false);
        setBlockActive(false);
        setMoveKnob({ x: 0, y: 0 });
        setAimKnob({ x: 0, y: 0 });
        onMoveChange(0, 0);
        onAimChange(0, 0, false);
        onBlockChange(false);
      }, [onAimChange, onBlockChange, onMoveChange]);

      useEffect(() => {
        if (!visible) {
          resetAll();
        }
      }, [visible, resetAll]);

      useEffect(() => {
        if (typeof window === 'undefined' || typeof document === 'undefined') {
          return () => resetAll();
        }
        const onBlur = () => resetAll();
        const onVis = () => {
          if (document.hidden) resetAll();
        };
        window.addEventListener('blur', onBlur);
        window.addEventListener('pagehide', onBlur);
        document.addEventListener('visibilitychange', onVis);
        return () => {
          window.removeEventListener('blur', onBlur);
          window.removeEventListener('pagehide', onBlur);
          document.removeEventListener('visibilitychange', onVis);
          resetAll();
        };
      }, [resetAll]);

      const computeStickVector = useCallback(
        (
          element: HTMLDivElement | null,
          clientX: number,
          clientY: number
        ): {
          normX: number;
          normY: number;
          knobX: number;
          knobY: number;
          mag: number;
        } => {
          if (!element) {
            return { normX: 0, normY: 0, knobX: 0, knobY: 0, mag: 0 };
          }
          const rect = element.getBoundingClientRect();
          const cx = rect.left + rect.width / 2;
          const cy = rect.top + rect.height / 2;
          const dx = clientX - cx;
          const dy = clientY - cy;
          const dist = Math.hypot(dx, dy);
          const clamped = Math.min(dist, stickMaxRadiusPx);
          const angle = Math.atan2(dy, dx);
          const knobX = dist > 0 ? Math.cos(angle) * clamped : 0;
          const knobY = dist > 0 ? Math.sin(angle) * clamped : 0;
          const mag = clamped / stickMaxRadiusPx;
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

      const handleMoveDown = useCallback(
        (e: React.PointerEvent<HTMLDivElement>) => {
          e.preventDefault();
          e.stopPropagation();
          if (movePointerIdRef.current !== null) return;
          movePointerIdRef.current = e.pointerId;
          try {
            e.currentTarget.setPointerCapture(e.pointerId);
          } catch {
            // Ignorar
          }
          setMoveActive(true);
          const v = computeStickVector(moveZoneRef.current, e.clientX, e.clientY);
          setMoveKnob({ x: v.knobX, y: v.knobY });
          onMoveChange(v.normX, v.normY);
        },
        [computeStickVector, onMoveChange]
      );

      const handleMoveMove = useCallback(
        (e: React.PointerEvent<HTMLDivElement>) => {
          if (movePointerIdRef.current !== e.pointerId) return;
          e.preventDefault();
          const v = computeStickVector(moveZoneRef.current, e.clientX, e.clientY);
          setMoveKnob({ x: v.knobX, y: v.knobY });
          onMoveChange(v.normX, v.normY);
        },
        [computeStickVector, onMoveChange]
      );

      const handleMoveUp = useCallback(
        (e: React.PointerEvent<HTMLDivElement>) => {
          if (movePointerIdRef.current !== e.pointerId) return;
          e.preventDefault();
          movePointerIdRef.current = null;
          setMoveActive(false);
          setMoveKnob({ x: 0, y: 0 });
          onMoveChange(0, 0);
        },
        [onMoveChange]
      );

      const handleAimDown = useCallback(
        (e: React.PointerEvent<HTMLDivElement>) => {
          e.preventDefault();
          e.stopPropagation();
          if (aimPointerIdRef.current !== null) return;
          aimPointerIdRef.current = e.pointerId;
          try {
            e.currentTarget.setPointerCapture(e.pointerId);
          } catch {
            // Ignorar
          }
          setAimActive(true);
          const v = computeStickVector(aimZoneRef.current, e.clientX, e.clientY);
          setAimKnob({ x: v.knobX, y: v.knobY });
          onAimChange(v.normX, v.normY, true);
          onQuickAttack('NORMAL');
        },
        [computeStickVector, onAimChange, onQuickAttack]
      );

      const handleAimMove = useCallback(
        (e: React.PointerEvent<HTMLDivElement>) => {
          if (aimPointerIdRef.current !== e.pointerId) return;
          e.preventDefault();
          const v = computeStickVector(aimZoneRef.current, e.clientX, e.clientY);
          setAimKnob({ x: v.knobX, y: v.knobY });
          onAimChange(v.normX, v.normY, true);
        },
        [computeStickVector, onAimChange]
      );

      const handleAimUp = useCallback(
        (e: React.PointerEvent<HTMLDivElement>) => {
          if (aimPointerIdRef.current !== e.pointerId) return;
          e.preventDefault();
          aimPointerIdRef.current = null;
          setAimActive(false);
          setAimKnob({ x: 0, y: 0 });
          onAimChange(0, 0, false);
        },
        [onAimChange]
      );

      const handleBlockDown = useCallback(
        (e: React.PointerEvent<HTMLButtonElement>) => {
          e.preventDefault();
          e.stopPropagation();
          if (blockPointerIdRef.current !== null) return;
          blockPointerIdRef.current = e.pointerId;
          try {
            e.currentTarget.setPointerCapture(e.pointerId);
          } catch {
            // Ignorar
          }
          setBlockActive(true);
          onBlockChange(true);
        },
        [onBlockChange]
      );

      const handleBlockUp = useCallback(
        (e: React.PointerEvent<HTMLButtonElement>) => {
          if (blockPointerIdRef.current !== e.pointerId) return;
          e.preventDefault();
          blockPointerIdRef.current = null;
          setBlockActive(false);
          onBlockChange(false);
        },
        [onBlockChange]
      );

      if (!visible || !localGladiator) return null;

      const guardPct = Math.round(
        (localGladiator.guardStamina / Math.max(1, localGladiator.maxGuardStamina)) *
          100
      );
      const guardBroken = localGladiator.guardBrokenRemainingMs > 0;
      const heavyUnlocked = localGladiator.unlockedHeavyAttack;
      const specialUnlocked = localGladiator.unlockedSpecialSkill;
      const specialCdSec = Math.ceil(
        localGladiator.specialCooldownRemainingMs / 1000
      );
      const dodgeCdSec = Math.ceil(localGladiator.dodgeCooldownRemainingMs / 1000);
      const heavyReady =
        heavyUnlocked &&
        localGladiator.attackCooldownRemainingMs <= 0 &&
        localGladiator.guardStamina >= 14;
      const specialReady =
        specialUnlocked &&
        localGladiator.specialCooldownRemainingMs <= 0 &&
        localGladiator.guardStamina >= 20;
      const dodgeReady =
        localGladiator.dodgeCooldownRemainingMs <= 0 &&
        localGladiator.guardStamina >= 18;

      return (
        <div
          className="pointer-events-none fixed inset-0 z-30 select-none"
          data-testid="mobile-medieval-touch-controls"
          style={{
            paddingLeft: 'max(0.5rem, env(safe-area-inset-left))',
            paddingRight: 'max(0.5rem, env(safe-area-inset-right))',
            paddingBottom: 'max(0.5rem, env(safe-area-inset-bottom))',
          }}
        >
          {/* Joystick Izquierdo: Movimiento del Gladiador */}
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
              onPointerDown={handleMoveDown}
              onPointerMove={handleMoveMove}
              onPointerUp={handleMoveUp}
              onPointerCancel={handleMoveUp}
              onLostPointerCapture={handleMoveUp}
              className={`relative ${stickSizeClass} rounded-full border-2 flex items-center justify-center touch-none backdrop-blur-sm transition-colors ${
                moveActive
                  ? 'border-amber-300/95 bg-amber-950/60 shadow-[0_0_24px_rgba(245,158,11,0.4)]'
                  : 'border-amber-500/45 bg-[#1b120a]/70'
              }`}
              aria-label="Joystick táctil de movimiento del gladiador"
            >
              <div className="w-[54%] h-[54%] rounded-full border border-amber-400/25 pointer-events-none" />
              <div
                className={`absolute ${knobSizeClass} rounded-full border-2 border-amber-200/90 bg-gradient-to-br from-amber-500/85 to-stone-700/90 shadow-[0_0_14px_rgba(245,158,11,0.5)] pointer-events-none`}
                style={{
                  transform: `translate3d(${moveKnob.x}px, ${moveKnob.y}px, 0)`,
                }}
              />
            </div>
            <span className="text-[9px] font-mono-tabular uppercase tracking-widest text-amber-200/85 bg-[#170f08]/80 px-1.5 py-0.5 rounded">
              Mover
            </span>
          </div>

          {/* Bloque Derecho: Esquiva + Fuerte + Especial + Escudo + Ataque Normal */}
          <div
            className="pointer-events-none fixed flex flex-col items-end gap-1.5"
            style={{
              left: `${aimClusterLayout.xPct}%`,
              top: `${aimClusterLayout.yPct}%`,
              opacity: aimClusterLayout.opacity,
              transform: `translate(-50%, -50%) scale(${aimClusterLayout.scale})`,
            }}
          >
            {/* Fila superior compacta: Esquiva, Ataque Fuerte, Habilidad Especial */}
            <div className="pointer-events-auto flex items-center gap-1.5">
              {/* Esquiva (Dodge) */}
              <button
                type="button"
                data-touch-combat-control="true"
                data-testid="mobile-medieval-dodge-btn"
                onPointerDown={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  onDodge?.();
                }}
                className={`${actionBtnClass} rounded-full border-2 flex flex-col items-center justify-center touch-none transition-all active:scale-90 ${
                  dodgeReady
                    ? 'border-sky-400/85 bg-sky-950/85 text-sky-100 shadow-[0_0_12px_rgba(56,189,248,0.35)]'
                    : 'border-stone-600/70 bg-stone-950/80 text-stone-400'
                }`}
                aria-label="Esquivar"
              >
                <Wind className="w-4 h-4" />
                <span className="text-[8px] font-mono-tabular font-extrabold uppercase leading-none mt-0.5">
                  {dodgeCdSec > 0 ? `${dodgeCdSec}s` : 'Esq'}
                </span>
              </button>

              {/* Ataque Fuerte (Nv.5) */}
              <button
                type="button"
                data-touch-combat-control="true"
                data-testid="mobile-medieval-heavy-btn"
                onPointerDown={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  if (heavyUnlocked) {
                    onQuickAttack('HEAVY');
                  }
                }}
                className={`${actionBtnClass} rounded-full border-2 flex flex-col items-center justify-center touch-none transition-all active:scale-90 ${
                  !heavyUnlocked
                    ? 'border-stone-700/70 bg-stone-950/80 text-stone-500'
                    : heavyReady
                      ? 'border-orange-400 bg-orange-950/85 text-orange-100 shadow-[0_0_14px_rgba(249,115,22,0.45)]'
                      : 'border-orange-700/60 bg-orange-950/55 text-orange-300/70'
                }`}
                aria-label="Ataque fuerte"
              >
                {heavyUnlocked ? (
                  <Flame className="w-4 h-4" />
                ) : (
                  <Lock className="w-3.5 h-3.5" />
                )}
                <span className="text-[8px] font-mono-tabular font-extrabold uppercase leading-none mt-0.5">
                  {heavyUnlocked
                    ? 'Fuerte'
                    : `Nv.${MEDIEVAL_HEAVY_ATTACK_UNLOCK_LEVEL}`}
                </span>
              </button>

              {/* Habilidad Especial (Nv.12) */}
              <button
                type="button"
                data-touch-combat-control="true"
                data-testid="mobile-medieval-special-btn"
                onPointerDown={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  if (specialUnlocked) {
                    onQuickAttack('SPECIAL');
                  }
                }}
                className={`${actionBtnClass} rounded-full border-2 flex flex-col items-center justify-center touch-none transition-all active:scale-90 ${
                  !specialUnlocked
                    ? 'border-stone-700/70 bg-stone-950/80 text-stone-500'
                    : specialReady
                      ? 'border-fuchsia-400 bg-fuchsia-950/85 text-fuchsia-100 shadow-[0_0_16px_rgba(217,70,239,0.5)]'
                      : 'border-fuchsia-800/70 bg-fuchsia-950/55 text-fuchsia-300/75'
                }`}
                aria-label="Habilidad especial"
              >
                {specialUnlocked ? (
                  <Sparkles className="w-4 h-4" />
                ) : (
                  <Lock className="w-3.5 h-3.5" />
                )}
                <span className="text-[8px] font-mono-tabular font-extrabold uppercase leading-none mt-0.5">
                  {!specialUnlocked
                    ? `Nv.${MEDIEVAL_SPECIAL_SKILL_UNLOCK_LEVEL}`
                    : specialCdSec > 0
                      ? `${specialCdSec}s`
                      : 'Esp.'}
                </span>
              </button>
            </div>

            {/* Fila inferior: Escudo + Joystick de Apuntado/Ataque Normal */}
            <div className="pointer-events-none flex items-end gap-2">
              <div className="pointer-events-auto flex flex-col items-center gap-0.5 pb-1">
                <button
                  type="button"
                  data-touch-combat-control="true"
                  data-testid="mobile-medieval-block-btn"
                  onPointerDown={handleBlockDown}
                  onPointerMove={(e) => e.preventDefault()}
                  onPointerUp={handleBlockUp}
                  onPointerCancel={handleBlockUp}
                  onLostPointerCapture={handleBlockUp}
                  className={`${
                    compact ? 'w-[56px] h-[56px]' : 'w-[64px] h-[64px]'
                  } rounded-full border-2 flex flex-col items-center justify-center touch-none transition-all ${
                    guardBroken
                      ? 'border-rose-500/75 bg-rose-950/85 text-rose-300'
                      : blockActive || localGladiator.blocking
                        ? 'border-yellow-300 bg-amber-800/90 text-yellow-50 scale-95 shadow-[0_0_20px_rgba(251,191,36,0.55)]'
                        : 'border-amber-400/70 bg-[#22160c]/88 text-amber-200'
                  }`}
                  aria-label="Mantener para defender con escudo"
                >
                  <Shield className="w-5 h-5" />
                  <span className="text-[9px] font-mono-tabular font-extrabold uppercase mt-0.5 leading-none">
                    {guardBroken ? 'Roto' : `${guardPct}%`}
                  </span>
                </button>
                <span className="text-[9px] font-mono-tabular uppercase tracking-widest text-amber-200/85 bg-[#170f08]/80 px-1.5 py-0.5 rounded">
                  Escudo
                </span>
              </div>

              <div className="pointer-events-auto flex flex-col items-center gap-0.5">
                <div
                  ref={aimZoneRef}
                  data-touch-combat-control="true"
                  data-testid="mobile-medieval-attack-stick"
                  onPointerDown={handleAimDown}
                  onPointerMove={handleAimMove}
                  onPointerUp={handleAimUp}
                  onPointerCancel={handleAimUp}
                  onLostPointerCapture={handleAimUp}
                  className={`relative ${stickSizeClass} rounded-full border-2 flex items-center justify-center touch-none backdrop-blur-sm transition-colors ${
                    aimActive
                      ? 'border-rose-300/95 bg-rose-950/60 shadow-[0_0_24px_rgba(244,63,94,0.45)]'
                      : 'border-rose-500/55 bg-[#220c0a]/72'
                  }`}
                  aria-label="Joystick táctil de apuntado y ataque cuerpo a cuerpo"
                >
                  <Swords className="w-6 h-6 text-rose-200/70 pointer-events-none" />
                  <div
                    className={`absolute ${knobSizeClass} rounded-full border-2 border-rose-200/95 bg-gradient-to-br from-rose-600/90 to-amber-600/90 shadow-[0_0_16px_rgba(244,63,94,0.55)] pointer-events-none flex items-center justify-center`}
                    style={{
                      transform: `translate3d(${aimKnob.x}px, ${aimKnob.y}px, 0)`,
                    }}
                  >
                    <Swords className="w-4 h-4 text-white/95" />
                  </div>
                </div>
                <span className="text-[9px] font-mono-tabular uppercase tracking-widest text-rose-200/85 bg-[#190908]/85 px-1.5 py-0.5 rounded">
                  Atacar
                </span>
              </div>
            </div>
          </div>
        </div>
      );
    }
  );

MobileMedievalTouchControls.displayName = 'MobileMedievalTouchControls';
