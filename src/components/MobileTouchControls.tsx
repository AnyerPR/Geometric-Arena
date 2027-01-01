import React, { useEffect, useRef, useState } from 'react';
import { Crosshair } from 'lucide-react';
import {
  AuxiliarySlotTelemetryState,
  PlayerAbilityState,
  PlayerParryState,
  SafeZoneStationKind,
  ShipCombatTelemetryState,
} from '../game/types/GameTypes';
import { TouchOneShotAction } from '../game/systems/InputController';
import { useHudLayout } from '../game/systems/HudLayoutStore';
import { SkillArtIcon, UiIcon } from './SciFiUiKit';

export interface MobileLockedTargetBadge {
  readonly label: string;
  readonly rankIndex: number;
  readonly totalCandidates: number;
}

interface MobileTouchControlsProps {
  readonly visible: boolean;
  readonly parry: PlayerParryState;
  readonly ability: PlayerAbilityState;
  readonly shipCombat?: ShipCombatTelemetryState;
  readonly slot1State: AuxiliarySlotTelemetryState;
  readonly slot2State: AuxiliarySlotTelemetryState;
  readonly isSlot2Unlocked: boolean;
  readonly nearbyStation: SafeZoneStationKind | null;
  readonly nearbyStationName: string | null;
  readonly nearbyStationTerminalName?: string | null;
  readonly controlMode?: 'SHIP' | 'PILOT';
  readonly activePilotWeaponSlot?: 'SLOT_1' | 'SLOT_2' | 'UNARMED';
  readonly embarkPromptLabel?: string | null;
  readonly canToggleEmbark?: boolean;
  /** Solo true en modos NO ONLINE (Supervivencia y Aegis-Hex Offline). */
  readonly allowAutoTargetLock?: boolean;
  readonly lockedTargetInfo?: MobileLockedTargetBadge | null;
  readonly onCycleTargetLock?: () => void;
  readonly isShortLandscape?: boolean;
  readonly isVeryNarrow?: boolean;
  readonly onToggleEmbark?: () => void;
  readonly onMoveChange: (x: number, y: number) => void;
  readonly onAimChange: (x: number, y: number, isFiring: boolean) => void;
  readonly onTriggerAction: (action: TouchOneShotAction) => void;
  readonly onBlockHoldChange?: (isBlocking: boolean) => void;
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
  shipCombat,
  slot1State,
  slot2State,
  isSlot2Unlocked,
  nearbyStation,
  nearbyStationName,
  nearbyStationTerminalName = null,
  controlMode = 'SHIP',
  activePilotWeaponSlot = 'SLOT_1',
  embarkPromptLabel = null,
  canToggleEmbark = false,
  allowAutoTargetLock = false,
  lockedTargetInfo = null,
  onCycleTargetLock,
  isShortLandscape = false,
  isVeryNarrow = false,
  onToggleEmbark,
  onMoveChange,
  onAimChange,
  onTriggerAction,
  onBlockHoldChange,
  onOpenNearbyStation,
}) => {
  const movePointerIdRef = useRef<number | null>(null);
  const moveCenterRef = useRef<{ x: number; y: number }>({ x: 0, y: 0 });
  const moveKnobRef = useRef<HTMLDivElement | null>(null);
  const [moveActive, setMoveActive] = useState(false);

  const aimPointerIdRef = useRef<number | null>(null);
  const aimCenterRef = useRef<{ x: number; y: number }>({ x: 0, y: 0 });
  const aimKnobRef = useRef<HTMLDivElement | null>(null);
  const [aimActive, setAimActive] = useState(false);
  const [aimFiring, setAimFiring] = useState(false);
  const aimFiringRef = useRef(false);
  const lastMoveSentRef = useRef<{ x: number; y: number }>({ x: 0, y: 0 });
  const lastAimSentRef = useRef<{ x: number; y: number; firing: boolean }>({
    x: 0,
    y: 0,
    firing: false,
  });

  const [isHoldingBlock, setIsHoldingBlock] = useState(false);
  const hudLayout = useHudLayout('MOBILE');
  const wasVisibleRef = useRef<boolean>(visible);

  const setKnobDomOffset = (el: HTMLDivElement | null, x: number, y: number) => {
    if (!el) return;
    el.style.transform = `translate3d(${x.toFixed(1)}px, ${y.toFixed(1)}px, 0)`;
  };

  // Limpiar sticks al pasar de visible a oculto (por ejemplo al abrir un modal o morir)
  useEffect(() => {
    const wasVisible = wasVisibleRef.current;
    wasVisibleRef.current = visible;
    if (wasVisible && !visible) {
      movePointerIdRef.current = null;
      aimPointerIdRef.current = null;
      setMoveActive(false);
      setAimActive(false);
      aimFiringRef.current = false;
      setAimFiring(false);
      setKnobDomOffset(moveKnobRef.current, 0, 0);
      setKnobDomOffset(aimKnobRef.current, 0, 0);
      lastMoveSentRef.current.x = 0;
      lastMoveSentRef.current.y = 0;
      lastAimSentRef.current.x = 0;
      lastAimSentRef.current.y = 0;
      lastAimSentRef.current.firing = false;
      setIsHoldingBlock(false);
      onMoveChange(0, 0);
      onAimChange(0, 0, false);
      onBlockHoldChange?.(false);
    }
  }, [visible, onMoveChange, onAimChange, onBlockHoldChange]);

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
    const normX = kx / STICK_MAX_OFFSET_PX;
    const normY = ky / STICK_MAX_OFFSET_PX;

    setKnobDomOffset(moveKnobRef.current, kx, ky);
    const prev = lastMoveSentRef.current;
    if (
      Math.abs(normX - prev.x) >= 0.004 ||
      Math.abs(normY - prev.y) >= 0.004 ||
      (normX === 0 && normY === 0 && (prev.x !== 0 || prev.y !== 0))
    ) {
      prev.x = normX;
      prev.y = normY;
      onMoveChange(normX, normY);
    }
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
    setMoveActive(true);
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // Ignorar si el navegador móvil canceló el puntero antes de capturar
    }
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
    setMoveActive(false);
    setKnobDomOffset(moveKnobRef.current, 0, 0);
    lastMoveSentRef.current.x = 0;
    lastMoveSentRef.current.y = 0;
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
    const hasLockedTarget = Boolean(allowAutoTargetLock && lockedTargetInfo);
    // En modo PILOTO (a pie) el stick derecho solo orienta al piloto sin disparar
    const firing =
      controlMode === 'PILOT'
        ? false
        : normMag >= AIM_AUTOFIRE_THRESHOLD || normMag < 0.22 || hasLockedTarget;

    setKnobDomOffset(aimKnobRef.current, kx, ky);
    if (aimFiringRef.current !== firing) {
      aimFiringRef.current = firing;
      setAimFiring(firing);
    }
    const prev = lastAimSentRef.current;
    if (
      firing !== prev.firing ||
      Math.abs(normX - prev.x) >= 0.004 ||
      Math.abs(normY - prev.y) >= 0.004
    ) {
      prev.x = normX;
      prev.y = normY;
      prev.firing = firing;
      onAimChange(normX, normY, firing);
    }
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
    setAimActive(true);
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // Ignorar si el navegador móvil canceló el puntero antes de capturar
    }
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
    setAimActive(false);
    aimFiringRef.current = false;
    setAimFiring(false);
    setKnobDomOffset(aimKnobRef.current, 0, 0);
    lastAimSentRef.current.x = 0;
    lastAimSentRef.current.y = 0;
    lastAimSentRef.current.firing = false;
    onAimChange(0, 0, false);
  };

  const isParryReady = parry.status === 'READY';
  const isParryWindow = parry.status === 'WINDOW_ACTIVE';
  const isAbilityReady =
    ability.status === 'READY' ||
    (ability.equipped && ability.status === 'LOCKED');
  const isAbilityActive = ability.status === 'ACTIVE';
  const isAbilityLocked = !ability.equipped;

  const isSlot1Ready = slot1State.status === 'READY';
  const isSlot1Active = slot1State.status === 'ACTIVE';
  const isSlot1Empty = slot1State.status === 'EMPTY';

  const isSlot2Ready = slot2State.status === 'READY';
  const isSlot2Active = slot2State.status === 'ACTIVE';
  const isSlot2Empty = slot2State.status === 'EMPTY';

  const moveStickLayout = hudLayout.elements.moveStick;
  const aimClusterLayout = hudLayout.elements.aimCluster;
  const targetLockLayout = hudLayout.elements.targetLockBtn;
  const contextualLayout = hudLayout.elements.contextualBtn;

  const hasLockedTarget = Boolean(allowAutoTargetLock && lockedTargetInfo);
  const compactScaleFactor = isShortLandscape || isVeryNarrow ? 0.85 : 1;

  return (
    <div
      data-touch-combat-control="true"
      aria-label="Controles táctiles de movimiento, apuntado y habilidades"
      className="pointer-events-none fixed inset-0 z-15 select-none"
    >
      {/* Botón extra de Apuntado / Selección de Objetivo (EXCLUSIVO de modos NO ONLINE) */}
      {allowAutoTargetLock && onCycleTargetLock && targetLockLayout.visible && (
        <button
          type="button"
          data-testid="mobile-target-lock-btn"
          onPointerDown={(e) => {
            e.preventDefault();
            e.stopPropagation();
            onCycleTargetLock();
          }}
          className={`pointer-events-auto fixed min-h-[44px] px-3 py-1.5 rounded-xl border shadow-xl flex items-center gap-2 text-xs font-mono-tabular font-bold active:scale-95 transition-colors cursor-pointer ${
            hasLockedTarget
              ? 'border-cyan-300 bg-cyan-950/92 text-cyan-50 shadow-[0_0_18px_rgba(34,211,238,0.45)]'
              : 'border-cyan-400/65 bg-[#04161b]/88 text-cyan-200'
          }`}
          style={{
            touchAction: 'none',
            left: `${targetLockLayout.xPct}%`,
            top: `${targetLockLayout.yPct}%`,
            opacity: targetLockLayout.opacity,
            transform: `translate(-50%, -50%) scale(${targetLockLayout.scale * compactScaleFactor})`,
          }}
          aria-label="Seleccionar o cambiar al siguiente enemigo más cercano"
        >
          <Crosshair
            className={`w-4 h-4 shrink-0 ${
              hasLockedTarget ? 'text-amber-300 animate-spin' : 'text-cyan-300'
            }`}
            style={hasLockedTarget ? { animationDuration: '5s' } : undefined}
          />
          <span className="whitespace-nowrap">
            {lockedTargetInfo
              ? `OBJ ${lockedTargetInfo.rankIndex + 1}/${lockedTargetInfo.totalCandidates}`
              : 'APUNTAR'}
          </span>
        </button>
      )}

      {/* Botones contextuales (Terminal, Embarque o Estación cercana) usando el ancla personalizable */}
      {(nearbyStationTerminalName || embarkPromptLabel || nearbyStation) && (
        <div
          className="pointer-events-none fixed flex flex-col items-center gap-1.5"
          style={{
            left: `${contextualLayout.xPct}%`,
            top: `${contextualLayout.yPct}%`,
            opacity: contextualLayout.opacity,
            transform: `translate(-50%, -50%) scale(${contextualLayout.scale * compactScaleFactor})`,
          }}
        >
          {nearbyStationTerminalName && (
            <button
              type="button"
              onPointerDown={(e) => {
                e.stopPropagation();
                onOpenNearbyStation();
              }}
              className="pointer-events-auto min-h-[44px] px-3.5 py-2 rounded-xl border border-amber-400/85 bg-amber-950/92 text-amber-100 shadow-xl flex items-center gap-2 text-xs font-semibold active:scale-95 transition-transform cursor-pointer"
            >
              <UiIcon name="SHOP" size={15} />
              <span className="whitespace-nowrap">{nearbyStationTerminalName}</span>
            </button>
          )}

          {embarkPromptLabel && onToggleEmbark && (
            <button
              type="button"
              disabled={!canToggleEmbark}
              onPointerDown={(e) => {
                e.stopPropagation();
                if (canToggleEmbark) {
                  onToggleEmbark();
                }
              }}
              className={`pointer-events-auto min-h-[44px] px-3.5 py-2 rounded-xl border shadow-xl flex items-center gap-2 text-xs font-semibold active:scale-95 transition-transform cursor-pointer disabled:opacity-60 ${
                controlMode === 'PILOT'
                  ? 'bg-emerald-950/92 border-emerald-400/80 text-emerald-100'
                  : 'bg-cyan-950/92 border-cyan-400/80 text-cyan-100'
              }`}
            >
              <UiIcon name={controlMode === 'PILOT' ? 'STAR' : 'SHIELD'} size={15} />
              <span className="whitespace-nowrap">{embarkPromptLabel}</span>
            </button>
          )}

          {!embarkPromptLabel && nearbyStation && (
            <button
              type="button"
              onPointerDown={(e) => {
                e.stopPropagation();
                onOpenNearbyStation();
              }}
              className={`pointer-events-auto min-h-[44px] px-3.5 py-2 rounded-xl border shadow-xl flex items-center gap-2 text-xs font-semibold active:scale-95 transition-transform cursor-pointer ${
                nearbyStation === 'REPAIR_STATION'
                  ? 'bg-[#051d1a]/92 border-teal-400/80 text-teal-100'
                  : nearbyStation === 'INVENTORY_STATION'
                    ? 'bg-amber-950/90 border-amber-400/80 text-amber-100'
                    : nearbyStation === 'MECA_CONSTRUCTOR'
                      ? 'bg-cyan-950/92 border-cyan-400/80 text-cyan-100'
                      : 'bg-violet-950/90 border-violet-400/80 text-violet-100'
              }`}
            >
              <UiIcon
                name={
                  nearbyStation === 'REPAIR_STATION'
                    ? 'HEART'
                    : nearbyStation === 'INVENTORY_STATION'
                      ? 'STAR'
                      : nearbyStation === 'MECA_CONSTRUCTOR'
                        ? 'MODULES'
                        : 'SHOP'
                }
                size={15}
              />
              <span className="whitespace-nowrap">
                {nearbyStationName ?? 'Estación'}
              </span>
            </button>
          )}
        </div>
      )}

      {/* Joystick Izquierdo: Movimiento 360° */}
      <div
        onPointerDown={handleMovePointerDown}
        onPointerMove={handleMovePointerMove}
        onPointerUp={handleMovePointerEnd}
        onPointerCancel={handleMovePointerEnd}
        className={`pointer-events-auto fixed w-[116px] h-[116px] rounded-full border flex items-center justify-center transition-colors ${
          moveActive
            ? 'bg-sky-950/65 border-sky-400/75'
            : 'bg-slate-950/60 border-slate-400/35'
        }`}
        style={{
          touchAction: 'none',
          left: `${moveStickLayout.xPct}%`,
          top: `${moveStickLayout.yPct}%`,
          opacity: moveStickLayout.opacity,
          transform: `translate(-50%, -50%) scale(${moveStickLayout.scale * compactScaleFactor})`,
        }}
      >
        {/* Guías direccionales sutiles */}
        <span className="w-1.5 h-1.5 rounded-full bg-sky-300/35 absolute top-2.5" />
        <span className="w-1.5 h-1.5 rounded-full bg-sky-300/35 absolute bottom-2.5" />
        <span className="w-1.5 h-1.5 rounded-full bg-sky-300/35 absolute left-2.5" />
        <span className="w-1.5 h-1.5 rounded-full bg-sky-300/35 absolute right-2.5" />

        {/* Palanca interior */}
        <div
          ref={moveKnobRef}
          className={`w-11 h-11 rounded-full border flex items-center justify-center shadow-lg transition-colors will-change-transform ${
            moveActive
              ? 'bg-sky-400/65 border-sky-200 text-white'
              : 'bg-slate-900/75 border-sky-400/45 text-sky-300/80'
          }`}
          style={{
            transform: 'translate3d(0px, 0px, 0)',
          }}
        >
          <span className="text-[10px] font-mono-tabular font-bold tracking-tight">
            MOV
          </span>
        </div>
      </div>

      {/* Grupo Derecho: Botones de Habilidades en Arco (solo en modo SHIP) + Joystick Derecho */}
      <div
        className="pointer-events-none fixed w-[198px] h-[186px]"
        style={{
          left: `${aimClusterLayout.xPct}%`,
          top: `${aimClusterLayout.yPct}%`,
          opacity: aimClusterLayout.opacity,
          transform: `translate(-50%, -50%) scale(${aimClusterLayout.scale * compactScaleFactor})`,
        }}
      >
        {controlMode === 'SHIP' && (
          <>
        {/* Botón Parry [E] (arriba-izquierda del stick derecho) */}
        <button
          type="button"
          onPointerDown={(e) => {
            e.stopPropagation();
            onTriggerAction('PARRY');
          }}
          className={`pointer-events-auto absolute right-[132px] bottom-[8px] w-12 h-12 rounded-full border flex flex-col items-center justify-center active:scale-95 transition-transform cursor-pointer ${
            isParryWindow
              ? 'bg-amber-400/85 border-yellow-200 text-slate-950 shadow-lg'
              : isParryReady
                ? 'bg-[#05181c]/88 border-teal-400/85 text-teal-100'
                : 'bg-[#041013]/70 border-teal-900/70 text-slate-400'
          }`}
          style={{ touchAction: 'none' }}
          aria-label="Activar Parry"
        >
          <UiIcon name="SHIELD" size={16} />
          <span className="text-[9px] font-mono-tabular font-bold leading-none mt-0.5">
            {parry.status === 'COOLDOWN'
              ? formatShortSec(parry.cooldownRemainingMs)
              : 'PARRY'}
          </span>
        </button>

        {/* Botón Habilidad Activa [ESPACIO] con icono artístico 64x64 */}
        <button
          type="button"
          disabled={isAbilityLocked}
          onPointerDown={(e) => {
            e.stopPropagation();
            if (!isAbilityLocked) {
              onTriggerAction('ABILITY');
            }
          }}
          className={`pointer-events-auto absolute right-[122px] bottom-[68px] w-12 h-12 rounded-full border flex flex-col items-center justify-center overflow-hidden active:scale-95 transition-transform cursor-pointer disabled:opacity-45 ${
            isAbilityActive
              ? 'bg-sky-400/25 border-sky-200 shadow-lg ring-2 ring-sky-300/60'
              : isAbilityReady
                ? 'bg-[#05181c]/90 border-sky-400/85 text-sky-100'
                : 'bg-[#041013]/70 border-teal-900/70 text-slate-400'
          }`}
          style={{ touchAction: 'none' }}
          aria-label={ability.equipped ? ability.name : 'Habilidad Especial'}
        >
          <SkillArtIcon
            abilityKind={ability.kind}
            locked={isAbilityLocked}
            active={isAbilityActive}
            dimmed={ability.status === 'COOLDOWN'}
            size={26}
            className="rounded-full"
          />
          <span className="text-[8px] font-mono-tabular font-bold leading-none mt-0.5">
            {ability.status === 'COOLDOWN'
              ? formatShortSec(ability.cooldownRemainingMs)
              : isAbilityActive
                ? formatShortSec(ability.activeRemainingMs)
                : isAbilityReady
                  ? 'READY'
                  : '—'}
          </span>
        </button>

        {/* Botón Ranura Auxiliar [1] con icono artístico 64x64 */}
        <button
          type="button"
          disabled={isSlot1Empty}
          onPointerDown={(e) => {
            e.stopPropagation();
            onTriggerAction('SLOT_1');
          }}
          className={`pointer-events-auto absolute right-[72px] bottom-[122px] w-12 h-12 rounded-full border flex flex-col items-center justify-center overflow-hidden active:scale-95 transition-transform cursor-pointer disabled:opacity-35 ${
            isSlot1Active
              ? 'bg-amber-400/25 border-amber-200 shadow-lg'
              : isSlot1Ready
                ? 'bg-[#05181c]/90 border-amber-400/85 text-amber-100'
                : 'bg-[#041013]/70 border-teal-900/70 text-slate-400'
          }`}
          style={{ touchAction: 'none' }}
          aria-label="Habilidad Ranura 1"
        >
          <SkillArtIcon
            skillId={slot1State.skillId}
            active={isSlot1Active}
            dimmed={slot1State.status === 'COOLDOWN'}
            size={26}
            className="rounded-full"
          />
          <span className="text-[8px] font-mono-tabular font-bold leading-none mt-0.5">
            {slot1State.status === 'COOLDOWN'
              ? formatShortSec(slot1State.cooldownRemainingMs)
              : isSlot1Active
                ? formatShortSec(slot1State.activeRemainingMs)
                : '[1]'}
          </span>
        </button>

        {/* Botón Ranura Auxiliar [2] (visible al desbloquear evolución Nv.5) */}
        {isSlot2Unlocked && (
          <button
            type="button"
            disabled={isSlot2Empty}
            onPointerDown={(e) => {
              e.stopPropagation();
              onTriggerAction('SLOT_2');
            }}
            className={`pointer-events-auto absolute right-[12px] bottom-[130px] w-12 h-12 rounded-full border flex flex-col items-center justify-center overflow-hidden active:scale-95 transition-transform cursor-pointer disabled:opacity-35 ${
              isSlot2Active
                ? 'bg-violet-400/25 border-violet-200 shadow-lg'
                : isSlot2Ready
                  ? 'bg-[#05181c]/90 border-violet-400/85 text-violet-100'
                  : 'bg-[#041013]/70 border-teal-900/70 text-slate-400'
            }`}
            style={{ touchAction: 'none' }}
            aria-label="Habilidad Ranura 2"
          >
            <SkillArtIcon
              skillId={slot2State.skillId}
              active={isSlot2Active}
              dimmed={slot2State.status === 'COOLDOWN'}
              size={26}
              className="rounded-full"
            />
            <span className="text-[8px] font-mono-tabular font-bold leading-none mt-0.5">
              {slot2State.status === 'COOLDOWN'
                ? formatShortSec(slot2State.cooldownRemainingMs)
                : isSlot2Active
                  ? formatShortSec(slot2State.activeRemainingMs)
                  : '[2]'}
            </span>
          </button>
        )}

        {/* Fila táctica de Nave: Láser cuerpo a cuerpo + Granada Aturdidora [Q] + Mina Aturdidora [C] */}
        <div className="pointer-events-auto absolute right-0 bottom-[184px] flex items-center gap-1.5">
          <button
            type="button"
            onPointerDown={(e) => {
              e.stopPropagation();
              onTriggerAction('SHIP_MELEE');
            }}
            className={`px-2.5 py-1.5 rounded-lg border text-[9px] font-mono-tabular font-bold active:scale-95 transition whitespace-nowrap ${
              !shipCombat || shipCombat.meleeReady
                ? 'border-cyan-400/85 bg-cyan-950/90 text-cyan-100'
                : 'border-slate-700 bg-slate-950/80 text-slate-400'
            }`}
            style={{ touchAction: 'none' }}
            aria-label="Ataque láser cuerpo a cuerpo de nave"
          >
            ⚔{' '}
            {shipCombat && !shipCombat.meleeReady
              ? formatShortSec(shipCombat.meleeCooldownRemainingMs)
              : 'LÁSER'}
          </button>
          <button
            type="button"
            onPointerDown={(e) => {
              e.stopPropagation();
              onTriggerAction('STUN_GRENADE');
            }}
            className={`px-2 py-1.5 rounded-lg border text-[9px] font-mono-tabular font-bold active:scale-95 transition whitespace-nowrap ${
              (shipCombat?.stunGrenadeCharges ?? 2) > 0
                ? 'border-sky-400/85 bg-sky-950/90 text-sky-100'
                : 'border-slate-700 bg-slate-950/80 text-slate-400'
            }`}
            style={{ touchAction: 'none' }}
            aria-label="Lanzar granada aturdidora"
          >
            ⚡GRN {shipCombat ? `x${shipCombat.stunGrenadeCharges}` : ''}
          </button>
          <button
            type="button"
            onPointerDown={(e) => {
              e.stopPropagation();
              onTriggerAction('STUN_MINE');
            }}
            className={`px-2 py-1.5 rounded-lg border text-[9px] font-mono-tabular font-bold active:scale-95 transition whitespace-nowrap ${
              (shipCombat?.stunMineCharges ?? 2) > 0
                ? 'border-amber-400/85 bg-amber-950/90 text-amber-100'
                : 'border-slate-700 bg-slate-950/80 text-slate-400'
            }`}
            style={{ touchAction: 'none' }}
            aria-label="Desplegar mina aturdidora"
          >
            ⬡MIN {shipCombat ? `x${shipCombat.stunMineCharges}` : ''}
          </button>
        </div>
          </>
        )}

        {controlMode === 'PILOT' && (
          <>
            {/* Botón Ataque Ligero / Disparo (arriba-izquierda del stick derecho) */}
            <button
              type="button"
              onPointerDown={(e) => {
                e.stopPropagation();
                onTriggerAction('LIGHT_ATTACK');
              }}
              className="pointer-events-auto absolute right-[132px] bottom-[8px] w-12 h-12 rounded-full border border-cyan-400/85 bg-cyan-950/90 text-cyan-100 flex flex-col items-center justify-center active:scale-95 transition-transform cursor-pointer shadow-lg"
              style={{ touchAction: 'none' }}
              aria-label="Ataque ligero o disparo"
            >
              <UiIcon name="CROSSHAIR" size={16} />
              <span className="text-[8px] font-mono-tabular font-bold leading-none mt-0.5">
                {activePilotWeaponSlot === 'SLOT_1' ? 'FUEGO' : 'ATQ'}
              </span>
            </button>

            {/* Botón Golpe Pesado [Q/Espacio] */}
            <button
              type="button"
              onPointerDown={(e) => {
                e.stopPropagation();
                onTriggerAction('HEAVY_ATTACK');
              }}
              className="pointer-events-auto absolute right-[122px] bottom-[68px] w-12 h-12 rounded-full border border-fuchsia-400/85 bg-fuchsia-950/90 text-fuchsia-100 flex flex-col items-center justify-center active:scale-95 transition-transform cursor-pointer shadow-lg"
              style={{ touchAction: 'none' }}
              aria-label="Ataque pesado"
            >
              <UiIcon name="STAR" size={15} />
              <span className="text-[8px] font-mono-tabular font-bold leading-none mt-0.5">
                PESADO
              </span>
            </button>

            {/* Botón Patada [C/V] */}
            <button
              type="button"
              onPointerDown={(e) => {
                e.stopPropagation();
                onTriggerAction('KICK');
              }}
              className="pointer-events-auto absolute right-[74px] bottom-[120px] w-11 h-11 rounded-full border border-amber-400/85 bg-amber-950/90 text-amber-100 flex flex-col items-center justify-center active:scale-95 transition-transform cursor-pointer shadow-lg"
              style={{ touchAction: 'none' }}
              aria-label="Patada táctica"
            >
              <span className="text-[8px] font-mono-tabular font-bold leading-none">
                PATADA
              </span>
            </button>

            {/* Botón Esquiva [Shift] */}
            <button
              type="button"
              onPointerDown={(e) => {
                e.stopPropagation();
                onTriggerAction('DODGE');
              }}
              className="pointer-events-auto absolute right-[18px] bottom-[128px] w-11 h-11 rounded-full border border-teal-400/85 bg-teal-950/90 text-teal-100 flex flex-col items-center justify-center active:scale-95 transition-transform cursor-pointer shadow-lg"
              style={{ touchAction: 'none' }}
              aria-label="Esquiva táctica"
            >
              <span className="text-[8px] font-mono-tabular font-bold leading-none">
                DASH
              </span>
            </button>

            {/* Fila táctica superior: Rotar arma, Ranuras [1]/[2], Recarga [R], Parry [E], Bloqueo */}
            <div className="pointer-events-auto absolute right-0 bottom-[184px] flex items-center gap-1.5">
              <button
                type="button"
                onPointerDown={(e) => {
                  e.stopPropagation();
                  onTriggerAction('CYCLE_WEAPON');
                }}
                className="px-2 py-1.5 rounded-lg border border-cyan-400/75 bg-cyan-950/90 text-[9px] font-mono-tabular font-bold text-cyan-100 active:scale-95 whitespace-nowrap"
                style={{ touchAction: 'none' }}
                aria-label="Cambiar arma equipada"
              >
                ⇅ ARMA
              </button>
              <button
                type="button"
                onPointerDown={(e) => {
                  e.stopPropagation();
                  onTriggerAction('SLOT_1');
                }}
                className={`px-2 py-1.5 rounded-lg border text-[9px] font-mono-tabular font-bold active:scale-95 transition ${
                  activePilotWeaponSlot === 'SLOT_1'
                    ? 'border-cyan-300 bg-cyan-900/90 text-white'
                    : 'border-slate-700 bg-slate-950/85 text-slate-300'
                }`}
                style={{ touchAction: 'none' }}
              >
                [1]
              </button>
              <button
                type="button"
                onPointerDown={(e) => {
                  e.stopPropagation();
                  onTriggerAction('SLOT_2');
                }}
                className={`px-2 py-1.5 rounded-lg border text-[9px] font-mono-tabular font-bold active:scale-95 transition ${
                  activePilotWeaponSlot === 'SLOT_2'
                    ? 'border-fuchsia-300 bg-fuchsia-900/90 text-white'
                    : 'border-slate-700 bg-slate-950/85 text-slate-300'
                }`}
                style={{ touchAction: 'none' }}
              >
                [2]
              </button>
              <button
                type="button"
                onPointerDown={(e) => {
                  e.stopPropagation();
                  onTriggerAction('RELOAD');
                }}
                className="px-2 py-1.5 rounded-lg border border-cyan-500/60 bg-slate-950/90 text-[9px] font-mono-tabular font-bold text-cyan-200 active:scale-95"
                style={{ touchAction: 'none' }}
              >
                REC
              </button>
              <button
                type="button"
                onPointerDown={(e) => {
                  e.stopPropagation();
                  onTriggerAction('PARRY');
                }}
                className="px-2 py-1.5 rounded-lg border border-amber-400/75 bg-amber-950/90 text-[9px] font-mono-tabular font-bold text-amber-100 active:scale-95"
                style={{ touchAction: 'none' }}
              >
                PARRY
              </button>
              <button
                type="button"
                onPointerDown={(e) => {
                  e.stopPropagation();
                  setIsHoldingBlock(true);
                  onBlockHoldChange?.(true);
                }}
                onPointerUp={(e) => {
                  e.stopPropagation();
                  setIsHoldingBlock(false);
                  onBlockHoldChange?.(false);
                }}
                onPointerCancel={(e) => {
                  e.stopPropagation();
                  setIsHoldingBlock(false);
                  onBlockHoldChange?.(false);
                }}
                onPointerLeave={() => {
                  if (isHoldingBlock) {
                    setIsHoldingBlock(false);
                    onBlockHoldChange?.(false);
                  }
                }}
                className={`px-2 py-1.5 rounded-lg border text-[9px] font-mono-tabular font-bold transition ${
                  isHoldingBlock
                    ? 'border-sky-300 bg-sky-700/90 text-white shadow-lg'
                    : 'border-sky-500/65 bg-sky-950/90 text-sky-200'
                }`}
                style={{ touchAction: 'none' }}
              >
                BLOQ
              </button>
            </div>
          </>
        )}

        {/* Joystick Derecho: Apuntar 360° + Disparar (o solo orientar en modo PILOTO) */}
        <div
          onPointerDown={handleAimPointerDown}
          onPointerMove={handleAimPointerMove}
          onPointerUp={handleAimPointerEnd}
          onPointerCancel={handleAimPointerEnd}
          className={`pointer-events-auto absolute right-0 bottom-0 w-[116px] h-[116px] rounded-full border flex items-center justify-center transition-colors ${
            aimFiring
              ? 'bg-rose-950/65 border-rose-400/85 shadow-[0_0_16px_rgba(251,113,133,0.3)]'
              : aimActive
                ? 'bg-teal-950/65 border-teal-400/75'
                : 'bg-[#041013]/65 border-teal-400/40'
          }`}
          style={{ touchAction: 'none' }}
        >
          <div
            ref={aimKnobRef}
            className={`w-11 h-11 rounded-full border flex items-center justify-center shadow-lg transition-colors will-change-transform ${
              aimFiring
                ? 'bg-rose-500/80 border-rose-200 text-white'
                : aimActive
                  ? 'bg-teal-400/55 border-teal-200 text-white'
                  : 'bg-[#05181c]/80 border-teal-400/55'
            }`}
            style={{
              transform: 'translate3d(0px, 0px, 0)',
            }}
          >
            <UiIcon name="CROSSHAIR" size={18} />
          </div>
        </div>
      </div>
    </div>
  );
};
