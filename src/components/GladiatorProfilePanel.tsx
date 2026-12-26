import React, { useEffect, useMemo, useState } from 'react';
import {
  Check,
  Coins,
  Heart,
  Lock,
  Plus,
  Shield,
  ShoppingBag,
  Sparkles,
  Swords,
  Zap,
} from 'lucide-react';
import {
  calculateGladiatorXpForNextLevel,
  calculateWeaponXpForNextLevel,
  canWeaponUpgradeNow,
  computeGladiatorDerivedStats,
  createInitialGladiatorProfile,
  GLADIATOR_COLORS,
  getMedievalWeaponSpec,
  getWeaponMasteryEntry,
  MEDIEVAL_ATTRIBUTE_ORDER,
  MEDIEVAL_ATTRIBUTE_SPECS,
  MEDIEVAL_GLADIATOR_MAX_LEVEL,
  MEDIEVAL_MAX_POINTS_PER_ATTRIBUTE,
  MEDIEVAL_WEAPON_MAX_LEVEL,
  MEDIEVAL_WEAPONS_CATALOG,
  type GladiatorColorId,
  type MedievalAttributeKey,
} from '../../shared/config/MedievalArenaConfig';
import { resolvePublicAssetUrl } from '../game/config/UiAssetsConfig';
import {
  accountClient,
  type AccountClientSnapshot,
} from '../network/AccountClient';
import { GladiatorPreviewCard } from './GladiatorPreviewCard';
import { SciFiButton, SciFiGlassTile } from './SciFiUiKit';

export interface GladiatorProfilePanelProps {
  readonly accountSnapshot: AccountClientSnapshot;
  readonly onOpenMedievalShop?: () => void;
  readonly onOpenAccountModal?: () => void;
}

const ATTR_ICONS: Readonly<Record<MedievalAttributeKey, React.ReactNode>> = {
  vitality: <Heart className="w-4 h-4 text-emerald-400" />,
  attack: <Swords className="w-4 h-4 text-rose-400" />,
  defense: <Shield className="w-4 h-4 text-sky-400" />,
  attackSpeed: <Zap className="w-4 h-4 text-amber-400" />,
};

