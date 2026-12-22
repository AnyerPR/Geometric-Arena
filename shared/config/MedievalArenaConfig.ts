/**
 * ARENA MEDIEVAL — CONFIGURACIÓN COMPARTIDA, PROGRESIÓN DE GLADIADOR Y CATÁLOGO DE ARMAS
 *
 * Módulo 100% puro (sin dependencias de Phaser ni DOM) compartido entre cliente React/Phaser
 * y servidor autoritativo Colyseus/Express.
 *
 * Reglas de aislamiento y balance:
 *  - Completamente independiente de los tanques espaciales y armas de PVP Espacial.
 *  - Cada subida de nivel otorga exactamente +1 punto de atributo.
 *  - Límites máximos estrictos por atributo y tope mínimo absoluto de cadencia (340 ms)
 *    para impedir invulnerabilidad o spam absurdo.
 *  - Todas las armas se balancean por estilo de combate (42–49 DPS base con ventajas y
 *    desventajas reales) para que la Lanza Básica gratuita siga siendo competitiva.
 */

export const MEDIEVAL_ROOM_NAME = 'medieval_arena_pvp' as const;

export const MEDIEVAL_MAX_PLAYERS = 2;
export const MEDIEVAL_TARGET_KILLS = 7;
export const MEDIEVAL_MATCH_DURATION_MS = 180_000; // 03:00 min
export const MEDIEVAL_PREMATCH_COUNTDOWN_MS = 3_000;
export const MEDIEVAL_RESPAWN_DELAY_MS = 2_400;
export const MEDIEVAL_SPAWN_PROTECTION_MS = 1_600;
export const MEDIEVAL_FIXED_TICK_MS = 1000 / 30;
export const MEDIEVAL_PATCH_RATE_MS = 33;

// Dimensiones del Coliseo Medieval (mundo + elipse interior de combate)
export const MEDIEVAL_ARENA_WIDTH = 1600;
export const MEDIEVAL_ARENA_HEIGHT = 1120;
export const MEDIEVAL_COLISEUM_CENTER_X = MEDIEVAL_ARENA_WIDTH / 2; // 800
export const MEDIEVAL_COLISEUM_CENTER_Y = MEDIEVAL_ARENA_HEIGHT / 2; // 560
export const MEDIEVAL_COMBAT_RX = 560; // Semieje X del suelo de combate
export const MEDIEVAL_COMBAT_RY = 370; // Semieje Y del suelo de combate

export const MEDIEVAL_GLADIATOR_RADIUS = 24;
export const MEDIEVAL_BASE_MOVE_SPEED = 248; // px/s
export const MEDIEVAL_BLOCKING_MOVE_MULTIPLIER = 0.56;
export const MEDIEVAL_ATTACKING_MOVE_MULTIPLIER = 0.62;
export const MEDIEVAL_STAGGER_MOVE_MULTIPLIER = 0.65;
export const MEDIEVAL_KNOCKBACK_DECAY_PER_SEC = 9.5;

// Defensa / Escudo activo
export const MEDIEVAL_GUARD_MAX_STAMINA = 100;
export const MEDIEVAL_GUARD_DRAIN_PER_SEC = 16;
export const MEDIEVAL_GUARD_REGEN_PER_SEC = 24;
export const MEDIEVAL_GUARD_REGEN_DELAY_MS = 650;
export const MEDIEVAL_GUARD_BLOCK_HALF_ANGLE_RAD = (78 * Math.PI) / 180;
export const MEDIEVAL_GUARD_BLOCK_DAMAGE_REDUCTION = 0.55; // 55% menos daño al bloquear de frente
export const MEDIEVAL_GUARD_BREAK_STUN_MS = 950;
export const MEDIEVAL_GUARD_MIN_STAMINA_TO_RAISE = 12;

// Red y seguridad de entradas (mismo rigor anti-deriva que PVP Online)
export const MEDIEVAL_NETWORK_CONFIG = {
  inputSendIntervalMs: 33,
  inputIdleKeepaliveMs: 120,
  stopConfirmDelayMs: 65,
  inputWatchdogTimeoutMs: 420,
  pingIntervalMs: 1500,
  reconnectionGraceSeconds: 15,
} as const;

// ============================================================================
// PROGRESIÓN INDEPENDIENTE DEL GLADIADOR Y LÍMITES DE ATRIBUTOS
// ============================================================================

export const MEDIEVAL_GLADIATOR_MAX_LEVEL = 30;
export const MEDIEVAL_ATTRIBUTE_POINTS_PER_LEVEL = 1;
export const MEDIEVAL_MAX_POINTS_PER_ATTRIBUTE = 15;
export const MEDIEVAL_MIN_ATTACK_COOLDOWN_MS = 340; // Tope mínimo absoluto de cadencia

