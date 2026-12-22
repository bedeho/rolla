// A made-up instructional to test charts with: it has systems inside systems, and nothing
// here is taken from anyone's. The technique is common X guard, single leg X and back-taking knowledge.
import type { FlowChart, FlowMove, FlowPosition } from "../../src/shared/flow-chart";
import type { FlowChartResult } from "../../src/shared/flow-chart-answer";
import { positionRef } from "../../src/shared/flow-chart-change";

export const INSTRUCTIONAL = "Crossroads: an X guard system";
/** Two volumes and a half of nothing: the videos the clips say they are from. */
export const VOLUMES = [
  { id: "volume-1", title: "Volume 1: Getting underneath" },
  { id: "volume-2", title: "Volume 2: The X" },
  { id: "volume-3", title: "Volume 3: The back and the top" },
];

const [UNDER, SLX, X, STAND, TILT, BACK, TOP] = ["Getting underneath", "Single leg X", "X guard", "Technical stand-up", "Tilt to the side", "Taking the back", "Coming up on top"];
const VOLUME: Record<string, number> = { [UNDER]: 0, [SLX]: 0, [X]: 1, [STAND]: 1, [TILT]: 1, [BACK]: 2, [TOP]: 2 };

/** id, name, what the instructor says there, and what stands on its foot. */
type Row = [string, string, string, Pick<FlowPosition, "start" | "ending" | "noRule">?];
const finish = { ending: { kind: "finish" as const } };
const SYSTEMS: [string, Row[]][] = [
  [UNDER, [
    ["e1", "Seated butterfly guard, they kneel in front of you", "Don’t pick an attack yet. Sit up, hooks in, and let them tell you which way in they are giving you.", { start: true }],
    ["e2", "They stand, one foot planted between your legs", "The moment that foot lands it is stuck there. Everything in this volume starts from that foot."],
    ["e3", "Chest to chest, your underhook is in", "They want to flatten you. Good: all that weight is about to be on your hooks."],
    ["e4", "They sit back on their heels, hands off you", "There is nothing to lift now, so stop trying to lift. Go up instead."],
    ["e5", "They float on your hooks, knees off the mat", "Look at their feet, not their face. One foot is always about to come down."],
    ["e6", "One foot posted by your head, knee up", "That posted leg is the leg you will carry on your shoulder for the next hour."],
    ["e7", "Knees together, tipping with no base on that side", "No foot on the mat, no base. You don’t need to do much here except not stop."],
  ]],
  [SLX, [
    ["s1", "Single leg X, their foot trapped in your armpit", "Knees pinch, hips up, heel hidden. If your hips are on the mat, this isn’t a guard yet."],
    ["s2", "They lean away, the trapped leg is straight", "A straight leg is a lever, and you are holding the long end of it."],
    ["s3", "Their knee drives over your chest", "They are smashing forward, which is exactly where you want to go: under them."],
    ["s4", "Their free foot steps in beside your hip", "They just handed you the second leg. Take it before they notice."],
    ["s5", "Hips turned away, the heel slipping out", "Let the foot go. You are not losing a leg, you are getting a back."],
    ["s6", "They sit on the mat, you still hold the foot", "Whoever stands up first is on top. Make it you."],
  ]],
  [X, [
    ["x1", "X guard: one leg on your shoulder, your feet crossed on the other", "Stretch them until they feel tall and wide. Now wait. There are five things they can do."],
    ["x2", "Both hands on the mat above your head", "Hands on the mat means nothing is guarding the space behind them."],
    ["x3", "Your top hook is pushed down, a knee coming through", "One hook gone is not guard gone. You still have the ankle and the other foot."],
    ["x5", "They squat, hips low over your chest", "Heavy, but folded up. Your legs are stronger than their patience."],
  ]],
  [STAND, [
    ["u1", "They lean back, arms out, weight on their heels", "Their weight is already going where you want it. Get up behind it."],
    ["u2", "You post a hand and rise with the leg on your shoulder", "Hand, foot, hips, head. Keep the leg glued to your ear the whole way up."],
    ["u3", "They hop on one foot, you hold the other leg", "I like the foot sweep here. Truth is, both work, and I can’t tell you a rule for which.", { noRule: { prefers: "the foot sweep" } }],
    ["u4", "Their arm is wrapped over your back", "The arm that holds you is the arm that isn’t protecting the back. Turn the corner."],
  ]],
  [TILT, [
    ["t1", "Both feet planted, the leg is off your shoulder", "They think they have fixed it. They have only moved their weight to one side."],
    ["t2", "You hold the ankle, your legs stretch the other leg away", "Ankle stays, leg goes. You are making them longer than they can stand."],
    ["t3", "One hand posted on the mat, falling sideways", "Follow the posted hand. It can’t come up while it is holding them."],
    ["t4", "They bend their knees and sit on your shins", "Don’t fight the weight. Rock back with it and the leg comes to your shoulder by itself."],
    ["t5", "On their hip, your legs between theirs", "Come up through the middle. If you lie there and admire it, they stand."],
  ]],
  [BACK, [
    ["b1", "You sit behind their hips, both feet hooked behind their knees", "This is the crab ride. Your feet do the holding, so your hands are free to climb."],
    ["b2", "Standing behind them, hands locked at the waist", "Head tight to the spine. Now it is only a question of how they come down."],
    ["b3", "They sit in your lap, seat belt on, one hook in", "Seat belt first, always. Hooks come second."],
    ["b4", "They roll over a shoulder, you roll with them", "Stay on the hips. The roll ends, and when it does you want to be behind it."],
    ["b5", "Back control: seat belt and both hooks", "There is the back. Take a breath, they have nowhere to go.", finish],
    ["b6", "They peel your choking hand down with both of theirs", "Two hands on one of yours. So the other one is free."],
    ["b7", "They turn in to face you, on one elbow", "If the back leaves, let the mount arrive. Step over while they turn."],
  ]],
  [TOP, [
    ["o1", "Up on one knee, hugging one leg", "Ear on the thigh, and get off your knees as soon as you can."],
    ["o2", "You stand with their foot under your arm, they are on their back", "You won the hard part. Now pass before they find a guard."],
    ["o3", "They land on a hip, turned away, you hold the top leg", "Pin the hip, not the leg. The leg is only the handle."],
    ["o6", "They sprawl, their chest on the back of your neck", "This is a wrestling problem, and it has its own set.", { ending: { kind: "untaught" } }],
    ["o7", "Their free foot is on your hip", "They built a wall with one foot. Go around it with your knee."],
    ["o4", "Side control, chest to chest", "Heavy, low, and nothing left to chase.", finish],
    ["o5", "Mount, your knees high under their arms", "Knees to the armpits. That is where the sweep was always going.", finish],
  ]],
];

