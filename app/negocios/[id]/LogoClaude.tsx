// Destello de Claude (dibujo propio que imita la marca de Anthropic), para señalar lo que se abre en claude.ai.
// Toma el color del texto; el tono de la marca es #D97757.
const RAYOS = [[0, 10.5], [32, 8.5], [62, 10], [91, 9], [122, 10.5], [152, 8], [181, 10], [213, 9], [242, 10.5], [271, 8.5], [301, 10], [331, 9]];

export function LogoClaude({ size = 20, className }: { size?: number; className?: string }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true" className={className}>
      <g stroke="currentColor" strokeWidth="2.1" strokeLinecap="round">
        {RAYOS.map(([giro, largo]) => <line key={giro} x1="12" y1="10.6" x2="12" y2={12 - largo} transform={`rotate(${giro} 12 12)`} />)}
      </g>
    </svg>
  );
}
