import React, { useEffect, useMemo, useState } from 'react';
import { Coins } from 'lucide-react';
import {
  COSMETIC_LOADOUT_BALANCE_CAPS,
  COSMETIC_SHOP_CATALOG,
  resolveValidatedLoadoutBonuses,
  type CosmeticShopCategory,
  type CosmeticShopItemSpec,
} from '../../shared/config/CosmeticsAndRankingConfig';
import {
  EVOLUTION_DEFINITIONS,
  INITIAL_EVOLUTION_ID,
} from '../game/config/EvolutionConfig';
import {
  playerCosmeticStore,
  type EquippedCosmeticsSnapshot,
} from '../game/systems/PlayerCosmeticStore';
import {
  accountClient,
  type AccountClientSnapshot,
} from '../network/AccountClient';
import {
  GreenBadgeIcon,
  SciFiButton,
  SciFiGlassTile,
  SciFiHeaderStrip,
  SciFiPanel,
} from './SciFiUiKit';
import { MedievalWeaponShopPanel } from './MedievalWeaponShopPanel';
import { MecaMarketPanel } from './MecaMarketPanel';
import { TankPreviewSvg } from './TankPreviewSvg';

export type MenuShopTabId = CosmeticShopCategory | 'MEDIEVAL' | 'MECA';

interface MenuShopModalProps {
  readonly isOpen: boolean;
  readonly initialTab?: MenuShopTabId;
  readonly onClose: () => void;
  readonly accountSnapshot: AccountClientSnapshot;
  readonly onOpenProfile?: () => void;
}

const SHOP_TABS: readonly {
  readonly id: MenuShopTabId;
  readonly label: string;
}[] = [
  { id: 'SKIN', label: 'Skins de Nave' },
  { id: 'TRAIL', label: 'Estelas Láser' },
  { id: 'TITLE', label: 'Títulos' },
  { id: 'BADGE', label: 'Emblemas' },
  { id: 'MEDIEVAL', label: 'Tienda Medieval' },
  { id: 'MECA', label: 'Mercado MECA' },
];

const PREVIEW_HULL_IDS = [
  { id: INITIAL_EVOLUTION_ID, label: 'Chasis Base' },
  { id: 'assault-l20-hyperion', label: 'Asalto' },
  { id: 'artillery-l20-nova', label: 'Artillería' },
  { id: 'defense-l20-monolith', label: 'Defensa' },
] as const;

const RARITY_STYLES: Readonly<Record<CosmeticShopItemSpec['rarity'], string>> = {
  ESTÁNDAR: 'text-slate-300 border-slate-500/40 bg-slate-900/70',
  RARO: 'text-cyan-200 border-cyan-400/50 bg-cyan-950/60',
  ÉPICO: 'text-violet-200 border-violet-400/55 bg-violet-950/60',
  LEGENDARIO: 'text-amber-200 border-amber-400/60 bg-amber-950/65',
};

