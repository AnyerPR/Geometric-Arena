import React, { useMemo, useState } from 'react';
import {
  CheckCircle2,
  Clock,
  Flame,
  Lock,
  LogOut,
  Shield,
  Sparkles,
  Swords,
} from 'lucide-react';
import {
  DEFAULT_MEDIEVAL_WEAPON_ID,
  GLADIATOR_COLORS,
  GLADIATOR_COLOR_BY_ID,
  MEDIEVAL_HEAVY_ATTACK_UNLOCK_LEVEL,
  MEDIEVAL_PREP_LOBBY_DURATION_MS,
  MEDIEVAL_SPECIAL_SKILL_UNLOCK_LEVEL,
  MEDIEVAL_WEAPONS_CATALOG,
  getMedievalWeaponSpec,
  type GladiatorColorId,
  type MedievalAttackKind,
  type MedievalWeaponId,
} from '../../shared/config/MedievalArenaConfig';
import type {
  MedievalPrepLobbySnapshot,
  MedievalPrepPlayerSlot,
  MedievalPrepUpdateMessage,
} from '../../shared/lobby/PrepLobbyLoadouts';
import { resolvePublicAssetUrl } from '../game/config/UiAssetsConfig';
import { MedievalWeaponAnimationPreview } from './MedievalWeaponAnimationPreview';

export interface MedievalPrepLobbyOverlayProps {
  readonly prepLobby: MedievalPrepLobbySnapshot | null;
  readonly prepRemainingMs: number;
  readonly localSessionId: string;
  readonly onUpdateLoadout: (patch: MedievalPrepUpdateMessage) => void;
  readonly onSetReady: (ready: boolean) => void;
  readonly onLeave: () => void;
}

const GladiatorMatchupCard: React.FC<{
  readonly slot: MedievalPrepPlayerSlot | null;
  readonly isLocal: boolean;
}> = ({ slot, isLocal }) => {
  const colorSpec =
    GLADIATOR_COLOR_BY_ID[slot?.loadout.colorId ?? (isLocal ? 'RED' : 'PURPLE')];
  const weaponSpec = getMedievalWeaponSpec(
    slot?.loadout.weaponId ?? DEFAULT_MEDIEVAL_WEAPON_ID
  );

  return (
    <div
      className={`rounded-xl border p-3 sm:p-3.5 flex items-center justify-between gap-3 ${
        isLocal
          ? 'border-amber-400/50 bg-[#1e140b]/92'
          : 'border-stone-600/55 bg-[#17110c]/90'
      }`}
      data-testid={isLocal ? 'medieval-prep-local-card' : 'medieval-prep-rival-card'}
    >
      <div className="flex items-center gap-3 min-w-0">
        <div
          className="w-11 h-11 rounded-lg border flex items-center justify-center shrink-0 bg-black/45"
          style={{ borderColor: `${colorSpec.hex}88` }}
        >
          <img
            src={resolvePublicAssetUrl(weaponSpec.assetPath)}
            alt={weaponSpec.name}
            className="w-8 h-8 object-contain"
          />
        </div>
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <span
              className="w-2.5 h-2.5 rounded-full shrink-0"
              style={{ backgroundColor: colorSpec.hex }}
            />
            <span className="text-sm font-extrabold text-amber-50 truncate">
              {slot?.name ?? (isLocal ? 'Tu Gladiador' : 'Gladiador Rival')}
            </span>
            <span className="text-[11px] text-stone-400 shrink-0">
              {isLocal ? 'Tú' : 'Rival'}
            </span>
          </div>
          <div className="text-xs text-amber-200/80 truncate mt-0.5">
            {weaponSpec.name}
            <span aria-hidden="true"> · </span>
            Arma Nv.{slot?.loadout.weaponLevel ?? 1}
            <span aria-hidden="true"> · </span>
            Gladiador Nv.{slot?.stats.gladiatorLevel ?? 1}
          </div>
        </div>
      </div>

      <div
        className={`flex items-center gap-1.5 text-xs font-bold shrink-0 ${
          slot?.ready ? 'text-emerald-300' : 'text-amber-300/90'
        }`}
        data-testid={
          isLocal
            ? 'medieval-prep-local-ready-status'
            : 'medieval-prep-rival-ready-status'
        }
      >
        {slot?.ready ? (
          <>
            <CheckCircle2 className="w-4 h-4 text-emerald-400" />
            <span>LISTO</span>
          </>
        ) : (
          <>
            <Clock className="w-3.5 h-3.5 text-amber-300" />
            <span>Preparando</span>
          </>
        )}
      </div>
    </div>
  );
};

