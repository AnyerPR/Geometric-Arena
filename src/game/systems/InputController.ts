import Phaser from 'phaser';
import {
  ActiveInputMode,
  GamepadTelemetryState,
  PlayerInputSnapshot,
  Vector2D,
} from '../types/GameTypes';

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
  SHIFT: Phaser.Input.Keyboard.Key;
  E: Phaser.Input.Keyboard.Key;
  F: Phaser.Input.Keyboard.Key;
  R: Phaser.Input.Keyboard.Key;
  Q: Phaser.Input.Keyboard.Key;
  C: Phaser.Input.Keyboard.Key;
  V: Phaser.Input.Keyboard.Key;
  ONE: Phaser.Input.Keyboard.Key;
  TWO: Phaser.Input.Keyboard.Key;
  THREE: Phaser.Input.Keyboard.Key;
  NUMPAD_ONE: Phaser.Input.Keyboard.Key;
  NUMPAD_TWO: Phaser.Input.Keyboard.Key;
  NUMPAD_THREE: Phaser.Input.Keyboard.Key;
  M: Phaser.Input.Keyboard.Key;
}

export type TouchOneShotAction =
  | 'PARRY'
  | 'ABILITY'
  | 'SLOT_1'
  | 'SLOT_2'
  | 'INTERACT'
  | 'DODGE'
  | 'LIGHT_ATTACK'
  | 'HEAVY_ATTACK'
  | 'KICK'
  | 'RELOAD'
  | 'UNARMED'
  | 'SHIP_MELEE'
  | 'STUN_GRENADE'
  | 'STUN_MINE'
  | 'CYCLE_WEAPON';

interface TouchControlRuntimeState {
  moveX: number;
  moveY: number;
  aimX: number;
  aimY: number;
  isFiring: boolean;
  isBlocking: boolean;
  isTouchActive: boolean;
}

interface GamepadPreviousButtonsState {
  ability: boolean;
  parry: boolean;
  slot1: boolean;
  slot2: boolean;
  interact: boolean;
  minimap: boolean;
  hud: boolean;
  evolutionTree: boolean;
  cancelB: boolean;
  rb: boolean;
}

const STICK_MOVE_DEADZONE = 0.18;
const STICK_AIM_DEADZONE = 0.2;
const TRIGGER_PRESS_THRESHOLD = 0.28;
const VIRTUAL_AIM_PROJECTION_DIST_PX = 280;

/**
 * Determina si existe un campo de texto con foco activo en el DOM (INPUT, TEXTAREA, SELECT, contentEditable).
 */
export function isDomTextInputFocused(): boolean {
  if (typeof document === 'undefined') {
    return false;
  }
  const activeEl = document.activeElement as HTMLElement | null;
  if (!activeEl) {
    return false;
  }
  const tagName = activeEl.tagName?.toUpperCase();
  if (
    tagName === 'INPUT' ||
    tagName === 'TEXTAREA' ||
    tagName === 'SELECT' ||
    activeEl.isContentEditable
  ) {
    return true;
  }
  return false;
}

/**
 * Determina si el juego debe bloquear las entradas de movimiento y combate
 * porque hay un menú, modal, sala de espera o campo de texto abierto o activo.
 */
export function isDomTextInputOrModalActive(
  explicitBlocked: boolean = false
): boolean {
  if (explicitBlocked) {
    return true;
  }
  if (isDomTextInputFocused()) {
    return true;
  }
  if (typeof document !== 'undefined' && typeof document.querySelector === 'function') {
    const openDialog = document.querySelector(
      '[role="dialog"][aria-modal="true"], [data-gameplay-modal="true"]'
    );
    if (openDialog !== null) {
      return true;
    }
  }
  return false;
}

/**
 * Determina si un evento `wheel` debe ignorarse para el cambio de arma del piloto
 * porque hay un modal/menú abierto o el cursor está sobre un contenedor UI desplazable.
 */
export function shouldIgnoreWheelForWeaponSwitch(
  target: EventTarget | null,
  gameplayBlocked: boolean
): boolean {
  if (isDomTextInputOrModalActive(gameplayBlocked)) {
    return true;
  }
  if (!target || typeof (target as HTMLElement).closest !== 'function') {
    return false;
  }
  const el = target as HTMLElement;
  if (
    el.closest(
      '[role="dialog"], [aria-modal="true"], [data-gameplay-modal="true"], [data-ui-scroll="true"], .touch-scroll-y, input, textarea, select'
    )
  ) {
    return true;
  }
  // Comprobar si algún ancestro (excluyendo body/html) tiene scroll vertical real activo
  let node: HTMLElement | null = el;
  while (
    node &&
    node.tagName !== 'BODY' &&
    node.tagName !== 'HTML' &&
    node.tagName !== 'CANVAS'
  ) {
    if (
      typeof window !== 'undefined' &&
      typeof window.getComputedStyle === 'function'
    ) {
      const style = window.getComputedStyle(node);
      const oy = style.overflowY;
      if (
        (oy === 'auto' || oy === 'scroll') &&
        node.scrollHeight > node.clientHeight + 2
      ) {
        return true;
      }
    }
    node = node.parentElement;
  }
  return false;
}

