import {
  ActiveTankRuntimeSpecs,
  BossSystemTelemetryState,
  EnemyArchetypeId,
  EnemyRadarPoint,
  PlayerAbilityState,
  PlayerEconomyTelemetryState,
  PlayerEvolutionState,
  PlayerParryState,
  PlayerWeaponHeatState,
  SafeZoneTelemetryState,
} from '../../../shared/types/SimulationTypes';

/**
 * Tipos estrictamente dependientes del cliente (controles de entrada, cámara,
 * dispositivos Gamepad/Touch y telemetría local hacia el HUD React).
 * No deben ser importados por el futuro servidor Node.js / Colyseus.
 */

export type ActiveInputMode = 'KEYBOARD_MOUSE' | 'TOUCH' | 'GAMEPAD';

export interface GamepadTelemetryState {
  readonly connected: boolean;
  readonly id: string | null;
  readonly activeInputMode: ActiveInputMode;
}

/**
 * Snapshot completo de entrada capturado por InputController en el cliente.
 * Incluye tanto entradas de combate/movimiento como atajos locales de UI (M, V, T, cancelar mando).
 */
export interface PlayerInputSnapshot {
  sequenceNumber: number;
  moveX: number; // -1..1 (digital o analógico)
  moveY: number; // -1..1 (digital o analógico)
  aimWorldX: number;
  aimWorldY: number;
  isPrimaryFirePressed: boolean;
  isPrimaryFireJustPressed?: boolean;
  isSecondaryFirePressed: boolean;
  isSpecialAbilityPressed: boolean;
  isSpecialAbilityJustPressed: boolean;
  isParryJustPressed: boolean;
  isStationInteractJustPressed: boolean;
  isAuxSlot1JustPressed: boolean;
  isAuxSlot2JustPressed: boolean;
  isSlot3UnarmedJustPressed?: boolean;
  isDodgeJustPressed?: boolean;
  isHeavyAttackJustPressed?: boolean;
  isKickJustPressed?: boolean;
  isReloadJustPressed?: boolean;
  isMinimapToggleJustPressed: boolean;
  isHudToggleJustPressed: boolean;
  isEvolutionTreeToggleJustPressed: boolean;
  isGamepadCancelJustPressed: boolean;
  timestamp: number;
}

/**
 * Telemetría completa enviada desde ArenaScene hacia la interfaz React del cliente.
 * Combina estado de simulación con propiedades exclusivas de cámara y dispositivos de entrada.
 */
export interface ArenaTelemetryState {
  positionX: number;
  positionY: number;
  velocityX: number;
  velocityY: number;
  speed: number;
  aimAngleDeg: number;
  worldWidth: number;
  worldHeight: number;
  activeWeaponName: string;
  weaponReady: boolean;
  shotsTriggered: number;
  activeProjectiles: number;
  enemyProjectilesActive: number;
  activePolygons: number;
  outerRegionPolygons: number;
  polygonsDestroyed: number;
  activeEnemies: number;
  enemiesDefeated: number;
  enemiesAlerted: number;
  enemyCountsByArchetype: Readonly<Record<EnemyArchetypeId, number>>;
  enemyRadarPoints: readonly EnemyRadarPoint[];
  safeZone: SafeZoneTelemetryState;
  boss: BossSystemTelemetryState;
  economy: PlayerEconomyTelemetryState;
  currentHp: number;
  maxHp: number;
  healthPercent: number;
  isDefeated: boolean;
  lastDamageTaken: number;
  lastDamageSourceName: string | null;
  level: number;
  currentLevelXp: number;
  xpRequiredForNextLevel: number;
  xpRemainingForNextLevel: number;
  totalXpAccumulated: number;
  levelProgressPercent: number;
  evolution: PlayerEvolutionState;
  ability: PlayerAbilityState;
  parry: PlayerParryState;
  weaponHeat: PlayerWeaponHeatState;
  runtimeSpecs: ActiveTankRuntimeSpecs;
  cameraZoom: number;
  cameraDefaultZoom: number;
  cameraWithinArenaBounds: boolean;
  inputDevice: GamepadTelemetryState;
}
