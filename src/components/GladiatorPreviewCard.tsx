import React from 'react';
import {
  GLADIATOR_COLOR_BY_ID,
  getMedievalWeaponSpec,
  type GladiatorColorId,
  type MedievalWeaponId,
} from '../../shared/config/MedievalArenaConfig';
import { resolvePublicAssetUrl } from '../game/config/UiAssetsConfig';

export interface GladiatorPreviewCardProps {
  readonly colorId: GladiatorColorId;
  readonly weaponId: MedievalWeaponId;
  readonly size?: 'sm' | 'md' | 'lg';
  readonly className?: string;
}

const SIZE_MAP = {
  sm: { box: 72, body: 32, hand: 13, weapon: 34, shield: 22 },
  md: { box: 108, body: 46, hand: 18, weapon: 52, shield: 32 },
  lg: { box: 136, body: 58, hand: 22, weapon: 66, shield: 40 },
} as const;

export const GladiatorPreviewCard: React.FC<GladiatorPreviewCardProps> = ({
  colorId,
  weaponId,
  size = 'md',
  className = '',
}) => {
  const color = GLADIATOR_COLOR_BY_ID[colorId] ?? GLADIATOR_COLOR_BY_ID.RED;
  const weapon = getMedievalWeaponSpec(weaponId);
  const dims = SIZE_MAP[size];

  const bodySrc = resolvePublicAssetUrl(color.bodyAssetPath);
  const handSrc = resolvePublicAssetUrl(color.handAssetPath);
  const weaponSrc = resolvePublicAssetUrl(weapon.assetPath);
  const shieldSrc = resolvePublicAssetUrl(weapon.shieldAssetPath);

  return (
    <div
      className={`relative rounded-2xl border border-amber-500/45 bg-[#1b130b] flex items-center justify-center overflow-hidden shrink-0 ${className}`}
      style={{
        width: dims.box,
        height: dims.box,
        backgroundImage: `radial-gradient(circle at 50% 45%, ${color.hex}2b 0%, rgba(28,19,11,0.96) 72%)`,
      }}
      aria-label={`Vista previa de gladiador ${color.label} con ${weapon.name}`}
    >
      {/* Anillo de arena del coliseo */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-2 rounded-full border border-amber-400/25"
      />

      {/* Sombra del suelo */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute rounded-full bg-black/50 blur-[2px]"
        style={{
          width: dims.body * 1.15,
          height: dims.body * 0.45,
          bottom: dims.box * 0.16,
        }}
      />

      {/* Escena compuesta del gladiador (cuerpo + manos + arma + escudo) */}
      <div className="relative flex items-center justify-center w-full h-full">
        {/* Mano izquierda + Escudo */}
        <img
          src={shieldSrc}
          alt="Escudo"
          draggable={false}
          className="pointer-events-none absolute object-contain drop-shadow-[0_2px_4px_rgba(0,0,0,0.65)]"
          style={{
            width: dims.shield,
            height: dims.shield,
            left: dims.box * 0.14,
            top: dims.box * 0.34,
            transform: 'rotate(-18deg)',
          }}
        />
        <img
          src={handSrc}
          alt=""
          aria-hidden="true"
          draggable={false}
          className="pointer-events-none absolute object-contain"
          style={{
            width: dims.hand,
            height: dims.hand,
            left: dims.box * 0.24,
            top: dims.box * 0.46,
          }}
        />

        {/* Cuerpo del gladiador */}
        <img
          src={bodySrc}
          alt={color.label}
          draggable={false}
          className="pointer-events-none relative z-10 object-contain drop-shadow-[0_3px_6px_rgba(0,0,0,0.7)]"
          style={{
            width: dims.body,
            height: dims.body,
          }}
        />

        {/* Arma equipada en mano derecha */}
        <img
          src={weaponSrc}
          alt={weapon.name}
          draggable={false}
          className="pointer-events-none absolute z-20 object-contain drop-shadow-[0_2px_6px_rgba(0,0,0,0.75)]"
          style={{
            width: dims.weapon,
            height: dims.weapon,
            right: dims.box * 0.08,
            top: dims.box * 0.14,
            transform: 'rotate(24deg)',
          }}
        />
        <img
          src={handSrc}
          alt=""
          aria-hidden="true"
          draggable={false}
          className="pointer-events-none absolute z-30 object-contain"
          style={{
            width: dims.hand,
            height: dims.hand,
            right: dims.box * 0.23,
            top: dims.box * 0.46,
          }}
        />
      </div>
    </div>
  );
};
