import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Shield, Swords } from 'lucide-react';
import { useHudLayout } from '../game/systems/HudLayoutStore';
import type { MedievalGladiatorSnapshot } from '../network/MedievalPvpClientService';

export interface MobileMedievalTouchControlsProps {
  visible: boolean;
  localGladiator: MedievalGladiatorSnapshot | null;
  isShortLandscape?: boolean;
  isVeryNarrow?: boolean;
  onMoveChange: (x: number, y: number) => void;
  onAimChange: (x: number, y: number, attacking: boolean) => void;
  onQuickAttack: () => void;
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
 *  - Botón dedicado de ESCUDO (mantener pulsado para bloquear frontalmente).
 *  - Pad/Joystick derecho de apuntado y ataque cuerpo a cuerpo (tocar o arrastrar para golpear).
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
      const stickMaxRadiusPx = compact ? 32 : 38;
      const stickSizeClass = compact
        ? 'w-[92px] h-[92px]'
        : 'w-[110px] h-[110px]';
      const knobSizeClass = compact
        ? 'w-[38px] h-[38px]'
        : 'w-[44px] h-[44px]';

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
          onQuickAttack();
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

      return (
        <div
          className="pointer-events-none fixed inset-0 z-30 select-none"
          data-testid="mobile-medieval-touch-controls"
          style={{
            paddingLeft: 'max(0.65rem, env(safe-area-inset-left))',
            paddingRight: 'max(0.65rem, env(safe-area-inset-right))',
            paddingBottom: 'max(0.65rem, env(safe-area-inset-bottom))',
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

          {/* Bloque Derecho: Escudo (Defender) + Joystick de Apuntado y Ataque */}
          <div
            className="pointer-events-none fixed flex items-end gap-2.5"
            style={{
              left: `${aimClusterLayout.xPct}%`,
              top: `${aimClusterLayout.yPct}%`,
              opacity: aimClusterLayout.opacity,
              transform: `translate(-50%, -50%) scale(${aimClusterLayout.scale})`,
            }}
          >
            {/* Botón ESCUDO / DEFENDER (mantener pulsado) */}
            <div className="pointer-events-auto flex flex-col items-center gap-1 pb-1">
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
                  compact ? 'w-[60px] h-[60px]' : 'w-[68px] h-[68px]'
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

            {/* Joystick/Botón derecho: Apuntar y Atacar */}
            <div className="pointer-events-auto flex flex-col items-center gap-1">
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
      );
    }
  );

MobileMedievalTouchControls.displayName = 'MobileMedievalTouchControls';