const you = (from: string, action: string, to: string): FlowMove => ({ from, action, to, actor: "you", source: to });
const they = (from: string, action: string, to: string): FlowMove => ({ from, action, to, actor: "opponent", source: to });
const MOVES: FlowMove[] = [
  they("e1", "Stand up to pass", "e2"), they("e1", "Drive their chest into you", "e3"), they("e1", "Sit back on their heels", "e4"),
  you("e2", "Hook the leg and trap the foot in your armpit", "s1"),
  you("e3", "Fall back and lift them on your hooks", "e5"),
  you("e4", "Come up to a knee and hug the leg", "o1"),
  they("e5", "Step one foot up to base", "e6"), they("e5", "Clamp both knees together", "e7"),
  you("e6", "Take the leg on your shoulder and cross your feet", "x1"),
  you("e7", "Keep tipping and follow them over", "o5"),

  they("s1", "Straighten up and pull away", "s2"), they("s1", "Drive the knee over your chest", "s3"), they("s1", "Step the free foot beside your hip", "s4"), they("s1", "Turn the hips away", "s5"),
  you("s2", "Lift your hips and push them over backwards", "s6"),
  you("s3", "Go under them and cross your feet", "x1"),
  you("s4", "Scoop the second leg onto your shoulder", "x1"),
  you("s5", "Let the foot go and hook behind both knees", "b1"),
  you("s6", "Stand up with the foot in your armpit", "o2"),

  they("x1", "Lean back to keep balance", "u1"), they("x1", "Put both hands on the mat", "x2"), they("x1", "Push your top hook down", "x3"), they("x1", "Pull the leg off your shoulder", "t1"), they("x1", "Squat down on you", "x5"),
  you("x2", "Stretch the hooks and slide out behind", "b1"),
  you("x3", "Put that foot on the hip and pinch your knees", "s1"),
  you("x5", "Extend both legs to stand them up", "x1"),

  you("u1", "Post a hand and get up under the leg", "u2"),
  they("u2", "Hop to keep balance", "u3"), they("u2", "Wrap an arm over your back", "u4"), they("u2", "Sit down on the mat", "o2"),
  you("u3", "Sweep the standing foot", "o2"), you("u3", "Lift the leg and turn them to the side", "o3"),
  you("u4", "Drop the leg and step behind them", "b2"),

  you("t1", "Catch the ankle with both hands", "t2"),
  you("t2", "Pull the ankle and extend your legs", "t5"), they("t2", "Reach for the mat to the side", "t3"), they("t2", "Sit back on your shins", "t4"),
  you("t3", "Come up behind the posted arm", "b1"),
  you("t4", "Rock back and take the leg to your shoulder", "x1"),
  you("t5", "Come up through the middle with the leg", "o3"),

  they("b1", "Stand up with you attached", "b2"), they("b1", "Sit back into you", "b3"), they("b1", "Roll over a shoulder", "b4"),
  you("b2", "Block a foot and pull them down to your lap", "b3"),
  you("b3", "Put in the second hook", "b5"), they("b3", "Pull your choking hand down", "b6"), they("b3", "Turn in to face you", "b7"),
  you("b4", "Finish the roll with your chest on their back", "b3"),
  you("b6", "Change to the free hand and hook in", "b5"),
  you("b7", "Step over as they turn", "o5"),

  they("o1", "Kick the leg back and sprawl", "o6"), they("o1", "Hop up on the other foot", "u3"),
  you("o2", "Step over the leg and pin the hip", "o4"), they("o2", "Push your hip with the free foot", "o7"), they("o2", "Turn to their knees and stand", "b2"),
  you("o3", "Drop your weight and come around the legs", "o4"), they("o3", "Keep turning to their knees", "b1"),
  you("o7", "Cut your knee through the middle", "o4"),
];

