import React, { useMemo, useState } from 'react';
import {
  CheckCircle2,
  Clock,
  Crosshair,
  Lock,
  LogOut,
  Shield,
  Sparkles,
  Swords,
  Zap,
} from 'lucide-react';
import {
  COSMETIC_SHOP_CATALOG,
  DEFAULT_BADGE_ID,
  DEFAULT_SKIN_ID,
  DEFAULT_TITLE_ID,
  DEFAULT_TRAIL_ID,
  getCosmeticShopItem,
  getTrailAccentColorHex,
  type CosmeticShopItemSpec,
} from '../../shared/config/CosmeticsAndRankingConfig';
import {
  INITIAL_PVP_UPGRADE_TIERS,
  PVP_PREP_LOBBY_DURATION_MS,
  PVP_SHOP_ITEMS_BY_ID,
  PVP_TANK_SPECS,
  computePvpShipDerivedStats,
  type PvpShopItemId,
  type PvpTankId,
} from '../../shared/config/PvpConfig';
import type {
  SpacePvpPrepLobbySnapshot,
  SpacePvpPrepPlayerSlot,
  SpacePvpPrepUpdateMessage,
} from '../../shared/lobby/PrepLobbyLoadouts';
import { getPvpTankEvolutionSpec } from '../game/config/PvpTankVisuals';
import { GreenBadgeIcon } from './SciFiUiKit';
import { TankPreviewSvg } from './TankPreviewSvg';

const PVP_TANK_ORDER: readonly PvpTankId[] = [
  'STANDARD',
  'VANGUARD',
  'STRIKER',
  'AEGIS',
];

type HangarTab = 'SHIP' | 'SKINS' | 'TRAILS' | 'COSMETICS';

export interface PvpPrepLobbyOverlayProps {
  readonly prepLobby: SpacePvpPrepLobbySnapshot | null;
  readonly prepRemainingMs: number;
  readonly localSessionId: string;
  readonly onUpdateLoadout: (patch: SpacePvpPrepUpdateMessage) => void;
  readonly onSetReady: (ready: boolean) => void;
  readonly onLeave: () => void;
}

const SKIN_ITEMS: readonly CosmeticShopItemSpec[] = COSMETIC_SHOP_CATALOG.filter(
  (item) => item.category === 'SKIN'
);
const TRAIL_ITEMS: readonly CosmeticShopItemSpec[] = COSMETIC_SHOP_CATALOG.filter(
  (item) => item.category === 'TRAIL'
);
const BADGE_ITEMS: readonly CosmeticShopItemSpec[] = COSMETIC_SHOP_CATALOG.filter(
  (item) => item.category === 'BADGE'
);
const TITLE_ITEMS: readonly CosmeticShopItemSpec[] = COSMETIC_SHOP_CATALOG.filter(
  (item) => item.category === 'TITLE'
);

