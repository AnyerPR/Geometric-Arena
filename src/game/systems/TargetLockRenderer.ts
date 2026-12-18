import Phaser from 'phaser';
import { LockedTargetResult } from './MobileTargetLock';

/**
 * Dibuja una retícula táctica animada de fijado de objetivo sobre el enemigo
 * seleccionado con el botón táctil "OBJETIVO" (exclusivo de modos NO ONLINE).
 */
export function drawMobileTargetLockReticle(
  graphics: Phaser.GameObjects.Graphics,
  originX: number,
  originY: number,
  target: LockedTargetResult | null,
  nowMs: number,
  accentHex: number = 0x22d3ee
): void {
  graphics.clear();
  if (!target) return;

  const pulse = 0.5 + 0.5 * Math.sin(nowMs * 0.011);
  const ringRadius = Math.max(24, target.radius + 11 + pulse * 4);
  const rotation = (nowMs * 0.0022) % (Math.PI * 2);

  // Línea de enlace sutil desde el jugador hasta el borde del anillo
  const dx = target.x - originX;
  const dy = target.y - originY;
  const dist = Math.hypot(dx, dy);
  if (dist > ringRadius + 44) {
    const ux = dx / dist;
    const uy = dy / dist;
    const startX = originX + ux * 42;
    const startY = originY + uy * 42;
    const endX = target.x - ux * (ringRadius + 4);
    const endY = target.y - uy * (ringRadius + 4);
    graphics.lineStyle(1.4, accentHex, 0.24 + pulse * 0.14);
    graphics.beginPath();
    graphics.moveTo(startX, startY);
    graphics.lineTo(endX, endY);
    graphics.strokePath();
  }

  // Halo exterior pulsante
  graphics.lineStyle(4.5, accentHex, 0.18 + pulse * 0.12);
  graphics.strokeCircle(target.x, target.y, ringRadius + 2.5);

  // 4 arcos giratorios de fijado
  const arcSpan = Math.PI * 0.28;
  graphics.lineStyle(2.4, accentHex, 0.92);
  for (let i = 0; i < 4; i += 1) {
    const startAngle = rotation + (i * Math.PI) / 2;
    graphics.beginPath();
    graphics.arc(
      target.x,
      target.y,
      ringRadius,
      startAngle,
      startAngle + arcSpan,
      false
    );
    graphics.strokePath();
  }

  // 4 marcas cardinales apuntando al núcleo del objetivo
  const innerTick = ringRadius - 5;
  const outerTick = ringRadius + 8;
  graphics.lineStyle(2.2, 0xfef08a, 0.92);
  for (let i = 0; i < 4; i += 1) {
    const angle = -rotation * 0.5 + (i * Math.PI) / 2 + Math.PI / 4;
    const cos = Math.cos(angle);
    const sin = Math.sin(angle);
    graphics.beginPath();
    graphics.moveTo(target.x + cos * innerTick, target.y + sin * innerTick);
    graphics.lineTo(target.x + cos * outerTick, target.y + sin * outerTick);
    graphics.strokePath();
  }

  // Punto central discreto
  graphics.fillStyle(0xfef08a, 0.85);
  graphics.fillCircle(target.x, target.y, 2.5);
}
