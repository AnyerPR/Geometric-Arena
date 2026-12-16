import { EvolutionBranch, SpecialAbilityKind } from '../types/GameTypes';

export interface AudioAssetSpec {
  readonly key: string;
  readonly url: string;
}

export interface TankBranchAudioProfile {
  readonly branch: EvolutionBranch;
  readonly profileName: string;
  readonly basicShotKey: string;
  readonly basicShotVolume: number;
  readonly basicShotBaseDetune: number;
  readonly abilityActivateKey: string;
  readonly abilityActivateVolume: number;
  readonly abilitySecondaryKey?: string;
  readonly abilitySecondaryVolume?: number;
}

/**
 * Catálogo centralizado de archivos de audio subidos para dotar a cada tanque y rama
 * de su propia personalidad sonora (disparo básico y habilidad especial).
 */
export const TANK_AUDIO_ASSETS = {
  BASE_BASIC_SHOT: {
    key: 'basic-cannon-shot-sfx',
    url: 'assets/aistudio/Disparo_de_ca_on__Basico_1_4cfbb725.wav',
  },
  ARTILLERY_MK2_BASIC: {
    key: 'artillery-calibre-largo-mk2-basic-sfx',
    url: 'assets/aistudio/Aritelleria_Calibre_Largo_MK.II_Basico__6ed133f3.mp3',
  },
  ARTILLERY_MK2_ABILITY_CHARGE: {
    key: 'artillery-calibre-largo-mk2-ability-1-sfx',
    url: 'assets/aistudio/Aritelleria_Calibre_Largo_MK.II_Habilidad_1_70e6acd3.mp3',
  },
  ARTILLERY_MK2_ABILITY_OVERCHARGE: {
    key: 'artillery-calibre-largo-mk2-ability-full-sfx',
    url: 'assets/aistudio/Aritelleria_Calibre_Largo_MK.II_Habilidad__cf80076b.mp3',
  },
  DEFENSE_BASTION_BASIC: {
    key: 'bastion-blindado-basic-sfx',
    url: 'assets/aistudio/Bastion_Blindado_Basico__2816aa3a.mp3',
  },
  DEFENSE_BASTION_ABILITY: {
    key: 'bastion-blindado-ability-sfx',
    url: 'assets/aistudio/Bastion_Blindado_Habilidad__cfa13612.mp3',
  },
  PERFECT_PARRY_SUCCESS: {
    key: 'esquive-perfecto-sfx',
    url: 'assets/aistudio/Esquive_Perfecto_661562fd.mp3',
  },
  PERFECT_PARRY_FAILED: {
    key: 'esquive-perfecto-fallido-sfx',
    url: 'assets/aistudio/Esquive_Perfecto_Fallido_519f3ef0.mp3',
  },
  OVERHEAT_RECHARGE: {
    key: 'recarga-sobre-calentamiento-sfx',
    url: 'assets/aistudio/Recarga_Sobre_calentamiento__3c17b7c0.mp3',
  },
  ABILITY_DEVASTATOR_VOICE: {
    key: 'canon-devastador-voice-sfx',
    url: 'assets/aistudio/Ca_on_Devastador_Artilleria_Calibre_Largo_Habilidad__40b07afb.mp3',
  },
  ABILITY_ENERGY_SHIELD_VOICE: {
    key: 'escudo-energia-bastion-voice-sfx',
    url: 'assets/aistudio/Escudo_de_Energia_Bation_Blindado__c456dcaf.mp3',
  },
  ABILITY_KINETIC_OVERDRIVE_VOICE: {
    key: 'sobrecarga-cinetica-asalto-voice-sfx',
    url: 'assets/aistudio/Sobrecarga_Cinetica_Interceptor_de_Asalto_Habilidad__56b28b02.mp3',
  },
  AUX_KINETIC_PULSE_VOICE: {
    key: 'impulso-cinetico-aux-voice-sfx',
    url: 'assets/aistudio/Impulso_Cinetico_d9d2b3a5.mp3',
  },
  DOUBLE_KILL_VOICE: {
    key: 'doble-kill-voice-sfx',
    url: 'assets/aistudio/Doble_Kill_24249231.mp3',
  },
  GAME_OVER_VOICE: {
    key: 'game-over-voice-sfx',
    url: 'assets/aistudio/GAME_OVER_aa0e4b4a.mp3',
  },
  BOSS_CRIMSON_ABANICO: {
    key: 'boss-crimson-abanico-voice-sfx',
    url: 'assets/aistudio/Abanico_Carmesi_74b64ef3.mp3',
  },
  BOSS_CRIMSON_ENJAMBRE: {
    key: 'boss-crimson-enjambre-voice-sfx',
    url: 'assets/aistudio/Enjambre_0180dbc2.mp3',
  },
  BOSS_CRIMSON_PULSO_RADIAL: {
    key: 'boss-crimson-pulso-radial-voice-sfx',
    url: 'assets/aistudio/Pulso_Radial_ed701292.mp3',
  },
  BOSS_CRIMSON_FRASE_LENTO: {
    key: 'boss-crimson-frase-lento-voice-sfx',
    url: 'assets/aistudio/Frase_155e4667.mp3',
  },
  BOSS_CRIMSON_FRASE_EXTERMINADO: {
    key: 'boss-crimson-frase-exterminado-voice-sfx',
    url: 'assets/aistudio/Frase2_1812cd3a.mp3',
  },
  BOSS_CRIMSON_RISA: {
    key: 'boss-crimson-risa-voice-sfx',
    url: 'assets/aistudio/Risa_786bb8ce.mp3',
  },
  SHIP_MELEE_LASER: {
    key: 'ship-melee-laser-sfx',
    url: 'assets/aistudio/Laser_cuerpo_a_cuerpo__nave__5a8f0d24.mp3',
  },
  SPACE_AMBIENT_LOOP: {
    key: 'space-ambient-loop-bgm',
    url: 'assets/aistudio/liecio-space-sound-mid-109575_fce04f9c.mp3',
  },
  INVADER_DEATH: {
    key: 'invader-death-sfx',
    url: 'assets/aistudio/Muerte_de_Invasores_4809e444.mp3',
  },
  PILOT_KICK: {
    key: 'pilot-kick-sfx',
    url: 'assets/aistudio/patada-455285_75da1caa.mp3',
  },
  PILOT_PUNCH_IMPACT: {
    key: 'pilot-punch-impact-sfx',
    url: 'assets/aistudio/pwlpl-punch-impact-377293_e89338e0.mp3',
  },
  PILOT_UNARMED_PUNCH: {
    key: 'pilot-unarmed-punch-sfx',
    url: 'assets/aistudio/Cuerpo_a_Cuerpo_PUNCH_A_pie__47686dc8.mp3',
  },
  PILOT_MELEE_PRIMARY: {
    key: 'pilot-melee-primary-sfx',
    url: 'assets/aistudio/floraphonic-punch-5-166698_batazo_principal__3a6ff2e0.mp3',
  },
  PILOT_MELEE_FINISHER: {
    key: 'pilot-melee-finisher-sfx',
    url: 'assets/aistudio/floraphonic-punch-3-166696_batazo_final__81429463.mp3',
  },
  UI_POPUP_OPEN: {
    key: 'ui-popup-open-sfx',
    url: 'assets/aistudio/chisper-ui-pop-up-open-634801_806b6e38.mp3',
  },
  UI_DIGITAL_CLICK: {
    key: 'ui-digital-click-sfx',
    url: 'assets/aistudio/creatorshome-digital-click-357350_293d8433.mp3',
  },
  UI_TEXT_NOTIFICATION: {
    key: 'ui-text-notification-sfx',
    url: 'assets/aistudio/freesound_community-text-notification-96707_7046a5bc.mp3',
  },
  UI_CONFIRM: {
    key: 'ui-confirm-sfx',
    url: 'assets/aistudio/lesiakower-confirm-notification-choice-or-pop-up-sound-effect-221449_130b4d18.mp3',
  },
  UI_DISCARD: {
    key: 'ui-discard-sfx',
    url: 'assets/aistudio/lesiakower-discard-sound-effect-221455_1483233a.mp3',
  },
  UI_LEVEL_UP_CHIME: {
    key: 'ui-level-up-chime-sfx',
    url: 'assets/aistudio/universfield-level-up-chime-132474_5d329d70.mp3',
  },
  UI_SUCCESS_NOTIFICATION: {
    key: 'ui-success-notification-sfx',
    url: 'assets/aistudio/universfield-success-notification-132473_24998c64.mp3',
  },
  UI_HOVER: {
    key: 'ui-hover-sfx',
    url: 'assets/aistudio/juniorsoundays-ui-sound-40-527798_2c69191e.mp3',
  },
} as const satisfies Readonly<Record<string, AudioAssetSpec>>;