const HangarShipBay: React.FC<{
  readonly slot: SpacePvpPrepPlayerSlot | null;
  readonly isLocal: boolean;
}> = ({ slot, isLocal }) => {
  const tankId: PvpTankId = slot?.loadout.tankId ?? 'STANDARD';
  const skinId = slot?.loadout.skinId ?? DEFAULT_SKIN_ID;
  const trailId = slot?.loadout.trailId ?? DEFAULT_TRAIL_ID;
  const badgeItem = getCosmeticShopItem(slot?.loadout.badgeId ?? DEFAULT_BADGE_ID);
  const titleItem = getCosmeticShopItem(slot?.loadout.titleId ?? DEFAULT_TITLE_ID);
  const skinItem = getCosmeticShopItem(skinId);
  const trailItem = getCosmeticShopItem(trailId);
  const trailHex = getTrailAccentColorHex(trailId);
  const tankSpec = PVP_TANK_SPECS[tankId] ?? PVP_TANK_SPECS.STANDARD;
  const evolution = useMemo(
    () => getPvpTankEvolutionSpec(tankId, isLocal),
    [tankId, isLocal]
  );

  return (
    <div
      className={`relative flex flex-col justify-between rounded-xl border p-3.5 sm:p-4 transition-colors ${
        isLocal
          ? 'border-cyan-400/45 bg-[#061520]/90'
          : 'border-rose-400/35 bg-[#120b14]/88'
      }`}
      data-testid={isLocal ? 'pvp-prep-local-bay' : 'pvp-prep-rival-bay'}
    >
      {/* Cabecera de piloto */}
      <div className="flex items-start justify-between gap-2 pb-3 border-b border-white/10">
        <div className="flex items-center gap-2.5 min-w-0">
          <div
            className={`w-10 h-10 rounded-lg border flex items-center justify-center shrink-0 ${
              isLocal
                ? 'border-cyan-400/50 bg-cyan-950/70'
                : 'border-rose-400/45 bg-rose-950/60'
            }`}
          >
            <GreenBadgeIcon
              name={badgeItem?.badgeIconName ?? 'SHIELD'}
              tone={badgeItem?.badgeTone ?? (isLocal ? 'cyan' : 'rose')}
              size={24}
            />
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <span className="text-sm sm:text-base font-extrabold text-slate-50 truncate">
                {slot?.name ?? (isLocal ? 'Tu Piloto' : 'Rival')}
              </span>
              <span className="text-[11px] text-slate-400 shrink-0">
                {isLocal ? 'Tú' : 'Rival'}
              </span>
            </div>
            <div className="text-xs text-slate-400 truncate">
              {titleItem?.name ?? 'Recluta de Arena'}
              <span aria-hidden="true"> · </span>
              {tankSpec.name}
            </div>
          </div>
        </div>

        <div
          className={`flex items-center gap-1.5 text-xs font-bold shrink-0 ${
            slot?.ready ? 'text-emerald-300' : 'text-amber-300/90'
          }`}
          data-testid={isLocal ? 'pvp-prep-local-ready-status' : 'pvp-prep-rival-ready-status'}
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

      {/* Plataforma holográfica de la nave + haz de estela láser */}
      <div className="relative my-3 flex flex-col items-center justify-center py-4 px-3 rounded-lg bg-[#030b12]/80 border border-white/5 overflow-hidden">
        <div
          className="pointer-events-none absolute inset-0 opacity-20"
          style={{
            backgroundImage:
              'radial-gradient(circle at 50% 55%, rgba(34,211,238,0.35), transparent 68%)',
          }}
        />
        {/* Haz de estela láser en vivo detrás de la nave */}
        <div
          className="pointer-events-none absolute left-4 right-4 top-1/2 -translate-y-1/2 h-1 rounded-full opacity-75 blur-[1px]"
          style={{
            background: isLocal
              ? `linear-gradient(90deg, transparent 0%, ${trailHex} 45%, ${trailHex} 75%, transparent 100%)`
              : `linear-gradient(270deg, transparent 0%, ${trailHex} 45%, ${trailHex} 75%, transparent 100%)`,
            boxShadow: `0 0 18px ${trailHex}`,
          }}
        />
        <div
          className={`relative z-10 transition-transform duration-300 ${
            isLocal ? '' : '-scale-x-100'
          }`}
        >
          <TankPreviewSvg
            evolution={evolution}
            skinId={skinId}
            size={112}
            showThrusterFx
          />
        </div>
        <div className="relative z-10 mt-2 flex flex-wrap items-center justify-center gap-x-2 gap-y-0.5 text-[11px] text-slate-300">
          <span style={{ color: skinItem?.accentHex ?? '#34d399' }}>
            {skinItem?.name ?? 'Chasis Clásico'}
          </span>
          <span className="text-slate-600" aria-hidden="true">
            ·
          </span>
          <span style={{ color: trailHex }}>
            {trailItem?.name ?? 'Estela Estándar'}
          </span>
        </div>
      </div>

      {/* Estadísticas reales calculadas por el servidor */}
      {slot && (
        <div className="grid grid-cols-3 gap-x-3 gap-y-2 pt-2 border-t border-white/10 text-xs">
          <div>
            <div className="text-[10px] text-slate-400">Salud / Escudo</div>
            <div className="font-mono-tabular font-bold text-slate-100">
              {slot.stats.maxHp}{' '}
              <span className="text-sky-300">+{slot.stats.maxShield}</span>
            </div>
          </div>
          <div>
            <div className="text-[10px] text-slate-400">Velocidad</div>
            <div className="font-mono-tabular font-bold text-slate-100">
              {slot.stats.maxSpeed} u/s
            </div>
          </div>
          <div>
            <div className="text-[10px] text-slate-400">Daño / Cadencia</div>
            <div className="font-mono-tabular font-bold text-slate-100">
              {Math.round(slot.stats.damageMultiplier * 100)}%
              <span className="text-slate-500"> / </span>
              {Math.round(slot.stats.fireRateMultiplier * 100)}%
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export const PvpPrepLobbyOverlay: React.FC<PvpPrepLobbyOverlayProps> = ({
  prepLobby,
  prepRemainingMs,
  localSessionId,
  onUpdateLoadout,
  onSetReady,
  onLeave,
}) => {
  const [activeTab, setActiveTab] = useState<HangarTab>('SKINS');
  const [localHint, setLocalHint] = useState<string | null>(null);

  const durationMs = prepLobby?.durationMs ?? PVP_PREP_LOBBY_DURATION_MS;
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
  const unlockedSkins = useMemo(
    () => new Set<string>(inventory?.unlockedSkinIds ?? [DEFAULT_SKIN_ID]),
    [inventory]
  );
  const unlockedTrails = useMemo(
    () => new Set<string>(inventory?.unlockedTrailIds ?? [DEFAULT_TRAIL_ID]),
    [inventory]
  );
  const unlockedBadges = useMemo(
    () => new Set<string>(inventory?.unlockedBadgeIds ?? [DEFAULT_BADGE_ID]),
    [inventory]
  );
  const unlockedTitles = useMemo(
    () => new Set<string>(inventory?.unlockedTitleIds ?? [DEFAULT_TITLE_ID]),
    [inventory]
  );

  const isLocalReady = Boolean(localSlot?.ready);
  const activeNotice =
    prepLobby?.notice ||
    localHint ||
    (!prepLobby ? 'Sincronizando hangar y equipamiento con el servidor...' : null);

  const handleSelectShip = (tankId: PvpTankId) => {
    if (isLocked) return;
    if (tankId !== 'STANDARD') {
      setLocalHint(
        'En PVP 1 vs 1 ambos pilotos inician con Interceptor Mk.I. Los chasis tácticos se compran en combate con créditos.'
      );
      return;
    }
    setLocalHint(null);
    onUpdateLoadout({ tankId });
  };

  const handleSelectCosmetic = (item: CosmeticShopItemSpec, unlocked: boolean) => {
    if (isLocked) return;
    if (!unlocked) {
      setLocalHint(
        `"${item.name}" está bloqueado. Puedes desbloquearlo en la Tienda del Menú.`
      );
      return;
    }
    setLocalHint(null);
    if (item.category === 'SKIN') {
      onUpdateLoadout({ skinId: item.id });
    } else if (item.category === 'TRAIL') {
      onUpdateLoadout({ trailId: item.id });
    } else if (item.category === 'BADGE') {
      onUpdateLoadout({ badgeId: item.id });
    } else if (item.category === 'TITLE') {
      onUpdateLoadout({ titleId: item.id });
    }
  };

  return (
    <div
      className="pointer-events-auto fixed inset-0 z-40 flex flex-col bg-[#030b12]/96 backdrop-blur-md text-slate-100 overflow-y-auto touch-scroll-y"
      data-testid="pvp-prep-lobby-overlay"
    >
      {/* Cabecera de Hangar con Temporizador Autoritativo */}
      <header className="shrink-0 border-b border-cyan-500/25 bg-[#04111b]/95 px-4 sm:px-6 py-3">
        <div className="mx-auto max-w-6xl flex flex-wrap items-center justify-between gap-3">
          <div className="min-w-0">
            <div className="flex items-center gap-2 text-xs text-cyan-300 font-semibold">
              <Swords className="w-4 h-4 shrink-0" />
              <span>Duelo Espacial 1 vs 1</span>
              <span className="text-slate-600" aria-hidden="true">
                ·
              </span>
              <span className="text-slate-400">Hangar de Preparación</span>
            </div>
            <h1 className="text-base sm:text-xl font-extrabold tracking-tight text-white">
              Prepara tu nave antes del combate
            </h1>
          </div>

          {/* Temporizador central autoritativo de 15 s */}
          <div
            className={`flex items-center gap-3 px-4 py-2 rounded-xl border ${
              isLocked
                ? 'border-emerald-400/60 bg-emerald-950/50'
                : isUrgent
                  ? 'border-rose-400/75 bg-rose-950/60 animate-pulse'
                  : 'border-cyan-400/45 bg-[#061a26]'
            }`}
            data-testid="pvp-prep-timer"
          >
            <div className="text-right">
              <div className="text-[10px] uppercase tracking-wider text-slate-400 font-semibold">
                {isLocked ? 'Confirmado' : 'Inicio en'}
              </div>
              <div className="w-24 sm:w-28 h-1.5 rounded-full bg-slate-800 overflow-hidden mt-1">
                <div
                  className={`h-full transition-all duration-150 ${
                    isLocked
                      ? 'bg-emerald-400'
                      : isUrgent
                        ? 'bg-rose-400'
                        : 'bg-cyan-400'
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
                    : 'text-cyan-200'
              }`}
            >
              {isLocked ? '0s' : `${secondsLeft}s`}
            </div>
          </div>

          <button
            type="button"
            onClick={onLeave}
            data-testid="pvp-prep-leave-btn"
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-rose-400/40 bg-rose-950/40 hover:bg-rose-900/55 text-xs font-bold text-rose-200 transition-colors cursor-pointer"
          >
            <LogOut className="w-4 h-4" />
            <span>Salir</span>
          </button>
        </div>
      </header>

      {/* Contenido Principal del Hangar */}
      <main className="flex-1 mx-auto w-full max-w-6xl px-4 sm:px-6 py-4 sm:py-5 space-y-5">
        {/* Vista simultánea de ambos combatientes */}
        <section className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <HangarShipBay slot={localSlot} isLocal />
          <HangarShipBay slot={rivalSlot} isLocal={false} />
        </section>

        {/* Aviso de validación del servidor */}
        {activeNotice && (
          <div
            className="rounded-lg border border-amber-400/45 bg-amber-950/40 px-4 py-2.5 text-xs text-amber-100 flex items-center justify-between gap-3"
            data-testid="pvp-prep-notice"
          >
            <span>{activeNotice}</span>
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

        {/* Consola de Personalización Compacta */}
        <section className="rounded-xl border border-cyan-500/25 bg-[#05131d]/90 p-4 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-white/10">
            <div>
              <h2 className="text-sm sm:text-base font-bold text-white">
                Equipamiento de Combate
              </h2>
              <p className="text-xs text-slate-400">
                Puedes cambiar tu configuración mientras el temporizador esté abierto.
              </p>
            </div>

            <div className="flex items-center gap-1 p-1 rounded-lg bg-[#030b12] border border-white/10">
              {(
                [
                  ['SKINS', 'Skins'],
                  ['TRAILS', 'Estelas'],
                  ['COSMETICS', 'Identidad'],
                  ['SHIP', 'Chasis'],
                ] as const
              ).map(([tabId, label]) => (
                <button
                  key={tabId}
                  type="button"
                  onClick={() => setActiveTab(tabId)}
                  data-testid={`pvp-prep-tab-${tabId.toLowerCase()}`}
                  className={`px-3 py-1.5 rounded-md text-xs font-bold transition-colors cursor-pointer ${
                    activeTab === tabId
                      ? 'bg-cyan-500/25 text-cyan-100 border border-cyan-400/45'
                      : 'text-slate-400 hover:text-slate-100 border border-transparent'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>

          {/* Pestaña: SKINS */}
          {activeTab === 'SKINS' && (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
              {SKIN_ITEMS.map((item) => {
                const unlocked = unlockedSkins.has(item.id);
                const selected = localSlot?.loadout.skinId === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    disabled={isLocked}
                    onClick={() => handleSelectCosmetic(item, unlocked)}
                    data-testid={`pvp-prep-skin-${item.id}`}
                    className={`text-left rounded-lg border p-3 transition-all cursor-pointer disabled:opacity-60 ${
                      selected
                        ? 'border-cyan-400 bg-cyan-950/55 shadow-[0_0_16px_rgba(34,211,238,0.16)]'
                        : unlocked
                          ? 'border-white/10 bg-[#071824]/80 hover:border-cyan-400/45'
                          : 'border-white/5 bg-[#040d14]/70 opacity-60 hover:opacity-80'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2 min-w-0">
                        <span
                          className="w-3.5 h-3.5 rounded-full shrink-0 border border-white/30"
                          style={{ backgroundColor: item.accentHex }}
                        />
                        <span className="text-xs font-bold text-slate-100 truncate">
                          {item.name}
                        </span>
                      </div>
                      {!unlocked && (
                        <Lock className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                      )}
                      {selected && (
                        <CheckCircle2 className="w-4 h-4 text-cyan-300 shrink-0" />
                      )}
                    </div>
                    <div className="mt-1.5 text-[11px] text-slate-400 line-clamp-2">
                      {item.skinGameplay?.passiveSummary ?? item.description}
                    </div>
                  </button>
                );
              })}
            </div>
          )}

          {/* Pestaña: ESTELAS LÁSER */}
          {activeTab === 'TRAILS' && (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
              {TRAIL_ITEMS.map((item) => {
                const unlocked = unlockedTrails.has(item.id);
                const selected = localSlot?.loadout.trailId === item.id;
                const trailHex = item.trailColorHex ?? item.accentHex;
                return (
                  <button
                    key={item.id}
                    type="button"
                    disabled={isLocked}
                    onClick={() => handleSelectCosmetic(item, unlocked)}
                    data-testid={`pvp-prep-trail-${item.id}`}
                    className={`text-left rounded-lg border p-3 transition-all cursor-pointer disabled:opacity-60 ${
                      selected
                        ? 'border-cyan-400 bg-cyan-950/55 shadow-[0_0_16px_rgba(34,211,238,0.16)]'
                        : unlocked
                          ? 'border-white/10 bg-[#071824]/80 hover:border-cyan-400/45'
                          : 'border-white/5 bg-[#040d14]/70 opacity-60 hover:opacity-80'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-bold text-slate-100 truncate">
                        {item.name}
                      </span>
                      {!unlocked && (
                        <Lock className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                      )}
                      {selected && (
                        <CheckCircle2 className="w-4 h-4 text-cyan-300 shrink-0" />
                      )}
                    </div>
                    <div
                      className="mt-2 h-1.5 w-full rounded-full"
                      style={{
                        background: `linear-gradient(90deg, transparent, ${trailHex}, transparent)`,
                        boxShadow: `0 0 10px ${trailHex}`,
                      }}
                    />
                    <div className="mt-2 text-[11px] text-slate-400 line-clamp-2">
                      {item.trailGameplay?.passiveSummary ?? item.description}
                    </div>
                  </button>
                );
              })}
            </div>
          )}

          {/* Pestaña: IDENTIDAD (EMBLEMA Y TÍTULO) */}
          {activeTab === 'COSMETICS' && (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              <div className="space-y-2">
                <div className="text-xs font-semibold text-slate-300">
                  Emblema de Piloto
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                  {BADGE_ITEMS.map((item) => {
                    const unlocked = unlockedBadges.has(item.id);
                    const selected = localSlot?.loadout.badgeId === item.id;
                    return (
                      <button
                        key={item.id}
                        type="button"
                        disabled={isLocked}
                        onClick={() => handleSelectCosmetic(item, unlocked)}
                        data-testid={`pvp-prep-badge-${item.id}`}
                        className={`flex items-center gap-2 rounded-lg border p-2.5 text-left transition-colors cursor-pointer disabled:opacity-60 ${
                          selected
                            ? 'border-cyan-400 bg-cyan-950/55'
                            : unlocked
                              ? 'border-white/10 bg-[#071824]/80 hover:border-cyan-400/45'
                              : 'border-white/5 bg-[#040d14]/70 opacity-55'
                        }`}
                      >
                        <GreenBadgeIcon
                          name={item.badgeIconName ?? 'SHIELD'}
                          tone={item.badgeTone ?? 'cyan'}
                          size={20}
                        />
                        <span className="text-xs font-semibold text-slate-100 truncate flex-1">
                          {item.name}
                        </span>
                        {!unlocked && (
                          <Lock className="w-3 h-3 text-slate-400 shrink-0" />
                        )}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="space-y-2">
                <div className="text-xs font-semibold text-slate-300">
                  Título Competitivo
                </div>
                <div className="grid grid-cols-2 gap-2">
                  {TITLE_ITEMS.map((item) => {
                    const unlocked = unlockedTitles.has(item.id);
                    const selected = localSlot?.loadout.titleId === item.id;
                    return (
                      <button
                        key={item.id}
                        type="button"
                        disabled={isLocked}
                        onClick={() => handleSelectCosmetic(item, unlocked)}
                        data-testid={`pvp-prep-title-${item.id}`}
                        className={`flex items-center justify-between gap-2 rounded-lg border px-3 py-2.5 text-left transition-colors cursor-pointer disabled:opacity-60 ${
                          selected
                            ? 'border-cyan-400 bg-cyan-950/55 text-cyan-100'
                            : unlocked
                              ? 'border-white/10 bg-[#071824]/80 text-slate-200 hover:border-cyan-400/45'
                              : 'border-white/5 bg-[#040d14]/70 text-slate-500 opacity-60'
                        }`}
                      >
                        <span className="text-xs font-semibold truncate">
                          {item.name}
                        </span>
                        {!unlocked ? (
                          <Lock className="w-3 h-3 shrink-0" />
                        ) : selected ? (
                          <CheckCircle2 className="w-3.5 h-3.5 text-cyan-300 shrink-0" />
                        ) : null}
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>
          )}

          {/* Pestaña: CHASIS Y REGLAS PVP */}
          {activeTab === 'SHIP' && (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
              {PVP_TANK_ORDER.map((tankId) => {
                const spec = PVP_TANK_SPECS[tankId];
                const derived = computePvpShipDerivedStats(
                  tankId,
                  INITIAL_PVP_UPGRADE_TIERS
                );
                const shopItemKey = `TANK_${tankId}` as PvpShopItemId;
                const shopCost =
                  tankId !== 'STANDARD' && shopItemKey in PVP_SHOP_ITEMS_BY_ID
                    ? PVP_SHOP_ITEMS_BY_ID[shopItemKey].price
                    : 0;
                const isAllowedStart = tankId === 'STANDARD';
                const selected = localSlot?.loadout.tankId === tankId;
                return (
                  <button
                    key={tankId}
                    type="button"
                    disabled={isLocked}
                    onClick={() => handleSelectShip(tankId)}
                    data-testid={`pvp-prep-tank-${tankId}`}
                    className={`text-left rounded-lg border p-3 transition-colors cursor-pointer disabled:opacity-60 ${
                      selected
                        ? 'border-cyan-400 bg-cyan-950/55'
                        : isAllowedStart
                          ? 'border-white/10 bg-[#071824]/80 hover:border-cyan-400/45'
                          : 'border-white/5 bg-[#040d14]/75 opacity-65'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-bold text-slate-100">
                        {spec.name}
                      </span>
                      {isAllowedStart ? (
                        <CheckCircle2 className="w-4 h-4 text-cyan-300 shrink-0" />
                      ) : (
                        <Lock className="w-3.5 h-3.5 text-amber-300/80 shrink-0" />
                      )}
                    </div>
                    <div className="mt-1 text-[11px] text-slate-400">
                      {isAllowedStart
                        ? 'Chasis inicial autorizado para el duelo 1 vs 1.'
                        : `Disponible en tienda táctica (${shopCost} créditos).`}
                    </div>
                    <div className="mt-2 flex items-center gap-2 text-[10px] font-mono-tabular text-slate-300">
                      <span className="inline-flex items-center gap-0.5">
                        <Shield className="w-3 h-3 text-emerald-300" />
                        {Math.round(derived.maxHp)}
                      </span>
                      <span className="inline-flex items-center gap-0.5">
                        <Zap className="w-3 h-3 text-sky-300" />
                        {Math.round(derived.maxShield)}
                      </span>
                      <span className="inline-flex items-center gap-0.5">
                        <Crosshair className="w-3 h-3 text-amber-300" />
                        {Math.round(spec.damageMultiplier * 100)}%
                      </span>
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </section>
      </main>

      {/* Barra Inferior de Confirmación */}
      <footer className="shrink-0 border-t border-cyan-500/25 bg-[#04111b]/95 px-4 sm:px-6 py-3">
        <div className="mx-auto max-w-6xl flex flex-wrap items-center justify-between gap-3">
          <div className="text-xs text-slate-300 flex items-center gap-2">
            <Sparkles className="w-4 h-4 text-cyan-300 shrink-0" />
            <span>
              {isLocked
                ? 'Equipamiento bloqueado por el servidor. Iniciando duelo...'
                : isLocalReady
                  ? rivalSlot?.ready
                    ? 'Ambos pilotos listos. Despegando...'
                    : 'Estás listo. Esperando confirmación del rival o fin del temporizador.'
                  : 'Cuando ambos pilotos pulsen Listo o termine el tiempo, el combate iniciará automáticamente.'}
            </span>
          </div>

          <button
            type="button"
            disabled={isLocked}
            onClick={() => onSetReady(!isLocalReady)}
            data-testid="pvp-prep-ready-btn"
            className={`min-w-[180px] px-6 py-2.5 rounded-lg font-extrabold text-sm transition-all cursor-pointer disabled:opacity-50 ${
              isLocalReady
                ? 'border border-emerald-400/75 bg-emerald-950/75 text-emerald-200 hover:bg-emerald-900/75'
                : 'bg-cyan-400 hover:bg-cyan-300 text-slate-950 shadow-[0_0_24px_rgba(34,211,238,0.35)]'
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
