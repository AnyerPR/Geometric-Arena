import React, { useMemo, useState } from 'react';
import {
  ArrowUpCircle,
  Check,
  Coins,
  Flame,
  Lock,
  Play,
  Shield,
  Sparkles,
  Swords,
  Zap,
} from 'lucide-react';
import {
  MEDIEVAL_EFFICIENCY_MASTERY_LEVEL,
  MEDIEVAL_HEAVY_ATTACK_UNLOCK_LEVEL,
  MEDIEVAL_SPECIAL_SKILL_UNLOCK_LEVEL,
  MEDIEVAL_SUPREME_MASTERY_LEVEL,
  MEDIEVAL_WEAPON_MAX_LEVEL,
  MEDIEVAL_WEAPONS_CATALOG,
  calculateWeaponUpgradeCostGold,
  calculateWeaponXpForNextLevel,
  canWeaponUpgradeNow,
  computeWeaponStatsAtLevel,
  createInitialGladiatorProfile,
  DEFAULT_MEDIEVAL_WEAPON_ID,
  getMedievalWeaponSpec,
  getWeaponMasteryEntry,
  type MedievalAttackKind,
  type MedievalWeaponId,
  type MedievalWeaponSpec,
} from '../../shared/config/MedievalArenaConfig';
import { resolvePublicAssetUrl } from '../game/config/UiAssetsConfig';
import {
  accountClient,
  type AccountClientSnapshot,
} from '../network/AccountClient';
import { MedievalWeaponAnimationPreview } from './MedievalWeaponAnimationPreview';
import { SciFiButton } from './SciFiUiKit';

export interface MedievalWeaponShopPanelProps {
  readonly accountSnapshot: AccountClientSnapshot;
  readonly goldCoinsBalance: number;
}

const MEDIEVAL_RARITY_STYLES: Readonly<
  Record<MedievalWeaponSpec['rarity'], string>
> = {
  INICIAL: 'text-emerald-200 border-emerald-400/50 bg-emerald-950/65',
  COMÚN: 'text-stone-200 border-stone-400/45 bg-stone-900/75',
  RARO: 'text-sky-200 border-sky-400/50 bg-sky-950/65',
  ÉPICO: 'text-violet-200 border-violet-400/55 bg-violet-950/65',
  LEGENDARIO: 'text-amber-200 border-amber-400/65 bg-amber-950/70',
};

function renderDeltaStatRow(
  label: string,
  currentVal: string,
  nextVal: string | null,
  changed: boolean
) {
  return (
    <div className="flex items-center justify-between gap-2 text-[11px] font-mono-tabular py-0.5 border-b border-stone-800/70 last:border-b-0">
      <span className="text-stone-400">{label}</span>
      <span className="text-right">
        <strong className="text-amber-100">{currentVal}</strong>
        {nextVal !== null && changed && (
          <span className="text-emerald-300 font-bold ml-1.5">→ {nextVal}</span>
        )}
      </span>
    </div>
  );
}

