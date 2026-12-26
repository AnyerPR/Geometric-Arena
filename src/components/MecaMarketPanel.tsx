import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  Check,
  Crosshair,
  Minus,
  Pause,
  Play,
  RotateCcw,
  Sparkles,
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
import {
  MecaHangarPreviewStage,
  type MecaHangarStageMode,
  type MecaPreviewComparisonMode,
} from './MecaHangarPreviewStage';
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
type MobileWorkshopTab = 'PREVIEW' | 'CATALOG' | 'STATS';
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
  readonly shortLabel: string;
}[] = [
  { id: 'ALL', label: 'Todo', shortLabel: 'Todo' },
  { id: 'CHASSIS', label: 'Chasis', shortLabel: 'Chasis' },
  { id: 'WEAPON', label: 'Cañones', shortLabel: 'Cañón' },
  { id: 'THRUSTER', label: 'Propulsores', shortLabel: 'Prop.' },
  { id: 'ELECTRIC', label: 'Eléctricos', shortLabel: 'Eléctr.' },
  { id: 'MISSILE', label: 'Misiles', shortLabel: 'Misil' },
  { id: 'TURRET', label: 'Torretas', shortLabel: 'Torreta' },
  { id: 'DEFENSE', label: 'Defensas', shortLabel: 'Def.' },
  { id: 'SPECIAL', label: 'Especiales', shortLabel: 'Espec.' },
  { id: 'UNIVERSAL', label: 'Universales', shortLabel: 'Univ.' },
];

