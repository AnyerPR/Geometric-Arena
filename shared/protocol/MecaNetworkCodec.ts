/**
 * MECA UNION (Fase 6) — Códec compacto y determinista para sincronizar
 * ranuras MECA en Colyseus sin transmitir geometría completa por red.
 *
 * Formato canónico de `slotsCsv`:
 *   "slotId1:componentId1,slotId2:componentId2" (ordenado lexicográficamente por slotId).
 *
 * Tanto el servidor autoritativo como cada cliente usan este códec junto con
 * `MecaCatalogConfig`, `MecaStatResolver` y `MecaRenderer` para reconstruir
 * de forma determinista el vehículo modular exacto de cualquier jugador.
 */

import type { MecaPresetRecord, MecaPresetSlotEntry } from '../meca/MecaTypes';

const SLOT_ID_SAFE_PATTERN = /^[a-zA-Z0-9_-]{1,36}$/;
const COMPONENT_ID_SAFE_PATTERN = /^[a-zA-Z0-9_-]{1,64}$/;

/**
 * Codifica las asignaciones de ranuras de un diseño MECA en una cadena compacta y determinista.
 */
export function encodeMecaSlotsCsv(
  slots: readonly MecaPresetSlotEntry[]
): string {
  if (!slots || slots.length === 0) return '';
  return [...slots]
    .filter(
      (entry) =>
        SLOT_ID_SAFE_PATTERN.test(entry.slotId) &&
        COMPONENT_ID_SAFE_PATTERN.test(entry.componentId)
    )
    .sort((a, b) => a.slotId.localeCompare(b.slotId))
    .map((entry) => `${entry.slotId}:${entry.componentId}`)
    .join(',');
}

/**
 * Decodifica una cadena `slotsCsv` recibida del servidor en entradas tipadas de ranura.
 */
export function decodeMecaSlotsCsv(
  slotsCsv: string | null | undefined
): MecaPresetSlotEntry[] {
  if (!slotsCsv || typeof slotsCsv !== 'string') return [];
  const trimmed = slotsCsv.trim();
  if (trimmed.length === 0) return [];

  const result: MecaPresetSlotEntry[] = [];
  const seenSlots = new Set<string>();
  const pairs = trimmed.split(',');
  for (const pair of pairs) {
    const colonIdx = pair.indexOf(':');
    if (colonIdx <= 0) continue;
    const slotId = pair.slice(0, colonIdx).trim();
    const componentId = pair.slice(colonIdx + 1).trim();
    if (
      !SLOT_ID_SAFE_PATTERN.test(slotId) ||
      !COMPONENT_ID_SAFE_PATTERN.test(componentId) ||
      seenSlots.has(slotId)
    ) {
      continue;
    }
    seenSlots.add(slotId);
    result.push({ slotId, componentId });
  }
  return result;
}

/**
 * Reconstruye un `MecaPresetRecord` determinista a partir del estado compacto
 * sincronizado por el servidor para renderizado visual en cliente (sin confiar
 * en estadísticas enviadas por el cliente).
 */
export function reconstructPresetFromNetworkLoadout(params: {
  readonly active: boolean;
  readonly presetId: string;
  readonly presetName: string;
  readonly chassisId: string;
  readonly slotsCsv: string;
}): MecaPresetRecord | null {
  if (!params.active || !params.chassisId) return null;
  const slots = decodeMecaSlotsCsv(params.slotsCsv);
  return {
    id: params.presetId || 'meca-synced',
    name: params.presetName || 'MECA',
    chassisId: params.chassisId,
    slots,
    updatedAt: 0,
  };
}
