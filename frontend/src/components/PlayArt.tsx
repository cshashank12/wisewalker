import { useId, type ComponentType, type ReactNode } from "react";

import type { BuddyId, GameId } from "../play/types";
import { createFaceRound, FACE_GESTURES, type FaceGameId } from "../play/face/faceGames";
import { FacePlayScene } from "./FacePlayScene";

/** Original cartoon buddy portraits and small illustrated game previews, drawn as plain inline SVG. */

export interface BuddyPortraitProps {
  buddy: BuddyId;
  size?: number;
}

const INK = "#0B1F1C";

function Eyes({ y, left = 47, right = 73, radius = 5 }: { y: number; left?: number; right?: number; radius?: number }) {
  return (
    <>
      <circle cx={left} cy={y} r={radius} fill={INK} />
      <circle cx={right} cy={y} r={radius} fill={INK} />
      <circle cx={left + 1.8} cy={y - 1.8} r={radius * 0.34} fill="#fff" />
      <circle cx={right + 1.8} cy={y - 1.8} r={radius * 0.34} fill="#fff" />
    </>
  );
}

function SparkyArt() {
  return (
    <>
      <path d="M32 50 L22 20 L38 29 L36 6 L56 40 Z" fill="#FACC15" stroke="#CA8A04" strokeWidth="2.5" strokeLinejoin="round" />
      <path d="M88 50 L98 20 L82 29 L84 6 L64 40 Z" fill="#FACC15" stroke="#CA8A04" strokeWidth="2.5" strokeLinejoin="round" />
      <circle cx="60" cy="68" r="38" fill="#FACC15" stroke="#CA8A04" strokeWidth="2.5" />
      <ellipse cx="60" cy="82" rx="20" ry="14" fill="#FEF3C7" />
      <circle cx="38" cy="76" r="6" fill="#FDBA74" opacity="0.7" />
      <circle cx="82" cy="76" r="6" fill="#FDBA74" opacity="0.7" />
      <Eyes y={64} />
      <ellipse cx="60" cy="75" rx="4.5" ry="3.4" fill={INK} />
      <path d="M51 83 Q60 92 69 83" fill="none" stroke={INK} strokeWidth="2.6" strokeLinecap="round" />
      <path d="M26 98 Q60 118 94 98 L98 110 Q60 130 22 110 Z" fill="#14B8A6" stroke="#0F766E" strokeWidth="2" strokeLinejoin="round" />
      <path d="M78 108 L88 124 L98 118 L92 106 Z" fill="#14B8A6" stroke="#0F766E" strokeWidth="2" strokeLinejoin="round" />
    </>
  );
}

function PuddlesArt() {
  return (
    <>
      <ellipse cx="60" cy="98" rx="28" ry="15" fill="#F9A8D4" stroke="#DB2777" strokeWidth="2.5" />
      <path d="M30 44 L24 14 L54 30 Z" fill="#F472B6" stroke="#DB2777" strokeWidth="2.5" strokeLinejoin="round" />
      <path d="M90 44 L96 14 L66 30 Z" fill="#F472B6" stroke="#DB2777" strokeWidth="2.5" strokeLinejoin="round" />
      <circle cx="60" cy="62" r="38" fill="#F9A8D4" stroke="#DB2777" strokeWidth="2.5" />
      <circle cx="36" cy="72" r="6.5" fill="#FB7185" opacity="0.6" />
      <circle cx="84" cy="72" r="6.5" fill="#FB7185" opacity="0.6" />
      <Eyes y={54} left={46} right={74} />
      <ellipse cx="60" cy="72" rx="17" ry="12" fill="#FB7185" stroke="#E11D48" strokeWidth="2" />
      <circle cx="53.5" cy="72" r="2.8" fill="#9F1239" />
      <circle cx="66.5" cy="72" r="2.8" fill="#9F1239" />
      <path d="M52 86 Q60 92 68 86" fill="none" stroke={INK} strokeWidth="2.4" strokeLinecap="round" />
      <rect x="34" y="104" width="22" height="14" rx="5" fill="#3B82F6" stroke="#1D4ED8" strokeWidth="2" />
      <rect x="64" y="104" width="22" height="14" rx="5" fill="#3B82F6" stroke="#1D4ED8" strokeWidth="2" />
      <rect x="34" y="104" width="22" height="5" rx="2.5" fill="#93C5FD" />
      <rect x="64" y="104" width="22" height="5" rx="2.5" fill="#93C5FD" />
    </>
  );
}