export const MEDIEVAL_BASE_HP = 140;
export const MEDIEVAL_HP_PER_VITALITY_POINT = 6; // Máx +90 HP (230 HP total)
export const MEDIEVAL_ATTACK_PCT_PER_POINT = 0.02; // +2.0% daño por punto (máx +30%)
export const MEDIEVAL_DEFENSE_PCT_PER_POINT = 0.016; // +1.6% reducción por punto (máx 24%)
export const MEDIEVAL_MAX_PASSIVE_DEFENSE_REDUCTION = 0.24;
export const MEDIEVAL_ATTACK_SPEED_PCT_PER_POINT = 0.015; // -1.5% cooldown por punto (máx -22.5%, sujeto a mínimo)

export type MedievalAttributeKey =
  | 'vitality'
  | 'attack'
  | 'defense'
  | 'attackSpeed';

export const MEDIEVAL_ATTRIBUTE_ORDER: readonly MedievalAttributeKey[] = [
  'vitality',
  'attack',
  'defense',
  'attackSpeed',
];

export interface MedievalAttributeSpec {
  readonly key: MedievalAttributeKey;
  readonly label: string;
  readonly shortLabel: string;
  readonly description: string;
  readonly perPointLabel: string;
  readonly maxPoints: number;
  readonly maxBonusLabel: string;
  readonly accentHex: string;
}

export const MEDIEVAL_ATTRIBUTE_SPECS: Readonly<
  Record<MedievalAttributeKey, MedievalAttributeSpec>
> = {
  vitality: {
    key: 'vitality',
    label: 'Vida',
    shortLabel: 'VIDA',
    description: 'Aumenta la salud máxima del gladiador en la arena medieval.',
    perPointLabel: `+${MEDIEVAL_HP_PER_VITALITY_POINT} HP`,
    maxPoints: MEDIEVAL_MAX_POINTS_PER_ATTRIBUTE,
    maxBonusLabel: `+${MEDIEVAL_HP_PER_VITALITY_POINT * MEDIEVAL_MAX_POINTS_PER_ATTRIBUTE} HP (máx. ${MEDIEVAL_BASE_HP + MEDIEVAL_HP_PER_VITALITY_POINT * MEDIEVAL_MAX_POINTS_PER_ATTRIBUTE})`,
    accentHex: '#34d399',
  },
  attack: {
    key: 'attack',
    label: 'Ataque',
    shortLabel: 'ATAQUE',
    description: 'Incrementa moderadamente el daño infligido con armas medievales.',
    perPointLabel: '+2.0% daño',
    maxPoints: MEDIEVAL_MAX_POINTS_PER_ATTRIBUTE,
    maxBonusLabel: '+30% daño máx.',
    accentHex: '#f87171',
  },
  defense: {
    key: 'defense',
    label: 'Defensa',
    shortLabel: 'DEFENSA',
    description: 'Reduce moderadamente el daño recibido sin volver al gladiador invulnerable.',
    perPointLabel: '+1.6% mitigación',
    maxPoints: MEDIEVAL_MAX_POINTS_PER_ATTRIBUTE,
    maxBonusLabel: '24% mitigación máx.',
    accentHex: '#60a5fa',
  },
  attackSpeed: {
    key: 'attackSpeed',
    label: 'Velocidad de Ataque',
    shortLabel: 'VEL. ATAQUE',
    description: 'Reduce ligeramente el intervalo entre golpes respetando el tope mínimo de cadencia.',
    perPointLabel: '-1.5% enfriamiento',
    maxPoints: MEDIEVAL_MAX_POINTS_PER_ATTRIBUTE,
    maxBonusLabel: '-22.5% (mín. 340 ms)',
    accentHex: '#fbbf24',
  },
};

export interface GladiatorAttributeAllocation {
  readonly vitality: number;
  readonly attack: number;
  readonly defense: number;
  readonly attackSpeed: number;
}

export type GladiatorColorId = 'RED' | 'GREEN' | 'PURPLE' | 'YELLOW';

export interface GladiatorColorSpec {
  readonly id: GladiatorColorId;
  readonly label: string;
  readonly hex: string;
  readonly number: number;
  readonly bodyAssetPath: string;
  readonly handAssetPath: string;
}

export const GLADIATOR_COLORS: readonly GladiatorColorSpec[] = [
  {
    id: 'RED',
    label: 'Legión Carmesí',
    hex: '#ef4444',
    number: 0xef4444,
    bodyAssetPath: '/assets/aistudio/red_character_5d6191f3.png',
    handAssetPath: '/assets/aistudio/red_hand_dc8da585.png',
  },
  {
    id: 'GREEN',
    label: 'Guardia Esmeralda',
    hex: '#22c55e',
    number: 0x22c55e,
    bodyAssetPath: '/assets/aistudio/green_character_7363e216.png',
    handAssetPath: '/assets/aistudio/green_hand_6ab66810.png',
  },
  {
    id: 'PURPLE',
    label: 'Orden Imperial',
    hex: '#a855f7',
    number: 0xa855f7,
    bodyAssetPath: '/assets/aistudio/purple_character_82957e70.png',
    handAssetPath: '/assets/aistudio/purple_hand_0c7893c1.png',
  },
  {
    id: 'YELLOW',
    label: 'Corona Solar',
    hex: '#eab308',
    number: 0xeab308,
    bodyAssetPath: '/assets/aistudio/yellow_character_dea727c1.png',
    handAssetPath: '/assets/aistudio/yellow_hand_02cea25e.png',
  },
];

