import React, { useMemo, useState } from 'react';
import { Check, Lock, Shield, Sparkles, Swords } from 'lucide-react';
import {
  computeGladiatorDerivedStats,
  createInitialGladiatorProfile,
  DEFAULT_MEDIEVAL_WEAPON_ID,
  getMedievalWeaponSpec,
  MEDIEVAL_WEAPONS_CATALOG,
  type MedievalWeaponId,
  type MedievalWeaponSpec,
} from '../../shared/config/MedievalArenaConfig';
import { resolvePublicAssetUrl } from '../game/config/UiAssetsConfig';
import {
  accountClient,
  type AccountClientSnapshot,
} from '../network/AccountClient';
import { GladiatorPreviewCard } from './GladiatorPreviewCard';
import { GreenBadgeIcon, SciFiButton } from './SciFiUiKit';

export interface MedievalWeaponShopPanelProps {
  readonly accountSnapshot: AccountClientSnapshot;
  readonly estelasBalance: number;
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

function renderStatBar(
  label: string,
  valueText: string,
  percent: number,
  barClass: string
) {
  return (
    <div className="space-y-0.5">
      <div className="flex justify-between text-[10px] font-mono-tabular">
        <span className="text-stone-400 uppercase">{label}</span>
        <span className="text-amber-100 font-bold">{valueText}</span>
      </div>
      <div className="h-1.5 w-full rounded-full bg-stone-950 border border-stone-800 overflow-hidden">
        <div
          className={`h-full ${barClass} transition-all duration-200`}
          style={{ width: `${Math.max(8, Math.min(100, percent))}%` }}
        />
      </div>
    </div>
  );
}

export const MedievalWeaponShopPanel: React.FC<MedievalWeaponShopPanelProps> = ({
  accountSnapshot,
  estelasBalance,
}) => {
  const gladiator = useMemo(() => {
    if (accountSnapshot.isAuthenticated && accountSnapshot.progress?.gladiator) {
      return accountSnapshot.progress.gladiator;
    }
    return createInitialGladiatorProfile(
      accountSnapshot.account?.username ?? 'Gladiador'
    );
  }, [accountSnapshot.isAuthenticated, accountSnapshot.progress, accountSnapshot.account]);

  const [selectedWeaponId, setSelectedWeaponId] = useState<MedievalWeaponId>(
    gladiator.equippedWeaponId ?? DEFAULT_MEDIEVAL_WEAPON_ID
  );
  const [busyWeaponId, setBusyWeaponId] = useState<MedievalWeaponId | null>(null);
  const [feedback, setFeedback] = useState<{
    readonly tone: 'ok' | 'error';
    readonly text: string;
  } | null>(null);

  const selectedWeapon = getMedievalWeaponSpec(selectedWeaponId);
  const ownedSet = useMemo(
    () => new Set<MedievalWeaponId>(gladiator.ownedWeaponIds),
    [gladiator.ownedWeaponIds]
  );

  const selectedOwned =
    selectedWeapon.isStarterFree || ownedSet.has(selectedWeapon.id);
  const selectedEquipped = gladiator.equippedWeaponId === selectedWeapon.id;

  const selectedDerived = useMemo(
    () => computeGladiatorDerivedStats(gladiator.attributes, selectedWeapon.id),
    [gladiator.attributes, selectedWeapon.id]
  );

  const handleAction = async (weapon: MedievalWeaponSpec) => {
    if (busyWeaponId) return;
    setFeedback(null);

    if (!accountSnapshot.isAuthenticated) {
      setFeedback({
        tone: 'error',
        text: 'Inicia sesión para comprar y equipar armas medievales con tus Estelas.',
      });
      return;
    }

    const isOwned = weapon.isStarterFree || ownedSet.has(weapon.id);
    setBusyWeaponId(weapon.id);
    try {
      const res = isOwned
        ? await accountClient.equipMedievalWeapon(weapon.id)
        : await accountClient.purchaseMedievalWeapon(weapon.id);
      setFeedback({
        tone: res.ok ? 'ok' : 'error',
        text: res.message,
      });
    } finally {
      setBusyWeaponId(null);
    }
  };

  return (
    <div
      className="flex flex-col lg:flex-1 lg:min-h-0 lg:grid lg:grid-cols-12"
      data-testid="medieval-weapon-shop-panel"
    >
      {/* Panel izquierdo: vista previa del gladiador con el arma seleccionada */}
      <aside className="lg:col-span-4 p-3 sm:p-5 border-b lg:border-b-0 lg:border-r border-amber-500/25 bg-[#150e08]/95 flex flex-col justify-between gap-3 shrink-0 lg:overflow-y-auto scifi-scroll">
        <div className="space-y-3">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] font-mono-tabular uppercase tracking-wider text-amber-300/85 font-bold flex items-center gap-1.5">
              <Swords className="w-3.5 h-3.5" />
              <span>Forja del Coliseo</span>
            </span>
            <span
              className={`px-2 py-0.5 rounded border text-[10px] font-mono-tabular font-bold uppercase ${MEDIEVAL_RARITY_STYLES[selectedWeapon.rarity]}`}
            >
              {selectedWeapon.rarity}
            </span>
          </div>

          <div className="flex flex-col items-center justify-center rounded-xl border border-amber-500/35 bg-[#0e0905]/90 p-3.5 gap-2">
            <GladiatorPreviewCard
              colorId={gladiator.colorId}
              weaponId={selectedWeapon.id}
              size="lg"
            />
            <span className="text-[11px] font-mono-tabular text-amber-300/90 font-bold">
              {selectedWeapon.traitLabel}
            </span>
          </div>

          <div className="space-y-1">
            <h3 className="text-base font-extrabold text-amber-50">
              {selectedWeapon.name}
            </h3>
            <p className="text-[11px] font-semibold text-amber-300/80">
              {selectedWeapon.subtitle}
            </p>
            <p className="text-xs text-stone-300/85 leading-relaxed">
              {selectedWeapon.description}
            </p>
          </div>

          {/* Comparativa de estadísticas (incluyendo atributos del jugador) */}
          <div className="rounded-xl border border-amber-500/25 bg-black/35 p-3 space-y-2">
            {renderStatBar(
              'Daño por golpe',
              `${selectedDerived.damagePerHit} (base ${selectedWeapon.baseDamage})`,
              (selectedWeapon.baseDamage / 46) * 100,
              'bg-gradient-to-r from-rose-600 to-rose-400'
            )}
            {renderStatBar(
              'Alcance',
              `${selectedWeapon.reachPx} px · Arco ${selectedWeapon.arcDeg}°`,
              (selectedWeapon.reachPx / 128) * 100,
              'bg-gradient-to-r from-amber-600 to-amber-300'
            )}
            {renderStatBar(
              'Velocidad de ataque',
              `${selectedDerived.attacksPerSecond.toFixed(2)} golpes/s (${selectedDerived.attackCooldownMs}ms)`,
              ((1050 - selectedWeapon.baseCooldownMs) / 680) * 100,
              'bg-gradient-to-r from-cyan-600 to-cyan-300'
            )}
            {renderStatBar(
              'Presión al escudo',
              `${selectedWeapon.guardDamage} guardia`,
              (selectedWeapon.guardDamage / 46) * 100,
              'bg-gradient-to-r from-violet-600 to-violet-400'
            )}
          </div>
        </div>

        <div className="space-y-2.5 pt-2 border-t border-amber-500/20">
          {!accountSnapshot.isAuthenticated && (
            <div className="rounded-lg border border-amber-400/40 bg-amber-950/35 px-3 py-2 text-[11px] text-amber-200 flex items-center gap-1.5">
              <Lock className="w-3.5 h-3.5 shrink-0" />
              <span>Inicia sesión para comprar y equipar armas medievales.</span>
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
              busyWeaponId !== null ||
              selectedEquipped ||
              !accountSnapshot.isAuthenticated ||
              (!selectedOwned && estelasBalance < selectedWeapon.priceEstelas)
            }
            onClick={() => void handleAction(selectedWeapon)}
            className="w-full"
            data-testid="medieval-shop-action-btn"
          >
            {busyWeaponId === selectedWeapon.id ? (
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
                <GreenBadgeIcon name="STAR" tone="amber" size={16} />
                <span>
                  FORJAR · {selectedWeapon.priceEstelas.toLocaleString('es-ES')} ESTELAS
                </span>
              </>
            )}
          </SciFiButton>
        </div>
      </aside>

      {/* Catálogo de las 7 armas medievales */}
      <div className="lg:col-span-8 p-3 sm:p-5 lg:overflow-y-auto lg:touch-scroll-y scifi-scroll bg-[#0c0805]/60">
        <div className="mb-3 rounded-xl border border-amber-500/30 bg-amber-950/20 px-3.5 py-2 text-[11px] text-amber-100/90 flex items-center gap-2">
          <Sparkles className="w-4 h-4 text-amber-300 shrink-0" />
          <span>
            Arsenal exclusivo de <strong>Arena Medieval</strong>. Todas las armas están equilibradas por estilo de combate (sin pay-to-win): tu Lanza Básica inicial es competitiva desde el primer duelo.
          </span>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 sm:gap-3">
          {MEDIEVAL_WEAPONS_CATALOG.map((weapon) => {
            const owned = weapon.isStarterFree || ownedSet.has(weapon.id);
            const equipped = gladiator.equippedWeaponId === weapon.id;
            const isSelected = selectedWeapon.id === weapon.id;
            const affordable = estelasBalance >= weapon.priceEstelas;

            return (
              <button
                key={weapon.id}
                type="button"
                onClick={() => {
                  setSelectedWeaponId(weapon.id);
                  setFeedback(null);
                }}
                data-testid={`medieval-shop-item-${weapon.id}`}
                className={`text-left rounded-xl p-3.5 border transition-all cursor-pointer flex items-center gap-3.5 ${
                  isSelected
                    ? 'border-amber-400 bg-amber-950/40 shadow-[0_0_20px_rgba(245,158,11,0.22)]'
                    : 'border-amber-500/25 bg-[#140e08]/90 hover:border-amber-400/60'
                }`}
              >
                <div className="w-16 h-16 rounded-xl bg-black/55 border border-amber-500/30 flex items-center justify-center shrink-0">
                  <img
                    src={resolvePublicAssetUrl(weapon.assetPath)}
                    alt={weapon.name}
                    draggable={false}
                    className="w-12 h-12 object-contain"
                  />
                </div>

                <div className="min-w-0 flex-1 space-y-1">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-sm font-extrabold text-amber-50 truncate">
                      {weapon.name}
                    </span>
                    <span
                      className={`px-1.5 py-0.5 rounded border text-[9px] font-mono-tabular font-bold shrink-0 ${MEDIEVAL_RARITY_STYLES[weapon.rarity]}`}
                    >
                      {weapon.rarity}
                    </span>
                  </div>

                  <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[10px] font-mono-tabular text-stone-300">
                    <span>DMG {weapon.baseDamage}</span>
                    <span>·</span>
                    <span>ALC {weapon.reachPx}px</span>
                    <span>·</span>
                    <span>{(1000 / weapon.baseCooldownMs).toFixed(1)}/s</span>
                  </div>

                  <p className="text-[11px] text-stone-400 line-clamp-1">
                    {weapon.traitLabel}
                  </p>

                  <div className="flex items-center justify-between pt-1">
                    {equipped ? (
                      <span className="text-[11px] font-mono-tabular font-bold text-emerald-300">
                        EQUIPADA
                      </span>
                    ) : owned ? (
                      <span className="text-[11px] font-mono-tabular font-semibold text-amber-200">
                        {weapon.isStarterFree ? 'INICIAL GRATUITA' : 'EN TU ARSENAL'}
                      </span>
                    ) : (
                      <span
                        className={`text-xs font-mono-tabular font-extrabold ${
                          affordable ? 'text-amber-300' : 'text-rose-300'
                        }`}
                      >
                        {weapon.priceEstelas.toLocaleString('es-ES')} Estelas
                      </span>
                    )}

                    <span className="text-[10px] font-mono-tabular text-amber-400/80">
                      Arena Medieval
                    </span>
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
