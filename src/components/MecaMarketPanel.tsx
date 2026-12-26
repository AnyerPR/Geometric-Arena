import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  Check,
  Lock,
  Minus,
  Wrench,
} from 'lucide-react';
import { EVOLUTION_DEFINITIONS } from '../../shared/config/EvolutionConfig';
import {
  MECA_CHASSIS_CATALOG,
  MECA_COMPONENT_CATALOG,
  MECA_MAX_PRESETS,
} from '../../shared/config/MecaCatalogConfig';
import type { MecaPurchaseItemKind } from '../../shared/meca/MecaPersistence';
import type {
  AccountMecaState,
  MecaAffinityTag,
  MecaChassisDefinition,
  MecaComponentDefinition,
  MecaRarity,
  MecaSlotType,
} from '../../shared/meca/MecaTypes';
import {
  accountClient,
  type AccountClientSnapshot,
} from '../network/AccountClient';
import { playerMecaStore } from '../game/systems/PlayerMecaStore';
import {
  buildMarginalShowcaseComparison,
  simulateMecaMarketPreview,
  type MecaComparisonScalarRow,
  type MecaSubsystemComparisonEntry,
  type MecaWeaponComparisonBlock,
} from '../game/rendering/MecaMarketPreviewHelper';
import { MecaItemThumbnailSvg } from './MecaItemThumbnailSvg';
import { MecaShipPreviewSvg } from './MecaShipPreviewSvg';
import {
  MECA_MARKET_UI_ASSETS,
  MecaCategoryIcon,
  MecaHudIcon,
  MecaRarityStars,
  MecaSegmentedBar,
  resolveMecaMarketAssetUrl,
  resolveStatAssetIcon,
  resolveSubsystemAssetIcon,
  type MecaBarTone,
  type MecaMarketCategoryIconKey,
} from './MecaMarketUiAssets';
import { GreenBadgeIcon, SciFiButton } from './SciFiUiKit';

export interface MecaMarketPanelProps {
  readonly accountSnapshot: AccountClientSnapshot;
  readonly estelasBalance: number;
  readonly equippedSkinId?: string | null;
  readonly equippedTrailId?: string | null;
}

type CategoryFilter = 'ALL' | 'CHASSIS' | MecaSlotType;
type RarityFilter = 'ALL' | MecaRarity;
type MobileWorkshopTab = 'CATALOG' | 'PREVIEW' | 'STATS';
type PreviewViewMode = 'PROJECTED' | 'CURRENT';
type ShowcaseComparisonMode = 'FROM_CLASSIC' | 'MARGINAL_ON_SHOWCASE';

type MarketEntry =
  | { readonly kind: 'chassis'; readonly data: MecaChassisDefinition }
  | { readonly kind: 'component'; readonly data: MecaComponentDefinition };

const ALL_MARKET_ENTRIES: readonly MarketEntry[] = [
  ...MECA_CHASSIS_CATALOG.map((data): MarketEntry => ({ kind: 'chassis', data })),
  ...MECA_COMPONENT_CATALOG.map((data): MarketEntry => ({ kind: 'component', data })),
];

const CATEGORY_FILTER_OPTIONS: readonly {
  readonly id: CategoryFilter;
  readonly label: string;
}[] = [
  { id: 'ALL', label: 'Todo' },
  { id: 'CHASSIS', label: 'Chasis' },
  { id: 'WEAPON', label: 'Cañones' },
  { id: 'THRUSTER', label: 'Propulsores' },
  { id: 'ELECTRIC', label: 'Eléctricos' },
  { id: 'MISSILE', label: 'Misiles' },
  { id: 'TURRET', label: 'Torretas' },
  { id: 'DEFENSE', label: 'Defensas' },
  { id: 'SPECIAL', label: 'Especiales' },
  { id: 'UNIVERSAL', label: 'Universales' },
];

const RARITY_FILTER_OPTIONS: readonly {
  readonly id: RarityFilter;
  readonly label: string;
}[] = [
  { id: 'ALL', label: 'Todas' },
  { id: 'ESTÁNDAR', label: 'Estándar' },
  { id: 'RARO', label: 'Raro' },
  { id: 'ÉPICO', label: 'Épico' },
  { id: 'LEGENDARIO', label: 'Legendario' },
];

const RARITY_LABELS: Readonly<Record<MecaRarity, string>> = {
  'ESTÁNDAR': 'Estándar',
  RARO: 'Raro',
  'ÉPICO': 'Épico',
  LEGENDARIO: 'Legendario',
};

const RARITY_TEXT_COLOR: Readonly<Record<MecaRarity, string>> = {
  'ESTÁNDAR': 'text-slate-200',
  RARO: 'text-sky-300',
  'ÉPICO': 'text-violet-300',
  LEGENDARIO: 'text-amber-300',
};

const RARITY_BORDER_ACCENT: Readonly<Record<MecaRarity, string>> = {
  'ESTÁNDAR': 'border-slate-500/45',
  RARO: 'border-sky-400/55',
  'ÉPICO': 'border-violet-400/60',
  LEGENDARIO: 'border-amber-400/65',
};

const SLOT_LABELS: Readonly<Record<MecaSlotType, string>> = {
  WEAPON: 'Cañón',
  THRUSTER: 'Propulsor',
  ELECTRIC: 'Eléctrico',
  MISSILE: 'Lanzamisiles',
  TURRET: 'Torreta',
  DEFENSE: 'Defensa',
  SPECIAL: 'Especial',
  UNIVERSAL: 'Universal',
};

const AFFINITY_LABELS: Readonly<Record<MecaAffinityTag, string>> = {
  MOBILITY: 'Movilidad',
  FIREPOWER: 'Potencia de fuego',
  ARMOR: 'Blindaje',
  TACTICAL: 'Táctica',
  ENERGY: 'Energía',
};

const SUBSYSTEM_KIND_LABELS: Readonly<Record<string, string>> = {
  ELECTRIC_ARC: 'Arco eléctrico',
  HOMING_MISSILE: 'Misil guiado',
  AUTO_TURRET: 'Torreta automática',
  THRUSTER_VFX: 'Propulsión asistida',
  REACTIVE_ARMOR: 'Blindaje reactivo',
  COOLING_CORE: 'Núcleo criogénico',
};

function makeEntryKey(kind: MecaPurchaseItemKind, id: string): string {
  return `${kind}:${id}`;
}

function getEntryCategoryIconKey(entry: MarketEntry): MecaMarketCategoryIconKey {
  return entry.kind === 'chassis' ? 'CHASSIS' : entry.data.slotType;
}

function generateOperationId(itemKind: MecaPurchaseItemKind, itemId: string): string {
  const rand =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID().slice(0, 12)
      : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
  return `meca-buy-${itemKind}-${itemId}-${rand}`.slice(0, 64);
}

function formatNumberClean(val: number, decimals = 1): string {
  if (!Number.isFinite(val)) return '0';
  if (decimals === 0) return String(Math.round(val));
  return val
    .toFixed(decimals)
    .replace(/\.0+$/, '')
    .replace(/(\.\d*?)0+$/, '$1');
}

function renderToneIcon(tone: MecaComparisonScalarRow['tone']): React.ReactNode {
  switch (tone) {
    case 'IMPROVEMENT':
      return <ArrowUp className="w-3.5 h-3.5 text-emerald-300 shrink-0" aria-hidden="true" />;
    case 'PENALTY':
      return <ArrowDown className="w-3.5 h-3.5 text-rose-300 shrink-0" aria-hidden="true" />;
    case 'WARNING':
      return <AlertTriangle className="w-3.5 h-3.5 text-amber-300 shrink-0" aria-hidden="true" />;
    default:
      return <Minus className="w-3 h-3 text-slate-400 shrink-0" aria-hidden="true" />;
  }
}

function toneTextClass(tone: MecaComparisonScalarRow['tone']): string {
  switch (tone) {
    case 'IMPROVEMENT':
      return 'text-emerald-300';
    case 'PENALTY':
      return 'text-rose-300';
    case 'WARNING':
      return 'text-amber-300';
    default:
      return 'text-slate-300';
  }
}

function resolveScalarBarTone(tone: MecaComparisonScalarRow['tone']): MecaBarTone {
  switch (tone) {
    case 'IMPROVEMENT':
      return 'emerald';
    case 'PENALTY':
      return 'crimson';
    case 'WARNING':
      return 'lime';
    default:
      return 'cyan';
  }
}

/**
 * Calcula un porcentaje visual intuitivo (0-100) para la barra segmentada de cada fila escalar.
 * Representa la proporción del valor proyectado frente al máximo entre actual y proyectado,
 * destacando visualmente los aumentos/reducciones sin inventar escalas artificiales.
 */
