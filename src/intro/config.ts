/**
 * Everything worth tuning in the intro lives here.
 *
 * The donut is a short film, timed in seconds below, and the scroll position plays it: SCRUB says which
 * second shows at which point of the scroll. /?intro replays it in the same session; /?intro&density=0.7
 * tries thinner smoke.
 */
export const TIME = {
  smokeStart: 0.32, // the rear tyres light up just before the car moves
  spinStart: 0.5,
  cut: 3.0, // hard cut, overhead -> onboard
  rush: 3.3, // smoke starts coming at the camera
  full: 4.4, // the whole window is even haze from here...
  clear: 4.55, // ...until here, when it starts to thin over the real hero
  cleared: 6.0, // the hero is clear apart from wisps
  end: 7.1, // last wisp gone
};

export const SPIN = {
  turns: 2.4, // donuts between spinStart and the cut
  rampUp: 0.55, // seconds to reach full speed
  onboardSpeed: 0.62, // spin rate after the cut, relative to before it (full speed is a blur up close)
  // The point the car turns around, in car space (metres: x to the driver's left, z toward the nose).
  // Further ahead of the nose = wider ring with a clearer middle.
  pivot: { x: 0.75, z: 2.15 },
  wander: 0.95, // how far the pivot drifts over the intro, so the marks don't trace over themselves
  steer: 0.4, // front wheel angle, radians: full left lock
  wheel: 68, // degrees the steering wheel is turned to the left at that lock: puts the right hand near the top
};

/**
 * The scroll is the timeline, forwards and backwards. Each beat is [how far down the track (0..1), seconds in TIME].
 * More track between two beats = that part takes more scrolling. The track's length is `.track` in style.css.
 */
export const SCRUB = {
  beats: [
    [0, 0],
    [0.03, TIME.smokeStart],
    [0.57, TIME.cut], // the donuts: about a screen and a half of scrolling per turn
    [0.74, TIME.full],
    [0.765, TIME.clear], // the hero fades in from here...
    [0.89, TIME.clear + 0.6],
    [0.965, TIME.cleared], // ...to here
    [1, TIME.end],
  ] as [number, number][],
  titleOut: [0.01, 0.05], // the name and "Scroll" fade over this stretch
  follow: 9, // how tightly it tracks the scroll: higher = more direct
  idle: 1, // how much the smoke keeps churning while you're not scrolling
};

export const SMOKE = {
  count: 1500, // puffs off the rear tyres (desktop)
  countMobile: 850,
  rushCount: 150, // puffs that fly at the onboard camera
  rushCountMobile: 70,
  density: 0.34, // opacity of one fresh puff
  settle: 0.3, // opacity of an old puff, relative to a fresh one: higher = smoke hangs around longer
  startSize: 0.34, // radius in metres as it leaves the tyre
  growth: 1.05, // radius it billows out to
  creep: 0.2, // metres of radius per second it keeps growing after that
  throwSpeed: 2.7, // m/s backwards off the tyre: higher = wider ring
  rise: 0.42, // m/s upwards
  churn: 0.7, // metres of swirl
  wind: [0.42, 0, -0.2] as [number, number, number], // m/s, the drift
  resolution: 0.5, // smoke is drawn at this fraction of the canvas resolution
};

export const CAMERA = {
  elevation: 70, // degrees above the ground
  azimuth: 28, // degrees round from the straight, so the lines run diagonally
  fov: 30,
  // The overhead shot opens wide on the whole ring and pushes in on the car, tightest right at the cut.
  // Metres of track across the shorter side of the window: [wide, at the cut]. Smaller = closer.
  // The ring is about 13 m across.
  frame: [15.5, 5.6] as const,
  framePortrait: [12.5, 5.4] as const,
  follow: [0.3, 0.94] as const, // how much the camera stays on the car rather than the ring's middle, same two moments
  push: [0.8, 3.0] as const, // seconds in TIME when the push-in starts and lands
  shake: 1,
  // Onboard, in car space: the T-cam, on the centre line above the airbox, looking down over the helmet.
  onboard: {
    pos: [0, 1.2, -0.3] as const, look: [0, 0.4, 0.98] as const, fov: 50,
    posPortrait: [0, 1.2, -0.3] as const, lookPortrait: [0, 0.66, 1.2] as const, fovPortrait: 84,
  },
};

export const LOOK = {
  exposure: 1.05, // the hero's,
  haze: '#e9e6ef', // the off-white the screen fills to
  smokeLit: '#f6f4fb',
  smokeShade: '#716a93', // violet-grey underside
  // Clear bodywork nearly vanishes from 25 m up, so the overhead shot turns up its violet edges and
  // reflections. Onboard uses the hero's own values.
  farRim: 1.5,
  farReflections: 1.1,
  asphalt: '#373441',
  runoff: '#2b2350', // painted band outside the track edge
};
