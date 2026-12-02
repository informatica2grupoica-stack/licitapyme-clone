'use client';

// Adorno navideño de prueba para la pantalla de perfil. Para quitarlo: borrar este archivo,
// sus usos en app/perfil/page.tsx y (opcional) `npm uninstall @tsparticles/react @tsparticles/engine @tsparticles/slim`.

import Particles, { ParticlesProvider } from '@tsparticles/react';
import { loadSlim } from '@tsparticles/slim';
import type { ISourceOptions } from '@tsparticles/engine';

const CSS = `
@keyframes nv-luz { 0%,100% { opacity: 1; } 50% { opacity: .65; } }
@keyframes nv-estrella { 0%,100% { opacity: .9; } 50% { opacity: .2; } }
@keyframes nv-balanceo { 0%,100% { transform: rotate(-3deg); } 50% { transform: rotate(3deg); } }
@media (prefers-reduced-motion: reduce) { .nv-anim { animation: none !important; } }
`;

const OPCIONES: ISourceOptions = {
  fullScreen: { enable: false },
  background: { color: 'transparent' },
  fpsLimit: 60,
  detectRetina: true,
  particles: {
    number: { value: 70, density: { enable: true, width: 800, height: 400 } },
    color: { value: ['#ffffff', '#e6f0fb', '#c7dcf3'] },
    shape: { type: 'circle' },
    opacity: { value: { min: 0.35, max: 0.95 } },
    size: { value: { min: 1, max: 4.2 } },
    move: {
      enable: true,
      direction: 'bottom',
      speed: { min: 0.6, max: 2 },
      straight: false,
      outModes: { default: 'out' },
    },
    wobble: { enable: true, distance: 14, speed: { min: -2, max: 2 } },
    shadow: { enable: true, color: '#9bbbe0', blur: 4 },
  },
};

// Nieve realista: tamaños y velocidades mezclados, vaivén lateral, brillo suave.
export function Nieve() {
  return (
    <div aria-hidden className="pointer-events-none absolute inset-0 z-20">
      <ParticlesProvider init={loadSlim}>
        <Particles id="nieve-perfil" options={OPCIONES} className="h-full w-full" style={{ height: '100%', width: '100%' }} />
      </ParticlesProvider>
    </div>
  );
}

const BOLITAS = [
  { x: 9, largo: 20, color: '#dc2626', claro: '#fca5a5' },
  { x: 30, largo: 32, color: '#d4a017', claro: '#fde68a' },
  { x: 52, largo: 18, color: '#2563eb', claro: '#93c5fd' },
  { x: 74, largo: 30, color: '#dc2626', claro: '#fca5a5' },
  { x: 92, largo: 22, color: '#d4a017', claro: '#fde68a' },
];
const LUCES = ['#ef4444', '#facc15', '#22c55e', '#3b82f6', '#f97316'];

