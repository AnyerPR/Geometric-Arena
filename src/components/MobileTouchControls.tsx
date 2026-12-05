import React, { useEffect, useRef, useState } from 'react';
import {
  Archive,
  Cpu,
  Crosshair,
  Flame,
  Lock,
  Shield,
  Sparkles,
  Wrench,
  Zap,
} from 'lucide-react';
import {
  AuxiliarySlotTelemetryState,
  PlayerAbilityState,
  PlayerParryState,
  SafeZoneStationKind,
} from '../game/types/GameTypes';
import { TouchOneShotAction } from '../game/systems/InputController';

interface MobileTouchControlsProps {
  readonly visible: boolean;
  readonly parry: PlayerParryState;
  readonly ability: PlayerAbilityState;
  readonly slot1State: AuxiliarySlotTelemetryState;
  readonly slot2State: AuxiliarySlotTelemetryState;
  readonly isSlot2Unlocked: boolean;
  readonly nearbyStation: SafeZoneStationKind | null;
  readonly nearbyStationName: string | null;
  readonly onMoveChange: (x: number, y: number) => void;
  readonly onAimChange: (x: number, y: number, isFiring: boolean) => void;
  readonly onTriggerAction: (action: TouchOneShotAction) => void;
  readonly onOpenNearbyStation: () => void;
}

const STICK_MAX_OFFSET_PX = 38;
const AIM_AUTOFIRE_THRESHOLD = 0.36;

function formatShortSec(ms: number): string {
  if (ms <= 0) return '';
  return ms >= 1000 ? `${(ms / 1000).toFixed(1)}` : `${Math.ceil(ms / 100) / 10}`;
}

