import { useId } from "react";

import { getCartoonBuddy } from "../play/catalog";
import type { FaceGesture } from "../play/face/expressions";
import type { FaceRound } from "../play/face/faceGames";
import type { BuddyId } from "../play/types";

export const GESTURE_LABEL: Record<FaceGesture, string> = {
  oo: "Oo", ee: "Ee", smile: "Smile", brows: "Raise brows", rest: "Relax",
};

function Studio({ pose }: { pose: FaceGesture | null }) {
  return <>
    <path d="M0 0h72Q58 75 28 91L0 110zm320 0h-72q14 75 44 91l28 19z" fill="#844578" />
    <path d="M0 0h35q5 49-9 85M320 0h-35q-5 49 9 85" fill="none" stroke="#ba708f" strokeWidth="7" />
    <path d="M0 148q160-18 320 0v30H0" fill="#e8b57d" />
    <g stroke="#593958" strokeWidth="1.8" fill="none">
      <path d="M127 0v72m64-72v72M103 0v113m114-113v113" />
    </g>
    <path d="m105 109 26 15 13-16m72 1-27 15-12-16" fill="none" stroke="#f4b783" strokeWidth="10" strokeLinecap="round" />
    <path d="M137 102q22-10 46 0l11 44h-68z" fill="#43877d" stroke="#42485d" strokeWidth="3" />
    <path d="m144 108 16 6-16 7zm32 0-16 6 16 7z" fill="#ffc756" />
    <rect x="123" y="46" width="74" height="62" rx="22" fill="#ffd5a1" stroke="#55394d" strokeWidth="3" />
    <path d="M121 61q1-34 40-28l2 7q28-6 34 15l-15 6-6-10-10 7-10-7-10 10-10-4z" fill="#754770" />
    <g fill="#382c40"><circle cx="144" cy="72" r="3.7" /><circle cx="176" cy="72" r="3.7" /></g>
    <g fill="#e99782"><ellipse cx="135" cy="84" rx="7" ry="3" /><ellipse cx="185" cy="84" rx="7" ry="3" /></g>
    {pose === "oo" ? <ellipse cx="160" cy="89" rx="8" ry="11" fill="#6a3551" stroke="#fff3cd" strokeWidth="1.8" /> :
      pose === "ee" ? <path d="M141 83q19 8 38 0-17 25-38 0" fill="white" stroke="#6a3551" strokeWidth="2.4" /> :
        <path d="M153 89q7 4 14 0" fill="none" stroke="#6a3551" strokeWidth="3" strokeLinecap="round" />}
    {pose === "oo" || pose === "ee" ? <g transform={pose === "oo" ? "translate(62 66)" : "translate(216 40)"}>
      <rect x="-12" y="-21" width="56" height="38" rx={pose === "oo" ? 19 : 9} fill="#fff3cd" stroke="#7542ae" strokeWidth="2.4" />
      <text x="16" y="4" textAnchor="middle" fill="#4a3054" fontSize="17" fontWeight="800">♪ {GESTURE_LABEL[pose]}</text>
    </g> : null}
    <path d="M0 159h320m-294 10h268" stroke="#ac7259" strokeWidth="2" />
  </>;
}

function Fly({ x, y, lit, small = false }: { x: number; y: number; lit: boolean; small?: boolean }) {
  return <g transform={`translate(${x} ${y}) scale(${small ? 0.48 : 1})`}>
    {lit && <g fill="#fbe896"><circle r="24" opacity=".16" /><circle r="14" opacity=".28" /></g>}
    <g fill="#d3ede6"><ellipse cx="-4" cy="-6" rx="3" ry="7" transform="rotate(-27 -4 -6)" />
      <ellipse cx="3" cy="-6" rx="3" ry="7" transform="rotate(24 3 -6)" /></g>
    <ellipse rx="7" ry="4.3" fill={lit ? "#ffe980" : "#8fa991"} /><circle cx="6" cy="-1" r="3" fill="#233e43" />
  </g>;
}

function Garden({ lit, released }: { lit: boolean; released: number }) {
  return <>
    <circle cx="262" cy="35" r="18" fill="#efdfae" /><circle cx="257" cy="29" r="3" fill="#d4c398" />
    <path d="M0 111q49-40 105-16t101-10q62-33 114-11v104H0" fill="#24565c" />
    <path d="M0 127q78-42 154-10t166-12v73H0" fill="#286a62" />
    <path d="M0 153q77-34 173-9t147-18v52H0" fill="#143f43" />
    <g fill="#4d9374" stroke="#316e60" strokeWidth="1.5">
      <path d="M85 178q12-69 82-86-8 48-73 52z" /><path d="M97 146Q65 140 51 115q35-2 46 31" />
      <path d="M265 178q-10-38 0-58 11 23 0 58m5-4q8-30 30-42-5 26-30 42" />
    </g>
    <path d="M87 178q9-47 65-78" fill="none" stroke="#a8bd87" strokeWidth="2" />
    {Array.from({ length: Math.min(20, released) }, (_, i) =>
      <g key={i} className="face-fly-rise"><Fly x={24 + (i * 83) % 272} y={31 + (i * 19 + i * i * 7) % 64} lit small /></g>)}
    {!lit ? (
      <circle cx="148" cy="103" r="18" fill="none" stroke="#fde68a" strokeWidth="2" strokeDasharray="4 4" opacity=".8" />
    ) : (
      <g fill="#fef08a" opacity=".9">
        <circle cx="148" cy="61" r="3" />
        <circle cx="142" cy="49" r="2.2" />
        <circle cx="155" cy="44" r="2" />
      </g>
    )}
    <Fly x={148} y={lit ? 85 : 103} lit={lit} />
    {[16, 44, 219, 240, 304].map((x, i) => <g key={x} transform={`translate(${x} ${150 + i % 3 * 7})`}>
      <path d="M0 14V0" stroke="#80a97a" strokeWidth="2" /><path d="m-4-1 4-5 4 5-4 3z" fill="#efa69c" />
    </g>)}
  </>;
}