function computeScalarBarPercent(row: MecaComparisonScalarRow): number {
  const before = Math.abs(row.before);
  const after = Math.abs(row.after);
  if (before === 0 && after === 0) return 0;
  if (before === 0 && after > 0) return 100;
  const maxRef = Math.max(before, after, 0.0001);
  if (Math.abs(row.delta) < 0.0001) {
    return 65;
  }
  const ratio = (after / maxRef) * 100;
  return Math.max(14, Math.min(100, Math.round(ratio)));
}

function renderScalarRow(row: MecaComparisonScalarRow): React.ReactNode {
  const hasChange = Math.abs(row.delta) >= 0.0001;
  const barPercent = computeScalarBarPercent(row);
  const barTone = resolveScalarBarTone(row.tone);

  return (
    <div
      key={row.key}
      className="py-2 border-b border-teal-500/15 last:border-b-0 space-y-1.5"
      data-testid={`meca-stat-row-${row.key}`}
    >
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <MecaHudIcon
            src={resolveStatAssetIcon(row.key)}
            size={18}
            className="drop-shadow-[0_0_4px_rgba(34,211,238,0.28)]"
          />
          <span className="text-xs font-semibold text-slate-100 truncate">
            {row.label}
          </span>
        </div>

        <span
          className={`inline-flex items-center gap-1 font-mono tabular-nums text-xs font-bold shrink-0 ${toneTextClass(
            row.tone
          )}`}
        >
          {renderToneIcon(row.tone)}
          <span>{row.formattedDelta}</span>
        </span>
      </div>

      <div className="flex items-center gap-2.5 pl-6">
        <div className="flex-1 min-w-0">
          <MecaSegmentedBar
            percent={barPercent}
            tone={barTone}
            height="sm"
            label={`${row.label}: ${row.formattedAfter}`}
            className={hasChange ? 'opacity-100' : 'opacity-60'}
          />
        </div>
        <span className="shrink-0 font-mono tabular-nums text-[11px] text-slate-300">
          <span>{row.formattedBefore}</span>
          <span className="mx-1 text-teal-400/75" aria-hidden="true">
            →
          </span>
          <span className="font-bold text-white">{row.formattedAfter}</span>
        </span>
      </div>
    </div>
  );
}

