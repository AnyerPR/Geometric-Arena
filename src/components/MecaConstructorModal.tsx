import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  Check,
  Cpu,
  Crosshair,
  Flame,
  Layers,
  Lock,
  Minus,
  Plus,
  Radio,
  Rocket,
  Save,
  Shield,
  Sparkles,
  Trash2,
  X,
  Zap,
} from 'lucide-react';
import {
  EVOLUTION_DEFINITIONS,
  INITIAL_EVOLUTION_ID,
} from '../../shared/config/EvolutionConfig';
import {
  MECA_CHASSIS_CATALOG,
  MECA_COMPONENT_CATALOG,
  MECA_MAX_PRESET_NAME_LENGTH,
  MECA_MAX_PRESETS,
  getMecaChassis,
  getMecaComponent,
} from '../../shared/config/MecaCatalogConfig';
import {
  compareMecaProfiles,
  resolveMecaCombatProfile,
} from '../../shared/meca/MecaStatResolver';
import type {
  AccountMecaState,
  MecaChassisDefinition,
  MecaChassisSlotSpec,
  MecaComponentDefinition,
  MecaGameMode,
  MecaPresetRecord,
  MecaPresetSlotEntry,
  MecaRarity,
  MecaSlotType,
} from '../../shared/meca/MecaTypes';
import {
  isComponentCompatibleWithSlot,
  validateMecaPreset,
} from '../../shared/meca/MecaValidator';
import type { EvolutionDefinitionSpec } from '../../shared/types/SimulationTypes';
import { playerMecaStore } from '../game/systems/PlayerMecaStore';
import {
  accountClient,
  type AccountClientSnapshot,
} from '../network/AccountClient';
import { onlineRoomService } from '../network/ColyseusClient';
import {
  buildDraftPresetRecord,
  evaluateComponentEligibilityForSlot,
  type MecaConstructorDraft,
} from '../game/rendering/MecaRenderer';
import { MecaShipPreviewSvg } from './MecaShipPreviewSvg';
import { SciFiButton, SciFiPanel, UiIcon } from './SciFiUiKit';
import { TankPreviewSvg } from './TankPreviewSvg';

export interface MecaConstructorModalProps {
  readonly isOpen: boolean;
  readonly onClose: () => void;
  readonly accountSnapshot: AccountClientSnapshot;
  readonly currentEvolutionId: string;
  readonly equippedSkinId: string | null;
  readonly gameMode: MecaGameMode;
  readonly onOpenMecaMarket?: () => void;
}

const SLOT_TYPE_LABELS: Readonly<Record<MecaSlotType, string>> = {
  WEAPON: 'Arma',
  THRUSTER: 'Propulsor',
  ELECTRIC: 'Eléctrico',
  MISSILE: 'Misiles',
  TURRET: 'Torreta',
  DEFENSE: 'Defensa',
  SPECIAL: 'Especial',
  UNIVERSAL: 'Universal',
};

const RARITY_BADGE_CLASSES: Readonly<Record<MecaRarity, string>> = {
  ESTÁNDAR: 'text-slate-300 border-slate-500/45',
  RARO: 'text-cyan-300 border-cyan-400/50',
  ÉPICO: 'text-violet-300 border-violet-400/55',
  LEGENDARIO: 'text-amber-300 border-amber-400/60',
};

function renderSlotIcon(slotType: MecaSlotType, className = 'w-3.5 h-3.5') {
  switch (slotType) {
    case 'WEAPON':
      return <Crosshair className={className} />;
    case 'THRUSTER':
      return <Flame className={className} />;
    case 'ELECTRIC':
      return <Zap className={className} />;
    case 'MISSILE':
      return <Rocket className={className} />;
    case 'TURRET':
      return <Radio className={className} />;
    case 'DEFENSE':
      return <Shield className={className} />;
    case 'SPECIAL':
      return <Sparkles className={className} />;
    case 'UNIVERSAL':
      return <Cpu className={className} />;
  }
}

function generateDraftPresetId(): string {
  const rand = Math.random().toString(36).slice(2, 8);
  return `meca-${Date.now().toString(36)}-${rand}`;
}

function createInitialDraftFromState(mecaState: AccountMecaState): MecaConstructorDraft {
  const equipped = mecaState.equippedPresetId
    ? mecaState.presets.find((p) => p.id === mecaState.equippedPresetId) ?? null
    : null;
  const fallbackPreset = equipped ?? mecaState.presets[0] ?? null;

  if (fallbackPreset) {
    return {
      id: fallbackPreset.id,
      name: fallbackPreset.name,
      chassisId: fallbackPreset.chassisId,
      slots: fallbackPreset.slots.map((s) => ({ ...s })),
      isExistingPreset: true,
    };
  }

  const firstOwnedChassisId = mecaState.ownedChassisIds[0] ?? null;
  return {
    id: generateDraftPresetId(),
    name: 'Diseño 1',
    chassisId: firstOwnedChassisId,
    slots: [],
    isExistingPreset: false,
  };
}

function areSlotsEqual(
  a: readonly MecaPresetSlotEntry[],
  b: readonly MecaPresetSlotEntry[]
): boolean {
  if (a.length !== b.length) return false;
  const mapA = new Map(a.map((s) => [s.slotId, s.componentId]));
  for (const entry of b) {
    if (mapA.get(entry.slotId) !== entry.componentId) return false;
  }
  return true;
}

function formatComparisonValue(
  value: number,
  kind: 'INT' | 'PCT' | 'DEC1'
): string {
  if (kind === 'PCT') return `${Math.round(value * 100)}%`;
  if (kind === 'DEC1') return value.toFixed(1);
  return `${Math.round(value)}`;
}

function formatDeltaLabel(
  delta: number,
  kind: 'INT' | 'PCT' | 'DEC1'
): string {
  const absVal = Math.abs(delta);
  if (absVal < 0.0005) return '0';
  const sign = delta > 0 ? '+' : '-';
  if (kind === 'PCT') return `${sign}${Math.round(absVal * 100)}%`;
  if (kind === 'DEC1') return `${sign}${absVal.toFixed(1)}`;
  return `${sign}${Math.round(absVal)}`;
}

const COOP_MECA_SYNC_TIMEOUT_MS = 2500;

/**
 * Solicita a la sala Online Coop autoritativa cambiar a un diseño MECA o a Modo Clásico (`null`)
 * y espera la confirmación (`scope === 'MECA'`) o la convergencia del estado sincronizado de sala.
 */
function requestCoopRoomMecaSync(
  presetId: string | null,
  timeoutMs: number = COOP_MECA_SYNC_TIMEOUT_MS
): Promise<{ readonly ok: boolean; readonly message: string }> {
  return new Promise((resolve) => {
    let settled = false;
    let unsubscribe: (() => void) | null = null;
    let timerId: ReturnType<typeof setTimeout> | null = null;

    const finish = (result: { readonly ok: boolean; readonly message: string }) => {
      if (settled) return;
      settled = true;
      if (timerId !== null) {
        clearTimeout(timerId);
        timerId = null;
      }
      if (unsubscribe) {
        unsubscribe();
        unsubscribe = null;
      }
      resolve(result);
    };

    unsubscribe = onlineRoomService.subscribeActionFeedback((payload) => {
      if (payload.scope !== 'MECA') return;
      finish({
        ok: payload.accepted,
        message:
          payload.message ||
          (payload.accepted
            ? 'Cambio MECA confirmado por la sala Online Coop.'
            : 'La sala Online Coop rechazó el cambio de diseño MECA.'),
      });
    });

    const sent = onlineRoomService.requestEquipMecaPreset(presetId);
    if (!sent) {
      finish({
        ok: false,
        message:
          'No hay conexión activa con la sala Online Coop para sincronizar el cambio.',
      });
      return;
    }

    timerId = setTimeout(() => {
      const snap = onlineRoomService.getSnapshot();
      const localLoadout = snap.localSessionId
        ? snap.playerMecaLoadoutsBySession[snap.localSessionId]
        : undefined;
      const roomMatchesTarget =
        snap.connectionState === 'CONNECTED' &&
        (presetId === null
          ? !localLoadout?.active
          : Boolean(localLoadout?.active && localLoadout.presetId === presetId));
      if (roomMatchesTarget) {
        finish({
          ok: true,
          message:
            presetId === null
              ? 'Modo Clásico sincronizado en la sala Online Coop.'
              : 'Diseño MECA sincronizado en la sala Online Coop.',
        });
      } else {
        finish({
          ok: false,
          message:
            'La sala Online Coop no confirmó el cambio a Modo Clásico a tiempo.',
        });
      }
    }, timeoutMs);
  });
}