function PipArt() {
  return (
    <>
      <path d="M38 38 L45 12 L55 33 Z" fill="#FB7185" stroke="#E11D48" strokeWidth="2.2" strokeLinejoin="round" />
      <path d="M52 32 L60 5 L68 32 Z" fill="#FB7185" stroke="#E11D48" strokeWidth="2.2" strokeLinejoin="round" />
      <path d="M65 33 L75 12 L82 38 Z" fill="#FB7185" stroke="#E11D48" strokeWidth="2.2" strokeLinejoin="round" />
      <circle cx="60" cy="66" r="38" fill="#86EFAC" stroke="#16A34A" strokeWidth="2.5" />
      <ellipse cx="60" cy="82" rx="22" ry="14" fill="#DCFCE7" />
      <circle cx="37" cy="74" r="6" fill="#FDBA74" opacity="0.75" />
      <circle cx="83" cy="74" r="6" fill="#FDBA74" opacity="0.75" />
      <Eyes y={60} />
      <circle cx="54" cy="76" r="2" fill="#15803D" />
      <circle cx="66" cy="76" r="2" fill="#15803D" />
      <path d="M50 86 Q60 95 70 86" fill="none" stroke={INK} strokeWidth="2.6" strokeLinecap="round" />
      <path d="M94 96 Q112 98 110 112 Q100 106 90 106 Z" fill="#86EFAC" stroke="#16A34A" strokeWidth="2.2" strokeLinejoin="round" />
    </>
  );
}

const BUDDY_ART: Record<BuddyId, ComponentType> = { sparky: SparkyArt, puddles: PuddlesArt, pip: PipArt };

/** A friendly portrait of one of the three buddies. Decorative: the buddy's name is always written next to it. */
export function BuddyPortrait({ buddy, size = 96 }: BuddyPortraitProps) {
  const Art = BUDDY_ART[buddy];
  return (
    <svg className="buddy-portrait" viewBox="0 0 120 130" width={size} height={size * (130 / 120)} aria-hidden="true" focusable="false">
      <Art />
    </svg>
  );
}

export interface GamePreviewProps {
  gameId: GameId | FaceGameId;
  accent: string;
}

function Person({ children }: { children: ReactNode }) {
  return (
    <g fill="none" stroke={INK} strokeWidth="5" strokeLinecap="round" strokeLinejoin="round">
      {children}
    </g>
  );
}

