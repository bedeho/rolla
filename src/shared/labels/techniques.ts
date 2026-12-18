// Built-in technique labels. Each one is applied automatically when its name
// or an alias appears in an instructional's title, video titles or chapter
// titles, or when it is one of the techniques talked about most in its
// transcripts.
//
// Matching takes the longest name first, so "inside heel hook" is not also
// read as "heel hook" and "half guard passing" not as "half guard". Use
// `implies` to keep the broader label in those cases.

export type TechniqueCategory =
  | 'guard' | 'passing' | 'sweep' | 'position' | 'back' | 'choke' | 'joint-lock'
  | 'leg-lock' | 'escape' | 'takedown' | 'concept'

export const TECHNIQUE_CATEGORIES: Array<{ id: TechniqueCategory; name: string }> = [
  { id: 'guard', name: 'Guards' },
  { id: 'passing', name: 'Guard passing' },
  { id: 'sweep', name: 'Sweeps' },
  { id: 'position', name: 'Positions & pins' },
  { id: 'back', name: 'Back' },
  { id: 'choke', name: 'Chokes' },
  { id: 'joint-lock', name: 'Arm & shoulder locks' },
  { id: 'leg-lock', name: 'Leg locks' },
  { id: 'escape', name: 'Escapes & defence' },
  { id: 'takedown', name: 'Takedowns & standing' },
  { id: 'concept', name: 'Style & concepts' },
]

export interface BuiltinTechnique {
  id: string
  name: string
  category: TechniqueCategory
  description: string
  aliases?: string[]
  /** Broader labels that also apply wherever this one does. */
  implies?: string[]
  /** Names matched in titles but not in transcripts, where they mean something else ("the back"). */
  titleAliases?: string[]
  /** Too common in speech to be read from transcripts: match titles only. */
  titlesOnly?: boolean
}

