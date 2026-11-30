interface DefaultPlayerLayout {
  chatLabel: boolean;
  chip: boolean;
  download: boolean;
  info: boolean;
  overflow: boolean;
  queue: boolean;
  skips: boolean;
  speed: boolean;
}

interface DefaultPlayerLayoutAvailability {
  chat: boolean;
  chip: boolean;
  close: boolean;
  download: boolean;
  info: boolean;
  overflow: boolean;
  queue: boolean;
  showTierCta: boolean;
  skips: boolean;
  speed: boolean;
  transport: boolean;
}

interface DefaultPlayerLayoutMeasurements {
  baseGap: number;
  centredColumn: number;
  chatLabel: number;
  chatOrb: number;
  chip: number;
  control: number;
  gap: number;
  play: number;
  speed: number;
  stackedColumn: number;
  tierLock: number;
}

interface DefaultPlayerLayoutInput {
  availableWidth: number;
  availability: DefaultPlayerLayoutAvailability;
  centredTrack: boolean;
  measurements: DefaultPlayerLayoutMeasurements;
  // Steps to give away beyond what the widths call for: the bar is measured
  // once rendered, and this is how it asks for more room when the estimates
  // were not enough.
  extraSteps?: number;
}

const DEFAULT_PLAYER_LAYOUT_MEASUREMENTS: DefaultPlayerLayoutMeasurements = {
  baseGap: 16,
  centredColumn: 112,
  chatLabel: 102,
  chatOrb: 44,
  chip: 108,
  control: 32,
  gap: 12,
  play: 40,
  speed: 30,
  stackedColumn: 100,
  tierLock: 32,
};

// The parts of the bar that are text grow with the reader's font size; the
// icons and gaps do not. The chat label is measured from the rendered font, so
// it is left alone here.
const TEXT_MEASUREMENTS = ["centredColumn", "chip", "speed", "stackedColumn"] as const;

const scaleTextMeasurements = (
  measurements: DefaultPlayerLayoutMeasurements,
  scale: number,
): DefaultPlayerLayoutMeasurements => {
  if (!(scale > 0) || scale === 1) { return measurements; }

  const scaled = { ...measurements };
  for (const key of TEXT_MEASUREMENTS) { scaled[key] = measurements[key] * scale; }

  return scaled;
};

const widthNeededForDefaultPlayerLayout = (
  plan: DefaultPlayerLayout,
  { availability, centredTrack, measurements: m }: Omit<DefaultPlayerLayoutInput, "availableWidth">
): number => m.gap + m.baseGap + m.play
  + m.gap + (centredTrack ? m.centredColumn : m.stackedColumn)
  + (plan.chip ? m.gap + m.chip : 0)
  + (plan.skips ? 2 * (m.gap + m.control) : 0)
  + (plan.speed ? m.gap + m.speed : 0)
  + (availability.showTierCta ? m.tierLock : 0)
  + (plan.overflow ? m.gap + m.control : 0)
  + (plan.queue ? m.gap + m.control : 0)
  + (plan.download ? m.gap + m.control : 0)
  + (plan.info ? m.gap + m.control : 0)
  + (availability.chat ? m.gap + 1 + m.gap + (plan.chatLabel ? m.chatLabel : m.chatOrb) : 0)
  + (availability.close ? m.gap + m.control : 0);

// What the bar gives up, in order, when it is short of room.
const GIVE_AWAY: ((plan: DefaultPlayerLayout, availability: DefaultPlayerLayoutAvailability) => void)[] = [
  (plan, availability) => {
    plan.download = false;
    plan.info = false;
    plan.overflow = plan.overflow || availability.download || availability.info;
  },
  (plan, availability) => {
    plan.speed = false;
    plan.overflow = plan.overflow || availability.transport;
  },
  (plan, availability) => {
    plan.skips = false;
    plan.overflow = plan.overflow || availability.transport;
  },
  (plan, availability) => {
    plan.queue = false;
    plan.overflow = plan.overflow || availability.queue;
  },
  (plan) => { plan.chip = false; },
  (plan) => { plan.chatLabel = false; },
];

const planDefaultPlayerLayout = (input: DefaultPlayerLayoutInput): DefaultPlayerLayout => {
  const { availability, availableWidth, extraSteps = 0 } = input;
  const plan: DefaultPlayerLayout = {
    chatLabel: true,
    chip: availability.chip,
    download: availability.download,
    info: availability.info,
    overflow: availability.overflow,
    queue: availability.queue,
    skips: availability.skips,
    speed: availability.speed,
  };

  let step = 0;
  while (step < GIVE_AWAY.length && widthNeededForDefaultPlayerLayout(plan, input) > availableWidth) {
    GIVE_AWAY[step++](plan, availability);
  }

  for (let extra = 0; extra < extraSteps && step < GIVE_AWAY.length; extra += 1) {
    GIVE_AWAY[step++](plan, availability);
  }

  return plan;
};

export default planDefaultPlayerLayout;
const DEFAULT_PLAYER_LAYOUT_STEP_COUNT = GIVE_AWAY.length;

export {
  DEFAULT_PLAYER_LAYOUT_STEP_COUNT,
  DEFAULT_PLAYER_LAYOUT_MEASUREMENTS,
  scaleTextMeasurements,
  widthNeededForDefaultPlayerLayout,
};
export type {
  DefaultPlayerLayout,
  DefaultPlayerLayoutAvailability,
  DefaultPlayerLayoutInput,
  DefaultPlayerLayoutMeasurements,
};