function Passenger({ name }: { name: string }) {
  const fill = ({ Fox: "#e78552", Rabbit: "#ede0db", Robin: "#c27b55", Otter: "#ad8267" } as Record<string, string>)[name];
  return <g transform="translate(160 110)" strokeLinejoin="round">
    {name === "Rabbit" ? <g fill={fill}><ellipse cx="-11" cy="-21" rx="6" ry="18" /><ellipse cx="11" cy="-21" rx="6" ry="18" /></g> :
      name === "Fox" ? <path d="m-19-9-4-24 19 14h8l19-14-4 24" fill={fill} /> :
        name === "Otter" ? <g fill={fill}><circle cx="-18" cy="-14" r="7" /><circle cx="18" cy="-14" r="7" /></g> : null}
    <ellipse rx="23" ry="21" fill={fill} /><ellipse cy="23" rx="24" ry="13" fill={name === "Robin" ? "#de6748" : fill} />
    <g fill="#3c3540"><circle cx="-8" cy="-3" r="2.6" /><circle cx="8" cy="-3" r="2.6" /></g>
    <path d="m-5 4 10 0-5 5z" fill={name === "Robin" ? "#ffcc67" : "#694a4a"} />
  </g>;
}

function Elevator({ floor, passenger, waitingForLift }: { floor: number; passenger: string | null; waitingForLift: boolean }) {
  return <>
    <path d="M0 151h320v27H0" fill="#ad6b59" /><path d="M0 164h320" stroke="#874e48" strokeWidth="2" />
    {[22, 262].map((x) => <g key={x} transform={`translate(${x} 60)`} fill="#fff2bc" stroke="#af7453" strokeWidth="3">
      <path d="M0 37V12a17 17 0 0 1 34 0v25z" /><path d="M17 0v37M1 18h32" fill="none" />
    </g>)}
    <rect x="91" y="24" width="138" height="130" rx="9" fill="#704a51" />
    <rect x="101" y="40" width="118" height="104" fill="#f0cfac" />
    <path d="M101 134h118v10H101" fill="#ba8976" />
    {passenger && <Passenger name={passenger} />}
    <g fill="#4a8485" stroke="#305d65" strokeWidth="2">
      <rect className="face-door" x="101" y="40" width={passenger ? 13 : 59} height="104" />
      <rect className="face-door" x={passenger ? 206 : 160} y="40" width={passenger ? 13 : 59} height="104" />
    </g>
    {!passenger && <g fill="none" stroke="#a9d8c6" strokeWidth="2"><path d="m111 85 16-14-16 26 16-14m48 2 16-14-16 26 16-14" /></g>}
    {passenger ? (
      <g>
        <rect x="122" y="138" width="76" height="22" rx="11" fill="#fff7ed" stroke="#a54421" strokeWidth="2" />
        <text x="160" y="153" textAnchor="middle" fill="#7c2d12" fontSize="12" fontWeight="800">{passenger}!</text>
      </g>
    ) : null}
    {waitingForLift ? (
      <path data-cue="elevator-lift" d="M204 20 l-7 10 h14 z" fill="#ffda91" stroke="#314e53" strokeWidth="1.6" />
    ) : null}
    <rect x="131" y="13" width="58" height="24" rx="10" fill="#314e53" stroke="#ffda91" strokeWidth="3" />
    <text key={floor} className="face-floor" x="160" y="30" textAnchor="middle" fill="#fff5c7" fontSize="15" fontWeight="800">↑ {floor}</text>
    <rect x="236" y="92" width="11" height="23" rx="4" fill="#7e5d59" /><circle cx="241.5" cy="100" r="3" fill="#ffdd7d" />
  </>;
}