// Franja de cielo nocturno con estrellas, guirnalda de luces con brillo y bolas colgantes.
export function CabeceraNavidad() {
  const estrellas = Array.from({ length: 26 }, (_, i) => ({
    x: (i * 41) % 100, y: 12 + ((i * 29) % 70), r: 0.6 + (i % 3) * 0.4, d: 1.5 + (i % 4) * 0.7,
  }));
  return (
    <div aria-hidden className="relative h-28 w-full overflow-hidden bg-gradient-to-b from-[#06142b] via-[#0f2a52] to-[#1d4a7a]">
      <style>{CSS}</style>
      {estrellas.map((e, i) => (
        <span key={i} className="nv-anim absolute rounded-full bg-white"
          style={{ left: `${e.x}%`, top: `${e.y}%`, width: e.r * 2, height: e.r * 2, animation: `nv-estrella ${e.d}s ease-in-out ${i * 0.2}s infinite` }} />
      ))}
      {/* Colinas nevadas */}
      <svg viewBox="0 0 400 40" preserveAspectRatio="none" className="absolute inset-x-0 bottom-0 h-8 w-full">
        <path d="M0 40 V22 Q 60 6 130 20 T 260 16 T 400 20 V40 Z" fill="#e8f1fb" />
        <path d="M0 40 V30 Q 90 18 180 30 T 400 28 V40 Z" fill="#ffffff" />
      </svg>
      {/* Guirnalda */}
      <svg viewBox="0 0 400 60" preserveAspectRatio="none" className="absolute inset-x-0 top-0 h-14 w-full">
        <defs>
          <filter id="nv-brillo" x="-100%" y="-100%" width="300%" height="300%"><feGaussianBlur stdDeviation="2.2" /></filter>
        </defs>
        <path d="M-5 4 Q 25 22 50 6 T 105 8 T 160 6 T 215 8 T 270 6 T 325 8 T 405 6" fill="none" stroke="#14532d" strokeWidth="1.6" />
      </svg>
      <div className="absolute inset-x-0 top-0 h-14">
        {Array.from({ length: 14 }, (_, i) => {
          const x = 3 + i * 7.4;
          const y = 8 + Math.sin(i * 1.1) * 4 + (i % 2 ? 6 : 12);
          const c = LUCES[i % LUCES.length];
          return (
            <span key={i} className="nv-anim absolute block"
              style={{ left: `${x}%`, top: y, animation: `nv-luz ${1.3 + (i % 3) * 0.45}s ease-in-out ${i * 0.17}s infinite` }}>
              <span className="absolute -inset-3 rounded-full opacity-90 blur-[7px]" style={{ background: c }} />
              <span className="absolute -inset-1 rounded-full blur-[2px]" style={{ background: c }} />
              <span className="relative block h-3 w-2.5 rounded-full" style={{ background: `radial-gradient(circle at 35% 30%, #fff 0, ${c} 55%)` }} />
            </span>
          );
        })}
      </div>
      {/* Bolas colgantes */}
      {BOLITAS.map((b, i) => (
        <div key={i} className="nv-anim absolute top-0 origin-top"
          style={{ left: `${b.x}%`, animation: `nv-balanceo ${3.2 + i * 0.4}s ease-in-out ${i * 0.3}s infinite` }}>
          <div className="mx-auto w-px bg-white/40" style={{ height: b.largo }} />
          <div className="-ml-2.5 h-5 w-5 rounded-full shadow-[0_2px_6px_rgba(0,0,0,.5)]"
            style={{ background: `radial-gradient(circle at 32% 28%, ${b.claro} 0, ${b.color} 45%, #00000066 120%)` }} />
        </div>
      ))}
      <p className="absolute left-1/2 top-[60px] -translate-x-1/2 whitespace-nowrap font-serif text-[16px] italic tracking-wide text-white [text-shadow:0_0_10px_rgba(255,255,255,.55),0_1px_2px_rgba(0,0,0,.5)]">
        Felices fiestas
      </p>
    </div>
  );
}

export function GorroNavidad() {
  return (
    <svg aria-hidden viewBox="-7 0 56 44" className="pointer-events-none absolute -top-[31px] left-1/2 z-10 h-11 w-14 -translate-x-1/2 -rotate-6 overflow-visible drop-shadow-md">
      <defs>
        <linearGradient id="nv-g-gorro" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#ef4444" /><stop offset="1" stopColor="#991b1b" />
        </linearGradient>
        <radialGradient id="nv-g-pelo" cx=".4" cy=".35" r=".8">
          <stop offset="0" stopColor="#ffffff" /><stop offset="1" stopColor="#dbe4ee" />
        </radialGradient>
      </defs>
      <path d="M8 33 Q 9 8 33 5 Q 44 4 49 14 Q 49 22 40 18 Q 30 18 28 33 Z" fill="url(#nv-g-gorro)" />
      <path d="M14 30 Q 16 14 30 9" fill="none" stroke="#fca5a5" strokeOpacity=".5" strokeWidth="1.5" strokeLinecap="round" />
      <rect x="4" y="29" width="34" height="9" rx="4.5" fill="url(#nv-g-pelo)" />
      <circle cx="48" cy="15" r="5.5" fill="url(#nv-g-pelo)" />
    </svg>
  );
}