/**
 * Captura de forma unificada las entradas de:
 * - Teclado + Ratón (WASD / Flechas / ESPACIO / E / F / 1 / 2 / M)
 * - Controles Táctiles (Joysticks gemelos + botones ergonómicos en móvil/tablet)
 * - Mandos / Gamepads HTML5 (PC y Móvil: Xbox, PlayStation, Switch, Bluetooth/USB-C)
 */
export class InputController {
  private readonly scene: Phaser.Scene;
  private keys: WASDKeyMap | null = null;
  private sequenceCounter: number = 0;
  private gameplayInputBlocked: boolean = false;
  private lastAimWorldX: number = 2100;
  private lastAimWorldY: number = 2100;

  private activeInputMode: ActiveInputMode = 'KEYBOARD_MOUSE';
  private virtualAimAngleRad: number = 0;
  private lastMouseScreenX: number = -1;
  private lastMouseScreenY: number = -1;
  private gamepadConnected: boolean = false;
  private gamepadId: string | null = null;

  private readonly touchState: TouchControlRuntimeState = {
    moveX: 0,
    moveY: 0,
    aimX: 0,
    aimY: 0,
    isFiring: false,
    isBlocking: false,
    isTouchActive: false,
  };

  private prevPrimaryFireDown: boolean = false;
  private prevMouseLeftDown: boolean = false;
  private keyboardSpaceDown: boolean = false;
  private queuedKeyboardSpaceJustDown: boolean = false;
  private queuedWheelWeaponDelta: -1 | 0 | 1 = 0;
  private lastWheelSwitchAtMs: number = -Infinity;
  private readonly queuedTouchActions: Set<TouchOneShotAction> = new Set();

  private prevGamepadButtons: GamepadPreviousButtonsState = {
    ability: false,
    parry: false,
    slot1: false,
    slot2: false,
    interact: false,
    minimap: false,
    hud: false,
    evolutionTree: false,
    cancelB: false,
    rb: false,
  };

  private readonly handleWindowPointerMove: (event: PointerEvent) => void;
  private readonly handleWindowWheel: (event: WheelEvent) => void;
  private readonly handleWindowKeyDown: (event: KeyboardEvent) => void;
  private readonly handleWindowKeyUp: (event: KeyboardEvent) => void;
  private readonly handleWindowBlur: () => void;
  private readonly handleGamepadConnected: (event: GamepadEvent) => void;
  private readonly handleGamepadDisconnected: () => void;

  constructor(scene: Phaser.Scene) {
    this.scene = scene;
    this.initializeKeyboard();
    this.scene.input.mouse?.disableContextMenu();

    const isSpaceKeyEvent = (event: KeyboardEvent): boolean =>
      event.code === 'Space' ||
      event.key === ' ' ||
      event.key === 'Spacebar' ||
      event.keyCode === 32;

    const isTextEditableTarget = (target: EventTarget | null): boolean => {
      const el = target as HTMLElement | null;
      if (!el || typeof el.tagName !== 'string') return false;
      const tag = el.tagName.toUpperCase();
      return (
        tag === 'INPUT' ||
        tag === 'TEXTAREA' ||
        tag === 'SELECT' ||
        Boolean(el.isContentEditable)
      );
    };

    this.handleWindowKeyDown = (event: KeyboardEvent) => {
      if (!isSpaceKeyEvent(event)) return;
      if (isTextEditableTarget(event.target) || this.isGameplayInputBlocked()) {
        return;
      }

      // Evita scroll de página o activación accidental de un <button> del HUD enfocado
      event.preventDefault();
      if (typeof document !== 'undefined') {
        const activeEl = document.activeElement as HTMLElement | null;
        if (
          activeEl &&
          (activeEl.tagName === 'BUTTON' || activeEl.tagName === 'A') &&
          typeof activeEl.blur === 'function'
        ) {
          activeEl.blur();
        }
      }

      if (!event.repeat && !this.keyboardSpaceDown) {
        this.keyboardSpaceDown = true;
        this.queuedKeyboardSpaceJustDown = true;
        this.activeInputMode = 'KEYBOARD_MOUSE';
      }
    };

    this.handleWindowKeyUp = (event: KeyboardEvent) => {
      if (!isSpaceKeyEvent(event)) return;
      this.keyboardSpaceDown = false;
      if (!isTextEditableTarget(event.target) && !this.isGameplayInputBlocked()) {
        event.preventDefault();
      }
    };

    this.handleWindowBlur = () => {
      this.keyboardSpaceDown = false;
      this.queuedKeyboardSpaceJustDown = false;
    };

    this.handleWindowPointerMove = (event: PointerEvent) => {
      if (event.pointerType === 'mouse') {
        const dx = Math.abs(event.clientX - this.lastMouseScreenX);
        const dy = Math.abs(event.clientY - this.lastMouseScreenY);
        if (dx > 2 || dy > 2) {
          this.lastMouseScreenX = event.clientX;
          this.lastMouseScreenY = event.clientY;
          this.activeInputMode = 'KEYBOARD_MOUSE';
        }
      }
    };

    this.handleWindowWheel = (event: WheelEvent) => {
      if (Math.abs(event.deltaY) < 4) return;
      if (
        shouldIgnoreWheelForWeaponSwitch(
          event.target,
          this.gameplayInputBlocked
        )
      ) {
        return;
      }
      const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
      if (now - this.lastWheelSwitchAtMs < 85) {
        return;
      }
      this.lastWheelSwitchAtMs = now;
      this.queuedWheelWeaponDelta = event.deltaY > 0 ? 1 : -1;
      this.activeInputMode = 'KEYBOARD_MOUSE';
    };

    this.handleGamepadConnected = (event: GamepadEvent) => {
      this.gamepadConnected = true;
      this.gamepadId = event.gamepad?.id ?? 'Mando conectado';
      this.activeInputMode = 'GAMEPAD';
    };

    this.handleGamepadDisconnected = () => {
      this.refreshConnectedGamepadMetadata();
    };

    if (typeof window !== 'undefined') {
      window.addEventListener('pointermove', this.handleWindowPointerMove, {
        passive: true,
      });
      window.addEventListener('wheel', this.handleWindowWheel, {
        passive: true,
      });
      window.addEventListener('keydown', this.handleWindowKeyDown, {
        capture: true,
      });
      window.addEventListener('keyup', this.handleWindowKeyUp, {
        capture: true,
      });
      window.addEventListener('blur', this.handleWindowBlur);
      window.addEventListener('gamepadconnected', this.handleGamepadConnected);
      window.addEventListener(
        'gamepaddisconnected',
        this.handleGamepadDisconnected
      );
      this.refreshConnectedGamepadMetadata();
    }
  }

