/**
 * Sistema puro de selección y ciclado de objetivo táctil para modos NO ONLINE
 * (Supervivencia, Estación Aegis-Hex Offline y PVP contra CPU).
 *
 * Comportamiento:
 * - Primera pulsación: fija al enemigo vivo más cercano al jugador.
 * - Pulsaciones sucesivas: cicla al siguiente enemigo más cercano en orden ascendente de distancia
 *   (volviendo al más cercano al completar el ciclo).
 * - Si solo existe 1 enemigo vivo y ya está fijado: alterna (libera) el fijado limpiamente.
 * - Si el objetivo fijado muere o sale del rango máximo de seguimiento, se libera automáticamente.
 */

export interface LockableEnemyCandidate {
  readonly id: string;
  readonly x: number;
  readonly y: number;
  readonly radius: number;
  readonly label?: string;
}

export interface LockedTargetResult {
  readonly id: string;
  readonly x: number;
  readonly y: number;
  readonly radius: number;
  readonly label: string;
  readonly distancePx: number;
  readonly rankIndex: number;
  readonly totalCandidates: number;
}

export interface MobileTargetLockOptions {
  readonly maxAcquireRangePx?: number;
  readonly maxKeepRangePx?: number;
}

const DEFAULT_MAX_ACQUIRE_RANGE_PX = 1850;
const DEFAULT_MAX_KEEP_RANGE_PX = 2400;

export class MobileTargetLockController {
  private lockedTargetId: string | null = null;
  private readonly visitedCycleIds: Set<string> = new Set();
  private readonly maxAcquireRangePx: number;
  private readonly maxKeepRangePx: number;

  constructor(options?: MobileTargetLockOptions) {
    this.maxAcquireRangePx =
      options?.maxAcquireRangePx ?? DEFAULT_MAX_ACQUIRE_RANGE_PX;
    this.maxKeepRangePx =
      options?.maxKeepRangePx ?? DEFAULT_MAX_KEEP_RANGE_PX;
  }

  public getLockedTargetId(): string | null {
    return this.lockedTargetId;
  }

  public hasLock(): boolean {
    return this.lockedTargetId !== null;
  }

  public clear(): void {
    this.lockedTargetId = null;
    this.visitedCycleIds.clear();
  }

  /**
   * Ordena candidatos por distancia cuadrática al jugador (desempate determinista por id).
   */
  private sortCandidates(
    originX: number,
    originY: number,
    candidates: readonly LockableEnemyCandidate[],
    maxRangePx: number
  ): Array<LockableEnemyCandidate & { distSq: number }> {
    const maxDistSq = maxRangePx * maxRangePx;
    const filtered: Array<LockableEnemyCandidate & { distSq: number }> = [];

    for (let i = 0; i < candidates.length; i += 1) {
      const c = candidates[i];
      const dx = c.x - originX;
      const dy = c.y - originY;
      const distSq = dx * dx + dy * dy;
      if (distSq <= maxDistSq) {
        filtered.push({ ...c, distSq });
      }
    }

    filtered.sort((a, b) => {
      if (a.distSq !== b.distSq) return a.distSq - b.distSq;
      return a.id.localeCompare(b.id);
    });
    return filtered;
  }

  /**
   * Pulsa el botón "OBJETIVO" en móvil:
   * - Sin objetivo fijado -> selecciona al enemigo más cercano.
   * - Con objetivo fijado -> selecciona al siguiente enemigo más cercano aún no visitado en el ciclo;
   *   si ya se visitaron todos, reinicia el ciclo desde el más cercano (evitando repetir el actual si hay >=2).
   * - Si solo hay 1 enemigo y ya está fijado -> desactiva el fijado.
   */
  public cycleNext(
    originX: number,
    originY: number,
    candidates: readonly LockableEnemyCandidate[]
  ): LockedTargetResult | null {
    const sorted = this.sortCandidates(
      originX,
      originY,
      candidates,
      this.maxAcquireRangePx
    );

    if (sorted.length === 0) {
      this.clear();
      return null;
    }

    // Si no había objetivo o el objetivo anterior ya no existe, fijar el más cercano
    const currentIndex = this.lockedTargetId
      ? sorted.findIndex((c) => c.id === this.lockedTargetId)
      : -1;

    if (currentIndex === -1) {
      const nearest = sorted[0];
      this.lockedTargetId = nearest.id;
      this.visitedCycleIds.clear();
      this.visitedCycleIds.add(nearest.id);
      return this.buildResult(nearest, 0, sorted.length);
    }

    // Si solo hay un enemigo y ya está seleccionado, alternar desactivación
    if (sorted.length === 1) {
      this.clear();
      return null;
    }

    // Marcar el actual como visitado y elegir el siguiente más cercano no visitado
    this.visitedCycleIds.add(sorted[currentIndex].id);

    let nextIndex = -1;
    for (let i = 0; i < sorted.length; i += 1) {
      if (!this.visitedCycleIds.has(sorted[i].id)) {
        nextIndex = i;
        break;
      }
    }

    // Si ya recorrimos todos los enemigos cercanos, reiniciar el ciclo empezando por el más cercano
    // (o el segundo más cercano si el actual sigue siendo el índice 0)
    if (nextIndex === -1) {
      this.visitedCycleIds.clear();
      nextIndex = currentIndex === 0 ? 1 : 0;
    }

    const chosen = sorted[nextIndex];
    this.lockedTargetId = chosen.id;
    this.visitedCycleIds.add(chosen.id);
    return this.buildResult(chosen, nextIndex, sorted.length);
  }

  /**
   * Resuelve la posición actual del objetivo fijado en cada frame.
   * Si el objetivo murió o salió del rango máximo de seguimiento, limpia el fijado.
   */
  public resolve(
    originX: number,
    originY: number,
    candidates: readonly LockableEnemyCandidate[]
  ): LockedTargetResult | null {
    if (!this.lockedTargetId) return null;

    const maxKeepDistSq = this.maxKeepRangePx * this.maxKeepRangePx;
    let found: (LockableEnemyCandidate & { distSq: number }) | null = null;
    let closerCount = 0;
    let inRangeCount = 0;

    for (let i = 0; i < candidates.length; i += 1) {
      const c = candidates[i];
      const dx = c.x - originX;
      const dy = c.y - originY;
      const distSq = dx * dx + dy * dy;
      if (distSq <= maxKeepDistSq) {
        inRangeCount += 1;
      }
      if (c.id === this.lockedTargetId) {
        if (distSq <= maxKeepDistSq) {
          found = { ...c, distSq };
        }
      }
    }

    if (!found) {
      this.clear();
      return null;
    }

    for (let i = 0; i < candidates.length; i += 1) {
      const c = candidates[i];
      if (c.id === found.id) continue;
      const dx = c.x - originX;
      const dy = c.y - originY;
      const distSq = dx * dx + dy * dy;
      if (distSq < found.distSq) {
        closerCount += 1;
      }
    }

    return this.buildResult(found, closerCount, Math.max(1, inRangeCount));
  }

  private buildResult(
    candidate: LockableEnemyCandidate & { distSq: number },
    rankIndex: number,
    totalCandidates: number
  ): LockedTargetResult {
    return {
      id: candidate.id,
      x: candidate.x,
      y: candidate.y,
      radius: candidate.radius,
      label: candidate.label ?? 'Enemigo',
      distancePx: Math.round(Math.sqrt(candidate.distSq)),
      rankIndex,
      totalCandidates,
    };
  }
}
