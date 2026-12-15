import React from 'react';
import {
  getPilotAmmoCombatModifierById,
  getPilotFirearmCombatSpecById,
  getPilotMeleeWeaponById,
  PILOT_MOVEMENT_COMBAT_CONFIG,
  type PilotWeaponSlotId,
} from '../../shared/config/PilotCombatConfig';
import {
  findPilotEquipmentById,
  PILOT_SHIELDS_CATALOG,
} from '../../shared/config/SpaceStationConfig';
import { type PilotCombatActionKind } from '../../shared/protocol/GameProtocol';
import type { OnlinePlayerSnapshot } from '../network/ColyseusClient';

export interface PilotCombatHudProps {
  localPlayer: OnlinePlayerSnapshot | null;
  assignedBayCode?: string;
  currentSpaceLabel?: string;
  isShipPassivelyRepairing?: boolean;
  isCompactViewport?: boolean;
  isTouchControlsVisible?: boolean;
  onCombatAction: (
    action: PilotCombatActionKind,
    targetSlot?: PilotWeaponSlotId
  ) => void;
  onOpenArsenal?: () => void;
  onHideHud?: () => void;
  weaponSwitchToast?: {
    readonly slot: PilotWeaponSlotId;
    readonly weaponName: string;
    readonly iconKind: 'RANGED' | 'MELEE' | 'UNARMED';
    readonly timestampMs: number;
  } | null;
}

const PILOT_ANIM_LABELS: Readonly<Record<string, string>> = {
  IDLE: 'Operativo',
  WALK: 'Caminando',
  RUN: 'Corriendo',
  DODGE: 'Evadiendo',
  ATTACK: 'Atacando',
  BLOCK: 'Bloqueo',
  PARRY: 'Parry',
  HIT: 'Impacto',
  INCAPACITATED: 'Incapacitado',
};

function formatCooldownSec(ms: number): string {
  if (ms <= 0) return 'Listo';
  return `${(ms / 1000).toFixed(1)}s`;
}

