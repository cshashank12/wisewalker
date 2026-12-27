import { MURAL_STROKES, paintedDots } from "../play/engines/kidsFamilyMural";
import type { MuralProgress } from "../play/types";

export function MuralPicture({ progress }: { progress: MuralProgress }) {
  return (
    <svg role="img" aria-label={`Shared cottage mural: ${progress.completedStrokes} of ${MURAL_STROKES.length} strokes finished`}
      viewBox="0 0 400 240" width="320" style={{ maxWidth: "100%", height: "auto" }}>
      <rect x="2" y="2" width="396" height="236" rx="16" stroke="#d7bb8e" strokeWidth="3" fill="#fff6e3"/>
      {MURAL_STROKES.map((stroke, i) => {
        const dots = paintedDots(progress, i);
        if (!dots.length) return null;
        if (dots.length === 1) return <circle key={stroke.name} cx={dots[0]![0] * 400} cy={dots[0]![1] * 240} r="3" fill={stroke.color}/>;
        return <polyline key={stroke.name} points={dots.map(([x, y]) => `${x * 400},${y * 240}`).join(" ")}
          fill="none" stroke={stroke.color} strokeWidth="6" strokeLinejoin="round" strokeLinecap="round"/>;
      })}
    </svg>
  );
}