export const GLADIATOR_COLOR_BY_ID: Readonly<
  Record<GladiatorColorId, GladiatorColorSpec>
> = Object.fromEntries(GLADIATOR_COLORS.map((c) => [c.id, c])) as Record<
  GladiatorColorId,
  GladiatorColorSpec
>;

export function isValidGladiatorColorId(raw: unknown): raw is GladiatorColorId {
  return (
    raw === 'RED' || raw === 'GREEN' || raw === 'PURPLE' || raw === 'YELLOW'
  );
}

// ============================================================================
// CATÁLOGO DE ARMAS MEDIEVALES (EQUILIBRADO Y SIN PAY-TO-WIN)
// ============================================================================

export type MedievalWeaponId =
  | 'SPEAR_BASIC'
  | 'SWORD_IRON'
  | 'DAGGER_GLADIATOR'
  | 'BATTLE_AXE'
  | 'WAR_MACE'
  | 'GREATSWORD'
  | 'ROYAL_HALBERD';

export type MedievalAttackStyle = 'THRUST' | 'SLASH' | 'JAB' | 'CLEAVE' | 'SMASH' | 'SWEEP';

export interface MedievalWeaponSpec {
  readonly id: MedievalWeaponId;
  readonly name: string;
  readonly subtitle: string;
  readonly description: string;
  readonly traitLabel: string;
  readonly priceEstelas: number;
  readonly isStarterFree: boolean;
  readonly rarity: 'INICIAL' | 'COMÚN' | 'RARO' | 'ÉPICO' | 'LEGENDARIO';
  readonly accentHex: string;
  readonly tintColor: number;
  readonly assetPath: string;
  readonly textureKey: string;
  readonly shieldAssetPath: string;
  readonly attackStyle: MedievalAttackStyle;
  readonly baseDamage: number;
  readonly reachPx: number;
  readonly arcDeg: number;
  readonly baseCooldownMs: number;
  readonly minCooldownMs: number;
  readonly windupMs: number;
  readonly activeMs: number;
  readonly recoveryMs: number;
  readonly knockbackSpeed: number;
  readonly guardDamage: number;
  readonly moveSpeedMultiplier: number;
  readonly staggerOnHitMs: number;
  readonly spriteScale: number;
}

export const DEFAULT_MEDIEVAL_WEAPON_ID: MedievalWeaponId = 'SPEAR_BASIC';

