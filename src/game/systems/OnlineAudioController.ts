import Phaser from 'phaser';
import {
  ALL_TANK_AUDIO_ASSETS,
  resolveTankAudioProfile,
  TANK_AUDIO_ASSETS,
} from '../config/TankAudioConfig';
import { type OnlineCombatEventPayload } from '../../../shared/protocol/GameProtocol';
import { type EvolutionBranch, type Vector2D } from '../types/GameTypes';

const MAX_REMOTE_AUDIBLE_DISTANCE_PX = 1250;
const SHOT_THROTTLE_MS = 38;
const IMPACT_THROTTLE_MS = 45;

/**
 * Controlador de audio autoritativo para el modo ONLINE_COOP.
 * - Precarga y conecta los mismos assets de sonido reales de TankAudioConfig.ts que el modo OFFLINE.
 * - Desbloquea el WebAudio AudioContext tras la primera interacción del usuario sin bloquear el juego.
 * - Aplica atenuación espacial para aliados remotos y control de saturación por jugador/evento.
 * - Respeta el conmutador global de silencio (mute).
 */
export class OnlineAudioController {
  private readonly scene: Phaser.Scene;
  private muted: boolean = false;
  private readonly lastShotPlayedAtBySession = new Map<string, number>();
  private lastImpactSoundAtMs: number = -Infinity;
  private lastDestroySoundAtMs: number = -Infinity;
  private ambientLoopSound: Phaser.Sound.BaseSound | null = null;
  private unlockListenersBound: boolean = false;
  private destroyed: boolean = false;

  constructor(scene: Phaser.Scene, initialMuted: boolean = false) {
    this.scene = scene;
    this.muted = initialMuted;
    if (this.scene.sound) {
      this.scene.sound.mute = false;
    }
    this.bindAudioUnlockListeners();
  }

  public static preloadAssets(scene: Phaser.Scene): void {
    for (const audioAsset of ALL_TANK_AUDIO_ASSETS) {
      if (!scene.cache.audio.exists(audioAsset.key)) {
        scene.load.audio(audioAsset.key, audioAsset.url);
      }
    }
  }

  public setMuted(muted: boolean): void {
    this.muted = muted;
    if (this.destroyed || !this.scene.sound) {
      return;
    }
    try {
      // Silenciar solo la música/ambiente; los efectos de sonido siempre permanecen activos
      this.scene.sound.mute = false;
      if (muted) {
        this.stopAmbientLoop();
      } else {
        this.startAmbientLoop();
      }
    } catch {
      // Ignorar si el SoundManager ya fue desmontado
    }
  }

  public isMuted(): boolean {
    return this.muted;
  }

  public startAmbientLoop(): void {
    if (this.destroyed || this.muted || !this.scene.sound) return;
    const key = TANK_AUDIO_ASSETS.SPACE_AMBIENT_LOOP.key;
    if (!this.scene.cache?.audio?.exists(key)) return;
    const soundMgr = this.scene.sound as Phaser.Sound.BaseSoundManager & {
      context?: AudioContext | null;
    };
    if (soundMgr.context && soundMgr.context.state === 'closed') {
      return;
    }
    try {
      if (this.ambientLoopSound) {
        if (!this.ambientLoopSound.isPlaying) {
          this.ambientLoopSound.play({ loop: true, volume: 0.14 });
        }
        return;
      }
      this.ambientLoopSound = this.scene.sound.add(key, {
        loop: true,
        volume: 0.14,
      });
      this.ambientLoopSound.play();
    } catch {
      // Ignorar si la política de autoplay bloquea hasta el primer gesto
    }
  }

  public stopAmbientLoop(): void {
    if (!this.ambientLoopSound) return;
    try {
      if (this.ambientLoopSound.isPlaying) {
        this.ambientLoopSound.stop();
      }
      this.ambientLoopSound.destroy();
    } catch {
      // Ignorar al desmontar
    }
    this.ambientLoopSound = null;
  }

