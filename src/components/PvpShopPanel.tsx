import React, { useState } from 'react';
import {
  CheckCircle2,
  Coins,
  Crosshair,
  Flame,
  Shield,
  ShoppingCart,
  Sparkles,
  Timer,
  Wrench,
  Zap,
} from 'lucide-react';
import {
  PVP_AMMO_CONFIGS,
  PVP_KILL_PAUSE_DURATION_MS,
  PVP_SHOP_CATALOG,
  getPvpTankAbilitySpec,
  type PvpShopCategory,
  type PvpShopItemId,
  type PvpShopItemSpec,
  type PvpShopPurchaseResult,
} from '../../shared/config/PvpConfig';
import { getPvpTankEvolutionSpec } from '../game/config/PvpTankVisuals';
import type { PvpPlayerSnapshot } from '../network/PvpClientService';
import {
  GreenBadgeIcon,
  SciFiBar,
  SciFiButton,
  SciFiPanel,
  SkillArtIcon,
  TacticalPips,
} from './SciFiUiKit';
import { TankPreviewSvg } from './TankPreviewSvg';

interface PvpShopPanelProps {
  readonly localPlayer: PvpPlayerSnapshot;
  readonly opponentPlayer?: PvpPlayerSnapshot | null;
  readonly pauseRemainingMs: number;
  readonly roundNumber: number;
  readonly eliminatedName: string;
  readonly killerName: string;
  readonly shopFeedback: PvpShopPurchaseResult | null;
  readonly onBuyItem: (itemId: PvpShopItemId) => void;
  readonly onSetPauseReady?: (ready: boolean) => void;
}

const CATEGORY_TABS: readonly {
  readonly id: PvpShopCategory;
  readonly label: string;
  readonly icon: React.ReactNode;
}[] = [
  { id: 'AMMO', label: 'Munición', icon: <Crosshair className="w-3.5 h-3.5" /> },
  { id: 'UPGRADE', label: 'Mejoras', icon: <Wrench className="w-3.5 h-3.5" /> },
  { id: 'ABILITY', label: 'Habilidades', icon: <Zap className="w-3.5 h-3.5" /> },
  { id: 'TANK', label: 'Tanques', icon: <Shield className="w-3.5 h-3.5" /> },
];

function getItemCurrentTier(
  player: PvpPlayerSnapshot,
  item: PvpShopItemSpec
): number {
  switch (item.id) {
    case 'UPG_HULL':
      return player.upgrades.hull;
    case 'UPG_MOBILITY':
      return player.upgrades.mobility;
    case 'UPG_DAMAGE':
      return player.upgrades.damage;
    case 'UPG_FIRE_RATE':
      return player.upgrades.fireRate;
    case 'UPG_SHIELD':
      return player.upgrades.shield;
    case 'ABL_PARRY':
      return player.upgrades.parry;
    case 'ABL_LASER':
      return player.upgrades.laser;
    case 'ABL_COOLDOWN':
      return player.upgrades.cooldown;
    case 'ABL_SHIELD_EFF':
      return player.upgrades.shieldEff;
    default:
      return 0;
  }
}