/**
 * Catálogo de música y efectos de interfaz (reproducidos globalmente en menús,
 * modales, notificaciones y transiciones fuera y dentro de Phaser).
 */
export const UI_AUDIO_ASSETS = {
  POPUP_OPEN: TANK_AUDIO_ASSETS.UI_POPUP_OPEN,
  DIGITAL_CLICK: TANK_AUDIO_ASSETS.UI_DIGITAL_CLICK,
  HOVER: TANK_AUDIO_ASSETS.UI_HOVER,
  TEXT_NOTIFICATION: TANK_AUDIO_ASSETS.UI_TEXT_NOTIFICATION,
  CONFIRM: TANK_AUDIO_ASSETS.UI_CONFIRM,
  DISCARD: TANK_AUDIO_ASSETS.UI_DISCARD,
  LEVEL_UP_CHIME: TANK_AUDIO_ASSETS.UI_LEVEL_UP_CHIME,
  SUCCESS_NOTIFICATION: TANK_AUDIO_ASSETS.UI_SUCCESS_NOTIFICATION,
  MENU_MUSIC_LOOP: {
    key: 'menu-music-piano-loop-bgm',
    url: 'assets/aistudio/ncprime-noncopyright-music-pianos-musica_del_menu-293541_9c0cdf61.mp3',
  },
} as const satisfies Readonly<Record<string, AudioAssetSpec>>;