  private initializeKeyboard(): void {
    const keyboard = this.scene.input.keyboard;
    if (!keyboard) return;

    // Registrar teclas con enableCapture = false para no interceptar ni bloquear
    // la escritura normal (W, A, S, D, E, F, 1, 2, ESPACIO, M) en campos <input> HTML.
    this.keys = keyboard.addKeys(
      {
        W: Phaser.Input.Keyboard.KeyCodes.W,
        A: Phaser.Input.Keyboard.KeyCodes.A,
        S: Phaser.Input.Keyboard.KeyCodes.S,
        D: Phaser.Input.Keyboard.KeyCodes.D,
        UP: Phaser.Input.Keyboard.KeyCodes.UP,
        LEFT: Phaser.Input.Keyboard.KeyCodes.LEFT,
        DOWN: Phaser.Input.Keyboard.KeyCodes.DOWN,
        RIGHT: Phaser.Input.Keyboard.KeyCodes.RIGHT,
        SPACE: Phaser.Input.Keyboard.KeyCodes.SPACE,
        SHIFT: Phaser.Input.Keyboard.KeyCodes.SHIFT,
        E: Phaser.Input.Keyboard.KeyCodes.E,
        F: Phaser.Input.Keyboard.KeyCodes.F,
        R: Phaser.Input.Keyboard.KeyCodes.R,
        Q: Phaser.Input.Keyboard.KeyCodes.Q,
        C: Phaser.Input.Keyboard.KeyCodes.C,
        V: Phaser.Input.Keyboard.KeyCodes.V,
        ONE: Phaser.Input.Keyboard.KeyCodes.ONE,
        TWO: Phaser.Input.Keyboard.KeyCodes.TWO,
        THREE: Phaser.Input.Keyboard.KeyCodes.THREE,
        NUMPAD_ONE: Phaser.Input.Keyboard.KeyCodes.NUMPAD_ONE,
        NUMPAD_TWO: Phaser.Input.Keyboard.KeyCodes.NUMPAD_TWO,
        NUMPAD_THREE: Phaser.Input.Keyboard.KeyCodes.NUMPAD_THREE,
        M: Phaser.Input.Keyboard.KeyCodes.M,
      },
      false
    ) as WASDKeyMap;

    keyboard.clearCaptures();
  }

  public setGameplayInputBlocked(blocked: boolean): void {
    const wasBlocked = this.gameplayInputBlocked;
    this.gameplayInputBlocked = blocked;
    if (blocked || (wasBlocked && !blocked)) {
      this.resetKeyboardKeys();
      this.resetTouchControls();
    }
  }

  public isGameplayInputBlocked(): boolean {
    return isDomTextInputOrModalActive(this.gameplayInputBlocked);
  }

  public resetKeyboardKeys(): void {
    this.keyboardSpaceDown = false;
    this.queuedKeyboardSpaceJustDown = false;
    this.queuedWheelWeaponDelta = 0;
    this.prevMouseLeftDown = false;
    if (!this.keys) return;
    const keyList = Object.values(this.keys) as Phaser.Input.Keyboard.Key[];
    for (const key of keyList) {
      key?.reset();
    }
  }