export const MEDIEVAL_WEAPONS_CATALOG: readonly MedievalWeaponSpec[] = [
  {
    id: 'SPEAR_BASIC',
    name: 'Lanza Básica',
    subtitle: 'Arma Inicial de Gladiador',
    description:
      'Lanza equilibrada de alcance medio-largo y estocada precisa. Competitiva en manos expertas para mantener distancia.',
    traitLabel: 'Estocada precisa · Alcance seguro',
    priceEstelas: 0,
    isStarterFree: true,
    rarity: 'INICIAL',
    accentHex: '#d6d3d1',
    tintColor: 0xe7e5e4,
    assetPath: '/assets/aistudio/weapon_spear_e9fe0e7a.png',
    textureKey: 'med-weapon-spear',
    shieldAssetPath: '/assets/aistudio/shield_curved_85c236db.png',
    attackStyle: 'THRUST',
    baseDamage: 26,
    reachPx: 104,
    arcDeg: 46,
    baseCooldownMs: 580,
    minCooldownMs: 420,
    windupMs: 110,
    activeMs: 120,
    recoveryMs: 145,
    knockbackSpeed: 160,
    guardDamage: 22,
    moveSpeedMultiplier: 1.0,
    staggerOnHitMs: 0,
    spriteScale: 1.12,
  },
  {
    id: 'SWORD_IRON',
    name: 'Espada de Acero',
    subtitle: 'Hoja Versátil de Arena',
    description:
      'Tajo horizontal amplio con recuperación ágil. Menor alcance que la lanza, pero excelente para duelos cerrados.',
    traitLabel: 'Tajo amplio 104° · Recuperación ágil',
    priceEstelas: 650,
    isStarterFree: false,
    rarity: 'COMÚN',
    accentHex: '#93c5fd',
    tintColor: 0xdbeafe,
    assetPath: '/assets/aistudio/weapon_sword_10a9ebf2.png',
    textureKey: 'med-weapon-sword',
    shieldAssetPath: '/assets/aistudio/shield_curved_85c236db.png',
    attackStyle: 'SLASH',
    baseDamage: 25,
    reachPx: 82,
    arcDeg: 104,
    baseCooldownMs: 510,
    minCooldownMs: 375,
    windupMs: 95,
    activeMs: 115,
    recoveryMs: 125,
    knockbackSpeed: 135,
    guardDamage: 20,
    moveSpeedMultiplier: 1.03,
    staggerOnHitMs: 0,
    spriteScale: 1.0,
  },
  {
    id: 'DAGGER_GLADIATOR',
    name: 'Daga de Gladiador',
    subtitle: 'Hoja Ligera de Presión',
    description:
      'Cadencia veloz y movilidad superior para acosar de cerca. Exige entrar en corto alcance y sacrifica daño por golpe.',
    traitLabel: '+7% movilidad · Estocadas rápidas',
    priceEstelas: 850,
    isStarterFree: false,
    rarity: 'RARO',
    accentHex: '#6ee7b7',
    tintColor: 0xd1fae5,
    assetPath: '/assets/aistudio/weapon_dagger_bfce3f9b.png',
    textureKey: 'med-weapon-dagger',
    shieldAssetPath: '/assets/aistudio/shield_curved_85c236db.png',
    attackStyle: 'JAB',
    baseDamage: 18,
    reachPx: 64,
    arcDeg: 68,
    baseCooldownMs: 395,
    minCooldownMs: MEDIEVAL_MIN_ATTACK_COOLDOWN_MS,
    windupMs: 65,
    activeMs: 90,
    recoveryMs: 95,
    knockbackSpeed: 90,
    guardDamage: 14,
    moveSpeedMultiplier: 1.07,
    staggerOnHitMs: 0,
    spriteScale: 0.88,
  },
  {
    id: 'BATTLE_AXE',
    name: 'Hacha de Combate',
    subtitle: 'Doble Filo Rompe-Escudos',
    description:
      'Golpe contundente que castiga severamente la guardia enemiga. Su preparación y recuperación dejan ventanas de contraataque.',
    traitLabel: 'Rompe-guardia pesado · Alto daño',
    priceEstelas: 1250,
    isStarterFree: false,
    rarity: 'RARO',
    accentHex: '#fca5a5',
    tintColor: 0xfecaca,
    assetPath: '/assets/aistudio/weapon_axe_double_9519e13d.png',
    textureKey: 'med-weapon-axe-double',
    shieldAssetPath: '/assets/aistudio/shield_straight_461f37c4.png',
    attackStyle: 'CLEAVE',
    baseDamage: 34,
    reachPx: 86,
    arcDeg: 96,
    baseCooldownMs: 740,
    minCooldownMs: 530,
    windupMs: 165,
    activeMs: 130,
    recoveryMs: 215,
    knockbackSpeed: 210,
    guardDamage: 38,
    moveSpeedMultiplier: 0.96,
    staggerOnHitMs: 0,
    spriteScale: 1.08,
  },
  {
    id: 'WAR_MACE',
    name: 'Maza de Guerra',
    subtitle: 'Martillo de Impacto Sísmico',
    description:
      'Impacto demoledor con fuerte empuje, gran presión sobre escudos y breve aturdimiento de movimiento al conectar.',
    traitLabel: 'Empuje máximo · Ralentiza 0.4s al golpear',
    priceEstelas: 1650,
    isStarterFree: false,
    rarity: 'ÉPICO',
    accentHex: '#fcd34d',
    tintColor: 0xfef3c7,
    assetPath: '/assets/aistudio/weapon_hammer_a01eeee2.png',
    textureKey: 'med-weapon-hammer',
    shieldAssetPath: '/assets/aistudio/shield_straight_461f37c4.png',
    attackStyle: 'SMASH',
    baseDamage: 36,
    reachPx: 78,
    arcDeg: 88,
    baseCooldownMs: 790,
    minCooldownMs: 560,
    windupMs: 180,
    activeMs: 125,
    recoveryMs: 230,
    knockbackSpeed: 265,
    guardDamage: 42,
    moveSpeedMultiplier: 0.95,
    staggerOnHitMs: 420,
    spriteScale: 1.08,
  },
  {
    id: 'GREATSWORD',
    name: 'Espada Pesada',
    subtitle: 'Mandoble de Barrido Amplio',
    description:
      'Hoja monumental de enorme arco y daño por golpe. Su peso reduce la velocidad de desplazamiento y exige precisión en el tiempo.',
    traitLabel: 'Barrido 122° · Máximo daño por impacto',
    priceEstelas: 2200,
    isStarterFree: false,
    rarity: 'ÉPICO',
    accentHex: '#c4b5fd',
    tintColor: 0xede9fe,
    assetPath: '/assets/aistudio/weapon_longsword_5d435288.png',
    textureKey: 'med-weapon-longsword',
    shieldAssetPath: '/assets/aistudio/shield_straight_461f37c4.png',
    attackStyle: 'SWEEP',
    baseDamage: 39,
    reachPx: 108,
    arcDeg: 122,
    baseCooldownMs: 880,
    minCooldownMs: 620,
    windupMs: 210,
    activeMs: 145,
    recoveryMs: 265,
    knockbackSpeed: 235,
    guardDamage: 36,
    moveSpeedMultiplier: 0.92,
    staggerOnHitMs: 180,
    spriteScale: 1.18,
  },
  {
    id: 'ROYAL_HALBERD',
    name: 'Alabarda Real',
    subtitle: 'Asta Imperial del Coliseo',
    description:
      'El mayor alcance cuerpo a cuerpo de la arena. Controla el espacio desde lejos, pero sufre recuperación pesada si el rival acorta distancia.',
    traitLabel: 'Alcance máximo 122 px · Control de zona',
    priceEstelas: 2600,
    isStarterFree: false,
    rarity: 'LEGENDARIO',
    accentHex: '#f59e0b',
    tintColor: 0xfde68a,
    assetPath: '/assets/aistudio/weapon_pole_dcef42bd.png',
    textureKey: 'med-weapon-pole',
    shieldAssetPath: '/assets/aistudio/shield_curved_85c236db.png',
    attackStyle: 'THRUST',
    baseDamage: 32,
    reachPx: 122,
    arcDeg: 56,
    baseCooldownMs: 760,
    minCooldownMs: 540,
    windupMs: 175,
    activeMs: 135,
    recoveryMs: 225,
    knockbackSpeed: 195,
    guardDamage: 28,
    moveSpeedMultiplier: 0.94,
    staggerOnHitMs: 0,
    spriteScale: 1.24,
  },
];

