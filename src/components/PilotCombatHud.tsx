import React from 'react';
import {
  getPilotAmmoCombatModifierById,
  getPilotFirearmCombatSpecById,
  getPilotMeleeWeaponById,
  getPilotUnarmedAttackById,
  type PilotWeaponSlotId,
} from '../../shared/config/PilotCombatConfig';
import { type PilotCombatActionKind } from '../../shared/protocol/GameProtocol';
import type { OnlinePlayerSnapshot } from '../network/ColyseusClient';

interface PilotCombatHudProps {
  localPlayer: OnlinePlayerSnapshot | null;
  onCombatAction: (
    action: PilotCombatActionKind,
    targetSlot?: PilotWeaponSlotId
  ) => void;
  onOpenArsenal?: () => void;
}

export const PilotCombatHud: React.FC<PilotCombatHudProps> = ({
  localPlayer,
  onCombatAction,
  onOpenArsenal,
}) => {
  if (!localPlayer || localPlayer.controlMode !== 'PILOT') {
    return null;
  }

  const hp = Math.max(0, Math.round(localPlayer.pilotCurrentHp));
  const maxHp = Math.max(1, Math.round(localPlayer.pilotMaxHp));
  const hpRatio = Math.max(0, Math.min(1, hp / maxHp));

  const stamina = Math.max(0, Math.round(localPlayer.pilotStamina));
  const maxStamina = Math.max(1, Math.round(localPlayer.pilotMaxStamina));
  const staminaRatio = Math.max(0, Math.min(1, stamina / maxStamina));

  const equippedFirearm = localPlayer.equippedWeaponId
    ? getPilotFirearmCombatSpecById(localPlayer.equippedWeaponId)
    : null;

  const equippedMelee = localPlayer.equippedMeleeId
    ? getPilotMeleeWeaponById(localPlayer.equippedMeleeId)
    : null;

  const equippedAmmo = getPilotAmmoCombatModifierById(
    localPlayer.configuredAmmoType
  );

  const unarmedLight = getPilotUnarmedAttackById('UNARMED_LIGHT_PUNCH');
  const unarmedHeavy = getPilotUnarmedAttackById('UNARMED_HEAVY_STRIKE');
  const unarmedKick = getPilotUnarmedAttackById('UNARMED_KICK');

  const activeSlot = localPlayer.activePilotWeaponSlot ?? 'SLOT_1';
  const isReloading = localPlayer.pilotReloadRemainingMs > 0;
  const isIncapacitated = localPlayer.pilotIncapacitated;
  const recoverySecs = Math.max(
    0,
    Math.ceil(localPlayer.pilotRecoveryRemainingMs / 1000)
  );

  const isDodging = localPlayer.pilotDodgeRemainingMs > 0;
  const dodgeCooldownSecs = (
    localPlayer.pilotDodgeCooldownRemainingMs / 1000
  ).toFixed(1);
  const isParrying = localPlayer.parryStatus === 'WINDOW_ACTIVE';
  const parryCooldownSecs = (
    localPlayer.parryCooldownRemainingMs / 1000
  ).toFixed(1);

  return (
    <div className="pointer-events-none fixed inset-x-0 bottom-3 z-20 flex flex-col items-center px-3">
      <div className="pointer-events-auto w-full max-w-3xl rounded-xl border border-cyan-500/35 bg-slate-950/88 px-3.5 py-2.5 shadow-[0_12px_36px_rgba(2,6,23,0.85)] backdrop-blur-md">
        {/* Top status row: Pilot Integrity, Tactical Energy, Combat State & Combo */}
        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-12 sm:items-center">
          {/* Pilot HP */}
          <div className="sm:col-span-4">
            <div className="mb-1 flex items-center justify-between text-[10px] font-bold uppercase tracking-wider">
              <span className="text-emerald-300">Salud Piloto</span>
              <span className="font-mono text-white">
                {hp} / {maxHp} HP
              </span>
            </div>
            <div className="h-2 w-full overflow-hidden rounded-full bg-slate-800/90 p-0.5">
              <div
                className={`h-full rounded-full transition-all duration-150 ${
                  isIncapacitated
                    ? 'bg-rose-600 animate-pulse'
                    : hpRatio > 0.5
                      ? 'bg-emerald-400'
                      : hpRatio > 0.25
                        ? 'bg-amber-400'
                        : 'bg-rose-500'
                }`}
                style={{ width: `${Math.round(hpRatio * 100)}%` }}
              />
            </div>
          </div>

          {/* Pilot Tactical Energy / Stamina */}
          <div className="sm:col-span-4">
            <div className="mb-1 flex items-center justify-between text-[10px] font-bold uppercase tracking-wider">
              <span className="text-cyan-300">Energía Táctica</span>
              <span className="font-mono text-white">
                {stamina} / {maxStamina} EN
              </span>
            </div>
            <div className="h-2 w-full overflow-hidden rounded-full bg-slate-800/90 p-0.5">
              <div
                className="h-full rounded-full bg-cyan-400 transition-all duration-150"
                style={{ width: `${Math.round(staminaRatio * 100)}%` }}
              />
            </div>
          </div>

          {/* Combat State / Combo / Survival Pill */}
          <div className="flex flex-wrap items-center justify-between gap-1.5 sm:col-span-4 sm:justify-end">
            {isIncapacitated ? (
              <span className="rounded border border-rose-500/60 bg-rose-950/80 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider text-rose-200 animate-pulse">
                INCAPACITADO · REANIMANDO ({recoverySecs}s)
              </span>
            ) : (
              <span className="rounded border border-emerald-500/40 bg-emerald-950/50 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider text-emerald-300">
                ESTADO: {localPlayer.pilotAnimState || 'OPERATIVO'}
              </span>
            )}

            {localPlayer.pilotComboStep > 0 && (
              <span className="rounded border border-amber-400/60 bg-amber-950/75 px-2 py-0.5 text-[10px] font-extrabold uppercase tracking-wider text-amber-300">
                COMBO {localPlayer.pilotComboStep}/3
              </span>
            )}
          </div>
        </div>

        {/* Middle row: Two Simultaneous Weapon Slots + Unarmed fallback */}
        <div className="mt-2.5 grid grid-cols-1 gap-2 sm:grid-cols-3">
          {/* Slot 1: Firearm */}
          <div
            onClick={() => onCombatAction('SWITCH_SLOT', 'SLOT_1')}
            role="button"
            tabIndex={0}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                onCombatAction('SWITCH_SLOT', 'SLOT_1');
              }
            }}
            className={`cursor-pointer rounded-lg border px-2.5 py-1.5 text-left transition ${
              activeSlot === 'SLOT_1'
                ? 'border-cyan-400 bg-cyan-950/45 shadow-[0_0_14px_rgba(34,211,238,0.2)]'
                : 'border-slate-800 bg-slate-900/70 hover:border-slate-700'
            }`}
          >
            <div className="flex items-center justify-between gap-1">
              <span className="text-[10px] font-bold uppercase tracking-wider text-cyan-300">
                [1] Ranura 1 · Fuego
              </span>
              {activeSlot === 'SLOT_1' && (
                <span className="rounded bg-cyan-500/20 px-1.5 py-0.2 text-[9px] font-bold uppercase text-cyan-200">
                  ACTIVA
                </span>
              )}
            </div>
            {equippedFirearm ? (
              <div className="mt-0.5 flex items-baseline justify-between gap-1">
                <div className="truncate text-xs font-bold text-white">
                  {equippedFirearm.name}
                </div>
                <div className="font-mono text-xs font-bold text-cyan-300">
                  {localPlayer.pilotMagAmmo}/{equippedFirearm.magazineSize}{' '}
                  <span className="text-[10px] text-slate-400">
                    ({localPlayer.configuredAmmoReserve})
                  </span>
                </div>
              </div>
            ) : (
              <div className="mt-0.5 text-xs italic text-slate-400">
                Sin arma de fuego → Desarmado
              </div>
            )}
            <div className="mt-0.5 flex items-center justify-between text-[10px] text-slate-400">
              <span className="truncate">{equippedAmmo.name}</span>
              {equippedFirearm && (
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    onCombatAction('RELOAD');
                  }}
                  disabled={isReloading || isIncapacitated}
                  className="rounded border border-cyan-500/40 bg-cyan-950/60 px-1.5 py-0.2 text-[9px] font-semibold uppercase text-cyan-200 hover:bg-cyan-900/70 disabled:opacity-40"
                >
                  {isReloading
                    ? `Recargando ${(localPlayer.pilotReloadRemainingMs / 1000).toFixed(1)}s`
                    : '[R] Recargar'}
                </button>
              )}
            </div>
          </div>

          {/* Slot 2: Melee Weapon */}
          <div
            onClick={() => onCombatAction('SWITCH_SLOT', 'SLOT_2')}
            role="button"
            tabIndex={0}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                onCombatAction('SWITCH_SLOT', 'SLOT_2');
              }
            }}
            className={`cursor-pointer rounded-lg border px-2.5 py-1.5 text-left transition ${
              activeSlot === 'SLOT_2'
                ? 'border-fuchsia-400 bg-fuchsia-950/45 shadow-[0_0_14px_rgba(232,121,249,0.2)]'
                : 'border-slate-800 bg-slate-900/70 hover:border-slate-700'
            }`}
          >
            <div className="flex items-center justify-between gap-1">
              <span className="text-[10px] font-bold uppercase tracking-wider text-fuchsia-300">
                [2] Ranura 2 · Cuerpo a Cuerpo
              </span>
              {activeSlot === 'SLOT_2' && (
                <span className="rounded bg-fuchsia-500/20 px-1.5 py-0.2 text-[9px] font-bold uppercase text-fuchsia-200">
                  ACTIVA
                </span>
              )}
            </div>
            {equippedMelee ? (
              <>
                <div className="mt-0.5 flex items-baseline justify-between gap-1">
                  <div className="truncate text-xs font-bold text-white">
                    {equippedMelee.name}
                  </div>
                  <div className="font-mono text-[10px] font-semibold text-fuchsia-300">
                    {equippedMelee.lightDamage}/{equippedMelee.heavyDamage} DMG
                  </div>
                </div>
                <div className="mt-0.5 flex items-center justify-between text-[10px] text-slate-400">
                  <span>Alcance {equippedMelee.rangePx}px</span>
                  <span>
                    {equippedMelee.canParry
                      ? `Parry +${equippedMelee.parryWindowBonusMs}ms`
                      : 'Sin Parry'}
                  </span>
                </div>
              </>
            ) : (
              <>
                <div className="mt-0.5 text-xs italic text-slate-400">
                  Sin arma melee → Desarmado
                </div>
                <div className="mt-0.5 text-[10px] text-slate-500">
                  Usa puños, golpe pesado y patada
                </div>
              </>
            )}
          </div>

          {/* Unarmed Stance / Quick Fallback */}
          <div
            onClick={() => onCombatAction('SWITCH_SLOT', 'UNARMED')}
            role="button"
            tabIndex={0}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                onCombatAction('SWITCH_SLOT', 'UNARMED');
              }
            }}
            className={`cursor-pointer rounded-lg border px-2.5 py-1.5 text-left transition ${
              activeSlot === 'UNARMED' ||
              (activeSlot === 'SLOT_1' && !equippedFirearm) ||
              (activeSlot === 'SLOT_2' && !equippedMelee)
                ? 'border-amber-400 bg-amber-950/40 shadow-[0_0_14px_rgba(251,191,36,0.18)]'
                : 'border-slate-800 bg-slate-900/70 hover:border-slate-700'
            }`}
          >
            <div className="flex items-center justify-between gap-1">
              <span className="text-[10px] font-bold uppercase tracking-wider text-amber-300">
                [3] Combate Desarmado
              </span>
              {(activeSlot === 'UNARMED' ||
                (activeSlot === 'SLOT_1' && !equippedFirearm) ||
                (activeSlot === 'SLOT_2' && !equippedMelee)) && (
                <span className="rounded bg-amber-500/20 px-1.5 py-0.2 text-[9px] font-bold uppercase text-amber-200">
                  EN USO
                </span>
              )}
            </div>
            <div className="mt-0.5 flex items-baseline justify-between gap-1">
              <div className="truncate text-xs font-bold text-white">
                Cuerpo a Cuerpo Táctico
              </div>
              <div className="font-mono text-[10px] text-amber-300">
                {unarmedLight.damage}/{unarmedHeavy.damage}/{unarmedKick.damage}{' '}
                DMG
              </div>
            </div>
            <div className="mt-0.5 flex items-center justify-between text-[10px] text-slate-400">
              <span>Combo 3 golpes · Patada [C/V]</span>
              {onOpenArsenal && (
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    onOpenArsenal();
                  }}
                  className="text-[9px] font-semibold uppercase text-amber-300 underline hover:text-amber-200"
                >
                  Arsenal
                </button>
              )}
            </div>
          </div>
        </div>

        {/* Bottom row: Tactical Controls & Live Defensive Cooldowns */}
        <div className="mt-2 flex flex-wrap items-center justify-between gap-1.5 border-t border-slate-800/90 pt-1.5 text-[10px]">
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() => onCombatAction('ATTACK_LIGHT')}
              disabled={isIncapacitated}
              className="rounded border border-slate-700 bg-slate-900/90 px-2 py-0.5 font-semibold text-slate-200 hover:border-cyan-400/50 disabled:opacity-40"
            >
              [Clic Izq]{' '}
              {activeSlot === 'SLOT_1' && equippedFirearm
                ? 'Disparar'
                : 'Ataque Ligero'}
            </button>
            <button
              type="button"
              onClick={() => onCombatAction('ATTACK_HEAVY')}
              disabled={isIncapacitated}
              className="rounded border border-slate-700 bg-slate-900/90 px-2 py-0.5 font-semibold text-slate-200 hover:border-fuchsia-400/50 disabled:opacity-40"
            >
              [Q / Espacio] Golpe Pesado
            </button>
            <button
              type="button"
              onClick={() => onCombatAction('ATTACK_KICK')}
              disabled={isIncapacitated}
              className="rounded border border-slate-700 bg-slate-900/90 px-2 py-0.5 font-semibold text-slate-200 hover:border-amber-400/50 disabled:opacity-40"
            >
              [C / V] Patada
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            {/* Block indicator */}
            <span
              className={`rounded border px-2 py-0.5 font-semibold ${
                localPlayer.pilotIsBlocking
                  ? 'border-sky-400 bg-sky-950/80 text-sky-200'
                  : 'border-slate-800 bg-slate-900/70 text-slate-400'
              }`}
            >
              [Clic Der] Bloqueo Frontal{' '}
              {localPlayer.pilotIsBlocking ? 'ACTIVO' : ''}
            </span>

            {/* Parry indicator */}
            <button
              type="button"
              onClick={() => onCombatAction('PARRY')}
              disabled={
                isIncapacitated || localPlayer.parryCooldownRemainingMs > 0
              }
              className={`rounded border px-2 py-0.5 font-semibold transition ${
                isParrying
                  ? 'border-amber-300 bg-amber-900/80 text-amber-100'
                  : localPlayer.parryCooldownRemainingMs > 0
                    ? 'border-rose-500/40 bg-rose-950/40 text-rose-300'
                    : 'border-slate-700 bg-slate-900/90 text-slate-200 hover:border-amber-400/60'
              }`}
            >
              [E] Parry{' '}
              {isParrying
                ? 'VENTANA ACTIVA'
                : localPlayer.parryCooldownRemainingMs > 0
                  ? `(${parryCooldownSecs}s)`
                  : 'LISTO'}
            </button>

            {/* Dodge indicator */}
            <button
              type="button"
              onClick={() => onCombatAction('DODGE')}
              disabled={
                isIncapacitated || localPlayer.pilotDodgeCooldownRemainingMs > 0
              }
              className={`rounded border px-2 py-0.5 font-semibold transition ${
                isDodging
                  ? 'border-cyan-300 bg-cyan-900/80 text-cyan-100'
                  : localPlayer.pilotDodgeCooldownRemainingMs > 0
                    ? 'border-slate-700 bg-slate-900/50 text-slate-400'
                    : 'border-slate-700 bg-slate-900/90 text-slate-200 hover:border-cyan-400/60'
              }`}
            >
              [Shift] Esquiva{' '}
              {isDodging
                ? 'EVADIENDO'
                : localPlayer.pilotDodgeCooldownRemainingMs > 0
                  ? `(${dodgeCooldownSecs}s)`
                  : 'LISTO'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
