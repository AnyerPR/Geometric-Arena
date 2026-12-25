import React from 'react';
import {
  SURVIVAL_ORBS_BY_KIND,
  type SurvivalHudSnapshot,
} from '../../shared/config/SurvivalConfig';

interface SurvivalHudOverlayProps {
  readonly survival: SurvivalHudSnapshot;
  readonly isOnline?: boolean;
  readonly compact?: boolean;
}

/**
 * HUD compacto y limpio para Supervivencia (Offline y Online):
 * - Oleada actual, enemigos restantes, tier de escalado cada 3 oleadas, puntuación y estado de transición.
 * - Banner central no intrusivo de inicio/completado/escalado/jefe.
 * - Badges con barra de duración en tiempo real para los 7 Orbes Temporales (positivos y negativos).
 */
export const SurvivalHudOverlay: React.FC<SurvivalHudOverlayProps> = ({
  survival,
  isOnline = false,
  compact = false,
}) => {
  const hpBonusPct = Math.round((survival.enemyHpMultiplier - 1) * 100);
  const dmgBonusPct = Math.round((survival.enemyDamageMultiplier - 1) * 100);
  const transitionSecs = (survival.transitionRemainingMs / 1000).toFixed(1);

  return (
    <div className="pointer-events-none fixed inset-x-0 top-0 z-30 flex flex-col items-center">
      {/* Barra superior compacta de Oleada */}
      <div
        className={`mt-2 flex flex-wrap items-center justify-center gap-2 rounded-xl border border-slate-700/70 bg-slate-950/82 shadow-lg backdrop-blur-md ${
          compact ? 'px-2.5 py-1 text-[11px]' : 'px-4 py-1.5 text-xs'
        }`}
      >
        <div className="flex items-center gap-1.5">
          <span
            className={`inline-block h-2 w-2 rounded-full ${
              survival.bossActiveInWave
                ? 'animate-pulse bg-rose-400'
                : survival.phase === 'TRANSITION' || survival.phase === 'PREPARE'
                  ? 'bg-amber-400'
                  : 'bg-cyan-400'
            }`}
          />
          <span className="font-black tracking-wider text-slate-100">
            OLEADA {survival.waveNumber}
          </span>
          {isOnline && (
            <span className="rounded bg-cyan-500/20 px-1.5 py-0.5 text-[10px] font-bold tracking-wider text-cyan-300">
              COOP
            </span>
          )}
        </div>

        <span className="h-3.5 w-px bg-slate-700/80" />

        {survival.phase === 'COMBAT' ? (
          <div className="flex items-center gap-1.5 font-semibold text-slate-200">
            <span className="text-slate-400">Hostiles:</span>
            <span className="font-mono font-bold text-amber-300">
              {survival.enemiesRemainingInWave}/{survival.totalEnemiesInWave}
            </span>
            {survival.bossActiveInWave && (
              <span className="rounded bg-rose-500/25 px-1.5 py-0.5 text-[10px] font-black tracking-wider text-rose-300">
                JEFE
              </span>
            )}
          </div>
        ) : (
          <div className="flex items-center gap-1.5 font-semibold text-amber-300">
            <span>
              {survival.phase === 'PREPARE' ? 'Iniciando en' : 'Siguiente en'}
            </span>
            <span className="font-mono font-black">{transitionSecs}s</span>
          </div>
        )}

        {survival.scalingTier > 0 && (
          <>
            <span className="h-3.5 w-px bg-slate-700/80" />
            <div className="flex items-center gap-1 text-[10px] font-bold text-orange-300">
              <span>N{survival.scalingTier}</span>
              <span className="text-slate-400">·</span>
              <span>HP +{hpBonusPct}%</span>
              <span>DAÑO +{dmgBonusPct}%</span>
            </div>
          </>
        )}

        <span className="h-3.5 w-px bg-slate-700/80" />

        <div className="flex items-center gap-1 font-mono text-slate-200">
          <span className="text-[10px] font-semibold text-slate-400">PTS</span>
          <span className="font-black text-emerald-300">
            {survival.score.toLocaleString()}
          </span>
        </div>

        {!compact && survival.activeDropCount > 0 && (
          <>
            <span className="h-3.5 w-px bg-slate-700/80" />
            <span className="text-[10px] font-semibold text-amber-300/90">
              Botín en arena: {survival.activeDropCount}
            </span>
          </>
        )}
      </div>

      {/* Orbes Temporales activos con cuenta regresiva */}
      {survival.activeOrbs.length > 0 && (
        <div className="mt-1.5 flex max-w-[92vw] flex-wrap items-center justify-center gap-1.5">
          {survival.activeOrbs.map((orb) => {
            const def = SURVIVAL_ORBS_BY_KIND[orb.kind];
            const colorHex = def?.colorHex ?? '#38bdf8';
            const orbLabel = def?.shortLabel ?? orb.kind;
            const pct = Math.max(
              0,
              Math.min(100, (orb.remainingMs / Math.max(1, orb.durationMs)) * 100)
            );
            const secs = (orb.remainingMs / 1000).toFixed(1);
            const isPositive = orb.polarity === 'POSITIVE';
            return (
              <div
                key={orb.kind}
                className={`relative overflow-hidden rounded-lg border px-2.5 py-1 backdrop-blur-md ${
                  isPositive
                    ? 'border-emerald-400/50 bg-slate-950/85 text-emerald-100'
                    : 'border-rose-400/55 bg-rose-950/80 text-rose-100'
                }`}
              >
                <div className="flex items-center gap-1.5 text-[11px] font-bold">
                  <span
                    className="inline-block h-2 w-2 rounded-full"
                    style={{ backgroundColor: colorHex }}
                  />
                  <span>{isPositive ? '▲' : '▼'}</span>
                  <span>{orbLabel}</span>
                  <span className="font-mono text-[10px] opacity-85">
                    {secs}s
                  </span>
                </div>
                <div className="mt-0.5 h-1 w-full overflow-hidden rounded-full bg-slate-800/90">
                  <div
                    className="h-full rounded-full transition-[width] duration-100"
                    style={{
                      width: `${pct}%`,
                      backgroundColor: colorHex,
                    }}
                  />
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Notificación central no intrusiva de Oleada / Escalado / Jefe */}
      {survival.bannerTitle && (
        <div
          className={`mt-4 rounded-xl border px-5 py-2 text-center shadow-2xl backdrop-blur-md ${
            survival.bannerTone === 'BOSS'
              ? 'border-rose-400/70 bg-rose-950/85 text-rose-100'
              : survival.bannerTone === 'SUCCESS'
                ? 'border-emerald-400/65 bg-emerald-950/85 text-emerald-100'
                : survival.bannerTone === 'WARNING'
                  ? 'border-amber-400/70 bg-amber-950/85 text-amber-100'
                  : 'border-cyan-400/60 bg-slate-950/85 text-cyan-100'
          }`}
        >
          <div className="text-sm font-black tracking-[0.14em] uppercase sm:text-base">
            {survival.bannerTitle}
          </div>
          {survival.bannerSubtitle && (
            <div className="mt-0.5 text-[11px] font-medium opacity-90 sm:text-xs">
              {survival.bannerSubtitle}
            </div>
          )}
        </div>
      )}
    </div>
  );
};