function Mirror({ buddy, pose }: { buddy: BuddyId; pose: FaceGesture | null }) {
  const pal = getCartoonBuddy(buddy);
  return <>
    <path d="M0 136q79-22 158 0t162-4v46H0" fill="#69aab5" />
    <path d="M115 154h90l8 13H107z" fill="#5d546b" />
    <rect x="87" y="10" width="146" height="146" rx="56" fill="#fff0b5" stroke="#846d66" strokeWidth="4" />
    <rect x="96" y="19" width="128" height="126" rx="47" fill="#d8eff0" stroke="#d6aa73" strokeWidth="3" />
    <path d="m100 76 41-48m-38 60 28-33m68 68 18-21" stroke="white" strokeWidth="5" opacity=".72" />
    <g transform="translate(160 90)">
      {buddy === "pip" ? <path d="m-20-24 4-21 10 12 7-18 8 18 13-11-2 21z" fill={pal.secondaryColor} /> :
        <path d={buddy === "sparky" ? "m-27-15-9-31 13 8 1-11 13 24h18l13-24 1 11 13-8-9 31z" : "m-29-12-5-26 26 12H8l26-12-5 26z"}
          fill={pal.bodyColor} stroke="#6e6964" strokeWidth="1.5" />}
      <ellipse rx="35" ry="33" fill={pal.bodyColor} stroke="#66736c" strokeWidth="2" />
      <g fill="#293d44"><circle cx="-13" cy="-4" r={pose === "brows" ? 4.3 : 3.5} /><circle cx="13" cy="-4" r={pose === "brows" ? 4.3 : 3.5} /></g>
      <path d={pose === "brows" ? "M-23-22q9-10 17-2m12 0q8-8 17 2" : "M-20-11q6-3 12-1m16 0q6-2 12 1"}
        stroke="#51434b" strokeWidth={pose === "brows" ? 4 : 3} strokeLinecap="round" fill="none" />
      {pose === "brows" && <g stroke="#0369a1" strokeWidth="2.2" strokeLinecap="round">
        <path d="M-15-31v-6M15-31v-6" />
      </g>}
      {pose === "smile" && <g fill="#fb7185" opacity=".55">
        <circle cx="-21" cy="11" r="5" /><circle cx="21" cy="11" r="5" />
      </g>}
      <ellipse cy="7" rx={buddy === "puddles" ? 12 : 7} ry="4.5" fill={buddy === "puddles" ? "#e97693" : "#52615b"} />
      <path d={pose === "smile" ? "M-17 13q17 28 34 0-17 7-34 0" : "M-6 18q6 3 12 0"}
        fill={pose === "smile" ? "#be123c" : "none"} stroke="#554148" strokeWidth="2.6" strokeLinecap="round" />
      <path d="m-23 32 23 9 24-9" fill="none" stroke={pal.secondaryColor} strokeWidth="7" strokeLinecap="round" />
    </g>
    {pose === "smile" || pose === "brows" ? (
      <g transform="translate(160 28)">
        <rect x="-52" y="-15" width="104" height="26" rx="13" fill={pose === "smile" ? "#fff1f2" : "#e0f2fe"} stroke={pose === "smile" ? "#e11d48" : "#0284c7"} strokeWidth="2.2" />
        <text x="0" y="2" textAnchor="middle" fill={pose === "smile" ? "#9f1239" : "#075985"} fontSize="13" fontWeight="800">
          {pose === "smile" ? "Smile!" : "Raise brows!"}
        </text>
      </g>
    ) : null}
    {[44, 272].map((x) => <path key={x} transform={`translate(${x} ${x === 44 ? 69 : 45})`}
      d="m0-12 3 9 8 3-8 3-3 10-3-10-8-3 8-3z" fill="#fff3bf" />)}
  </>;
}

const PALETTE = {
  silent_sound_studio: ["#bd95cc", "#ffe4be"], firefly_garden: ["#182e49", "#497a80"],
  eyebrow_elevator: ["#f1ba8c", "#ffe6b4"], mirror_mischief: ["#72b3c0", "#d0e6d5"],
} as const;

/** All information in the illustration also appears in the stage's prompt or caption. */
export function FacePlayScene({ round, buddy, poster = false, curtainCall = false }: {
  round: FaceRound; buddy: BuddyId; poster?: boolean; curtainCall?: boolean;
}) {
  const sky = useId();
  const palette = PALETTE[round.id];
  const phrase = "cue" in round.scene ? round.scene : null;
  const pose = (curtainCall ? phrase?.creation.at(-1) : phrase?.cue?.gesture) ?? phrase?.input.at(-1) ?? null;
  return <svg className="face-scene" aria-hidden="true" focusable="false" viewBox="0 0 320 178" preserveAspectRatio={poster ? "xMidYMid slice" : "xMidYMid meet"}>
    <defs><linearGradient id={sky} x2="0" y2="1"><stop stopColor={palette[0]} /><stop offset="1" stopColor={palette[1]} /></linearGradient></defs>
    <rect width="320" height="178" fill={`url(#${sky})`} />
    {round.id === "firefly_garden" ? <Garden lit={poster || round.scene.lit} released={poster ? 7 : round.scene.released} /> :
      round.id === "eyebrow_elevator" ? <Elevator floor={poster ? 1 : round.scene.floor} passenger={poster ? "Fox" : round.scene.passenger} waitingForLift={!poster && round.phase === "act"} /> :
        round.id === "silent_sound_studio" ? <Studio pose={poster ? "oo" : pose} /> : <Mirror buddy={buddy} pose={poster ? "smile" : pose} />}
  </svg>;
}