  public setTouchMoveVector(x: number, y: number): void {
    const clampedX = Phaser.Math.Clamp(x, -1, 1);
    const clampedY = Phaser.Math.Clamp(y, -1, 1);
    this.touchState.moveX = clampedX;
    this.touchState.moveY = clampedY;
    if (Math.hypot(clampedX, clampedY) > 0.08) {
      this.touchState.isTouchActive = true;
      this.activeInputMode = 'TOUCH';
    }
  }

  public setTouchAimVector(x: number, y: number, isFiring: boolean): void {
    const clampedX = Phaser.Math.Clamp(x, -1, 1);
    const clampedY = Phaser.Math.Clamp(y, -1, 1);
    this.touchState.aimX = clampedX;
    this.touchState.aimY = clampedY;
    this.touchState.isFiring = isFiring;
    const mag = Math.hypot(clampedX, clampedY);
    if (mag > 0.12 || isFiring) {
      this.touchState.isTouchActive = true;
      this.activeInputMode = 'TOUCH';
      if (mag > 0.12) {
        this.virtualAimAngleRad = Math.atan2(clampedY, clampedX);
      }
    }
  }

  public getCurrentTouchAimActive(): boolean {
    return (
      this.touchState.isFiring ||
      Math.hypot(this.touchState.aimX, this.touchState.aimY) > 0.12
    );
  }

  public setTouchBlockPressed(isBlocking: boolean): void {
    this.touchState.isBlocking = isBlocking;
    if (isBlocking) {
      this.touchState.isTouchActive = true;
      this.activeInputMode = 'TOUCH';
    }
  }

  public queueTouchAction(action: TouchOneShotAction): void {
    this.touchState.isTouchActive = true;
    this.activeInputMode = 'TOUCH';
    this.queuedTouchActions.add(action);
  }

  public resetTouchControls(): void {
    this.touchState.moveX = 0;
    this.touchState.moveY = 0;
    this.touchState.aimX = 0;
    this.touchState.aimY = 0;
    this.touchState.isFiring = false;
    this.touchState.isBlocking = false;
    this.queuedTouchActions.clear();
  }

  public isTouchManualAimActive(threshold: number = 0.34): boolean {
    return Math.hypot(this.touchState.aimX, this.touchState.aimY) >= threshold;
  }

  public setVirtualAimAngle(angleRad: number): void {
    this.virtualAimAngleRad = angleRad;
  }

  public getInputDeviceTelemetry(): GamepadTelemetryState {
    return {
      connected: this.gamepadConnected,
      id: this.gamepadId,
      activeInputMode: this.activeInputMode,
    };
  }

  private getActiveGamepad(): Gamepad | null {
    if (
      typeof navigator === 'undefined' ||
      typeof navigator.getGamepads !== 'function'
    ) {
      return null;
    }
    const pads = navigator.getGamepads();
    if (!pads) return null;
    for (let i = 0; i < pads.length; i++) {
      const pad = pads[i];
      if (pad && pad.connected) {
        return pad;
      }
    }
    return null;
  }

  private refreshConnectedGamepadMetadata(): void {
    const pad = this.getActiveGamepad();
    if (pad) {
      this.gamepadConnected = true;
      this.gamepadId = pad.id || 'Mando estándar';
    } else {
      this.gamepadConnected = false;
      this.gamepadId = null;
      if (this.activeInputMode === 'GAMEPAD') {
        this.activeInputMode = this.touchState.isTouchActive
          ? 'TOUCH'
          : 'KEYBOARD_MOUSE';
      }
    }
  }

  private isGamepadButtonPressed(
    pad: Gamepad,
    index: number,
    threshold: number = 0.5
  ): boolean {
    const btn = pad.buttons[index];
    if (!btn) return false;
    return btn.pressed || btn.value >= threshold;
  }

  private applyDeadzone(
    x: number,
    y: number,
    deadzone: number
  ): { x: number; y: number; magnitude: number } {
    const mag = Math.hypot(x, y);
    if (mag < deadzone) {
      return { x: 0, y: 0, magnitude: 0 };
    }
    const normalizedMag = Math.min(1, (mag - deadzone) / (1 - deadzone));
    return {
      x: (x / mag) * normalizedMag,
      y: (y / mag) * normalizedMag,
      magnitude: normalizedMag,
    };
  }

