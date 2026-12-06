import { ProjectileConfigSpec } from '../types/SimulationTypes';

/**
 * Catálogo de configuraciones puras de proyectiles desacopladas de Phaser.
 * Cada configuración define velocidad, tamaño (radio), daño, tiempo de vida y estética geométrica.
 */
export const KINETIC_PULSE_PROJECTILE_CONFIG: ProjectileConfigSpec = {
  id: 'kinetic-pulse-mk1',
  shape: 'BOLT',
  speed: 760,
  radius: 6,
  damage: 25,
  lifetimeMs: 1150,
  primaryColor: 0x0ea5e9,
  strokeColor: 0x7dd3fc,
  coreColor: 0xe0f2fe,
  strokeWidth: 2,
  trailLength: 26,
};

export const HEAVY_HEX_PROJECTILE_CONFIG: ProjectileConfigSpec = {
  id: 'heavy-hex-mk1',
  shape: 'HEXAGON',
  speed: 580,
  radius: 10,
  damage: 55,
  lifetimeMs: 1650,
  primaryColor: 0x7c3aed,
  strokeColor: 0xc4b5fd,
  coreColor: 0xf5f3ff,
  strokeWidth: 2.5,
  trailLength: 36,
};

export const ASSAULT_RAPID_PROJECTILE_CONFIG: ProjectileConfigSpec = {
  id: 'assault-rapid-bolt',
  shape: 'DIAMOND',
  speed: 880,
  radius: 5.5,
  damage: 20,
  lifetimeMs: 980,
  primaryColor: 0x06b6d4,
  strokeColor: 0x67e8f9,
  coreColor: 0xecfeff,
  strokeWidth: 2,
  trailLength: 30,
};

export const ASSAULT_APEX_PROJECTILE_CONFIG: ProjectileConfigSpec = {
  id: 'assault-apex-bolt',
  shape: 'DIAMOND',
  speed: 960,
  radius: 6.5,
  damage: 28,
  lifetimeMs: 1050,
  primaryColor: 0x0891b2,
  strokeColor: 0xa5f3fc,
  coreColor: 0xffffff,
  strokeWidth: 2.2,
  trailLength: 36,
};

export const ARTILLERY_NOVA_PROJECTILE_CONFIG: ProjectileConfigSpec = {
  id: 'artillery-nova-shell',
  shape: 'HEXAGON',
  speed: 640,
  radius: 13,
  damage: 85,
  lifetimeMs: 1900,
  primaryColor: 0x6d28d9,
  strokeColor: 0xe9d5ff,
  coreColor: 0xffffff,
  strokeWidth: 3,
  trailLength: 44,
};

export const DEFENSE_BASTION_PROJECTILE_CONFIG: ProjectileConfigSpec = {
  id: 'defense-bastion-orb',
  shape: 'CIRCLE',
  speed: 680,
  radius: 7.5,
  damage: 28,
  lifetimeMs: 1200,
  primaryColor: 0x10b981,
  strokeColor: 0x6ee7b7,
  coreColor: 0xecfdf5,
  strokeWidth: 2.2,
  trailLength: 22,
};

export const DEFENSE_MONOLITH_PROJECTILE_CONFIG: ProjectileConfigSpec = {
  id: 'defense-monolith-orb',
  shape: 'HEXAGON',
  speed: 700,
  radius: 9,
  damage: 38,
  lifetimeMs: 1300,
  primaryColor: 0x059669,
  strokeColor: 0xa7f3d0,
  coreColor: 0xffffff,
  strokeWidth: 2.6,
  trailLength: 26,
};

/**
 * Proyectiles especiales progresivos para la habilidad "Cañón Devastador" de la rama Artillería
 * (Niveles 5, 10, 15 y 20). Se disparan usando ProjectileSystem sin reemplazar el arma normal.
 */
export const DEVASTATOR_CANNON_PROJECTILE_T1: ProjectileConfigSpec = {
  id: 'devastator-shell-t1',
  shape: 'HEXAGON',
  speed: 690,
  radius: 17,
  damage: 140,
  lifetimeMs: 1850,
  primaryColor: 0x7c3aed,
  strokeColor: 0xe9d5ff,
  coreColor: 0xffffff,
  strokeWidth: 3.5,
  trailLength: 54,
  explosionRadius: 100,
  splashDamage: 45,
};

export const DEVASTATOR_CANNON_PROJECTILE_T2: ProjectileConfigSpec = {
  id: 'devastator-shell-t2',
  shape: 'HEXAGON',
  speed: 730,
  radius: 20,
  damage: 185,
  lifetimeMs: 2050,
  primaryColor: 0x6d28d9,
  strokeColor: 0xf3e8ff,
  coreColor: 0xffffff,
  strokeWidth: 4,
  trailLength: 62,
  explosionRadius: 125,
  splashDamage: 65,
};

export const DEVASTATOR_CANNON_PROJECTILE_T3: ProjectileConfigSpec = {
  id: 'devastator-shell-t3',
  shape: 'HEXAGON',
  speed: 775,
  radius: 23,
  damage: 235,
  lifetimeMs: 2250,
  primaryColor: 0x5b21b6,
  strokeColor: 0xf5f3ff,
  coreColor: 0xffffff,
  strokeWidth: 4.5,
  trailLength: 72,
  explosionRadius: 150,
  splashDamage: 90,
};

export const DEVASTATOR_CANNON_PROJECTILE_T4: ProjectileConfigSpec = {
  id: 'devastator-shell-t4',
  shape: 'HEXAGON',
  speed: 825,
  radius: 26,
  damage: 300,
  lifetimeMs: 2500,
  primaryColor: 0x4c1d95,
  strokeColor: 0xffffff,
  coreColor: 0xf5f3ff,
  strokeWidth: 5,
  trailLength: 82,
  explosionRadius: 180,
  splashDamage: 120,
};