export const MEDIEVAL_WEAPONS_BY_ID: Readonly<
  Record<MedievalWeaponId, MedievalWeaponSpec>
> = Object.fromEntries(
  MEDIEVAL_WEAPONS_CATALOG.map((w) => [w.id, w])
) as Record<MedievalWeaponId, MedievalWeaponSpec>;

export function isValidMedievalWeaponId(raw: unknown): raw is MedievalWeaponId {
  return typeof raw === 'string' && raw in MEDIEVAL_WEAPONS_BY_ID;
}

export function getMedievalWeaponSpec(
  weaponId: string | null | undefined
): MedievalWeaponSpec {
  if (weaponId && isValidMedievalWeaponId(weaponId)) {
    return MEDIEVAL_WEAPONS_BY_ID[weaponId];
  }
  return MEDIEVAL_WEAPONS_BY_ID[DEFAULT_MEDIEVAL_WEAPON_ID];
}

// ============================================================================
// PERFIL PERSISTENTE DEL GLADIADOR POR CUENTA
// ============================================================================

export interface AccountGladiatorProfile {
  readonly name: string;
  readonly colorId: GladiatorColorId;
  readonly level: number;
  readonly xp: number;
  readonly totalXp: number;
  readonly availableAttributePoints: number;
  readonly attributes: GladiatorAttributeAllocation;
  readonly ownedWeaponIds: readonly MedievalWeaponId[];
  readonly equippedWeaponId: MedievalWeaponId;
  readonly wins: number;
  readonly losses: number;
  readonly draws: number;
  readonly kills: number;
  readonly deaths: number;
  readonly matchesPlayed: number;
}

export function calculateGladiatorXpForNextLevel(level: number): number {
  const safeLevel = Math.max(1, Math.min(MEDIEVAL_GLADIATOR_MAX_LEVEL, Math.floor(level)));
  return 100 + (safeLevel - 1) * 45;
}

export function sanitizeGladiatorName(raw: unknown, fallback = 'Gladiador'): string {
  if (typeof raw !== 'string') return fallback;
  const cleaned = raw
    .replace(/[^\p{L}\p{N}\s_-]/gu, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 18);
  return cleaned.length >= 2 ? cleaned : fallback;
}

export function createInitialGladiatorProfile(
  defaultName = 'Gladiador'
): AccountGladiatorProfile {
  return {
    name: sanitizeGladiatorName(defaultName, 'Gladiador'),
    colorId: 'RED',
    level: 1,
    xp: 0,
    totalXp: 0,
    availableAttributePoints: 0,
    attributes: {
      vitality: 0,
      attack: 0,
      defense: 0,
      attackSpeed: 0,
    },
    ownedWeaponIds: [DEFAULT_MEDIEVAL_WEAPON_ID],
    equippedWeaponId: DEFAULT_MEDIEVAL_WEAPON_ID,
    wins: 0,
    losses: 0,
    draws: 0,
    kills: 0,
    deaths: 0,
    matchesPlayed: 0,
  };
}

function toSafeInt(val: unknown, min: number, max: number, fallback: number): number {
  if (typeof val !== 'number' || !Number.isFinite(val)) return fallback;
  return Math.max(min, Math.min(max, Math.floor(val)));
}

/**
 * Normaliza y valida estrictamente el perfil del gladiador al leer/escribir
 * desde Firestore o memoria: garantiza que la Lanza Básica siempre exista,
 * que los puntos gastados + disponibles nunca superen el máximo permitido por nivel,
 * y que ningún atributo supere `MEDIEVAL_MAX_POINTS_PER_ATTRIBUTE`.
 */
