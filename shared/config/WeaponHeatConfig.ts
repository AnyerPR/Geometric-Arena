import {
  EvolutionBranch,
  WeaponHeatConfigSpec,
} from '../types/SimulationTypes';

/**
 * Configuración base del sistema de calentamiento y sobrecarga térmica del cañón principal.
 * Valores iniciales:
 * - Temperatura máxima: 100%
 * - Calor por acción de disparo: 8 puntos
 * - Enfriamiento sin disparar: 18 puntos/seg
 * - Daño propio por sobrecarga: 8 HP
 */
export const BASE_WEAPON_HEAT_CONFIG: WeaponHeatConfigSpec = {
  profileLabel: 'Estándar Mk.I',
  maxTemperature: 100,
  heatPerShotAction: 8,
  coolingRatePerSecond: 18,
  overheatSelfDamage: 8,
  warmThreshold: 35,
  criticalThreshold: 75,
  devastatorHeatCost: 16,
};

/**
 * Devuelve una configuración térmica equilibrada según la rama y el nivel de evolución:
 * - Asalto: mejor velocidad de enfriamiento (recompensa ráfagas controladas; sigue sobrecalentándose si se abusa).
 * - Artillería: mayor acumulación de calor por disparo pesado.
 * - Defensa: mayor tolerancia térmica (menor calor por disparo y umbral crítico superior).
 * Todas las ramas pueden alcanzar 100% y sufrir sobrecarga térmica.
 */
export function resolveThermalConfigForEvolution(
  branch: EvolutionBranch,
  requiredLevel: number
): WeaponHeatConfigSpec {
  const tierIndex =
    requiredLevel >= 20
      ? 3
      : requiredLevel >= 15
        ? 2
        : requiredLevel >= 10
          ? 1
          : 0;

  switch (branch) {
    case 'ASSAULT': {
      const coolingByTier = [22, 24, 26, 28];
      const heatByTier = [7.8, 7.6, 7.4, 7.2];
      return {
        profileLabel: `Asalto · Refrigeración G${tierIndex + 1}`,
        maxTemperature: 100,
        heatPerShotAction: heatByTier[tierIndex],
        coolingRatePerSecond: coolingByTier[tierIndex],
        overheatSelfDamage: 8,
        warmThreshold: 35,
        criticalThreshold: 75,
        devastatorHeatCost: 16,
      };
    }
    case 'ARTILLERY': {
      const heatByTier = [13, 14, 15, 16];
      const coolingByTier = [17, 17.5, 18, 18.5];
      return {
        profileLabel: `Artillería · Alta Carga Térmica G${tierIndex + 1}`,
        maxTemperature: 100,
        heatPerShotAction: heatByTier[tierIndex],
        coolingRatePerSecond: coolingByTier[tierIndex],
        overheatSelfDamage: 8,
        warmThreshold: 35,
        criticalThreshold: 72,
        devastatorHeatCost: 16,
      };
    }
    case 'DEFENSE': {
      const heatByTier = [6.8, 6.5, 6.2, 6.0];
      const coolingByTier = [19, 20, 21, 22];
      const criticalByTier = [80, 82, 84, 85];
      return {
        profileLabel: `Defensa · Alta Tolerancia G${tierIndex + 1}`,
        maxTemperature: 100,
        heatPerShotAction: heatByTier[tierIndex],
        coolingRatePerSecond: coolingByTier[tierIndex],
        overheatSelfDamage: 8,
        warmThreshold: 40,
        criticalThreshold: criticalByTier[tierIndex],
        devastatorHeatCost: 16,
      };
    }
    default:
      return BASE_WEAPON_HEAT_CONFIG;
  }
}