function GameScene({ gameId, accent }: GamePreviewProps) {
  switch (gameId) {
    case "adult_lantern_walk":
      return <g stroke="#713f12" strokeWidth="3" strokeLinecap="round">
        <path d="M12 86 Q52 62 96 87 T190 78" fill="none" stroke="#a16207" strokeDasharray="3 7"/>
        {[44, 99, 154].map((x, i) => <g key={x} transform={`translate(${x} ${i === 1 ? 12 : 0})`}>
          <path d="M-9 38 Q-9 15 0 15 Q9 15 9 38" fill="none"/>
          <rect x="-15" y="33" width="30" height="41" rx="8" fill={i === 2 ? "#f5ead2" : "#fbbf24"}/>
          <path d="M-12 40 H12 M-12 67 H12 M0 75 V83" fill="none"/>
        </g>)}
      </g>;
    case "kids_buddy_says":
      return <g transform="translate(24 9)">
        {[0, 1, 2].map(i => <g key={i} transform={`translate(${i * 51} ${i === 1 ? 12 : 0})`}>
          <rect x="0" y="12" width="46" height="67" rx="12" fill="#faf5ff" stroke={accent} strokeWidth="2"/>
          <circle cx="23" cy="33" r="9" fill="#eab308"/>
          <Person><path d={`M23 45 V66 M8 ${i === 1 ? 60 : 31} L23 49 L38 ${i === 0 ? 60 : 31}`}/></Person>
          <text x="23" y="96" textAnchor="middle" fill={INK} fontSize="13">{i + 1}</text>
        </g>)}
      </g>;
    case "kids_family_mural":
      return <g strokeWidth="6" strokeLinecap="round" strokeLinejoin="round">
        <path d="M44 60 L100 19 L156 60 Z" stroke="#b64736" fill="#ffe4ce"/>
        <path d="M54 62 V100 H146 V62" fill="none" stroke={accent}/>
        <path d="M88 98 V76 H112 V98" fill="none" stroke="#8e57a5" strokeDasharray="3 8"/>
        <circle cx="88" cy="98" r="6" fill="#fff" stroke="#8e57a5" strokeWidth="3"/>
      </g>;
    case "adult_squats":
      return (
        <>
          <rect x="52" y="82" width="96" height="7" rx="3.5" fill={accent} opacity="0.9" />
          <rect x="52" y="82" width="96" height="7" rx="3.5" fill="none" stroke="#fff" strokeOpacity="0.8" />
          <Person>
            <path d="M96 62 L98 78 L118 82 L114 106" />
            <path d="M98 78 L84 100" />
            <path d="M97 66 L122 64" />
          </Person>
          <circle cx="94" cy="50" r="10" fill={INK} />
        </>
      );
    case "adult_high_knees":
      return (
        <>
          <circle cx="132" cy="74" r="13" fill="none" stroke={accent} strokeWidth="4" />
          <circle cx="68" cy="74" r="13" fill="none" stroke={accent} strokeWidth="3" strokeDasharray="5 5" opacity="0.7" />
          <Person>
            <path d="M100 40 L100 72" />
            <path d="M100 72 L100 92 L100 110" />
            <path d="M100 72 L124 72 L120 92" />
            <path d="M100 48 L84 62 M100 48 L118 58" />
          </Person>
          <circle cx="100" cy="30" r="10" fill={INK} />
        </>
      );
    case "adult_overhead_tap":
      return (
        <>
          <circle cx="44" cy="30" r="11" fill={accent} opacity="0.85" />
          <circle cx="100" cy="14" r="11" fill={accent} opacity="0.85" />
          <circle cx="156" cy="30" r="11" fill={accent} opacity="0.85" />
          <circle cx="44" cy="30" r="11" fill="none" stroke="#fff" strokeOpacity="0.85" strokeWidth="2" />
          <circle cx="100" cy="14" r="11" fill="none" stroke="#fff" strokeOpacity="0.85" strokeWidth="2" />
          <circle cx="156" cy="30" r="11" fill="none" stroke="#fff" strokeOpacity="0.85" strokeWidth="2" />
          <Person>
            <path d="M100 66 L100 94" />
            <path d="M100 94 L90 112 M100 94 L110 112" />
            <path d="M100 72 L84 56 L70 38 M100 72 L116 56 L130 38" />
          </Person>
          <circle cx="100" cy="56" r="10" fill={INK} />
        </>
      );
    case "adult_side_step":
      return (
        <>
          <rect x="22" y="22" width="48" height="90" rx="10" fill="#fff" opacity="0.4" />
          <rect x="76" y="22" width="48" height="90" rx="10" fill="#fff" opacity="0.4" />
          <rect x="130" y="22" width="48" height="90" rx="10" fill={accent} opacity="0.55" />
          <path d="M96 62 L108 62 M102 56 L108 62 L102 68" fill="none" stroke={INK} strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" />
          <Person>
            <path d="M154 54 L154 82 L146 104 M154 82 L164 104" />
            <path d="M154 60 L142 74 M154 60 L166 72" />
          </Person>
          <circle cx="154" cy="44" r="9" fill={INK} />
        </>
      );
    case "kids_dodge_balls":
      return (
        <>
          <circle cx="40" cy="34" r="14" fill="#F97316" />
          <path d="M28 34 Q40 26 52 34" fill="none" stroke="#fff" strokeWidth="3" />
          <circle cx="160" cy="50" r="12" fill="#38BDF8" />
          <path d="M150 46 Q160 40 170 46" fill="none" stroke="#fff" strokeWidth="3" />
          <circle cx="104" cy="18" r="10" fill="#FACC15" />
          <path d="M58 40 Q80 38 92 62" fill="none" stroke="#F97316" strokeWidth="2.5" strokeDasharray="4 5" />
          <path d="M20 60 L32 66 L20 72 Z" fill="#EF4444" />
          <g transform="translate(70 62) scale(0.4)">
            <SparkyArt />
          </g>
        </>
      );
    case "kids_buddy_jump":
      return (
        <>
          <path d="M0 92 Q40 74 80 90 T160 88 T200 92 L200 120 L0 120 Z" fill="#4ADE80" />
          <path d="M0 104 Q50 94 100 104 T200 102 L200 120 L0 120 Z" fill="#22C55E" />
          <rect x="116" y="82" width="34" height="14" rx="7" fill="#B45309" />
          <ellipse cx="150" cy="89" rx="3.5" ry="7" fill="#FCD34D" />
          <g transform="translate(46 24) scale(0.5)">
            <SparkyArt />
          </g>
          <path d="M132 34 l4 9 10 1 -8 7 3 10 -9 -6 -9 6 3 -10 -8 -7 10 -1 z" fill="#FACC15" stroke="#fff" strokeWidth="1.5" strokeLinejoin="round" />
        </>
      );
    case "kids_bubble_pop":
      return (
        <>
          <circle cx="48" cy="34" r="17" fill="#38BDF8" fillOpacity="0.55" stroke="#fff" strokeWidth="2.5" />
          <circle cx="132" cy="26" r="13" fill="#FACC15" fillOpacity="0.6" stroke="#fff" strokeWidth="2.5" />
          <circle cx="166" cy="56" r="10" fill="#7DD3FC" fillOpacity="0.6" stroke="#fff" strokeWidth="2.5" />
          <circle cx="62" cy="92" r="16" fill="#FB7185" fillOpacity="0.6" stroke="#fff" strokeWidth="2.5" />
          <circle cx="140" cy="96" r="13" fill="#34D399" fillOpacity="0.6" stroke="#fff" strokeWidth="2.5" />
          <circle cx="42" cy="28" r="4" fill="#fff" opacity="0.85" />
          <circle cx="56" cy="86" r="4" fill="#fff" opacity="0.85" />
          <path d="M94 56 l3 7 7 1 -5 5 2 7 -7 -4 -7 4 2 -7 -5 -5 7 -1 z" fill={accent} stroke="#fff" strokeWidth="1.5" strokeLinejoin="round" />
        </>
      );
    case "adult_boxing_jabs":
      return (
        <>
          <circle cx="48" cy="56" r="18" fill="#38BDF8" fillOpacity="0.82" stroke="#fff" strokeWidth="2.5" />
          <circle cx="152" cy="56" r="18" fill="#10B981" fillOpacity="0.45" stroke="#fff" strokeWidth="2" strokeDasharray="4 4" />
          <Person>
            <path d="M100 58 L100 94" />
            <path d="M100 66 L76 62 L58 56 M100 66 L122 72 L134 64" />
          </Person>
          <circle cx="100" cy="44" r="10" fill={INK} />
        </>
      );
    case "adult_butterfly_press":
      return (
        <>
          <circle cx="38" cy="64" r="14" fill={accent} fillOpacity="0.32" stroke={accent} strokeWidth="2.5" />
          <circle cx="162" cy="64" r="14" fill={accent} fillOpacity="0.32" stroke={accent} strokeWidth="2.5" />
          <path d="M56 64 L144 64" fill="none" stroke="#38BDF8" strokeWidth="3" strokeDasharray="5 5" />
          <Person>
            <path d="M100 54 L100 96" />
            <path d="M100 64 L68 64 L44 64 M100 64 L132 64 L156 64" />
          </Person>
          <circle cx="100" cy="40" r="10" fill={INK} />
        </>
      );
    case "adult_posture_stretch":
      return (
        <>
          <circle cx="48" cy="34" r="20" fill={accent} fillOpacity="0.38" stroke="#fff" strokeWidth="2.5" />
          <path d="M48 24 l3 7 7 1 -5 5 2 7 -7 -4 -7 4 2 -7 -5 -5 7 -1 z" fill="#FEF08A" />
          <Person>
            <path d="M106 60 Q98 78 100 98" />
            <path d="M104 66 L80 48 L56 36 M104 68 L124 78" />
          </Person>
          <circle cx="96" cy="48" r="10" fill={INK} />
        </>
      );
    case "adult_posture_squat_form":
      return (
        <>
          <line x1="100" y1="16" x2="100" y2="110" stroke={accent} strokeWidth="2" strokeDasharray="5 5" opacity="0.7" />
          <path d="M114 82 A14 14 0 0 1 100 94" fill="none" stroke={accent} strokeWidth="3.5" />
          <Person>
            <path d="M98 54 L98 78 L118 82 L114 106" />
            <path d="M98 78 L82 100" />
            <path d="M98 62 L120 62" />
          </Person>
          <circle cx="98" cy="42" r="9.5" fill={INK} />
          <rect x="128" y="66" width="38" height="20" rx="10" fill={INK} opacity="0.82" />
          <text x="147" y="80" textAnchor="middle" fill="#fff" fontSize="10.5" fontWeight="800">92°</text>
        </>
      );
    case "adult_posture_wall_angel":
      return (
        <>
          <line x1="48" y1="54" x2="152" y2="54" stroke={accent} strokeWidth="2" strokeDasharray="5 5" opacity="0.75" />
          <Person>
            <path d="M100 52 L100 96" />
            <path d="M100 56 L68 58 L68 30 M100 56 L132 58 L132 30" />
          </Person>
          <circle cx="100" cy="38" r="9.5" fill={INK} />
          <rect x="28" y="34" width="32" height="18" rx="9" fill={accent} />
          <text x="44" y="46.5" textAnchor="middle" fill="#fff" fontSize="9.5" fontWeight="800">90°</text>
        </>
      );
    case "adult_posture_shoulder_press":
      return (
        <>
          <line x1="46" y1="24" x2="154" y2="24" stroke={accent} strokeWidth="2.5" strokeDasharray="5 5" opacity="0.8" />
          <Person>
            <path d="M100 54 L100 98" />
            <path d="M100 60 L78 44 L76 24 M100 60 L122 44 L124 24" />
          </Person>
          <circle cx="100" cy="40" r="9.5" fill={INK} />
          <circle cx="76" cy="24" r="6" fill={accent} />
          <circle cx="124" cy="24" r="6" fill={accent} />
        </>
      );
    case "adult_posture_neck_alignment":
      return (
        <>
          <line x1="100" y1="14" x2="100" y2="106" stroke={accent} strokeWidth="2.5" strokeDasharray="5 5" />
          <line x1="60" y1="56" x2="140" y2="56" stroke={accent} strokeWidth="2.5" strokeDasharray="5 5" />
          <Person>
            <path d="M100 54 L100 98" />
            <path d="M74 56 L126 56" />
          </Person>
          <circle cx="100" cy="36" r="11" fill={INK} />
          <circle cx="150" cy="40" r="14" fill="#fff" fillOpacity="0.85" stroke={accent} strokeWidth="3.5" />
          <path d="M144 40 L148 44 L157 35" fill="none" stroke={accent} strokeWidth="2.8" strokeLinecap="round" strokeLinejoin="round" />
        </>
      );
    case "adult_posture_tree_balance":
      return (
        <>
          <line x1="100" y1="14" x2="100" y2="112" stroke={accent} strokeWidth="2" strokeDasharray="5 5" opacity="0.7" />
          <line x1="72" y1="74" x2="128" y2="74" stroke={accent} strokeWidth="2.5" strokeDasharray="4 4" />
          <Person>
            <path d="M100 42 L100 74 L100 108" />
            <path d="M100 74 L120 82 L104 92" />
            <path d="M100 48 L76 62 M100 48 L124 62" />
          </Person>
          <circle cx="100" cy="30" r="9.5" fill={INK} />
        </>
      );
    case "adult_yoga_seated_sun":
      return (
        <>
          <circle cx="100" cy="22" r="18" fill="#FDE047" fillOpacity="0.6" stroke="#F59E0B" strokeWidth="2" />
          <line x1="100" y1="42" x2="100" y2="108" stroke={accent} strokeWidth="2" strokeDasharray="4 4" opacity="0.7" />
          <Person>
            <path d="M100 58 L100 98" />
            <path d="M100 62 L84 42 L84 22 M100 62 L116 42 L116 22" />
          </Person>
          <circle cx="100" cy="46" r="9.5" fill={INK} />
        </>
      );
    case "adult_yoga_seated_crescent":
      return (
        <>
          <path d="M58 26 Q100 10 132 48" fill="none" stroke={accent} strokeWidth="3.5" strokeDasharray="5 4" opacity="0.8" />
          <Person>
            <path d="M104 60 Q98 78 100 98" />
            <path d="M104 64 L118 40 L90 24 M100 68 L82 88" />
          </Person>
          <circle cx="96" cy="48" r="9.5" fill={INK} />
        </>
      );
    case "adult_yoga_chair_flow":
      return (
        <>
          <circle cx="48" cy="24" r="9" fill={accent} fillOpacity="0.3" stroke={accent} strokeWidth="2" />
          <circle cx="100" cy="24" r="9" fill={accent} stroke="#fff" strokeWidth="2" />
          <circle cx="152" cy="24" r="9" fill={accent} fillOpacity="0.3" stroke={accent} strokeWidth="2" />
          <line x1="60" y1="24" x2="88" y2="24" stroke={accent} strokeWidth="2" strokeDasharray="4 3" />
          <line x1="112" y1="24" x2="140" y2="24" stroke={accent} strokeWidth="2" strokeDasharray="4 3" />
          <Person>
            <path d="M100 60 L100 100" />
            <path d="M100 66 L72 68 L72 44 M100 66 L128 68 L128 44" />
          </Person>
          <circle cx="100" cy="48" r="9.5" fill={INK} />
        </>
      );
    case "adult_yoga_warrior_two":
      return (
        <>
          <line x1="36" y1="54" x2="164" y2="54" stroke={accent} strokeWidth="2.5" strokeDasharray="5 4" opacity="0.75" />
          <Person>
            <path d="M100 44 L100 74" />
            <path d="M100 54 L46 54 M100 54 L154 54" />
            <path d="M100 74 L74 84 L70 108 M100 74 L122 90 L134 108" />
          </Person>
          <circle cx="100" cy="32" r="9.5" fill={INK} />
        </>
      );
    case "adult_yoga_goddess_star":
      return (
        <>
          <line x1="62" y1="78" x2="138" y2="78" stroke={accent} strokeWidth="2.2" strokeDasharray="4 4" opacity="0.75" />
          <Person>
            <path d="M100 48 L100 78" />
            <path d="M100 56 L72 58 L72 34 M100 56 L128 58 L128 34" />
            <path d="M100 78 L72 86 L74 108 M100 78 L128 86 L126 108" />
          </Person>
          <circle cx="100" cy="36" r="9.5" fill={INK} />
        </>
      );
    case "adult_yoga_basic_flow":
      return (
        <>
          <circle cx="52" cy="24" r="8" fill={accent} fillOpacity="0.3" stroke={accent} strokeWidth="2" />
          <circle cx="100" cy="24" r="8" fill={accent} stroke="#fff" strokeWidth="2" />
          <circle cx="148" cy="24" r="8" fill={accent} fillOpacity="0.3" stroke={accent} strokeWidth="2" />
          <Person>
            <path d="M100 50 L100 80 L100 110" />
            <path d="M100 80 L118 88 L104 98" />
            <path d="M100 56 L84 42 L88 28 M100 56 L116 42 L112 28" />
          </Person>
          <circle cx="100" cy="40" r="8.5" fill={INK} />
        </>
      );
    case "kids_yoga_seated_buddies":
      return (
        <>
          <circle cx="100" cy="24" r="15" fill="#FDE047" fillOpacity="0.7" stroke="#fff" strokeWidth="2" />
          <path d="M46 42 Q100 18 154 42" fill="none" stroke={accent} strokeWidth="3" strokeDasharray="5 4" />
          <g transform="translate(74 54) scale(0.45)">
            <SparkyArt />
          </g>
        </>
      );
    case "kids_yoga_nature_poses":
      return (
        <>
          <path d="M44 26 l3 7 8 1 -6 5 2 8 -7 -5 -7 5 2 -8 -6 -5 8 -1 z" fill="#FACC15" stroke="#fff" strokeWidth="1.5" />
          <path d="M156 26 l3 7 8 1 -6 5 2 8 -7 -5 -7 5 2 -8 -6 -5 8 -1 z" fill="#FACC15" stroke="#fff" strokeWidth="1.5" />
          <path d="M0 94 Q50 82 100 94 T200 92 L200 120 L0 120 Z" fill="#4ADE80" />
          <g transform="translate(74 44) scale(0.48)">
            <PipArt />
          </g>
        </>
      );
    case "kids_castle_builder":
      return (
        <>
          <path d="M0 98 Q50 88 100 98 T200 96 L200 120 L0 120 Z" fill="#4ADE80" />
          {/* Sky Castle tower */}
          <rect x="128" y="48" width="44" height="58" rx="4" fill="#F8FAFC" stroke="#94A3B8" strokeWidth="2" />
          <rect x="128" y="40" width="11" height="10" rx="2" fill="#E2E8F0" stroke="#94A3B8" strokeWidth="1.5" />
          <rect x="145" y="40" width="11" height="10" rx="2" fill="#E2E8F0" stroke="#94A3B8" strokeWidth="1.5" />
          <rect x="161" y="40" width="11" height="10" rx="2" fill="#E2E8F0" stroke="#94A3B8" strokeWidth="1.5" />
          <path d="M142 106 L142 86 A8 8 0 0 1 158 86 L158 106 Z" fill="#B45309" />
          <path d="M150 40 L150 22 L166 28 L150 34 Z" fill="#FACC15" stroke="#D97706" strokeWidth="1.5" />
          {/* Falling colored block & golden crown */}
          <rect x="34" y="20" width="26" height="18" rx="4" fill="#F59E0B" stroke="#fff" strokeWidth="2" />
          <path d="M84 36 L82 22 L90 28 L96 18 L102 28 L110 22 L108 36 Z" fill="#FACC15" stroke="#fff" strokeWidth="1.6" strokeLinejoin="round" />
          <g transform="translate(36 52) scale(0.45)">
            <SparkyArt />
          </g>
        </>
      );
    case "kids_star_catcher":
      return (
        <>
          <path d="M50 22 l4 9 10 1 -8 7 3 10 -9 -6 -9 6 3 -10 -8 -7 10 -1 z" fill="#FACC15" stroke="#fff" strokeWidth="1.8" strokeLinejoin="round" />
          <path d="M148 30 l3 7 8 1 -6 5 2 8 -7 -5 -7 5 2 -8 -6 -5 8 -1 z" fill="#FDE047" stroke="#fff" strokeWidth="1.6" strokeLinejoin="round" />
          <circle cx="102" cy="24" r="10" fill="#7C3AED" />
          <circle cx="93" cy="27" r="7" fill="#7C3AED" />
          <circle cx="111" cy="27" r="7" fill="#7C3AED" />
          <g transform="translate(74 60) scale(0.42)">
            <SparkyArt />
          </g>
        </>
      );
    case "kids_balloon_boop":
      return (
        <>
          <ellipse cx="62" cy="34" rx="15" ry="18" fill="#FB7185" stroke="#fff" strokeWidth="2" />
          <path d="M62 52 Q66 64 60 74" fill="none" stroke="#fff" strokeWidth="2" />
          <ellipse cx="140" cy="40" rx="14" ry="17" fill="#38BDF8" stroke="#fff" strokeWidth="2" />
          <path d="M140 57 Q144 68 138 78" fill="none" stroke="#fff" strokeWidth="2" />
          <g transform="translate(74 58) scale(0.42)">
            <PuddlesArt />
          </g>
        </>
      );
    case "kids_croc_swim":
      return (
        <>
          {/* Tropical jungle banks and 3-lane turquoise perspective river */}
          <rect x="0" y="28" width="200" height="92" fill="#22C55E" />
          <path d="M68 28 L132 28 L184 120 L16 120 Z" fill="#06B6D4" stroke="#FDE68A" strokeWidth="4" />
          <line x1="90" y1="28" x2="72" y2="120" stroke="#E0F2FE" strokeWidth="1.6" strokeDasharray="5 4" opacity="0.7" />
          <line x1="110" y1="28" x2="128" y2="120" stroke="#E0F2FE" strokeWidth="1.6" strokeDasharray="5 4" opacity="0.7" />
          {/* Sparkling river gems */}
          <path d="M100 32 L108 42 L100 52 L92 42 Z" fill="#38BDF8" stroke="#fff" strokeWidth="1.6" />
          <path d="M132 48 L140 58 L132 68 L124 58 Z" fill="#FB7185" stroke="#FEF08A" strokeWidth="1.6" />
          {/* Swimming buddy hero with goggles */}
          <ellipse cx="72" cy="84" rx="22" ry="7" fill="#E0F2FE" opacity="0.85" />
          <g transform="translate(48 44) scale(0.38)">
            <SparkyArt />
          </g>
          <circle cx="65" cy="69" r="4.2" fill="#38BDF8" stroke="#FACC15" strokeWidth="1.6" />
          <circle cx="77" cy="69" r="4.2" fill="#38BDF8" stroke="#FACC15" strokeWidth="1.6" />
          {/* Cheeky cartoon chaser crocodile */}
          <ellipse cx="128" cy="98" rx="24" ry="14" fill="#16A34A" stroke="#14532D" strokeWidth="2" />
          <ellipse cx="116" cy="92" rx="11" ry="7" fill="#FB7185" stroke="#14532D" strokeWidth="1.6" />
          <circle cx="124" cy="88" r="4.5" fill="#FEF08A" stroke="#14532D" strokeWidth="1.5" />
          <circle cx="135" cy="88" r="4.5" fill="#FEF08A" stroke="#14532D" strokeWidth="1.5" />
          <circle cx="124" cy="87.5" r="2" fill={INK} />
          <circle cx="135" cy="87.5" r="2" fill={INK} />
          <circle cx="112" cy="92" r="1.8" fill="#fff" />
          <circle cx="118" cy="94" r="1.8" fill="#fff" />
        </>
      );
    default:
      return null;
  }
}