function renderWeaponComparisonSection(
  weaponComparison: MecaWeaponComparisonBlock
): React.ReactNode {
  if (weaponComparison.mode === 'DIRECT') {
    const afterW = weaponComparison.afterWeapons[0];
    return (
      <div className="space-y-2" data-testid="meca-weapon-comparison-direct">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <MecaHudIcon src={MECA_MARKET_UI_ASSETS.stats.weapon} size={20} />
            <span className="text-xs font-bold text-teal-50 truncate">
              Armamento principal
            </span>
          </div>
          {afterW && (
            <span className="font-mono tabular-nums text-[11px] text-cyan-200/90 shrink-0">
              {afterW.projectilesPerActivation} proy./act. · {Math.round(afterW.cooldownMs)} ms
            </span>
          )}
        </div>
        <div>{weaponComparison.directRows.map((row) => renderScalarRow(row))}</div>
      </div>
    );
  }

  return (
    <div className="space-y-2.5" data-testid="meca-weapon-comparison-breakdown">
      <div className="flex items-center gap-2">
        <MecaHudIcon src={MECA_MARKET_UI_ASSETS.stats.weapon} size={20} />
        <span className="text-xs font-bold text-teal-50">
          Desglose de armamento por arma
        </span>
      </div>
      {weaponComparison.reason && (
        <p className="text-xs leading-relaxed text-amber-100 bg-amber-950/40 border border-amber-400/35 rounded-lg px-3 py-2">
          {weaponComparison.reason}
        </p>
      )}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-1 gap-2.5">
        <div className="rounded-lg border border-teal-500/25 bg-[#020d11]/90 p-2.5 space-y-2">
          <div className="text-xs font-bold text-slate-200">
            Actual ({weaponComparison.beforeWeapons.length})
          </div>
          {weaponComparison.beforeWeapons.map((w) => (
            <div
              key={`bw-${w.slotId}`}
              className="text-[11px] font-mono tabular-nums text-slate-200 border-t border-teal-500/15 pt-1.5 first:border-t-0 first:pt-0 space-y-0.5"
            >
              <div className="font-sans text-xs font-bold text-teal-50 truncate">
                {w.label}
              </div>
              <div>
                Daño/act.: {formatNumberClean(w.activationDamage, 1)} ({w.projectilesPerActivation} proy.) ·{' '}
                {formatNumberClean(w.shotsPerSecond, 2)} disp/s
              </div>
              <div className="text-slate-300">
                Calor/act.: {formatNumberClean(w.heatPerActivation, 2)} · DPS:{' '}
                {formatNumberClean(w.baseDps, 1)}
              </div>
            </div>
          ))}
        </div>

        <div className="rounded-lg border border-cyan-400/40 bg-cyan-950/30 p-2.5 space-y-2">
          <div className="text-xs font-bold text-cyan-100">
            Proyectado ({weaponComparison.afterWeapons.length})
          </div>
          {weaponComparison.afterWeapons.map((w) => (
            <div
              key={`aw-${w.slotId}`}
              className="text-[11px] font-mono tabular-nums text-cyan-50 border-t border-cyan-400/20 pt-1.5 first:border-t-0 first:pt-0 space-y-0.5"
            >
              <div className="font-sans text-xs font-bold text-white truncate">
                {w.label}
              </div>
              <div>
                Daño/act.: {formatNumberClean(w.activationDamage, 1)} ({w.projectilesPerActivation} proy.) ·{' '}
                {formatNumberClean(w.shotsPerSecond, 2)} disp/s
              </div>
              <div className="text-cyan-200">
                Calor/act.: {formatNumberClean(w.heatPerActivation, 2)} · DPS:{' '}
                {formatNumberClean(w.baseDps, 1)}
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

function renderSubsystemsSection(
  subsystems: readonly MecaSubsystemComparisonEntry[]
): React.ReactNode {
  if (subsystems.length === 0) {
    return (
      <div className="text-xs text-slate-300 py-1 leading-relaxed">
        Sin subsistemas autónomos activos en esta configuración.
      </div>
    );
  }

  return (
    <div className="space-y-2" data-testid="meca-subsystems-comparison">
      {subsystems.map((entry) => {
        const sub = entry.after ?? entry.before;
        if (!sub) return null;

        const changeLabel =
          entry.change === 'ADDED'
            ? 'Añadido'
            : entry.change === 'REMOVED'
            ? 'Reemplazado / fuera'
            : entry.change === 'UPDATED'
            ? 'Recalculado'
            : 'Sin cambios';

        const changeClass =
          entry.change === 'ADDED'
            ? 'text-emerald-300'
            : entry.change === 'REMOVED'
            ? 'text-rose-300'
            : entry.change === 'UPDATED'
            ? 'text-amber-300'
            : 'text-slate-300';

        return (
          <div
            key={`${entry.slotId}-${entry.componentId}-${entry.change}`}
            className="rounded-lg border border-teal-500/25 bg-[#020d11]/90 px-3 py-2.5"
          >
            <div className="flex items-start gap-2.5">
              <MecaHudIcon
                src={resolveSubsystemAssetIcon(sub.kind)}
                size={22}
                className="mt-0.5"
              />
              <div className="min-w-0 flex-1 space-y-1">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-bold text-white truncate">
                    {entry.name}
                  </span>
                  <span className={`text-[11px] font-bold shrink-0 ${changeClass}`}>
                    {changeLabel}
                  </span>
                </div>
                <div className="text-[11px] text-teal-200/90">
                  {SUBSYSTEM_KIND_LABELS[sub.kind] ?? sub.kind}
                </div>
                <div className="flex flex-wrap gap-x-3 gap-y-1 font-mono tabular-nums text-[11px] text-slate-200 pt-0.5">
                  <span>Enfriam.: {formatNumberClean(sub.cooldownMs / 1000, 2)} s</span>
                  {sub.baseDamagePerHit > 0 && (
                    <span>
                      Daño: {formatNumberClean(sub.baseDamagePerHit, 1)} × {sub.hitsPerActivation}
                    </span>
                  )}
                  {sub.rangePx > 0 && <span>Alcance: {Math.round(sub.rangePx)} px</span>}
                  {sub.maxActiveEntities > 0 && (
                    <span>Máx. activas: {sub.maxActiveEntities}</span>
                  )}
                </div>
              </div>
            </div>
          </div>
        );
      })}
    </div>
  );
}

export const MecaMarketPanel: React.FC<MecaMarketPanelProps> = ({
  accountSnapshot,
  estelasBalance,
  equippedSkinId = null,
  equippedTrailId = null,
}) => {
  const [mecaState, setMecaState] = useState<AccountMecaState>(() =>
    playerMecaStore.getState()
  );
  const [categoryFilter, setCategoryFilter] = useState<CategoryFilter>('ALL');
  const [rarityFilter, setRarityFilter] = useState<RarityFilter>('ALL');
  const [selectedKey, setSelectedKey] = useState<string>(() =>
    makeEntryKey(ALL_MARKET_ENTRIES[0].kind, ALL_MARKET_ENTRIES[0].data.id)
  );
  const [previewEvolutionId, setPreviewEvolutionId] = useState<string>(
    () => EVOLUTION_DEFINITIONS[0].id
  );
  const [previewViewMode, setPreviewViewMode] = useState<PreviewViewMode>('PROJECTED');
  const [showSlotAnchors, setShowSlotAnchors] = useState<boolean>(true);
  const [showcaseCompareMode, setShowcaseCompareMode] =
    useState<ShowcaseComparisonMode>('FROM_CLASSIC');
  const [mobileTab, setMobileTab] = useState<MobileWorkshopTab>('CATALOG');

  // Flujo de compra con confirmación explícita y protección anti-doble clic
  const [confirmingKey, setConfirmingKey] = useState<string | null>(null);
  const [purchasingKey, setPurchasingKey] = useState<string | null>(null);
  const purchaseInFlightRef = useRef<boolean>(false);
  const [feedback, setFeedback] = useState<{
    readonly tone: 'ok' | 'error';
    readonly text: string;
  } | null>(null);

  useEffect(() => {
    const unsub = playerMecaStore.subscribe((next) => setMecaState(next));
    playerMecaStore.syncFromAccountProgress(
      accountSnapshot.isAuthenticated ? accountSnapshot.progress : null
    );
    return unsub;
  }, [accountSnapshot.isAuthenticated, accountSnapshot.progress]);

  // Reiniciar confirmación cuando cambia la selección o los filtros
  useEffect(() => {
    setConfirmingKey(null);
  }, [selectedKey, categoryFilter, rarityFilter]);

  const ownedChassisSet = useMemo(
    () => new Set(mecaState.ownedChassisIds),
    [mecaState.ownedChassisIds]
  );
  const ownedComponentSet = useMemo(
    () => new Set(mecaState.ownedComponentIds),
    [mecaState.ownedComponentIds]
  );

  const equippedPreset = useMemo(() => {
    if (!mecaState.equippedPresetId) return null;
    return mecaState.presets.find((p) => p.id === mecaState.equippedPresetId) ?? null;
  }, [mecaState.equippedPresetId, mecaState.presets]);

  const equippedChassis = useMemo(() => {
    if (!equippedPreset) return null;
    return (
      MECA_CHASSIS_CATALOG.find((c) => c.id === equippedPreset.chassisId) ?? null
    );
  }, [equippedPreset]);

  const installedComponentIdsInEquipped = useMemo(() => {
    const set = new Set<string>();
    if (equippedPreset) {
      for (const s of equippedPreset.slots) {
        set.add(s.componentId);
      }
    }
    return set;
  }, [equippedPreset]);

  const filteredEntries = useMemo(() => {
    return ALL_MARKET_ENTRIES.filter((entry) => {
      if (rarityFilter !== 'ALL' && entry.data.rarity !== rarityFilter) {
        return false;
      }
      if (categoryFilter === 'ALL') return true;
      if (categoryFilter === 'CHASSIS') return entry.kind === 'chassis';
      return entry.kind === 'component' && entry.data.slotType === categoryFilter;
    });
  }, [categoryFilter, rarityFilter]);

  const selectedEntry: MarketEntry = useMemo(() => {
    const found = ALL_MARKET_ENTRIES.find(
      (entry) => makeEntryKey(entry.kind, entry.data.id) === selectedKey
    );
    return found ?? filteredEntries[0] ?? ALL_MARKET_ENTRIES[0];
  }, [selectedKey, filteredEntries]);

  const selectedFilteredIndex = useMemo(
    () =>
      filteredEntries.findIndex(
        (entry) =>
          makeEntryKey(entry.kind, entry.data.id) ===
          makeEntryKey(selectedEntry.kind, selectedEntry.data.id)
      ),
    [filteredEntries, selectedEntry]
  );

  const handleStepFilteredEntry = (direction: -1 | 1) => {
    if (filteredEntries.length === 0) return;
    const baseIdx = selectedFilteredIndex >= 0 ? selectedFilteredIndex : 0;
    const nextIdx =
      (baseIdx + direction + filteredEntries.length) % filteredEntries.length;
    const target = filteredEntries[nextIdx];
    if (!target) return;
    setSelectedKey(makeEntryKey(target.kind, target.data.id));
    setPreviewViewMode('PROJECTED');
    setFeedback(null);
  };

  const hasActiveFilters = categoryFilter !== 'ALL' || rarityFilter !== 'ALL';

  const previewEvolution = useMemo(
    () =>
      EVOLUTION_DEFINITIONS.find((def) => def.id === previewEvolutionId) ??
      EVOLUTION_DEFINITIONS[0],
    [previewEvolutionId]
  );

  // Simulación pura e inmutable (nunca muta PlayerMecaStore ni persistencia)
  const simulation = useMemo(
    () =>
      simulateMecaMarketPreview({
        selection: { kind: selectedEntry.kind, id: selectedEntry.data.id },
        playerState: {
          ownedChassisIds: mecaState.ownedChassisIds,
          ownedComponentIds: mecaState.ownedComponentIds,
          presets: mecaState.presets,
          equippedPresetId: mecaState.equippedPresetId,
        },
        evolution: previewEvolution,
        skinId: equippedSkinId,
        trailId: equippedTrailId,
        gameMode: 'SURVIVAL_OFFLINE',
      }),
    [
      selectedEntry,
      mecaState.ownedChassisIds,
      mecaState.ownedComponentIds,
      mecaState.presets,
      mecaState.equippedPresetId,
      previewEvolution,
      equippedSkinId,
      equippedTrailId,
    ]
  );

  const marginalShowcaseComparison = useMemo(
    () => buildMarginalShowcaseComparison(simulation),
    [simulation]
  );

  const activeComparisonScalarRows =
    simulation.comparisonIncludesShowcaseChassis &&
    showcaseCompareMode === 'MARGINAL_ON_SHOWCASE' &&
    marginalShowcaseComparison
      ? marginalShowcaseComparison.scalarRows
      : simulation.scalarRows;

  const activeComparisonWeapons =
    simulation.comparisonIncludesShowcaseChassis &&
    showcaseCompareMode === 'MARGINAL_ON_SHOWCASE' &&
    marginalShowcaseComparison
      ? marginalShowcaseComparison.weaponComparison
      : simulation.weaponComparison;

  const activeComparisonSubsystems =
    simulation.comparisonIncludesShowcaseChassis &&
    showcaseCompareMode === 'MARGINAL_ON_SHOWCASE' &&
    marginalShowcaseComparison
      ? marginalShowcaseComparison.subsystemComparison
      : simulation.subsystemComparison;

  const selectedOwned =
    selectedEntry.kind === 'chassis'
      ? ownedChassisSet.has(selectedEntry.data.id)
      : ownedComponentSet.has(selectedEntry.data.id);

  const selectedEntryKey = makeEntryKey(selectedEntry.kind, selectedEntry.data.id);
  const price = selectedEntry.data.priceEstelas;
  const canAfford = estelasBalance >= price;
  const remainingAfterPurchase = estelasBalance - price;
  const isPurchasing = purchasingKey !== null;
  const isConfirmingSelected = confirmingKey === selectedEntryKey;

  const displayedPreviewProfile =
    previewViewMode === 'CURRENT'
      ? simulation.baselineProfile
      : simulation.visualPreviewProfile;

  const isEquippedSlotCompatibleWithEntry = (entry: MarketEntry): boolean => {
    if (!equippedChassis) return true;
    if (entry.kind === 'chassis') return true;
    const comp = entry.data;
    return equippedChassis.slots.some(
      (s) =>
        s.slotType === comp.slotType ||
        (s.slotType === 'UNIVERSAL' && comp.allowedInUniversalSlot)
    );
  };

  const handleRequestConfirmation = () => {
    if (selectedOwned || !canAfford || isPurchasing || purchaseInFlightRef.current) {
      return;
    }
    setFeedback(null);
    setConfirmingKey(selectedEntryKey);
  };

  const handleCancelConfirmation = () => {
    if (isPurchasing) return;
    setConfirmingKey(null);
  };

  const handleConfirmPurchase = async () => {
    if (selectedOwned || !canAfford || isPurchasing || purchaseInFlightRef.current) {
      return;
    }

    purchaseInFlightRef.current = true;
    setPurchasingKey(selectedEntryKey);
    setFeedback(null);

    try {
      if (accountSnapshot.isAuthenticated) {
        const operationId = generateOperationId(
          selectedEntry.kind,
          selectedEntry.data.id
        );
        const result = await accountClient.purchaseMecaItem(
          selectedEntry.kind,
          selectedEntry.data.id,
          operationId
        );
        if (!result.ok) {
          setFeedback({
            tone: 'error',
            text: result.message || 'No se pudo completar la compra en el servidor.',
          });
          return;
        }
        const latestSnapshot = accountClient.getSnapshot();
        playerMecaStore.syncFromAccountProgress(latestSnapshot.progress);
        setConfirmingKey(null);
        setFeedback({
          tone: 'ok',
          text: `${selectedEntry.data.name} añadido a tu inventario (sin equipar automáticamente).`,
        });
      } else {
        const res = playerMecaStore.purchaseLocalGuestItem(
          selectedEntry.kind,
          selectedEntry.data.id
        );
        setConfirmingKey(null);
        setFeedback({
          tone: res.ok ? 'ok' : 'error',
          text: res.ok
            ? `${selectedEntry.data.name} añadido a tu inventario local (sin equipar automáticamente).`
            : res.message,
        });
      }
    } finally {
      purchaseInFlightRef.current = false;
      setPurchasingKey(null);
    }
  };

  const energyRatioPct =
    simulation.projectedEnergyCapacity > 0
      ? Math.min(
          100,
          Math.round(
            (simulation.projectedEnergyUsed / simulation.projectedEnergyCapacity) * 100
          )
        )
      : 0;

  const energyBarTone: MecaBarTone =
    simulation.energyOverflowAmount > 0
      ? 'crimson'
      : energyRatioPct > 85
      ? 'lime'
      : energyRatioPct <= 60
      ? 'emerald'
      : 'cyan';

  return (
    <div className="flex flex-col flex-1 min-h-0" data-testid="meca-market-panel">
      {/* Barra móvil de navegación entre las 3 zonas (oculta en escritorio lg+) */}
      <div
        className="lg:hidden shrink-0 flex items-center gap-1.5 px-3 py-2 border-b border-teal-500/25 bg-[#031015]/95"
        role="tablist"
        aria-label="Secciones del taller Mercado MECA"
      >
        {(
          [
            {
              id: 'CATALOG',
              label: `Catálogo (${filteredEntries.length})`,
              icon: MECA_MARKET_UI_ASSETS.categories.ALL,
            },
            {
              id: 'PREVIEW',
              label: 'Vista previa',
              icon: MECA_MARKET_UI_ASSETS.stats.target,
            },
            {
              id: 'STATS',
              label: 'Stats y compra',
              icon: MECA_MARKET_UI_ASSETS.stats.telemetry,
            },
          ] as const
        ).map((tab) => {
          const active = mobileTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={active}
              data-testid={`meca-mobile-tab-${tab.id}`}
              onClick={() => setMobileTab(tab.id)}
              className={`flex-1 min-h-[44px] px-2.5 py-2 rounded-lg text-xs font-bold inline-flex items-center justify-center gap-1.5 transition-colors whitespace-nowrap ${
                active
                  ? 'bg-amber-500/20 border border-amber-400/70 text-amber-50'
                  : 'bg-[#04181e] border border-teal-500/25 text-slate-200 hover:text-white'
              }`}
            >
              <MecaHudIcon src={tab.icon} size={15} />
              <span>{tab.label}</span>
            </button>
          );
        })}
      </div>

      {/* Contenedor principal de 3 zonas: Izquierda Catálogo · Centro Vista Previa · Derecha Stats y Compra */}
      <div className="flex-1 min-h-0 flex flex-col lg:grid lg:grid-cols-12 overflow-hidden">
        {/* =================================================================== */}
        {/* ZONA 1 (IZQUIERDA): CATÁLOGO GRÁFICO CON FILTROS DE CATEGORÍA/RAREZA */}
        {/* =================================================================== */}
        <section
          aria-label="Catálogo de componentes MECA"
          data-testid="meca-market-zone-catalog"
          className={`${
            mobileTab === 'CATALOG' ? 'flex' : 'hidden'
          } lg:flex flex-col lg:col-span-4 min-h-0 border-b lg:border-b-0 lg:border-r border-teal-500/25 bg-[#020e13]/95`}
        >
          {/* Cabecera y filtros con iconos visuales nítidos */}
          <div className="shrink-0 p-3.5 space-y-3 border-b border-teal-500/25 bg-[#04151c]/95">
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <div className="flex items-center gap-2 min-w-0">
                <MecaHudIcon src={MECA_MARKET_UI_ASSETS.categories.ALL} size={20} />
                <h3 className="text-sm font-extrabold tracking-wide text-white">
                  Catálogo MECA
                </h3>
              </div>

              <div className="flex items-center gap-2">
                {hasActiveFilters && (
                  <button
                    type="button"
                    onClick={() => {
                      setCategoryFilter('ALL');
                      setRarityFilter('ALL');
                    }}
                    className="inline-flex items-center gap-1 px-2 py-1 rounded-md border border-teal-400/35 bg-[#031015] text-[11px] font-semibold text-teal-100 hover:border-cyan-300 hover:text-white transition-colors whitespace-nowrap"
                  >
                    <MecaHudIcon src={MECA_MARKET_UI_ASSETS.closeMark} size={10} />
                    <span>Limpiar</span>
                  </button>
                )}
              </div>
            </div>

            {/* Inventario resumido en texto limpio sin píldoras */}
            <div className="text-xs font-mono tabular-nums text-teal-200/90 flex items-center gap-1.5 flex-wrap">
              <span>
                Chasis <strong className="text-white">{mecaState.ownedChassisIds.length}/{MECA_CHASSIS_CATALOG.length}</strong>
              </span>
              <span aria-hidden="true" className="text-teal-500">·</span>
              <span>
                Piezas <strong className="text-white">{mecaState.ownedComponentIds.length}/{MECA_COMPONENT_CATALOG.length}</strong>
              </span>
              <span aria-hidden="true" className="text-teal-500">·</span>
              <span>
                Diseños <strong className="text-white">{mecaState.presets.length}/{MECA_MAX_PRESETS}</strong>
              </span>
            </div>

            {/* Filtro por categoría con iconos dedicados */}
            <div className="space-y-1.5">
              <div className="text-[11px] font-bold text-teal-200/90">Categoría</div>
              <div
                className="flex flex-wrap gap-1.5"
                role="group"
                aria-label="Filtrar por categoría"
              >
                {CATEGORY_FILTER_OPTIONS.map((opt) => {
                  const active = categoryFilter === opt.id;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      data-testid={`meca-filter-category-${opt.id}`}
                      onClick={() => setCategoryFilter(opt.id)}
                      className={`min-h-[30px] px-2.5 py-1 rounded-md text-xs font-semibold inline-flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-300 ${
                        active
                          ? 'bg-cyan-500/25 border border-cyan-300 text-white shadow-[0_0_10px_rgba(34,211,238,0.18)]'
                          : 'bg-[#031218] border border-teal-500/25 text-slate-200 hover:border-teal-300/60 hover:text-white'
                      }`}
                    >
                      <MecaCategoryIcon category={opt.id} size={15} />
                      <span>{opt.label}</span>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Filtro por rareza */}
            <div className="space-y-1.5">
              <div className="text-[11px] font-bold text-teal-200/90">Rareza</div>
              <div
                className="flex flex-wrap gap-1.5"
                role="group"
                aria-label="Filtrar por rareza"
              >
                {RARITY_FILTER_OPTIONS.map((opt) => {
                  const active = rarityFilter === opt.id;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      data-testid={`meca-filter-rarity-${opt.id}`}
                      onClick={() => setRarityFilter(opt.id)}
                      className={`min-h-[30px] px-2.5 py-1 rounded-md text-xs font-semibold inline-flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-300 ${
                        active
                          ? 'bg-amber-500/25 border border-amber-300 text-amber-50'
                          : 'bg-[#031218] border border-teal-500/25 text-slate-200 hover:border-teal-300/60 hover:text-white'
                      }`}
                    >
                      {opt.id !== 'ALL' && (
                        <MecaHudIcon
                          src={
                            opt.id === 'LEGENDARIO'
                              ? MECA_MARKET_UI_ASSETS.rarityStarHighlight
                              : MECA_MARKET_UI_ASSETS.rarityStar
                          }
                          size={11}
                        />
                      )}
                      <span>{opt.label}</span>
                    </button>
                  );
                })}
              </div>
            </div>
          </div>

          {/* Lista / rejilla de tarjetas de alta legibilidad */}
          <div className="flex-1 min-h-0 overflow-y-auto touch-scroll-y scifi-scroll p-3">
            {filteredEntries.length === 0 ? (
              <div className="rounded-xl border border-teal-500/25 bg-[#04161d] p-5 text-center space-y-2">
                <div className="text-xs font-semibold text-slate-100">
                  No hay piezas que coincidan con la combinación de filtros seleccionada.
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setCategoryFilter('ALL');
                    setRarityFilter('ALL');
                  }}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md border border-cyan-400/50 bg-cyan-950/40 text-xs font-semibold text-cyan-100 hover:bg-cyan-900/50 transition-colors"
                >
                  <MecaHudIcon src={MECA_MARKET_UI_ASSETS.closeMark} size={11} />
                  <span>Mostrar todas las piezas</span>
                </button>
              </div>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-1 gap-2.5">
                {filteredEntries.map((entry) => {
                  const entryKey = makeEntryKey(entry.kind, entry.data.id);
                  const isSelected = entryKey === selectedEntryKey;
                  const isOwned =
                    entry.kind === 'chassis'
                      ? ownedChassisSet.has(entry.data.id)
                      : ownedComponentSet.has(entry.data.id);
                  const isInstalled =
                    entry.kind === 'chassis'
                      ? equippedPreset?.chassisId === entry.data.id
                      : installedComponentIdsInEquipped.has(entry.data.id);
                  const compatibleWithEquipped = isEquippedSlotCompatibleWithEntry(entry);

                  const categoryLabel =
                    entry.kind === 'chassis'
                      ? 'Chasis'
                      : SLOT_LABELS[entry.data.slotType];

                  return (
                    <button
                      key={entryKey}
                      type="button"
                      data-testid={`meca-catalog-item-${entry.data.id}`}
                      onClick={() => {
                        setSelectedKey(entryKey);
                        setPreviewViewMode('PROJECTED');
                        setFeedback(null);
                      }}
                      className={`group text-left rounded-xl border p-3 transition-all flex flex-col gap-2.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-300 ${
                        isSelected
                          ? 'border-cyan-300 bg-[#082a36] shadow-[0_0_18px_rgba(34,211,238,0.22)]'
                          : `${RARITY_BORDER_ACCENT[entry.data.rarity]} bg-[#04171e] hover:bg-[#06222c]`
                      }`}
                    >
                      <div className="flex items-center gap-3">
                        {/* Miniatura SVG sobre retícula circular HUD */}
                        <div className="relative shrink-0 w-16 h-16 rounded-lg border border-teal-500/30 bg-[#020b0f] flex items-center justify-center overflow-hidden">
                          <img
                            src={resolveMecaMarketAssetUrl(MECA_MARKET_UI_ASSETS.reticleCircle)}
                            alt=""
                            aria-hidden="true"
                            draggable={false}
                            decoding="async"
                            referrerPolicy="no-referrer"
                            className={`absolute inset-1 w-[calc(100%-8px)] h-[calc(100%-8px)] object-contain pointer-events-none select-none transition-opacity ${
                              isSelected ? 'opacity-40' : 'opacity-20 group-hover:opacity-30'
                            }`}
                          />
                          <div className="relative z-10">
                            <MecaItemThumbnailSvg
                              itemKind={entry.kind}
                              itemId={entry.data.id}
                              skinId={equippedSkinId}
                              size={56}
                            />
                          </div>
                        </div>

                        <div className="min-w-0 flex-1 space-y-1">
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-[13px] font-extrabold text-white leading-snug truncate">
                              {entry.data.name}
                            </span>
                            {isSelected && (
                              <MecaHudIcon
                                src={MECA_MARKET_UI_ASSETS.arrowChevron}
                                size={12}
                                className="opacity-95"
                              />
                            )}
                          </div>

                          <div className="text-xs text-slate-200 flex items-center gap-1.5 flex-wrap">
                            <MecaCategoryIcon
                              category={getEntryCategoryIconKey(entry)}
                              size={15}
                            />
                            <span className="font-medium">{categoryLabel}</span>
                            <span aria-hidden="true" className="text-teal-500">·</span>
                            <span
                              className={`font-bold ${RARITY_TEXT_COLOR[entry.data.rarity]}`}
                            >
                              {RARITY_LABELS[entry.data.rarity]}
                            </span>
                            <MecaRarityStars rarity={entry.data.rarity} size={10} />
                          </div>

                          <div className="text-[11px] font-mono tabular-nums text-teal-200/90 flex items-center gap-1.5">
                            <MecaHudIcon
                              src={MECA_MARKET_UI_ASSETS.stats.reactor}
                              size={13}
                              className="opacity-85"
                            />
                            <span>
                              {entry.kind === 'chassis'
                                ? `Cap. ${entry.data.energyCapacity} EN · ${entry.data.slots.length} ranuras`
                                : `Consumo ${entry.data.energyCost} EN`}
                            </span>
                          </div>
                        </div>
                      </div>

                      <div className="flex items-center justify-between gap-2 pt-2 border-t border-teal-500/20 text-xs">
                        <span className="font-mono tabular-nums font-extrabold text-amber-200">
                          {entry.data.priceEstelas.toLocaleString('es-ES')} Estelas
                        </span>

                        <span className="inline-flex items-center gap-1.5 text-xs font-bold">
                          {isInstalled ? (
                            <span className="text-cyan-300 inline-flex items-center gap-1">
                              <Wrench className="w-3.5 h-3.5" aria-hidden="true" />
                              Instalada
                            </span>
                          ) : isOwned ? (
                            <span className="text-emerald-300 inline-flex items-center gap-1">
                              <Check className="w-3.5 h-3.5" aria-hidden="true" />
                              En propiedad
                            </span>
                          ) : (
                            <span className="text-slate-200 inline-flex items-center gap-1">
                              <Lock className="w-3.5 h-3.5 text-amber-300" aria-hidden="true" />
                              Bloqueada
                            </span>
                          )}
                          {!compatibleWithEquipped && (
                            <span
                              title="Incompatible con el chasis equipado"
                              aria-label="Incompatible con el chasis equipado"
                              className="inline-flex items-center"
                            >
                              <MecaHudIcon
                                src={MECA_MARKET_UI_ASSETS.stats.alert}
                                size={16}
                              />
                            </span>
                          )}
                        </span>
                      </div>
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        </section>

        {/* =================================================================== */}
        {/* ZONA 2 (CENTRO): VISTA PREVIA GRANDE DEL TANQUE EN TIEMPO REAL      */}
        {/* =================================================================== */}
        <section
          aria-label="Vista previa interactiva del tanque"
          data-testid="meca-market-zone-preview"
          className={`${
            mobileTab === 'PREVIEW' ? 'flex' : 'hidden'
          } lg:flex flex-col lg:col-span-4 min-h-0 border-b lg:border-b-0 lg:border-r border-teal-500/25 bg-[#031319]/95 overflow-y-auto touch-scroll-y scifi-scroll`}
        >
          <div className="p-3.5 sm:p-4 flex flex-col gap-3.5 flex-1">
            {/* Barra superior de control Actual / Proyectado */}
            <div className="flex items-start justify-between gap-2 flex-wrap">
              <div className="flex items-start gap-2 min-w-0">
                <MecaHudIcon
                  src={MECA_MARKET_UI_ASSETS.stats.target}
                  size={20}
                  className="mt-0.5"
                />
                <div className="min-w-0">
                  <h3 className="text-sm font-extrabold text-white">
                    Vista previa del tanque
                  </h3>
                  <p className="text-xs text-slate-300 leading-snug">
                    Simulación local sin alterar tu inventario ni diseño
                  </p>
                </div>
              </div>

              <div
                className="inline-flex items-center gap-1 rounded-lg border border-teal-500/35 bg-[#020c10] p-1"
                role="group"
                aria-label="Modo de vista previa"
              >
                <MecaHudIcon
                  src={MECA_MARKET_UI_ASSETS.stats.compare}
                  size={15}
                  className="ml-1 opacity-80"
                />
                <button
                  type="button"
                  data-testid="meca-preview-mode-projected"
                  onClick={() => setPreviewViewMode('PROJECTED')}
                  className={`px-2.5 py-1 rounded-md text-xs font-bold transition-colors whitespace-nowrap ${
                    previewViewMode === 'PROJECTED'
                      ? 'bg-cyan-500/30 text-white'
                      : 'text-slate-300 hover:text-white'
                  }`}
                >
                  Proyectado
                </button>
                <button
                  type="button"
                  data-testid="meca-preview-mode-current"
                  onClick={() => setPreviewViewMode('CURRENT')}
                  className={`px-2.5 py-1 rounded-md text-xs font-bold transition-colors whitespace-nowrap ${
                    previewViewMode === 'CURRENT'
                      ? 'bg-amber-500/30 text-amber-50'
                      : 'text-slate-300 hover:text-white'
                  }`}
                >
                  Actual
                </button>
              </div>
            </div>

            {/* Escenario principal del tanque con marco HUD y navegación Anterior/Siguiente */}
            <div
              className="relative flex-1 min-h-[260px] sm:min-h-[290px] rounded-xl border border-teal-400/35 bg-[radial-gradient(circle_at_center,rgba(14,116,144,0.28)_0%,rgba(2,11,16,0.97)_74%)] flex flex-col items-center justify-between p-3.5 overflow-hidden"
              data-testid="meca-market-tank-stage"
            >
              {/* Retícula circular HUD sutil centrada detrás del tanque */}
              <img
                src={resolveMecaMarketAssetUrl(MECA_MARKET_UI_ASSETS.reticleCircle)}
                alt=""
                aria-hidden="true"
                draggable={false}
                decoding="async"
                referrerPolicy="no-referrer"
                className="pointer-events-none select-none absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 w-56 h-56 object-contain opacity-15"
              />

              {/* Corchetes laterales técnicos HUD */}
              <img
                src={resolveMecaMarketAssetUrl(MECA_MARKET_UI_ASSETS.bracketLeft)}
                alt=""
                aria-hidden="true"
                draggable={false}
                decoding="async"
                referrerPolicy="no-referrer"
                className="pointer-events-none select-none absolute left-2 top-1/2 -translate-y-1/2 h-24 w-auto object-contain opacity-30"
              />
              <img
                src={resolveMecaMarketAssetUrl(MECA_MARKET_UI_ASSETS.bracketRight)}
                alt=""
                aria-hidden="true"
                draggable={false}
                decoding="async"
                referrerPolicy="no-referrer"
                className="pointer-events-none select-none absolute right-2 top-1/2 -translate-y-1/2 h-24 w-auto object-contain opacity-30"
              />

              {/* Etiqueta superior de estado visual */}
              <div className="relative z-10 w-full flex items-center justify-between gap-2 text-xs font-mono text-teal-100 pb-1 border-b border-teal-500/20">
                <span className="truncate font-semibold">
                  {previewViewMode === 'CURRENT'
                    ? equippedPreset
                      ? `Actual: ${equippedPreset.name}`
                      : 'Actual: Modo Clásico'
                    : simulation.visualPreviewIsIsolatedSample
                    ? 'Vista visual de muestra'
                    : `Proyectado: ${selectedEntry.data.name}`}
                </span>
                <span className="text-cyan-200/90 shrink-0 font-semibold">
                  {previewEvolution.name}
                </span>
              </div>

              {/* Render vectorial oficial flanqueado por botones Anterior / Siguiente */}
              <div className="relative z-10 w-full my-auto py-2 flex items-center justify-between gap-1">
                <button
                  type="button"
                  onClick={() => handleStepFilteredEntry(-1)}
                  disabled={filteredEntries.length <= 1}
                  aria-label="Pieza anterior del catálogo"
                  title="Pieza anterior"
                  className="shrink-0 w-9 h-12 rounded-lg border border-teal-500/30 bg-[#020d12]/80 hover:border-cyan-300/70 hover:bg-cyan-950/50 disabled:opacity-30 disabled:cursor-not-allowed flex items-center justify-center transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-300"
                >
                  <MecaHudIcon src={MECA_MARKET_UI_ASSETS.navPrev} size={18} />
                </button>

                <div className="flex-1 flex items-center justify-center min-w-0">
                  <MecaShipPreviewSvg
                    profile={displayedPreviewProfile}
                    evolution={previewEvolution}
                    skinId={equippedSkinId}
                    size={232}
                    selectedSlotId={
                      previewViewMode === 'PROJECTED' &&
                      !simulation.visualPreviewIsIsolatedSample
                        ? simulation.targetSlot?.slotId ?? null
                        : null
                    }
                    showSlotAnchors={
                      showSlotAnchors &&
                      displayedPreviewProfile.renderMode === 'MECA_MODULAR'
                    }
                    showCollisionRing={false}
                  />
                </div>

                <button
                  type="button"
                  onClick={() => handleStepFilteredEntry(1)}
                  disabled={filteredEntries.length <= 1}
                  aria-label="Siguiente pieza del catálogo"
                  title="Siguiente pieza"
                  className="shrink-0 w-9 h-12 rounded-lg border border-teal-500/30 bg-[#020d12]/80 hover:border-cyan-300/70 hover:bg-cyan-950/50 disabled:opacity-30 disabled:cursor-not-allowed flex items-center justify-center transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-300"
                >
                  <MecaHudIcon src={MECA_MARKET_UI_ASSETS.navNext} size={18} />
                </button>
              </div>

              {/* Aviso explícito cuando el visor muestra una muestra aislada o chasis de muestra */}
              {previewViewMode === 'PROJECTED' &&
                (simulation.visualPreviewIsIsolatedSample ||
                  simulation.usesShowcaseChassis) && (
                  <div
                    data-testid="meca-preview-sample-banner"
                    className={`relative z-10 w-full mt-1 rounded-lg border px-3 py-2 text-xs leading-snug ${
                      !simulation.isValidProjection
                        ? 'border-rose-400/60 bg-rose-950/75 text-rose-50'
                        : 'border-amber-400/60 bg-amber-950/70 text-amber-50'
                    }`}
                  >
                    <div className="font-bold flex items-center gap-2">
                      <MecaHudIcon
                        src={
                          !simulation.isValidProjection
                            ? MECA_MARKET_UI_ASSETS.stats.alert
                            : MECA_MARKET_UI_ASSETS.stats.mobility
                        }
                        size={18}
                      />
                      <span>
                        {simulation.visualPreviewSampleLabel ??
                          'Vista visual de muestra temporal'}
                      </span>
                    </div>
                  </div>
                )}
            </div>

            {/* Controles del taller: selector de evolución y anclajes */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <label className="flex flex-col gap-1 text-xs font-bold text-teal-100">
                <span>Evolución de referencia</span>
                <select
                  data-testid="meca-preview-evolution-select"
                  value={previewEvolutionId}
                  onChange={(e) => setPreviewEvolutionId(e.target.value)}
                  className="w-full min-h-[40px] rounded-lg border border-teal-500/40 bg-[#020d12] px-3 py-2 text-xs font-semibold text-white focus:outline-none focus:border-cyan-300"
                >
                  {EVOLUTION_DEFINITIONS.map((evo) => (
                    <option key={evo.id} value={evo.id}>
                      Nv.{evo.requiredLevel} · {evo.name}
                    </option>
                  ))}
                </select>
              </label>

              <div className="flex flex-col justify-end">
                <button
                  type="button"
                  data-testid="meca-preview-anchors-toggle"
                  onClick={() => setShowSlotAnchors((v) => !v)}
                  className={`min-h-[40px] rounded-lg border px-3 py-2 text-xs font-bold inline-flex items-center justify-center gap-2 transition-colors whitespace-nowrap ${
                    showSlotAnchors
                      ? 'border-cyan-400/70 bg-cyan-950/55 text-cyan-50'
                      : 'border-teal-500/30 bg-[#020d12] text-slate-200 hover:text-white'
                  }`}
                >
                  <MecaHudIcon src={MECA_MARKET_UI_ASSETS.stats.target} size={16} />
                  <span>{showSlotAnchors ? 'Anclajes visibles' : 'Mostrar anclajes'}</span>
                </button>
              </div>
            </div>

            {/* Resumen contextual de la pieza en el taller */}
            <div className="rounded-xl border border-teal-500/25 bg-[#020d12]/90 px-3.5 py-3 space-y-2 text-xs">
              <div className="flex items-center justify-between gap-2 pb-1.5 border-b border-teal-500/15">
                <span className="text-slate-300">Diseño activo</span>
                <span className="font-bold text-white truncate">
                  {equippedPreset ? equippedPreset.name : 'Modo Clásico (sin chasis)'}
                </span>
              </div>
              <div className="flex items-center justify-between gap-2">
                <span className="text-slate-300">Skin aplicada</span>
                <span className="font-semibold text-teal-100 truncate">
                  {equippedSkinId ? equippedSkinId : 'Estándar de evolución'}
                </span>
              </div>
              {simulation.targetSlotLabel && (
                <div className="flex items-center justify-between gap-2 pt-1.5 border-t border-teal-500/15">
                  <span className="text-slate-300">Ranura destino</span>
                  <span className="font-bold text-cyan-200 truncate">
                    {simulation.targetSlotLabel}
                  </span>
                </div>
              )}
              {simulation.replacedComponent && (
                <div className="flex items-center justify-between gap-2 pt-1.5 border-t border-amber-500/20">
                  <span className="text-amber-200 font-semibold">Reemplazo temporal</span>
                  <span className="font-bold text-amber-100 truncate">
                    {simulation.replacedComponent.name}
                  </span>
                </div>
              )}
            </div>
          </div>
        </section>

        {/* =================================================================== */}
        {/* ZONA 3 (DERECHA): COMPATIBILIDAD, ESTADÍSTICAS Y COMPRA             */}
        {/* =================================================================== */}
        <aside
          aria-label="Estadísticas, compatibilidad y compra"
          data-testid="meca-market-zone-stats"
          className={`${
            mobileTab === 'STATS' ? 'flex' : 'hidden'
          } lg:flex flex-col lg:col-span-4 min-h-0 bg-[#020d13]/95`}
        >
          {/* Zona desplazable de detalles, compatibilidad y comparación */}
          <div className="flex-1 min-h-0 overflow-y-auto touch-scroll-y scifi-scroll p-3.5 sm:p-4 space-y-3.5">
            {/* Cabecera de la pieza seleccionada */}
            <div className="space-y-1.5 pb-3 border-b border-teal-500/25">
              <div className="flex items-start justify-between gap-2">
                <div className="flex items-center gap-2.5 min-w-0">
                  <MecaCategoryIcon
                    category={getEntryCategoryIconKey(selectedEntry)}
                    size={26}
                  />
                  <h3 className="text-base font-extrabold text-white leading-tight">
                    {selectedEntry.data.name}
                  </h3>
                </div>
                <div className="flex flex-col items-end gap-0.5 shrink-0">
                  <span
                    className={`text-xs font-extrabold ${
                      RARITY_TEXT_COLOR[selectedEntry.data.rarity]
                    }`}
                  >
                    {RARITY_LABELS[selectedEntry.data.rarity]}
                  </span>
                  <MecaRarityStars rarity={selectedEntry.data.rarity} size={11} />
                </div>
              </div>

              <div className="text-xs text-teal-200/95 flex items-center gap-1.5 flex-wrap pl-0.5">
                <span className="font-semibold">
                  {selectedEntry.kind === 'chassis'
                    ? 'Chasis modular'
                    : `Ranura ${SLOT_LABELS[selectedEntry.data.slotType]}`}
                </span>
                <span aria-hidden="true" className="text-teal-500">·</span>
                <span>Afinidad {AFFINITY_LABELS[selectedEntry.data.affinity]}</span>
                {selectedEntry.kind === 'component' &&
                  selectedEntry.data.allowedInUniversalSlot && (
                    <>
                      <span aria-hidden="true" className="text-teal-500">·</span>
                      <span className="text-amber-200 font-semibold">
                        Apto en Universal
                      </span>
                    </>
                  )}
              </div>

              <p className="text-xs text-slate-200 leading-relaxed pt-0.5">
                {selectedEntry.data.description}
              </p>
            </div>

            {/* Bloque de compatibilidad y barra energética segmentada */}
            <div
              data-testid="meca-market-compatibility"
              className={`rounded-xl border p-3.5 space-y-2.5 ${
                !simulation.isValidProjection
                  ? 'border-rose-400/60 bg-rose-950/40'
                  : simulation.usesShowcaseChassis ||
                    simulation.droppedComponentsOnChassisSwap.length > 0
                  ? 'border-amber-400/55 bg-amber-950/35'
                  : 'border-teal-400/35 bg-[#041820]/90'
              }`}
            >
              <div className="flex items-start gap-2.5">
                <MecaHudIcon
                  src={
                    !simulation.isValidProjection
                      ? MECA_MARKET_UI_ASSETS.stats.alert
                      : simulation.usesShowcaseChassis
                      ? MECA_MARKET_UI_ASSETS.stats.target
                      : MECA_MARKET_UI_ASSETS.stats.defense
                  }
                  size={24}
                  className="mt-0.5"
                />
                <div className="min-w-0 flex-1 space-y-1">
                  <div className="text-xs font-extrabold text-white leading-snug">
                    {simulation.statusHeadline}
                  </div>
                  <p className="text-xs text-slate-200 leading-relaxed">
                    {simulation.statusDetail}
                  </p>
                </div>
              </div>

              {/* Indicador de energía proyectada vs capacidad con barra segmentada PNG */}
              {simulation.projectedEnergyCapacity > 0 && (
                <div className="space-y-1.5 pt-2 border-t border-white/15">
                  <div className="flex items-center justify-between gap-2 text-xs font-mono tabular-nums">
                    <span className="inline-flex items-center gap-1.5 font-sans font-semibold text-teal-100">
                      <MecaHudIcon
                        src={MECA_MARKET_UI_ASSETS.stats.reactor}
                        size={16}
                      />
                      <span>Energía proyectada</span>
                    </span>
                    <span
                      className={`font-extrabold ${
                        simulation.energyOverflowAmount > 0
                          ? 'text-rose-300'
                          : energyRatioPct > 85
                          ? 'text-amber-200'
                          : 'text-cyan-200'
                      }`}
                    >
                      {simulation.projectedEnergyUsed} / {simulation.projectedEnergyCapacity} EN
                      {simulation.energyOverflowAmount > 0
                        ? ` (+${simulation.energyOverflowAmount} exceso)`
                        : ` (${energyRatioPct}%)`}
                    </span>
                  </div>

                  <MecaSegmentedBar
                    percent={simulation.energyOverflowAmount > 0 ? 100 : energyRatioPct}
                    tone={energyBarTone}
                    height="md"
                    label="Uso de energía proyectada"
                  />
                </div>
              )}

              {/* Listado explícito de errores de validación */}
              {simulation.validationIssues.length > 0 && (
                <ul
                  className="space-y-1 pt-2 border-t border-rose-400/30 text-xs text-rose-100 list-disc pl-4 leading-relaxed"
                  data-testid="meca-market-validation-issues"
                >
                  {simulation.validationIssues.map((issue, idx) => (
                    <li key={`${issue.code}-${idx}`}>{issue.message}</li>
                  ))}
                </ul>
              )}
            </div>

            {/* Bloque de comparación de estadísticas reales resueltas */}
            <div className="space-y-3" data-testid="meca-market-stats-comparison">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <MecaHudIcon src={MECA_MARKET_UI_ASSETS.stats.telemetry} size={18} />
                  <h4 className="text-sm font-extrabold text-white">
                    Comparativa de estadísticas
                  </h4>
                </div>
                <span className="text-[11px] font-mono text-teal-200/90 shrink-0">
                  Actual → Proyectado
                </span>
              </div>

              {/* Divulgación obligatoria cuando se compara desde Modo Clásico con chasis de muestra */}
              {simulation.comparisonIncludesShowcaseChassis &&
                simulation.showcaseChassis && (
                  <div
                    data-testid="meca-showcase-comparison-disclosure"
                    className="rounded-xl border border-amber-400/50 bg-amber-950/40 p-3 space-y-2.5 text-xs text-amber-50"
                  >
                    <p className="leading-relaxed">
                      <strong>Nota de comparación:</strong> el salto desde Modo Clásico incluye tanto el chasis de muestra (
                      <strong>{simulation.showcaseChassis.name}</strong>) como{' '}
                      <strong>{selectedEntry.data.name}</strong>. Puedes alternar la base:
                    </p>
                    <div className="flex gap-1.5">
                      <button
                        type="button"
                        data-testid="meca-compare-base-classic"
                        onClick={() => setShowcaseCompareMode('FROM_CLASSIC')}
                        className={`flex-1 min-h-[34px] px-2.5 py-1.5 rounded-lg text-[11px] font-bold transition-colors ${
                          showcaseCompareMode === 'FROM_CLASSIC'
                            ? 'bg-amber-400/30 border border-amber-300 text-white'
                            : 'bg-[#031015] border border-amber-500/30 text-amber-100/85 hover:text-white'
                        }`}
                      >
                        Clásico → Chasis + Pieza
                      </button>
                      <button
                        type="button"
                        data-testid="meca-compare-base-marginal"
                        onClick={() => setShowcaseCompareMode('MARGINAL_ON_SHOWCASE')}
                        className={`flex-1 min-h-[34px] px-2.5 py-1.5 rounded-lg text-[11px] font-bold transition-colors ${
                          showcaseCompareMode === 'MARGINAL_ON_SHOWCASE'
                            ? 'bg-cyan-500/30 border border-cyan-300 text-white'
                            : 'bg-[#031015] border border-amber-500/30 text-amber-100/85 hover:text-white'
                        }`}
                      >
                        Solo efecto de la pieza
                      </button>
                    </div>
                  </div>
                )}

              {!simulation.isValidProjection || !simulation.projectedProfile ? (
                <div
                  data-testid="meca-stats-invalid-notice"
                  className="rounded-xl border border-rose-400/45 bg-[#16080d]/90 p-3.5 space-y-2 text-xs text-rose-50"
                >
                  <div className="flex items-center gap-2 font-extrabold text-rose-200">
                    <MecaHudIcon src={MECA_MARKET_UI_ASSETS.stats.alert} size={18} />
                    <span>Comparativa bloqueada por configuración inválida</span>
                  </div>
                  <p className="text-rose-100/90 leading-relaxed">
                    No se muestran deltas de combate simulados porque esta pieza no forma una configuración MECA válida sobre tu tanque equipado actual.
                  </p>
                  {selectedEntry.kind === 'component' && (
                    <div className="pt-2 border-t border-rose-400/25 font-mono tabular-nums text-[11px] text-slate-100 space-y-1">
                      <div>Ranura requerida: {SLOT_LABELS[selectedEntry.data.slotType]}</div>
                      <div>Consumo energético: {selectedEntry.data.energyCost} EN</div>
                      <div>Máximo por chasis: {selectedEntry.data.maxPerChassis}</div>
                    </div>
                  )}
                </div>
              ) : (
                <div className="space-y-3">
                  {/* Armamento: Daño por activación, Cadencia, Calor por activación (directo o desglose) */}
                  {activeComparisonWeapons && (
                    <div className="rounded-xl border border-teal-500/30 bg-[#04161d]/95 p-3">
                      {renderWeaponComparisonSection(activeComparisonWeapons)}
                    </div>
                  )}

                  {/* Estadísticas escalares resueltas */}
                  <div className="rounded-xl border border-teal-500/30 bg-[#04161d]/95 p-3">
                    <div className="flex items-center gap-2 mb-1.5">
                      <MecaHudIcon
                        src={MECA_MARKET_UI_ASSETS.stats.armorRing}
                        size={18}
                      />
                      <span className="text-xs font-bold text-teal-50">
                        Combate, movilidad y supervivencia
                      </span>
                    </div>
                    <div>
                      {activeComparisonScalarRows.map((row) => renderScalarRow(row))}
                    </div>
                  </div>

                  {/* Subsistemas activos */}
                  <div className="rounded-xl border border-teal-500/30 bg-[#04161d]/95 p-3 space-y-2">
                    <div className="flex items-center gap-2">
                      <MecaHudIcon src={MECA_MARKET_UI_ASSETS.stats.radar} size={18} />
                      <span className="text-xs font-bold text-teal-50">
                        Subsistemas activos
                      </span>
                    </div>
                    {renderSubsystemsSection(activeComparisonSubsystems)}
                  </div>
                </div>
              )}
            </div>
          </div>

          {/* Pie fijo del panel derecho: Saldo, coste y compra con confirmación explícita */}
          <div className="shrink-0 border-t border-teal-500/35 bg-[#031319] p-3.5 space-y-3">
            {/* Resumen económico legible */}
            <div className="grid grid-cols-3 gap-2 text-center font-mono tabular-nums">
              <div className="rounded-lg border border-teal-500/25 bg-[#020c10] px-2 py-2">
                <div className="text-[11px] font-sans font-semibold text-teal-200/85">
                  Coste
                </div>
                <div className="text-sm font-extrabold text-amber-200">
                  {price.toLocaleString('es-ES')}
                </div>
              </div>
              <div className="rounded-lg border border-teal-500/25 bg-[#020c10] px-2 py-2">
                <div className="text-[11px] font-sans font-semibold text-teal-200/85">
                  Saldo
                </div>
                <div className="text-sm font-extrabold text-white">
                  {estelasBalance.toLocaleString('es-ES')}
                </div>
              </div>
              <div className="rounded-lg border border-teal-500/25 bg-[#020c10] px-2 py-2">
                <div className="text-[11px] font-sans font-semibold text-teal-200/85">
                  Restante
                </div>
                <div
                  className={`text-sm font-extrabold ${
                    canAfford ? 'text-emerald-300' : 'text-rose-300'
                  }`}
                >
                  {canAfford
                    ? remainingAfterPurchase.toLocaleString('es-ES')
                    : `-${(price - estelasBalance).toLocaleString('es-ES')}`}
                </div>
              </div>
            </div>

            {feedback && (
              <div
                data-testid="meca-market-feedback"
                className={`rounded-lg border px-3 py-2 text-xs font-semibold leading-snug ${
                  feedback.tone === 'ok'
                    ? 'border-emerald-400/60 bg-emerald-950/60 text-emerald-50'
                    : 'border-rose-400/60 bg-rose-950/60 text-rose-50'
                }`}
              >
                {feedback.text}
              </div>
            )}

            {/* Panel de confirmación explícita antes de ejecutar la compra */}
            {isConfirmingSelected && !selectedOwned ? (
              <div
                data-testid="meca-market-confirm-panel"
                className="rounded-xl border border-amber-400/70 bg-amber-950/45 p-3 space-y-2.5"
              >
                <div className="text-xs font-extrabold text-amber-100">
                  Confirmar adquisición para inventario
                </div>
                <p className="text-xs text-amber-50 leading-relaxed">
                  Vas a gastar{' '}
                  <strong className="font-mono tabular-nums text-amber-200">
                    {price.toLocaleString('es-ES')} Estelas
                  </strong>{' '}
                  por <strong>{selectedEntry.data.name}</strong>. La pieza se añadirá a tu inventario sin equiparse automáticamente.
                </p>

                {!simulation.isCompatibleWithEquippedBuild && (
                  <div className="flex items-start gap-2 text-xs font-semibold text-rose-100 bg-rose-950/65 border border-rose-400/55 rounded-lg px-2.5 py-2 leading-snug">
                    <MecaHudIcon
                      src={MECA_MARKET_UI_ASSETS.stats.alert}
                      size={18}
                      className="mt-0.5"
                    />
                    <span>
                      Esta pieza no es compatible o excede la energía de tu diseño equipado actual. Solo quedará guardada en tu inventario para usarla en el Constructor.
                    </span>
                  </div>
                )}

                <div className="grid grid-cols-2 gap-2">
                  <SciFiButton
                    size="sm"
                    tone="rose"
                    disabled={isPurchasing}
                    data-testid="meca-market-confirm-cancel"
                    onClick={handleCancelConfirmation}
                  >
                    <MecaHudIcon src={MECA_MARKET_UI_ASSETS.closeMark} size={11} />
                    <span>Cancelar</span>
                  </SciFiButton>
                  <SciFiButton
                    size="sm"
                    tone="amber"
                    disabled={isPurchasing || !canAfford}
                    data-testid="meca-market-confirm-submit"
                    onClick={() => void handleConfirmPurchase()}
                  >
                    <span>{isPurchasing ? 'Procesando...' : 'Confirmar compra'}</span>
                  </SciFiButton>
                </div>
              </div>
            ) : (
              <SciFiButton
                size="md"
                tone={selectedOwned ? 'mint' : canAfford ? 'amber' : 'rose'}
                className="w-full"
                disabled={selectedOwned || !canAfford || isPurchasing}
                data-testid="meca-market-purchase-btn"
                onClick={handleRequestConfirmation}
              >
                {selectedOwned ? (
                  <Check className="w-4 h-4 shrink-0" aria-hidden="true" />
                ) : (
                  <GreenBadgeIcon name="STAR" tone="amber" size={16} />
                )}
                <span>
                  {selectedOwned
                    ? 'Ya en tu inventario'
                    : !canAfford
                    ? `Estelas insuficientes (faltan ${(price - estelasBalance).toLocaleString(
                        'es-ES'
                      )})`
                    : `Comprar para inventario · ${price.toLocaleString('es-ES')} Estelas`}
                </span>
              </SciFiButton>
            )}

            <p className="text-[11px] text-slate-300 text-center leading-snug">
              Comprar solo añade la pieza a tu inventario. Equipa y guarda diseños en el Constructor MECA.
            </p>
          </div>
        </aside>
      </div>
    </div>
  );
};