  public sampleInputSnapshot(
    currentTimeMs: number,
    playerWorldPos?: Vector2D
  ): PlayerInputSnapshot {
    // Si hay un menú, modal, sala de espera o campo de texto activo, no interpretar
    // teclas de movimiento ni de combate y limpiar estados retenidos de Phaser.
    if (this.isGameplayInputBlocked()) {
      this.resetKeyboardKeys();
      this.resetTouchControls();

      let gamepadEvolutionTreeJustPressed = false;
      let gamepadCancelBJustPressed = false;
      const pad = this.getActiveGamepad();
      if (pad && !isDomTextInputFocused()) {
        const bPressed = this.isGamepadButtonPressed(pad, 1);
        const l3Pressed = this.isGamepadButtonPressed(pad, 10);
        gamepadEvolutionTreeJustPressed =
          l3Pressed && !this.prevGamepadButtons.evolutionTree;
        gamepadCancelBJustPressed =
          bPressed && !this.prevGamepadButtons.cancelB;
        this.prevGamepadButtons = {
          ...this.prevGamepadButtons,
          evolutionTree: l3Pressed,
          cancelB: bPressed,
        };
      }

      this.sequenceCounter += 1;
      return {
        sequenceNumber: this.sequenceCounter,
        moveX: 0,
        moveY: 0,
        aimWorldX: this.lastAimWorldX,
        aimWorldY: this.lastAimWorldY,
        isPrimaryFirePressed: false,
        isPrimaryFireJustPressed: false,
        isSecondaryFirePressed: false,
        isSpecialAbilityPressed: false,
        isSpecialAbilityJustPressed: false,
        isParryJustPressed: false,
        isStationInteractJustPressed: false,
        isAuxSlot1JustPressed: false,
        isAuxSlot2JustPressed: false,
        isSlot3UnarmedJustPressed: false,
        isDodgeJustPressed: false,
        isHeavyAttackJustPressed: false,
        isKickJustPressed: false,
        isReloadJustPressed: false,
        isShipMeleeJustPressed: false,
        isShipRangedFirePressed: false,
        isStunGrenadeJustPressed: false,
        isStunMineJustPressed: false,
        wheelWeaponSwitchDelta: 0,
        isMinimapToggleJustPressed: false,
        isHudToggleJustPressed: false,
        isEvolutionTreeToggleJustPressed: gamepadEvolutionTreeJustPressed,
        isGamepadCancelJustPressed: gamepadCancelBJustPressed,
        timestamp: currentTimeMs,
      };
    }

    let moveX = 0;
    let moveY = 0;

    // 1. Entrada de teclado (WASD / Flechas)
    let keyboardMovementActive = false;
    if (this.keys) {
      const leftPressed = this.keys.A.isDown || this.keys.LEFT.isDown;
      const rightPressed = this.keys.D.isDown || this.keys.RIGHT.isDown;
      const upPressed = this.keys.W.isDown || this.keys.UP.isDown;
      const downPressed = this.keys.S.isDown || this.keys.DOWN.isDown;

      if (leftPressed) moveX -= 1;
      if (rightPressed) moveX += 1;
      if (upPressed) moveY -= 1;
      if (downPressed) moveY += 1;
      keyboardMovementActive = moveX !== 0 || moveY !== 0;
      if (keyboardMovementActive) {
        this.activeInputMode = 'KEYBOARD_MOUSE';
      }
    }

    // 2. Entrada de controles táctiles (joystick izquierdo)
    const touchMoveMag = Math.hypot(
      this.touchState.moveX,
      this.touchState.moveY
    );
    if (touchMoveMag > 0.08) {
      moveX = this.touchState.moveX;
      moveY = this.touchState.moveY;
    }

    // 3. Entrada de Mando / Gamepad (PC y Móvil: Bluetooth o USB)
    const pad = this.getActiveGamepad();
    let gamepadPrimaryFire = false;
    let gamepadRangedFire = false;
    let gamepadShipMeleeJustPressed = false;
    let gamepadAbilityPressed = false;
    let gamepadAbilityJustPressed = false;
    let gamepadParryJustPressed = false;
    let gamepadSlot1JustPressed = false;
    let gamepadSlot2JustPressed = false;
    let gamepadInteractJustPressed = false;
    let gamepadMinimapJustPressed = false;
    let gamepadHudJustPressed = false;
    let gamepadEvolutionTreeJustPressed = false;
    let gamepadCancelBJustPressed = false;

    if (pad) {
      this.gamepadConnected = true;
      this.gamepadId = pad.id || 'Mando estándar';

      // Stick izquierdo (axes 0, 1) + Cruceta D-Pad (buttons 12..15)
      const leftStick = this.applyDeadzone(
        pad.axes[0] ?? 0,
        pad.axes[1] ?? 0,
        STICK_MOVE_DEADZONE
      );
      let dpadX = 0;
      let dpadY = 0;
      if (this.isGamepadButtonPressed(pad, 14)) dpadX -= 1; // Left
      if (this.isGamepadButtonPressed(pad, 15)) dpadX += 1; // Right
      if (this.isGamepadButtonPressed(pad, 12)) dpadY -= 1; // Up
      if (this.isGamepadButtonPressed(pad, 13)) dpadY += 1; // Down

      const padMoveX = dpadX !== 0 ? dpadX : leftStick.x;
      const padMoveY = dpadY !== 0 ? dpadY : leftStick.y;
      const padMoveMag = Math.hypot(padMoveX, padMoveY);

      if (padMoveMag > 0.05) {
        moveX = padMoveX;
        moveY = padMoveY;
        this.activeInputMode = 'GAMEPAD';
      }

      // Stick derecho (axes 2, 3) para apuntado 360°
      const rightStick = this.applyDeadzone(
        pad.axes[2] ?? 0,
        pad.axes[3] ?? 0,
        STICK_AIM_DEADZONE
      );
      if (rightStick.magnitude > 0.05) {
        this.virtualAimAngleRad = Math.atan2(rightStick.y, rightStick.x);
        this.activeInputMode = 'GAMEPAD';
      } else if (
        this.activeInputMode === 'GAMEPAD' &&
        padMoveMag > 0.35 &&
        !this.isGamepadButtonPressed(pad, 7, TRIGGER_PRESS_THRESHOLD)
      ) {
        // Si el jugador solo mueve el stick izquierdo sin usar el derecho, alinea suavemente el apuntado
        this.virtualAimAngleRad = Math.atan2(padMoveY, padMoveX);
      }

      // Mapeo estándar de botones (Xbox / PlayStation / Switch / Mandos móviles):
      // RT (7) o RB (5): Disparo principal
      // LT (6) o B/Círculo (1): Parry [E]
      // A/Cruz (0): Habilidad de Evolución [ESPACIO]
      // X/Cuadrado (2): Habilidad Auxiliar Ranura [1]
      // Y/Triángulo (3): Habilidad Auxiliar Ranura [2]
      // LB (4) o R3 (11): Interactuar con Estación [F]
      // Select/Back (8): Minimapa [M]
      // Start/Options (9): Mostrar/Ocultar HUD [V]
      // L3 (10): Abrir/Cerrar Árbol de Evoluciones [T]
      const rtPressed = this.isGamepadButtonPressed(
        pad,
        7,
        TRIGGER_PRESS_THRESHOLD
      );
      const rbPressed = this.isGamepadButtonPressed(pad, 5);
      const ltPressed = this.isGamepadButtonPressed(
        pad,
        6,
        TRIGGER_PRESS_THRESHOLD
      );
      const aPressed = this.isGamepadButtonPressed(pad, 0);
      const bPressed = this.isGamepadButtonPressed(pad, 1);
      const xPressed = this.isGamepadButtonPressed(pad, 2);
      const yPressed = this.isGamepadButtonPressed(pad, 3);
      const lbPressed =
        this.isGamepadButtonPressed(pad, 4) ||
        this.isGamepadButtonPressed(pad, 11);
      const selectPressed = this.isGamepadButtonPressed(pad, 8);
      const startPressed = this.isGamepadButtonPressed(pad, 9);
      const l3Pressed = this.isGamepadButtonPressed(pad, 10);

      gamepadPrimaryFire = rtPressed || rbPressed;
      gamepadRangedFire = rtPressed;
      gamepadShipMeleeJustPressed = rbPressed && !this.prevGamepadButtons.rb;
      gamepadAbilityPressed = aPressed;
      const parryDown = ltPressed || bPressed;

      if (
        gamepadPrimaryFire ||
        gamepadAbilityPressed ||
        parryDown ||
        xPressed ||
        yPressed ||
        lbPressed ||
        selectPressed ||
        startPressed ||
        l3Pressed
      ) {
        this.activeInputMode = 'GAMEPAD';
      }

      gamepadAbilityJustPressed =
        gamepadAbilityPressed && !this.prevGamepadButtons.ability;
      gamepadParryJustPressed = parryDown && !this.prevGamepadButtons.parry;
      gamepadSlot1JustPressed = xPressed && !this.prevGamepadButtons.slot1;
      gamepadSlot2JustPressed = yPressed && !this.prevGamepadButtons.slot2;
      gamepadInteractJustPressed =
        lbPressed && !this.prevGamepadButtons.interact;
      gamepadMinimapJustPressed =
        selectPressed && !this.prevGamepadButtons.minimap;
      gamepadHudJustPressed = startPressed && !this.prevGamepadButtons.hud;
      gamepadEvolutionTreeJustPressed =
        l3Pressed && !this.prevGamepadButtons.evolutionTree;
      gamepadCancelBJustPressed = bPressed && !this.prevGamepadButtons.cancelB;

      this.prevGamepadButtons = {
        ability: gamepadAbilityPressed,
        parry: parryDown,
        slot1: xPressed,
        slot2: yPressed,
        interact: lbPressed,
        minimap: selectPressed,
        hud: startPressed,
        evolutionTree: l3Pressed,
        cancelB: bPressed,
        rb: rbPressed,
      };
    } else if (this.gamepadConnected) {
      this.refreshConnectedGamepadMetadata();
      this.prevGamepadButtons = {
        ability: false,
        parry: false,
        slot1: false,
        slot2: false,
        interact: false,
        minimap: false,
        hud: false,
        evolutionTree: false,
        cancelB: false,
        rb: false,
      };
    }

    // Si en modo táctil solo se mueve el joystick izquierdo (sin tocar el derecho), orientar hacia el movimiento
    if (
      this.activeInputMode === 'TOUCH' &&
      touchMoveMag > 0.25 &&
      Math.hypot(this.touchState.aimX, this.touchState.aimY) <= 0.12 &&
      !this.touchState.isFiring
    ) {
      this.virtualAimAngleRad = Math.atan2(
        this.touchState.moveY,
        this.touchState.moveX
      );
    }

    // 4. Coordenadas de apuntado en el mundo (Ratón vs Mando / Táctil)
    const pointer = this.scene.input.activePointer;
    let aimWorldX: number;
    let aimWorldY: number;

    if (this.activeInputMode === 'KEYBOARD_MOUSE' || !playerWorldPos) {
      const worldPoint = this.scene.cameras.main.getWorldPoint(
        pointer.x,
        pointer.y
      );
      aimWorldX = worldPoint.x;
      aimWorldY = worldPoint.y;
      if (playerWorldPos) {
        this.virtualAimAngleRad = Phaser.Math.Angle.Between(
          playerWorldPos.x,
          playerWorldPos.y,
          aimWorldX,
          aimWorldY
        );
      }
    } else {
      aimWorldX =
        playerWorldPos.x +
        Math.cos(this.virtualAimAngleRad) * VIRTUAL_AIM_PROJECTION_DIST_PX;
      aimWorldY =
        playerWorldPos.y +
        Math.sin(this.virtualAimAngleRad) * VIRTUAL_AIM_PROJECTION_DIST_PX;
    }
    this.lastAimWorldX = aimWorldX;
    this.lastAimWorldY = aimWorldY;

    // 5. Combinar acciones de teclado/ratón + táctil + mando
    // En modo táctil evitamos que el toque en pantalla dispare por el activePointer de Phaser
    const isMouseFirePressed =
      this.activeInputMode === 'KEYBOARD_MOUSE' &&
      pointer.leftButtonDown() &&
      !pointer.wasTouch;
    const isMouseLeftJustPressed = isMouseFirePressed && !this.prevMouseLeftDown;
    this.prevMouseLeftDown = isMouseFirePressed;

    const isMouseRightPressed =
      this.activeInputMode === 'KEYBOARD_MOUSE' &&
      pointer.rightButtonDown() &&
      !pointer.wasTouch;
    const isSecondaryFirePressed =
      isMouseRightPressed || this.touchState.isBlocking;

    const touchLightAttackTriggered =
      this.queuedTouchActions.delete('LIGHT_ATTACK');
    const isPrimaryFirePressed =
      isMouseFirePressed ||
      this.touchState.isFiring ||
      touchLightAttackTriggered ||
      gamepadPrimaryFire;
    const isPrimaryFireJustPressed =
      (isPrimaryFirePressed && !this.prevPrimaryFireDown) ||
      touchLightAttackTriggered;
    this.prevPrimaryFireDown =
      isMouseFirePressed || this.touchState.isFiring || gamepadPrimaryFire;

    const touchAbilityTriggered = this.queuedTouchActions.delete('ABILITY');
    const touchParryTriggered = this.queuedTouchActions.delete('PARRY');
    const touchSlot1Triggered = this.queuedTouchActions.delete('SLOT_1');
    const touchSlot2Triggered = this.queuedTouchActions.delete('SLOT_2');
    const touchUnarmedTriggered = this.queuedTouchActions.delete('UNARMED');
    const touchInteractTriggered = this.queuedTouchActions.delete('INTERACT');
    const touchDodgeTriggered = this.queuedTouchActions.delete('DODGE');
    const touchHeavyAttackTriggered =
      this.queuedTouchActions.delete('HEAVY_ATTACK');
    const touchKickTriggered = this.queuedTouchActions.delete('KICK');
    const touchReloadTriggered = this.queuedTouchActions.delete('RELOAD');
    const touchShipMeleeTriggered = this.queuedTouchActions.delete('SHIP_MELEE');
    const touchStunGrenadeTriggered =
      this.queuedTouchActions.delete('STUN_GRENADE');
    const touchStunMineTriggered = this.queuedTouchActions.delete('STUN_MINE');
    const touchCycleWeaponTriggered =
      this.queuedTouchActions.delete('CYCLE_WEAPON');

    const windowSpaceJustDown = this.queuedKeyboardSpaceJustDown;
    this.queuedKeyboardSpaceJustDown = false;
    const phaserSpaceJustDown = this.keys
      ? Phaser.Input.Keyboard.JustDown(this.keys.SPACE)
      : false;
    const spaceJustDown = windowSpaceJustDown || phaserSpaceJustDown;
    const qJustDown = this.keys
      ? Phaser.Input.Keyboard.JustDown(this.keys.Q)
      : false;
    const shiftJustDown = this.keys
      ? Phaser.Input.Keyboard.JustDown(this.keys.SHIFT)
      : false;
    const rJustDown = this.keys
      ? Phaser.Input.Keyboard.JustDown(this.keys.R)
      : false;
    const cJustDown = this.keys
      ? Phaser.Input.Keyboard.JustDown(this.keys.C)
      : false;
    const vJustDown = this.keys
      ? Phaser.Input.Keyboard.JustDown(this.keys.V)
      : false;
    const threeJustDown = this.keys
      ? Phaser.Input.Keyboard.JustDown(this.keys.THREE) ||
        Phaser.Input.Keyboard.JustDown(this.keys.NUMPAD_THREE)
      : false;

    const isSpecialAbilityPressed =
      this.keyboardSpaceDown ||
      (this.keys ? this.keys.SPACE.isDown : false) ||
      gamepadAbilityPressed ||
      touchAbilityTriggered;
    const isSpecialAbilityJustPressed =
      spaceJustDown || gamepadAbilityJustPressed || touchAbilityTriggered;
    const isParryJustPressed =
      (this.keys ? Phaser.Input.Keyboard.JustDown(this.keys.E) : false) ||
      gamepadParryJustPressed ||
      touchParryTriggered;
    const isStationInteractJustPressed =
      (this.keys ? Phaser.Input.Keyboard.JustDown(this.keys.F) : false) ||
      gamepadInteractJustPressed ||
      touchInteractTriggered;
    const isAuxSlot1JustPressed =
      (this.keys
        ? Phaser.Input.Keyboard.JustDown(this.keys.ONE) ||
          Phaser.Input.Keyboard.JustDown(this.keys.NUMPAD_ONE)
        : false) ||
      gamepadSlot1JustPressed ||
      touchSlot1Triggered;
    const isAuxSlot2JustPressed =
      (this.keys
        ? Phaser.Input.Keyboard.JustDown(this.keys.TWO) ||
          Phaser.Input.Keyboard.JustDown(this.keys.NUMPAD_TWO)
        : false) ||
      gamepadSlot2JustPressed ||
      touchSlot2Triggered;
    const isSlot3UnarmedJustPressed = threeJustDown || touchUnarmedTriggered;
    const isDodgeJustPressed = shiftJustDown || touchDodgeTriggered;
    const isHeavyAttackJustPressed =
      qJustDown ||
      spaceJustDown ||
      touchHeavyAttackTriggered ||
      touchAbilityTriggered ||
      gamepadAbilityJustPressed;
    const isKickJustPressed = cJustDown || vJustDown || touchKickTriggered;
    const isReloadJustPressed = rJustDown || touchReloadTriggered;

    // Combate de Nave diferenciado: Clic Izq = Láser Cuerpo a Cuerpo · Clic Der / RT / Stick = Cañones · Q = Granada · C = Mina
    const isShipMeleeJustPressed =
      isMouseLeftJustPressed ||
      gamepadShipMeleeJustPressed ||
      touchShipMeleeTriggered;
    const isShipRangedFirePressed =
      isMouseRightPressed ||
      this.touchState.isFiring ||
      gamepadRangedFire;
    const isStunGrenadeJustPressed = qJustDown || touchStunGrenadeTriggered;
    const isStunMineJustPressed = cJustDown || touchStunMineTriggered;

    const wheelWeaponSwitchDelta: -1 | 0 | 1 = touchCycleWeaponTriggered
      ? 1
      : this.queuedWheelWeaponDelta;
    this.queuedWheelWeaponDelta = 0;

    const isMinimapToggleJustPressed =
      (this.keys ? Phaser.Input.Keyboard.JustDown(this.keys.M) : false) ||
      gamepadMinimapJustPressed;
    const isHudToggleJustPressed = gamepadHudJustPressed;

    this.sequenceCounter += 1;

    return {
      sequenceNumber: this.sequenceCounter,
      moveX,
      moveY,
      aimWorldX,
      aimWorldY,
      isPrimaryFirePressed,
      isPrimaryFireJustPressed,
      isSecondaryFirePressed,
      isSpecialAbilityPressed,
      isSpecialAbilityJustPressed,
      isParryJustPressed,
      isStationInteractJustPressed,
      isAuxSlot1JustPressed,
      isAuxSlot2JustPressed,
      isSlot3UnarmedJustPressed,
      isDodgeJustPressed,
      isHeavyAttackJustPressed,
      isKickJustPressed,
      isReloadJustPressed,
      isShipMeleeJustPressed,
      isShipRangedFirePressed,
      isStunGrenadeJustPressed,
      isStunMineJustPressed,
      wheelWeaponSwitchDelta,
      isMinimapToggleJustPressed,
      isHudToggleJustPressed,
      isEvolutionTreeToggleJustPressed: gamepadEvolutionTreeJustPressed,
      isGamepadCancelJustPressed: gamepadCancelBJustPressed,
      timestamp: currentTimeMs,
    };
  }

  public destroy(): void {
    if (typeof window !== 'undefined') {
      window.removeEventListener('pointermove', this.handleWindowPointerMove);
      window.removeEventListener('wheel', this.handleWindowWheel);
      window.removeEventListener('keydown', this.handleWindowKeyDown, {
        capture: true,
      });
      window.removeEventListener('keyup', this.handleWindowKeyUp, {
        capture: true,
      });
      window.removeEventListener('blur', this.handleWindowBlur);
      window.removeEventListener(
        'gamepadconnected',
        this.handleGamepadConnected
      );
      window.removeEventListener(
        'gamepaddisconnected',
        this.handleGamepadDisconnected
      );
    }
    this.keyboardSpaceDown = false;
    this.queuedKeyboardSpaceJustDown = false;
    this.queuedWheelWeaponDelta = 0;
    if (this.scene.input.keyboard && this.keys) {
      this.scene.input.keyboard.removeAllKeys(true);
    }
    this.keys = null;
    this.queuedTouchActions.clear();
  }
}
