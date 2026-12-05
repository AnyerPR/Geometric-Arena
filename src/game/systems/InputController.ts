import Phaser from 'phaser';
import { PlayerInputSnapshot } from '../types/GameTypes';

interface WASDKeyMap {
  W: Phaser.Input.Keyboard.Key;
  A: Phaser.Input.Keyboard.Key;
  S: Phaser.Input.Keyboard.Key;
  D: Phaser.Input.Keyboard.Key;
  UP: Phaser.Input.Keyboard.Key;
  LEFT: Phaser.Input.Keyboard.Key;
  DOWN: Phaser.Input.Keyboard.Key;
  RIGHT: Phaser.Input.Keyboard.Key;
  SPACE: Phaser.Input.Keyboard.Key;
  E: Phaser.Input.Keyboard.Key;
  F: Phaser.Input.Keyboard.Key;
  ONE: Phaser.Input.Keyboard.Key;
  TWO: Phaser.Input.Keyboard.Key;
  NUMPAD_ONE: Phaser.Input.Keyboard.Key;
  NUMPAD_TWO: Phaser.Input.Keyboard.Key;
  M: Phaser.Input.Keyboard.Key;
}

/**
 * Captura las entradas de teclado (WASD / Flechas / ESPACIO / E / F / 1 / 2 / M) y ratón,
 * transformándolas en un PlayerInputSnapshot desacoplado y serializable
 * para predicción local o envío a un servidor autoritativo.
 */
export class InputController {
  private readonly scene: Phaser.Scene;
  private keys: WASDKeyMap | null = null;
  private sequenceCounter: number = 0;

  constructor(scene: Phaser.Scene) {
    this.scene = scene;
    this.initializeKeyboard();
  }

  private initializeKeyboard(): void {
    const keyboard = this.scene.input.keyboard;
    if (!keyboard) return;

    this.keys = keyboard.addKeys({
      W: Phaser.Input.Keyboard.KeyCodes.W,
      A: Phaser.Input.Keyboard.KeyCodes.A,
      S: Phaser.Input.Keyboard.KeyCodes.S,
      D: Phaser.Input.Keyboard.KeyCodes.D,
      UP: Phaser.Input.Keyboard.KeyCodes.UP,
      LEFT: Phaser.Input.Keyboard.KeyCodes.LEFT,
      DOWN: Phaser.Input.Keyboard.KeyCodes.DOWN,
      RIGHT: Phaser.Input.Keyboard.KeyCodes.RIGHT,
      SPACE: Phaser.Input.Keyboard.KeyCodes.SPACE,
      E: Phaser.Input.Keyboard.KeyCodes.E,
      F: Phaser.Input.Keyboard.KeyCodes.F,
      ONE: Phaser.Input.Keyboard.KeyCodes.ONE,
      TWO: Phaser.Input.Keyboard.KeyCodes.TWO,
      NUMPAD_ONE: Phaser.Input.Keyboard.KeyCodes.NUMPAD_ONE,
      NUMPAD_TWO: Phaser.Input.Keyboard.KeyCodes.NUMPAD_TWO,
      M: Phaser.Input.Keyboard.KeyCodes.M,
    }) as WASDKeyMap;

    // Evitar que ESPACIO, E, F, 1 o 2 activen controles del navegador o desplacen la página
    keyboard.addCapture([
      Phaser.Input.Keyboard.KeyCodes.SPACE,
      Phaser.Input.Keyboard.KeyCodes.E,
      Phaser.Input.Keyboard.KeyCodes.F,
      Phaser.Input.Keyboard.KeyCodes.ONE,
      Phaser.Input.Keyboard.KeyCodes.TWO,
    ]);
  }

  public sampleInputSnapshot(currentTimeMs: number): PlayerInputSnapshot {
    let moveX = 0;
    let moveY = 0;

    if (this.keys) {
      const leftPressed = this.keys.A.isDown || this.keys.LEFT.isDown;
      const rightPressed = this.keys.D.isDown || this.keys.RIGHT.isDown;
      const upPressed = this.keys.W.isDown || this.keys.UP.isDown;
      const downPressed = this.keys.S.isDown || this.keys.DOWN.isDown;

      if (leftPressed) moveX -= 1;
      if (rightPressed) moveX += 1;
      if (upPressed) moveY -= 1;
      if (downPressed) moveY += 1;
    }

    const pointer = this.scene.input.activePointer;
    // Convertir las coordenadas de pantalla del puntero a coordenadas del mundo según la cámara principal
    const worldPoint = this.scene.cameras.main.getWorldPoint(
      pointer.x,
      pointer.y
    );

    const isPrimaryFirePressed = pointer.leftButtonDown();
    const isSecondaryFirePressed = pointer.rightButtonDown();
    const isSpecialAbilityPressed = this.keys ? this.keys.SPACE.isDown : false;
    const isSpecialAbilityJustPressed = this.keys
      ? Phaser.Input.Keyboard.JustDown(this.keys.SPACE)
      : false;
    const isParryJustPressed = this.keys
      ? Phaser.Input.Keyboard.JustDown(this.keys.E)
      : false;
    const isStationInteractJustPressed = this.keys
      ? Phaser.Input.Keyboard.JustDown(this.keys.F)
      : false;
    const isAuxSlot1JustPressed = this.keys
      ? Phaser.Input.Keyboard.JustDown(this.keys.ONE) ||
        Phaser.Input.Keyboard.JustDown(this.keys.NUMPAD_ONE)
      : false;
    const isAuxSlot2JustPressed = this.keys
      ? Phaser.Input.Keyboard.JustDown(this.keys.TWO) ||
        Phaser.Input.Keyboard.JustDown(this.keys.NUMPAD_TWO)
      : false;
    const isMinimapToggleJustPressed = this.keys
      ? Phaser.Input.Keyboard.JustDown(this.keys.M)
      : false;

    this.sequenceCounter += 1;

    return {
      sequenceNumber: this.sequenceCounter,
      moveX,
      moveY,
      aimWorldX: worldPoint.x,
      aimWorldY: worldPoint.y,
      isPrimaryFirePressed,
      isSecondaryFirePressed,
      isSpecialAbilityPressed,
      isSpecialAbilityJustPressed,
      isParryJustPressed,
      isStationInteractJustPressed,
      isAuxSlot1JustPressed,
      isAuxSlot2JustPressed,
      isMinimapToggleJustPressed,
      timestamp: currentTimeMs,
    };
  }

  public destroy(): void {
    if (this.scene.input.keyboard && this.keys) {
      this.scene.input.keyboard.removeAllKeys(true);
    }
    this.keys = null;
  }
}