export const GladiatorProfilePanel: React.FC<GladiatorProfilePanelProps> = ({
  accountSnapshot,
  onOpenMedievalShop,
  onOpenAccountModal,
}) => {
  const gladiator = useMemo(() => {
    if (accountSnapshot.isAuthenticated && accountSnapshot.progress?.gladiator) {
      return accountSnapshot.progress.gladiator;
    }
    return createInitialGladiatorProfile(
      accountSnapshot.account?.username ?? 'Gladiador'
    );
  }, [accountSnapshot.isAuthenticated, accountSnapshot.progress, accountSnapshot.account]);

  const [nameInput, setNameInput] = useState<string>(gladiator.name);
  const [selectedColor, setSelectedColor] = useState<GladiatorColorId>(
    gladiator.colorId
  );
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{
    readonly tone: 'ok' | 'error';
    readonly text: string;
  } | null>(null);

  useEffect(() => {
    setNameInput(gladiator.name);
    setSelectedColor(gladiator.colorId);
  }, [gladiator.name, gladiator.colorId]);

  const weapon = getMedievalWeaponSpec(gladiator.equippedWeaponId);
  const weaponMastery = getWeaponMasteryEntry(
    gladiator,
    gladiator.equippedWeaponId
  );
  const weaponXpReq = calculateWeaponXpForNextLevel(weaponMastery.level);
  const weaponReadyUpgrade = canWeaponUpgradeNow(weaponMastery);
  const weaponXpPct =
    weaponMastery.level >= MEDIEVAL_WEAPON_MAX_LEVEL
      ? 100
      : Math.min(
          100,
          Math.round((weaponMastery.xp / Math.max(1, weaponXpReq)) * 100)
        );

  const derived = useMemo(
    () =>
      computeGladiatorDerivedStats(
        gladiator.attributes,
        gladiator.equippedWeaponId,
        weaponMastery.level
      ),
    [gladiator.attributes, gladiator.equippedWeaponId, weaponMastery.level]
  );

  const xpRequired = calculateGladiatorXpForNextLevel(gladiator.level);
  const isMaxLevel = gladiator.level >= MEDIEVAL_GLADIATOR_MAX_LEVEL;
  const xpPct = isMaxLevel
    ? 100
    : Math.min(100, Math.round((gladiator.xp / Math.max(1, xpRequired)) * 100));

  const hasUnsavedAppearance =
    nameInput.trim() !== gladiator.name || selectedColor !== gladiator.colorId;

  const handleSaveCustomization = async () => {
    if (!accountSnapshot.isAuthenticated || busyAction) return;
    setFeedback(null);
    setBusyAction('customize');
    try {
      const res = await accountClient.customizeGladiator({
        name: nameInput.trim(),
        colorId: selectedColor,
      });
      setFeedback({
        tone: res.ok ? 'ok' : 'error',
        text: res.message,
      });
    } finally {
      setBusyAction(null);
    }
  };

  const handleAllocatePoint = async (attribute: MedievalAttributeKey) => {
    if (!accountSnapshot.isAuthenticated || busyAction) return;
    if (gladiator.availableAttributePoints <= 0) return;
    if (gladiator.attributes[attribute] >= MEDIEVAL_MAX_POINTS_PER_ATTRIBUTE) {
      return;
    }
    setFeedback(null);
    setBusyAction(`alloc:${attribute}`);
    try {
      const res = await accountClient.allocateGladiatorAttribute(attribute);
      setFeedback({
        tone: res.ok ? 'ok' : 'error',
        text: res.message,
      });
    } finally {
      setBusyAction(null);
    }
  };

  return (
    <div
      className="space-y-4 sm:space-y-5"
      data-testid="profile-gladiator-panel"
    >
      {/* Aviso si es invitado */}
      {!accountSnapshot.isAuthenticated && (
        <div className="rounded-xl border border-amber-400/55 bg-amber-950/35 px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs text-amber-100">
          <div className="flex items-center gap-2 min-w-0">
            <Lock className="w-4 h-4 text-amber-300 shrink-0" />
            <span>
              Inicia sesión para guardar tu Gladiador personal, subir de nivel,
              asignar puntos de atributo y conservar tus armas medievales.
            </span>
          </div>
          {onOpenAccountModal && (
            <SciFiButton size="sm" tone="amber" onClick={onOpenAccountModal}>
              <span>Iniciar Sesión</span>
            </SciFiButton>
          )}
        </div>
      )}

      {feedback && (
        <div
          className={`px-3.5 py-2 rounded-lg border text-xs font-mono-tabular ${
            feedback.tone === 'ok'
              ? 'bg-emerald-950/75 border-emerald-400/60 text-emerald-200'
              : 'bg-rose-950/75 border-rose-400/60 text-rose-200'
          }`}
          data-testid="gladiator-feedback-banner"
        >
          {feedback.text}
        </div>
      )}

      {/* Cabecera: Gladiador personal + Identidad + Nivel/XP + Arma equipada */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-3.5 sm:gap-4">
        {/* Identidad y vista previa del gladiador */}
        <SciFiGlassTile
          selected
          className="lg:col-span-7 border border-amber-500/45 bg-[#191109]/85 p-3.5 sm:p-4 flex flex-col sm:flex-row items-center sm:items-start gap-4"
        >
          <div className="flex flex-col items-center gap-2 shrink-0">
            <GladiatorPreviewCard
              colorId={selectedColor}
              weaponId={gladiator.equippedWeaponId}
              size="lg"
            />
            <span className="px-2.5 py-0.5 rounded-md bg-amber-950/90 border border-amber-400/50 text-[11px] font-mono-tabular font-extrabold text-amber-200">
              NIVEL {gladiator.level} / {MEDIEVAL_GLADIATOR_MAX_LEVEL}
            </span>
            <span
              className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-md bg-yellow-950/80 border border-yellow-400/55 text-[11px] font-mono-tabular font-extrabold text-yellow-200"
              data-testid="gladiator-gold-balance"
            >
              <Coins className="w-3.5 h-3.5 text-yellow-300 shrink-0" />
              {(accountSnapshot.progress?.resources?.goldCoins ?? 0).toLocaleString('es-ES')} Oro
            </span>
          </div>

          <div className="w-full min-w-0 flex-1 space-y-3">
            {/* Nombre editable + color */}
            <div className="space-y-2">
              <div className="flex items-center justify-between gap-2">
                <label
                  htmlFor="gladiator-name-input"
                  className="text-[10px] font-mono-tabular uppercase tracking-wider text-amber-300/85 font-bold"
                >
                  Nombre de tu Gladiador
                </label>
                <span className="text-[10px] font-mono-tabular text-stone-400">
                  Arena Medieval
                </span>
              </div>

              <div className="flex items-center gap-2">
                <input
                  id="gladiator-name-input"
                  type="text"
                  maxLength={18}
                  value={nameInput}
                  disabled={!accountSnapshot.isAuthenticated || busyAction !== null}
                  onChange={(e) => setNameInput(e.target.value)}
                  placeholder="Nombre del Gladiador"
                  data-testid="gladiator-name-input"
                  className="flex-1 min-w-0 rounded-lg border border-amber-500/40 bg-[#0d0804]/90 px-3 py-1.5 text-sm font-bold text-amber-50 focus:outline-none focus:border-amber-400 disabled:opacity-60"
                />
                <SciFiButton
                  size="sm"
                  tone="amber"
                  disabled={
                    !accountSnapshot.isAuthenticated ||
                    busyAction !== null ||
                    !hasUnsavedAppearance ||
                    nameInput.trim().length < 2
                  }
                  onClick={() => void handleSaveCustomization()}
                  data-testid="gladiator-save-customize-btn"
                >
                  <Check className="w-3.5 h-3.5" />
                  <span>{busyAction === 'customize' ? '...' : 'Guardar'}</span>
                </SciFiButton>
              </div>

              {/* Selector de facción / color */}
              <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                {GLADIATOR_COLORS.map((color) => {
                  const active = selectedColor === color.id;
                  return (
                    <button
                      key={color.id}
                      type="button"
                      disabled={!accountSnapshot.isAuthenticated || busyAction !== null}
                      onClick={() => setSelectedColor(color.id)}
                      data-testid={`gladiator-color-${color.id}`}
                      className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border text-[11px] font-semibold transition-all cursor-pointer disabled:opacity-55 ${
                        active
                          ? 'border-amber-300 bg-amber-950/70 text-amber-100 shadow-[0_0_12px_rgba(251,191,36,0.25)]'
                          : 'border-stone-700/80 bg-[#0e0905]/80 text-stone-300 hover:border-amber-500/50'
                      }`}
                    >
                      <span
                        className="w-2.5 h-2.5 rounded-full border border-white/40"
                        style={{ backgroundColor: color.hex }}
                      />
                      <span>{color.label}</span>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Barra de Experiencia del Gladiador */}
            <div className="space-y-1 pt-1 border-t border-amber-500/20">
              <div className="flex items-center justify-between text-[11px] font-mono-tabular">
                <span className="font-bold text-amber-200">
                  {isMaxLevel
                    ? 'NIVEL MÁXIMO ALCANZADO'
                    : `XP: ${gladiator.xp} / ${xpRequired}`}
                </span>
                <span className="text-stone-400">
                  +1 pto. de atributo por nivel
                </span>
              </div>
              <div className="h-2 w-full rounded-full bg-stone-950 border border-amber-500/35 overflow-hidden">
                <div
                  className="h-full bg-gradient-to-r from-amber-600 via-amber-400 to-yellow-300 transition-all duration-300"
                  style={{ width: `${Math.max(4, xpPct)}%` }}
                />
              </div>
            </div>
          </div>
        </SciFiGlassTile>

        {/* Arma medieval equipada + estadísticas rápidas */}
        <SciFiGlassTile className="lg:col-span-5 border border-amber-500/35 bg-[#16100a]/90 p-3.5 sm:p-4 flex flex-col justify-between gap-3">
          <div className="space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[10px] font-mono-tabular uppercase tracking-wider text-amber-300/85 font-bold">
                Arma Equipada · Maestría Nv.{weaponMastery.level}/
                {MEDIEVAL_WEAPON_MAX_LEVEL}
              </span>
              <span
                className="px-2 py-0.5 rounded border text-[10px] font-mono-tabular font-bold"
                style={{
                  borderColor: `${weapon.accentHex}88`,
                  color: weapon.accentHex,
                  backgroundColor: 'rgba(12, 8, 5, 0.85)',
                }}
              >
                {weapon.rarity}
              </span>
            </div>

            <div className="flex items-center gap-3">
              <div className="w-14 h-14 rounded-xl border border-amber-500/40 bg-black/50 flex items-center justify-center shrink-0">
                <img
                  src={resolvePublicAssetUrl(weapon.assetPath)}
                  alt={weapon.name}
                  className="w-11 h-11 object-contain"
                />
              </div>
              <div className="min-w-0 flex-1">
                <h4 className="text-sm sm:text-base font-extrabold text-amber-100 truncate">
                  {weapon.name}
                </h4>
                <p className="text-[11px] font-mono-tabular text-amber-300/80">
                  {weapon.traitLabel}
                </p>
                <div className="mt-1 space-y-0.5">
                  <div className="flex justify-between text-[10px] font-mono-tabular">
                    <span className="text-sky-200 font-bold">
                      {weaponMastery.level >= MEDIEVAL_WEAPON_MAX_LEVEL
                        ? 'Maestría Máxima'
                        : `XP Arma: ${weaponMastery.xp}/${weaponXpReq}`}
                    </span>
                    {weaponReadyUpgrade && (
                      <span className="text-emerald-300 font-extrabold">
                        ¡Mejora lista!
                      </span>
                    )}
                  </div>
                  <div className="h-1.5 w-full rounded-full bg-stone-950 border border-stone-700 overflow-hidden">
                    <div
                      className={`h-full ${
                        weaponReadyUpgrade
                          ? 'bg-gradient-to-r from-sky-400 to-amber-300'
                          : 'bg-sky-500'
                      }`}
                      style={{ width: `${Math.max(4, weaponXpPct)}%` }}
                    />
                  </div>
                </div>
              </div>
            </div>

            <div className="grid grid-cols-3 gap-1.5 text-center font-mono-tabular pt-1">
              <div className="rounded-lg bg-black/40 border border-stone-700/60 px-2 py-1.5">
                <div className="text-[9px] uppercase text-stone-400">Daño</div>
                <div className="text-xs font-extrabold text-rose-300">
                  {derived.damagePerHit}
                </div>
              </div>
              <div className="rounded-lg bg-black/40 border border-stone-700/60 px-2 py-1.5">
                <div className="text-[9px] uppercase text-stone-400">Alcance</div>
                <div className="text-xs font-extrabold text-amber-200">
                  {derived.reachPx}px
                </div>
              </div>
              <div className="rounded-lg bg-black/40 border border-stone-700/60 px-2 py-1.5">
                <div className="text-[9px] uppercase text-stone-400">Cadencia</div>
                <div className="text-xs font-extrabold text-cyan-200">
                  {derived.attacksPerSecond.toFixed(2)}/s
                </div>
              </div>
            </div>
          </div>

          {onOpenMedievalShop && (
            <SciFiButton
              size="sm"
              tone="amber"
              onClick={onOpenMedievalShop}
              className="w-full"
              data-testid="profile-open-medieval-shop-btn"
            >
              <ShoppingBag className="w-3.5 h-3.5" />
              <span>
                {weaponReadyUpgrade
                  ? 'Mejorar Arma en Forja Medieval'
                  : `Forja y Tienda Medieval (${gladiator.ownedWeaponIds.length}/${MEDIEVAL_WEAPONS_CATALOG.length} armas)`}
              </span>
            </SciFiButton>
          )}
        </SciFiGlassTile>
      </div>

      {/* Estadísticas derivadas y balance del combate */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2 font-mono-tabular">
        {[
          { label: 'Vida Máx.', value: `${derived.maxHp} HP`, tone: 'text-emerald-300' },
          {
            label: 'Defensa Pasiva',
            value: `${Math.round(derived.defenseReduction * 100)}%`,
            tone: 'text-sky-300',
          },
          {
            label: 'Enfriamiento',
            value: `${derived.attackCooldownMs} ms`,
            tone: 'text-amber-300',
          },
          {
            label: 'Victorias',
            value: String(gladiator.wins),
            tone: 'text-amber-200',
          },
          {
            label: 'Bajas / Caídas',
            value: `${gladiator.kills} / ${gladiator.deaths}`,
            tone: 'text-rose-200',
          },
          {
            label: 'Duelos Jugados',
            value: String(gladiator.matchesPlayed),
            tone: 'text-stone-200',
          },
        ].map((item) => (
          <SciFiGlassTile
            key={item.label}
            className="border border-amber-500/25 bg-[#130d08]/80 px-3 py-2"
          >
            <span className="block text-[9px] uppercase text-stone-400 truncate">
              {item.label}
            </span>
            <span className={`text-sm sm:text-base font-extrabold ${item.tone}`}>
              {item.value}
            </span>
          </SciFiGlassTile>
        ))}
      </div>

      {/* Distribución de Puntos de Atributo */}
      <section
        className="rounded-xl border border-amber-500/35 bg-[#150e08]/90 p-3.5 sm:p-4 space-y-3"
        aria-label="Atributos del Gladiador"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-extrabold uppercase tracking-wider text-amber-100 flex items-center gap-1.5">
              <Sparkles className="w-4 h-4 text-amber-400" />
              <span>ATRIBUTOS DEL GLADIADOR</span>
            </h3>
            <p className="text-[11px] text-stone-300/80">
              Mejoras equilibradas con tope máximo de {MEDIEVAL_MAX_POINTS_PER_ATTRIBUTE}{' '}
              puntos por atributo. Validadas por el servidor.
            </p>
          </div>

          <div
            className={`px-3 py-1.5 rounded-lg border font-mono-tabular text-xs font-extrabold ${
              gladiator.availableAttributePoints > 0
                ? 'border-amber-400 bg-amber-950/80 text-amber-200 shadow-[0_0_16px_rgba(251,191,36,0.25)]'
                : 'border-stone-700 bg-black/40 text-stone-400'
            }`}
            data-testid="gladiator-available-points"
          >
            Puntos disponibles: {gladiator.availableAttributePoints}
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          {MEDIEVAL_ATTRIBUTE_ORDER.map((attrKey) => {
            const spec = MEDIEVAL_ATTRIBUTE_SPECS[attrKey];
            const currentVal = gladiator.attributes[attrKey];
            const atCap = currentVal >= spec.maxPoints;
            const pct = Math.round((currentVal / spec.maxPoints) * 100);
            const canAdd =
              accountSnapshot.isAuthenticated &&
              gladiator.availableAttributePoints > 0 &&
              !atCap &&
              busyAction === null;

            return (
              <div
                key={attrKey}
                className="rounded-xl border border-amber-500/25 bg-[#0e0905]/90 p-3 space-y-2"
                data-testid={`gladiator-attr-${attrKey}`}
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="flex items-center gap-2 min-w-0">
                    <div className="w-8 h-8 rounded-lg bg-black/55 border border-stone-700/70 flex items-center justify-center shrink-0">
                      {ATTR_ICONS[attrKey]}
                    </div>
                    <div className="min-w-0">
                      <div className="text-xs sm:text-sm font-extrabold text-amber-100">
                        {spec.label}
                      </div>
                      <div className="text-[10px] font-mono-tabular text-amber-300/80">
                        {spec.perPointLabel} por punto · Tope: {spec.maxBonusLabel}
                      </div>
                    </div>
                  </div>

                  <button
                    type="button"
                    disabled={!canAdd}
                    onClick={() => void handleAllocatePoint(attrKey)}
                    data-testid={`gladiator-attr-add-${attrKey}`}
                    aria-label={`Mejorar ${spec.label}`}
                    className={`h-8 px-2.5 rounded-lg border font-mono-tabular text-xs font-extrabold flex items-center gap-1 transition-all shrink-0 ${
                      canAdd
                        ? 'border-amber-400 bg-amber-600 hover:bg-amber-500 text-stone-950 cursor-pointer active:scale-95'
                        : 'border-stone-700 bg-stone-900/70 text-stone-500 cursor-not-allowed'
                    }`}
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>{atCap ? 'MAX' : '+1'}</span>
                  </button>
                </div>

                <p className="text-[11px] text-stone-400 leading-snug">
                  {spec.description}
                </p>

                <div className="space-y-1">
                  <div className="flex justify-between text-[10px] font-mono-tabular">
                    <span className="text-stone-300 font-bold">
                      Nivel asignado
                    </span>
                    <span style={{ color: spec.accentHex }} className="font-extrabold">
                      {currentVal} / {spec.maxPoints}
                    </span>
                  </div>
                  <div className="h-1.5 w-full rounded-full bg-stone-900 overflow-hidden border border-stone-800">
                    <div
                      className="h-full transition-all duration-200"
                      style={{
                        width: `${pct}%`,
                        backgroundColor: spec.accentHex,
                      }}
                    />
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      </section>
    </div>
  );
};
