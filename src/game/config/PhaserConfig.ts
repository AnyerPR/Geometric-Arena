import Phaser from 'phaser';
import { ARENA_CONFIG } from './ArenaConfig';

export function createPhaserGameConfig(
  parentContainer: HTMLElement,
  scenes: Phaser.Types.Scenes.SceneType[]
): Phaser.Types.Core.GameConfig {
  return {
    type: Phaser.AUTO,
    parent: parentContainer,
    backgroundColor: ARENA_CONFIG.backgroundHex,
    scale: {
      mode: Phaser.Scale.RESIZE,
      autoCenter: Phaser.Scale.CENTER_BOTH,
      width: '100%',
      height: '100%',
    },
    physics: {
      default: 'arcade',
      arcade: {
        gravity: { x: 0, y: 0 },
        debug: false,
      },
    },
    render: {
      antialias: true,
      pixelArt: false,
      roundPixels: false,
    },
    disableContextMenu: true,
    scene: scenes,
  };
}
