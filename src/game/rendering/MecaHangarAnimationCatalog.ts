/**
 * Catálogo puro y determinista de descriptores de animación del Hangar MECA UNION
 * (sin dependencias del DOM ni de Canvas, apto para cliente y pruebas Node).
 */

import {
  MECA_CHASSIS_CATALOG,
  MECA_COMPONENT_CATALOG,
  getMecaChassis,
  getMecaComponent,
} from '../../../shared/config/MecaCatalogConfig';
import type { MecaPurchaseItemKind } from '../../../shared/meca/MecaPersistence';
import type { MecaSlotType } from '../../../shared/meca/MecaTypes';
import {
  MECA_CHASSIS_VISUAL_STYLES,
  MECA_VISUAL_MODULE_SPECS,
} from './MecaRenderer';

export type MecaHangarAnimationCategory = 'CHASSIS' | MecaSlotType;

export interface MecaItemAnimationDescriptor {
  readonly itemKind: MecaPurchaseItemKind;
  readonly itemId: string;
  readonly category: MecaHangarAnimationCategory;
  readonly demoLabel: string;
  readonly cycleDurationMs: number;
  readonly accentHex: string;
  readonly visualKey: string;
}

/**
 * Devuelve el descriptor de animación dedicado para cualquier chasis o componente
 * del catálogo oficial MECA UNION (4 chasis + 18 componentes).
 */
export function getMecaItemAnimationDescriptor(
  itemKind: MecaPurchaseItemKind,
  itemId: string
): MecaItemAnimationDescriptor | null {
  if (itemKind === 'chassis') {
    const chassis = getMecaChassis(itemId);
    if (!chassis) return null;
    const style = MECA_CHASSIS_VISUAL_STYLES[chassis.id];
    if (!style) return null;
    return {
      itemKind: 'chassis',
      itemId: chassis.id,
      category: 'CHASSIS',
      demoLabel: 'Escaneo estructural y anclajes',
      cycleDurationMs: 4200,
      accentHex: style.accentHex,
      visualKey: style.silhouetteTag,
    };
  }

  const component = getMecaComponent(itemId);
  if (!component) return null;
  const spec = MECA_VISUAL_MODULE_SPECS[component.visualModuleId];
  if (!spec) return null;

  switch (component.slotType) {
    case 'WEAPON': {
      const cd = component.weaponSpec?.baseCooldownMs ?? 360;
      return {
        itemKind: 'component',
        itemId: component.id,
        category: 'WEAPON',
        demoLabel: 'Secuencia de disparo y retroceso',
        cycleDurationMs: Math.max(900, Math.round(cd * 2.4)),
        accentHex: spec.primaryHex,
        visualKey: spec.silhouetteKind,
      };
    }
    case 'THRUSTER':
      return {
        itemKind: 'component',
        itemId: component.id,
        category: 'THRUSTER',
        demoLabel: 'Encendido e impulso vectorial',
        cycleDurationMs: 2200,
        accentHex: spec.secondaryHex,
        visualKey: spec.silhouetteKind,
      };
    case 'ELECTRIC':
      return {
        itemKind: 'component',
        itemId: component.id,
        category: 'ELECTRIC',
        demoLabel:
          component.id === 'comp-electric-chain-capacitor'
            ? 'Descarga en cadena (3 nodos)'
            : 'Arco Tesla de proximidad',
        cycleDurationMs: Math.min(
          2600,
          Math.max(1500, component.subsystemBehavior?.cooldownMs ?? 2000)
        ),
        accentHex: spec.secondaryHex,
        visualKey: spec.silhouetteKind,
      };
    case 'MISSILE':
      return {
        itemKind: 'component',
        itemId: component.id,
        category: 'MISSILE',
        demoLabel:
          component.id === 'comp-missile-tactical-salvo'
            ? 'Fijación y salva táctica (×4)'
            : 'Fijación y lanzamiento guiado (×2)',
        cycleDurationMs: 2600,
        accentHex: spec.primaryHex,
        visualKey: spec.silhouetteKind,
      };
    case 'TURRET':
      return {
        itemKind: 'component',
        itemId: component.id,
        category: 'TURRET',
        demoLabel:
          component.id === 'comp-turret-orbital-drone'
            ? 'Órbita autónoma y cobertura láser'
            : 'Seguimiento rotatorio y disparo láser',
        cycleDurationMs: 2800,
        accentHex: spec.secondaryHex,
        visualKey: spec.silhouetteKind,
      };
    case 'DEFENSE':
      return {
        itemKind: 'component',
        itemId: component.id,
        category: 'DEFENSE',
        demoLabel:
          component.id === 'comp-defense-aux-shield'
            ? 'Activación de barrera auxiliar'
            : 'Pulso reactivo de blindaje ERA',
        cycleDurationMs: 2400,
        accentHex: spec.secondaryHex,
        visualKey: spec.silhouetteKind,
      };
    case 'SPECIAL':
      return {
        itemKind: 'component',
        itemId: component.id,
        category: 'SPECIAL',
        demoLabel:
          component.id === 'comp-special-cryo-sink'
            ? 'Ventilación térmica criogénica'
            : 'Pulso armónico de cadencia',
        cycleDurationMs: 2400,
        accentHex: spec.secondaryHex,
        visualKey: spec.silhouetteKind,
      };
    case 'UNIVERSAL':
      return {
        itemKind: 'component',
        itemId: component.id,
        category: 'UNIVERSAL',
        demoLabel:
          component.id === 'comp-universal-capacitor-core'
            ? 'Flujo de energía del condensador'
            : 'Alineación giroscópica de matriz',
        cycleDurationMs: 2400,
        accentHex: spec.secondaryHex,
        visualKey: spec.silhouetteKind,
      };
  }
}

/**
 * Verifica que los 4 chasis y los 18 componentes (22 ítems) cuenten con
 * animación dedicada verificable.
 */
export function verifyMecaAnimationCatalogCoverage(): {
  readonly totalItems: number;
  readonly coveredItems: number;
  readonly missingItemIds: readonly string[];
  readonly descriptors: readonly MecaItemAnimationDescriptor[];
} {
  const descriptors: MecaItemAnimationDescriptor[] = [];
  const missingItemIds: string[] = [];

  for (const chassis of MECA_CHASSIS_CATALOG) {
    const desc = getMecaItemAnimationDescriptor('chassis', chassis.id);
    if (!desc) missingItemIds.push(chassis.id);
    else descriptors.push(desc);
  }

  for (const component of MECA_COMPONENT_CATALOG) {
    const desc = getMecaItemAnimationDescriptor('component', component.id);
    if (!desc) missingItemIds.push(component.id);
    else descriptors.push(desc);
  }

  return {
    totalItems: MECA_CHASSIS_CATALOG.length + MECA_COMPONENT_CATALOG.length,
    coveredItems: descriptors.length,
    missingItemIds,
    descriptors,
  };
}
