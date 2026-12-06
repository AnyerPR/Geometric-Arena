import {
  AuxiliarySkillSlotKey,
  BossArchetypeId,
  Vector2D,
} from '../types/SimulationTypes';

/**
 * Contratos base de protocolo preparados para la futura comunicación Cliente <-> Servidor (Fase 1+).
 * En Fase 0 este archivo solo define tipos y reglas de diseño confirmadas; no contiene
 * ninguna dependencia de Colyseus ni lógica de red activa.
 */

export type GameSessionMode = 'OFFLINE' | 'ONLINE_COOP';

/**
 * Reglas confirmadas para el modo Multijugador PvE Cooperativo.
 */
export interface OnlineCoopRulesSpec {
  readonly friendlyFireEnabled: false;
  readonly respawnDelayMs: number;
  readonly preserveProgressOnRespawn: true;
  readonly respawnInSafeZone: true;
}

export const ONLINE_COOP_RULES: OnlineCoopRulesSpec = {
  friendlyFireEnabled: false,
  respawnDelayMs: 5000,
  preserveProgressOnRespawn: true,
  respawnInSafeZone: true,
};

/**
 * Paquete mínimo de entrada de gameplay que el cliente enviará al servidor en modo Online.
 * Excluye explícitamente atajos locales de UI (minimapa M, HUD V, árbol T, cancelar modal).
 */
export interface ClientNetworkInputMessage {
  readonly sequenceNumber: number;
  readonly moveX: number;
  readonly moveY: number;
  readonly aimWorldX: number;
  readonly aimWorldY: number;
  readonly isPrimaryFirePressed: boolean;
  readonly isSecondaryFirePressed: boolean;
  readonly isSpecialAbilityPressed: boolean;
  readonly isSpecialAbilityJustPressed: boolean;
  readonly isParryJustPressed: boolean;
  readonly isStationInteractJustPressed: boolean;
  readonly isAuxSlot1JustPressed: boolean;
  readonly isAuxSlot2JustPressed: boolean;
  readonly timestamp: number;
}

export type ClientActionMessage =
  | {
      readonly type: 'SELECT_EVOLUTION';
      readonly evolutionId: string;
    }
  | {
      readonly type: 'STATION_REPAIR';
      readonly mode: 'PARTIAL' | 'FULL';
    }
  | {
      readonly type: 'STATION_BUY_SKILL';
      readonly skillId: string;
    }
  | {
      readonly type: 'EQUIP_AUX_SKILL';
      readonly slotKey: AuxiliarySkillSlotKey;
      readonly skillId: string | null;
    }
  | {
      readonly type: 'ACTIVATE_AUX_SKILL';
      readonly slotKey: AuxiliarySkillSlotKey;
    };

export type ServerFeedbackEvent =
  | {
      readonly type: 'SHOT_FIRED';
      readonly ownerId: string;
      readonly position: Vector2D;
      readonly angleRad: number;
    }
  | {
      readonly type: 'DAMAGE_APPLIED';
      readonly targetId: string;
      readonly position: Vector2D;
      readonly damage: number;
    }
  | {
      readonly type: 'PARRY_TRIGGERED';
      readonly playerId: string;
      readonly position: Vector2D;
      readonly pushedCount: number;
    }
  | {
      readonly type: 'OVERHEAT_EXPLOSION';
      readonly playerId: string;
      readonly position: Vector2D;
      readonly selfDamage: number;
    }
  | {
      readonly type: 'SAFE_ZONE_BLOCKED';
      readonly kind: 'ENEMY_PROJECTILE' | 'PLAYER_OUTBOUND' | 'ENEMY_ENTRY';
      readonly position: Vector2D;
    }
  | {
      readonly type: 'BOSS_VOICE_EVENT';
      readonly bossId: BossArchetypeId;
      readonly kind:
        | 'APPEARED'
        | 'ATTACK_TELEGRAPH'
        | 'FURY'
        | 'TAUNT'
        | 'DEFEATED';
      readonly attackId?: string;
    }
  | {
      readonly type: 'PLAYER_RESPAWNED';
      readonly playerId: string;
      readonly position: Vector2D;
    };