export const PvpShopPanel: React.FC<PvpShopPanelProps> = React.memo(
  ({
    localPlayer,
    opponentPlayer = null,
    pauseRemainingMs,
    roundNumber,
    eliminatedName,
    killerName,
    shopFeedback,
    onBuyItem,
    onSetPauseReady,
  }) => {
    const [activeCategory, setActiveCategory] =
      useState<PvpShopCategory>('AMMO');

    const secondsLeft = Math.max(0, pauseRemainingMs / 1000);
    const progressPct = Math.max(
      0,
      Math.min(100, (pauseRemainingMs / PVP_KILL_PAUSE_DURATION_MS) * 100)
    );
    const visibleItems = PVP_SHOP_CATALOG.filter(
      (item) => item.category === activeCategory
    );
    const isLocalReady = Boolean(localPlayer.pauseReady);
    const isOpponentReady = Boolean(opponentPlayer?.pauseReady);

    return (
      <SciFiPanel
        variant="modal-header-line"
        className="pointer-events-auto w-full max-w-4xl p-2.5 sm:p-5 space-y-2.5 sm:space-y-3.5 max-h-[calc(100dvh-4rem)] overflow-y-auto touch-scroll-y scifi-scroll"
        data-testid="pvp-shop-panel"
      >
        {/* Cabecera sincronizada de pausa de 15 segundos */}
        <div className="flex flex-wrap items-center justify-between gap-2 sm:gap-3 border-b border-teal-500/25 pb-2 sm:pb-3">
          <div className="flex items-start gap-2 min-w-0">
            <GreenBadgeIcon name="SHOP" tone="cyan" size={28} className="mt-0.5 shrink-0" />
            <div className="space-y-0.5 min-w-0">
              <div className="inline-flex items-center gap-1.5 text-[9px] sm:text-[10px] font-mono-tabular uppercase tracking-wider text-emerald-300 font-bold">
                <Shield className="w-3 h-3 shrink-0" />
                <span className="truncate">
                  ZONA SEGURA · RONDA {roundNumber}
                </span>
              </div>
              <h2 className="text-sm sm:text-lg font-extrabold text-teal-50 flex items-center gap-1.5 tracking-wide">
                <ShoppingCart className="w-4 h-4 text-cyan-300 shrink-0" />
                <span className="truncate">TIENDA TÁCTICA</span>
              </h2>
              {eliminatedName && (
                <p className="hidden sm:block text-[11px] font-mono-tabular text-teal-200/80">
                  {killerName
                    ? `${killerName} eliminó a ${eliminatedName}. Mejoras activas al reanudar.`
                    : `${eliminatedName} fue eliminado. Mejoras activas al reanudar.`}
                </p>
              )}
            </div>
          </div>

          <div className="flex items-center gap-1.5 sm:gap-2.5 shrink-0">
            {/* Saldo temporal de créditos */}
            <div
              className="rounded-lg border border-amber-400/50 bg-[#141005]/90 px-2.5 sm:px-3 py-1 sm:py-1.5 text-right"
              data-testid="pvp-shop-credits"
            >
              <div className="text-[9px] sm:text-[10px] font-mono-tabular uppercase text-amber-300/90 flex items-center justify-end gap-1">
                <Coins className="w-3 h-3" />
                <span>Créditos</span>
              </div>
              <div className="text-sm sm:text-lg font-black font-mono-tabular text-amber-200">
                {localPlayer.credits} CR
              </div>
            </div>

            {/* Cuenta atrás sincronizada de 15 s */}
            <div
              className="rounded-lg border border-cyan-400/55 bg-[#041822]/90 px-2.5 sm:px-3.5 py-1 sm:py-1.5 text-center min-w-[74px] sm:min-w-[92px]"
              data-testid="pvp-pause-countdown"
            >
              <div className="text-[9px] sm:text-[10px] font-mono-tabular uppercase text-cyan-300 flex items-center justify-center gap-1">
                <Timer className="w-3 h-3" />
                <span>Reanuda</span>
              </div>
              <div className="text-base sm:text-xl font-black font-mono-tabular text-cyan-100">
                {secondsLeft.toFixed(1)}s
              </div>
            </div>
          </div>
        </div>

        {/* Barra segmentada estilo Geometric Arena de cuenta regresiva 15 s */}
        <SciFiBar
          percent={progressPct}
          heightClass="h-2"
          segmented
          useMintSpriteFill={secondsLeft > 3}
          fillClassName={
            secondsLeft <= 3 ? 'bg-rose-400 animate-pulse' : 'bg-cyan-400'
          }
        />

        {/* Barra de confirmación LISTO: reanuda de inmediato si ambos confirman */}
        {onSetPauseReady && (
          <div
            className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-teal-400/35 bg-[#041620]/90 px-2.5 sm:px-3.5 py-2"
            data-testid="pvp-shop-ready-bar"
          >
            <div className="flex flex-wrap items-center gap-2 text-[11px] font-mono-tabular">
              <span
                className={`inline-flex items-center gap-1.5 rounded-md border px-2 py-0.5 font-bold ${
                  isLocalReady
                    ? 'border-emerald-400/60 bg-emerald-950/60 text-emerald-200'
                    : 'border-teal-500/35 bg-[#061e2a] text-teal-200/85'
                }`}
                data-testid="pvp-shop-local-ready-status"
              >
                <CheckCircle2
                  className={`w-3.5 h-3.5 ${
                    isLocalReady ? 'text-emerald-300' : 'text-teal-400/50'
                  }`}
                />
                <span>Tú: {isLocalReady ? 'LISTO' : 'Abasteciendo'}</span>
              </span>

              <span
                className={`inline-flex items-center gap-1.5 rounded-md border px-2 py-0.5 font-bold ${
                  isOpponentReady
                    ? 'border-emerald-400/60 bg-emerald-950/60 text-emerald-200'
                    : 'border-slate-600/60 bg-slate-900/70 text-slate-300'
                }`}
                data-testid="pvp-shop-opponent-ready-status"
              >
                <CheckCircle2
                  className={`w-3.5 h-3.5 ${
                    isOpponentReady ? 'text-emerald-300' : 'text-slate-500'
                  }`}
                />
                <span className="truncate max-w-[160px]">
                  {opponentPlayer?.name ?? 'Rival'}:{' '}
                  {isOpponentReady ? 'LISTO' : 'Abasteciendo'}
                </span>
              </span>

              <span className="hidden md:inline text-[10px] text-teal-300/75">
                Si ambos presionan LISTO, el combate comienza de inmediato.
              </span>
            </div>

            <SciFiButton
              size="sm"
              tone={isLocalReady ? 'amber' : 'mint'}
              active={isLocalReady}
              onClick={() => onSetPauseReady(!isLocalReady)}
              className="shrink-0"
              data-testid="pvp-shop-ready-btn"
            >
              <CheckCircle2 className="w-3.5 h-3.5" />
              <span>
                {isLocalReady
                  ? isOpponentReady
                    ? 'REANUDANDO...'
                    : 'LISTO ✓ (Cancelar)'
                  : 'LISTO PARA COMBATIR'}
              </span>
            </SciFiButton>
          </div>
        )}

        {/* Pestañas de categoría */}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-1.5">
            {CATEGORY_TABS.map((tab) => {
              const active = activeCategory === tab.id;
              return (
                <SciFiButton
                  key={tab.id}
                  size="sm"
                  tone={active ? 'mint' : 'mint'}
                  active={active}
                  onClick={() => setActiveCategory(tab.id)}
                  data-testid={`pvp-shop-tab-${tab.id.toLowerCase()}`}
                >
                  {tab.icon}
                  <span>{tab.label}</span>
                </SciFiButton>
              );
            })}
          </div>

          <span className="text-[10px] font-mono-tabular text-teal-300/75">
            Solo usa créditos de partida · Tus Estelas permanentes no se gastan
          </span>
        </div>

        {/* Feedback de compra */}
        {shopFeedback && (
          <div
            className={`rounded-lg border px-3 py-1.5 text-xs font-mono-tabular flex items-center gap-2 ${
              shopFeedback.ok
                ? 'border-emerald-400/55 bg-emerald-950/45 text-emerald-200'
                : 'border-rose-400/55 bg-rose-950/45 text-rose-200'
            }`}
            data-testid="pvp-shop-feedback"
          >
            <Sparkles className="w-3.5 h-3.5 shrink-0" />
            <span>{shopFeedback.message}</span>
          </div>
        )}

        {/* Grilla de artículos */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
          {visibleItems.map((item) => {
            const isTank = item.category === 'TANK' && item.tankId;
            const isAmmo =
              item.category === 'AMMO' &&
              item.ammoType &&
              item.ammoType !== 'NORMAL';

            const ownedTank = isTank
              ? localPlayer.ownedTanks.includes(item.tankId!)
              : false;
            const equippedNext =
              isTank && localPlayer.pendingTankId === item.tankId;

            const ammoCfg = isAmmo ? PVP_AMMO_CONFIGS[item.ammoType!] : null;
            const ammoCurrent = isAmmo
              ? localPlayer.ammoReserves[
                  item.ammoType as 'RICOCHET' | 'AREA' | 'STICKY'
                ]
              : 0;
            const ammoFull = ammoCfg
              ? ammoCurrent >= ammoCfg.maxReserve
              : false;

            const tier = getItemCurrentTier(localPlayer, item);
            const maxedUpgrade = !isTank && !isAmmo && tier >= item.maxTier;

            const canAfford = localPlayer.credits >= item.price;
            const disabled =
              ownedTank || ammoFull || maxedUpgrade || !canAfford;

            let statusBadge = `${item.price} CR`;
            if (ownedTank) {
              statusBadge = equippedNext ? 'EQUIPADO' : 'ADQUIRIDO';
            } else if (maxedUpgrade) {
              statusBadge = `MÁX (${tier}/${item.maxTier})`;
            } else if (ammoFull && ammoCfg) {
              statusBadge = `LLENO (${ammoCurrent}/${ammoCfg.maxReserve})`;
            }

            const tankEvolution = isTank
              ? getPvpTankEvolutionSpec(item.tankId!, true)
              : null;
            const tankAbility = isTank
              ? getPvpTankAbilitySpec(item.tankId!)
              : null;

            return (
              <div
                key={item.id}
                className={`rounded-xl border p-3 flex flex-col justify-between gap-2.5 bg-[#04141c]/92 transition-colors ${
                  ownedTank || maxedUpgrade
                    ? 'border-emerald-400/50 shadow-[0_0_14px_rgba(16,185,129,0.14)]'
                    : canAfford
                      ? 'border-teal-500/35 hover:border-cyan-300/65'
                      : 'border-slate-700/60 opacity-75'
                }`}
                data-testid={`pvp-shop-item-${item.id}`}
              >
                <div className="space-y-2">
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex items-center gap-2 min-w-0">
                      {tankEvolution && (
                        <div className="rounded-lg border border-teal-500/30 bg-[#030b12]/90 p-1 shrink-0">
                          <TankPreviewSvg evolution={tankEvolution} size={46} />
                        </div>
                      )}
                      <div className="min-w-0">
                        <div className="text-xs font-extrabold text-teal-50 leading-tight">
                          {item.name}
                        </div>
                        {isTank && (
                          <div className="text-[10px] font-mono-tabular text-cyan-300/85 mt-0.5">
                            Chasis Geometric Arena
                          </div>
                        )}
                      </div>
                    </div>
                    <span
                      className={`px-2 py-0.5 rounded text-[10px] font-mono-tabular font-bold shrink-0 ${
                        ownedTank || maxedUpgrade
                          ? 'bg-emerald-950/90 border border-emerald-400/50 text-emerald-200'
                          : canAfford
                            ? 'bg-amber-950/90 border border-amber-400/50 text-amber-200'
                            : 'bg-slate-900 border border-slate-600 text-slate-400'
                      }`}
                    >
                      {statusBadge}
                    </span>
                  </div>

                  <p className="text-[11px] text-teal-200/80 leading-snug">
                    {item.description}
                  </p>

                  {isTank && tankAbility && (
                    <div className="flex items-center gap-2 rounded-lg border border-cyan-400/30 bg-[#051822]/90 px-2 py-1.5">
                      <SkillArtIcon abilityKind={tankAbility.kind} size={24} />
                      <div className="min-w-0 leading-tight">
                        <div className="text-[10px] font-mono-tabular font-bold text-cyan-200 truncate">
                          [ESPACIO] {tankAbility.name}
                        </div>
                        <div className="text-[10px] text-teal-200/75 line-clamp-2">
                          {tankAbility.description}
                        </div>
                      </div>
                    </div>
                  )}

                  {isAmmo && ammoCfg && (
                    <div className="flex items-center justify-between text-[10px] font-mono-tabular text-cyan-200/85 pt-1.5 border-t border-teal-500/20">
                      <span>
                        Daño: {ammoCfg.damage} · Tecla [{ammoCfg.hotkey}]
                      </span>
                      <span className="font-bold">
                        Stock: {ammoCurrent}/{ammoCfg.maxReserve}
                      </span>
                    </div>
                  )}

                  {!isTank && !isAmmo && (
                    <div className="flex items-center justify-between text-[10px] font-mono-tabular text-cyan-200/80 pt-1.5 border-t border-teal-500/20">
                      <span>Nivel</span>
                      <div className="flex items-center gap-2">
                        <TacticalPips
                          filled={tier}
                          total={item.maxTier}
                          variant="dots"
                          size={11}
                          tone={item.category === 'ABILITY' ? 'cyan' : 'emerald'}
                        />
                        <span className="font-bold">
                          {tier}/{item.maxTier}
                        </span>
                      </div>
                    </div>
                  )}
                </div>

                <SciFiButton
                  size="sm"
                  tone={
                    ownedTank || maxedUpgrade
                      ? 'mint'
                      : isAmmo
                        ? 'amber'
                        : 'mint'
                  }
                  disabled={disabled}
                  onClick={() => onBuyItem(item.id)}
                  className="w-full"
                  data-testid={`pvp-shop-buy-${item.id}`}
                >
                  {ownedTank || maxedUpgrade ? (
                    <>
                      <CheckCircle2 className="w-3.5 h-3.5" />
                      <span>{ownedTank ? 'Adquirido' : 'Nivel máximo'}</span>
                    </>
                  ) : ammoFull ? (
                    <span>Reserva llena</span>
                  ) : !canAfford ? (
                    <span>Faltan {item.price - localPlayer.credits} CR</span>
                  ) : (
                    <>
                      <Flame className="w-3.5 h-3.5" />
                      <span>Comprar · {item.price} CR</span>
                    </>
                  )}
                </SciFiButton>
              </div>
            );
          })}
        </div>
      </SciFiPanel>
    );
  }
);

PvpShopPanel.displayName = 'PvpShopPanel';