export const MenuShopModal: React.FC<MenuShopModalProps> = ({
  isOpen,
  initialTab = 'SKIN',
  onClose,
  accountSnapshot,
  onOpenProfile,
}) => {
  const [activeCategory, setActiveCategory] =
    useState<MenuShopTabId>(initialTab);
  const [cosmetics, setCosmetics] = useState<EquippedCosmeticsSnapshot>(() =>
    playerCosmeticStore.getEquippedSnapshot()
  );
  const [selectedItemId, setSelectedItemId] = useState<string>(
    () => playerCosmeticStore.getEquippedSkinId()
  );
  const [previewHullId, setPreviewHullId] =
    useState<string>(INITIAL_EVOLUTION_ID);
  const [busyItemId, setBusyItemId] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{
    readonly tone: 'ok' | 'error';
    readonly text: string;
  } | null>(null);

  useEffect(() => {
    return playerCosmeticStore.subscribe(setCosmetics);
  }, []);

  useEffect(() => {
    if (!isOpen) return;
    setActiveCategory(initialTab);
    setFeedback(null);
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, initialTab, onClose]);

  const itemsInCategory = useMemo(
    () =>
      activeCategory === 'MEDIEVAL' || activeCategory === 'MECA'
        ? []
        : COSMETIC_SHOP_CATALOG.filter(
            (item) => item.category === activeCategory
          ),
    [activeCategory]
  );

  const selectedItem = useMemo(() => {
    const found = itemsInCategory.find((item) => item.id === selectedItemId);
    return found ?? itemsInCategory[0] ?? COSMETIC_SHOP_CATALOG[0];
  }, [itemsInCategory, selectedItemId]);

  const previewEvolution = useMemo(
    () =>
      EVOLUTION_DEFINITIONS.find((d) => d.id === previewHullId) ??
      EVOLUTION_DEFINITIONS[0],
    [previewHullId]
  );

  if (!isOpen) return null;

  const isEquipped = (item: CosmeticShopItemSpec): boolean => {
    if (item.category === 'SKIN') return cosmetics.skinId === item.id;
    if (item.category === 'TRAIL') return cosmetics.trailId === item.id;
    if (item.category === 'TITLE') return cosmetics.titleId === item.id;
    return cosmetics.badgeId === item.id;
  };

  const isOwned = (item: CosmeticShopItemSpec): boolean =>
    Boolean(item.isDefaultFree) || cosmetics.unlockedIds.has(item.id);

  const activePreviewSkinId =
    selectedItem.category === 'SKIN' ? selectedItem.id : cosmetics.skinId;
  const activePreviewTrailHex =
    selectedItem.category === 'TRAIL'
      ? selectedItem.trailColorHex ?? '#22d3ee'
      : playerCosmeticStore.getEquippedTrailColorHex();

  const handleAction = async (item: CosmeticShopItemSpec) => {
    if (busyItemId) return;
    setFeedback(null);
    const owned = isOwned(item);

    if (accountSnapshot.isAuthenticated) {
      setBusyItemId(item.id);
      try {
        const res = owned
          ? await accountClient.equipShopItem(item.id)
          : await accountClient.purchaseShopItem(item.id);
        setFeedback({
          tone: res.ok ? 'ok' : 'error',
          text: res.message,
        });
      } finally {
        setBusyItemId(null);
      }
      return;
    }

    const res = owned
      ? playerCosmeticStore.equipLocalCosmetic(item.id)
      : playerCosmeticStore.purchaseLocalCosmetic(item.id);
    setFeedback({
      tone: res.ok ? 'ok' : 'error',
      text: res.message,
    });
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Tienda de Skins y Cosméticos"
      data-testid="menu-shop-modal"
      className="pointer-events-auto fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-sm p-1.5 sm:p-5 select-none"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <SciFiPanel
        variant="modal-header-line"
        className={`w-full ${
          activeCategory === 'MECA' ? 'max-w-7xl' : 'max-w-5xl'
        } max-h-[95dvh] sm:max-h-[92dvh] flex flex-col overflow-hidden transition-[max-width] duration-200`}
      >
        {/* Encabezado compacto de una sola fila en móvil */}
        <SciFiHeaderStrip className="shrink-0 flex items-center justify-between gap-2 px-3 sm:px-6 py-2 sm:py-3.5 border-b border-teal-500/30">
          <div className="flex items-center gap-2 sm:gap-3 min-w-0">
            <GreenBadgeIcon name="SHOP" tone="amber" size={26} className="shrink-0" />
            <div className="min-w-0">
              <h2 className="text-sm sm:text-lg font-extrabold tracking-wider uppercase text-teal-50 truncate">
                TIENDA DEL HANGAR
              </h2>
              <p className="hidden sm:block text-[11px] font-mono-tabular text-teal-300/80 truncate">
                {activeCategory === 'MEDIEVAL'
                  ? 'Forja y mejora armas de Arena Medieval usando Monedas de Oro'
                  : 'Skins, estelas láser, títulos y emblemas aplicables en Online y Offline'}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1.5 sm:gap-2.5 shrink-0">
            {activeCategory === 'MEDIEVAL' ? (
              <SciFiGlassTile
                className="inline-flex items-center gap-1.5 px-2 sm:px-3 py-1 border border-yellow-400/65 bg-amber-950/55"
                data-testid="menu-shop-gold-balance"
              >
                <Coins className="w-4 h-4 text-yellow-300 shrink-0" />
                <div className="leading-tight">
                  <span className="hidden sm:block text-[9px] font-mono-tabular uppercase tracking-wider text-yellow-300/85">
                    Monedas de Oro
                  </span>
                  <span className="text-xs sm:text-sm font-mono-tabular font-extrabold text-yellow-100">
                    {cosmetics.goldCoins.toLocaleString('es-ES')}
                  </span>
                </div>
              </SciFiGlassTile>
            ) : (
              <SciFiGlassTile
                className="inline-flex items-center gap-1.5 px-2 sm:px-3 py-1 border border-amber-400/55"
                data-testid="menu-shop-estelas-balance"
              >
                <GreenBadgeIcon name="STAR" tone="amber" size={15} />
                <div className="leading-tight">
                  <span className="hidden sm:block text-[9px] font-mono-tabular uppercase tracking-wider text-amber-300/80">
                    Estelas
                  </span>
                  <span className="text-xs sm:text-sm font-mono-tabular font-extrabold text-amber-100">
                    {cosmetics.estelas.toLocaleString('es-ES')}
                  </span>
                </div>
              </SciFiGlassTile>
            )}

            {onOpenProfile && (
              <SciFiButton
                size="sm"
                tone="mint"
                onClick={onOpenProfile}
                className="hidden md:inline-flex"
              >
                <GreenBadgeIcon name="EXPERIENCE" tone="cyan" size={16} />
                <span>
                  {activeCategory === 'MEDIEVAL'
                    ? 'Logros (+Oro)'
                    : 'Logros (+Estelas)'}
                </span>
              </SciFiButton>
            )}

            <SciFiButton size="sm" tone="rose" onClick={onClose}>
              <span>Cerrar</span>
            </SciFiButton>
          </div>
        </SciFiHeaderStrip>

        {/* Cuerpo desplazable único en móvil (pestañas + vista previa + catálogo); 2 columnas en escritorio */}
        <div className="flex-1 min-h-0 flex flex-col overflow-y-auto lg:overflow-hidden touch-scroll-y scifi-scroll">
          {/* Pestañas de categoría */}
          <div className="shrink-0 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 px-3 sm:px-6 py-2 border-b border-teal-500/20 bg-[#031014]/75">
            <div
              className="flex items-center gap-1.5 overflow-x-auto touch-scroll-x pb-0.5 sm:pb-0"
              role="tablist"
            >
              {SHOP_TABS.map((tab) => {
                const active = activeCategory === tab.id;
                return (
                  <SciFiButton
                    key={tab.id}
                    role="tab"
                    aria-selected={active}
                    size="sm"
                    tone={active ? 'amber' : 'mint'}
                    active={active}
                    className="shrink-0"
                    data-testid={`shop-tab-${tab.id}`}
                    onClick={() => {
                      setActiveCategory(tab.id);
                      if (tab.id !== 'MEDIEVAL' && tab.id !== 'MECA') {
                        const first = COSMETIC_SHOP_CATALOG.find(
                          (i) => i.category === tab.id
                        );
                        if (first) setSelectedItemId(first.id);
                      }
                    }}
                  >
                    <span>{tab.label}</span>
                  </SciFiButton>
                );
              })}
              {onOpenProfile && (
                <SciFiButton
                  size="sm"
                  tone="mint"
                  onClick={onOpenProfile}
                  className="md:hidden shrink-0"
                >
                  <span>Logros ★</span>
                </SciFiButton>
              )}
            </div>

            <span className="text-[10px] sm:text-[11px] font-mono-tabular text-teal-300/80">
              {accountSnapshot.isAuthenticated
                ? 'Sincronizado Online y Offline'
                : 'Guardado local (Online y Offline)'}
            </span>
          </div>

          {activeCategory === 'MEDIEVAL' ? (
            <MedievalWeaponShopPanel
              accountSnapshot={accountSnapshot}
              goldCoinsBalance={cosmetics.goldCoins}
            />
          ) : activeCategory === 'MECA' ? (
            <MecaMarketPanel
              accountSnapshot={accountSnapshot}
              estelasBalance={cosmetics.estelas}
              equippedSkinId={cosmetics.skinId}
              equippedTrailId={cosmetics.trailId}
            />
          ) : (
          <div className="flex flex-col lg:flex-1 lg:min-h-0 lg:grid lg:grid-cols-12">
            {/* Panel de vista previa en vivo */}
            <aside className="lg:col-span-4 p-3 sm:p-5 border-b lg:border-b-0 lg:border-r border-teal-500/25 bg-[#031115]/90 flex flex-col justify-between gap-2.5 sm:gap-4 shrink-0 lg:overflow-y-auto scifi-scroll">
              <div className="space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11px] font-mono-tabular uppercase tracking-wider text-teal-300/80">
                    Vista previa en vivo
                  </span>
                  <span
                    className={`px-2 py-0.5 rounded border text-[10px] font-mono-tabular font-bold uppercase ${RARITY_STYLES[selectedItem.rarity]}`}
                  >
                    {selectedItem.rarity}
                  </span>
                </div>

                {/* Escenario de previsualización con loseta de cristal */}
                <SciFiGlassTile
                  selected
                  className="relative border border-teal-500/35 p-3 sm:p-5 flex flex-col items-center justify-center min-h-[125px] sm:min-h-[180px] overflow-hidden"
                  style={{
                    backgroundImage:
                      'radial-gradient(rgba(45, 212, 191, 0.16) 1px, transparent 1px)',
                    backgroundSize: '14px 14px',
                  }}
                >
                  {/* Halo de estela láser */}
                  <div
                    aria-hidden="true"
                    className="pointer-events-none absolute inset-0 opacity-25"
                    style={{
                      background: `radial-gradient(circle at 50% 50%, ${activePreviewTrailHex} 0%, transparent 64%)`,
                    }}
                  />

                {selectedItem.category === 'BADGE' && selectedItem.badgeIconName ? (
                  <div className="relative z-10 flex flex-col items-center gap-3">
                    <GreenBadgeIcon
                      name={selectedItem.badgeIconName}
                      tone={selectedItem.badgeTone ?? 'emerald'}
                      size={74}
                    />
                    <span className="text-xs font-mono-tabular text-teal-200">
                      Visible en Perfil y Ranking
                    </span>
                  </div>
                ) : selectedItem.category === 'TITLE' ? (
                  <div className="relative z-10 flex flex-col items-center gap-3 text-center">
                    <TankPreviewSvg
                      evolution={previewEvolution}
                      skinId={cosmetics.skinId}
                      size={84}
                    />
                    <span
                      className="px-3 py-1 rounded-md border text-xs font-mono-tabular font-bold uppercase tracking-wider bg-[#041418]/90"
                      style={{
                        borderColor: selectedItem.accentHex,
                        color: selectedItem.accentHex,
                      }}
                    >
                      {selectedItem.name}
                    </span>
                  </div>
                ) : (
                  <div className="relative z-10 flex flex-col items-center gap-2">
                    <TankPreviewSvg
                      evolution={previewEvolution}
                      skinId={activePreviewSkinId}
                      size={112}
                    />
                    {selectedItem.category === 'TRAIL' && (
                      <div className="flex items-center gap-2 mt-1">
                        <span
                          className="h-2 w-24 rounded-full"
                          style={{
                            background: `linear-gradient(90deg, transparent 0%, ${activePreviewTrailHex} 50%, #ffffff 100%)`,
                            boxShadow: `0 0 12px ${activePreviewTrailHex}`,
                          }}
                        />
                        <span className="text-[10px] font-mono-tabular text-teal-200">
                          Haz Láser
                        </span>
                      </div>
                    )}
                  </div>
                )}
              </SciFiGlassTile>

              {/* Selector rápido de chasis para probar skins */}
              {(selectedItem.category === 'SKIN' ||
                selectedItem.category === 'TRAIL') && (
                <div className="grid grid-cols-4 gap-1.5">
                  {PREVIEW_HULL_IDS.map((hull) => (
                    <button
                      key={hull.id}
                      type="button"
                      onClick={() => setPreviewHullId(hull.id)}
                      className={`px-1.5 py-1 rounded border text-[10px] font-mono-tabular font-semibold transition-colors cursor-pointer ${
                        previewHullId === hull.id
                          ? 'bg-emerald-950/80 border-emerald-400/75 text-emerald-100'
                          : 'bg-[#041317] border-teal-800/60 text-teal-300/75 hover:border-teal-500/60'
                      }`}
                    >
                      {hull.label}
                    </button>
                  ))}
                </div>
              )}

              <div className="space-y-2 pt-1">
                <h3 className="text-base font-extrabold text-teal-50">
                  {selectedItem.name}
                </h3>
                <p className="text-xs text-teal-200/80 leading-relaxed">
                  {selectedItem.description}
                </p>

                {/* Detalles de impacto visual y ventaja balanceada para Skins */}
                {selectedItem.category === 'SKIN' && selectedItem.skinGameplay && (
                  <div className="rounded-xl border border-emerald-400/35 bg-[#03151b]/90 p-2.5 space-y-1.5 font-mono-tabular">
                    <div className="flex items-center justify-between gap-2 text-[11px]">
                      <span className="font-bold text-emerald-300">
                        +{selectedItem.skinGameplay.bonusMaxHp} HP MÁXIMO
                      </span>
                      <span className="rounded bg-cyan-500/15 px-1.5 py-0.5 text-[10px] font-bold text-cyan-200">
                        FX: {selectedItem.skinGameplay.thrusterStyle}
                      </span>
                    </div>
                    <div className="text-[11px] font-bold text-amber-200">
                      Pasiva: {selectedItem.skinGameplay.passiveName}
                    </div>
                    <p className="text-[11px] text-teal-200/85 leading-snug">
                      {selectedItem.skinGameplay.passiveSummary}
                    </p>
                  </div>
                )}

                {/* Detalles de impacto visual y ventaja balanceada para Estelas Láser */}
                {selectedItem.category === 'TRAIL' && selectedItem.trailGameplay && (
                  <div className="rounded-xl border border-cyan-400/35 bg-[#03151b]/90 p-2.5 space-y-1.5 font-mono-tabular">
                    <div className="flex items-center justify-between gap-2 text-[11px]">
                      <span className="font-bold text-cyan-300">
                        +{Math.round(selectedItem.trailGameplay.damageBonusRatio * 100)}% DAÑO LÁSER
                      </span>
                      <span className="rounded bg-violet-500/15 px-1.5 py-0.5 text-[10px] font-bold text-violet-200">
                        VFX: {selectedItem.trailGameplay.vfxStyle}
                      </span>
                    </div>
                    <div className="text-[11px] font-bold text-amber-200">
                      Propiedad: {selectedItem.trailGameplay.passiveName}
                    </div>
                    <p className="text-[11px] text-teal-200/85 leading-snug">
                      {selectedItem.trailGameplay.passiveSummary}
                    </p>
                  </div>
                )}

                {/* Resumen de balance activo */}
                {(selectedItem.category === 'SKIN' ||
                  selectedItem.category === 'TRAIL') && (() => {
                  const activeLoadout = resolveValidatedLoadoutBonuses({
                    skinId: cosmetics.skinId,
                    trailId: cosmetics.trailId,
                  });
                  return (
                    <div className="rounded-lg border border-teal-500/25 bg-[#020e12]/80 px-2.5 py-1.5 text-[10px] font-mono-tabular text-teal-300/80">
                      <div className="flex items-center justify-between">
                        <span>Equipado actual:</span>
                        <span className="font-bold text-emerald-200">
                          +{activeLoadout.bonusMaxHp} HP · +
                          {Math.round((activeLoadout.damageMultiplier - 1) * 100)}% daño
                        </span>
                      </div>
                      <div className="text-[9px] text-teal-400/65 mt-0.5">
                        Tope competitivo anti-pay-to-win: máx. +{COSMETIC_LOADOUT_BALANCE_CAPS.maxBonusHp} HP y +{Math.round(COSMETIC_LOADOUT_BALANCE_CAPS.maxDamageBonusRatio * 100)}% daño.
                      </div>
                    </div>
                  );
                })()}
              </div>
            </div>

            <div className="space-y-2.5 pt-2 border-t border-teal-500/20">
              {feedback && (
                <div
                  className={`px-3 py-2 rounded-lg border text-xs font-mono-tabular ${
                    feedback.tone === 'ok'
                      ? 'bg-emerald-950/75 border-emerald-400/60 text-emerald-200'
                      : 'bg-rose-950/75 border-rose-400/60 text-rose-200'
                  }`}
                >
                  {feedback.text}
                </div>
              )}

              <SciFiButton
                size="md"
                tone={
                  isEquipped(selectedItem)
                    ? 'mint'
                    : isOwned(selectedItem)
                      ? 'mint'
                      : 'amber'
                }
                disabled={
                  busyItemId !== null ||
                  isEquipped(selectedItem) ||
                  (!isOwned(selectedItem) &&
                    cosmetics.estelas < selectedItem.priceEstelas)
                }
                onClick={() => void handleAction(selectedItem)}
                className="w-full"
                data-testid="menu-shop-action-btn"
              >
                {busyItemId === selectedItem.id ? (
                  <span>Procesando...</span>
                ) : isEquipped(selectedItem) ? (
                  <>
                    <GreenBadgeIcon name="CHECK" tone="emerald" size={16} />
                    <span>EQUIPADO ACTUALMENTE</span>
                  </>
                ) : isOwned(selectedItem) ? (
                  <>
                    <GreenBadgeIcon name="ENERGY" tone="emerald" size={16} />
                    <span>EQUIPAR AHORA</span>
                  </>
                ) : (
                  <>
                    <GreenBadgeIcon name="STAR" tone="amber" size={16} />
                    <span>
                      COMPRAR · {selectedItem.priceEstelas} ESTELAS
                    </span>
                  </>
                )}
              </SciFiButton>
            </div>
          </aside>

          {/* Cuadrícula de artículos con scroll temático Bar_1 + Slider_1 */}
          <div className="lg:col-span-8 p-3 sm:p-5 lg:overflow-y-auto lg:touch-scroll-y scifi-scroll">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 sm:gap-3">
              {itemsInCategory.map((item) => {
                const owned = isOwned(item);
                const equipped = isEquipped(item);
                const isSelected = selectedItem.id === item.id;
                const affordable = cosmetics.estelas >= item.priceEstelas;

                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => setSelectedItemId(item.id)}
                    data-testid={`shop-item-${item.id}`}
                    className={`scifi-tile scifi-tile--interactive group text-left p-3.5 border transition-all cursor-pointer flex items-center gap-3.5 ${
                      isSelected
                        ? 'scifi-tile--selected border-emerald-400/80 shadow-[0_0_20px_rgba(52,211,153,0.2)]'
                        : 'border-teal-500/25 hover:border-teal-400/60'
                    }`}
                  >
                    {/* Miniatura del artículo */}
                    <div className="w-16 h-16 rounded-xl bg-[#020b0e] border border-teal-500/30 flex items-center justify-center shrink-0">
                      {item.category === 'SKIN' ? (
                        <TankPreviewSvg
                          evolution={EVOLUTION_DEFINITIONS[0]}
                          skinId={item.id}
                          size={52}
                        />
                      ) : item.category === 'TRAIL' ? (
                        <span
                          className="w-10 h-10 rounded-full border-2"
                          style={{
                            borderColor: item.trailColorHex ?? '#22d3ee',
                            background: `radial-gradient(circle, #ffffff 0%, ${item.trailColorHex ?? '#22d3ee'} 55%, transparent 100%)`,
                            boxShadow: `0 0 14px ${item.trailColorHex ?? '#22d3ee'}`,
                          }}
                        />
                      ) : item.category === 'BADGE' && item.badgeIconName ? (
                        <GreenBadgeIcon
                          name={item.badgeIconName}
                          tone={item.badgeTone ?? 'emerald'}
                          size={42}
                        />
                      ) : (
                        <span
                          className="text-[10px] font-mono-tabular font-extrabold uppercase text-center px-1 leading-tight"
                          style={{ color: item.accentHex }}
                        >
                          TÍTULO
                        </span>
                      )}
                    </div>

                    {/* Información y precio */}
                    <div className="min-w-0 flex-1 space-y-1">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-sm font-bold text-teal-50 truncate">
                          {item.name}
                        </span>
                        <span
                          className={`px-1.5 py-0.5 rounded border text-[9px] font-mono-tabular font-bold shrink-0 ${RARITY_STYLES[item.rarity]}`}
                        >
                          {item.rarity}
                        </span>
                      </div>

                      <p className="text-[11px] text-teal-200/70 line-clamp-2 leading-snug">
                        {item.description}
                      </p>

                      {item.category === 'SKIN' && item.skinGameplay && (
                        <div className="flex flex-wrap items-center gap-1.5 pt-0.5 text-[10px] font-mono-tabular">
                          <span className="rounded bg-emerald-500/15 px-1.5 py-0.5 font-bold text-emerald-300">
                            +{item.skinGameplay.bonusMaxHp} HP
                          </span>
                          <span className="truncate text-amber-200/90">
                            {item.skinGameplay.passiveName}
                          </span>
                        </div>
                      )}

                      {item.category === 'TRAIL' && item.trailGameplay && (
                        <div className="flex flex-wrap items-center gap-1.5 pt-0.5 text-[10px] font-mono-tabular">
                          <span className="rounded bg-cyan-500/15 px-1.5 py-0.5 font-bold text-cyan-300">
                            +{Math.round(item.trailGameplay.damageBonusRatio * 100)}% Daño
                          </span>
                          <span className="truncate text-amber-200/90">
                            {item.trailGameplay.passiveName}
                          </span>
                        </div>
                      )}

                      <div className="flex items-center justify-between pt-1">
                        {equipped ? (
                          <span className="text-[11px] font-mono-tabular font-bold text-emerald-300">
                            EQUIPADO
                          </span>
                        ) : owned ? (
                          <span className="text-[11px] font-mono-tabular font-semibold text-cyan-300">
                            EN TU COLECCIÓN
                          </span>
                        ) : (
                          <span
                            className={`text-xs font-mono-tabular font-extrabold ${
                              affordable ? 'text-amber-300' : 'text-rose-300'
                            }`}
                          >
                            {item.priceEstelas} Estelas
                          </span>
                        )}

                        <span className="text-[10px] font-mono-tabular text-teal-400/80">
                          Online · Offline
                        </span>
                      </div>
                    </div>
                  </button>
                );
              })}
            </div>
          </div>
          </div>
          )}
        </div>
      </SciFiPanel>
    </div>
  );
};