export const PilotCombatHud: React.FC<PilotCombatHudProps> = ({
  localPlayer,
  assignedBayCode = 'B-1',
  currentSpaceLabel = 'Aegis-Hex',
  isShipPassivelyRepairing = false,
  isCompactViewport = false,
  isTouchControlsVisible = false,
  onCombatAction,
  onOpenArsenal,
  onHideHud,
  weaponSwitchToast = null,
}) => {
  if (!localPlayer || localPlayer.controlMode !== 'PILOT') {
    return null;
  }

  const hp = Math.max(0, Math.round(localPlayer.pilotCurrentHp));
  const maxHp = Math.max(1, Math.round(localPlayer.pilotMaxHp));
  const hpRatio = Math.max(0, Math.min(1, hp / maxHp));
  const hpPct = Math.round(hpRatio * 100);

  const stamina = Math.max(0, Math.round(localPlayer.pilotStamina));
  const maxStamina = Math.max(1, Math.round(localPlayer.pilotMaxStamina));
  const staminaRatio = Math.max(0, Math.min(1, stamina / maxStamina));
  const staminaPct = Math.round(staminaRatio * 100);

  const equippedShield =
    findPilotEquipmentById(localPlayer.equippedShieldId) ??
    PILOT_SHIELDS_CATALOG[0];
  const shieldRatingPts = equippedShield?.holoSimStats.shieldRatingPts ?? 50;
  // Integridad efectiva del escudo personal ligada a la condición del piloto y bloqueo activo
  const shieldEffectivePct = localPlayer.pilotIncapacitated
    ? 0
    : localPlayer.pilotIsBlocking
      ? 100
      : Math.round(Math.max(15, hpRatio * 100));

  const equippedFirearm = localPlayer.equippedWeaponId
    ? getPilotFirearmCombatSpecById(localPlayer.equippedWeaponId)
    : null;
  const equippedMelee = localPlayer.equippedMeleeId
    ? getPilotMeleeWeaponById(localPlayer.equippedMeleeId)
    : null;
  const equippedAmmo = getPilotAmmoCombatModifierById(
    localPlayer.configuredAmmoType
  );

  const activeSlot = localPlayer.activePilotWeaponSlot ?? 'SLOT_1';
  const effectiveSlot: PilotWeaponSlotId =
    activeSlot === 'SLOT_1' && !equippedFirearm
      ? 'UNARMED'
      : activeSlot === 'SLOT_2' && !equippedMelee
        ? 'UNARMED'
        : activeSlot;

  const isReloading = localPlayer.pilotReloadRemainingMs > 0;
  const reloadTotalMs = Math.max(1, equippedFirearm?.reloadTimeMs ?? 1500);
  const reloadProgressPct = isReloading
    ? Math.max(
        5,
        Math.min(
          100,
          Math.round(
            (1 - localPlayer.pilotReloadRemainingMs / reloadTotalMs) * 100
          )
        )
      )
    : 0;

  const isIncapacitated = localPlayer.pilotIncapacitated;
  const recoverySecs = Math.max(
    0,
    Math.ceil(localPlayer.pilotRecoveryRemainingMs / 1000)
  );

  const isDodging = localPlayer.pilotDodgeRemainingMs > 0;
  const dodgeCooldownMs = Math.max(0, localPlayer.pilotDodgeCooldownRemainingMs);
  const dodgeCooldownRatio =
    dodgeCooldownMs > 0
      ? Math.min(
          1,
          dodgeCooldownMs /
            Math.max(1, PILOT_MOVEMENT_COMBAT_CONFIG.dodgeCooldownMs)
        )
      : 0;

  const isParrying = localPlayer.parryStatus === 'WINDOW_ACTIVE';
  const parryCooldownMs = Math.max(0, localPlayer.parryCooldownRemainingMs);
  const parryCooldownRatio =
    parryCooldownMs > 0 ? Math.min(1, parryCooldownMs / 4500) : 0;

  const isBlocking = localPlayer.pilotIsBlocking;
  const isCriticalHp = !isIncapacitated && hpRatio <= 0.3;
  const hpStateText = isIncapacitated
    ? `Reanimando ${recoverySecs}s`
    : hpRatio > 0.55
      ? 'Estable'
      : hpRatio > 0.3
        ? 'Alerta'
        : 'Crítico';

  const shieldStateText = isIncapacitated
    ? 'Inactivo'
    : isParrying
      ? 'Parry activo'
      : isBlocking
        ? 'Bloqueo activo'
        : `${shieldRatingPts} pts`;

  const activeWeaponTitle =
    effectiveSlot === 'SLOT_1' && equippedFirearm
      ? equippedFirearm.name
      : effectiveSlot === 'SLOT_2' && equippedMelee
        ? equippedMelee.name
        : 'Combate desarmado';

  const animLabel =
    PILOT_ANIM_LABELS[localPlayer.pilotAnimState] ?? 'Operativo';

  const shipHp = Math.max(0, Math.round(localPlayer.shipCurrentHp));
  const shipMaxHp = Math.max(1, Math.round(localPlayer.shipMaxHp));

  // ===========================================================================
  // MODO MÓVIL / COMPACTO: Un bloque compacto en esquina superior izquierda
  // (deja libres los joysticks inferiores, el minimapa superior derecho y el centro)
  // ===========================================================================
  if (isCompactViewport) {
    return (
      <>
        <aside
          aria-label="HUD terrestre compacto del piloto"
          className="pointer-events-none fixed top-11 left-2 z-15 w-[11.25rem]"
        >
          <div className="pointer-events-auto rounded-lg border border-slate-700/80 bg-slate-950/90 px-2.5 py-2 shadow-lg backdrop-blur-md space-y-1.5">
            {/* Salud */}
            <div>
              <div className="flex items-center justify-between gap-1 text-[10px] leading-none mb-1">
                <span
                  className={`font-semibold ${
                    isIncapacitated || isCriticalHp
                      ? 'text-rose-300'
                      : 'text-emerald-300'
                  }`}
                >
                  Salud
                </span>
                <span className="font-mono tabular-nums text-slate-100">
                  {hp}/{maxHp}
                </span>
              </div>
              <div className="h-1.5 w-full overflow-hidden rounded-full bg-slate-800/95">
                <div
                  className={`h-full transition-[width] duration-150 ${
                    isIncapacitated
                      ? 'bg-rose-500 animate-pulse'
                      : hpRatio > 0.55
                        ? 'bg-emerald-400'
                        : hpRatio > 0.3
                          ? 'bg-amber-400'
                          : 'bg-rose-500'
                  }`}
                  style={{ width: `${hpPct}%` }}
                />
              </div>
            </div>

            {/* Escudo + Energía en fila dual compacta */}
            <div className="grid grid-cols-2 gap-1.5">
              <div>
                <div className="flex items-center justify-between text-[9px] leading-none mb-0.5 text-sky-200">
                  <span>Escudo</span>
                  <span className="font-mono tabular-nums">
                    {isBlocking ? 'ON' : shieldRatingPts}
                  </span>
                </div>
                <div className="h-1 w-full overflow-hidden rounded-full bg-slate-800">
                  <div
                    className={`h-full transition-[width] duration-150 ${
                      isParrying
                        ? 'bg-amber-300'
                        : isBlocking
                          ? 'bg-sky-300'
                          : 'bg-teal-400/85'
                    }`}
                    style={{ width: `${shieldEffectivePct}%` }}
                  />
                </div>
              </div>
              <div>
                <div className="flex items-center justify-between text-[9px] leading-none mb-0.5 text-cyan-200">
                  <span>Energía</span>
                  <span className="font-mono tabular-nums">{stamina}</span>
                </div>
                <div className="h-1 w-full overflow-hidden rounded-full bg-slate-800">
                  <div
                    className="h-full bg-cyan-400 transition-[width] duration-150"
                    style={{ width: `${staminaPct}%` }}
                  />
                </div>
              </div>
            </div>

            {/* Arma equipada y munición en línea discreta */}
            <div className="flex items-center justify-between gap-1.5 border-t border-slate-800/90 pt-1 text-[10px]">
              <span className="truncate font-medium text-slate-200">
                {activeWeaponTitle}
              </span>
              {effectiveSlot === 'SLOT_1' && equippedFirearm ? (
                <span className="font-mono tabular-nums text-cyan-300 shrink-0">
                  {isReloading
                    ? `Rec ${(localPlayer.pilotReloadRemainingMs / 1000).toFixed(1)}s`
                    : `${localPlayer.pilotMagAmmo}/${equippedFirearm.magazineSize}`}
                </span>
              ) : (
                <span className="font-mono text-[9px] text-amber-300 shrink-0">
                  {effectiveSlot === 'SLOT_2' ? 'Melee' : 'Puños'}
                </span>
              )}
            </div>
            {isReloading && (
              <div className="h-1 w-full overflow-hidden rounded-full bg-slate-800">
                <div
                  className="h-full bg-cyan-400 transition-[width] duration-100"
                  style={{ width: `${reloadProgressPct}%` }}
                />
              </div>
            )}

            {/* Estado secundario (Incapacitación o Combo 4 golpes) */}
            {(isIncapacitated || localPlayer.pilotComboStep > 0) && (
              <div className="flex items-center justify-between gap-1 text-[9px] font-mono tabular-nums text-amber-300">
                <span className="truncate">
                  {isIncapacitated
                    ? `Reanimando · ${recoverySecs}s`
                    : localPlayer.pilotComboStep >= 4
                      ? '★ GOLPE FUERTE'
                      : `Combo ${localPlayer.pilotComboStep}/4`}
                </span>
                {!isIncapacitated && (
                  <span className="flex items-center gap-0.5 shrink-0">
                    {[1, 2, 3, 4].map((step) => (
                      <span
                        key={step}
                        className={`h-1.5 rounded-sm ${
                          step === 4 ? 'w-3' : 'w-1.5'
                        } ${
                          localPlayer.pilotComboStep >= step
                            ? step === 4
                              ? 'bg-amber-300'
                              : 'bg-cyan-300'
                            : 'bg-slate-700'
                        }`}
                      />
                    ))}
                  </span>
                )}
              </div>
            )}
          </div>
        </aside>

        {/* Aviso breve de cambio de arma (rueda / ranura) */}
        {weaponSwitchToast && (
          <div
            key={weaponSwitchToast.timestampMs}
            className="pointer-events-none fixed top-14 left-1/2 -translate-x-1/2 z-20 rounded-lg border border-cyan-400/70 bg-slate-950/92 px-3 py-1.5 shadow-xl backdrop-blur-md flex items-center gap-2 transition-all duration-150"
          >
            <span className="text-xs" aria-hidden="true">
              {weaponSwitchToast.iconKind === 'RANGED'
                ? '⌖'
                : weaponSwitchToast.iconKind === 'MELEE'
                  ? '⚔'
                  : '✦'}
            </span>
            <span className="text-[11px] font-semibold text-cyan-100 whitespace-nowrap">
              {weaponSwitchToast.weaponName}
            </span>
          </div>
        )}

        {/* Tira ultra-compacta inferior solo si se usa mando físico en pantalla compacta sin controles táctiles */}
        {!isTouchControlsVisible && (
          <div className="pointer-events-none fixed bottom-2 left-1/2 -translate-x-1/2 z-15">
            <div className="rounded-lg border border-slate-700/80 bg-slate-950/90 px-3 py-1 text-[10px] font-mono tabular-nums text-slate-200 backdrop-blur-md flex items-center gap-2.5 whitespace-nowrap">
              <span className={isParrying ? 'text-amber-300' : 'text-slate-300'}>
                Parry: {isParrying ? 'Activo' : formatCooldownSec(parryCooldownMs)}
              </span>
              <span className="text-slate-600" aria-hidden="true">
                ·
              </span>
              <span className={isDodging ? 'text-cyan-300' : 'text-slate-300'}>
                Esquiva: {isDodging ? 'Dash' : formatCooldownSec(dodgeCooldownMs)}
              </span>
              <span className="text-slate-600" aria-hidden="true">
                ·
              </span>
              <span className={isBlocking ? 'text-sky-300' : 'text-slate-400'}>
                Bloqueo: {isBlocking ? 'Activo' : 'Listo'}
              </span>
            </div>
          </div>
        )}
      </>
    );
  }

  // ===========================================================================
  // MODO ESCRITORIO: 3 zonas periféricas limpias (0 elementos en el centro)
  //  - Zona 1 (Superior izquierda): Salud, Escudo personal, Energía y estado
  //  - Zona 2 (Inferior izquierda): Arma equipada, munición, recarga y ranuras
  //  - Zona 3 (Inferior central compacta): Habilidades y enfriamientos
  // ===========================================================================
  return (
    <div
      aria-label="HUD de combate terrestre del piloto"
      className="pointer-events-none fixed inset-0 z-15 select-none"
    >
      {/* ZONA 1 — Esquina superior izquierda: Salud, Escudo, Energía y estado secundario */}
      <aside className="pointer-events-auto fixed top-12 left-3 w-64 rounded-lg border border-slate-700/75 bg-slate-950/88 px-3 py-2.5 shadow-[0_10px_28px_rgba(2,6,23,0.75)] backdrop-blur-md">
        <div className="flex items-center justify-between gap-2 pb-1.5 border-b border-slate-800/90">
          <div className="flex items-center gap-1.5 min-w-0 text-[11px]">
            <span className="font-semibold text-slate-100 whitespace-nowrap">
              Piloto EVA
            </span>
            <span className="text-slate-600" aria-hidden="true">
              ·
            </span>
            <span className="text-cyan-300/90 truncate">{currentSpaceLabel}</span>
          </div>
          {onHideHud && (
            <button
              type="button"
              onClick={onHideHud}
              title="Ocultar HUD (Tecla V)"
              className="rounded px-1.5 py-0.5 text-[10px] font-mono text-slate-400 hover:bg-slate-800 hover:text-slate-100 transition-colors cursor-pointer shrink-0"
            >
              [V]
            </button>
          )}
        </div>

        {/* Barra de Salud */}
        <div className="mt-2">
          <div className="flex items-baseline justify-between gap-2 text-[11px] mb-1">
            <span
              className={`font-semibold ${
                isIncapacitated || isCriticalHp
                  ? 'text-rose-300'
                  : 'text-emerald-300'
              }`}
            >
              Salud · {hpStateText}
            </span>
            <span className="font-mono tabular-nums text-slate-100">
              {hp}/{maxHp}
            </span>
          </div>
          <div className="h-2 w-full overflow-hidden rounded-sm bg-slate-800/95">
            <div
              className={`h-full transition-[width] duration-150 ${
                isIncapacitated
                  ? 'bg-rose-500 animate-pulse'
                  : hpRatio > 0.55
                    ? 'bg-emerald-400'
                    : hpRatio > 0.3
                      ? 'bg-amber-400'
                      : 'bg-rose-500'
              }`}
              style={{ width: `${hpPct}%` }}
            />
          </div>
        </div>

        {/* Barra de Escudo / Defensa personal */}
        <div className="mt-2">
          <div className="flex items-baseline justify-between gap-2 text-[10px] mb-1">
            <span className="text-sky-200 truncate">
              {equippedShield?.name ?? 'Escudo EVA'}
            </span>
            <span
              className={`font-mono tabular-nums shrink-0 ${
                isParrying
                  ? 'text-amber-300 font-semibold'
                  : isBlocking
                    ? 'text-sky-300 font-semibold'
                    : 'text-teal-300'
              }`}
            >
              {shieldStateText}
            </span>
          </div>
          <div className="h-1.5 w-full overflow-hidden rounded-sm bg-slate-800/95">
            <div
              className={`h-full transition-[width] duration-150 ${
                isParrying
                  ? 'bg-amber-300'
                  : isBlocking
                    ? 'bg-sky-400'
                    : 'bg-teal-400/85'
              }`}
              style={{ width: `${shieldEffectivePct}%` }}
            />
          </div>
        </div>

        {/* Barra de Energía Táctica */}
        <div className="mt-2">
          <div className="flex items-baseline justify-between gap-2 text-[10px] mb-1">
            <span className="text-cyan-200/90">Energía táctica</span>
            <span className="font-mono tabular-nums text-cyan-200">
              {stamina}/{maxStamina}
            </span>
          </div>
          <div className="h-1.5 w-full overflow-hidden rounded-sm bg-slate-800/95">
            <div
              className="h-full bg-cyan-400 transition-[width] duration-150"
              style={{ width: `${staminaPct}%` }}
            />
          </div>
        </div>

        {/* Información secundaria ordenada */}
        <div className="mt-2 pt-1.5 border-t border-slate-800/85 flex flex-wrap items-center justify-between gap-x-2 gap-y-0.5 text-[10px] text-slate-400 font-mono tabular-nums">
          <span>
            {animLabel}
            {localPlayer.pilotComboStep > 0
              ? ` · Combo ${localPlayer.pilotComboStep}/4`
              : ''}
            {localPlayer.medkitsCount > 0
              ? ` · Botiquín x${localPlayer.medkitsCount}`
              : ''}
          </span>
          <span className={isShipPassivelyRepairing ? 'text-emerald-300' : 'text-slate-400'}>
            {assignedBayCode} {shipHp}/{shipMaxHp}
            {isShipPassivelyRepairing ? ' (+)' : ''}
          </span>
        </div>
      </aside>

      {/* Aviso breve animado al cambiar arma con rueda del ratón o teclas 1/2/3 */}
      {weaponSwitchToast && (
        <div
          key={weaponSwitchToast.timestampMs}
          className="pointer-events-none fixed bottom-[5.4rem] left-3 z-20 rounded-lg border border-cyan-400/75 bg-slate-950/94 px-3 py-1.5 shadow-[0_8px_24px_rgba(6,182,212,0.28)] backdrop-blur-md flex items-center gap-2 transition-transform duration-150"
        >
          <span
            className={`w-6 h-6 rounded-md flex items-center justify-center text-xs font-bold border ${
              weaponSwitchToast.iconKind === 'RANGED'
                ? 'border-cyan-400/60 bg-cyan-950/80 text-cyan-200'
                : weaponSwitchToast.iconKind === 'MELEE'
                  ? 'border-fuchsia-400/60 bg-fuchsia-950/80 text-fuchsia-200'
                  : 'border-amber-400/60 bg-amber-950/80 text-amber-200'
            }`}
            aria-hidden="true"
          >
            {weaponSwitchToast.iconKind === 'RANGED'
              ? '⌖'
              : weaponSwitchToast.iconKind === 'MELEE'
                ? '⚔'
                : '✦'}
          </span>
          <div className="leading-tight">
            <div className="text-[11px] font-semibold text-slate-50 whitespace-nowrap">
              {weaponSwitchToast.weaponName}
            </div>
            <div className="text-[9px] font-mono text-cyan-300/90 whitespace-nowrap">
              Rueda · 1/2/3
            </div>
          </div>
        </div>
      )}

      {/* ZONA 2 — Esquina inferior izquierda: Arma equipada, munición, recarga y selector de ranura */}
      <aside className="pointer-events-auto fixed bottom-3 left-3 w-64 rounded-lg border border-slate-700/75 bg-slate-950/88 px-3 py-2.5 shadow-[0_10px_28px_rgba(2,6,23,0.75)] backdrop-blur-md">
        <div className="flex items-baseline justify-between gap-2">
          <div className="min-w-0">
            <div className="text-[10px] text-slate-400">
              {effectiveSlot === 'SLOT_1'
                ? 'Arma de fuego'
                : effectiveSlot === 'SLOT_2'
                  ? 'Cuerpo a cuerpo'
                  : 'Postura táctica'}
            </div>
            <div className="truncate text-xs font-semibold text-slate-50">
              {activeWeaponTitle}
            </div>
          </div>

          {effectiveSlot === 'SLOT_1' && equippedFirearm ? (
            <div className="text-right shrink-0">
              <div className="font-mono tabular-nums text-sm font-bold leading-none text-cyan-300">
                {localPlayer.pilotMagAmmo}
                <span className="text-[11px] font-normal text-slate-400">
                  /{equippedFirearm.magazineSize}
                </span>
              </div>
              <div className="font-mono tabular-nums text-[10px] text-slate-400 mt-0.5">
                Res. {localPlayer.configuredAmmoReserve}
              </div>
            </div>
          ) : effectiveSlot === 'SLOT_2' && equippedMelee ? (
            <div className="text-right font-mono tabular-nums text-[11px] text-fuchsia-300 shrink-0">
              {equippedMelee.lightDamage}/{equippedMelee.heavyDamage} DMG
            </div>
          ) : (
            <div className="text-right font-mono tabular-nums text-[11px] text-amber-300 shrink-0">
              Puños · Patada
            </div>
          )}
        </div>

        {/* Barra de recarga / munición + botón discreto de recarga */}
        {effectiveSlot === 'SLOT_1' && equippedFirearm && (
          <div className="mt-1.5 space-y-1">
            <div className="flex items-center justify-between gap-2 text-[10px] text-slate-400">
              <span className="truncate">{equippedAmmo.name}</span>
              <button
                type="button"
                onClick={() => onCombatAction('RELOAD')}
                disabled={isReloading || isIncapacitated}
                className="font-mono text-[10px] text-cyan-300 hover:text-cyan-100 disabled:text-slate-500 transition-colors cursor-pointer whitespace-nowrap shrink-0"
              >
                {isReloading
                  ? `Recargando ${(localPlayer.pilotReloadRemainingMs / 1000).toFixed(1)}s`
                  : '[R] Recargar'}
              </button>
            </div>
            <div className="h-1 w-full overflow-hidden rounded-full bg-slate-800">
              <div
                className={`h-full transition-[width] duration-100 ${
                  isReloading
                    ? 'bg-amber-400'
                    : localPlayer.pilotMagAmmo <= 2
                      ? 'bg-rose-400'
                      : 'bg-cyan-400'
                }`}
                style={{
                  width: `${
                    isReloading
                      ? reloadProgressPct
                      : Math.round(
                          (localPlayer.pilotMagAmmo /
                            Math.max(1, equippedFirearm.magazineSize)) *
                            100
                        )
                  }%`,
                }}
              />
            </div>
          </div>
        )}

        {/* Selector segmentado compacto de las 3 ranuras + señal de rueda */}
        <div className="mt-2 pt-1.5 border-t border-slate-800/85 space-y-1">
          <div className="flex items-center justify-between text-[9px] font-mono text-slate-400">
            <span>Armas equipadas</span>
            <span className="text-cyan-300/85">⇅ Rueda</span>
          </div>
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={() => onCombatAction('SWITCH_SLOT', 'SLOT_1')}
              className={`flex-1 rounded px-1.5 py-1 text-[10px] font-medium transition-colors cursor-pointer whitespace-nowrap truncate ${
                effectiveSlot === 'SLOT_1'
                  ? 'bg-cyan-500/20 text-cyan-200 border border-cyan-400/55'
                  : 'bg-slate-900/80 text-slate-400 border border-slate-800 hover:text-slate-200'
              }`}
              title={equippedFirearm ? `[1] ${equippedFirearm.name}` : '[1] Sin arma de fuego'}
            >
              ⌖ 1
            </button>
            <button
              type="button"
              onClick={() => onCombatAction('SWITCH_SLOT', 'SLOT_2')}
              className={`flex-1 rounded px-1.5 py-1 text-[10px] font-medium transition-colors cursor-pointer whitespace-nowrap truncate ${
                effectiveSlot === 'SLOT_2'
                  ? 'bg-fuchsia-500/20 text-fuchsia-200 border border-fuchsia-400/55'
                  : 'bg-slate-900/80 text-slate-400 border border-slate-800 hover:text-slate-200'
              }`}
              title={equippedMelee ? `[2] ${equippedMelee.name}` : '[2] Sin arma melee'}
            >
              ⚔ 2
            </button>
            <button
              type="button"
              onClick={() => onCombatAction('SWITCH_SLOT', 'UNARMED')}
              className={`flex-1 rounded px-1.5 py-1 text-[10px] font-medium transition-colors cursor-pointer whitespace-nowrap truncate ${
                effectiveSlot === 'UNARMED'
                  ? 'bg-amber-500/20 text-amber-200 border border-amber-400/55'
                  : 'bg-slate-900/80 text-slate-400 border border-slate-800 hover:text-slate-200'
              }`}
              title="[3] Combate desarmado"
            >
              ✦ 3
            </button>
            {onOpenArsenal && (
              <button
                type="button"
                onClick={onOpenArsenal}
                className="rounded px-1.5 py-1 text-[10px] font-medium text-amber-300 border border-amber-500/40 bg-amber-950/50 hover:bg-amber-900/50 transition-colors cursor-pointer whitespace-nowrap shrink-0"
                title="Abrir terminal del Arsenal"
              >
                Arsenal
              </button>
            )}
          </div>
        </div>
      </aside>

      {/* Indicador discreto de Combo de 4 golpes (1 → 2 → 3 → ★ GOLPE FUERTE) */}
      {(effectiveSlot !== 'SLOT_1' || localPlayer.pilotComboStep > 0) && (
        <div className="pointer-events-none fixed bottom-[4.35rem] left-1/2 -translate-x-1/2 flex items-center gap-2 rounded-md border border-slate-700/75 bg-slate-950/88 px-2.5 py-1 backdrop-blur-md">
          <span className="text-[9px] font-mono uppercase tracking-wider text-slate-400">
            Combo
          </span>
          <div className="flex items-center gap-1">
            {[1, 2, 3, 4].map((step) => {
              const reached = localPlayer.pilotComboStep >= step;
              const isFinisher = step === 4;
              return (
                <span
                  key={step}
                  className={`flex items-center justify-center rounded-sm text-[9px] font-mono font-bold transition-transform duration-150 ${
                    isFinisher ? 'px-1.5 h-4' : 'w-4 h-4'
                  } ${
                    reached
                      ? isFinisher
                        ? 'bg-amber-400 text-slate-950 scale-105 shadow-[0_0_10px_rgba(251,191,36,0.55)]'
                        : 'bg-cyan-400 text-slate-950'
                      : isFinisher
                        ? 'bg-slate-800/90 text-amber-300/60 border border-amber-500/30'
                        : 'bg-slate-800/90 text-slate-500'
                  }`}
                >
                  {isFinisher ? '★' : step}
                </span>
              );
            })}
          </div>
          {localPlayer.pilotComboStep === 3 && (
            <span className="text-[9px] font-mono font-bold text-amber-300 whitespace-nowrap">
              Siguiente: ★ Fuerte
            </span>
          )}
          {localPlayer.pilotComboStep >= 4 && (
            <span className="text-[9px] font-mono font-bold text-amber-300 whitespace-nowrap">
              ★ GOLPE FUERTE
            </span>
          )}
        </div>
      )}

      {/* ZONA 3 — Borde inferior central discreto: Habilidades y enfriamientos (sin tapar al personaje) */}
      <div className="pointer-events-auto fixed bottom-3 left-1/2 -translate-x-1/2 flex items-center gap-1.5 rounded-lg border border-slate-700/75 bg-slate-950/86 px-2 py-1.5 shadow-[0_8px_24px_rgba(2,6,23,0.75)] backdrop-blur-md">
        <button
          type="button"
          onClick={() => onCombatAction('ATTACK_LIGHT')}
          disabled={isIncapacitated}
          className="flex flex-col items-center justify-center rounded-md border border-slate-700/80 bg-slate-900/85 px-2.5 py-1 min-w-[66px] hover:border-cyan-400/60 disabled:opacity-40 transition-colors cursor-pointer"
          title="Clic izquierdo: Disparar o combo de 4 golpes"
        >
          <span className="text-[9px] font-mono text-cyan-300 leading-none">
            Clic Izq
          </span>
          <span className="text-[10px] font-medium text-slate-100 leading-tight mt-0.5 whitespace-nowrap">
            {effectiveSlot === 'SLOT_1' && equippedFirearm ? 'Disparar' : 'Ligero'}
          </span>
        </button>

        <button
          type="button"
          onClick={() => onCombatAction('ATTACK_HEAVY')}
          disabled={isIncapacitated}
          className="flex flex-col items-center justify-center rounded-md border border-slate-700/80 bg-slate-900/85 px-2.5 py-1 min-w-[62px] hover:border-fuchsia-400/60 disabled:opacity-40 transition-colors cursor-pointer"
          title="Q o Espacio: Golpe pesado"
        >
          <span className="text-[9px] font-mono text-fuchsia-300 leading-none">
            Q / Esp
          </span>
          <span className="text-[10px] font-medium text-slate-100 leading-tight mt-0.5 whitespace-nowrap">
            Pesado
          </span>
        </button>

        <button
          type="button"
          onClick={() => onCombatAction('ATTACK_KICK')}
          disabled={isIncapacitated}
          className="flex flex-col items-center justify-center rounded-md border border-slate-700/80 bg-slate-900/85 px-2.5 py-1 min-w-[58px] hover:border-amber-400/60 disabled:opacity-40 transition-colors cursor-pointer"
          title="C o V: Patada táctica"
        >
          <span className="text-[9px] font-mono text-amber-300 leading-none">
            C / V
          </span>
          <span className="text-[10px] font-medium text-slate-100 leading-tight mt-0.5 whitespace-nowrap">
            Patada
          </span>
        </button>

        <div className="h-7 w-px bg-slate-800 mx-0.5" aria-hidden="true" />

        {/* Bloqueo Frontal [Clic Der] */}
        <div
          className={`flex flex-col items-center justify-center rounded-md border px-2.5 py-1 min-w-[64px] transition-colors ${
            isBlocking
              ? 'border-sky-400 bg-sky-950/75 text-sky-100'
              : 'border-slate-800 bg-slate-900/75 text-slate-300'
          }`}
          title="Mantén Clic Derecho para bloqueo frontal"
        >
          <span className="text-[9px] font-mono text-sky-300 leading-none">
            Clic Der
          </span>
          <span className="text-[10px] font-medium leading-tight mt-0.5 whitespace-nowrap">
            {isBlocking ? 'Bloqueando' : 'Bloqueo'}
          </span>
        </div>

        {/* Parry [E] con barra de enfriamiento */}
        <button
          type="button"
          onClick={() => onCombatAction('PARRY')}
          disabled={isIncapacitated || parryCooldownMs > 0}
          className={`relative overflow-hidden flex flex-col items-center justify-center rounded-md border px-2.5 py-1 min-w-[64px] transition-colors cursor-pointer disabled:cursor-default ${
            isParrying
              ? 'border-amber-300 bg-amber-900/75 text-amber-100'
              : parryCooldownMs > 0
                ? 'border-slate-800 bg-slate-900/60 text-slate-400'
                : 'border-slate-700/80 bg-slate-900/85 text-slate-100 hover:border-amber-400/60'
          }`}
          title="Tecla E: Parada electromagnética (Parry)"
        >
          {parryCooldownMs > 0 && (
            <span
              className="absolute inset-x-0 bottom-0 h-0.5 bg-amber-400/75"
              style={{ width: `${Math.round((1 - parryCooldownRatio) * 100)}%` }}
            />
          )}
          <span className="text-[9px] font-mono text-amber-300 leading-none">
            [E] Parry
          </span>
          <span className="text-[10px] font-mono tabular-nums font-medium leading-tight mt-0.5 whitespace-nowrap">
            {isParrying ? 'Activo' : formatCooldownSec(parryCooldownMs)}
          </span>
        </button>

        {/* Esquiva [Shift] con barra de enfriamiento */}
        <button
          type="button"
          onClick={() => onCombatAction('DODGE')}
          disabled={isIncapacitated || dodgeCooldownMs > 0}
          className={`relative overflow-hidden flex flex-col items-center justify-center rounded-md border px-2.5 py-1 min-w-[68px] transition-colors cursor-pointer disabled:cursor-default ${
            isDodging
              ? 'border-cyan-300 bg-cyan-900/75 text-cyan-100'
              : dodgeCooldownMs > 0
                ? 'border-slate-800 bg-slate-900/60 text-slate-400'
                : 'border-slate-700/80 bg-slate-900/85 text-slate-100 hover:border-cyan-400/60'
          }`}
          title="Shift: Esquiva táctica"
        >
          {dodgeCooldownMs > 0 && (
            <span
              className="absolute inset-x-0 bottom-0 h-0.5 bg-cyan-400/75"
              style={{ width: `${Math.round((1 - dodgeCooldownRatio) * 100)}%` }}
            />
          )}
          <span className="text-[9px] font-mono text-cyan-300 leading-none">
            [Shift]
          </span>
          <span className="text-[10px] font-mono tabular-nums font-medium leading-tight mt-0.5 whitespace-nowrap">
            {isDodging ? 'Evadiendo' : formatCooldownSec(dodgeCooldownMs)}
          </span>
        </button>
      </div>
    </div>
  );
};