export const ALL_TANK_AUDIO_ASSETS: readonly AudioAssetSpec[] = Object.values(
  TANK_AUDIO_ASSETS
);

export const TANK_BRANCH_AUDIO_PROFILES: Readonly<
  Record<EvolutionBranch, TankBranchAudioProfile>
> = {
  BASE: {
    branch: 'BASE',
    profileName: 'Vanguardia Hexagonal Mk.I (Cañón Cinético)',
    basicShotKey: TANK_AUDIO_ASSETS.BASE_BASIC_SHOT.key,
    basicShotVolume: 0.45,
    basicShotBaseDetune: 0,
    abilityActivateKey: TANK_AUDIO_ASSETS.BASE_BASIC_SHOT.key,
    abilityActivateVolume: 0.4,
  },
  ASSAULT: {
    branch: 'ASSAULT',
    profileName: 'Interceptor de Asalto (Pulso Rápido)',
    basicShotKey: TANK_AUDIO_ASSETS.BASE_BASIC_SHOT.key,
    basicShotVolume: 0.42,
    basicShotBaseDetune: 220,
    abilityActivateKey: TANK_AUDIO_ASSETS.ABILITY_KINETIC_OVERDRIVE_VOICE.key,
    abilityActivateVolume: 0.85,
  },
  ARTILLERY: {
    branch: 'ARTILLERY',
    profileName: 'Artillería Calibre Largo Mk.II',
    basicShotKey: TANK_AUDIO_ASSETS.ARTILLERY_MK2_BASIC.key,
    basicShotVolume: 0.62,
    basicShotBaseDetune: 0,
    abilityActivateKey: TANK_AUDIO_ASSETS.ARTILLERY_MK2_ABILITY_CHARGE.key,
    abilityActivateVolume: 0.72,
    abilitySecondaryKey: TANK_AUDIO_ASSETS.ARTILLERY_MK2_ABILITY_OVERCHARGE.key,
    abilitySecondaryVolume: 0.58,
  },
  DEFENSE: {
    branch: 'DEFENSE',
    profileName: 'Bastión Blindado Mk.II',
    basicShotKey: TANK_AUDIO_ASSETS.DEFENSE_BASTION_BASIC.key,
    basicShotVolume: 0.64,
    basicShotBaseDetune: 0,
    abilityActivateKey: TANK_AUDIO_ASSETS.DEFENSE_BASTION_ABILITY.key,
    abilityActivateVolume: 0.75,
  },
};

export function resolveTankAudioProfile(
  branch: EvolutionBranch
): TankBranchAudioProfile {
  return TANK_BRANCH_AUDIO_PROFILES[branch] ?? TANK_BRANCH_AUDIO_PROFILES.BASE;
}

export function resolveAbilityAudioKeyForKind(
  kind: SpecialAbilityKind
): string {
  switch (kind) {
    case 'DEVASTATOR_CANNON':
      return TANK_AUDIO_ASSETS.ABILITY_DEVASTATOR_VOICE.key;
    case 'ENERGY_SHIELD':
      return TANK_AUDIO_ASSETS.ABILITY_ENERGY_SHIELD_VOICE.key;
    case 'KINETIC_OVERDRIVE':
    case 'KINETIC_IMPULSE':
      return TANK_AUDIO_ASSETS.ABILITY_KINETIC_OVERDRIVE_VOICE.key;
  }
}