export const TECHNIQUES: BuiltinTechnique[] = [
  // Guards
  { id: 'closed-guard', name: 'Closed guard', category: 'guard', aliases: ['full guard', 'closed guards'], description: 'Legs locked around the opponent\'s waist. The classic guard for sweeps, armbars, triangles and kimuras.' },
  { id: 'open-guard', name: 'Open guard', category: 'guard', aliases: ['open guards'], description: 'Any guard with the feet uncrossed, controlling the opponent with hooks, grips and frames.', titlesOnly: true },
  { id: 'half-guard', name: 'Half guard', category: 'guard', aliases: ['half guards', 'halfguard'], description: 'Bottom player traps one of the opponent\'s legs between theirs. A base for sweeps, back takes and leg attacks.' },
  { id: 'deep-half-guard', name: 'Deep half guard', category: 'guard', aliases: ['deep half', 'deep half guard'], implies: ['half-guard'], description: 'Half guard from underneath the opponent, hugging their leg. Known for sweeps that tip them over.' },
  { id: 'knee-shield', name: 'Knee shield half guard', category: 'guard', aliases: ['knee shield', 'z guard', 'z guard half'], implies: ['half-guard'], description: 'Half guard with the top knee across the opponent\'s body as a frame, also called the Z guard.' },
  { id: 'lockdown', name: 'Lockdown', category: 'guard', aliases: ['lock down half guard', 'lockdown half guard'], implies: ['half-guard'], description: 'A 10th Planet half guard that figure-fours the opponent\'s leg to stretch it out and set up the electric chair and old school sweeps.' },
  { id: 'coyote-half-guard', name: 'Coyote half guard', category: 'guard', aliases: ['coyote half', 'coyote guard'], implies: ['half-guard'], description: 'Lucas Leite\'s half guard, fighting for the underhook with the head and knee to come up or sweep.' },
  { id: 'butterfly-guard', name: 'Butterfly guard', category: 'guard', aliases: ['butterfly', 'butterfly hooks'], description: 'Seated guard with both feet hooked inside the opponent\'s thighs, used to elevate and sweep.' },
  { id: 'x-guard', name: 'X guard', category: 'guard', aliases: ['x guards'], description: 'Bottom player under the opponent with crossed legs on one of their legs, off-balancing them for sweeps.' },
  { id: 'single-leg-x', name: 'Single leg X', category: 'guard', aliases: ['single leg x guard', 'single x', 'slx', 'ashi garami guard'], description: 'Entanglement under one leg, also called ashi garami. Leads to sweeps, standing and straight foot locks.' },
  { id: 'de-la-riva', name: 'De La Riva guard', category: 'guard', aliases: ['de la riva', 'dlr', 'dlr guard'], description: 'A hook wrapped around the outside of the opponent\'s leg. Leads to sweeps, back takes and the berimbolo.' },
  { id: 'reverse-de-la-riva', name: 'Reverse De La Riva', category: 'guard', aliases: ['reverse de la riva guard', 'rdlr', 'rdlr guard', 'reverse dlr'], description: 'A hook on the inside of the opponent\'s leg, used against knee-cut and pressure passers, and for kiss of the dragon.' },
  { id: 'spider-guard', name: 'Spider guard', category: 'guard', aliases: ['spider'], description: 'Gi guard with sleeve grips and feet on the biceps, controlling distance with the legs.' },
  { id: 'lasso-guard', name: 'Lasso guard', category: 'guard', aliases: ['lasso'], description: 'Gi guard wrapping a leg around the opponent\'s arm while gripping the sleeve, hard to break and good for sweeps.' },
  { id: 'collar-sleeve', name: 'Collar sleeve guard', category: 'guard', aliases: ['collar sleeve', 'collar and sleeve', 'collar and sleeve guard'], description: 'Gi guard holding a collar and a sleeve, often with a foot on the biceps or hip. A base for sweeps and triangles.' },
  { id: 'lapel-guard', name: 'Lapel guards', category: 'guard', aliases: ['lapel guard'], titleAliases: ['lapel'], description: 'Gi guards that wrap the opponent\'s own lapel around their limbs for control.' },
  { id: 'worm-guard', name: 'Worm guard', category: 'guard', aliases: ['worm'], implies: ['lapel-guard'], description: 'Keenan Cornelius\'s lapel guard, feeding the lapel around the leg to control and sweep.' },
  { id: 'squid-guard', name: 'Squid guard', category: 'guard', implies: ['lapel-guard'], description: 'A lapel guard threading the opponent\'s lapel under their leg to control their sleeve and posture.' },
  { id: 'rubber-guard', name: 'Rubber guard', category: 'guard', aliases: ['mission control', 'rubberguard'], description: 'Eddie Bravo\'s high closed guard, holding the shin over the opponent\'s back to break posture for omoplatas and triangles.' },
  { id: 'k-guard', name: 'K guard', category: 'guard', aliases: ['k guards'], description: 'An inverted half-entanglement used to enter the matrix back take and leg locks.' },
  { id: 'shin-to-shin', name: 'Shin to shin', category: 'guard', aliases: ['shin on shin', 'shin to shin guard'], description: 'Seated guard with a shin against the opponent\'s shin, a common entry to single leg X and standing sweeps.' },
  { id: 'octopus-guard', name: 'Octopus guard', category: 'guard', aliases: ['octopus'], description: 'Half guard reaching over the opponent\'s back from the side, for back takes and sweeps.' },
  { id: 'waiter-guard', name: 'Waiter guard', category: 'guard', aliases: ['waiter'], description: 'Bottom player under the opponent lifting one of their legs like a tray, for sweeps and leg entries.' },
  { id: 'seated-guard', name: 'Seated guard', category: 'guard', aliases: ['sitting guard', 'sit up guard', 'situp guard'], description: 'Sitting up and facing the opponent, ready to wrestle up, hook or enter leg entanglements.' },
  { id: 'supine-guard', name: 'Supine guard', category: 'guard', aliases: ['supine'], description: 'Open guard played flat on the back, with the feet and hooks facing the opponent.', titlesOnly: true },
  { id: 'inverted-guard', name: 'Inverted guard', category: 'guard', aliases: ['inversion', 'inversions', 'inverting'], description: 'Upside-down guard on the shoulders, used for retention, berimbolos and leg entanglements.' },
  { id: 'tornado-guard', name: 'Tornado guard', category: 'guard', aliases: ['tornado sweep'], description: 'Roberto "Cyborg" Abreu\'s inverted guard and sweep.' },
  { id: 'williams-guard', name: 'Williams guard', category: 'guard', aliases: ['shoulder clamp'], description: 'High closed guard clamping the opponent\'s arm with a shin, from Shawn Williams.' },
  { id: 'overhook-guard', name: 'Overhook guard', category: 'guard', aliases: ['climbing guard'], description: 'Closed guard with an overhook, for triangles, omoplatas and armbars.' },
  { id: 'guard-retention', name: 'Guard retention', category: 'guard', aliases: ['guard recovery', 'guard retention system'], description: 'Keeping the guard against passes with frames, hip movement and leg pummeling.' },
  { id: 'guard-pull', name: 'Guard pulling', category: 'guard', aliases: ['guard pull', 'pulling guard', 'pull guard'], description: 'Sitting or jumping to guard from standing, instead of taking the opponent down.', titlesOnly: true },

  // Guard passing
  { id: 'guard-passing', name: 'Guard passing', category: 'passing', aliases: ['guard pass', 'guard passes', 'passing', 'passing the guard', 'pass the guard', 'passing system'], description: 'Getting past the legs to a pin from the top.', titlesOnly: true },
  { id: 'knee-cut', name: 'Knee cut', category: 'passing', aliases: ['knee cut pass', 'knee slice', 'knee slice pass', 'knee slide', 'knee slide pass', 'knee cut passing'], implies: ['guard-passing'], description: 'Sliding the knee across the opponent\'s thigh to pass, often against half and open guards.' },
  { id: 'toreando', name: 'Toreando', category: 'passing', aliases: ['torreando', 'toreando pass', 'toreando passing', 'bullfighter', 'bullfighter pass'], implies: ['guard-passing'], description: 'Bullfighter pass: control the legs, push them aside and run around to side control.' },
  { id: 'leg-drag', name: 'Leg drag', category: 'passing', aliases: ['leg drag pass'], implies: ['guard-passing'], description: 'Pulling the opponent\'s leg across their body to pass to the side or take the back.' },
  { id: 'over-under-pass', name: 'Over-under pass', category: 'passing', aliases: ['over under pass', 'over under passing', 'over under passes'], implies: ['guard-passing'], description: 'Pressure pass with one arm over a leg and one under the other, stacking the hips.' },
  { id: 'double-under-pass', name: 'Double under pass', category: 'passing', aliases: ['double under', 'double unders', 'double under passing'], implies: ['guard-passing'], description: 'Scooping both legs and stacking the opponent to pass.' },
  { id: 'stack-pass', name: 'Stack pass', category: 'passing', aliases: ['stack passing', 'stacking'], implies: ['guard-passing'], description: 'Folding the opponent onto their shoulders to pass under their legs.' },
  { id: 'body-lock-pass', name: 'Body lock pass', category: 'passing', aliases: ['bodylock pass', 'body lock passing', 'body lock passes'], implies: ['guard-passing'], description: 'Locking the hands around the waist to pin the hips and pass, especially against butterfly and half guard.' },
  { id: 'smash-pass', name: 'Smash pass', category: 'passing', aliases: ['smash passing', 'leg smash'], implies: ['guard-passing'], description: 'Folding the legs to one side and driving weight through them.' },
  { id: 'long-step', name: 'Long step', category: 'passing', aliases: ['long step pass'], implies: ['guard-passing'], description: 'Stepping the leg far back to free it from half guard and land in side control.' },
  { id: 'x-pass', name: 'X pass', category: 'passing', implies: ['guard-passing'], description: 'Fast angle pass stepping past the legs against open guard.' },
  { id: 'leg-weave', name: 'Leg weave', category: 'passing', aliases: ['leg weave pass'], implies: ['guard-passing'], description: 'Weaving an arm through the legs to pin them while passing.' },
  { id: 'headquarters', name: 'Headquarters', category: 'passing', aliases: ['headquarters position', 'hq position'], implies: ['guard-passing'], description: 'Top player with a knee between the legs and a foot outside, a hub for many passes.' },
  { id: 'pressure-passing', name: 'Pressure passing', category: 'passing', aliases: ['pressure pass', 'pressure passes'], implies: ['guard-passing'], description: 'Passing by staying heavy and close, taking away space to move.' },
  { id: 'standing-passing', name: 'Standing passing', category: 'passing', aliases: ['standing pass', 'standing passes', 'passing open guard'], implies: ['guard-passing'], description: 'Passing from the feet against open and seated guards.' },
  { id: 'half-guard-passing', name: 'Half guard passing', category: 'passing', aliases: ['passing half guard', 'half guard pass', 'half guard passes'], implies: ['guard-passing', 'half-guard'], description: 'Flattening the opponent and freeing the trapped leg to pass half guard.' },
  { id: 'backstep', name: 'Backstep', category: 'passing', aliases: ['back step', 'backstep pass'], implies: ['guard-passing'], description: 'Turning the hips away to pass or to escape leg entanglements.' },
  { id: 'folding-pass', name: 'Folding pass', category: 'passing', implies: ['guard-passing'], description: 'Collapsing the opponent\'s legs into their chest to pass.' },
  { id: 'butterfly-guard-passing', name: 'Butterfly guard passing', category: 'passing', aliases: ['passing butterfly guard', 'butterfly guard pass'], implies: ['guard-passing', 'butterfly-guard'], description: 'Shutting down butterfly hooks to pass.' },

  // Sweeps
  { id: 'sweeps', name: 'Sweeps', category: 'sweep', aliases: ['sweep', 'sweeping', 'reversals', 'reversal'], description: 'Reversing position from guard to end up on top.', titlesOnly: true },
  { id: 'scissor-sweep', name: 'Scissor sweep', category: 'sweep', implies: ['sweeps', 'closed-guard'], description: 'A classic closed guard sweep chopping the legs like scissors.' },
  { id: 'hip-bump-sweep', name: 'Hip bump sweep', category: 'sweep', aliases: ['hip bump', 'bump sweep'], implies: ['sweeps', 'closed-guard'], description: 'Sitting up from closed guard and bumping the hips into the opponent to roll them.' },
  { id: 'flower-sweep', name: 'Flower sweep', category: 'sweep', aliases: ['pendulum sweep', 'pendulum'], implies: ['sweeps', 'closed-guard'], description: 'Swinging the leg like a pendulum from closed guard to sweep, often combined with the armbar.' },
  { id: 'butterfly-sweep', name: 'Butterfly sweep', category: 'sweep', aliases: ['hook sweep', 'butterfly sweeps', 'butterfly hook sweep'], implies: ['sweeps', 'butterfly-guard'], description: 'Elevating the opponent with a butterfly hook while falling to the side.' },
  { id: 'tripod-sweep', name: 'Tripod sweep', category: 'sweep', implies: ['sweeps'], description: 'Open guard sweep pushing the hip and pulling the ankle like a tripod.' },
  { id: 'sickle-sweep', name: 'Sickle sweep', category: 'sweep', implies: ['sweeps'], description: 'Chopping the opponent\'s heel from open guard, often paired with the tripod sweep.' },
  { id: 'lumberjack-sweep', name: 'Lumberjack sweep', category: 'sweep', implies: ['sweeps'], description: 'Taking both ankles as the opponent stands in guard and coming up on top.' },
  { id: 'old-school-sweep', name: 'Old school sweep', category: 'sweep', implies: ['sweeps', 'half-guard'], description: 'Half guard sweep grabbing the ankle and driving into the opponent.' },
  { id: 'electric-chair', name: 'Electric chair', category: 'sweep', aliases: ['electric chair sweep'], implies: ['sweeps', 'lockdown'], description: '10th Planet sweep and submission from lockdown, splitting the opponent\'s legs.' },
  { id: 'elevator-sweep', name: 'Elevator sweep', category: 'sweep', implies: ['sweeps'], description: 'Lifting the opponent with a hook inside the thigh to sweep.' },
  { id: 'balloon-sweep', name: 'Balloon sweep', category: 'sweep', implies: ['sweeps'], description: 'Launching the opponent over the head with both feet on the hips.' },
  { id: 'waiter-sweep', name: 'Waiter sweep', category: 'sweep', implies: ['sweeps', 'waiter-guard'], description: 'Lifting the opponent\'s leg from underneath to tip them over.' },
  { id: 'wrestle-up', name: 'Wrestle up', category: 'sweep', aliases: ['wrestle ups', 'wrestling up'], description: 'Coming up from guard to a takedown position instead of sweeping from the floor.', titlesOnly: true },

  // Positions and pins
  { id: 'mount', name: 'Mount', category: 'position', aliases: ['full mount', 'mounted', 'mount attacks'], description: 'Sitting astride the opponent\'s chest: the dominant pin for chokes and armbars.', titlesOnly: true },
  { id: 's-mount', name: 'S mount', category: 'position', aliases: ['s mount armbar'], implies: ['mount'], description: 'Mount variation with one leg folded under, used to isolate the arm for armbars.' },
  { id: 'technical-mount', name: 'Technical mount', category: 'position', implies: ['mount'], description: 'Mount on the side, between mount and back control.' },
  { id: 'high-mount', name: 'High mount', category: 'position', implies: ['mount'], description: 'Mount high on the chest, knees under the armpits.' },
  { id: 'side-control', name: 'Side control', category: 'position', aliases: ['side mount', 'cross side', 'cross body', 'side control attacks'], description: 'Chest-to-chest pin across the opponent\'s body.' },
  { id: 'north-south', name: 'North south', category: 'position', aliases: ['north south position'], description: 'Chest-to-chest pin head to head, opposite the opponent\'s body.' },
  { id: 'knee-on-belly', name: 'Knee on belly', category: 'position', aliases: ['knee on stomach', 'knee mount', 'knee on chest'], description: 'Knee driven into the opponent\'s torso, a mobile pin between positions.' },
  { id: 'kesa-gatame', name: 'Kesa gatame', category: 'position', aliases: ['scarf hold', 'kesa', 'reverse kesa', 'reverse kesa gatame'], description: 'Judo scarf hold, sitting beside the opponent with their arm and head trapped.' },
  { id: 'pins', name: 'Pins', category: 'position', aliases: ['pin', 'pinning', 'top pin', 'top pins', 'top position', 'top game', 'pinning system'], description: 'Holding the opponent down from top positions to set up submissions.', titlesOnly: true },
  { id: 'turtle', name: 'Turtle', category: 'position', aliases: ['turtle position', 'attacking the turtle', 'turtle attacks'], description: 'On knees and elbows, defending the back, often in scrambles.' },
  { id: 'front-headlock', name: 'Front headlock', category: 'position', aliases: ['front head lock', 'front headlock position', 'front headlocks'], description: 'Controlling the head and arm from the front, for guillotines, d\'arces, anacondas and go-behinds.' },
  { id: 'crucifix', name: 'Crucifix', category: 'position', aliases: ['crucifix position'], description: 'Trapping both arms, one with the legs, from the side or back, for chokes and armlocks.' },
  { id: 'dogfight', name: 'Dogfight', category: 'position', aliases: ['dog fight', 'dogfight position'], description: 'Both players on their knees in half guard with underhooks, battling to come up or sweep.' },

  // Back
  { id: 'back-control', name: 'Back control', category: 'back', aliases: ['back mount', 'rear mount', 'back position'], titleAliases: ['the back'], description: 'Behind the opponent with hooks or a body triangle: the most dominant position for chokes.' },
  { id: 'back-takes', name: 'Back takes', category: 'back', aliases: ['back take', 'taking the back', 'take the back', 'back taking'], implies: ['back-control'], description: 'Getting to the opponent\'s back from guard, top, turtle or scrambles.' },
  { id: 'back-attacks', name: 'Back attacks', category: 'back', aliases: ['back attack', 'attacking the back', 'back attack system'], implies: ['back-control'], description: 'Finishing from back control, mostly with strangles.' },
  { id: 'body-triangle', name: 'Body triangle', category: 'back', aliases: ['bodytriangle'], implies: ['back-control'], description: 'Locking the legs in a triangle around the opponent\'s torso to hold the back.' },
  { id: 'seatbelt', name: 'Seatbelt', category: 'back', aliases: ['seat belt', 'seatbelt grip'], implies: ['back-control'], description: 'Over-under grip across the chest from behind, the core of back control.', titlesOnly: true },
  { id: 'berimbolo', name: 'Berimbolo', category: 'back', aliases: ['bolo', 'berimbolos'], implies: ['back-takes'], description: 'Inverting from De La Riva to spin under the opponent and take the back.' },
  { id: 'kiss-of-the-dragon', name: 'Kiss of the dragon', category: 'back', implies: ['back-takes'], description: 'Inverting from reverse De La Riva between the opponent\'s legs to take the back.' },
  { id: 'crab-ride', name: 'Crab ride', category: 'back', aliases: ['crab'], implies: ['back-takes'], description: 'Hooks behind the opponent\'s knees from a seated position to ride them and take the back.' },
  { id: 'truck', name: 'Truck', category: 'back', aliases: ['the truck', 'truck position'], description: '10th Planet position, entangling a leg from the turtle, for the twister, calf slicer and back takes.' },
  { id: 'matrix', name: 'Matrix', category: 'back', aliases: ['matrix back take'], implies: ['back-takes'], description: 'Back take from K guard, spinning under the opponent\'s hips.' },
  { id: 'arm-drag', name: 'Arm drag', category: 'back', aliases: ['arm drags', 'armdrag'], description: 'Dragging the opponent\'s arm across to get to their side or back, standing or from guard.' },

  // Chokes
  { id: 'chokes', name: 'Chokes', category: 'choke', aliases: ['choke', 'strangles', 'strangle', 'strangulations', 'strangulation', 'choking'], description: 'Submissions that cut blood flow to the brain.', titlesOnly: true },
  { id: 'rear-naked-choke', name: 'Rear naked choke', category: 'choke', aliases: ['rear naked', 'rnc', 'mata leao', 'mata leão', 'hadaka jime'], implies: ['chokes', 'back-attacks'], description: 'Strangle from the back with the arm around the neck, the most common finish from back control.' },
  { id: 'triangle', name: 'Triangle choke', category: 'choke', aliases: ['triangle', 'triangles', 'sankaku jime', 'triangle chokes', 'mounted triangle'], implies: ['chokes'], description: 'Strangle with the legs, trapping the head and one arm in a figure four.' },
  { id: 'arm-triangle', name: 'Arm triangle', category: 'choke', aliases: ['arm triangle choke', 'head and arm choke', 'kata gatame', 'arm triangles'], implies: ['chokes'], description: 'Strangle with the arms around the opponent\'s head and arm, usually from top.' },
  { id: 'guillotine', name: 'Guillotine', category: 'choke', aliases: ['guillotine choke', 'guillotines', 'arm in guillotine', 'high elbow guillotine', 'marcelotine'], implies: ['chokes'], description: 'Front choke wrapping the neck under the armpit, from standing, guard or front headlock.' },
  { id: 'darce', name: 'D\'Arce choke', category: 'choke', aliases: ['darce', 'd arce', 'darce choke', 'brabo choke', 'brabo'], implies: ['chokes'], description: 'Arm-in choke threading the arm under the neck and arm, from front headlock or side positions.' },
  { id: 'anaconda', name: 'Anaconda choke', category: 'choke', aliases: ['anaconda', 'anacondas'], implies: ['chokes'], description: 'Arm-in choke from front headlock, rolling the opponent to finish.' },
  { id: 'ezekiel', name: 'Ezekiel choke', category: 'choke', aliases: ['ezekiel', 'ezequiel', 'sode guruma jime'], implies: ['chokes'], description: 'Choke using one\'s own sleeve, possible from mount, guard and the back.' },
  { id: 'cross-collar-choke', name: 'Cross collar choke', category: 'choke', aliases: ['cross choke', 'cross collar', 'juji jime'], implies: ['chokes', 'collar-chokes'], description: 'Gi choke with both hands deep in the collar, a staple from mount and guard.' },
  { id: 'collar-chokes', name: 'Collar chokes', category: 'choke', aliases: ['collar choke', 'lapel choke', 'lapel chokes', 'gi chokes', 'gi choke'], implies: ['chokes'], description: 'Strangles using the gi collar or lapel.' },
  { id: 'bow-and-arrow', name: 'Bow and arrow choke', category: 'choke', aliases: ['bow and arrow'], implies: ['chokes', 'collar-chokes', 'back-attacks'], description: 'Gi choke from the back, pulling the collar and the leg apart like a bow.' },
  { id: 'loop-choke', name: 'Loop choke', category: 'choke', aliases: ['loop chokes'], implies: ['chokes', 'collar-chokes'], description: 'Gi choke looping the collar around the neck, often as the opponent shoots or turtles.' },
  { id: 'baseball-bat-choke', name: 'Baseball bat choke', category: 'choke', aliases: ['baseball choke', 'baseball bat'], implies: ['chokes', 'collar-chokes'], description: 'Gi choke with a baseball-bat grip on the collar, often from knee on belly.' },
  { id: 'clock-choke', name: 'Clock choke', category: 'choke', implies: ['chokes', 'collar-chokes'], description: 'Gi choke on the turtle, walking around the opponent like a clock hand.' },
  { id: 'north-south-choke', name: 'North south choke', category: 'choke', implies: ['chokes', 'north-south'], description: 'Arm choke from north south, squeezing the neck with the arm and shoulder.' },
  { id: 'paper-cutter', name: 'Paper cutter choke', category: 'choke', aliases: ['paper cutter', 'paper cutter choke'], implies: ['chokes', 'collar-chokes'], description: 'Gi choke from side control, cutting the forearm across the throat.' },
  { id: 'peruvian-necktie', name: 'Peruvian necktie', category: 'choke', implies: ['chokes'], description: 'Front headlock choke wrapping the arm and throwing the legs over the back.' },
  { id: 'japanese-necktie', name: 'Japanese necktie', category: 'choke', implies: ['chokes'], description: 'Front headlock choke lying across the opponent\'s back.' },
  { id: 'von-flue', name: 'Von Flue choke', category: 'choke', aliases: ['von flue'], implies: ['chokes'], description: 'Counter to the guillotine, driving the shoulder into the neck from side control.' },
  { id: 'gogoplata', name: 'Gogoplata', category: 'choke', aliases: ['gogo plata', 'gogo'], implies: ['chokes'], description: 'Choke with the shin across the throat, often from rubber guard.' },
  { id: 'buggy-choke', name: 'Buggy choke', category: 'choke', aliases: ['buggy'], implies: ['chokes'], description: 'Choke from the bottom of side control, locking a triangle around the opponent\'s head and arm.' },
  { id: 'neck-cranks', name: 'Neck cranks', category: 'choke', aliases: ['neck crank', 'can opener', 'cranks', 'twister'], description: 'Spinal locks that crank the neck, such as the can opener and the twister. Illegal in many rule sets.' },

  // Arm and shoulder locks
  { id: 'armbar', name: 'Armbar', category: 'joint-lock', aliases: ['arm bar', 'armbars', 'arm bars', 'juji gatame', 'armlock', 'arm lock', 'armlocks', 'arm locks', 'straight armlock', 'straight armbar'], description: 'Hyperextending the elbow across the hips: from guard, mount, the back and more.' },
  { id: 'kimura', name: 'Kimura', category: 'joint-lock', aliases: ['kimuras', 'double wrist lock', 'ude garami'], description: 'Shoulder lock with a figure-four grip behind the back, also a powerful control and sweep grip.' },
  { id: 'kimura-trap', name: 'Kimura trap', category: 'joint-lock', aliases: ['kimura trap system'], implies: ['kimura'], description: 'Using the kimura grip as a control system for sweeps, back takes and finishes.' },
  { id: 'americana', name: 'Americana', category: 'joint-lock', aliases: ['keylock', 'key lock', 'paintbrush'], description: 'Shoulder lock bending the arm toward the head, usually from mount or side control.' },
  { id: 'omoplata', name: 'Omoplata', category: 'joint-lock', aliases: ['omoplatas', 'omo plata'], description: 'Shoulder lock with the legs from guard, also used as a sweep.' },
  { id: 'tarikoplata', name: 'Tarikoplata', category: 'joint-lock', implies: ['kimura'], description: 'Shoulder lock combining the kimura grip with the omoplata position.' },
  { id: 'baratoplata', name: 'Baratoplata', category: 'joint-lock', description: 'Shoulder lock from the omoplata or crucifix family, bending the arm behind the back.' },
  { id: 'choi-bar', name: 'Choi bar', category: 'joint-lock', aliases: ['choi bars', 'choibar'], implies: ['armbar'], description: 'Armlock from open guard, stretching the arm across the hips from the side; popularised by Yongwon Choi.' },
  { id: 'wrist-lock', name: 'Wrist locks', category: 'joint-lock', aliases: ['wrist lock', 'wristlock', 'wristlocks'], description: 'Bending the wrist to force a tap, quick and often overlooked.' },
  { id: 'bicep-slicer', name: 'Bicep slicer', category: 'joint-lock', aliases: ['biceps slicer', 'bicep crush', 'biceps crush'], description: 'Compression lock crushing the biceps against a forearm or shin.' },
  { id: 'flying-submissions', name: 'Flying submissions', category: 'joint-lock', aliases: ['flying armbar', 'flying triangle', 'flying armbars', 'flying triangles', 'flying submission'], description: 'Jumping straight from standing into an armbar, triangle or other submission.' },
  { id: 'submission-chains', name: 'Submission chains', category: 'joint-lock', aliases: ['submission chain', 'submission system'], description: 'Linking one submission into the next as the opponent defends.', titlesOnly: true },

  // Leg locks
  { id: 'leg-locks', name: 'Leg locks', category: 'leg-lock', aliases: ['leg lock', 'leglock', 'leglocks', 'leg locking', 'lower body submissions', 'footlocks and heel hooks'], description: 'Submissions on the ankles, knees and calves.', titlesOnly: true },
  { id: 'heel-hook', name: 'Heel hook', category: 'leg-lock', aliases: ['heel hooks', 'heelhook', 'heelhooks', 'heel hooking'], implies: ['leg-locks'], description: 'Rotating the heel to twist the knee: the most powerful and dangerous leg lock.' },
  { id: 'inside-heel-hook', name: 'Inside heel hook', category: 'leg-lock', aliases: ['inside heel hooks', 'inside heelhook'], implies: ['heel-hook', 'leg-locks'], description: 'Heel hook rotating the heel outward, usually from the saddle or inside sankaku.' },
  { id: 'outside-heel-hook', name: 'Outside heel hook', category: 'leg-lock', aliases: ['outside heel hooks', 'outside heelhook'], implies: ['heel-hook', 'leg-locks'], description: 'Heel hook rotating the heel inward, usually from outside ashi garami.' },
  { id: 'straight-ankle-lock', name: 'Straight ankle lock', category: 'leg-lock', aliases: ['ankle lock', 'ankle locks', 'straight foot lock', 'straight footlock', 'foot lock', 'footlock', 'foot locks', 'footlocks', 'achilles lock', 'straight ankle locks'], implies: ['leg-locks'], description: 'Hyperextending the ankle, often from ashi garami. Legal at most belt levels.' },
  { id: 'toe-hold', name: 'Toe hold', category: 'leg-lock', aliases: ['toehold', 'toe holds', 'toeholds'], implies: ['leg-locks'], description: 'Figure-four grip on the foot to twist the ankle.' },
  { id: 'kneebar', name: 'Kneebar', category: 'leg-lock', aliases: ['knee bar', 'kneebars', 'knee bars'], implies: ['leg-locks'], description: 'Armbar on the leg, hyperextending the knee.' },
  { id: 'calf-slicer', name: 'Calf slicer', category: 'leg-lock', aliases: ['calf slice', 'calf crush', 'calf slicers'], implies: ['leg-locks'], description: 'Compression lock crushing the calf over a shin, often from the truck or back.' },
  { id: 'estima-lock', name: 'Estima lock', category: 'leg-lock', aliases: ['estima'], implies: ['leg-locks'], description: 'Footlock from standing or top as the opponent puts a foot on the hip.' },
  { id: 'aoki-lock', name: 'Aoki lock', category: 'leg-lock', implies: ['leg-locks'], description: 'Ankle lock variation named after Shinya Aoki.' },
  { id: 'ashi-garami', name: 'Ashi garami', category: 'leg-lock', aliases: ['straight ashi', 'straight ashi garami', 'standard ashi garami'], implies: ['leg-entanglements'], description: 'Basic leg entanglement with the legs around one of the opponent\'s, used for straight ankle locks.' },
  { id: 'outside-ashi', name: 'Outside ashi', category: 'leg-lock', aliases: ['outside ashi garami'], implies: ['leg-entanglements'], description: 'Leg entanglement with the outside leg across the opponent\'s hip, used for outside heel hooks.' },
  { id: 'saddle', name: 'Saddle', category: 'leg-lock', aliases: ['honey hole', 'inside sankaku', '411', '4 11', 'four eleven', 'the saddle', 'inner heel hook position'], implies: ['leg-entanglements'], description: 'Leg entanglement with the legs triangled between the opponent\'s legs: the strongest inside heel hook position.' },
  { id: 'fifty-fifty', name: '50/50', category: 'leg-lock', aliases: ['50 50', 'fifty fifty', '50 50 guard', 'fifty fifty guard'], implies: ['leg-entanglements'], description: 'Symmetrical leg entanglement where both players have the same attacks.' },
  { id: 'backside-fifty-fifty', name: 'Backside 50/50', category: 'leg-lock', aliases: ['backside 50 50', 'back side 50 50', 'backside fifty fifty'], implies: ['leg-entanglements'], description: '50/50 with the attacker behind the opponent\'s leg, strong for heel hooks.' },
  { id: 'cross-ashi', name: 'Cross ashi', category: 'leg-lock', aliases: ['cross ashi garami', 'x ashi', 'x ashi garami'], implies: ['leg-entanglements'], description: 'Leg entanglement with crossed feet on the outside of the hip, Danaher\'s variation of the saddle.' },
  { id: 'imanari-roll', name: 'Imanari roll', category: 'leg-lock', aliases: ['imanari rolls'], implies: ['leg-locks'], description: 'Rolling entry to leg entanglements from standing, made famous by Masakazu Imanari.' },
  { id: 'leg-entanglements', name: 'Leg entanglements', category: 'leg-lock', aliases: ['leg entanglement', 'entanglements', 'entanglement'], implies: ['leg-locks'], description: 'Positions controlling the legs to attack them with leg locks.', titlesOnly: true },
  { id: 'banana-split', name: 'Banana split', category: 'leg-lock', aliases: ['crotch ripper', 'banana splits'], description: 'Splitting the legs apart from the truck or turtle; 10th Planet.' },

  // Escapes and defence
  { id: 'escapes', name: 'Escapes', category: 'escape', aliases: ['escape', 'escaping', 'escape system', 'escapology'], description: 'Getting out of bad positions and submissions.', titlesOnly: true },
  { id: 'mount-escapes', name: 'Mount escapes', category: 'escape', aliases: ['mount escape', 'escaping mount', 'escape mount', 'escaping the mount'], implies: ['escapes', 'mount'], description: 'Escaping from under mount, with the bridge and the elbow-knee escape.' },
  { id: 'side-control-escapes', name: 'Side control escapes', category: 'escape', aliases: ['side control escape', 'escaping side control', 'escape side control'], implies: ['escapes', 'side-control'], description: 'Escaping from under side control with frames and hip movement.' },
  { id: 'back-escapes', name: 'Back escapes', category: 'escape', aliases: ['back escape', 'escaping the back', 'escape the back', 'back defense', 'back defence'], implies: ['escapes', 'back-control'], description: 'Defending the choke and escaping from back control.' },
  { id: 'leg-lock-defense', name: 'Leg lock defence', category: 'escape', aliases: ['leg lock defense', 'leglock defense', 'leg lock defence', 'leg lock escapes', 'leg lock escape', 'heel hook defense', 'heel hook defence', 'heel hook escapes'], implies: ['escapes', 'leg-locks'], description: 'Escaping leg entanglements and heel hooks before the finish.' },
  { id: 'submission-defense', name: 'Submission defence', category: 'escape', aliases: ['submission defense', 'submission defence', 'submission escapes', 'submission escape', 'choke defense', 'choke defence', 'armbar escapes', 'armbar defense', 'triangle escapes', 'triangle defense'], implies: ['escapes'], description: 'Recognising and escaping submissions before they are locked in.' },
  { id: 'turtle-escapes', name: 'Turtle escapes', category: 'escape', aliases: ['turtle escape', 'escaping turtle', 'escaping the turtle'], implies: ['escapes', 'turtle'], description: 'Getting out of the turtle to guard or a takedown.' },
  { id: 'shrimping', name: 'Shrimping', category: 'escape', aliases: ['shrimp', 'hip escape', 'hip escapes'], description: 'Hip escape: the basic movement to make space on the bottom.', titlesOnly: true },
  { id: 'bridge-and-roll', name: 'Bridge and roll', category: 'escape', aliases: ['upa', 'trap and roll', 'bridge escape'], implies: ['mount-escapes'], description: 'Trapping an arm and leg and bridging to roll the opponent out of mount.' },
  { id: 'frames', name: 'Frames', category: 'escape', aliases: ['framing', 'frame'], description: 'Bony structures with the arms and legs that create and keep space.', titlesOnly: true },
  { id: 'granby-roll', name: 'Granby roll', category: 'escape', aliases: ['granby', 'granby rolls'], description: 'Shoulder roll from wrestling to recover guard or escape the turtle.' },
  { id: 'technical-standup', name: 'Technical standup', category: 'escape', aliases: ['technical stand up', 'technical standup', 'stand up in base'], description: 'Standing up safely from the ground while keeping a frame and base.' },

  // Takedowns and standing
  { id: 'takedowns', name: 'Takedowns', category: 'takedown', aliases: ['takedown', 'take downs', 'take down', 'standup', 'stand up game', 'trips'], description: 'Bringing the opponent to the ground from standing.', titlesOnly: true },
  { id: 'wrestling', name: 'Wrestling', category: 'takedown', aliases: ['wrestling for bjj', 'wrestling for jiu jitsu', 'freestyle wrestling', 'folkstyle'], implies: ['takedowns'], description: 'Wrestling takedowns, ties and scrambles adapted for grappling.', titlesOnly: true },
  { id: 'judo', name: 'Judo', category: 'takedown', aliases: ['judo for bjj', 'judo for jiu jitsu', 'judo throws', 'nage waza'], implies: ['takedowns'], description: 'Judo throws, trips and grip fighting adapted for jiu-jitsu.', titlesOnly: true },
  { id: 'double-leg', name: 'Double leg', category: 'takedown', aliases: ['double leg takedown', 'double legs', 'blast double', 'morote gari'], implies: ['takedowns'], description: 'Shooting in on both legs to drive the opponent down.' },
  { id: 'single-leg', name: 'Single leg', category: 'takedown', aliases: ['single leg takedown', 'single legs', 'single leg finishes'], implies: ['takedowns'], description: 'Attacking one leg and finishing with trips, runs or lifts.' },
  { id: 'high-crotch', name: 'High crotch', category: 'takedown', aliases: ['high crotch takedown'], implies: ['takedowns'], description: 'Shot to a high single with the head outside.' },
  { id: 'ankle-pick', name: 'Ankle pick', category: 'takedown', aliases: ['ankle picks'], implies: ['takedowns'], description: 'Snapping the head down and picking the ankle the opponent steps onto.' },
  { id: 'snap-down', name: 'Snap down', category: 'takedown', aliases: ['snapdown', 'snap downs', 'snapdowns'], implies: ['takedowns', 'front-headlock'], description: 'Pulling the head down to front headlock or the turtle.' },
  { id: 'duck-under', name: 'Duck under', category: 'takedown', aliases: ['duck unders', 'duckunder'], implies: ['takedowns'], description: 'Ducking under the arm to get behind the opponent.' },
  { id: 'body-lock-takedown', name: 'Body lock takedown', category: 'takedown', aliases: ['body lock takedowns', 'bodylock takedown', 'rear body lock', 'body lock trips'], implies: ['takedowns'], description: 'Locking the hands around the waist to trip or lift.' },
  { id: 'knee-tap', name: 'Knee tap', category: 'takedown', aliases: ['knee taps', 'knee pick', 'knee picks'], implies: ['takedowns'], description: 'Blocking the knee while driving the head to topple the opponent.' },
  { id: 'firemans-carry', name: 'Fireman\'s carry', category: 'takedown', aliases: ['firemans carry', 'fireman carry', 'kata guruma'], implies: ['takedowns'], description: 'Dropping under the opponent to carry them over the shoulders.' },
  { id: 'sprawl', name: 'Sprawl', category: 'takedown', aliases: ['sprawling', 'takedown defense', 'takedown defence', 'shot defense'], description: 'Defending shots by throwing the legs back and the hips down.', titlesOnly: true },
  { id: 'clinch', name: 'Clinch', category: 'takedown', aliases: ['clinching', 'clinch work'], description: 'Close-range standing control, the base of takedowns and self-defence against strikes.', titlesOnly: true },
  { id: 'collar-tie', name: 'Collar tie', category: 'takedown', aliases: ['collar ties', 'neck tie'], description: 'Hand behind the opponent\'s neck to steer them in the tie-up.', titlesOnly: true },
  { id: 'underhook', name: 'Underhooks', category: 'takedown', aliases: ['underhook', 'under hook', 'under hooks', 'double underhooks'], description: 'Arm under the opponent\'s armpit, key standing and on the ground.', titlesOnly: true },
  { id: 'overhook', name: 'Overhook', category: 'takedown', aliases: ['overhooks', 'whizzer', 'whizzers'], description: 'Arm over the opponent\'s arm, to defend underhooks and single legs.', titlesOnly: true },
  { id: 'russian-tie', name: 'Russian tie', category: 'takedown', aliases: ['russian ties', 'two on one', '2 on 1', 'arm tie'], description: 'Two hands on one arm, to set up shots and back takes.', titlesOnly: true },
  { id: 'uchi-mata', name: 'Uchi mata', category: 'takedown', aliases: ['uchimata', 'inner thigh throw'], implies: ['judo'], description: 'Judo inner-thigh throw, lifting the opponent\'s leg from between them.' },
  { id: 'osoto-gari', name: 'Osoto gari', category: 'takedown', aliases: ['o soto gari', 'osoto', 'major outer reap'], implies: ['judo'], description: 'Judo major outer reap, sweeping the leg from behind.' },
  { id: 'ouchi-gari', name: 'Ouchi gari', category: 'takedown', aliases: ['o uchi gari', 'ouchi', 'major inner reap'], implies: ['judo'], description: 'Judo major inner reap, hooking the inside of the leg.' },
  { id: 'kouchi-gari', name: 'Kouchi gari', category: 'takedown', aliases: ['ko uchi gari', 'kouchi', 'minor inner reap'], implies: ['judo'], description: 'Judo minor inner reap, sweeping the heel from inside.' },
  { id: 'seoi-nage', name: 'Seoi nage', category: 'takedown', aliases: ['seoi otoshi', 'shoulder throw', 'ippon seoi nage'], implies: ['judo'], description: 'Judo shoulder throw, turning in under the opponent.' },
  { id: 'tai-otoshi', name: 'Tai otoshi', category: 'takedown', aliases: ['body drop'], implies: ['judo'], description: 'Judo body drop, tripping over an outstretched leg.' },
  { id: 'harai-goshi', name: 'Harai goshi', category: 'takedown', aliases: ['sweeping hip throw'], implies: ['judo'], description: 'Judo sweeping hip throw.' },
  { id: 'tomoe-nage', name: 'Tomoe nage', category: 'takedown', aliases: ['circle throw'], implies: ['judo'], description: 'Judo sacrifice throw, a foot in the stomach throwing the opponent overhead.' },
  { id: 'sumi-gaeshi', name: 'Sumi gaeshi', category: 'takedown', aliases: ['sumi gaeshi', 'corner reversal'], implies: ['judo'], description: 'Judo sacrifice throw, hooking under the thigh from a bent-over opponent.' },
  { id: 'foot-sweeps', name: 'Foot sweeps', category: 'takedown', aliases: ['foot sweep', 'de ashi barai', 'deashi barai', 'okuri ashi barai'], implies: ['judo'], description: 'Judo foot sweeps timed as the opponent steps.' },
  { id: 'grip-fighting', name: 'Grip fighting', category: 'takedown', aliases: ['grip breaks', 'grip breaking', 'hand fighting', 'kumi kata'], titleAliases: ['gripping', 'grips'], description: 'Winning the battle of grips before throwing, passing or playing guard.' },

  // Style and concepts
  { id: 'gi', name: 'Gi', category: 'concept', aliases: ['kimono', 'in the gi'], description: 'Instruction for jiu-jitsu in the gi, using collar, sleeve and pant grips.', titlesOnly: true },
  { id: 'no-gi', name: 'No-gi', category: 'concept', aliases: ['no gi', 'nogi', 'submission grappling'], description: 'Instruction for no-gi grappling, without the gi grips.', titlesOnly: true },
  { id: 'fundamentals', name: 'Fundamentals', category: 'concept', aliases: ['fundamental', 'basics', 'beginner', 'beginners', 'foundations', 'foundation', 'white belt', 'white belts', 'essentials', 'core concepts'], description: 'Core techniques and principles for newer students.', titlesOnly: true },
  { id: 'self-defense', name: 'Self-defence', category: 'concept', aliases: ['self defense', 'self defence', 'combatives'], description: 'Jiu-jitsu for self-defence against strikes and real attacks.', titlesOnly: true },
  { id: 'mma', name: 'MMA', category: 'concept', aliases: ['mixed martial arts', 'vale tudo', 'jiu jitsu for mma', 'bjj for mma'], description: 'Grappling adapted for mixed martial arts, with strikes.', titlesOnly: true },
  { id: 'competition', name: 'Competition', category: 'concept', aliases: ['competitive', 'tournament', 'tournaments', 'game plan', 'gameplan', 'strategy', 'tactics'], description: 'Strategy, rules and game plans for competing.', titlesOnly: true },
  { id: 'drills', name: 'Drills', category: 'concept', aliases: ['drill', 'drilling', 'solo drills', 'solo drill', 'movement drills'], description: 'Solo and partner drills to build movement and timing.', titlesOnly: true },
  { id: 'mobility', name: 'Mobility', category: 'concept', aliases: ['flexibility', 'mobility drills'], description: 'Flexibility and mobility work for grappling, such as hip mobility for guard and passing.', titlesOnly: true },
  { id: 'scrambles', name: 'Scrambles', category: 'concept', aliases: ['scramble', 'scrambling'], description: 'Winning the transitional chaos when position is not settled.', titlesOnly: true },
  { id: 'concepts', name: 'Principles & concepts', category: 'concept', aliases: ['concepts', 'concept', 'principles', 'principle', 'theory', 'game theory', 'mechanics'], description: 'The underlying ideas that make techniques work.', titlesOnly: true },
  { id: 'catch-wrestling', name: 'Catch wrestling', category: 'concept', aliases: ['catch as catch can'], description: 'Submission wrestling with cranks, leg locks and pins.', titlesOnly: true },
  { id: 'sambo', name: 'Sambo', category: 'concept', aliases: ['combat sambo'], description: 'Russian grappling art known for throws and leg locks.', titlesOnly: true },
  { id: 'kuzushi', name: 'Kuzushi', category: 'concept', aliases: ['off balancing', 'off balance', 'unbalancing'], description: 'Breaking the opponent\'s balance before a throw or sweep.', titlesOnly: true },
  { id: 'inside-position', name: 'Inside position', category: 'concept', aliases: ['inside control'], description: 'Having your limbs inside the opponent\'s, the key to controlling distance.', titlesOnly: true },
  { id: 'pressure', name: 'Pressure', category: 'concept', aliases: ['top pressure', 'pressure game', 'heavy pressure'], description: 'Making your weight felt from top positions to tire and pin the opponent.', titlesOnly: true },
  { id: 'old-man-jiu-jitsu', name: 'Older grapplers', category: 'concept', aliases: ['old man jiu jitsu', 'jiu jitsu for life', 'longevity'], description: 'Safer, lower-energy jiu-jitsu for older or less athletic grapplers.', titlesOnly: true },
]