export function normalizeGladiatorProfile(
  raw: Partial<AccountGladiatorProfile> | null | undefined,
  fallbackName = 'Gladiador'
): AccountGladiatorProfile {
  const base = createInitialGladiatorProfile(fallbackName);
  if (!raw || typeof raw !== 'object') {
    return base;
  }

  const level = toSafeInt(raw.level, 1, MEDIEVAL_GLADIATOR_MAX_LEVEL, 1);
  const xpReq = calculateGladiatorXpForNextLevel(level);
  const xp = level >= MEDIEVAL_GLADIATOR_MAX_LEVEL ? 0 : toSafeInt(raw.xp, 0, xpReq - 1, 0);
  const totalXp = toSafeInt(raw.totalXp, xp, 10_000_000, xp);

  const rawAttr = (raw.attributes ?? {}) as Partial<GladiatorAttributeAllocation>;
  let vitality = toSafeInt(rawAttr.vitality, 0, MEDIEVAL_MAX_POINTS_PER_ATTRIBUTE, 0);
  let attack = toSafeInt(rawAttr.attack, 0, MEDIEVAL_MAX_POINTS_PER_ATTRIBUTE, 0);
  let defense = toSafeInt(rawAttr.defense, 0, MEDIEVAL_MAX_POINTS_PER_ATTRIBUTE, 0);
  let attackSpeed = toSafeInt(rawAttr.attackSpeed, 0, MEDIEVAL_MAX_POINTS_PER_ATTRIBUTE, 0);

  // Garantizar consistencia matemática: puntos gastados <= puntos totales ganados por nivel
  const totalEarnedPoints = (level - 1) * MEDIEVAL_ATTRIBUTE_POINTS_PER_LEVEL;
  let spent = vitality + attack + defense + attackSpeed;
  if (spent > totalEarnedPoints) {
    let overflow = spent - totalEarnedPoints;
    const reduce = (v: number): number => {
      const cut = Math.min(v, overflow);
      overflow -= cut;
      return v - cut;
    };
    attackSpeed = reduce(attackSpeed);
    defense = reduce(defense);
    attack = reduce(attack);
    vitality = reduce(vitality);
    spent = vitality + attack + defense + attackSpeed;
  }

  const maxAvailable = Math.max(0, totalEarnedPoints - spent);
  const availableAttributePoints = toSafeInt(
    raw.availableAttributePoints,
    0,
    maxAvailable,
    maxAvailable
  );

  const ownedSet = new Set<MedievalWeaponId>([DEFAULT_MEDIEVAL_WEAPON_ID]);
  if (Array.isArray(raw.ownedWeaponIds)) {
    for (const id of raw.ownedWeaponIds) {
      if (isValidMedievalWeaponId(id)) {
        ownedSet.add(id);
      }
    }
  }
  const ownedWeaponIds = Array.from(ownedSet);
  const equippedWeaponId =
    isValidMedievalWeaponId(raw.equippedWeaponId) &&
    ownedSet.has(raw.equippedWeaponId)
      ? raw.equippedWeaponId
      : DEFAULT_MEDIEVAL_WEAPON_ID;

  return {
    name: sanitizeGladiatorName(raw.name, fallbackName),
    colorId: isValidGladiatorColorId(raw.colorId) ? raw.colorId : 'RED',
    level,
    xp,
    totalXp,
    availableAttributePoints,
    attributes: {
      vitality,
      attack,
      defense,
      attackSpeed,
    },
    ownedWeaponIds,
    equippedWeaponId,
    wins: toSafeInt(raw.wins, 0, 1_000_000, 0),
    losses: toSafeInt(raw.losses, 0, 1_000_000, 0),
    draws: toSafeInt(raw.draws, 0, 1_000_000, 0),
    kills: toSafeInt(raw.kills, 0, 10_000_000, 0),
    deaths: toSafeInt(raw.deaths, 0, 10_000_000, 0),
    matchesPlayed: toSafeInt(raw.matchesPlayed, 0, 1_000_000, 0),
  };
}

/**
 * Aplica experiencia al gladiador en servidor y otorga exactamente +1 punto de atributo
 * por cada subida de nivel hasta `MEDIEVAL_GLADIATOR_MAX_LEVEL`.
 */
