import crypto from 'node:crypto';
import {
  isValidRoomCode,
  normalizeRoomCode,
  ROOM_CODE_ALPHABET,
  ROOM_CODE_LENGTH,
} from '../../shared/protocol/GameProtocol';

interface RoomCodeEntry {
  readonly roomId: string;
  readonly roomCode: string;
  readonly createdAtMs: number;
}

/**
 * Registro centralizado en memoria que asocia códigos cortos únicos (6 caracteres)
 * con el roomId interno de cada ArenaRoom privada activa en el servidor Colyseus.
 */
class RoomCodeRegistryImpl {
  private readonly codeToEntry = new Map<string, RoomCodeEntry>();
  private readonly roomIdToCode = new Map<string, string>();

  public allocateCodeForRoom(roomId: string): string {
    const existing = this.roomIdToCode.get(roomId);
    if (existing) {
      return existing;
    }

    for (let attempt = 0; attempt < 64; attempt++) {
      const candidate = this.generateRandomCode();
      if (!this.codeToEntry.has(candidate)) {
        const entry: RoomCodeEntry = {
          roomId,
          roomCode: candidate,
          createdAtMs: Date.now(),
        };
        this.codeToEntry.set(candidate, entry);
        this.roomIdToCode.set(roomId, candidate);
        return candidate;
      }
    }

    throw new Error('No se pudo asignar un código de sala único.');
  }

  public resolveRoomId(rawCode: string): string | null {
    const normalized = normalizeRoomCode(rawCode);
    if (!isValidRoomCode(normalized)) {
      return null;
    }
    return this.codeToEntry.get(normalized)?.roomId ?? null;
  }

  public getCodeForRoom(roomId: string): string | null {
    return this.roomIdToCode.get(roomId) ?? null;
  }

  public registerCodeForRoom(roomId: string, rawCode: string): void {
    const normalized = normalizeRoomCode(rawCode);
    if (!isValidRoomCode(normalized) || !roomId) {
      return;
    }
    this.codeToEntry.set(normalized, {
      roomId,
      roomCode: normalized,
      createdAtMs: Date.now(),
    });
    this.roomIdToCode.set(roomId, normalized);
  }

  public releaseRoom(roomId: string): void {
    const code = this.roomIdToCode.get(roomId);
    if (code) {
      this.codeToEntry.delete(code);
      this.roomIdToCode.delete(roomId);
    }
  }

  public getActiveRoomCount(): number {
    return this.codeToEntry.size;
  }

  private generateRandomCode(): string {
    const bytes = crypto.randomBytes(ROOM_CODE_LENGTH);
    let code = '';
    for (let i = 0; i < ROOM_CODE_LENGTH; i++) {
      const idx = bytes[i] % ROOM_CODE_ALPHABET.length;
      code += ROOM_CODE_ALPHABET[idx];
    }
    return code;
  }
}

export const RoomCodeRegistry = new RoomCodeRegistryImpl();