const RARITY_FILTER_OPTIONS: readonly {
  readonly id: RarityFilter;
  readonly label: string;
  readonly shortLabel: string;
}[] = [
  { id: 'ALL', label: 'Todas', shortLabel: 'Todas' },
  { id: 'ESTÁNDAR', label: 'Estándar', shortLabel: 'Est.' },
  { id: 'RARO', label: 'Raro', shortLabel: 'Raro' },
  { id: 'ÉPICO', label: 'Épico', shortLabel: 'Épico' },
  { id: 'LEGENDARIO', label: 'Legendario', shortLabel: 'Leg.' },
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
  'ESTÁNDAR': 'border-slate-500/40',
  RARO: 'border-sky-400/50',
  'ÉPICO': 'border-violet-400/55',
  LEGENDARIO: 'border-amber-400/60',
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
      className="py-1.5 border-b border-teal-500/15 last:border-b-0 space-y-1"
      data-testid={`meca-stat-row-${row.key}`}
    >
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 min-w-0">
          <MecaHudIcon
            src={resolveStatAssetIcon(row.key)}
            size={15}
            className="drop-shadow-[0_0_4px_rgba(34,211,238,0.28)]"
          />
          <span className="text-[11px] font-semibold text-slate-100 truncate">
            {row.label}
          </span>
        </div>

        <span
          className={`inline-flex items-center gap-0.5 font-mono tabular-nums text-[11px] font-bold shrink-0 ${toneTextClass(
            row.tone
          )}`}
        >
          {renderToneIcon(row.tone)}
          <span>{row.formattedDelta}</span>
        </span>
      </div>

      <div className="flex items-center gap-2 pl-5">
        <div className="flex-1 min-w-0">
          <MecaSegmentedBar
            percent={barPercent}
            tone={barTone}
            height="sm"
            label={`${row.label}: ${row.formattedAfter}`}
            className={hasChange ? 'opacity-100' : 'opacity-60'}
          />
        </div>
        <span className="shrink-0 font-mono tabular-nums text-[10.5px] text-slate-300">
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
      <div className="space-y-1.5" data-testid="meca-weapon-comparison-direct">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 min-w-0">
            <MecaHudIcon src={MECA_MARKET_UI_ASSETS.stats.weapon} size={17} />
            <span className="text-xs font-bold text-teal-50 truncate">
              Armamento principal
            </span>
          </div>
          {afterW && (
            <span className="font-mono tabular-nums text-[10.5px] text-cyan-200/90 shrink-0">
              {afterW.projectilesPerActivation}× · {Math.round(afterW.cooldownMs)} ms
            </span>
          )}
        </div>
        <div>{weaponComparison.directRows.map((row) => renderScalarRow(row))}</div>
      </div>
    );
  }

  return (
    <div className="space-y-2" data-testid="meca-weapon-comparison-breakdown">
      <div className="flex items-center gap-1.5">
        <MecaHudIcon src={MECA_MARKET_UI_ASSETS.stats.weapon} size={17} />
        <span className="text-xs font-bold text-teal-50">
          Desglose de armamento
        </span>
      </div>
      {weaponComparison.reason && (
        <p className="text-[11px] leading-relaxed text-amber-100 bg-amber-950/40 border border-amber-400/35 rounded-lg px-2.5 py-1.5">
          {weaponComparison.reason}
        </p>
      )}
      <div className="grid grid-cols-1 gap-2">
        <div className="rounded-lg border border-teal-500/25 bg-[#020d11]/90 p-2 space-y-1.5">
          <div className="text-[11px] font-bold text-slate-200">
            Actual ({weaponComparison.beforeWeapons.length})
          </div>
          {weaponComparison.beforeWeapons.map((w) => (
            <div
              key={`bw-${w.slotId}`}
              className="text-[10.5px] font-mono tabular-nums text-slate-200 border-t border-teal-500/15 pt-1 first:border-t-0 first:pt-0 space-y-0.5"
            >
              <div className="font-sans text-[11px] font-bold text-teal-50 truncate">
                {w.label}
              </div>
              <div>
                {formatNumberClean(w.activationDamage, 1)} daño ({w.projectilesPerActivation} proy.) ·{' '}
                {formatNumberClean(w.shotsPerSecond, 2)}/s
              </div>
              <div className="text-slate-300">
                Calor {formatNumberClean(w.heatPerActivation, 2)} · DPS {formatNumberClean(w.baseDps, 1)}
              </div>
            </div>
          ))}
        </div>

        <div className="rounded-lg border border-cyan-400/40 bg-cyan-950/30 p-2 space-y-1.5">
          <div className="text-[11px] font-bold text-cyan-100">
            Proyectado ({weaponComparison.afterWeapons.length})
          </div>
          {weaponComparison.afterWeapons.map((w) => (
            <div
              key={`aw-${w.slotId}`}
              className="text-[10.5px] font-mono tabular-nums text-cyan-50 border-t border-cyan-400/20 pt-1 first:border-t-0 first:pt-0 space-y-0.5"
            >
              <div className="font-sans text-[11px] font-bold text-white truncate">
                {w.label}
              </div>
              <div>
                {formatNumberClean(w.activationDamage, 1)} daño ({w.projectilesPerActivation} proy.) ·{' '}
                {formatNumberClean(w.shotsPerSecond, 2)}/s
              </div>
              <div className="text-cyan-200">
                Calor {formatNumberClean(w.heatPerActivation, 2)} · DPS {formatNumberClean(w.baseDps, 1)}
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
      <div className="text-[11px] text-slate-300 py-0.5 leading-relaxed">
        Sin subsistemas autónomos activos.
      </div>
    );
  }

  return (
    <div className="space-y-1.5" data-testid="meca-subsystems-comparison">
      {subsystems.map((entry) => {
        const sub = entry.after ?? entry.before;
        if (!sub) return null;

        const changeLabel =
          entry.change === 'ADDED'
            ? 'Añadido'
            : entry.change === 'REMOVED'
            ? 'Reemplazado'
            : entry.change === 'UPDATED'
            ? 'Recalculado'
            : 'Activo';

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
            className="rounded-lg border border-teal-500/25 bg-[#020d11]/90 px-2.5 py-2"
          >
            <div className="flex items-start gap-2">
              <MecaHudIcon
                src={resolveSubsystemAssetIcon(sub.kind)}
                size={18}
                className="mt-0.5"
              />
              <div className="min-w-0 flex-1 space-y-0.5">
                <div className="flex items-center justify-between gap-1.5">
                  <span className="text-[11px] font-bold text-white truncate">
                    {entry.name}
                  </span>
                  <span className={`text-[10.5px] font-bold shrink-0 ${changeClass}`}>
                    {changeLabel}
                  </span>
                </div>
                <div className="text-[10.5px] text-teal-200/85">
                  {SUBSYSTEM_KIND_LABELS[sub.kind] ?? sub.kind}
                </div>
                <div className="flex flex-wrap gap-x-2.5 gap-y-0.5 font-mono tabular-nums text-[10.5px] text-slate-200">
                  <span>{formatNumberClean(sub.cooldownMs / 1000, 2)} s</span>
                  {sub.baseDamagePerHit > 0 && (
                    <span>
                      {formatNumberClean(sub.baseDamagePerHit, 1)} × {sub.hitsPerActivation}
                    </span>
                  )}
                  {sub.rangePx > 0 && <span>{Math.round(sub.rangePx)} px</span>}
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
  const [previewViewMode, setPreviewViewMode] = useState<MecaPreviewComparisonMode>('PROJECTED');
  const [stageMode, setStageMode] = useState<MecaHangarStageMode>('VEHICLE');
  const [isRotating, setIsRotating] = useState<boolean>(true);
  const [demoTriggerSeq, setDemoTriggerSeq] = useState<number>(0);
  const [resetAngleSeq, setResetAngleSeq] = useState<number>(0);
  const [showSlotAnchors, setShowSlotAnchors] = useState<boolean>(true);
  const [showcaseCompareMode, setShowcaseCompareMode] =
    useState<ShowcaseComparisonMode>('FROM_CLASSIC');
  const [mobileTab, setMobileTab] = useState<MobileWorkshopTab>('PREVIEW');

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

  // Determinar con precisión qué módulos / chasis deben renderizarse como proyección holográfica
  // (nunca hacer parecer que una pieza o chasis no poseído/no instalado ya está equipado)
  const holographicSlotIds = useMemo(() => {
    const set = new Set<string>();
    if (previewViewMode !== 'PROJECTED') return set;
    if (selectedEntry.kind === 'component' && simulation.targetSlot) {
      if (!selectedOwned || !simulation.isAlreadyInstalledInEquipped) {
        set.add(simulation.targetSlot.slotId);
      }
    }
    return set;
  }, [
    previewViewMode,
    selectedEntry.kind,
    simulation.targetSlot,
    simulation.isAlreadyInstalledInEquipped,
    selectedOwned,
  ]);

  const isChassisHolographic = useMemo(() => {
    if (previewViewMode !== 'PROJECTED') return false;
    if (simulation.usesShowcaseChassis || simulation.visualPreviewIsIsolatedSample) {
      return true;
    }
    if (selectedEntry.kind === 'chassis') {
      return !selectedOwned || !simulation.isAlreadyInstalledInEquipped;
    }
    return false;
  }, [
    previewViewMode,
    simulation.usesShowcaseChassis,
    simulation.visualPreviewIsIsolatedSample,
    simulation.isAlreadyInstalledInEquipped,
    selectedEntry.kind,
    selectedOwned,
  ]);

  const stageStatusBanner = useMemo((): {
    readonly text: string | null;
    readonly tone: 'holo' | 'warn' | 'installed';
  } => {
    if (stageMode === 'PART') {
      if (selectedOwned) {
        return {
          text: simulation.isAlreadyInstalledInEquipped
            ? 'Módulo en tu inventario y activo en el diseño equipado'
            : 'Módulo en tu inventario · Vista individual de demostración',
          tone: 'installed',
        };
      }
      return {
        text: 'Proyección holográfica individual · Solo vista previa',
        tone: 'holo',
      };
    }

    if (previewViewMode === 'CURRENT') {
      return {
        text: equippedPreset
          ? `Diseño equipado actual: ${equippedPreset.name}`
          : `Modo Clásico actual (${previewEvolution.name})`,
        tone: 'installed',
      };
    }

    if (simulation.visualPreviewIsIsolatedSample) {
      return {
        text:
          simulation.visualPreviewSampleLabel ??
          'Muestra aislada: configuración incompatible con tu tanque actual',
        tone: 'warn',
      };
    }

    if (simulation.usesShowcaseChassis && simulation.showcaseChassis) {
      return {
        text: `Proyección holográfica sobre chasis de muestra (${simulation.showcaseChassis.name})`,
        tone: 'holo',
      };
    }

    if (simulation.isAlreadyInstalledInEquipped) {
      return {
        text: 'Instalado actualmente en tu diseño equipado',
        tone: 'installed',
      };
    }

    return {
      text: 'Proyección holográfica sobre tu tanque · Sin modificar tu diseño',
      tone: 'holo',
    };
  }, [
    stageMode,
    previewViewMode,
    selectedOwned,
    equippedPreset,
    previewEvolution.name,
    simulation,
  ]);

  const activeBuildCaption = useMemo(() => {
    const baseText = equippedPreset
      ? `Diseño: ${equippedPreset.name}${equippedChassis ? ` (${equippedChassis.name})` : ''}`
      : `Base: Modo Clásico (${previewEvolution.name})`;
    if (simulation.targetSlotLabel && previewViewMode === 'PROJECTED' && stageMode === 'VEHICLE') {
      return `${baseText} · Anclaje: ${simulation.targetSlotLabel}`;
    }
    return baseText;
  }, [
    equippedPreset,
    equippedChassis,
    previewEvolution.name,
    simulation.targetSlotLabel,
    previewViewMode,
    stageMode,
  ]);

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

  const reticleAssetUrl = resolveMecaMarketAssetUrl(
    MECA_MARKET_UI_ASSETS.reticleCircle
  );

  return (
    <div className="flex flex-col flex-1 min-h-0" data-testid="meca-market-panel">
      {/* Navegación móvil de 3 zonas (oculta en escritorio lg+) */}
      <div
        className="lg:hidden shrink-0 flex items-center gap-1.5 px-2.5 py-2 border-b border-teal-500/25 bg-[#031015]/95"
        role="tablist"
        aria-label="Secciones del taller Mercado MECA"
      >
        {(
          [
            {
              id: 'PREVIEW',
              label: 'Hangar',
              icon: MECA_MARKET_UI_ASSETS.stats.target,
            },
            {
              id: 'CATALOG',
              label: `Catálogo (${filteredEntries.length})`,
              icon: MECA_MARKET_UI_ASSETS.categories.ALL,
            },
            {
              id: 'STATS',
              label: 'Info y compra',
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
              className={`flex-1 min-h-[44px] px-2 py-2 rounded-lg text-xs font-bold inline-flex items-center justify-center gap-1.5 transition-colors whitespace-nowrap ${
                active
                  ? 'bg-cyan-500/20 border border-cyan-400/75 text-white'
                  : 'bg-[#04181e] border border-teal-500/25 text-slate-200 hover:text-white'
              }`}
            >
              <MecaHudIcon src={tab.icon} size={15} />
              <span>{tab.label}</span>
            </button>
          );
        })}
      </div>

      {/* Layout asimétrico de 3 zonas: Izquierda compacta · Centro dominante · Derecha clara */}
      <div className="flex-1 min-h-0 flex flex-col lg:grid lg:grid-cols-[268px_minmax(0,1fr)_312px] xl:grid-cols-[284px_minmax(0,1fr)_336px] overflow-hidden">
        {/* ================================================================= */}
        {/* ZONA 1 (IZQUIERDA): CATÁLOGO COMPACTO Y ESCANEABLE                */}
        {/* ================================================================= */}
        <section
          aria-label="Catálogo de componentes MECA"
          data-testid="meca-market-zone-catalog"
          className={`${
            mobileTab === 'CATALOG' ? 'flex' : 'hidden'
          } lg:flex flex-col min-h-0 border-b lg:border-b-0 lg:border-r border-teal-500/25 bg-[#020d12]/95`}
        >
          {/* Cabecera compacta + filtros concentrados */}
          <div className="shrink-0 px-2.5 py-2.5 space-y-2 border-b border-teal-500/25 bg-[#04151c]/95">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 min-w-0">
                <MecaHudIcon src={MECA_MARKET_UI_ASSETS.categories.ALL} size={16} />
                <h3 className="text-xs font-extrabold tracking-wide text-white uppercase truncate">
                  Catálogo MECA
                </h3>
              </div>

              <div className="flex items-center gap-1.5 shrink-0">
                <span className="text-[10.5px] font-mono tabular-nums text-teal-200/85">
                  {mecaState.ownedChassisIds.length}/{MECA_CHASSIS_CATALOG.length}C ·{' '}
                  {mecaState.ownedComponentIds.length}/{MECA_COMPONENT_CATALOG.length}P
                </span>
                {hasActiveFilters && (
                  <button
                    type="button"
                    onClick={() => {
                      setCategoryFilter('ALL');
                      setRarityFilter('ALL');
                    }}
                    title="Limpiar filtros"
                    className="p-1 rounded border border-teal-400/35 bg-[#031015] text-teal-100 hover:border-cyan-300 hover:text-white transition-colors"
                  >
                    <MecaHudIcon src={MECA_MARKET_UI_ASSETS.closeMark} size={9} />
                  </button>
                )}
              </div>
            </div>

            {/* Filtro compacto por categoría (rejilla densa de 5 columnas) */}
            <div
              className="grid grid-cols-5 gap-1"
              role="group"
              aria-label="Filtrar por categoría"
            >
              {CATEGORY_FILTER_OPTIONS.map((opt) => {
                const active = categoryFilter === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    title={opt.label}
                    data-testid={`meca-filter-cat-${opt.id}`}
                    onClick={() => setCategoryFilter(opt.id)}
                    className={`min-h-[36px] px-1 py-1 rounded-md text-[10px] font-bold flex flex-col items-center justify-center gap-0.5 transition-colors leading-none ${
                      active
                        ? 'bg-cyan-500/25 border border-cyan-300/80 text-white shadow-[0_0_8px_rgba(34,211,238,0.2)]'
                        : 'bg-[#031116] border border-teal-500/20 text-slate-300 hover:text-white hover:border-teal-400/45'
                    }`}
                  >
                    <MecaCategoryIcon category={opt.id} size={13} />
                    <span className="truncate max-w-full">{opt.shortLabel}</span>
                  </button>
                );
              })}
            </div>

            {/* Filtro compacto de rareza en una sola fila */}
            <div
              className="grid grid-cols-5 gap-1"
              role="group"
              aria-label="Filtrar por rareza"
            >
              {RARITY_FILTER_OPTIONS.map((opt) => {
                const active = rarityFilter === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    title={opt.label}
                    data-testid={`meca-filter-rarity-${opt.id}`}
                    onClick={() => setRarityFilter(opt.id)}
                    className={`min-h-[26px] px-1 py-0.5 rounded-md text-[10px] font-bold transition-colors truncate ${
                      active
                        ? 'bg-amber-500/20 border border-amber-400/75 text-amber-50'
                        : 'bg-[#031116] border border-teal-500/20 text-slate-300 hover:text-white hover:border-teal-400/45'
                    }`}
                  >
                    {opt.shortLabel}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Lista compacta con scroll independiente */}
          <div className="flex-1 min-h-0 overflow-y-auto p-2 space-y-1.5">
            {filteredEntries.length === 0 ? (
              <div className="rounded-lg border border-teal-500/25 bg-[#031319] p-4 text-center space-y-2.5">
                <p className="text-xs text-slate-200 leading-relaxed">
                  Sin piezas con los filtros actuales.
                </p>
                <button
                  type="button"
                  onClick={() => {
                    setCategoryFilter('ALL');
                    setRarityFilter('ALL');
                  }}
                  className="px-2.5 py-1.5 rounded-md border border-cyan-400/50 bg-cyan-500/15 text-xs font-bold text-cyan-100 hover:bg-cyan-500/25 transition-colors"
                >
                  Restablecer filtros
                </button>
              </div>
            ) : (
              filteredEntries.map((entry) => {
                const key = makeEntryKey(entry.kind, entry.data.id);
                const isSelected = key === selectedEntryKey;
                const owned =
                  entry.kind === 'chassis'
                    ? ownedChassisSet.has(entry.data.id)
                    : ownedComponentSet.has(entry.data.id);
                const installed =
                  entry.kind === 'chassis'
                    ? equippedPreset?.chassisId === entry.data.id
                    : installedComponentIdsInEquipped.has(entry.data.id);
                const slotCompatible = isEquippedSlotCompatibleWithEntry(entry);

                const statusText = installed
                  ? 'Instalado'
                  : owned
                  ? 'En inventario'
                  : !slotCompatible
                  ? 'Incompatible'
                  : entry.kind === 'chassis'
                  ? `${entry.data.energyCapacity} EN`
                  : `${entry.data.energyCost} EN`;

                const statusClass = installed
                  ? 'text-cyan-300'
                  : owned
                  ? 'text-emerald-300'
                  : !slotCompatible
                  ? 'text-rose-300'
                  : 'text-slate-300';

                return (
                  <button
                    key={key}
                    type="button"
                    data-testid={`meca-market-item-${entry.data.id}`}
                    onClick={() => {
                      setSelectedKey(key);
                      setPreviewViewMode('PROJECTED');
                      setFeedback(null);
                    }}
                    className={`w-full text-left rounded-lg border px-2 py-2 transition-all flex items-center gap-2.5 ${
                      isSelected
                        ? 'bg-[#082430] border-cyan-300/85 shadow-[0_0_12px_rgba(34,211,238,0.18)]'
                        : `bg-[#031217]/95 ${RARITY_BORDER_ACCENT[entry.data.rarity]} hover:bg-[#061c24] hover:border-teal-300/55`
                    }`}
                  >
                    {/* Miniatura compacta sobre retícula HUD */}
                    <div className="relative w-11 h-11 rounded-md border border-teal-500/30 bg-[#020a0e] shrink-0 flex items-center justify-center overflow-hidden">
                      <img
                        src={reticleAssetUrl}
                        alt=""
                        aria-hidden="true"
                        draggable={false}
                        decoding="async"
                        referrerPolicy="no-referrer"
                        className="absolute inset-0 w-full h-full object-contain opacity-25 p-0.5 pointer-events-none select-none"
                      />
                      <MecaItemThumbnailSvg
                        itemKind={entry.kind}
                        itemId={entry.data.id}
                        size={38}
                        className="relative z-10"
                      />
                    </div>

                    {/* Datos escaneables en 2 filas limpias */}
                    <div className="min-w-0 flex-1 space-y-0.5">
                      <div className="flex items-center justify-between gap-1.5">
                        <span className="text-xs font-bold text-white truncate">
                          {entry.data.name}
                        </span>
                      </div>

                      <div className="flex items-center justify-between gap-1.5 text-[10.5px]">
                        <span className="inline-flex items-center gap-1 min-w-0">
                          <MecaRarityStars rarity={entry.data.rarity} size={9} />
                          <span className={`font-semibold truncate ${RARITY_TEXT_COLOR[entry.data.rarity]}`}>
                            {RARITY_LABELS[entry.data.rarity]}
                          </span>
                        </span>

                        {owned ? (
                          <span className={`font-bold shrink-0 ${statusClass}`}>
                            {installed ? 'Activo' : 'Tuyo'}
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-0.5 font-mono tabular-nums font-extrabold text-amber-200 shrink-0">
                            <GreenBadgeIcon name="STAR" tone="amber" size={11} />
                            <span>{entry.data.priceEstelas.toLocaleString('es-ES')}</span>
                          </span>
                        )}
                      </div>

                      <div className="flex items-center justify-between gap-1.5 text-[10px]">
                        <span className="text-teal-200/80 truncate">
                          {entry.kind === 'chassis'
                            ? `Chasis · ${entry.data.slots.length} ranuras`
                            : SLOT_LABELS[entry.data.slotType]}
                        </span>
                        <span className={`font-mono tabular-nums font-semibold shrink-0 ${statusClass}`}>
                          {statusText}
                        </span>
                      </div>
                    </div>
                  </button>
                );
              })
            )}
          </div>
        </section>

        {/* ================================================================= */}
        {/* ZONA 2 (CENTRO): PRESENTACIÓN DOMINANTE ANIMADA DEL VEHÍCULO      */}
        {/* ================================================================= */}
        <section
          aria-label="Hangar interactivo y vista previa animada"
          data-testid="meca-market-zone-preview"
          className={`${
            mobileTab === 'PREVIEW' ? 'flex' : 'hidden'
          } lg:flex flex-col min-h-0 border-b lg:border-b-0 lg:border-r border-teal-500/25 bg-[#020a0f]`}
        >
          {/* Barra superior compacta del hangar: Tanque completo / Pieza aislada + Proyectado / Actual */}
          <div className="shrink-0 px-3 py-2 border-b border-teal-500/25 bg-[#04141b]/95 flex flex-wrap items-center justify-between gap-2">
            <div
              className="inline-flex items-center rounded-lg border border-teal-500/35 bg-[#020c10] p-0.5"
              role="group"
              aria-label="Modo de presentación del hangar"
            >
              <button
                type="button"
                data-testid="meca-stage-mode-vehicle"
                onClick={() => setStageMode('VEHICLE')}
                className={`px-2.5 py-1.5 rounded-md text-xs font-bold transition-colors whitespace-nowrap ${
                  stageMode === 'VEHICLE'
                    ? 'bg-cyan-500/25 text-white border border-cyan-300/70'
                    : 'text-slate-300 hover:text-white border border-transparent'
                }`}
              >
                Tanque completo
              </button>
              <button
                type="button"
                data-testid="meca-stage-mode-part"
                onClick={() => setStageMode('PART')}
                className={`px-2.5 py-1.5 rounded-md text-xs font-bold transition-colors whitespace-nowrap ${
                  stageMode === 'PART'
                    ? 'bg-violet-500/25 text-white border border-violet-300/70'
                    : 'text-slate-300 hover:text-white border border-transparent'
                }`}
              >
                Pieza aislada
              </button>
            </div>

            <div
              className="inline-flex items-center rounded-lg border border-teal-500/35 bg-[#020c10] p-0.5"
              role="group"
              aria-label="Alternar vista proyectada o actual"
            >
              <button
                type="button"
                data-testid="meca-preview-mode-projected"
                onClick={() => {
                  setPreviewViewMode('PROJECTED');
                  setStageMode('VEHICLE');
                }}
                className={`px-2.5 py-1.5 rounded-md text-xs font-bold transition-colors whitespace-nowrap ${
                  previewViewMode === 'PROJECTED'
                    ? 'bg-amber-500/20 text-amber-50 border border-amber-400/70'
                    : 'text-slate-300 hover:text-white border border-transparent'
                }`}
              >
                Proyectado
              </button>
              <button
                type="button"
                data-testid="meca-preview-mode-current"
                onClick={() => {
                  setPreviewViewMode('CURRENT');
                  setStageMode('VEHICLE');
                }}
                className={`px-2.5 py-1.5 rounded-md text-xs font-bold transition-colors whitespace-nowrap ${
                  previewViewMode === 'CURRENT'
                    ? 'bg-teal-500/25 text-white border border-teal-300/70'
                    : 'text-slate-300 hover:text-white border border-transparent'
                }`}
              >
                Actual
              </button>
            </div>
          </div>

          {/* Escenario holográfico animado a pantalla completa de la zona central */}
          <MecaHangarPreviewStage
            profile={displayedPreviewProfile}
            evolution={previewEvolution}
            skinId={equippedSkinId}
            selectedItemKind={selectedEntry.kind}
            selectedItemId={selectedEntry.data.id}
            selectedItemName={selectedEntry.data.name}
            selectedSlotId={simulation.targetSlot?.slotId ?? null}
            selectedSlotLabel={simulation.targetSlotLabel}
            stageMode={stageMode}
            previewViewMode={previewViewMode}
            isRotating={isRotating}
            demoTriggerSeq={demoTriggerSeq}
            resetAngleSeq={resetAngleSeq}
            showSlotAnchors={showSlotAnchors}
            holographicSlotIds={holographicSlotIds}
            isChassisHolographic={isChassisHolographic}
            isSelectedItemOwned={selectedOwned}
            isSelectedAlreadyInstalled={simulation.isAlreadyInstalledInEquipped}
            statusBannerText={stageStatusBanner.text}
            statusBannerTone={stageStatusBanner.tone}
            canNavigate={filteredEntries.length > 1}
            onStepItem={handleStepFilteredEntry}
            filteredPositionLabel={
              filteredEntries.length > 0 && selectedFilteredIndex >= 0
                ? `${selectedFilteredIndex + 1}/${filteredEntries.length}`
                : null
            }
          />

          {/* Controles discretos inferiores del hangar */}
          <div className="shrink-0 px-3 py-2 border-t border-teal-500/25 bg-[#031218]/95 space-y-1.5">
            <div className="flex flex-wrap items-center justify-between gap-1.5">
              <div className="flex items-center gap-1.5 flex-wrap">
                <button
                  type="button"
                  data-testid="meca-hangar-toggle-rotation"
                  onClick={() => setIsRotating((v) => !v)}
                  className="min-h-[32px] px-2.5 py-1 rounded-md border border-teal-500/35 bg-[#041921] text-[11px] font-bold text-slate-100 hover:border-cyan-300/70 inline-flex items-center gap-1.5 transition-colors whitespace-nowrap"
                >
                  {isRotating ? (
                    <Pause className="w-3.5 h-3.5 text-cyan-300" aria-hidden="true" />
                  ) : (
                    <Play className="w-3.5 h-3.5 text-emerald-300" aria-hidden="true" />
                  )}
                  <span>{isRotating ? 'Pausar giro' : 'Rotar'}</span>
                </button>

                <button
                  type="button"
                  data-testid="meca-hangar-trigger-demo"
                  onClick={() => setDemoTriggerSeq((n) => n + 1)}
                  className="min-h-[32px] px-2.5 py-1 rounded-md border border-cyan-400/45 bg-cyan-500/15 text-[11px] font-bold text-cyan-100 hover:bg-cyan-500/25 inline-flex items-center gap-1.5 transition-colors whitespace-nowrap"
                >
                  <Sparkles className="w-3.5 h-3.5 text-cyan-300" aria-hidden="true" />
                  <span>Probar</span>
                </button>

                <button
                  type="button"
                  onClick={() => setResetAngleSeq((n) => n + 1)}
                  title="Centrar orientación"
                  className="min-h-[32px] px-2 py-1 rounded-md border border-teal-500/30 bg-[#041921] text-[11px] font-bold text-slate-300 hover:text-white hover:border-teal-300/60 inline-flex items-center gap-1 transition-colors whitespace-nowrap"
                >
                  <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
                  <span className="hidden sm:inline">Centrar</span>
                </button>

                {stageMode === 'VEHICLE' && (
                  <button
                    type="button"
                    data-testid="meca-preview-anchors-toggle"
                    onClick={() => setShowSlotAnchors((v) => !v)}
                    className={`min-h-[32px] px-2.5 py-1 rounded-md border text-[11px] font-bold inline-flex items-center gap-1.5 transition-colors whitespace-nowrap ${
                      showSlotAnchors
                        ? 'border-cyan-400/60 bg-cyan-500/20 text-cyan-50'
                        : 'border-teal-500/30 bg-[#041921] text-slate-300 hover:text-white'
                    }`}
                  >
                    <Crosshair className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>Anclajes</span>
                  </button>
                )}
              </div>

              <div className="flex items-center gap-1.5">
                <label
                  htmlFor="meca-preview-evolution-select"
                  className="text-[11px] font-semibold text-teal-200/85 whitespace-nowrap"
                >
                  Evolución:
                </label>
                <select
                  id="meca-preview-evolution-select"
                  data-testid="meca-preview-evolution-select"
                  value={previewEvolutionId}
                  onChange={(e) => setPreviewEvolutionId(e.target.value)}
                  className="bg-[#020d11] border border-teal-500/40 rounded-md px-2 py-1 text-[11px] font-semibold text-teal-50 focus:outline-none focus:border-cyan-300 max-w-[155px]"
                >
                  {EVOLUTION_DEFINITIONS.map((def) => (
                    <option key={def.id} value={def.id}>
                      Nv.{def.requiredLevel} · {def.name}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="flex items-center justify-between gap-2 text-[11px] text-slate-300 border-t border-teal-500/15 pt-1">
              <span className="truncate">{activeBuildCaption}</span>
              <span className="shrink-0 text-teal-300/75 hidden sm:inline">
                Arrastra para girar · Diseños {mecaState.presets.length}/{MECA_MAX_PRESETS}
              </span>
            </div>
          </div>
        </section>

        {/* ================================================================= */}
        {/* ZONA 3 (DERECHA): INFORMACIÓN, ESTADÍSTICAS Y COMPRA              */}
        {/* ================================================================= */}
        <aside
          aria-label="Información, estadísticas y compra del elemento seleccionado"
          data-testid="meca-market-zone-stats"
          className={`${
            mobileTab === 'STATS' ? 'flex' : 'hidden'
          } lg:flex flex-col min-h-0 bg-[#020d12]/95`}
        >
          {/* Zona scrollable de detalles, compatibilidad y comparativa */}
          <div className="flex-1 min-h-0 overflow-y-auto p-3 space-y-3">
            {/* Cabecera limpia de la pieza seleccionada */}
            <div className="space-y-1.5 border-b border-teal-500/20 pb-2.5">
              <div className="flex items-start justify-between gap-2">
                <div className="flex items-center gap-2 min-w-0">
                  <MecaCategoryIcon
                    category={getEntryCategoryIconKey(selectedEntry)}
                    size={20}
                  />
                  <h3 className="text-sm font-extrabold text-white leading-tight truncate">
                    {selectedEntry.data.name}
                  </h3>
                </div>
                <span className="inline-flex items-center gap-1 shrink-0 pt-0.5">
                  <MecaRarityStars rarity={selectedEntry.data.rarity} size={10} />
                </span>
              </div>

              <div className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[11px] text-teal-100/90">
                <span className={`font-bold ${RARITY_TEXT_COLOR[selectedEntry.data.rarity]}`}>
                  {RARITY_LABELS[selectedEntry.data.rarity]}
                </span>
                <span aria-hidden="true" className="text-teal-500">·</span>
                <span>
                  {selectedEntry.kind === 'chassis'
                    ? `Chasis (${selectedEntry.data.slots.length} ranuras)`
                    : SLOT_LABELS[selectedEntry.data.slotType]}
                </span>
                <span aria-hidden="true" className="text-teal-500">·</span>
                <span>{AFFINITY_LABELS[selectedEntry.data.affinity]}</span>
                <span aria-hidden="true" className="text-teal-500">·</span>
                <span className="font-mono tabular-nums font-bold text-cyan-200">
                  {selectedEntry.kind === 'chassis'
                    ? `${selectedEntry.data.energyCapacity} EN máx.`
                    : `${selectedEntry.data.energyCost} EN`}
                </span>
                {selectedEntry.kind === 'component' &&
                  selectedEntry.data.allowedInUniversalSlot &&
                  selectedEntry.data.slotType !== 'UNIVERSAL' && (
                    <>
                      <span aria-hidden="true" className="text-teal-500">·</span>
                      <span className="text-amber-200 font-semibold">
                        Universal
                      </span>
                    </>
                  )}
              </div>

              <p className="text-xs text-slate-200 leading-relaxed">
                {selectedEntry.data.description}
              </p>
            </div>

            {/* Compatibilidad y energía proyectada */}
            <div
              data-testid="meca-market-compatibility"
              className={`rounded-lg border p-2.5 space-y-2 ${
                !simulation.isValidProjection
                  ? 'border-rose-400/60 bg-rose-950/35'
                  : simulation.usesShowcaseChassis ||
                    simulation.droppedComponentsOnChassisSwap.length > 0
                  ? 'border-amber-400/50 bg-amber-950/30'
                  : 'border-teal-400/35 bg-[#041820]/90'
              }`}
            >
              <div className="flex items-start gap-2">
                <MecaHudIcon
                  src={
                    !simulation.isValidProjection
                      ? MECA_MARKET_UI_ASSETS.stats.alert
                      : simulation.usesShowcaseChassis
                      ? MECA_MARKET_UI_ASSETS.stats.target
                      : MECA_MARKET_UI_ASSETS.stats.defense
                  }
                  size={20}
                  className="mt-0.5"
                />
                <div className="min-w-0 flex-1 space-y-0.5">
                  <div className="text-xs font-extrabold text-white leading-snug">
                    {simulation.statusHeadline}
                  </div>
                  <p className="text-[11px] text-slate-200 leading-relaxed">
                    {simulation.statusDetail}
                  </p>
                </div>
              </div>

              {simulation.projectedEnergyCapacity > 0 && (
                <div className="space-y-1 pt-1.5 border-t border-white/15">
                  <div className="flex items-center justify-between gap-2 text-[11px] font-mono tabular-nums">
                    <span className="inline-flex items-center gap-1 font-sans font-semibold text-teal-100">
                      <MecaHudIcon
                        src={MECA_MARKET_UI_ASSETS.stats.reactor}
                        size={14}
                      />
                      <span>Energía</span>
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
                      {simulation.projectedEnergyUsed}/{simulation.projectedEnergyCapacity} EN
                      {simulation.energyOverflowAmount > 0
                        ? ` (+${simulation.energyOverflowAmount})`
                        : ` (${energyRatioPct}%)`}
                    </span>
                  </div>

                  <MecaSegmentedBar
                    percent={simulation.energyOverflowAmount > 0 ? 100 : energyRatioPct}
                    tone={energyBarTone}
                    height="sm"
                    label="Uso de energía proyectada"
                  />
                </div>
              )}

              {simulation.validationIssues.length > 0 && (
                <ul
                  className="space-y-1 pt-1.5 border-t border-rose-400/30 text-[11px] text-rose-100 list-disc pl-4 leading-snug"
                  data-testid="meca-market-validation-issues"
                >
                  {simulation.validationIssues.map((issue, idx) => (
                    <li key={`${issue.code}-${idx}`}>{issue.message}</li>
                  ))}
                </ul>
              )}
            </div>

            {/* Comparativa real de estadísticas */}
            <div className="space-y-2" data-testid="meca-market-stats-comparison">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-1.5">
                  <MecaHudIcon src={MECA_MARKET_UI_ASSETS.stats.telemetry} size={16} />
                  <h4 className="text-xs font-extrabold text-white uppercase tracking-wide">
                    Estadísticas
                  </h4>
                </div>
                <span className="text-[10.5px] font-mono text-teal-200/85 shrink-0">
                  Actual → Proyectado
                </span>
              </div>

              {simulation.comparisonIncludesShowcaseChassis &&
                simulation.showcaseChassis && (
                  <div
                    data-testid="meca-showcase-comparison-disclosure"
                    className="rounded-lg border border-amber-400/45 bg-amber-950/35 p-2.5 space-y-2 text-[11px] text-amber-50"
                  >
                    <p className="leading-snug">
                      Comparativa desde Modo Clásico usando{' '}
                      <strong>{simulation.showcaseChassis.name}</strong> +{' '}
                      <strong>{selectedEntry.data.name}</strong>.
                    </p>
                    <div className="flex gap-1.5">
                      <button
                        type="button"
                        data-testid="meca-compare-base-classic"
                        onClick={() => setShowcaseCompareMode('FROM_CLASSIC')}
                        className={`flex-1 min-h-[30px] px-2 py-1 rounded-md text-[10.5px] font-bold transition-colors ${
                          showcaseCompareMode === 'FROM_CLASSIC'
                            ? 'bg-amber-400/30 border border-amber-300 text-white'
                            : 'bg-[#031015] border border-amber-500/30 text-amber-100/85 hover:text-white'
                        }`}
                      >
                        Desde Clásico
                      </button>
                      <button
                        type="button"
                        data-testid="meca-compare-base-marginal"
                        onClick={() => setShowcaseCompareMode('MARGINAL_ON_SHOWCASE')}
                        className={`flex-1 min-h-[30px] px-2 py-1 rounded-md text-[10.5px] font-bold transition-colors ${
                          showcaseCompareMode === 'MARGINAL_ON_SHOWCASE'
                            ? 'bg-cyan-500/30 border border-cyan-300 text-white'
                            : 'bg-[#031015] border border-amber-500/30 text-amber-100/85 hover:text-white'
                        }`}
                      >
                        Solo la pieza
                      </button>
                    </div>
                  </div>
                )}

              {!simulation.isValidProjection || !simulation.projectedProfile ? (
                <div
                  data-testid="meca-stats-invalid-notice"
                  className="rounded-lg border border-rose-400/45 bg-[#16080d]/90 p-3 space-y-1.5 text-[11px] text-rose-50"
                >
                  <div className="flex items-center gap-1.5 font-extrabold text-rose-200">
                    <MecaHudIcon src={MECA_MARKET_UI_ASSETS.stats.alert} size={16} />
                    <span>Comparativa bloqueada por incompatibilidad</span>
                  </div>
                  <p className="text-rose-100/90 leading-relaxed">
                    Esta pieza no forma una configuración válida sobre tu tanque equipado actual.
                  </p>
                  {selectedEntry.kind === 'component' && (
                    <div className="pt-1.5 border-t border-rose-400/25 font-mono tabular-nums text-[10.5px] text-slate-100 space-y-0.5">
                      <div>Ranura: {SLOT_LABELS[selectedEntry.data.slotType]}</div>
                      <div>Consumo: {selectedEntry.data.energyCost} EN · Máx./chasis: {selectedEntry.data.maxPerChassis}</div>
                    </div>
                  )}
                </div>
              ) : (
                <div className="space-y-2.5">
                  {activeComparisonWeapons && (
                    <div className="rounded-lg border border-teal-500/30 bg-[#04161d]/95 p-2.5">
                      {renderWeaponComparisonSection(activeComparisonWeapons)}
                    </div>
                  )}

                  <div className="rounded-lg border border-teal-500/30 bg-[#04161d]/95 p-2.5">
                    <div className="flex items-center gap-1.5 mb-1">
                      <MecaHudIcon
                        src={MECA_MARKET_UI_ASSETS.stats.armorRing}
                        size={16}
                      />
                      <span className="text-xs font-bold text-teal-50">
                        Combate y movilidad
                      </span>
                    </div>
                    <div>
                      {activeComparisonScalarRows.map((row) => renderScalarRow(row))}
                    </div>
                  </div>

                  <div className="rounded-lg border border-teal-500/30 bg-[#04161d]/95 p-2.5 space-y-1.5">
                    <div className="flex items-center gap-1.5">
                      <MecaHudIcon src={MECA_MARKET_UI_ASSETS.stats.radar} size={16} />
                      <span className="text-xs font-bold text-teal-50">
                        Subsistemas
                      </span>
                    </div>
                    {renderSubsystemsSection(activeComparisonSubsystems)}
                  </div>
                </div>
              )}
            </div>
          </div>

          {/* Pie fijo de compra con confirmación explícita */}
          <div className="shrink-0 border-t border-teal-500/35 bg-[#031319] p-3 space-y-2.5">
            <div className="grid grid-cols-3 gap-1.5 text-center font-mono tabular-nums">
              <div className="rounded-md border border-teal-500/25 bg-[#020c10] px-1.5 py-1.5">
                <div className="text-[10px] font-sans font-semibold text-teal-200/80">
                  Coste
                </div>
                <div className="text-xs font-extrabold text-amber-200">
                  {price.toLocaleString('es-ES')}
                </div>
              </div>
              <div className="rounded-md border border-teal-500/25 bg-[#020c10] px-1.5 py-1.5">
                <div className="text-[10px] font-sans font-semibold text-teal-200/80">
                  Saldo
                </div>
                <div className="text-xs font-extrabold text-white">
                  {estelasBalance.toLocaleString('es-ES')}
                </div>
              </div>
              <div className="rounded-md border border-teal-500/25 bg-[#020c10] px-1.5 py-1.5">
                <div className="text-[10px] font-sans font-semibold text-teal-200/80">
                  Restante
                </div>
                <div
                  className={`text-xs font-extrabold ${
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
                className={`rounded-lg border px-2.5 py-1.5 text-[11px] font-semibold leading-snug ${
                  feedback.tone === 'ok'
                    ? 'border-emerald-400/60 bg-emerald-950/60 text-emerald-50'
                    : 'border-rose-400/60 bg-rose-950/60 text-rose-50'
                }`}
              >
                {feedback.text}
              </div>
            )}

            {isConfirmingSelected && !selectedOwned ? (
              <div
                data-testid="meca-market-confirm-panel"
                className="rounded-lg border border-amber-400/70 bg-amber-950/45 p-2.5 space-y-2"
              >
                <div className="text-xs font-extrabold text-amber-100">
                  Confirmar compra para inventario
                </div>
                <p className="text-[11px] text-amber-50 leading-snug">
                  Gastarás{' '}
                  <strong className="font-mono tabular-nums text-amber-200">
                    {price.toLocaleString('es-ES')} Estelas
                  </strong>{' '}
                  por <strong>{selectedEntry.data.name}</strong>. No se equipa automáticamente.
                </p>

                {!simulation.isCompatibleWithEquippedBuild && (
                  <div className="flex items-start gap-1.5 text-[11px] font-semibold text-rose-100 bg-rose-950/65 border border-rose-400/55 rounded-md px-2 py-1.5 leading-snug">
                    <MecaHudIcon
                      src={MECA_MARKET_UI_ASSETS.stats.alert}
                      size={15}
                      className="mt-0.5"
                    />
                    <span>
                      Incompatible o excede energía de tu diseño actual; se guardará en tu inventario.
                    </span>
                  </div>
                )}

                <div className="grid grid-cols-2 gap-1.5">
                  <SciFiButton
                    size="sm"
                    tone="rose"
                    disabled={isPurchasing}
                    data-testid="meca-market-confirm-cancel"
                    onClick={handleCancelConfirmation}
                  >
                    <MecaHudIcon src={MECA_MARKET_UI_ASSETS.closeMark} size={10} />
                    <span>Cancelar</span>
                  </SciFiButton>
                  <SciFiButton
                    size="sm"
                    tone="amber"
                    disabled={isPurchasing || !canAfford}
                    data-testid="meca-market-confirm-submit"
                    onClick={() => void handleConfirmPurchase()}
                  >
                    <span>{isPurchasing ? 'Procesando...' : 'Confirmar'}</span>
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
                  <GreenBadgeIcon name="STAR" tone="amber" size={15} />
                )}
                <span>
                  {selectedOwned
                    ? 'Ya en tu inventario'
                    : !canAfford
                    ? `Faltan ${(price - estelasBalance).toLocaleString('es-ES')} Estelas`
                    : `Comprar · ${price.toLocaleString('es-ES')} Estelas`}
                </span>
              </SciFiButton>
            )}

            <p className="text-[10.5px] text-slate-300 text-center leading-snug">
              Solo añade la pieza al inventario. Equipa diseños en el Constructor MECA.
            </p>
          </div>
        </aside>
      </div>
    </div>
  );
};