/** A small illustrated scene for a game card. Decorative: the game's title and body parts are always written next to it. */
export function GamePreview({ gameId, accent }: GamePreviewProps) {
  const gradientId = `${useId().replace(/[^a-zA-Z0-9_-]/g, "")}-scene`;
  if (Object.hasOwn(FACE_GESTURES, gameId)) {
    return <FacePlayScene round={createFaceRound(gameId as FaceGameId, 1)} buddy="sparky" poster />;
  }
  const kids = gameId.startsWith("kids_");
  return (
    <svg className="game-preview" viewBox="0 0 200 120" aria-hidden="true" focusable="false" preserveAspectRatio="xMidYMid slice">
      <defs>
        <linearGradient id={gradientId} x1="0" y1="0" x2="1" y2="1">
          {kids ? (
            <>
              <stop offset="0" stopColor="#BAE6FD" />
              <stop offset="1" stopColor="#E0F7FF" />
            </>
          ) : (
            <>
              <stop offset="0" stopColor="#DCFCE7" />
              <stop offset="0.55" stopColor="#E0F2FE" />
              <stop offset="1" stopColor="#FEF3C7" />
            </>
          )}
        </linearGradient>
      </defs>
      <rect width="200" height="120" fill={`url(#${gradientId})`} />
      <GameScene gameId={gameId} accent={accent} />
    </svg>
  );
}