const chart: FlowChart = {
  title: "Crossroads X guard",
  scope: "You play guard. From a seated butterfly guard to X guard, and on to the back or the top.",
  layers: [{ system: STAND, inside: X }, { system: TILT, inside: X }],
  positions: SYSTEMS.flatMap(([system, rows]) => rows.map(([id, name, , extra]) => ({ id, name, clip: id, system, ...extra }))),
  moves: MOVES,
};

/** Clips are five or so minutes apart in the order they are taught. */
export const X_GUARD: FlowChartResult = {
  charts: [chart],
  inOrder: [],
  leftOut: [],
  clips: Object.fromEntries(SYSTEMS.flatMap(([system, rows]) => {
    const before = SYSTEMS.slice(0, SYSTEMS.findIndex(([name]) => name === system)).filter(([name]) => VOLUME[name] === VOLUME[system]).reduce((sum, [, earlier]) => sum + earlier.length, 0);
    return rows.map(([id, , text], index) => [id, { videoId: VOLUMES[VOLUME[system]].id, atMs: 96_000 + (before + index) * 287_000 + (index * 7919) % 53_000, text, chapter: system }]);
  })),
};

/** Where each position's picture is, from the page. */
export const pictureOf = (videoId: string, atMs: number): string | null => {
  const clip = Object.entries(X_GUARD.clips).find(([, at]) => at.videoId === videoId && at.atMs === atMs)?.[0];
  return clip ? `assets/x-guard/${clip}.webp` : null;
};

/** What a visitor can ask to have changed, with the edits the app's model would answer with. */
export const CHANGES: { request: string; did: string; edits: (chart: FlowChart) => object }[] = [
  {
    request: "Add my knee shield entry: if they push my knee down I sit up to the underhook, if they stand I take the leg",
    did: "Added your knee shield entry and your two answers to it.",
    edits: (chart) => {
      const at = refs(chart);
      return {
        positions: [
          { id: "a", name: "Knee shield, your knee across their chest", system: UNDER, start: true },
          { id: "b", name: "Your shield knee is pushed down, their weight forward", system: UNDER },
        ],
        moves: [
          { from: "a", to: "b", by: "opponent", does: "Push your knee down" },
          { from: "a", to: at("e2"), by: "opponent", does: "Stand up out of it" },
          { from: "b", to: at("e3"), by: "you", does: "Sit up into the underhook" },
        ],
      };
    },
  },
  {
    request: "In X guard, if they turn away from me I drop the leg and take the back",
    did: "Added your answer to them turning away in X guard.",
    edits: (chart) => {
      const at = refs(chart);
      return {
        positions: [{ id: "a", name: "They face away, one leg still on your shoulder", system: X }],
        moves: [
          { from: at("x1"), to: "a", by: "opponent", does: "Turn away from you" },
          { from: "a", to: at("b2"), by: "you", does: "Drop the leg and lock your hands at the waist" },
        ],
      };
    },
  },
  {
    request: "Leave out coming up on top, I only want the back",
    did: "Took out coming up on top.",
    edits: (chart) => ({ remove: chart.positions.filter((position) => position.system === TOP).map((position) => refs(chart)(position.id)) }),
  },
];
const refs = (chart: FlowChart) => (id: string): string => positionRef(chart.positions.findIndex((position) => position.id === id));