  public unlockAudioIfNeeded(): void {
    if (this.destroyed) return;
    const soundMgr = this.scene.sound as
      | (Phaser.Sound.BaseSoundManager & {
          locked?: boolean;
          context?: AudioContext | null;
        })
      | undefined;
    if (!soundMgr) return;

    try {
      const ctx = soundMgr.context;
      if (!ctx || ctx.state === 'closed') {
        return;
      }
      if (ctx.state === 'suspended') {
        void ctx
          .resume()
          .then(() => {
            if (!this.destroyed && !this.muted) {
              this.startAmbientLoop();
            }
          })
          .catch(() => {
            // El navegador puede requerir otra interacción explícita
          });
      } else if (!this.muted) {
        this.startAmbientLoop();
      }
    } catch {
      // Ignorar errores de política de autoplay sin romper la escena
    }
  }

  /**
   * Reproduce el sonido correspondiente a un evento autoritativo del servidor.
   * La deduplicación por `eventId` ocurre en `OnlineArenaScene` antes de invocar este método.
   */
  public playForCombatEvent(
    event: OnlineCombatEventPayload,
    localSessionId: string,
    listenerPosition: Vector2D,
    nowMs: number,
    coolDurationSecFallback: number = 5.5
  ): void {
    if (!this.scene.sound) {
      return;
    }
    this.unlockAudioIfNeeded();

    const isStationWideAlert =
      event.kind === 'INVASION_PHASE_CHANGED' ||
      event.kind === 'INVASION_BREACH_WARNING' ||
      event.kind === 'INVASION_BREACH_OPENED' ||
      event.kind === 'INVASION_SABOTAGE_STARTED' ||
      event.kind === 'INVASION_SABOTAGE_RESOLVED' ||
      event.kind === 'INVASION_OBJECTIVE_COMPLETED' ||
      event.kind === 'INVASION_REWARD_GRANTED' ||
      event.kind === 'OPERATION_PHASE_COMPLETED' ||
      event.kind === 'OPERATION_COMPLETED' ||
      event.kind === 'CAMPAIGN_KEY_OBTAINED' ||
      event.kind === 'CAMPAIGN_DOOR_UNLOCKED' ||
      event.kind === 'CAMPAIGN_PHASE_COMPLETED' ||
      event.kind === 'CAMPAIGN_ACCESS_UNDER_ATTACK' ||
      event.kind === 'CAMPAIGN_ACCESS_BROKEN' ||
      event.kind === 'CAMPAIGN_ACCESS_REPAIRED' ||
      event.kind === 'CAMPAIGN_ACCESS_UPGRADED';

    const isLocal = Boolean(localSessionId) && event.sessionId === localSessionId;
    const spatialGain =
      isLocal || isStationWideAlert
        ? 1
        : this.computeSpatialGain(event.x, event.y, listenerPosition);

    if (!isLocal && !isStationWideAlert && spatialGain <= 0.04) {
      return;
    }

    switch (event.kind) {
      case 'SHOT_FIRED': {
        const prevShot = this.lastShotPlayedAtBySession.get(event.sessionId) ?? -Infinity;
        if (nowMs - prevShot < SHOT_THROTTLE_MS) {
          return;
        }
        this.lastShotPlayedAtBySession.set(event.sessionId, nowMs);
        const branch: EvolutionBranch = event.branch ?? 'BASE';
        const profile = resolveTankAudioProfile(branch);
        const remoteScale = isLocal ? 1 : 0.58 * spatialGain;
        if (!this.tryPlayKey(profile.basicShotKey, {
          volume: profile.basicShotVolume * remoteScale,
          detune: profile.basicShotBaseDetune + (isLocal ? 0 : -40),
        })) {
          this.tryPlayKey(TANK_AUDIO_ASSETS.BASE_BASIC_SHOT.key, {
            volume: 0.42 * remoteScale,
          });
        }
        return;
      }

      case 'ENEMY_SHOT_FIRED': {
        const throttleKey = `enemy:${event.enemyId ?? event.archetypeId ?? 'ai'}`;
        const prevShot = this.lastShotPlayedAtBySession.get(throttleKey) ?? -Infinity;
        if (nowMs - prevShot < 60) {
          return;
        }
        this.lastShotPlayedAtBySession.set(throttleKey, nowMs);

        const arch = event.archetypeId ?? 'SENTINEL_SCOUT';
        if (arch === 'COLOSO_BLINDADO') {
          if (
            !this.tryPlayKey(TANK_AUDIO_ASSETS.ARTILLERY_MK2_BASIC.key, {
              volume: 0.44 * spatialGain,
              detune: -280,
            })
          ) {
            this.tryPlayKey(TANK_AUDIO_ASSETS.BASE_BASIC_SHOT.key, {
              volume: 0.4 * spatialGain,
              detune: -520,
            });
          }
          return;
        }
        if (arch === 'FRANCOTIRADOR') {
          this.tryPlayKey(TANK_AUDIO_ASSETS.BASE_BASIC_SHOT.key, {
            volume: 0.46 * spatialGain,
            detune: 540,
          });
          return;
        }
        if (arch === 'INTERCEPTOR_VELOZ') {
          this.tryPlayKey(TANK_AUDIO_ASSETS.BASE_BASIC_SHOT.key, {
            volume: 0.28 * spatialGain,
            detune: 360,
          });
          return;
        }
        if (arch === 'VANGUARD_STRIKER') {
          this.tryPlayKey(TANK_AUDIO_ASSETS.BASE_BASIC_SHOT.key, {
            volume: 0.36 * spatialGain,
            detune: -160,
          });
          return;
        }
        this.tryPlayKey(TANK_AUDIO_ASSETS.BASE_BASIC_SHOT.key, {
          volume: 0.32 * spatialGain,
          detune: 120,
        });
        return;
      }

      case 'SAFE_ZONE_INTERCEPTED':
      case 'STATION_HULL_INTERCEPTED': {
        if (nowMs - this.lastImpactSoundAtMs < IMPACT_THROTTLE_MS) {
          return;
        }
        this.lastImpactSoundAtMs = nowMs;
        this.tryPlayKey(TANK_AUDIO_ASSETS.DEFENSE_BASTION_ABILITY.key, {
          volume: 0.26 * spatialGain,
          detune: event.kind === 'STATION_HULL_INTERCEPTED' ? 620 : 480,
        });
        return;
      }

      case 'PLAYER_DISEMBARKED':
      case 'PLAYER_EMBARKED': {
        const scale = isLocal ? 1 : 0.45 * spatialGain;
        this.tryPlayKey(TANK_AUDIO_ASSETS.DEFENSE_BASTION_ABILITY.key, {
          volume: 0.34 * scale,
          detune: event.kind === 'PLAYER_DISEMBARKED' ? 420 : 220,
        });
        return;
      }

      case 'PROJECTILE_IMPACT': {
        if (nowMs - this.lastImpactSoundAtMs < IMPACT_THROTTLE_MS) {
          return;
        }
        this.lastImpactSoundAtMs = nowMs;
        const detune = event.targetKind === 'ENEMY' ? -180 : 340;
        this.tryPlayKey(TANK_AUDIO_ASSETS.BASE_BASIC_SHOT.key, {
          volume: (isLocal ? 0.17 : 0.1 * spatialGain),
          detune,
        });
        return;
      }

      case 'POLYGON_DESTROYED':
      case 'METEORITE_DESTROYED': {
        if (nowMs - this.lastDestroySoundAtMs < 32) {
          return;
        }
        this.lastDestroySoundAtMs = nowMs;
        const detune =
          event.kind === 'METEORITE_DESTROYED'
            ? -320
            : event.polygonType === 'PENTAGON'
              ? -260
              : event.polygonType === 'TRIANGLE'
                ? 180
                : 420;
        const vol = (isLocal ? 0.34 : 0.2 * spatialGain);
        this.tryPlayKey(TANK_AUDIO_ASSETS.BASE_BASIC_SHOT.key, {
          volume: vol,
          detune,
        });
        return;
      }

      case 'ENEMY_DESTROYED': {
        const vol = isLocal ? 0.54 : 0.34 * spatialGain;
        if (!this.tryPlayKey(TANK_AUDIO_ASSETS.ARTILLERY_MK2_BASIC.key, {
          volume: vol,
          detune: -320,
        })) {
          this.tryPlayKey(TANK_AUDIO_ASSETS.BASE_BASIC_SHOT.key, {
            volume: vol,
            detune: -580,
          });
        }
        return;
      }

      case 'DOUBLE_KILL': {
        if (isLocal) {
          this.tryPlayKey(TANK_AUDIO_ASSETS.DOUBLE_KILL_VOICE.key, {
            volume: 0.88,
          });
        }
        return;
      }

      case 'EVOLUTION_CONFIRMED': {
        const vol = isLocal ? 0.68 : 0.36 * spatialGain;
        if (!this.tryPlayKey(TANK_AUDIO_ASSETS.UI_LEVEL_UP_CHIME.key, {
          volume: vol,
        })) {
          this.tryPlayKey(TANK_AUDIO_ASSETS.DEFENSE_BASTION_ABILITY.key, {
            volume: vol * 0.8,
            detune: 240,
          });
        }
        return;
      }

      case 'PARRY_ACTIVATED': {
        if (isLocal) {
          this.tryPlayKey(TANK_AUDIO_ASSETS.BASE_BASIC_SHOT.key, {
            volume: 0.24,
            detune: 880,
          });
        }
        return;
      }

      case 'PARRY_PERFECT': {
        const vol = isLocal ? 0.78 : 0.45 * spatialGain;
        if (!this.tryPlayKey(TANK_AUDIO_ASSETS.PERFECT_PARRY_SUCCESS.key, {
          volume: vol,
        })) {
          this.tryPlayKey(TANK_AUDIO_ASSETS.BASE_BASIC_SHOT.key, {
            volume: vol * 0.7,
            detune: 1050,
          });
        }
        return;
      }

      case 'PARRY_FAILED': {
        if (isLocal) {
          this.tryPlayKey(TANK_AUDIO_ASSETS.PERFECT_PARRY_FAILED.key, {
            volume: 0.65,
          });
        }
        return;
      }

      case 'ABILITY_ACTIVATED': {
        const scale = isLocal ? 1 : 0.45 * spatialGain;
        if (event.abilityKind === 'DEVASTATOR_CANNON') {
          if (isLocal) {
            this.tryPlayKey(TANK_AUDIO_ASSETS.ABILITY_DEVASTATOR_VOICE.key, {
              volume: 0.9,
            });
          }
          this.tryPlayKey(TANK_AUDIO_ASSETS.ARTILLERY_MK2_ABILITY_CHARGE.key, {
            volume: 0.5 * scale,
          });
          return;
        }
        if (event.abilityKind === 'ENERGY_SHIELD') {
          if (isLocal) {
            this.tryPlayKey(TANK_AUDIO_ASSETS.ABILITY_ENERGY_SHIELD_VOICE.key, {
              volume: 0.9,
            });
          }
          this.tryPlayKey(TANK_AUDIO_ASSETS.DEFENSE_BASTION_ABILITY.key, {
            volume: 0.5 * scale,
          });
          return;
        }
        if (event.abilityKind === 'KINETIC_OVERDRIVE') {
          if (isLocal) {
            if (
              this.tryPlayKey(
                TANK_AUDIO_ASSETS.ABILITY_KINETIC_OVERDRIVE_VOICE.key,
                { volume: 0.9 }
              )
            ) {
              return;
            }
          }
          const profile = resolveTankAudioProfile(event.branch ?? 'ASSAULT');
          this.tryPlayKey(profile.abilityActivateKey, {
            volume: profile.abilityActivateVolume * scale,
            detune: 520,
          });
          return;
        }
        if (event.abilityKind === 'KINETIC_IMPULSE') {
          this.tryPlayKey(TANK_AUDIO_ASSETS.BASE_BASIC_SHOT.key, {
            volume: 0.44 * scale,
            detune: 680,
          });
          return;
        }
        const profile = resolveTankAudioProfile(event.branch ?? 'BASE');
        this.tryPlayKey(profile.abilityActivateKey, {
          volume: profile.abilityActivateVolume * scale,
        });
        return;
      }

      case 'DEVASTATOR_BLAST': {
        const scale = isLocal ? 1 : 0.55 * spatialGain;
        if (!this.tryPlayKey(TANK_AUDIO_ASSETS.ARTILLERY_MK2_BASIC.key, {
          volume: 0.64 * scale,
          detune: -420,
        })) {
          this.tryPlayKey(TANK_AUDIO_ASSETS.BASE_BASIC_SHOT.key, {
            volume: 0.55 * scale,
            detune: -760,
          });
        }
        return;
      }

      case 'SHIELD_ABSORB': {
        const scale = isLocal ? 1 : 0.45 * spatialGain;
        this.tryPlayKey(TANK_AUDIO_ASSETS.DEFENSE_BASTION_ABILITY.key, {
          volume: (event.shieldBroken ? 0.52 : 0.34) * scale,
          detune: event.shieldBroken ? -320 : 280,
        });
        return;
      }

      case 'AUX_SKILL_ACTIVATED': {
        const kind = event.auxSkillKind ?? '';
        const scale = isLocal ? 1 : 0.45 * spatialGain;
        if (kind === 'KINETIC_PULSE' && isLocal) {
          if (
            this.tryPlayKey(TANK_AUDIO_ASSETS.AUX_KINETIC_PULSE_VOICE.key, {
              volume: 0.88,
            })
          ) {
            return;
          }
        }
        if (kind === 'BOSS_CRIMSON_RADIAL' && isLocal) {
          if (
            this.tryPlayKey(TANK_AUDIO_ASSETS.BOSS_CRIMSON_PULSO_RADIAL.key, {
              volume: 0.9,
            })
          ) {
            return;
          }
        }
        if (kind === 'BOSS_CRIMSON_SWARM' && isLocal) {
          if (
            this.tryPlayKey(TANK_AUDIO_ASSETS.BOSS_CRIMSON_ENJAMBRE.key, {
              volume: 0.9,
            })
          ) {
            return;
          }
        }
        const detune =
          kind === 'KINETIC_PULSE' || kind === 'BOSS_VORTEX_LUNGE'
            ? 720
            : kind === 'REGENERATIVE_FIELD'
              ? 540
              : kind === 'EMP_DISCHARGE' || kind === 'BOSS_TITAN_QUAKE'
                ? -360
                : kind === 'BOSS_SOLAR_SUPERNOVA'
                  ? -580
                  : kind === 'BOSS_VOID_LANCE'
                    ? 860
                    : 240;
        this.tryPlayKey(TANK_AUDIO_ASSETS.BASE_BASIC_SHOT.key, {
          volume: 0.46 * scale,
          detune,
        });
        return;
      }

      case 'OVERHEAT_EXPLOSION': {
        const scale = isLocal ? 1 : 0.4 * spatialGain;
        const playbackRate = Phaser.Math.Clamp(
          7.4 / Math.max(1.5, coolDurationSecFallback),
          0.9,
          1.55
        );
        if (
          !this.tryPlayKey(TANK_AUDIO_ASSETS.OVERHEAT_RECHARGE.key, {
            volume: 0.76 * scale,
            rate: Number(playbackRate.toFixed(2)),
          })
        ) {
          this.tryPlayKey(TANK_AUDIO_ASSETS.BASE_BASIC_SHOT.key, {
            volume: 0.55 * scale,
            detune: -700,
          });
        }
        return;
      }

      case 'STATION_USED': {
        if (isLocal) {
          this.tryPlayKey(TANK_AUDIO_ASSETS.UI_CONFIRM.key, {
            volume: 0.56,
          });
        }
        return;
      }

      case 'PLAYER_DAMAGED': {
        if (isLocal) {
          this.tryPlayKey(TANK_AUDIO_ASSETS.BASE_BASIC_SHOT.key, {
            volume: 0.36,
            detune: -640,
          });
        }
        return;
      }

      case 'PLAYER_DEFEATED': {
        if (isLocal) {
          this.tryPlayKey(TANK_AUDIO_ASSETS.GAME_OVER_VOICE.key, {
            volume: 0.92,
          });
        } else {
          this.tryPlayKey(TANK_AUDIO_ASSETS.ARTILLERY_MK2_BASIC.key, {
            volume: 0.35 * spatialGain,
            detune: -500,
          });
        }
        return;
      }

      case 'PLAYER_RESPAWNED': {
        const scale = isLocal ? 1 : 0.4 * spatialGain;
        this.tryPlayKey(TANK_AUDIO_ASSETS.DEFENSE_BASTION_ABILITY.key, {
          volume: 0.48 * scale,
          detune: 360,
        });
        return;
      }

      case 'INVASION_PHASE_CHANGED': {
        this.tryPlayKey(TANK_AUDIO_ASSETS.UI_TEXT_NOTIFICATION.key, {
          volume: 0.56,
        });
        return;
      }

      case 'INVASION_BREACH_WARNING': {
        this.tryPlayKey(TANK_AUDIO_ASSETS.UI_TEXT_NOTIFICATION.key, {
          volume: 0.6,
          detune: -120,
        });
        return;
      }

      case 'INVASION_BREACH_OPENED':
      case 'DEMOLITION_CHARGE_BLAST': {
        const scale = event.kind === 'INVASION_BREACH_OPENED' ? 0.72 : 0.62 * spatialGain;
        if (
          !this.tryPlayKey(TANK_AUDIO_ASSETS.ARTILLERY_MK2_BASIC.key, {
            volume: scale,
            detune: -480,
          })
        ) {
          this.tryPlayKey(TANK_AUDIO_ASSETS.BASE_BASIC_SHOT.key, {
            volume: scale,
            detune: -720,
          });
        }
        return;
      }

      case 'INVASION_SABOTAGE_STARTED':
      case 'SABOTEUR_TERMINAL_HIT':
      case 'INVASION_FACILITY_DAMAGED': {
        this.tryPlayKey(TANK_AUDIO_ASSETS.PERFECT_PARRY_FAILED.key, {
          volume: 0.54 * spatialGain,
          detune: -160,
        });
        return;
      }

      case 'INVASION_SABOTAGE_RESOLVED':
      case 'INVASION_FACILITY_REPAIRED':
      case 'INVASION_OBJECTIVE_COMPLETED':
      case 'INVASION_REWARD_GRANTED':
      case 'MISSION_COMPLETED':
      case 'MISSION_REWARD_CLAIMED':
      case 'CONTRACT_COMPLETED':
      case 'OPERATION_PHASE_COMPLETED':
      case 'OPERATION_COMPLETED': {
        this.tryPlayKey(TANK_AUDIO_ASSETS.UI_SUCCESS_NOTIFICATION.key, {
          volume: 0.58,
        });
        return;
      }

      case 'REPUTATION_RANK_UP': {
        this.tryPlayKey(TANK_AUDIO_ASSETS.UI_LEVEL_UP_CHIME.key, {
          volume: 0.64,
        });
        return;
      }

      case 'CAMPAIGN_KEY_OBTAINED':
      case 'CAMPAIGN_DOOR_UNLOCKED': {
        this.tryPlayKey(TANK_AUDIO_ASSETS.UI_SUCCESS_NOTIFICATION.key, {
          volume: 0.64,
        });
        return;
      }

      case 'CAMPAIGN_PHASE_COMPLETED': {
        this.tryPlayKey(TANK_AUDIO_ASSETS.UI_SUCCESS_NOTIFICATION.key, {
          volume: 0.7,
        });
        return;
      }

      case 'CAMPAIGN_ACCESS_UNDER_ATTACK':
      case 'CAMPAIGN_ACCESS_BROKEN': {
        this.tryPlayKey(TANK_AUDIO_ASSETS.PERFECT_PARRY_FAILED.key, {
          volume: event.kind === 'CAMPAIGN_ACCESS_BROKEN' ? 0.68 : 0.45,
          detune: event.kind === 'CAMPAIGN_ACCESS_BROKEN' ? -240 : -80,
        });
        return;
      }

      case 'CAMPAIGN_ACCESS_REPAIRED':
      case 'CAMPAIGN_ACCESS_UPGRADED': {
        this.tryPlayKey(TANK_AUDIO_ASSETS.UI_CONFIRM.key, {
          volume: 0.56,
        });
        return;
      }

      case 'SHIP_MELEE_SLASH': {
        const scale = isLocal ? 1 : 0.55 * spatialGain;
        if (
          !this.tryPlayKey(TANK_AUDIO_ASSETS.SHIP_MELEE_LASER.key, {
            volume: 0.72 * scale,
            detune: isLocal ? 0 : -60,
          })
        ) {
          this.tryPlayKey(TANK_AUDIO_ASSETS.BASE_BASIC_SHOT.key, {
            volume: 0.45 * scale,
            detune: 480,
          });
        }
        return;
      }

      case 'STUN_GRENADE_LAUNCHED':
      case 'STUN_MINE_DEPLOYED': {
        const scale = isLocal ? 1 : 0.48 * spatialGain;
        this.tryPlayKey(TANK_AUDIO_ASSETS.DEFENSE_BASTION_ABILITY.key, {
          volume: 0.36 * scale,
          detune: event.kind === 'STUN_GRENADE_LAUNCHED' ? 520 : 180,
        });
        return;
      }

      case 'STUN_GRENADE_DETONATED':
      case 'STUN_MINE_DETONATED': {
        const scale = isLocal ? 1 : 0.62 * spatialGain;
        this.tryPlayKey(TANK_AUDIO_ASSETS.DEFENSE_BASTION_ABILITY.key, {
          volume: 0.64 * scale,
          detune: event.kind === 'STUN_MINE_DETONATED' ? -180 : 120,
        });
        return;
      }

      case 'PILOT_ATTACK_UNARMED': {
        const scale = isLocal ? 1 : 0.52 * spatialGain;
        const step = event.comboStep ?? 1;
        const isFinisher = event.isHeavyFinisher === true || step >= 4;
        const isKick = event.weaponId === 'UNARMED_KICK' || step === 3;
        const key = isFinisher
          ? TANK_AUDIO_ASSETS.PILOT_MELEE_FINISHER.key
          : isKick
            ? TANK_AUDIO_ASSETS.PILOT_KICK.key
            : TANK_AUDIO_ASSETS.PILOT_UNARMED_PUNCH.key;
        this.tryPlayKey(key, {
          volume: (isFinisher ? 0.82 : 0.66) * scale,
          detune: isFinisher ? 0 : (step - 1) * 70,
        });
        return;
      }

      case 'PILOT_MELEE_SWING': {
        const scale = isLocal ? 1 : 0.52 * spatialGain;
        const step = event.comboStep ?? 1;
        const isFinisher = event.isHeavyFinisher === true || step >= 4;
        const key = isFinisher
          ? TANK_AUDIO_ASSETS.PILOT_MELEE_FINISHER.key
          : TANK_AUDIO_ASSETS.PILOT_MELEE_PRIMARY.key;
        this.tryPlayKey(key, {
          volume: (isFinisher ? 0.84 : 0.68) * scale,
          detune: isFinisher ? 0 : (step - 1) * 65,
        });
        return;
      }

      case 'PILOT_SHOT_FIRED': {
        const scale = isLocal ? 1 : 0.45 * spatialGain;
        this.tryPlayKey(TANK_AUDIO_ASSETS.BASE_BASIC_SHOT.key, {
          volume: 0.34 * scale,
          detune: 420,
        });
        return;
      }

      case 'GROUND_ENEMY_HIT':
      case 'TRAINING_TARGET_HIT': {
        if (event.isMeleeHit) {
          const scale = isLocal ? 1 : 0.5 * spatialGain;
          this.tryPlayKey(TANK_AUDIO_ASSETS.PILOT_PUNCH_IMPACT.key, {
            volume: (event.isHeavyFinisher ? 0.85 : 0.66) * scale,
            detune: event.isHeavyFinisher ? -90 : 0,
          });
          return;
        }
        if (nowMs - this.lastImpactSoundAtMs >= IMPACT_THROTTLE_MS) {
          this.lastImpactSoundAtMs = nowMs;
          this.tryPlayKey(TANK_AUDIO_ASSETS.BASE_BASIC_SHOT.key, {
            volume: (isLocal ? 0.16 : 0.1 * spatialGain),
            detune: 320,
          });
        }
        return;
      }

      case 'GROUND_ENEMY_DEFEATED': {
        const scale = isLocal ? 0.82 : 0.55 * spatialGain;
        if (
          !this.tryPlayKey(TANK_AUDIO_ASSETS.INVADER_DEATH.key, {
            volume: scale,
          })
        ) {
          this.tryPlayKey(TANK_AUDIO_ASSETS.ARTILLERY_MK2_BASIC.key, {
            volume: scale * 0.6,
            detune: -340,
          });
        }
        return;
      }
    }
  }