export const MedievalWeaponShopPanel: React.FC<MedievalWeaponShopPanelProps> = ({
  accountSnapshot,
  goldCoinsBalance,
}) => {
  const gladiator = useMemo(() => {
    if (accountSnapshot.isAuthenticated && accountSnapshot.progress?.gladiator) {
      return accountSnapshot.progress.gladiator;
    }
    return createInitialGladiatorProfile(
      accountSnapshot.account?.username ?? 'Gladiador'
    );
  }, [
    accountSnapshot.isAuthenticated,
    accountSnapshot.progress,
    accountSnapshot.account,
  ]);

  const [selectedWeaponId, setSelectedWeaponId] = useState<MedievalWeaponId>(
    gladiator.equippedWeaponId ?? DEFAULT_MEDIEVAL_WEAPON_ID
  );
  const [selectedAbilityKind, setSelectedAbilityKind] =
    useState<MedievalAttackKind>('NORMAL');
  const [previewPlayTrigger, setPreviewPlayTrigger] = useState<number>(0);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [confirmingUpgradeWeaponId, setConfirmingUpgradeWeaponId] =
    useState<MedievalWeaponId | null>(null);
  const [feedback, setFeedback] = useState<{
    readonly tone: 'ok' | 'error';
    readonly text: string;
  } | null>(null);

  const handleSelectAbilityPreview = (kind: MedievalAttackKind) => {
    setSelectedAbilityKind(kind);
    setPreviewPlayTrigger((n) => n + 1);
  };

  const selectedWeapon = getMedievalWeaponSpec(selectedWeaponId);
  const ownedSet = useMemo(
    () => new Set<MedievalWeaponId>(gladiator.ownedWeaponIds),
    [gladiator.ownedWeaponIds]
  );

  const selectedOwned =
    selectedWeapon.isStarterFree || ownedSet.has(selectedWeapon.id);
  const selectedEquipped = gladiator.equippedWeaponId === selectedWeapon.id;
  const selectedMastery = getWeaponMasteryEntry(gladiator, selectedWeapon.id);
  const isMaxLevel = selectedMastery.level >= MEDIEVAL_WEAPON_MAX_LEVEL;
  const xpRequired = calculateWeaponXpForNextLevel(selectedMastery.level);
  const upgradeCostGold = calculateWeaponUpgradeCostGold(
    selectedWeapon.id,
    selectedMastery.level
  );
  const hasEnoughXpToUpgrade = canWeaponUpgradeNow(selectedMastery);
  const hasEnoughGoldToUpgrade = goldCoinsBalance >= upgradeCostGold;
  const xpBarPct = isMaxLevel
    ? 100
    : Math.min(
        100,
        Math.round((selectedMastery.xp / Math.max(1, xpRequired)) * 100)
      );

  const currentStats = useMemo(
    () => computeWeaponStatsAtLevel(selectedWeapon.id, selectedMastery.level),
    [selectedWeapon.id, selectedMastery.level]
  );
  const nextStats = useMemo(
    () =>
      isMaxLevel
        ? null
        : computeWeaponStatsAtLevel(
            selectedWeapon.id,
            selectedMastery.level + 1
          ),
    [selectedWeapon.id, selectedMastery.level, isMaxLevel]
  );

  const handleBuyOrEquip = async (weapon: MedievalWeaponSpec) => {
    if (busyAction) return;
    setFeedback(null);
    setConfirmingUpgradeWeaponId(null);

    if (!accountSnapshot.isAuthenticated) {
      setFeedback({
        tone: 'error',
        text: 'Inicia sesión para comprar, equipar y mejorar armas medievales con tus Monedas de Oro.',
      });
      return;
    }

    const isOwned = weapon.isStarterFree || ownedSet.has(weapon.id);
    setBusyAction(`equip:${weapon.id}`);
    try {
      const res = isOwned
        ? await accountClient.equipMedievalWeapon(weapon.id)
        : await accountClient.purchaseMedievalWeapon(weapon.id);
      setFeedback({
        tone: res.ok ? 'ok' : 'error',
        text: res.message,
      });
    } finally {
      setBusyAction(null);
    }
  };

  const handleConfirmWeaponUpgrade = async (weaponId: MedievalWeaponId) => {
    if (busyAction) return;
    setFeedback(null);

    if (!accountSnapshot.isAuthenticated) {
      setFeedback({
        tone: 'error',
        text: 'Inicia sesión para subir de nivel tus armas medievales.',
      });
      return;
    }

    setBusyAction(`upgrade:${weaponId}`);
    try {
      const res = await accountClient.upgradeMedievalWeapon(weaponId);
      setConfirmingUpgradeWeaponId(null);
      setFeedback({
        tone: res.ok ? 'ok' : 'error',
        text: res.message,
      });
    } finally {
      setBusyAction(null);
    }
  };

  const nextLevelUnlockLabel =
    selectedMastery.level + 1 === MEDIEVAL_HEAVY_ATTACK_UNLOCK_LEVEL
      ? `Desbloquea Ataque Fuerte: ${selectedWeapon.moves.HEAVY.name}`
      : selectedMastery.level + 1 === MEDIEVAL_SPECIAL_SKILL_UNLOCK_LEVEL
        ? `Desbloquea Habilidad Especial: ${selectedWeapon.moves.SPECIAL.name}`
        : selectedMastery.level + 1 === MEDIEVAL_EFFICIENCY_MASTERY_LEVEL
          ? 'Desbloquea Maestría de Eficiencia (-10% resistencia y -10% recarga especial)'
          : selectedMastery.level + 1 === MEDIEVAL_SUPREME_MASTERY_LEVEL
            ? 'Desbloquea Maestría Suprema (+12% poder especial y aura dorada)'
            : null;

  return (
    <div
      className="flex flex-col lg:flex-1 lg:min-h-0 lg:grid lg:grid-cols-12"
      data-testid="medieval-weapon-shop-panel"
    >
      {/* PANEL IZQUIERDO: DETALLE COMPLETO, PROGRESIÓN NV.1-25, SUBIDA MANUAL Y 3 ATAQUES */}
      <aside className="lg:col-span-5 p-3 sm:p-4 border-b lg:border-b-0 lg:border-r border-amber-500/25 bg-[#150e08]/95 flex flex-col justify-between gap-3 shrink-0 lg:overflow-y-auto scifi-scroll">
        <div className="space-y-3">
          {/* Cabecera del arma */}
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] font-mono-tabular uppercase tracking-wider text-amber-300/85 font-bold flex items-center gap-1.5">
              <Swords className="w-3.5 h-3.5" />
              <span>Forja y Maestría</span>
            </span>
            <div className="flex items-center gap-1.5">
              <span
                className="px-2 py-0.5 rounded border border-sky-400/55 bg-sky-950/75 text-sky-200 text-[10px] font-mono-tabular font-extrabold"
                data-testid="selected-weapon-level-badge"
              >
                Nv. {selectedMastery.level} / {MEDIEVAL_WEAPON_MAX_LEVEL}
              </span>
              <span
                className={`px-2 py-0.5 rounded border text-[10px] font-mono-tabular font-bold uppercase ${MEDIEVAL_RARITY_STYLES[selectedWeapon.rarity]}`}
              >
                {selectedWeapon.rarity}
              </span>
            </div>
          </div>

          {/* Vista previa animada del arma + selector interactivo de habilidades */}
          <MedievalWeaponAnimationPreview
            colorId={gladiator.colorId}
            weaponId={selectedWeapon.id}
            weaponLevel={selectedMastery.level}
            selectedAbility={selectedAbilityKind}
            onSelectAbility={handleSelectAbilityPreview}
            playTrigger={previewPlayTrigger}
          />
          <p className="text-[10px] font-mono-tabular text-sky-300/90 px-1">
            Identidad: {selectedWeapon.growth.identitySummary}
          </p>

          {/* PROGRESIÓN DE MAESTRÍA DEL ARMA (XP Y MEJORA MANUAL CON MONEDAS DE ORO) */}
          <div
            className={`rounded-xl border p-3 space-y-2 ${
              hasEnoughXpToUpgrade && selectedOwned
                ? 'border-sky-400/70 bg-sky-950/25 shadow-[0_0_18px_rgba(56,189,248,0.18)]'
                : 'border-amber-500/25 bg-black/40'
            }`}
            data-testid="weapon-mastery-panel"
          >
            <div className="flex items-center justify-between gap-2 text-[11px] font-mono-tabular">
              <span className="font-bold text-amber-200 flex items-center gap-1.5">
                <ArrowUpCircle className="w-3.5 h-3.5 text-sky-300" />
                <span>Maestría del Arma</span>
              </span>
              <span className="font-extrabold text-sky-200">
                {isMaxLevel
                  ? 'NIVEL MÁXIMO (25/25)'
                  : `${selectedMastery.xp} / ${xpRequired} XP`}
              </span>
            </div>

            <div className="h-2 w-full rounded-full bg-stone-950 border border-stone-700 overflow-hidden">
              <div
                className={`h-full transition-all duration-300 ${
                  hasEnoughXpToUpgrade
                    ? 'bg-gradient-to-r from-sky-500 via-cyan-300 to-amber-300'
                    : 'bg-gradient-to-r from-sky-700 to-sky-400'
                }`}
                style={{ width: `${Math.max(4, xpBarPct)}%` }}
              />
            </div>

            {!isMaxLevel && (
              <div className="flex flex-wrap items-center justify-between gap-1 text-[10px] font-mono-tabular">
                <span className="text-stone-400 inline-flex items-center gap-1">
                  Coste subir a Nv.{selectedMastery.level + 1}:{' '}
                  <strong
                    className={`inline-flex items-center gap-1 ${
                      hasEnoughGoldToUpgrade
                        ? 'text-yellow-300'
                        : 'text-rose-300'
                    }`}
                  >
                    <Coins className="w-3 h-3 shrink-0" />
                    {upgradeCostGold.toLocaleString('es-ES')} Oro
                  </strong>
                </span>
                {hasEnoughXpToUpgrade ? (
                  <span className="text-emerald-300 font-bold">
                    ¡Lista para subir de nivel!
                  </span>
                ) : (
                  <span className="text-stone-400">
                    Faltan {Math.max(0, xpRequired - selectedMastery.xp)} XP
                  </span>
                )}
              </div>
            )}

            {/* Botón manual de Subir de Nivel + Confirmación explícita */}
            {!isMaxLevel && selectedOwned && (
              <div className="pt-1">
                {confirmingUpgradeWeaponId === selectedWeapon.id ? (
                  <div
                    className="rounded-lg border border-amber-400/70 bg-[#1a1106]/95 p-2.5 space-y-2"
                    data-testid="weapon-upgrade-confirm-box"
                  >
                    <div className="text-xs font-bold text-amber-100">
                      ¿Confirmar mejora a Nivel {selectedMastery.level + 1}?
                    </div>
                    <p className="text-[11px] text-stone-300 leading-snug">
                      Se descontarán{' '}
                      <strong className="text-yellow-300">
                        {upgradeCostGold.toLocaleString('es-ES')} Monedas de Oro
                      </strong>{' '}
                      (saldo actual: {goldCoinsBalance.toLocaleString('es-ES')}) y{' '}
                      <strong>{xpRequired} XP</strong> de esta arma. El excedente
                      de XP se conserva.
                    </p>
                    {nextLevelUnlockLabel && (
                      <div className="text-[11px] font-bold text-sky-200 bg-sky-950/60 border border-sky-400/40 rounded px-2 py-1">
                        {nextLevelUnlockLabel}
                      </div>
                    )}
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        disabled={
                          busyAction !== null || !hasEnoughGoldToUpgrade
                        }
                        onClick={() =>
                          void handleConfirmWeaponUpgrade(selectedWeapon.id)
                        }
                        data-testid="weapon-upgrade-confirm-btn"
                        className="flex-1 py-1.5 px-3 rounded-lg bg-emerald-500 hover:bg-emerald-400 disabled:opacity-50 text-stone-950 font-black text-xs cursor-pointer"
                      >
                        {busyAction === `upgrade:${selectedWeapon.id}`
                          ? 'Mejorando...'
                          : 'Confirmar Mejora'}
                      </button>
                      <button
                        type="button"
                        disabled={busyAction !== null}
                        onClick={() => setConfirmingUpgradeWeaponId(null)}
                        data-testid="weapon-upgrade-cancel-btn"
                        className="py-1.5 px-3 rounded-lg border border-stone-600 bg-stone-900 hover:bg-stone-800 text-stone-200 font-bold text-xs cursor-pointer"
                      >
                        Cancelar
                      </button>
                    </div>
                  </div>
                ) : (
                  <button
                    type="button"
                    disabled={
                      !accountSnapshot.isAuthenticated ||
                      !hasEnoughXpToUpgrade ||
                      !hasEnoughGoldToUpgrade ||
                      busyAction !== null
                    }
                    onClick={() => {
                      setFeedback(null);
                      setConfirmingUpgradeWeaponId(selectedWeapon.id);
                    }}
                    data-testid="weapon-upgrade-open-btn"
                    className={`w-full py-2 px-3 rounded-lg border text-xs font-extrabold font-mono-tabular flex items-center justify-center gap-1.5 transition-all ${
                      accountSnapshot.isAuthenticated &&
                      hasEnoughXpToUpgrade &&
                      hasEnoughGoldToUpgrade
                        ? 'border-sky-400 bg-gradient-to-r from-sky-600 to-cyan-500 hover:from-sky-500 hover:to-cyan-400 text-stone-950 cursor-pointer shadow-md'
                        : 'border-stone-700 bg-stone-900/75 text-stone-400 cursor-not-allowed'
                    }`}
                  >
                    <ArrowUpCircle className="w-4 h-4" />
                    <span>
                      {!hasEnoughXpToUpgrade
                        ? `NECESITAS ${xpRequired} XP PARA NV.${selectedMastery.level + 1}`
                        : !hasEnoughGoldToUpgrade
                          ? `FALTAN MONEDAS DE ORO (${upgradeCostGold.toLocaleString('es-ES')})`
                          : `SUBIR A NIVEL ${selectedMastery.level + 1} · ${upgradeCostGold.toLocaleString('es-ES')} ORO`}
                    </span>
                  </button>
                )}
              </div>
            )}
          </div>

          {/* COMPARATIVA ACTUAL VS SIGUIENTE NIVEL */}
          <div className="rounded-xl border border-amber-500/25 bg-black/35 p-3 space-y-1">
            <div className="text-[10px] font-mono-tabular uppercase tracking-wider text-amber-300/85 font-bold mb-1">
              Estadísticas del Arma (Nv.{currentStats.level}
              {nextStats ? ` → Nv.${nextStats.level}` : ' · Máximo'})
            </div>
            {renderDeltaStatRow(
              'Daño Base',
              `${currentStats.damage}`,
              nextStats ? `${nextStats.damage}` : null,
              Boolean(nextStats && nextStats.damage !== currentStats.damage)
            )}
            {renderDeltaStatRow(
              'Alcance / Arco',
              `${currentStats.reachPx}px · ${currentStats.arcDeg}°`,
              nextStats ? `${nextStats.reachPx}px` : null,
              Boolean(nextStats && nextStats.reachPx !== currentStats.reachPx)
            )}
            {renderDeltaStatRow(
              'Velocidad de Ataque',
              `${currentStats.attacksPerSecond.toFixed(2)}/s (${currentStats.cooldownMs}ms)`,
              nextStats ? `${nextStats.attacksPerSecond.toFixed(2)}/s` : null,
              Boolean(
                nextStats && nextStats.cooldownMs !== currentStats.cooldownMs
              )
            )}
            {renderDeltaStatRow(
              'Presión al Escudo',
              `${currentStats.guardDamage}`,
              nextStats ? `${nextStats.guardDamage}` : null,
              Boolean(
                nextStats && nextStats.guardDamage !== currentStats.guardDamage
              )
            )}
            {renderDeltaStatRow(
              'Coste Resistencia (N/F/E)',
              `${currentStats.normalStaminaCost}/${currentStats.heavyStaminaCost}/${currentStats.specialStaminaCost}`,
              nextStats
                ? `${nextStats.normalStaminaCost}/${nextStats.heavyStaminaCost}/${nextStats.specialStaminaCost}`
                : null,
              Boolean(
                nextStats &&
                  (nextStats.normalStaminaCost !==
                    currentStats.normalStaminaCost ||
                    nextStats.heavyStaminaCost !==
                      currentStats.heavyStaminaCost ||
                    nextStats.specialStaminaCost !==
                      currentStats.specialStaminaCost)
              )
            )}
            {renderDeltaStatRow(
              'Recuperación',
              `${currentStats.recoveryMs} ms`,
              nextStats ? `${nextStats.recoveryMs} ms` : null,
              Boolean(
                nextStats && nextStats.recoveryMs !== currentStats.recoveryMs
              )
            )}
            {renderDeltaStatRow(
              'Poder Especial / Recarga',
              `${Math.round(currentStats.specialPowerMultiplier * 100)}% · ${(currentStats.specialCooldownMs / 1000).toFixed(1)}s`,
              nextStats
                ? `${Math.round(nextStats.specialPowerMultiplier * 100)}% · ${(nextStats.specialCooldownMs / 1000).toFixed(1)}s`
                : null,
              Boolean(
                nextStats &&
                  (nextStats.specialPowerMultiplier !==
                    currentStats.specialPowerMultiplier ||
                    nextStats.specialCooldownMs !==
                      currentStats.specialCooldownMs)
              )
            )}
          </div>

          {/* 3 ATAQUES ÚNICOS Y HITOS DE MAESTRÍA (SELECCIONABLES PARA PREVISUALIZAR ANIMACIÓN) */}
          <div className="rounded-xl border border-amber-500/25 bg-black/35 p-3 space-y-2">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[10px] font-mono-tabular uppercase tracking-wider text-amber-300/85 font-bold">
                Técnicas de Combate y Hitos
              </span>
              <span className="text-[9px] font-mono-tabular text-stone-400">
                Pulsa para probar animación
              </span>
            </div>

            {/* Ataque Normal (Nv.1) */}
            <button
              type="button"
              onClick={() => handleSelectAbilityPreview('NORMAL')}
              data-testid="medieval-technique-card-NORMAL"
              aria-pressed={selectedAbilityKind === 'NORMAL'}
              className={`w-full text-left rounded-lg border p-2 space-y-0.5 transition-all cursor-pointer ${
                selectedAbilityKind === 'NORMAL'
                  ? 'border-amber-400 bg-amber-950/45 shadow-[0_0_12px_rgba(245,158,11,0.22)]'
                  : 'border-amber-500/30 bg-amber-950/20 hover:border-amber-400/70'
              }`}
            >
              <div className="flex items-center justify-between gap-2 text-[11px]">
                <span className="font-bold text-amber-100 flex items-center gap-1">
                  <Swords className="w-3 h-3 text-amber-300" />
                  Normal: {selectedWeapon.moves.NORMAL.name}
                </span>
                <div className="flex items-center gap-1 shrink-0">
                  {selectedAbilityKind === 'NORMAL' && (
                    <span className="text-[9px] font-mono-tabular px-1.5 py-0.5 rounded bg-amber-500/25 border border-amber-300/60 text-amber-100 font-bold inline-flex items-center gap-0.5">
                      <Play className="w-2.5 h-2.5 fill-current" />
                      Viendo
                    </span>
                  )}
                  <span className="text-[9px] font-mono-tabular px-1.5 py-0.5 rounded bg-emerald-950 border border-emerald-400/50 text-emerald-200 font-bold">
                    Nv.1 · Activo
                  </span>
                </div>
              </div>
              <p className="text-[10px] text-stone-300 leading-snug">
                {selectedWeapon.moves.NORMAL.description}
              </p>
            </button>

            {/* Ataque Fuerte (Nv.5) */}
            <button
              type="button"
              onClick={() => handleSelectAbilityPreview('HEAVY')}
              data-testid="medieval-technique-card-HEAVY"
              aria-pressed={selectedAbilityKind === 'HEAVY'}
              className={`w-full text-left rounded-lg border p-2 space-y-0.5 transition-all cursor-pointer ${
                selectedAbilityKind === 'HEAVY'
                  ? 'border-orange-400 bg-orange-950/45 shadow-[0_0_12px_rgba(251,146,60,0.24)]'
                  : currentStats.unlockedHeavyAttack
                    ? 'border-orange-400/45 bg-orange-950/25 hover:border-orange-300'
                    : 'border-stone-700/80 bg-stone-950/60 hover:border-orange-400/50'
              }`}
            >
              <div className="flex items-center justify-between gap-2 text-[11px]">
                <span className="font-bold text-orange-100 flex items-center gap-1">
                  {currentStats.unlockedHeavyAttack ? (
                    <Flame className="w-3 h-3 text-orange-300" />
                  ) : (
                    <Lock className="w-3 h-3 text-stone-400" />
                  )}
                  Fuerte (Q): {selectedWeapon.moves.HEAVY.name}
                </span>
                <div className="flex items-center gap-1 shrink-0">
                  {selectedAbilityKind === 'HEAVY' && (
                    <span className="text-[9px] font-mono-tabular px-1.5 py-0.5 rounded bg-orange-500/25 border border-orange-300/60 text-orange-100 font-bold inline-flex items-center gap-0.5">
                      <Play className="w-2.5 h-2.5 fill-current" />
                      Viendo
                    </span>
                  )}
                  <span
                    className={`text-[9px] font-mono-tabular px-1.5 py-0.5 rounded border font-bold ${
                      currentStats.unlockedHeavyAttack
                        ? 'bg-emerald-950 border-emerald-400/50 text-emerald-200'
                        : 'bg-stone-900 border-stone-600 text-stone-300'
                    }`}
                  >
                    {currentStats.unlockedHeavyAttack
                      ? 'Desbloqueado'
                      : `Bloqueado · Nv.${MEDIEVAL_HEAVY_ATTACK_UNLOCK_LEVEL}`}
                  </span>
                </div>
              </div>
              <p className="text-[10px] text-stone-300 leading-snug">
                {selectedWeapon.moves.HEAVY.description}
              </p>
            </button>

            {/* Habilidad Especial (Nv.12) */}
            <button
              type="button"
              onClick={() => handleSelectAbilityPreview('SPECIAL')}
              data-testid="medieval-technique-card-SPECIAL"
              aria-pressed={selectedAbilityKind === 'SPECIAL'}
              className={`w-full text-left rounded-lg border p-2 space-y-0.5 transition-all cursor-pointer ${
                selectedAbilityKind === 'SPECIAL'
                  ? 'border-sky-400 bg-sky-950/45 shadow-[0_0_12px_rgba(56,189,248,0.26)]'
                  : currentStats.unlockedSpecialSkill
                    ? 'border-sky-400/50 bg-sky-950/25 hover:border-sky-300'
                    : 'border-stone-700/80 bg-stone-950/60 hover:border-sky-400/50'
              }`}
            >
              <div className="flex items-center justify-between gap-2 text-[11px]">
                <span className="font-bold text-sky-100 flex items-center gap-1">
                  {currentStats.unlockedSpecialSkill ? (
                    <Sparkles className="w-3 h-3 text-sky-300" />
                  ) : (
                    <Lock className="w-3 h-3 text-stone-400" />
                  )}
                  Especial (R): {selectedWeapon.moves.SPECIAL.name}
                </span>
                <div className="flex items-center gap-1 shrink-0">
                  {selectedAbilityKind === 'SPECIAL' && (
                    <span className="text-[9px] font-mono-tabular px-1.5 py-0.5 rounded bg-sky-500/25 border border-sky-300/60 text-sky-100 font-bold inline-flex items-center gap-0.5">
                      <Play className="w-2.5 h-2.5 fill-current" />
                      Viendo
                    </span>
                  )}
                  <span
                    className={`text-[9px] font-mono-tabular px-1.5 py-0.5 rounded border font-bold ${
                      currentStats.unlockedSpecialSkill
                        ? 'bg-emerald-950 border-emerald-400/50 text-emerald-200'
                        : 'bg-stone-900 border-stone-600 text-stone-300'
                    }`}
                  >
                    {currentStats.unlockedSpecialSkill
                      ? 'Desbloqueado'
                      : `Bloqueado · Nv.${MEDIEVAL_SPECIAL_SKILL_UNLOCK_LEVEL}`}
                  </span>
                </div>
              </div>
              <p className="text-[10px] text-stone-300 leading-snug">
                {selectedWeapon.moves.SPECIAL.description}
              </p>
            </button>

            {/* Hitos Nv.18 y Nv.25 */}
            <div className="grid grid-cols-2 gap-1.5 pt-0.5 text-[9px] font-mono-tabular">
              <div
                className={`rounded-md border px-2 py-1 flex items-center gap-1 ${
                  currentStats.hasEfficiencyMastery
                    ? 'border-emerald-400/50 bg-emerald-950/40 text-emerald-200'
                    : 'border-stone-700/70 bg-stone-950/50 text-stone-400'
                }`}
              >
                <Zap className="w-3 h-3 shrink-0" />
                <span>Nv.18: -10% Est./Rec.</span>
              </div>
              <div
                className={`rounded-md border px-2 py-1 flex items-center gap-1 ${
                  currentStats.hasSupremeMastery
                    ? 'border-amber-400/65 bg-amber-950/45 text-amber-200'
                    : 'border-stone-700/70 bg-stone-950/50 text-stone-400'
                }`}
              >
                <Sparkles className="w-3 h-3 shrink-0" />
                <span>Nv.25: +12% Esp. + Aura</span>
              </div>
            </div>
          </div>
        </div>

        {/* BOTÓN DE COMPRA / EQUIPAR + FEEDBACK */}
        <div className="space-y-2 pt-2 border-t border-amber-500/20">
          {!accountSnapshot.isAuthenticated && (
            <div className="rounded-lg border border-amber-400/40 bg-amber-950/35 px-3 py-2 text-[11px] text-amber-200 flex items-center gap-1.5">
              <Lock className="w-3.5 h-3.5 shrink-0" />
              <span>
                Inicia sesión para forjar, equipar y subir de nivel tus armas.
              </span>
            </div>
          )}

          {feedback && (
            <div
              className={`px-3 py-2 rounded-lg border text-xs font-mono-tabular ${
                feedback.tone === 'ok'
                  ? 'bg-emerald-950/75 border-emerald-400/60 text-emerald-200'
                  : 'bg-rose-950/75 border-rose-400/60 text-rose-200'
              }`}
              data-testid="medieval-shop-feedback"
            >
              {feedback.text}
            </div>
          )}

          <SciFiButton
            size="md"
            tone={selectedEquipped ? 'mint' : selectedOwned ? 'mint' : 'amber'}
            disabled={
              busyAction !== null ||
              selectedEquipped ||
              !accountSnapshot.isAuthenticated ||
              (!selectedOwned && goldCoinsBalance < selectedWeapon.priceGold)
            }
            onClick={() => void handleBuyOrEquip(selectedWeapon)}
            className="w-full"
            data-testid="medieval-shop-action-btn"
          >
            {busyAction === `equip:${selectedWeapon.id}` ? (
              <span>Procesando...</span>
            ) : selectedEquipped ? (
              <>
                <Check className="w-4 h-4" />
                <span>EQUIPADA EN TU GLADIADOR</span>
              </>
            ) : selectedOwned ? (
              <>
                <Shield className="w-4 h-4" />
                <span>EQUIPAR ARMA</span>
              </>
            ) : (
              <>
                <Coins className="w-4 h-4 text-yellow-300" />
                <span>
                  FORJAR ·{' '}
                  {selectedWeapon.priceGold.toLocaleString('es-ES')} MONEDAS DE ORO
                </span>
              </>
            )}
          </SciFiButton>
        </div>
      </aside>

      {/* PANEL DERECHO: CATÁLOGO DE LAS ARMAS CON NIVEL, XP, DESBLOQUEOS Y ESTADO DE MEJORA */}
      <div className="lg:col-span-7 p-3 sm:p-4 lg:overflow-y-auto lg:touch-scroll-y scifi-scroll bg-[#0c0805]/60">
        <div className="mb-3 rounded-xl border border-amber-500/30 bg-amber-950/20 px-3 py-2 text-[11px] text-amber-100/90 flex items-center gap-2">
          <Coins className="w-4 h-4 text-yellow-300 shrink-0" />
          <span>
            Cada arma tiene su propia <strong>Maestría (Nv. 1 a 25)</strong>.
            Gana XP combatiendo con ella y usa <strong>Monedas de Oro</strong>{' '}
            (obtenidas en victorias y logros de Arena Medieval) para forjar armas
            o subirlas de nivel y desbloquear su{' '}
            <strong>Ataque Fuerte (Nv.5)</strong> y{' '}
            <strong>Especial (Nv.12)</strong>.
          </span>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
          {MEDIEVAL_WEAPONS_CATALOG.map((weapon) => {
            const owned = weapon.isStarterFree || ownedSet.has(weapon.id);
            const equipped = gladiator.equippedWeaponId === weapon.id;
            const isSelected = selectedWeapon.id === weapon.id;
            const affordable = goldCoinsBalance >= weapon.priceGold;
            const mastery = getWeaponMasteryEntry(gladiator, weapon.id);
            const reqXp = calculateWeaponXpForNextLevel(mastery.level);
            const readyToUpgrade = owned && canWeaponUpgradeNow(mastery);
            const statsAtLvl = computeWeaponStatsAtLevel(
              weapon.id,
              mastery.level
            );
            const cardXpPct =
              mastery.level >= MEDIEVAL_WEAPON_MAX_LEVEL
                ? 100
                : Math.min(
                    100,
                    Math.round((mastery.xp / Math.max(1, reqXp)) * 100)
                  );

            return (
              <button
                key={weapon.id}
                type="button"
                onClick={() => {
                  setSelectedWeaponId(weapon.id);
                  setSelectedAbilityKind('NORMAL');
                  setPreviewPlayTrigger((n) => n + 1);
                  setConfirmingUpgradeWeaponId(null);
                  setFeedback(null);
                }}
                data-testid={`medieval-shop-item-${weapon.id}`}
                className={`text-left rounded-xl p-3 border transition-all cursor-pointer flex flex-col gap-2 ${
                  isSelected
                    ? 'border-amber-400 bg-amber-950/40 shadow-[0_0_20px_rgba(245,158,11,0.22)]'
                    : readyToUpgrade
                      ? 'border-sky-400/75 bg-sky-950/25 hover:border-sky-300'
                      : 'border-amber-500/25 bg-[#140e08]/90 hover:border-amber-400/60'
                }`}
              >
                <div className="flex items-center gap-3">
                  <div className="relative w-14 h-14 rounded-xl bg-black/55 border border-amber-500/30 flex items-center justify-center shrink-0">
                    <img
                      src={resolvePublicAssetUrl(weapon.assetPath)}
                      alt={weapon.name}
                      draggable={false}
                      className="w-11 h-11 object-contain"
                    />
                    <span className="absolute -bottom-1 -right-1 px-1.5 py-0.2 rounded bg-sky-950 border border-sky-400/70 text-[9px] font-mono-tabular font-black text-sky-200">
                      Nv.{mastery.level}
                    </span>
                  </div>

                  <div className="min-w-0 flex-1 space-y-0.5">
                    <div className="flex items-center justify-between gap-1.5">
                      <span className="text-sm font-extrabold text-amber-50 truncate">
                        {weapon.name}
                      </span>
                      <span
                        className={`px-1.5 py-0.5 rounded border text-[9px] font-mono-tabular font-bold shrink-0 ${MEDIEVAL_RARITY_STYLES[weapon.rarity]}`}
                      >
                        {weapon.rarity}
                      </span>
                    </div>

                    <div className="flex flex-wrap items-center gap-x-2 text-[10px] font-mono-tabular text-stone-300">
                      <span>DMG {statsAtLvl.damage}</span>
                      <span>·</span>
                      <span>ALC {statsAtLvl.reachPx}px</span>
                      <span>·</span>
                      <span>{statsAtLvl.attacksPerSecond.toFixed(1)}/s</span>
                    </div>

                    <div className="flex items-center gap-1 pt-0.5">
                      <span
                        className={`px-1.5 py-0.2 rounded text-[9px] font-mono-tabular border ${
                          statsAtLvl.unlockedHeavyAttack
                            ? 'border-orange-400/60 bg-orange-950/60 text-orange-200'
                            : 'border-stone-700 bg-stone-950 text-stone-500'
                        }`}
                      >
                        Fuerte Nv.5
                      </span>
                      <span
                        className={`px-1.5 py-0.2 rounded text-[9px] font-mono-tabular border ${
                          statsAtLvl.unlockedSpecialSkill
                            ? 'border-sky-400/60 bg-sky-950/60 text-sky-200'
                            : 'border-stone-700 bg-stone-950 text-stone-500'
                        }`}
                      >
                        Esp. Nv.12
                      </span>
                    </div>
                  </div>
                </div>

                {/* Barra compacta de XP del arma */}
                <div className="space-y-1">
                  <div className="flex items-center justify-between text-[10px] font-mono-tabular">
                    <span className="text-stone-400">
                      {mastery.level >= MEDIEVAL_WEAPON_MAX_LEVEL
                        ? 'Maestría Completa'
                        : `XP ${mastery.xp}/${reqXp}`}
                    </span>
                    {readyToUpgrade ? (
                      <span className="text-sky-300 font-extrabold">
                        ¡LISTA PARA SUBIR!
                      </span>
                    ) : equipped ? (
                      <span className="text-emerald-300 font-bold">
                        EQUIPADA
                      </span>
                    ) : owned ? (
                      <span className="text-amber-200/90 font-semibold">
                        EN ARSENAL
                      </span>
                    ) : (
                      <span
                        className={`inline-flex items-center gap-1 font-extrabold ${
                          affordable ? 'text-yellow-300' : 'text-rose-300'
                        }`}
                      >
                        <Coins className="w-3 h-3 shrink-0" />
                        {weapon.priceGold.toLocaleString('es-ES')} Oro
                      </span>
                    )}
                  </div>
                  <div className="h-1.5 w-full rounded-full bg-stone-950 border border-stone-800 overflow-hidden">
                    <div
                      className={`h-full ${
                        readyToUpgrade
                          ? 'bg-gradient-to-r from-sky-400 to-amber-300'
                          : 'bg-sky-500/80'
                      }`}
                      style={{ width: `${Math.max(4, cardXpPct)}%` }}
                    />
                  </div>
                </div>
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
};