export function applyGladiatorXpGain(
  profile: AccountGladiatorProfile,
  xpGainRaw: number
): {
  readonly profile: AccountGladiatorProfile;
  readonly xpGranted: number;
  readonly levelsGained: number;
  readonly pointsGained: number;
} {
  const safeXp = Math.max(0, Math.floor(Number.isFinite(xpGainRaw) ? xpGainRaw : 0));
  if (safeXp === 0) {
    return { profile, xpGranted: 0, levelsGained: 0, pointsGained: 0 };
  }

  let level = profile.level;
  let xp = profile.xp + safeXp;
  const totalXp = profile.totalXp + safeXp;
  let levelsGained = 0;

  while (level < MEDIEVAL_GLADIATOR_MAX_LEVEL) {
    const req = calculateGladiatorXpForNextLevel(level);
    if (xp < req) break;
    xp -= req;
    level += 1;
    levelsGained += 1;
  }

  if (level >= MEDIEVAL_GLADIATOR_MAX_LEVEL) {
    xp = 0;
  }

  const pointsGained = levelsGained * MEDIEVAL_ATTRIBUTE_POINTS_PER_LEVEL;

  return {
    profile: {
      ...profile,
      level,
      xp,
      totalXp,
      availableAttributePoints: profile.availableAttributePoints + pointsGained,
    },
    xpGranted: safeXp,
    levelsGained,
    pointsGained,
  };
}

// ============================================================================
// CÁLCULO DETERMINISTA DE ESTADÍSTICAS DE COMBATE
// ============================================================================

export interface GladiatorDerivedCombatStats {
  readonly maxHp: number;
  readonly damagePerHit: number;
  readonly attackMultiplier: number;
  readonly defenseReduction: number; // 0 .. 0.24
  readonly attackCooldownMs: number; // >= max(weapon.minCooldownMs, 340)
  readonly attacksPerSecond: number;
  readonly reachPx: number;
  readonly arcDeg: number;
  readonly moveSpeedPxPerSec: number;
  readonly recoveryMs: number;
  readonly windupMs: number;
  readonly activeMs: number;
}

export function computeGladiatorDerivedStats(
  attributes: GladiatorAttributeAllocation,
  weaponId: MedievalWeaponId
): GladiatorDerivedCombatStats {
  const weapon = getMedievalWeaponSpec(weaponId);
  const vit = toSafeInt(attributes.vitality, 0, MEDIEVAL_MAX_POINTS_PER_ATTRIBUTE, 0);
  const atk = toSafeInt(attributes.attack, 0, MEDIEVAL_MAX_POINTS_PER_ATTRIBUTE, 0);
  const def = toSafeInt(attributes.defense, 0, MEDIEVAL_MAX_POINTS_PER_ATTRIBUTE, 0);
  const spd = toSafeInt(attributes.attackSpeed, 0, MEDIEVAL_MAX_POINTS_PER_ATTRIBUTE, 0);

  const maxHp = MEDIEVAL_BASE_HP + vit * MEDIEVAL_HP_PER_VITALITY_POINT;
  const attackMultiplier = 1 + atk * MEDIEVAL_ATTACK_PCT_PER_POINT;
  const damagePerHit = Math.max(1, Math.round(weapon.baseDamage * attackMultiplier));
  const defenseReduction = Math.min(
    MEDIEVAL_MAX_PASSIVE_DEFENSE_REDUCTION,
    def * MEDIEVAL_DEFENSE_PCT_PER_POINT
  );

  const rawCooldown = Math.round(
    weapon.baseCooldownMs * (1 - spd * MEDIEVAL_ATTACK_SPEED_PCT_PER_POINT)
  );
  const hardFloor = Math.max(MEDIEVAL_MIN_ATTACK_COOLDOWN_MS, weapon.minCooldownMs);
  const attackCooldownMs = Math.max(hardFloor, rawCooldown);

  const attacksPerSecond = Math.round((1000 / attackCooldownMs) * 100) / 100;
  const moveSpeedPxPerSec = Math.round(
    MEDIEVAL_BASE_MOVE_SPEED * weapon.moveSpeedMultiplier
  );

  return {
    maxHp,
    damagePerHit,
    attackMultiplier,
    defenseReduction,
    attackCooldownMs,
    attacksPerSecond,
    reachPx: weapon.reachPx,
    arcDeg: weapon.arcDeg,
    moveSpeedPxPerSec,
    recoveryMs: weapon.recoveryMs,
    windupMs: weapon.windupMs,
    activeMs: weapon.activeMs,
  };
}

// ============================================================================
// OBSTÁCULOS Y PUNTOS DE APARICIÓN DEL COLISEO MEDIEVAL
// ============================================================================

export interface MedievalArenaObstacleSpec {
  readonly id: string;
  readonly kind: 'PILLAR' | 'BARRELS' | 'BRAZIER';
  readonly x: number;
  readonly y: number;
  readonly radius: number;
}

/**
 * Obstáculos físicos simétricos dentro del coliseo (4 pilares/brazos tácticos
 * cerca de los cuadrantes exteriores, dejando el centro libre para duelos directos).
 */
export const MEDIEVAL_ARENA_OBSTACLES: readonly MedievalArenaObstacleSpec[] = [
  { id: 'pillar-nw', kind: 'PILLAR', x: 545, y: 390, radius: 34 },
  { id: 'pillar-ne', kind: 'PILLAR', x: 1055, y: 390, radius: 34 },
  { id: 'pillar-sw', kind: 'PILLAR', x: 545, y: 730, radius: 34 },
  { id: 'pillar-se', kind: 'PILLAR', x: 1055, y: 730, radius: 34 },
];