export const MecaConstructorModal: React.FC<MecaConstructorModalProps> = ({
  isOpen,
  onClose,
  accountSnapshot,
  currentEvolutionId,
  equippedSkinId,
  gameMode,
  onOpenMecaMarket,
}) => {
  const isAuthenticated = accountSnapshot.isAuthenticated;
  const isGuestInCoop = !isAuthenticated && gameMode === 'SURVIVAL_COOP';

  const [mecaState, setMecaState] = useState<AccountMecaState>(() =>
    playerMecaStore.getState()
  );
  const [draft, setDraft] = useState<MecaConstructorDraft>(() =>
    createInitialDraftFromState(playerMecaStore.getState())
  );
  const [previewClassicMode, setPreviewClassicMode] = useState<boolean>(
    () =>
      (!accountSnapshot.isAuthenticated && gameMode === 'SURVIVAL_COOP') ||
      (playerMecaStore.getState().equippedPresetId === null &&
        playerMecaStore.getState().presets.length === 0)
  );
  const [selectedSlotId, setSelectedSlotId] = useState<string | null>(null);
  const [previewEvolutionId, setPreviewEvolutionId] = useState<string>(currentEvolutionId);
  const [showCollisionRing, setShowCollisionRing] = useState<boolean>(true);
  const [onlyCompatibleComponents, setOnlyCompatibleComponents] = useState<boolean>(true);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState<boolean>(false);
  const actionInFlightRef = useRef<boolean>(false);
  const [feedback, setFeedback] = useState<{
    readonly kind: 'SUCCESS' | 'ERROR' | 'INFO';
    readonly message: string;
  } | null>(null);

  useEffect(() => {
    return playerMecaStore.subscribe((next) => {
      setMecaState(next);
    });
  }, []);

  // Sincronizar evolución actual al abrir el modal sin descartar un borrador en curso
  useEffect(() => {
    if (!isOpen) return;
    setPreviewEvolutionId(currentEvolutionId || INITIAL_EVOLUTION_ID);
    setConfirmDeleteId(null);
    setFeedback(null);
    if (isGuestInCoop) {
      setPreviewClassicMode(true);
    }
    const current = playerMecaStore.getState();
    setMecaState(current);
    // Si la cuenta autenticada está activa, refrescar en segundo plano sin destruir el borrador
    if (accountSnapshot.isAuthenticated) {
      void accountClient.fetchMecaState();
    }
  }, [isOpen, currentEvolutionId, accountSnapshot.isAuthenticated, isGuestInCoop]);

  // Si el usuario no tiene chasis seleccionado aún y acaba de adquirir uno, seleccionarlo
  useEffect(() => {
    if (!isOpen) return;
    if (!draft.chassisId && mecaState.ownedChassisIds.length > 0) {
      setDraft((prev) => ({
        ...prev,
        chassisId: mecaState.ownedChassisIds[0],
      }));
    }
  }, [isOpen, draft.chassisId, mecaState.ownedChassisIds]);

  const activeChassis: MecaChassisDefinition | null = useMemo(
    () => getMecaChassis(draft.chassisId),
    [draft.chassisId]
  );

  // Asegurar que siempre haya una ranura seleccionada válida para el chasis activo
  useEffect(() => {
    if (!activeChassis) {
      setSelectedSlotId(null);
      return;
    }
    const stillExists = activeChassis.slots.some((s) => s.slotId === selectedSlotId);
    if (!stillExists) {
      setSelectedSlotId(activeChassis.slots[0]?.slotId ?? null);
    }
  }, [activeChassis, selectedSlotId]);

  const activeSlot: MecaChassisSlotSpec | null = useMemo(() => {
    if (!activeChassis || !selectedSlotId) return null;
    return activeChassis.slots.find((s) => s.slotId === selectedSlotId) ?? null;
  }, [activeChassis, selectedSlotId]);

  const previewEvolution: EvolutionDefinitionSpec = useMemo(() => {
    return (
      EVOLUTION_DEFINITIONS.find((def) => def.id === previewEvolutionId) ??
      EVOLUTION_DEFINITIONS.find((def) => def.id === currentEvolutionId) ??
      EVOLUTION_DEFINITIONS[0]
    );
  }, [previewEvolutionId, currentEvolutionId]);

  const draftPresetRecord = useMemo(() => buildDraftPresetRecord(draft), [draft]);

  const draftValidation = useMemo(() => {
    if (!draftPresetRecord) return null;
    return validateMecaPreset(draftPresetRecord, {
      ownedChassisIds: mecaState.ownedChassisIds,
      ownedComponentIds: mecaState.ownedComponentIds,
      enforceOwnership: true,
    });
  }, [draftPresetRecord, mecaState.ownedChassisIds, mecaState.ownedComponentIds]);

  const classicProfile = useMemo(
    () =>
      resolveMecaCombatProfile({
        evolution: previewEvolution,
        preset: null,
        gameMode,
      }),
    [previewEvolution, gameMode]
  );

  const previewProfile = useMemo(() => {
    if (previewClassicMode || !draftPresetRecord || !draftValidation?.valid) {
      return classicProfile;
    }
    return resolveMecaCombatProfile({
      evolution: previewEvolution,
      preset: draftPresetRecord,
      gameMode,
      ownership: {
        ownedChassisIds: mecaState.ownedChassisIds,
        ownedComponentIds: mecaState.ownedComponentIds,
        enforceOwnership: true,
      },
    });
  }, [
    previewClassicMode,
    draftPresetRecord,
    draftValidation,
    classicProfile,
    previewEvolution,
    gameMode,
    mecaState.ownedChassisIds,
    mecaState.ownedComponentIds,
  ]);

  const comparison = useMemo(
    () => compareMecaProfiles(classicProfile, previewProfile),
    [classicProfile, previewProfile]
  );

  const existingSavedPreset = useMemo(
    () => mecaState.presets.find((p) => p.id === draft.id) ?? null,
    [mecaState.presets, draft.id]
  );

  const hasUnsavedChanges = useMemo(() => {
    if (!draft.chassisId) return false;
    if (!existingSavedPreset) return true;
    return (
      existingSavedPreset.name !== draft.name.trim() ||
      existingSavedPreset.chassisId !== draft.chassisId ||
      !areSlotsEqual(existingSavedPreset.slots, draft.slots)
    );
  }, [draft, existingSavedPreset]);

  const energyUsed = draftValidation?.energyUsed ?? 0;
  const energyCapacity = activeChassis?.energyCapacity ?? 0;
  const energyPercent =
    energyCapacity > 0
      ? Math.min(100, Math.round((energyUsed / energyCapacity) * 100))
      : 0;

  const canCreateNewPreset = mecaState.presets.length < MECA_MAX_PRESETS;

  const sortedComponentsWithEligibility = useMemo(() => {
    const entries = MECA_COMPONENT_CATALOG.map((component) => ({
      component,
      eligibility: evaluateComponentEligibilityForSlot({
        component,
        chassis: activeChassis,
        activeSlot,
        currentAssignments: draft.slots,
        ownedComponentIds: mecaState.ownedComponentIds,
      }),
    }));

    const filtered = onlyCompatibleComponents
      ? entries.filter((e) => e.eligibility.compatible)
      : entries;

    return filtered.sort((a, b) => {
      const score = (e: typeof a) => {
        if (e.eligibility.alreadyInThisSlot) return 0;
        if (e.eligibility.canInstall) return 1;
        if (e.eligibility.owned && e.eligibility.compatible) return 2;
        if (e.eligibility.compatible) return 3;
        if (e.eligibility.owned) return 4;
        return 5;
      };
      return score(a) - score(b) || a.component.priceEstelas - b.component.priceEstelas;
    });
  }, [
    activeChassis,
    activeSlot,
    draft.slots,
    mecaState.ownedComponentIds,
    onlyCompatibleComponents,
  ]);

  if (!isOpen) return null;

  const handleSelectSavedPreset = (preset: MecaPresetRecord) => {
    setPreviewClassicMode(false);
    setConfirmDeleteId(null);
    setFeedback(null);
    setDraft({
      id: preset.id,
      name: preset.name,
      chassisId: preset.chassisId,
      slots: preset.slots.map((s) => ({ ...s })),
      isExistingPreset: true,
    });
  };

  const handleStartNewPreset = () => {
    if (!canCreateNewPreset) {
      setFeedback({
        kind: 'ERROR',
        message: `Límite máximo alcanzado (${MECA_MAX_PRESETS}/${MECA_MAX_PRESETS} diseños). Elimina uno para crear otro.`,
      });
      return;
    }
    setPreviewClassicMode(false);
    setConfirmDeleteId(null);
    setFeedback(null);
    const nextNumber = mecaState.presets.length + 1;
    setDraft({
      id: generateDraftPresetId(),
      name: `Diseño ${nextNumber}`,
      chassisId: mecaState.ownedChassisIds[0] ?? null,
      slots: [],
      isExistingPreset: false,
    });
  };

  const handleSelectChassis = (chassis: MecaChassisDefinition) => {
    const owned = mecaState.ownedChassisIds.includes(chassis.id);
    if (!owned) {
      setFeedback({
        kind: 'INFO',
        message: `${chassis.name} está bloqueado. Adquiérelo en el Mercado MECA por ${chassis.priceEstelas} Estelas.`,
      });
      return;
    }
    setPreviewClassicMode(false);
    setFeedback(null);
    setDraft((prev) => {
      if (prev.chassisId === chassis.id) return prev;
      // Al cambiar de chasis, reasignar componentes compatibles que quepan en el nuevo chasis
      const nextSlots: MecaPresetSlotEntry[] = [];
      let runningEnergy = 0;
      const countByComp = new Map<string, number>();

      for (const oldAssign of prev.slots) {
        const comp = getMecaComponent(oldAssign.componentId);
        if (!comp || !mecaState.ownedComponentIds.includes(comp.id)) continue;
        const targetSlot = chassis.slots.find(
          (slot) =>
            !nextSlots.some((s) => s.slotId === slot.slotId) &&
            isComponentCompatibleWithSlot(comp, slot)
        );
        if (!targetSlot) continue;
        const usedCount = countByComp.get(comp.id) ?? 0;
        if (usedCount + 1 > comp.maxPerChassis) continue;
        if (runningEnergy + comp.energyCost > chassis.energyCapacity) continue;

        nextSlots.push({ slotId: targetSlot.slotId, componentId: comp.id });
        countByComp.set(comp.id, usedCount + 1);
        runningEnergy += comp.energyCost;
      }

      return {
        ...prev,
        chassisId: chassis.id,
        slots: nextSlots,
      };
    });
  };

  const handleInstallComponent = (component: MecaComponentDefinition) => {
    if (!activeSlot || !activeChassis) return;
    const elig = evaluateComponentEligibilityForSlot({
      component,
      chassis: activeChassis,
      activeSlot,
      currentAssignments: draft.slots,
      ownedComponentIds: mecaState.ownedComponentIds,
    });
    if (!elig.canInstall) {
      setFeedback({
        kind: 'ERROR',
        message: elig.reason ?? 'Este componente no puede instalarse en la ranura seleccionada.',
      });
      return;
    }

    setPreviewClassicMode(false);
    setFeedback(null);
    setDraft((prev) => {
      const withoutSlot = prev.slots.filter((s) => s.slotId !== activeSlot.slotId);
      return {
        ...prev,
        slots: [...withoutSlot, { slotId: activeSlot.slotId, componentId: component.id }],
      };
    });
  };

  const handleClearSlot = (slotId: string) => {
    setPreviewClassicMode(false);
    setFeedback(null);
    setDraft((prev) => ({
      ...prev,
      slots: prev.slots.filter((s) => s.slotId !== slotId),
    }));
  };

  const handleSaveDraft = async (): Promise<boolean> => {
    if (isSubmitting || actionInFlightRef.current) return false;
    if (!draftPresetRecord) {
      setFeedback({
        kind: 'ERROR',
        message: 'Debes seleccionar un chasis en propiedad antes de guardar el diseño.',
      });
      return false;
    }
    if (!draftValidation?.valid) {
      setFeedback({
        kind: 'ERROR',
        message:
          draftValidation?.issues[0]?.message ??
          'El diseño actual contiene errores de validación.',
      });
      return false;
    }

    actionInFlightRef.current = true;
    setIsSubmitting(true);
    setFeedback(null);
    try {
      if (isAuthenticated) {
        const res = await accountClient.saveMecaPreset(draftPresetRecord);
        if (!res.ok) {
          // Conservar intacto el borrador actual en caso de error de red o rechazo del servidor
          setFeedback({
            kind: 'ERROR',
            message: `${res.message} Tu borrador actual se ha conservado sin cambios.`,
          });
          return false;
        }
        setDraft((prev) => ({
          ...prev,
          name: draftValidation.sanitizedName,
          isExistingPreset: true,
        }));
        if (
          gameMode === 'SURVIVAL_COOP' &&
          mecaState.equippedPresetId === draftPresetRecord.id
        ) {
          onlineRoomService.requestEquipMecaPreset(draftPresetRecord.id);
        }
        setFeedback({
          kind: 'SUCCESS',
          message: res.message,
        });
        return true;
      }

      const localRes = playerMecaStore.saveLocalGuestPreset(draftPresetRecord);
      if (!localRes.ok) {
        setFeedback({
          kind: 'ERROR',
          message: `${localRes.message} Tu borrador actual se ha conservado sin cambios.`,
        });
        return false;
      }
      setDraft((prev) => ({
        ...prev,
        name: draftValidation.sanitizedName,
        isExistingPreset: true,
      }));
      if (isGuestInCoop) {
        setFeedback({
          kind: 'INFO',
          message:
            'Diseño guardado solo en tu perfil local para Supervivencia Offline. En esta sala Online Coop tu nave continúa en Modo Clásico (requiere cuenta iniciada).',
        });
      } else {
        setFeedback({
          kind: 'SUCCESS',
          message: localRes.message,
        });
      }
      return true;
    } finally {
      actionInFlightRef.current = false;
      setIsSubmitting(false);
    }
  };

  const handleEquipDraft = async () => {
    if (isSubmitting || actionInFlightRef.current) return;
    if (previewClassicMode) {
      await handleActivateClassicMode();
      return;
    }
    if (isGuestInCoop) {
      setFeedback({
        kind: 'INFO',
        message:
          'En Supervivencia Online Coop los invitados solo operan en Modo Clásico. Inicia sesión con tu cuenta para equipar diseños MECA en salas Coop.',
      });
      return;
    }
    if (!draftPresetRecord) {
      setFeedback({
        kind: 'ERROR',
        message: 'Selecciona un chasis válido para equipar tu diseño.',
      });
      return;
    }
    // Si hay cambios sin guardar o es un preset nuevo, guardarlo primero de forma segura
    if (!existingSavedPreset || hasUnsavedChanges) {
      const saved = await handleSaveDraft();
      if (!saved) return;
    }

    actionInFlightRef.current = true;
    setIsSubmitting(true);
    setFeedback(null);
    try {
      if (isAuthenticated) {
        const res = await accountClient.equipMecaPreset(draft.id);
        if (!res.ok) {
          setFeedback({
            kind: 'ERROR',
            message: `${res.message} Tu borrador actual se ha conservado.`,
          });
          return;
        }
        if (gameMode === 'SURVIVAL_COOP') {
          onlineRoomService.requestEquipMecaPreset(draft.id);
        }
        setFeedback({ kind: 'SUCCESS', message: res.message });
      } else {
        const localRes = playerMecaStore.equipLocalGuestPreset(draft.id);
        if (!localRes.ok) {
          setFeedback({
            kind: 'ERROR',
            message: `${localRes.message} Tu borrador actual se ha conservado.`,
          });
          return;
        }
        setFeedback({ kind: 'SUCCESS', message: localRes.message });
      }
    } finally {
      actionInFlightRef.current = false;
      setIsSubmitting(false);
    }
  };

  const handleActivateClassicMode = async () => {
    if (isSubmitting || actionInFlightRef.current) return;
    setPreviewClassicMode(true);
    setConfirmDeleteId(null);
    actionInFlightRef.current = true;
    setIsSubmitting(true);
    setFeedback(null);
    try {
      if (isAuthenticated) {
        const res = await accountClient.equipMecaPreset(null);
        if (!res.ok) {
          setFeedback({ kind: 'ERROR', message: res.message });
          return;
        }
        if (gameMode === 'SURVIVAL_COOP') {
          onlineRoomService.requestEquipMecaPreset(null);
        }
        setFeedback({
          kind: 'SUCCESS',
          message: 'Modo Clásico activado. Se conserva la nave y estadísticas originales de tu evolución.',
        });
      } else {
        const localRes = playerMecaStore.equipLocalGuestPreset(null);
        if (gameMode === 'SURVIVAL_COOP' && localRes.ok) {
          onlineRoomService.requestEquipMecaPreset(null);
        }
        setFeedback({
          kind: localRes.ok ? 'SUCCESS' : 'ERROR',
          message: localRes.ok
            ? isGuestInCoop
              ? 'Modo Clásico activo en Supervivencia Online Coop y en tu perfil local.'
              : 'Modo Clásico activado en almacenamiento local.'
            : localRes.message,
        });
      }
    } finally {
      actionInFlightRef.current = false;
      setIsSubmitting(false);
    }
  };

  const handleDeletePreset = async (presetId: string) => {
    if (isSubmitting || actionInFlightRef.current) return;
    if (confirmDeleteId !== presetId) {
      setConfirmDeleteId(presetId);
      return;
    }
    actionInFlightRef.current = true;
    setIsSubmitting(true);
    setFeedback(null);
    try {
      if (isAuthenticated) {
        const roomSnap =
          gameMode === 'SURVIVAL_COOP' ? onlineRoomService.getSnapshot() : null;
        const localRoomLoadout =
          roomSnap && roomSnap.localSessionId
            ? roomSnap.playerMecaLoadoutsBySession[roomSnap.localSessionId]
            : undefined;
        const isActiveInCoopRoom = Boolean(
          localRoomLoadout?.active && localRoomLoadout.presetId === presetId
        );
        const isDeletingEquippedPreset =
          mecaState.equippedPresetId === presetId || isActiveInCoopRoom;

        // En Supervivencia Online Coop, si se elimina el diseño activo, primero debemos
        // sincronizar el regreso a Modo Clásico en la sala para evitar dejar la cuenta
        // en Clásico mientras la sala mantiene un diseño eliminado.
        if (gameMode === 'SURVIVAL_COOP' && isDeletingEquippedPreset) {
          const roomSync = await requestCoopRoomMecaSync(null);
          if (!roomSync.ok) {
            setConfirmDeleteId(null);
            setFeedback({
              kind: 'ERROR',
              message: `No se eliminó el diseño activo porque la sala Online Coop no pudo volver a Modo Clásico: ${roomSync.message}`,
            });
            return;
          }

          const res = await accountClient.deleteMecaPreset(presetId);
          if (!res.ok) {
            setConfirmDeleteId(null);
            setFeedback({
              kind: 'ERROR',
              message: `La sala Online Coop volvió a Modo Clásico, pero no se pudo eliminar el diseño de tu cuenta: ${res.message}`,
            });
            return;
          }

          setConfirmDeleteId(null);
          const nextState = res.meca ?? playerMecaStore.getState();
          setPreviewClassicMode(true);
          setDraft(createInitialDraftFromState(nextState));
          setFeedback({
            kind: 'SUCCESS',
            message: `${res.message} La sala Online Coop volvió a Modo Clásico.`,
          });
          return;
        }

        const res = await accountClient.deleteMecaPreset(presetId);
        if (!res.ok) {
          setFeedback({
            kind: 'ERROR',
            message: `${res.message} Tu diseño actual sigue intacto.`,
          });
          return;
        }
        setConfirmDeleteId(null);
        const nextState = res.meca ?? playerMecaStore.getState();
        if (isDeletingEquippedPreset) {
          setPreviewClassicMode(true);
        }
        setDraft(createInitialDraftFromState(nextState));
        setFeedback({ kind: 'SUCCESS', message: res.message });
      } else {
        const localRes = playerMecaStore.deleteLocalGuestPreset(presetId);
        if (!localRes.ok) {
          setFeedback({ kind: 'ERROR', message: localRes.message });
          return;
        }
        setConfirmDeleteId(null);
        if (isGuestInCoop) {
          setPreviewClassicMode(true);
        }
        setDraft(createInitialDraftFromState(localRes.state));
        setFeedback({
          kind: 'SUCCESS',
          message: isGuestInCoop
            ? `${localRes.message} En Supervivencia Online Coop tu nave continúa en Modo Clásico.`
            : localRes.message,
        });
      }
    } finally {
      actionInFlightRef.current = false;
      setIsSubmitting(false);
    }
  };

  const statRows: Array<{
    readonly label: string;
    readonly before: number;
    readonly after: number;
    readonly delta: number;
    readonly format: 'INT' | 'PCT' | 'DEC1';
    readonly suffix?: string;
  }> = [
    {
      label: 'Vida Máx.',
      before: comparison.maxHealth.before,
      after: comparison.maxHealth.after,
      delta: comparison.maxHealth.delta,
      format: 'INT',
    },
    {
      label: 'Escudo Base',
      before: comparison.baseShield.before,
      after: comparison.baseShield.after,
      delta: comparison.baseShield.delta,
      format: 'INT',
    },
    {
      label: 'Armadura',
      before: comparison.armorPct.before,
      after: comparison.armorPct.after,
      delta: comparison.armorPct.delta,
      format: 'PCT',
    },
    {
      label: 'Velocidad',
      before: comparison.maxSpeed.before,
      after: comparison.maxSpeed.after,
      delta: comparison.maxSpeed.delta,
      format: 'INT',
    },
    {
      label: 'Aceleración',
      before: comparison.acceleration.before,
      after: comparison.acceleration.after,
      delta: comparison.acceleration.delta,
      format: 'INT',
    },
    {
      label: 'DPS Base Teórico',
      before: comparison.theoreticalBaseDps.before,
      after: comparison.theoreticalBaseDps.after,
      delta: comparison.theoreticalBaseDps.delta,
      format: 'DEC1',
    },
    {
      label: 'Enfriamiento/s',
      before: comparison.coolingPerSecond.before,
      after: comparison.coolingPerSecond.after,
      delta: comparison.coolingPerSecond.delta,
      format: 'DEC1',
    },
    {
      label: 'Radio Hitbox',
      before: comparison.collisionRadiusPx.before,
      after: comparison.collisionRadiusPx.after,
      delta: comparison.collisionRadiusPx.delta,
      format: 'INT',
      suffix: 'px',
    },
  ];

  const isClassicEquipped = isGuestInCoop || mecaState.equippedPresetId === null;
  const isDraftEquipped =
    !isGuestInCoop &&
    !previewClassicMode &&
    mecaState.equippedPresetId !== null &&
    mecaState.equippedPresetId === draft.id;

  return (
    <section
      aria-modal="true"
      role="dialog"
      aria-label="Constructor MECA"
      className="pointer-events-auto fixed inset-x-0 top-10 sm:top-12 bottom-2 z-30 flex items-start justify-center px-1.5 sm:px-4"
    >
      <SciFiPanel
        variant="modal"
        className="w-full max-w-6xl max-h-[calc(100dvh-3rem)] flex flex-col overflow-hidden p-3 sm:p-5"
      >
        {/* CABECERA */}
        <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-cyan-500/25 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="p-2 rounded-xl bg-cyan-500/15 border border-cyan-400/45 text-cyan-300 shrink-0">
              <Layers className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2 flex-wrap">
                <h2 className="text-base sm:text-lg font-bold tracking-wide text-teal-50">
                  Constructor MECA
                </h2>
                <span className="text-[11px] font-mono-tabular text-cyan-300/90">
                  {gameMode === 'SURVIVAL_COOP'
                    ? 'Supervivencia Online Coop'
                    : 'Supervivencia Offline'}
                </span>
                <span className="text-[11px] text-teal-200/70">
                  ·{' '}
                  {isAuthenticated
                    ? 'Cuenta sincronizada'
                    : isGuestInCoop
                      ? 'Invitado · Solo Modo Clásico en Coop'
                      : 'Modo Invitado (Local)'}
                </span>
              </div>
              <p className="text-[11px] text-teal-200/75">
                Ensambla chasis y componentes adquiridos, compara estadísticas Antes/Después y guarda hasta {MECA_MAX_PRESETS} diseños.
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            {onOpenMecaMarket && (
              <SciFiButton
                size="sm"
                tone="amber"
                onClick={onOpenMecaMarket}
                className="min-h-[40px]"
              >
                <span>Mercado MECA</span>
              </SciFiButton>
            )}
            <button
              type="button"
              onClick={onClose}
              className="min-h-[40px] min-w-[40px] inline-flex items-center justify-center rounded-lg border border-teal-500/30 hover:bg-teal-900/45 text-teal-100 transition-colors cursor-pointer"
              title="Cerrar Constructor MECA [Esc] o [F]"
              aria-label="Cerrar Constructor MECA"
            >
              <UiIcon name="CLOSE" size={16} />
            </button>
          </div>
        </div>

        {/* BARRA DE DISEÑOS GUARDADOS Y MODO CLÁSICO */}
        <div className="py-2.5 border-b border-teal-500/20 flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            disabled={isSubmitting}
            onClick={() => void handleActivateClassicMode()}
            className={`min-h-[44px] px-3 py-1.5 rounded-lg border text-xs font-semibold flex items-center gap-2 transition-colors cursor-pointer ${
              previewClassicMode || isClassicEquipped
                ? 'bg-emerald-950/75 border-emerald-400/75 text-emerald-100'
                : 'bg-[#041418]/90 border-teal-500/30 text-teal-200/80 hover:border-teal-400/60'
            }`}
          >
            <Shield className="w-3.5 h-3.5 text-emerald-300" />
            <span>Modo Clásico</span>
            {isClassicEquipped && (
              <span className="inline-flex items-center gap-0.5 text-[10px] font-mono-tabular text-emerald-300">
                <Check className="w-3 h-3" /> {isGuestInCoop ? 'Activo en Coop' : 'Activo'}
              </span>
            )}
          </button>

          <div className="h-5 w-px bg-teal-500/25 hidden sm:block" />

          {mecaState.presets.map((preset) => {
            const isSelected = !previewClassicMode && draft.id === preset.id;
            const isEquippedInCurrentMode =
              !isGuestInCoop && mecaState.equippedPresetId === preset.id;
            const isOfflineOnlyEquipped =
              isGuestInCoop && mecaState.equippedPresetId === preset.id;
            return (
              <button
                key={preset.id}
                type="button"
                disabled={isSubmitting}
                onClick={() => handleSelectSavedPreset(preset)}
                className={`min-h-[44px] px-3 py-1.5 rounded-lg border text-xs font-semibold flex items-center gap-2 transition-colors cursor-pointer ${
                  isSelected
                    ? 'bg-cyan-950/80 border-cyan-400 text-cyan-50'
                    : 'bg-[#041418]/90 border-teal-500/30 text-teal-100/85 hover:border-cyan-400/55'
                }`}
              >
                <span className="truncate max-w-[130px]">{preset.name}</span>
                {isEquippedInCurrentMode && (
                  <span className="inline-flex items-center gap-0.5 text-[10px] font-mono-tabular text-cyan-300">
                    <Check className="w-3 h-3" /> Equipado
                  </span>
                )}
                {isOfflineOnlyEquipped && (
                  <span className="inline-flex items-center gap-0.5 text-[10px] font-mono-tabular text-amber-300/90">
                    <Lock className="w-3 h-3" /> Solo Offline
                  </span>
                )}
              </button>
            );
          })}

          <button
            type="button"
            disabled={isSubmitting || !canCreateNewPreset || mecaState.ownedChassisIds.length === 0}
            onClick={handleStartNewPreset}
            className="min-h-[44px] px-3 py-1.5 rounded-lg border border-dashed border-cyan-400/50 bg-cyan-950/35 hover:bg-cyan-900/45 text-cyan-200 text-xs font-semibold inline-flex items-center gap-1.5 disabled:opacity-40 disabled:pointer-events-none transition-colors cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>
              Nuevo diseño ({mecaState.presets.length}/{MECA_MAX_PRESETS})
            </span>
          </button>
        </div>

        {/* CUERPO PRINCIPAL EN 3 COLUMNAS */}
        <div className="flex-1 min-h-0 overflow-y-auto touch-scroll-y scifi-scroll py-3">
          {isGuestInCoop && (
            <div
              role="note"
              data-testid="meca-guest-coop-notice"
              className="mb-3 p-3.5 rounded-xl bg-cyan-950/55 border border-cyan-400/50 flex items-start gap-2.5 text-xs text-cyan-100"
            >
              <Lock className="w-4 h-4 text-cyan-300 shrink-0 mt-0.5" />
              <div>
                <p className="font-bold">
                  Modo Invitado en Online Coop: tu nave opera exclusivamente en Modo Clásico.
                </p>
                <p className="text-cyan-200/85 mt-0.5">
                  El servidor autoritativo de Supervivencia Online Coop requiere una cuenta iniciada para equipar diseños MECA en combate. Puedes preparar y guardar diseños localmente para Supervivencia Offline, pero no se equiparán en esta sala hasta iniciar sesión.
                </p>
              </div>
            </div>
          )}

          {mecaState.ownedChassisIds.length === 0 && (
            <div className="mb-3 p-3.5 rounded-xl bg-amber-950/45 border border-amber-400/45 flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-start gap-2.5 text-xs text-amber-100">
                <Lock className="w-4 h-4 text-amber-300 shrink-0 mt-0.5" />
                <div>
                  <p className="font-bold">Aún no tienes ningún chasis MECA en propiedad.</p>
                  <p className="text-amber-200/80 mt-0.5">
                    Visita la pestaña Mercado MECA en la Tienda para adquirir chasis y componentes con Estelas. Mientras tanto, tu nave opera en Modo Clásico sin cambios.
                  </p>
                </div>
              </div>
              {onOpenMecaMarket && (
                <SciFiButton size="sm" tone="amber" onClick={onOpenMecaMarket}>
                  <span>Ir al Mercado MECA</span>
                </SciFiButton>
              )}
            </div>
          )}

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-3.5">
            {/* COLUMNA IZQUIERDA (4 cols): CHASIS Y RANURAS */}
            <div className="lg:col-span-4 flex flex-col gap-3">
              {/* Nombre del diseño */}
              <div className="p-3 rounded-xl bg-[#041418]/90 border border-teal-500/25">
                <label
                  htmlFor="meca-preset-name-input"
                  className="block text-[11px] font-semibold text-teal-200/80 mb-1.5"
                >
                  Nombre del diseño (máx. {MECA_MAX_PRESET_NAME_LENGTH} caracteres)
                </label>
                <div className="flex items-center gap-2">
                  <input
                    id="meca-preset-name-input"
                    type="text"
                    maxLength={MECA_MAX_PRESET_NAME_LENGTH}
                    value={draft.name}
                    onChange={(e) => {
                      setPreviewClassicMode(false);
                      setDraft((prev) => ({ ...prev, name: e.target.value }));
                    }}
                    placeholder="Ej. Vanguardia Pulso"
                    className="w-full min-h-[40px] px-2.5 py-1.5 rounded-lg bg-[#020c10] border border-cyan-500/35 focus:border-cyan-400 focus:outline-none text-xs text-teal-50 font-medium"
                  />
                  <span className="text-[10px] font-mono-tabular text-teal-300/65 shrink-0">
                    {draft.name.length}/{MECA_MAX_PRESET_NAME_LENGTH}
                  </span>
                </div>
              </div>

              {/* Selector de 4 Chasis */}
              <div className="p-3 rounded-xl bg-[#041418]/90 border border-teal-500/25">
                <div className="flex items-center justify-between mb-2">
                  <h3 className="text-xs font-bold tracking-wide text-teal-50 uppercase">
                    Chasis Físicos ({mecaState.ownedChassisIds.length}/{MECA_CHASSIS_CATALOG.length})
                  </h3>
                  <span className="text-[10px] text-teal-300/70">Solo deltas estructurales</span>
                </div>
                <div className="flex flex-col gap-2">
                  {MECA_CHASSIS_CATALOG.map((chassis) => {
                    const owned = mecaState.ownedChassisIds.includes(chassis.id);
                    const selected = !previewClassicMode && draft.chassisId === chassis.id;
                    return (
                      <button
                        key={chassis.id}
                        type="button"
                        onClick={() => handleSelectChassis(chassis)}
                        className={`w-full min-h-[48px] text-left p-2.5 rounded-lg border transition-colors cursor-pointer ${
                          selected
                            ? 'bg-cyan-950/75 border-cyan-400 text-cyan-50'
                            : owned
                              ? 'bg-[#031014] border-teal-500/30 hover:border-cyan-400/55 text-teal-100'
                              : 'bg-[#030b0e]/80 border-slate-700/60 text-slate-400 hover:border-amber-500/45'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-xs font-bold truncate">{chassis.name}</span>
                          <span
                            className={`text-[10px] font-mono-tabular px-1.5 py-0.5 rounded border shrink-0 ${RARITY_BADGE_CLASSES[chassis.rarity]}`}
                          >
                            {chassis.rarity}
                          </span>
                        </div>
                        <div className="mt-1 flex items-center justify-between gap-2 text-[11px] font-mono-tabular">
                          <span className="text-teal-200/75">
                            Energía {chassis.energyCapacity} · {chassis.slots.length} ranuras · Radio {chassis.geometry.baseHullRadiusPx}px
                          </span>
                          {owned ? (
                            <span className="inline-flex items-center gap-1 text-emerald-300 font-semibold shrink-0">
                              <Check className="w-3 h-3" /> {selected ? 'Activo' : 'Propio'}
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1 text-amber-300 shrink-0">
                              <Lock className="w-3 h-3" /> {chassis.priceEstelas} Estelas
                            </span>
                          )}
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Ranuras del chasis activo */}
              {activeChassis && (
                <div className="p-3 rounded-xl bg-[#041418]/90 border border-teal-500/25">
                  <div className="flex items-center justify-between mb-2">
                    <h3 className="text-xs font-bold tracking-wide text-teal-50 uppercase">
                      Ranuras de {activeChassis.name.replace('Chasis ', '')}
                    </h3>
                    <span className="text-[10px] font-mono-tabular text-cyan-300">
                      {draft.slots.length}/{activeChassis.slots.length} ocupadas
                    </span>
                  </div>
                  <div className="flex flex-col gap-1.5">
                    {activeChassis.slots.map((slot) => {
                      const assigned = draft.slots.find((s) => s.slotId === slot.slotId);
                      const comp = assigned ? getMecaComponent(assigned.componentId) : null;
                      const isSelected = selectedSlotId === slot.slotId;
                      return (
                        <div
                          key={slot.slotId}
                          className={`flex items-center justify-between gap-2 rounded-lg border px-2.5 py-2 transition-colors ${
                            isSelected
                              ? 'bg-cyan-950/75 border-cyan-400'
                              : 'bg-[#031014] border-teal-500/25 hover:border-teal-400/55'
                          }`}
                        >
                          <button
                            type="button"
                            onClick={() => {
                              setPreviewClassicMode(false);
                              setSelectedSlotId(slot.slotId);
                            }}
                            className="flex-1 min-h-[36px] flex items-center gap-2 text-left cursor-pointer min-w-0"
                          >
                            <span className="text-cyan-300 shrink-0">
                              {renderSlotIcon(slot.slotType)}
                            </span>
                            <div className="min-w-0">
                              <div className="text-[11px] font-bold text-teal-50 truncate">
                                {SLOT_TYPE_LABELS[slot.slotType]}
                              </div>
                              <div className="text-[11px] text-teal-200/75 truncate">
                                {comp ? `${comp.name} (${comp.energyCost}⚡)` : 'Ranura vacía'}
                              </div>
                            </div>
                          </button>
                          {comp && (
                            <button
                              type="button"
                              onClick={() => handleClearSlot(slot.slotId)}
                              className="min-h-[36px] min-w-[36px] inline-flex items-center justify-center rounded-md border border-rose-500/35 hover:bg-rose-950/60 text-rose-300 transition-colors cursor-pointer shrink-0"
                              title={`Quitar ${comp.name}`}
                              aria-label={`Quitar ${comp.name}`}
                            >
                              <X className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>

            {/* COLUMNA CENTRAL (4 cols): VISTA PREVIA EN VIVO + COMPARATIVA ANTES / DESPUÉS */}
            <div className="lg:col-span-4 flex flex-col gap-3">
              {/* Escenario de vista previa modular */}
              <div className="p-3.5 rounded-xl bg-[#031116]/95 border border-cyan-500/35 flex flex-col items-center">
                <div className="w-full flex items-center justify-between gap-2 mb-2">
                  <div>
                    <span className="text-xs font-bold text-cyan-100 block">
                      {previewProfile.renderMode === 'CLASSIC_EVOLUTION'
                        ? 'Vista Previa · Modo Clásico'
                        : 'Vista Previa · Ensamblaje Modular'}
                    </span>
                    <span className="text-[11px] text-teal-200/70">
                      {previewProfile.renderMode === 'CLASSIC_EVOLUTION'
                        ? `${previewEvolution.name} (Original)`
                        : `${activeChassis?.name ?? 'Chasis'} · ${previewProfile.weaponMode === 'MECA_OVERRIDE' ? 'Armas MECA' : 'Arma Original'}`}
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => setShowCollisionRing((v) => !v)}
                    className={`min-h-[34px] px-2 py-1 rounded-md border text-[10px] font-mono-tabular cursor-pointer transition-colors ${
                      showCollisionRing
                        ? 'border-cyan-400/60 bg-cyan-950/60 text-cyan-200'
                        : 'border-teal-500/30 bg-[#041418] text-teal-300/70'
                    }`}
                  >
                    Hitbox 1:1
                  </button>
                </div>

                {/* Lienzo SVG en vivo */}
                <div className="relative w-full flex items-center justify-center py-2 rounded-xl bg-[#020a0e] border border-cyan-500/20 overflow-hidden">
                  <MecaShipPreviewSvg
                    profile={previewProfile}
                    evolution={previewEvolution}
                    skinId={equippedSkinId}
                    size={206}
                    selectedSlotId={selectedSlotId}
                    onSelectSlot={(slotId) => {
                      setPreviewClassicMode(false);
                      setSelectedSlotId(slotId);
                    }}
                    showSlotAnchors={previewProfile.renderMode === 'MECA_MODULAR'}
                    showCollisionRing={showCollisionRing}
                  />
                  {hasUnsavedChanges && !previewClassicMode && (
                    <span className="absolute top-2 left-2 px-2 py-0.5 rounded bg-amber-950/85 border border-amber-400/50 text-[10px] font-mono-tabular text-amber-200">
                      Borrador sin guardar
                    </span>
                  )}
                  <span className="absolute bottom-2 right-2 text-[10px] font-mono-tabular text-teal-300/75">
                    Radio físico: {previewProfile.geometry.collisionRadiusPx}px
                  </span>
                </div>

                {/* Selector de Evolución de Referencia (13 evoluciones) */}
                <div className="w-full mt-2.5 flex items-center justify-between gap-2">
                  <label
                    htmlFor="meca-preview-evo-select"
                    className="text-[11px] text-teal-200/80 shrink-0"
                  >
                    Evolución base:
                  </label>
                  <select
                    id="meca-preview-evo-select"
                    value={previewEvolution.id}
                    onChange={(e) => setPreviewEvolutionId(e.target.value)}
                    className="flex-1 min-h-[36px] px-2 py-1 rounded-lg bg-[#020c10] border border-teal-500/35 text-xs text-teal-50 focus:border-cyan-400 focus:outline-none"
                  >
                    {EVOLUTION_DEFINITIONS.map((evo) => (
                      <option key={evo.id} value={evo.id}>
                        Nv.{evo.requiredLevel} · {evo.name}
                        {evo.id === currentEvolutionId ? ' (Actual)' : ''}
                      </option>
                    ))}
                  </select>
                </div>

                {/* Barra de Energía del Chasis */}
                {activeChassis && !previewClassicMode && (
                  <div className="w-full mt-2.5">
                    <div className="flex items-center justify-between text-[11px] font-mono-tabular mb-1">
                      <span className="text-teal-200/80">Capacidad Energética</span>
                      <span
                        className={
                          energyUsed > energyCapacity
                            ? 'text-rose-300 font-bold'
                            : 'text-cyan-300 font-bold'
                        }
                      >
                        {energyUsed} / {energyCapacity}⚡
                      </span>
                    </div>
                    <div className="h-2 rounded-full bg-slate-900 overflow-hidden border border-cyan-500/25">
                      <div
                        className={`h-full transition-all duration-150 ${
                          energyUsed > energyCapacity
                            ? 'bg-rose-500'
                            : energyPercent > 85
                              ? 'bg-amber-400'
                              : 'bg-cyan-400'
                        }`}
                        style={{ width: `${energyPercent}%` }}
                      />
                    </div>
                  </div>
                )}
              </div>

              {/* Comparativa Visual y Estadística Antes / Después */}
              <div className="p-3 rounded-xl bg-[#041418]/90 border border-teal-500/25">
                <div className="flex items-center justify-between mb-2">
                  <h3 className="text-xs font-bold tracking-wide text-teal-50 uppercase">
                    Comparativa Antes / Después
                  </h3>
                  <span className="text-[10px] font-mono-tabular text-teal-300/75">
                    Presupuesto armas ≤ 106%
                  </span>
                </div>

                {/* Mini comparativa visual lado a lado */}
                <div className="grid grid-cols-2 gap-2 mb-2.5">
                  <div className="p-2 rounded-lg bg-[#020c10] border border-teal-500/20 flex flex-col items-center">
                    <span className="text-[10px] font-semibold text-teal-300/80 mb-1">
                      Antes · Clásico
                    </span>
                    <TankPreviewSvg
                      evolution={previewEvolution}
                      skinId={equippedSkinId}
                      size={64}
                    />
                  </div>
                  <div className="p-2 rounded-lg bg-[#020c10] border border-cyan-400/35 flex flex-col items-center">
                    <span className="text-[10px] font-semibold text-cyan-200 mb-1">
                      Después · {previewProfile.renderMode === 'CLASSIC_EVOLUTION' ? 'Clásico' : 'MECA'}
                    </span>
                    <MecaShipPreviewSvg
                      profile={previewProfile}
                      evolution={previewEvolution}
                      skinId={equippedSkinId}
                      size={64}
                    />
                  </div>
                </div>

                {/* Tabla numérica exacta desde compareMecaProfiles */}
                <div className="divide-y divide-teal-500/15 text-[11px] font-mono-tabular">
                  {statRows.map((row) => {
                    const isPositive = row.delta > 0.0005;
                    const isNegative = row.delta < -0.0005;
                    const deltaClass = isPositive
                      ? 'text-emerald-300'
                      : isNegative
                        ? 'text-amber-300'
                        : 'text-slate-400';
                    return (
                      <div
                        key={row.label}
                        className="py-1.5 flex items-center justify-between gap-2 tabular-nums"
                      >
                        <span className="text-teal-200/80 font-sans">{row.label}</span>
                        <div className="flex items-center gap-2">
                          <span className="text-slate-400">
                            {formatComparisonValue(row.before, row.format)}
                            {row.suffix ?? ''}
                          </span>
                          <span className="text-teal-500/60">→</span>
                          <span className="text-teal-50 font-bold">
                            {formatComparisonValue(row.after, row.format)}
                            {row.suffix ?? ''}
                          </span>
                          <span
                            className={`min-w-[54px] inline-flex items-center justify-end gap-0.5 font-semibold ${deltaClass}`}
                          >
                            {isPositive ? (
                              <ArrowUp className="w-3 h-3" />
                            ) : isNegative ? (
                              <ArrowDown className="w-3 h-3" />
                            ) : (
                              <Minus className="w-3 h-3" />
                            )}
                            <span>{formatDeltaLabel(row.delta, row.format)}</span>
                          </span>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            </div>

            {/* COLUMNA DERECHA (4 cols): SELECTOR DE COMPONENTES */}
            <div className="lg:col-span-4 flex flex-col gap-2.5">
              <div className="p-3 rounded-xl bg-[#041418]/90 border border-teal-500/25 flex flex-col h-full">
                <div className="flex items-center justify-between gap-2 mb-2">
                  <div>
                    <h3 className="text-xs font-bold tracking-wide text-teal-50 uppercase">
                      Componentes
                    </h3>
                    <p className="text-[11px] text-cyan-300/90">
                      {activeSlot
                        ? `Ranura activa: ${SLOT_TYPE_LABELS[activeSlot.slotType]}`
                        : 'Selecciona un chasis propio'}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setOnlyCompatibleComponents((v) => !v)}
                    className={`min-h-[34px] px-2.5 py-1 rounded-lg border text-[11px] font-semibold cursor-pointer transition-colors ${
                      onlyCompatibleComponents
                        ? 'bg-cyan-950/70 border-cyan-400/60 text-cyan-200'
                        : 'bg-[#031014] border-teal-500/30 text-teal-200/75'
                    }`}
                  >
                    {onlyCompatibleComponents ? 'Solo compatibles' : 'Ver los 18'}
                  </button>
                </div>

                <div className="flex flex-col gap-2 max-h-[520px] overflow-y-auto touch-scroll-y scifi-scroll pr-1">
                  {sortedComponentsWithEligibility.map(({ component, eligibility }) => {
                    const isInstalledHere = eligibility.alreadyInThisSlot;
                    const disabled = !eligibility.canInstall && !isInstalledHere;
                    return (
                      <div
                        key={component.id}
                        className={`p-2.5 rounded-lg border transition-colors ${
                          isInstalledHere
                            ? 'bg-cyan-950/75 border-cyan-400'
                            : eligibility.canInstall
                              ? 'bg-[#031014] border-teal-500/30 hover:border-cyan-400/60'
                              : 'bg-[#020a0d]/85 border-slate-800/80 opacity-80'
                        }`}
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div className="flex items-center gap-1.5 min-w-0">
                            <span className="text-cyan-300 shrink-0">
                              {renderSlotIcon(component.slotType)}
                            </span>
                            <span className="text-xs font-bold text-teal-50 truncate">
                              {component.name}
                            </span>
                          </div>
                          <span className="text-[11px] font-mono-tabular text-cyan-300 shrink-0">
                            {component.energyCost}⚡
                          </span>
                        </div>

                        <p className="mt-1 text-[11px] text-teal-200/70 leading-snug">
                          {component.description}
                        </p>

                        <div className="mt-2 flex items-center justify-between gap-2">
                          <div className="text-[10px] font-mono-tabular">
                            {isInstalledHere ? (
                              <span className="inline-flex items-center gap-1 text-emerald-300 font-semibold">
                                <Check className="w-3 h-3" /> Instalado en esta ranura
                              </span>
                            ) : !eligibility.owned ? (
                              <span className="inline-flex items-center gap-1 text-amber-300">
                                <Lock className="w-3 h-3" /> Bloqueado · {component.priceEstelas} Estelas
                              </span>
                            ) : eligibility.reason ? (
                              <span className="inline-flex items-center gap-1 text-rose-300">
                                <AlertTriangle className="w-3 h-3" /> {eligibility.reason}
                              </span>
                            ) : (
                              <span className="text-teal-300/80">
                                {SLOT_TYPE_LABELS[component.slotType]} · {component.rarity}
                              </span>
                            )}
                          </div>

                          {isInstalledHere && activeSlot ? (
                            <button
                              type="button"
                              onClick={() => handleClearSlot(activeSlot.slotId)}
                              className="min-h-[36px] px-2.5 py-1 rounded-md border border-rose-400/55 bg-rose-950/60 hover:bg-rose-900/60 text-rose-100 text-[11px] font-semibold cursor-pointer shrink-0"
                            >
                              Quitar
                            </button>
                          ) : (
                            <button
                              type="button"
                              disabled={disabled}
                              onClick={() => handleInstallComponent(component)}
                              className="min-h-[36px] px-3 py-1 rounded-md border border-cyan-400/60 bg-cyan-950/65 hover:bg-cyan-900/70 text-cyan-100 text-[11px] font-semibold disabled:opacity-35 disabled:pointer-events-none cursor-pointer shrink-0"
                            >
                              Instalar
                            </button>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            </div>
          </div>
        </div>

        {/* FEEDBACK Y PIE DE ACCIONES */}
        <div className="pt-3 border-t border-teal-500/25 shrink-0 flex flex-col gap-2.5">
          {feedback && (
            <div
              role="status"
              className={`px-3 py-2 rounded-lg border text-xs flex items-center gap-2 ${
                feedback.kind === 'SUCCESS'
                  ? 'bg-emerald-950/65 border-emerald-400/55 text-emerald-100'
                  : feedback.kind === 'ERROR'
                    ? 'bg-rose-950/70 border-rose-400/60 text-rose-100'
                    : 'bg-cyan-950/65 border-cyan-400/55 text-cyan-100'
              }`}
            >
              {feedback.kind === 'ERROR' ? (
                <AlertTriangle className="w-4 h-4 text-rose-300 shrink-0" />
              ) : feedback.kind === 'INFO' ? (
                <Lock className="w-4 h-4 text-cyan-300 shrink-0" />
              ) : (
                <Check className="w-4 h-4 text-emerald-300 shrink-0" />
              )}
              <span>{feedback.message}</span>
            </div>
          )}

          {draftValidation && !draftValidation.valid && !previewClassicMode && (
            <div className="px-3 py-1.5 rounded-lg bg-amber-950/55 border border-amber-400/45 text-[11px] text-amber-200 flex items-center gap-2">
              <AlertTriangle className="w-3.5 h-3.5 text-amber-300 shrink-0" />
              <span>{draftValidation.issues[0]?.message}</span>
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              {existingSavedPreset && (
                <button
                  type="button"
                  disabled={isSubmitting}
                  onClick={() => void handleDeletePreset(existingSavedPreset.id)}
                  className={`min-h-[44px] px-3 py-1.5 rounded-lg border text-xs font-semibold inline-flex items-center gap-1.5 transition-colors cursor-pointer ${
                    confirmDeleteId === existingSavedPreset.id
                      ? 'bg-rose-600 border-rose-300 text-white'
                      : 'bg-rose-950/55 border-rose-500/45 text-rose-200 hover:bg-rose-900/65'
                  }`}
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>
                    {confirmDeleteId === existingSavedPreset.id
                      ? 'Confirmar eliminación'
                      : 'Eliminar diseño'}
                  </span>
                </button>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {!previewClassicMode && (
                <>
                  <SciFiButton
                    size="sm"
                    tone="violet"
                    disabled={
                      isSubmitting ||
                      !draftPresetRecord ||
                      !draftValidation?.valid ||
                      (!existingSavedPreset && !canCreateNewPreset)
                    }
                    onClick={() => void handleSaveDraft()}
                    className="min-h-[44px]"
                  >
                    <Save className="w-3.5 h-3.5" />
                    <span>
                      {isGuestInCoop
                        ? existingSavedPreset
                          ? 'Actualizar (solo Offline)'
                          : 'Guardar (solo Offline)'
                        : existingSavedPreset
                          ? 'Actualizar diseño'
                          : 'Guardar diseño'}
                    </span>
                  </SciFiButton>

                  <SciFiButton
                    size="sm"
                    tone="mint"
                    disabled={
                      isSubmitting ||
                      isGuestInCoop ||
                      !draftPresetRecord ||
                      !draftValidation?.valid ||
                      (isDraftEquipped && !hasUnsavedChanges)
                    }
                    title={
                      isGuestInCoop
                        ? 'Inicia sesión con tu cuenta para equipar diseños MECA en Supervivencia Online Coop.'
                        : undefined
                    }
                    onClick={() => void handleEquipDraft()}
                    className="min-h-[44px]"
                  >
                    {isGuestInCoop ? (
                      <Lock className="w-3.5 h-3.5" />
                    ) : (
                      <Check className="w-3.5 h-3.5" />
                    )}
                    <span>
                      {isGuestInCoop
                        ? 'Solo cuentas en Coop'
                        : isDraftEquipped && !hasUnsavedChanges
                          ? 'Diseño equipado'
                          : 'Equipar diseño'}
                    </span>
                  </SciFiButton>
                </>
              )}

              <SciFiButton size="sm" onClick={onClose} className="min-h-[44px]">
                <span>Cerrar</span>
              </SciFiButton>
            </div>
          </div>
        </div>
      </SciFiPanel>
    </section>
  );
};