  private tryPlayKey(
    key: string,
    config?: Phaser.Types.Sound.SoundConfig
  ): boolean {
    if (this.destroyed || !this.scene.sound || !this.scene.cache?.audio?.exists(key)) {
      return false;
    }
    const soundMgr = this.scene.sound as Phaser.Sound.BaseSoundManager & {
      context?: AudioContext | null;
    };
    if (soundMgr.context && soundMgr.context.state === 'closed') {
      return false;
    }
    try {
      this.scene.sound.play(key, config);
      return true;
    } catch {
      return false;
    }
  }

  private computeSpatialGain(
    x: number,
    y: number,
    listenerPosition: Vector2D
  ): number {
    const dist = Math.hypot(x - listenerPosition.x, y - listenerPosition.y);
    if (dist >= MAX_REMOTE_AUDIBLE_DISTANCE_PX) {
      return 0;
    }
    const normalized = 1 - dist / MAX_REMOTE_AUDIBLE_DISTANCE_PX;
    return normalized * normalized;
  }

  private readonly handleUserGestureUnlock = (): void => {
    this.unlockAudioIfNeeded();
  };

  private bindAudioUnlockListeners(): void {
    if (this.unlockListenersBound || typeof window === 'undefined') {
      return;
    }
    this.unlockListenersBound = true;
    window.addEventListener('pointerdown', this.handleUserGestureUnlock, {
      passive: true,
    });
    window.addEventListener('keydown', this.handleUserGestureUnlock, {
      passive: true,
    });
  }

  public destroy(): void {
    this.destroyed = true;
    this.stopAmbientLoop();
    if (this.unlockListenersBound && typeof window !== 'undefined') {
      window.removeEventListener('pointerdown', this.handleUserGestureUnlock);
      window.removeEventListener('keydown', this.handleUserGestureUnlock);
      this.unlockListenersBound = false;
    }
    this.lastShotPlayedAtBySession.clear();
  }
}
