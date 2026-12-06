/**
 * Archivo de reexportación para mantener compatibilidad total con todas las rutas
 * existentes del proyecto durante la transición a la arquitectura compartida.
 *
 * - Tipos puros de simulación: shared/types/SimulationTypes.ts
 * - Tipos exclusivos de cliente (inputs, cámara, HUD): src/game/types/ClientTypes.ts
 */
export * from '../../../shared/types/SimulationTypes';
export * from './ClientTypes';