export const MEDIEVAL_SPAWN_POINTS: readonly [
  { readonly x: number; readonly y: number; readonly aimAngle: number },
  { readonly x: number; readonly y: number; readonly aimAngle: number },
] = [
  { x: MEDIEVAL_COLISEUM_CENTER_X - 310, y: MEDIEVAL_COLISEUM_CENTER_Y, aimAngle: 0 },
  { x: MEDIEVAL_COLISEUM_CENTER_X + 310, y: MEDIEVAL_COLISEUM_CENTER_Y, aimAngle: Math.PI },
];

// ============================================================================
// RECOMPENSAS DE PARTIDA (XP DE GLADIADOR + ESTELAS)
// ============================================================================

export type MedievalMatchOutcome = 'WIN' | 'LOSS' | 'DRAW';

export const MEDIEVAL_MATCH_REWARDS: Readonly<
  Record<
    MedievalMatchOutcome,
    { readonly estelas: number; readonly baseXp: number; readonly xpPerKill: number }
  >
> = {
  WIN: { estelas: 110, baseXp: 95, xpPerKill: 14 },
  LOSS: { estelas: 45, baseXp: 55, xpPerKill: 12 },
  DRAW: { estelas: 35, baseXp: 65, xpPerKill: 12 },
};

export function computeMedievalMatchXpReward(
  outcome: MedievalMatchOutcome,
  kills: number
): number {
  const spec = MEDIEVAL_MATCH_REWARDS[outcome];
  const safeKills = Math.max(0, Math.min(30, Math.floor(kills)));
  return spec.baseXp + safeKills * spec.xpPerKill;
}

// ============================================================================
// PROTOCOLO DE MENSAJES CLIENTE <-> SERVIDOR (ARENA MEDIEVAL)
// ============================================================================

export type MedievalPhase = 'MATCHMAKING' | 'COUNTDOWN' | 'IN_GAME' | 'FINISHED';
export type MedievalAttackPhase = 'IDLE' | 'WINDUP' | 'ACTIVE' | 'RECOVERY';

export const MEDIEVAL_CLIENT_MESSAGES = {
  INPUT: 'med_input',
  ATTACK: 'med_attack',
  PING: 'med_ping',
} as const;

export const MEDIEVAL_SERVER_MESSAGES = {
  COMBAT_EVENT: 'med_combat_event',
  MATCH_RESULT: 'med_match_result',
  PONG: 'med_pong',
} as const;

export interface MedievalClientInputMessage {
  readonly seq: number;
  readonly moveX: number;
  readonly moveY: number;
  readonly aimAngle: number;
  readonly blocking: boolean;
  readonly attacking: boolean;
}

export interface MedievalAttackHintMessage {
  readonly seq?: number;
  readonly aimAngle?: number;
}

export type MedievalCombatEventType =
  | 'ATTACK_SWING'
  | 'HIT_LANDED'
  | 'HIT_BLOCKED'
  | 'GUARD_BROKEN'
  | 'GLADIATOR_ELIMINATED'
  | 'GLADIATOR_RESPAWNED';

export interface MedievalCombatEventPayload {
  readonly type: MedievalCombatEventType;
  readonly x: number;
  readonly y: number;
  readonly angle?: number;
  readonly attackerSessionId?: string;
  readonly targetSessionId?: string;
  readonly weaponId?: MedievalWeaponId;
  readonly damage?: number;
  readonly blocked?: boolean;
  readonly attackId?: number;
}

export interface MedievalPlayerMatchResult {
  readonly sessionId: string;
  readonly accountId: string;
  readonly isAuthenticated: boolean;
  readonly gladiatorName: string;
  readonly colorId: GladiatorColorId;
  readonly weaponId: MedievalWeaponId;
  readonly slotIndex: number;
  readonly kills: number;
  readonly deaths: number;
  readonly outcome: MedievalMatchOutcome;
  readonly estelasEarned: number;
  readonly xpEarned: number;
  readonly levelsGained: number;
  readonly newLevel: number;
  readonly availableAttributePoints: number;
  readonly persistedToAccount: boolean;
}

export interface MedievalMatchResultPayload {
  readonly matchId: string;
  readonly outcomeType: 'WIN' | 'DRAW';
  readonly winnerSessionId: string;
  readonly reason: 'TIME_EXPIRED' | 'TARGET_KILLS_REACHED' | 'OPPONENT_LEFT';
  readonly durationMs: number;
  readonly finishedAtMs: number;
  readonly players: readonly MedievalPlayerMatchResult[];
}

export interface MedievalPongMessage {
  readonly clientTimeMs: number;
  readonly serverTimeMs: number;
  readonly serverTickHz: number;
  readonly staleInputsDiscarded: number;
  readonly inputTimeoutStops: number;
}