export const MedievalPrepLobbyOverlay: React.FC<
  MedievalPrepLobbyOverlayProps
> = ({
  prepLobby,
  prepRemainingMs,
  localSessionId,
  onUpdateLoadout,
  onSetReady,
  onLeave,
}) => {
  const [selectedAbility, setSelectedAbility] =
    useState<MedievalAttackKind>('NORMAL');
  const [playTrigger, setPlayTrigger] = useState(1);
  const [localHint, setLocalHint] = useState<string | null>(null);

  const durationMs = prepLobby?.durationMs ?? MEDIEVAL_PREP_LOBBY_DURATION_MS;
  const effectiveRemainingMs = Math.max(
    0,
    prepRemainingMs > 0 ? prepRemainingMs : (prepLobby?.remainingMs ?? 0)
  );
  const secondsLeft = Math.ceil(effectiveRemainingMs / 1000);
  const progressPct = Math.max(
    0,
    Math.min(100, (effectiveRemainingMs / Math.max(1, durationMs)) * 100)
  );
  const isUrgent = secondsLeft <= 5 && secondsLeft > 0;
  const isLocked = prepLobby?.status === 'LOCKED';

  const localSlot = useMemo(
    () =>
      prepLobby?.players.find((p) => p.sessionId === localSessionId) ??
      prepLobby?.players[0] ??
      null,
    [prepLobby, localSessionId]
  );
  const rivalSlot = useMemo(
    () =>
      prepLobby?.players.find((p) => p.sessionId !== localSlot?.sessionId) ??
      null,
    [prepLobby, localSlot]
  );

  const inventory = prepLobby?.localInventory;
  const ownedWeaponIds = useMemo(
    () =>
      new Set<MedievalWeaponId>(
        inventory?.ownedWeaponIds ?? [DEFAULT_MEDIEVAL_WEAPON_ID]
      ),
    [inventory]
  );

  const currentWeaponId: MedievalWeaponId =
    localSlot?.loadout.weaponId ?? DEFAULT_MEDIEVAL_WEAPON_ID;
  const currentWeaponLevel = localSlot?.loadout.weaponLevel ?? 1;
  const currentColorId: GladiatorColorId = localSlot?.loadout.colorId ?? 'RED';
  const currentWeaponSpec = getMedievalWeaponSpec(currentWeaponId);

  const canHeavy = currentWeaponLevel >= MEDIEVAL_HEAVY_ATTACK_UNLOCK_LEVEL;
  const canSpecial = currentWeaponLevel >= MEDIEVAL_SPECIAL_SKILL_UNLOCK_LEVEL;
  const heavyEnabled = Boolean(localSlot?.loadout.enableHeavyAttack && canHeavy);
  const specialEnabled = Boolean(
    localSlot?.loadout.enableSpecialSkill && canSpecial
  );
  const isLocalReady = Boolean(localSlot?.ready);
  const activeNotice = prepLobby?.notice || localHint;

  const handleSelectWeapon = (weaponId: MedievalWeaponId, owned: boolean) => {
    if (isLocked) return;
    if (!owned) {
      const spec = getMedievalWeaponSpec(weaponId);
      setLocalHint(
        `"${spec.name}" aún no está desbloqueada. Puedes adquirirla con Monedas de Oro en la Tienda Medieval.`
      );
      return;
    }
    setLocalHint(null);
    setSelectedAbility('NORMAL');
    setPlayTrigger((n) => n + 1);
    onUpdateLoadout({ weaponId, focusAbility: 'NORMAL' });
  };

  const handleInspectAbility = (kind: MedievalAttackKind) => {
    setSelectedAbility(kind);
    setPlayTrigger((n) => n + 1);
    if (!isLocked) {
      onUpdateLoadout({ focusAbility: kind });
    }
  };

  const handleToggleAbility = (kind: 'HEAVY' | 'SPECIAL') => {
    if (isLocked) return;
    if (kind === 'HEAVY') {
      if (!canHeavy) {
        setLocalHint(
          `El Ataque Fuerte se desbloquea al subir esta arma a Nv.${MEDIEVAL_HEAVY_ATTACK_UNLOCK_LEVEL}.`
        );
        return;
      }
      setLocalHint(null);
      setSelectedAbility('HEAVY');
      setPlayTrigger((n) => n + 1);
      onUpdateLoadout({
        enableHeavyAttack: !heavyEnabled,
        focusAbility: 'HEAVY',
      });
    } else {
      if (!canSpecial) {
        setLocalHint(
          `La Habilidad Especial se desbloquea al subir esta arma a Nv.${MEDIEVAL_SPECIAL_SKILL_UNLOCK_LEVEL}.`
        );
        return;
      }
      setLocalHint(null);
      setSelectedAbility('SPECIAL');
      setPlayTrigger((n) => n + 1);
      onUpdateLoadout({
        enableSpecialSkill: !specialEnabled,
        focusAbility: 'SPECIAL',
      });
    }
  };

  const handleSelectColor = (colorId: GladiatorColorId) => {
    if (isLocked) return;
    setLocalHint(null);
    onUpdateLoadout({ colorId });
  };

  return (
    <div
      className="pointer-events-auto fixed inset-0 z-40 flex flex-col bg-[#120b06]/96 backdrop-blur-md text-amber-50 overflow-y-auto touch-scroll-y"
      data-testid="medieval-prep-lobby-overlay"
    >
      {/* Cabecera de la Armería del Coliseo */}
      <header className="shrink-0 border-b border-amber-500/30 bg-[#1a1008]/95 px-4 sm:px-6 py-3">
        <div className="mx-auto max-w-6xl flex flex-wrap items-center justify-between gap-3">
          <div className="min-w-0">
            <div className="flex items-center gap-2 text-xs text-amber-300 font-semibold">
              <Swords className="w-4 h-4 shrink-0" />
              <span>Arena Medieval 1 vs 1</span>
              <span className="text-stone-600" aria-hidden="true">
                ·
              </span>
              <span className="text-stone-400">Armería de Preparación</span>
            </div>
            <h1 className="text-base sm:text-xl font-extrabold tracking-tight text-amber-50">
              Elige tu arma y habilidades antes del duelo
            </h1>
          </div>

          {/* Temporizador central autoritativo de 15 s */}
          <div
            className={`flex items-center gap-3 px-4 py-2 rounded-xl border ${
              isLocked
                ? 'border-emerald-400/60 bg-emerald-950/50'
                : isUrgent
                  ? 'border-rose-400/80 bg-rose-950/60 animate-pulse'
                  : 'border-amber-400/50 bg-[#24160b]'
            }`}
            data-testid="medieval-prep-timer"
          >
            <div className="text-right">
              <div className="text-[10px] uppercase tracking-wider text-amber-200/70 font-semibold">
                {isLocked ? 'Confirmado' : 'Inicio en'}
              </div>
              <div className="w-24 sm:w-28 h-1.5 rounded-full bg-stone-800 overflow-hidden mt-1">
                <div
                  className={`h-full transition-all duration-150 ${
                    isLocked
                      ? 'bg-emerald-400'
                      : isUrgent
                        ? 'bg-rose-400'
                        : 'bg-amber-400'
                  }`}
                  style={{ width: `${isLocked ? 100 : progressPct}%` }}
                />
              </div>
            </div>
            <div
              className={`text-2xl sm:text-3xl font-black font-mono-tabular leading-none min-w-[3rem] text-center ${
                isLocked
                  ? 'text-emerald-300'
                  : isUrgent
                    ? 'text-rose-300'
                    : 'text-amber-200'
              }`}
            >
              {isLocked ? '0s' : `${secondsLeft}s`}
            </div>
          </div>

          <button
            type="button"
            onClick={onLeave}
            data-testid="medieval-prep-leave-btn"
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-rose-400/40 bg-rose-950/40 hover:bg-rose-900/55 text-xs font-bold text-rose-200 transition-colors cursor-pointer"
          >
            <LogOut className="w-4 h-4" />
            <span>Salir</span>
          </button>
        </div>
      </header>

      {/* Cuerpo Principal */}
      <main className="flex-1 mx-auto w-full max-w-6xl px-4 sm:px-6 py-4 space-y-4">
        {/* Ambos gladiadores cara a cara */}
        <section className="grid grid-cols-1 md:grid-cols-2 gap-3">
          <GladiatorMatchupCard slot={localSlot} isLocal />
          <GladiatorMatchupCard slot={rivalSlot} isLocal={false} />
        </section>

        {/* Aviso del servidor */}
        {(activeNotice || !prepLobby) && (
          <div
            className="rounded-lg border border-amber-400/50 bg-amber-950/45 px-4 py-2.5 text-xs text-amber-100 flex items-center justify-between gap-3"
            data-testid="medieval-prep-notice"
          >
            <span>
              {activeNotice ||
                'Sincronizando armería y equipamiento con el servidor...'}
            </span>
            {localHint && (
              <button
                type="button"
                onClick={() => setLocalHint(null)}
                className="text-amber-300 hover:text-amber-100 font-semibold shrink-0 cursor-pointer"
              >
                Cerrar
              </button>
            )}
          </div>
        )}

        {/* Espacio principal: Vista previa animada visual + Selección de Armería */}
        <section className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
          {/* Izquierda: Demostración visual de animaciones + estadísticas reales */}
          <div className="lg:col-span-5 space-y-3">
            <MedievalWeaponAnimationPreview
              colorId={currentColorId}
              weaponId={currentWeaponId}
              weaponLevel={currentWeaponLevel}
              selectedAbility={selectedAbility}
              onSelectAbility={handleInspectAbility}
              playTrigger={playTrigger}
            />

            {/* Estadísticas reales calculadas por el servidor */}
            {localSlot && (
              <div
                className="rounded-xl border border-amber-500/25 bg-[#1a1109]/90 p-3.5"
                data-testid="medieval-prep-stats"
              >
                <div className="flex items-center justify-between gap-2 pb-2 border-b border-amber-500/15">
                  <span className="text-xs font-bold text-amber-100">
                    Estadísticas Reales en Combate
                  </span>
                  <span className="text-[11px] text-amber-300/80 font-mono-tabular">
                    {currentWeaponSpec.name} · Nv.{currentWeaponLevel}/25
                  </span>
                </div>
                <div className="grid grid-cols-3 gap-x-3 gap-y-2.5 pt-2.5 text-xs">
                  <div>
                    <div className="text-[10px] text-stone-400">Vida</div>
                    <div className="font-mono-tabular font-bold text-emerald-300">
                      {localSlot.stats.maxHp} HP
                    </div>
                  </div>
                  <div>
                    <div className="text-[10px] text-stone-400">Daño</div>
                    <div className="font-mono-tabular font-bold text-rose-300">
                      {localSlot.stats.damagePerHit}
                    </div>
                  </div>
                  <div>
                    <div className="text-[10px] text-stone-400">Defensa</div>
                    <div className="font-mono-tabular font-bold text-sky-300">
                      {localSlot.stats.defenseReductionPct}%
                    </div>
                  </div>
                  <div>
                    <div className="text-[10px] text-stone-400">Cadencia</div>
                    <div className="font-mono-tabular font-bold text-amber-200">
                      {localSlot.stats.attacksPerSecond}/s
                    </div>
                  </div>
                  <div>
                    <div className="text-[10px] text-stone-400">Alcance</div>
                    <div className="font-mono-tabular font-bold text-amber-100">
                      {localSlot.stats.reachPx} px
                    </div>
                  </div>
                  <div>
                    <div className="text-[10px] text-stone-400">Presión Escudo</div>
                    <div className="font-mono-tabular font-bold text-orange-300">
                      {localSlot.stats.guardDamage}
                    </div>
                  </div>
                </div>
              </div>
            )}
          </div>

          {/* Derecha: Armas, Habilidades y Color de Legión */}
          <div className="lg:col-span-7 space-y-4">
            {/* Selector de Armas Desbloqueadas */}
            <div className="rounded-xl border border-amber-500/25 bg-[#1a1109]/90 p-3.5 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <h2 className="text-sm font-bold text-amber-50">
                  Armas de tu Armería
                </h2>
                <span className="text-[11px] text-stone-400">
                  Selecciona un arma desbloqueada para previsualizar su estilo
                </span>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                {MEDIEVAL_WEAPONS_CATALOG.map((weapon) => {
                  const owned = ownedWeaponIds.has(weapon.id);
                  const selected = currentWeaponId === weapon.id;
                  const level = inventory?.weaponLevels?.[weapon.id] ?? 1;
                  return (
                    <button
                      key={weapon.id}
                      type="button"
                      disabled={isLocked}
                      onClick={() => handleSelectWeapon(weapon.id, owned)}
                      data-testid={`medieval-prep-weapon-${weapon.id}`}
                      className={`flex flex-col items-center text-center rounded-lg border p-2.5 transition-all cursor-pointer disabled:opacity-60 ${
                        selected
                          ? 'border-amber-400 bg-amber-950/65 shadow-[0_0_16px_rgba(251,191,36,0.18)]'
                          : owned
                            ? 'border-stone-700/80 bg-[#140d07] hover:border-amber-400/50'
                            : 'border-stone-800/70 bg-[#0e0905] opacity-50 hover:opacity-75'
                      }`}
                    >
                      <div className="relative w-10 h-10 flex items-center justify-center">
                        <img
                          src={resolvePublicAssetUrl(weapon.assetPath)}
                          alt={weapon.name}
                          className="w-9 h-9 object-contain"
                        />
                        {!owned && (
                          <Lock className="w-3.5 h-3.5 text-stone-300 absolute -top-1 -right-1" />
                        )}
                      </div>
                      <div className="mt-1.5 text-[11px] font-bold text-amber-50 leading-tight line-clamp-1">
                        {weapon.name}
                      </div>
                      <div className="text-[10px] font-mono-tabular text-amber-300/80 mt-0.5">
                        {owned ? `Nv.${level}` : 'Bloqueada'}
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Selector de Habilidades del Arma */}
            <div className="rounded-xl border border-amber-500/25 bg-[#1a1109]/90 p-3.5 space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <h2 className="text-sm font-bold text-amber-50">
                  Habilidades de {currentWeaponSpec.name}
                </h2>
                <span className="text-[11px] text-stone-400">
                  Pulsa para probar animación o activar/desactivar
                </span>
              </div>

              <div className="space-y-2">
                {/* Ataque Normal (Nv.1) */}
                <div
                  onClick={() => handleInspectAbility('NORMAL')}
                  className={`flex items-center justify-between gap-3 rounded-lg border px-3 py-2.5 cursor-pointer transition-colors ${
                    selectedAbility === 'NORMAL'
                      ? 'border-amber-400/75 bg-amber-950/45'
                      : 'border-stone-700/70 bg-[#140d07] hover:border-amber-500/40'
                  }`}
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    <Swords className="w-4 h-4 text-amber-300 shrink-0" />
                    <div className="min-w-0">
                      <div className="text-xs font-bold text-amber-50 truncate">
                        {currentWeaponSpec.moves.NORMAL.name}
                      </div>
                      <div className="text-[11px] text-stone-400 truncate">
                        Ataque Normal · Siempre activo
                      </div>
                    </div>
                  </div>
                  <span className="text-[11px] font-bold text-emerald-300 shrink-0">
                    Activa
                  </span>
                </div>

                {/* Ataque Fuerte (Nv.5+) */}
                <div
                  onClick={() => handleInspectAbility('HEAVY')}
                  className={`flex items-center justify-between gap-3 rounded-lg border px-3 py-2.5 cursor-pointer transition-colors ${
                    selectedAbility === 'HEAVY'
                      ? 'border-orange-400/75 bg-orange-950/40'
                      : 'border-stone-700/70 bg-[#140d07] hover:border-orange-400/40'
                  }`}
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    {canHeavy ? (
                      <Flame className="w-4 h-4 text-orange-400 shrink-0" />
                    ) : (
                      <Lock className="w-4 h-4 text-stone-500 shrink-0" />
                    )}
                    <div className="min-w-0">
                      <div className="text-xs font-bold text-amber-50 truncate">
                        {currentWeaponSpec.moves.HEAVY.name}
                      </div>
                      <div className="text-[11px] text-stone-400 truncate">
                        Ataque Fuerte ·{' '}
                        {canHeavy
                          ? 'Desbloqueado'
                          : `Requiere arma Nv.${MEDIEVAL_HEAVY_ATTACK_UNLOCK_LEVEL}`}
                      </div>
                    </div>
                  </div>
                  <button
                    type="button"
                    disabled={isLocked}
                    onClick={(e) => {
                      e.stopPropagation();
                      handleToggleAbility('HEAVY');
                    }}
                    data-testid="medieval-prep-toggle-heavy"
                    className={`px-3 py-1.5 rounded-md text-xs font-bold transition-colors cursor-pointer shrink-0 disabled:opacity-50 ${
                      !canHeavy
                        ? 'border border-stone-700 bg-stone-900 text-stone-500'
                        : heavyEnabled
                          ? 'border border-emerald-400/65 bg-emerald-950/60 text-emerald-200'
                          : 'border border-stone-600 bg-stone-900 text-stone-300 hover:border-orange-400/50'
                    }`}
                  >
                    {!canHeavy
                      ? `Nv.${MEDIEVAL_HEAVY_ATTACK_UNLOCK_LEVEL}`
                      : heavyEnabled
                        ? 'Equipada'
                        : 'Activar'}
                  </button>
                </div>

                {/* Habilidad Especial (Nv.12+) */}
                <div
                  onClick={() => handleInspectAbility('SPECIAL')}
                  className={`flex items-center justify-between gap-3 rounded-lg border px-3 py-2.5 cursor-pointer transition-colors ${
                    selectedAbility === 'SPECIAL'
                      ? 'border-sky-400/75 bg-sky-950/35'
                      : 'border-stone-700/70 bg-[#140d07] hover:border-sky-400/40'
                  }`}
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    {canSpecial ? (
                      <Sparkles className="w-4 h-4 text-sky-300 shrink-0" />
                    ) : (
                      <Lock className="w-4 h-4 text-stone-500 shrink-0" />
                    )}
                    <div className="min-w-0">
                      <div className="text-xs font-bold text-amber-50 truncate">
                        {currentWeaponSpec.moves.SPECIAL.name}
                      </div>
                      <div className="text-[11px] text-stone-400 truncate">
                        Habilidad Especial ·{' '}
                        {canSpecial
                          ? 'Desbloqueada'
                          : `Requiere arma Nv.${MEDIEVAL_SPECIAL_SKILL_UNLOCK_LEVEL}`}
                      </div>
                    </div>
                  </div>
                  <button
                    type="button"
                    disabled={isLocked}
                    onClick={(e) => {
                      e.stopPropagation();
                      handleToggleAbility('SPECIAL');
                    }}
                    data-testid="medieval-prep-toggle-special"
                    className={`px-3 py-1.5 rounded-md text-xs font-bold transition-colors cursor-pointer shrink-0 disabled:opacity-50 ${
                      !canSpecial
                        ? 'border border-stone-700 bg-stone-900 text-stone-500'
                        : specialEnabled
                          ? 'border border-emerald-400/65 bg-emerald-950/60 text-emerald-200'
                          : 'border border-stone-600 bg-stone-900 text-stone-300 hover:border-sky-400/50'
                    }`}
                  >
                    {!canSpecial
                      ? `Nv.${MEDIEVAL_SPECIAL_SKILL_UNLOCK_LEVEL}`
                      : specialEnabled
                        ? 'Equipada'
                        : 'Activar'}
                  </button>
                </div>
              </div>
            </div>

            {/* Color de Legión */}
            <div className="rounded-xl border border-amber-500/25 bg-[#1a1109]/90 p-3.5 flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <Shield className="w-4 h-4 text-amber-400" />
                <span className="text-xs font-bold text-amber-50">
                  Color de Gladiador
                </span>
              </div>
              <div className="flex items-center gap-2">
                {GLADIATOR_COLORS.map((color) => {
                  const selected = currentColorId === color.id;
                  return (
                    <button
                      key={color.id}
                      type="button"
                      disabled={isLocked}
                      onClick={() => handleSelectColor(color.id)}
                      data-testid={`medieval-prep-color-${color.id}`}
                      className={`flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border text-xs font-semibold transition-colors cursor-pointer disabled:opacity-50 ${
                        selected
                          ? 'border-amber-300 bg-amber-950/70 text-amber-50'
                          : 'border-stone-700 bg-[#120b06] text-stone-300 hover:border-amber-500/45'
                      }`}
                    >
                      <span
                        className="w-3 h-3 rounded-full"
                        style={{ backgroundColor: color.hex }}
                      />
                      <span className="hidden sm:inline">
                        {color.label.split(' ')[1] ?? color.label}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          </div>
        </section>
      </main>

      {/* Barra Inferior de Confirmación */}
      <footer className="shrink-0 border-t border-amber-500/30 bg-[#1a1008]/95 px-4 sm:px-6 py-3">
        <div className="mx-auto max-w-6xl flex flex-wrap items-center justify-between gap-3">
          <div className="text-xs text-stone-300">
            {isLocked
              ? 'Equipamiento bloqueado por el servidor. Abriendo el coliseo...'
              : isLocalReady
                ? rivalSlot?.ready
                  ? 'Ambos gladiadores listos. ¡Iniciando combate!'
                  : 'Estás listo. Esperando confirmación del rival o fin del temporizador.'
                : 'Cuando ambos gladiadores pulsen Listo o termine el tiempo, el duelo iniciará automáticamente.'}
          </div>

          <button
            type="button"
            disabled={isLocked}
            onClick={() => onSetReady(!isLocalReady)}
            data-testid="medieval-prep-ready-btn"
            className={`min-w-[180px] px-6 py-2.5 rounded-lg font-extrabold text-sm transition-all cursor-pointer disabled:opacity-50 ${
              isLocalReady
                ? 'border border-emerald-400/75 bg-emerald-950/75 text-emerald-200 hover:bg-emerald-900/75'
                : 'bg-amber-400 hover:bg-amber-300 text-stone-950 shadow-[0_0_24px_rgba(251,191,36,0.3)]'
            }`}
          >
            {isLocked
              ? 'Bloqueado'
              : isLocalReady
                ? 'Listo · Cancelar'
                : 'Confirmar y Listo'}
          </button>
        </div>
      </footer>
    </div>
  );
};