export const MobileTouchControls: React.FC<MobileTouchControlsProps> = ({
  visible,
  parry,
  ability,
  slot1State,
  slot2State,
  isSlot2Unlocked,
  nearbyStation,
  nearbyStationName,
  onMoveChange,
  onAimChange,
  onTriggerAction,
  onOpenNearbyStation,
}) => {
  const movePointerIdRef = useRef<number | null>(null);
  const moveCenterRef = useRef<{ x: number; y: number }>({ x: 0, y: 0 });
  const [moveKnob, setMoveKnob] = useState<{ x: number; y: number; active: boolean }>({
    x: 0,
    y: 0,
    active: false,
  });

  const aimPointerIdRef = useRef<number | null>(null);
  const aimCenterRef = useRef<{ x: number; y: number }>({ x: 0, y: 0 });
  const [aimKnob, setAimKnob] = useState<{
    x: number;
    y: number;
    active: boolean;
    firing: boolean;
  }>({
    x: 0,
    y: 0,
    active: false,
    firing: false,
  });

  // Limpiar sticks si se ocultan los controles (por ejemplo al abrir un modal o morir)
  useEffect(() => {
    if (!visible) {
      movePointerIdRef.current = null;
      aimPointerIdRef.current = null;
      setMoveKnob({ x: 0, y: 0, active: false });
      setAimKnob({ x: 0, y: 0, active: false, firing: false });
      onMoveChange(0, 0);
      onAimChange(0, 0, false);
    }
  }, [visible, onMoveChange, onAimChange]);

  if (!visible) {
    return null;
  }

  const updateMoveFromClient = (clientX: number, clientY: number) => {
    const dx = clientX - moveCenterRef.current.x;
    const dy = clientY - moveCenterRef.current.y;
    const dist = Math.hypot(dx, dy);
    const clampedDist = Math.min(STICK_MAX_OFFSET_PX, dist);
    const angle = Math.atan2(dy, dx);
    const kx = dist > 0.001 ? Math.cos(angle) * clampedDist : 0;
    const ky = dist > 0.001 ? Math.sin(angle) * clampedDist : 0;

    setMoveKnob({ x: kx, y: ky, active: true });
    onMoveChange(kx / STICK_MAX_OFFSET_PX, ky / STICK_MAX_OFFSET_PX);
  };

  const handleMovePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (movePointerIdRef.current !== null) return;
    e.stopPropagation();
    const rect = e.currentTarget.getBoundingClientRect();
    moveCenterRef.current = {
      x: rect.left + rect.width / 2,
      y: rect.top + rect.height / 2,
    };
    movePointerIdRef.current = e.pointerId;
    e.currentTarget.setPointerCapture(e.pointerId);
    updateMoveFromClient(e.clientX, e.clientY);
  };

  const handleMovePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (movePointerIdRef.current !== e.pointerId) return;
    e.stopPropagation();
    updateMoveFromClient(e.clientX, e.clientY);
  };

  const handleMovePointerEnd = (e: React.PointerEvent<HTMLDivElement>) => {
    if (movePointerIdRef.current !== e.pointerId) return;
    e.stopPropagation();
    movePointerIdRef.current = null;
    setMoveKnob({ x: 0, y: 0, active: false });
    onMoveChange(0, 0);
  };

  const updateAimFromClient = (clientX: number, clientY: number) => {
    const dx = clientX - aimCenterRef.current.x;
    const dy = clientY - aimCenterRef.current.y;
    const dist = Math.hypot(dx, dy);
    const clampedDist = Math.min(STICK_MAX_OFFSET_PX, dist);
    const angle = Math.atan2(dy, dx);
    const kx = dist > 0.001 ? Math.cos(angle) * clampedDist : 0;
    const ky = dist > 0.001 ? Math.sin(angle) * clampedDist : 0;
    const normX = kx / STICK_MAX_OFFSET_PX;
    const normY = ky / STICK_MAX_OFFSET_PX;
    const normMag = Math.hypot(normX, normY);
    // Tocar/mantener el stick derecho dispara al empujarlo >36% o al mantener pulsado el centro
    const firing = normMag >= AIM_AUTOFIRE_THRESHOLD || normMag < 0.22;

    setAimKnob({ x: kx, y: ky, active: true, firing });
    onAimChange(normX, normY, firing);
  };

  const handleAimPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (aimPointerIdRef.current !== null) return;
    e.stopPropagation();
    const rect = e.currentTarget.getBoundingClientRect();
    aimCenterRef.current = {
      x: rect.left + rect.width / 2,
      y: rect.top + rect.height / 2,
    };
    aimPointerIdRef.current = e.pointerId;
    e.currentTarget.setPointerCapture(e.pointerId);
    updateAimFromClient(e.clientX, e.clientY);
  };

  const handleAimPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (aimPointerIdRef.current !== e.pointerId) return;
    e.stopPropagation();
    updateAimFromClient(e.clientX, e.clientY);
  };

  const handleAimPointerEnd = (e: React.PointerEvent<HTMLDivElement>) => {
    if (aimPointerIdRef.current !== e.pointerId) return;
    e.stopPropagation();
    aimPointerIdRef.current = null;
    setAimKnob({ x: 0, y: 0, active: false, firing: false });
    onAimChange(0, 0, false);
  };

  const isParryReady = parry.status === 'READY';
  const isParryWindow = parry.status === 'WINDOW_ACTIVE';
  const isAbilityReady = ability.status === 'READY';
  const isAbilityActive = ability.status === 'ACTIVE';
  const isAbilityLocked = ability.status === 'LOCKED';

  const isSlot1Ready = slot1State.status === 'READY';
  const isSlot1Active = slot1State.status === 'ACTIVE';
  const isSlot1Empty = slot1State.status === 'EMPTY';

  const isSlot2Ready = slot2State.status === 'READY';
  const isSlot2Active = slot2State.status === 'ACTIVE';
  const isSlot2Empty = slot2State.status === 'EMPTY';

  const renderAbilityIcon = () => {
    switch (ability.kind) {
      case 'KINETIC_OVERDRIVE':
        return <Zap className="w-4 h-4" />;
      case 'DEVASTATOR_CANNON':
        return <Flame className="w-4 h-4" />;
      case 'ENERGY_SHIELD':
        return <Shield className="w-4 h-4" />;
      default:
        return <Lock className="w-4 h-4" />;
    }
  };

  return (
    <div
      aria-label="Controles táctiles de movimiento, apuntado y habilidades"
      className="pointer-events-none fixed inset-0 z-15 select-none"
    >
      {/* Botón contextual de Estación cercana (solo aparece al estar cerca de una estación en Zona Segura) */}
      {nearbyStation && (
        <button
          type="button"
          onPointerDown={(e) => {
            e.stopPropagation();
            onOpenNearbyStation();
          }}
          className={`pointer-events-auto fixed bottom-[max(9.25rem,calc(env(safe-area-inset-bottom)+8.25rem))] left-[max(1rem,env(safe-area-inset-left))] min-h-[44px] px-3.5 py-2 rounded-full backdrop-blur-md border shadow-xl flex items-center gap-2 text-xs font-semibold active:scale-95 transition-transform cursor-pointer ${
            nearbyStation === 'REPAIR_STATION'
              ? 'bg-emerald-950/85 border-emerald-400/80 text-emerald-200'
              : nearbyStation === 'INVENTORY_STATION'
                ? 'bg-amber-950/85 border-amber-400/80 text-amber-200'
                : 'bg-violet-950/85 border-violet-400/80 text-violet-200'
          }`}
        >
          {nearbyStation === 'REPAIR_STATION' ? (
            <Wrench className="w-4 h-4 shrink-0" />
          ) : nearbyStation === 'INVENTORY_STATION' ? (
            <Archive className="w-4 h-4 shrink-0" />
          ) : (
            <Cpu className="w-4 h-4 shrink-0" />
          )}
          <span className="whitespace-nowrap">
            {nearbyStationName ?? 'Estación'}
          </span>
        </button>
      )}

      {/* Joystick Izquierdo: Movimiento 360° */}
      <div
        onPointerDown={handleMovePointerDown}
        onPointerMove={handleMovePointerMove}
        onPointerUp={handleMovePointerEnd}
        onPointerCancel={handleMovePointerEnd}
        className={`pointer-events-auto fixed bottom-[max(1rem,env(safe-area-inset-bottom))] left-[max(1rem,env(safe-area-inset-left))] w-[116px] h-[116px] rounded-full backdrop-blur-[2px] border flex items-center justify-center transition-colors ${
          moveKnob.active
            ? 'bg-sky-950/40 border-sky-400/75'
            : 'bg-slate-950/30 border-slate-400/30'
        }`}
        style={{ touchAction: 'none' }}
      >
        {/* Guías direccionales sutiles */}
        <span className="w-1.5 h-1.5 rounded-full bg-sky-300/35 absolute top-2.5" />
        <span className="w-1.5 h-1.5 rounded-full bg-sky-300/35 absolute bottom-2.5" />
        <span className="w-1.5 h-1.5 rounded-full bg-sky-300/35 absolute left-2.5" />
        <span className="w-1.5 h-1.5 rounded-full bg-sky-300/35 absolute right-2.5" />

        {/* Palanca interior */}
        <div
          className={`w-11 h-11 rounded-full border flex items-center justify-center shadow-lg transition-colors ${
            moveKnob.active
              ? 'bg-sky-400/55 border-sky-200 text-white'
              : 'bg-slate-900/65 border-sky-400/45 text-sky-300/80'
          }`}
          style={{
            transform: `translate3d(${moveKnob.x}px, ${moveKnob.y}px, 0)`,
          }}
        >
          <span className="text-[10px] font-mono-tabular font-bold tracking-tight">
            MOV
          </span>
        </div>
      </div>

      {/* Grupo Derecho: Botones de Habilidades en Arco + Joystick de Apuntado y Disparo */}
      <div className="pointer-events-none fixed bottom-[max(1rem,env(safe-area-inset-bottom))] right-[max(1rem,env(safe-area-inset-right))] w-[198px] h-[186px]">
        {/* Botón Parry [E] (arriba-izquierda del stick derecho) */}
        <button
          type="button"
          onPointerDown={(e) => {
            e.stopPropagation();
            onTriggerAction('PARRY');
          }}
          className={`pointer-events-auto absolute right-[132px] bottom-[8px] w-12 h-12 rounded-full border backdrop-blur-sm flex flex-col items-center justify-center active:scale-95 transition-transform cursor-pointer ${
            isParryWindow
              ? 'bg-amber-400/85 border-yellow-200 text-slate-950 shadow-lg'
              : isParryReady
                ? 'bg-slate-950/75 border-cyan-400/80 text-cyan-200'
                : 'bg-slate-950/55 border-slate-700/70 text-slate-400'
          }`}
          style={{ touchAction: 'none' }}
          aria-label="Activar Parry"
        >
          <Sparkles className="w-4 h-4" />
          <span className="text-[9px] font-mono-tabular font-bold leading-none mt-0.5">
            {parry.status === 'COOLDOWN'
              ? formatShortSec(parry.cooldownRemainingMs)
              : 'PARRY'}
          </span>
        </button>

        {/* Botón Habilidad de Evolución [ESPACIO] */}
        <button
          type="button"
          disabled={isAbilityLocked}
          onPointerDown={(e) => {
            e.stopPropagation();
            onTriggerAction('ABILITY');
          }}
          className={`pointer-events-auto absolute right-[122px] bottom-[68px] w-12 h-12 rounded-full border backdrop-blur-sm flex flex-col items-center justify-center active:scale-95 transition-transform cursor-pointer disabled:opacity-45 ${
            isAbilityActive
              ? 'bg-sky-400/85 border-sky-100 text-slate-950 shadow-lg'
              : isAbilityReady
                ? 'bg-slate-950/75 border-sky-400/80 text-sky-200'
                : 'bg-slate-950/55 border-slate-700/70 text-slate-400'
          }`}
          style={{ touchAction: 'none' }}
          aria-label="Habilidad Especial"
        >
          {renderAbilityIcon()}
          <span className="text-[9px] font-mono-tabular font-bold leading-none mt-0.5">
            {isAbilityLocked
              ? 'Nv5'
              : ability.status === 'COOLDOWN'
                ? formatShortSec(ability.cooldownRemainingMs)
                : isAbilityActive
                  ? formatShortSec(ability.activeRemainingMs)
                  : 'HAB'}
          </span>
        </button>

        {/* Botón Ranura Auxiliar [1] */}
        <button
          type="button"
          disabled={isSlot1Empty}
          onPointerDown={(e) => {
            e.stopPropagation();
            onTriggerAction('SLOT_1');
          }}
          className={`pointer-events-auto absolute right-[72px] bottom-[122px] w-12 h-12 rounded-full border backdrop-blur-sm flex flex-col items-center justify-center active:scale-95 transition-transform cursor-pointer disabled:opacity-35 ${
            isSlot1Active
              ? 'bg-amber-400/85 border-amber-100 text-slate-950 shadow-lg'
              : isSlot1Ready
                ? 'bg-slate-950/75 border-amber-400/80 text-amber-200'
                : 'bg-slate-950/55 border-slate-700/70 text-slate-400'
          }`}
          style={{ touchAction: 'none' }}
          aria-label="Habilidad Ranura 1"
        >
          <span className="text-sm leading-none">{slot1State.iconSymbol}</span>
          <span className="text-[9px] font-mono-tabular font-bold leading-none mt-0.5">
            {slot1State.status === 'COOLDOWN'
              ? formatShortSec(slot1State.cooldownRemainingMs)
              : isSlot1Active
                ? formatShortSec(slot1State.activeRemainingMs)
                : '[1]'}
          </span>
        </button>

        {/* Botón Ranura Auxiliar [2] (solo visible al desbloquear evolución Nv.5) */}
        {isSlot2Unlocked && (
          <button
            type="button"
            disabled={isSlot2Empty}
            onPointerDown={(e) => {
              e.stopPropagation();
              onTriggerAction('SLOT_2');
            }}
            className={`pointer-events-auto absolute right-[12px] bottom-[130px] w-12 h-12 rounded-full border backdrop-blur-sm flex flex-col items-center justify-center active:scale-95 transition-transform cursor-pointer disabled:opacity-35 ${
              isSlot2Active
                ? 'bg-violet-400/85 border-violet-100 text-slate-950 shadow-lg'
                : isSlot2Ready
                  ? 'bg-slate-950/75 border-violet-400/80 text-violet-200'
                  : 'bg-slate-950/55 border-slate-700/70 text-slate-400'
            }`}
            style={{ touchAction: 'none' }}
            aria-label="Habilidad Ranura 2"
          >
            <span className="text-sm leading-none">{slot2State.iconSymbol}</span>
            <span className="text-[9px] font-mono-tabular font-bold leading-none mt-0.5">
              {slot2State.status === 'COOLDOWN'
                ? formatShortSec(slot2State.cooldownRemainingMs)
                : isSlot2Active
                  ? formatShortSec(slot2State.activeRemainingMs)
                  : '[2]'}
            </span>
          </button>
        )}

        {/* Joystick Derecho: Apuntar 360° + Disparar */}
        <div
          onPointerDown={handleAimPointerDown}
          onPointerMove={handleAimPointerMove}
          onPointerUp={handleAimPointerEnd}
          onPointerCancel={handleAimPointerEnd}
          className={`pointer-events-auto absolute right-0 bottom-0 w-[116px] h-[116px] rounded-full backdrop-blur-[2px] border flex items-center justify-center transition-colors ${
            aimKnob.firing
              ? 'bg-rose-950/45 border-rose-400/85 shadow-[0_0_16px_rgba(251,113,133,0.3)]'
              : aimKnob.active
                ? 'bg-sky-950/40 border-sky-400/75'
                : 'bg-slate-950/30 border-rose-400/35'
          }`}
          style={{ touchAction: 'none' }}
        >
          <div
            className={`w-11 h-11 rounded-full border flex items-center justify-center shadow-lg transition-colors ${
              aimKnob.firing
                ? 'bg-rose-500/75 border-rose-200 text-white'
                : aimKnob.active
                  ? 'bg-sky-400/55 border-sky-200 text-white'
                  : 'bg-slate-900/65 border-rose-400/50 text-rose-300/85'
            }`}
            style={{
              transform: `translate3d(${aimKnob.x}px, ${aimKnob.y}px, 0)`,
            }}
          >
            <Crosshair className="w-5 h-5" />
          </div>
        </div>
      </div>
    </div>
  );
};
