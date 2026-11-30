import planDefaultPlayerLayout, {
  DEFAULT_PLAYER_LAYOUT_MEASUREMENTS,
  DEFAULT_PLAYER_LAYOUT_STEP_COUNT,
  scaleTextMeasurements,
  widthNeededForDefaultPlayerLayout,
} from "../../src/helpers/defaultPlayerLayout";

const input = (availableWidth: number) => ({
  availableWidth,
  centredTrack: true,
  availability: {
    chat: true,
    chip: true,
    close: false,
    download: true,
    info: true,
    overflow: true,
    queue: true,
    showTierCta: false,
    skips: true,
    speed: true,
    transport: true,
  },
  measurements: DEFAULT_PLAYER_LAYOUT_MEASUREMENTS,
});

describe("default player layout", () => {
  it("keeps every available control when the bar fits", () => {
    expect(planDefaultPlayerLayout(input(1000))).toEqual({
      chatLabel: true,
      chip: true,
      download: true,
      info: true,
      overflow: true,
      queue: true,
      skips: true,
      speed: true,
    });
  });

  it("folds controls in the documented order", () => {
    const fullInput = input(1000);
    const full = planDefaultPlayerLayout(fullInput);
    const fullWidth = widthNeededForDefaultPlayerLayout(full, fullInput);

    expect(planDefaultPlayerLayout(input(fullWidth - 1))).toMatchObject({ download: false, info: false, speed: true });
    expect(planDefaultPlayerLayout(input(500))).toMatchObject({ download: false, info: false, speed: false });
    expect(planDefaultPlayerLayout(input(400))).toMatchObject({ skips: false });
    expect(planDefaultPlayerLayout(input(300))).toMatchObject({ queue: false, chip: false });
    expect(planDefaultPlayerLayout(input(200))).toMatchObject({ chatLabel: false });
  });

  it("uses the measured translated chat width", () => {
    const normal = planDefaultPlayerLayout(input(600));
    const translated = input(600);
    translated.measurements = { ...translated.measurements, chatLabel: 700 };

    expect(normal.chatLabel).toEqual(true);
    expect(planDefaultPlayerLayout(translated).chatLabel).toEqual(false);
  });

  it("grows the text in the bar with the reader's font size, not the icons", () => {
    const m = DEFAULT_PLAYER_LAYOUT_MEASUREMENTS;
    const scaled = scaleTextMeasurements(m, 1.5);

    expect(scaled).toMatchObject({
      centredColumn: m.centredColumn * 1.5,
      stackedColumn: m.stackedColumn * 1.5,
      chip: m.chip * 1.5,
      speed: m.speed * 1.5,
    });

    // Icons, gaps and the measured chat label stay as they are.
    expect(scaled).toMatchObject({
      play: m.play, control: m.control, gap: m.gap, baseGap: m.baseGap,
      chatOrb: m.chatOrb, chatLabel: m.chatLabel, tierLock: m.tierLock,
    });

    expect(scaleTextMeasurements(m, 1)).toBe(m);
    expect(scaleTextMeasurements(m, Number.NaN)).toBe(m);
  });

  it("folds sooner when the reader's text is larger", () => {
    const at = (scale, width) => planDefaultPlayerLayout({
      ...input(width),
      measurements: scaleTextMeasurements(DEFAULT_PLAYER_LAYOUT_MEASUREMENTS, scale),
    });

    const width = widthNeededForDefaultPlayerLayout(planDefaultPlayerLayout(input(1000)), input(1000));

    expect(at(1, width)).toMatchObject({ speed: true, skips: true });
    expect(at(2, width)).toMatchObject({ speed: false });
  });

  it("gives away extra steps on request, after the ones the width needs", () => {
    const roomy = input(1000);
    expect(planDefaultPlayerLayout({ ...roomy, extraSteps: 1 })).toMatchObject({ download: false, info: false, speed: true });
    expect(planDefaultPlayerLayout({ ...roomy, extraSteps: 2 })).toMatchObject({ speed: false, skips: true });

    // The widest bar that has had to give speed away continues with skips.
    const width = [...Array(1000).keys()].reverse().find((w) => !planDefaultPlayerLayout(input(w)).speed);
    expect(planDefaultPlayerLayout(input(width))).toMatchObject({ speed: false, skips: true });
    expect(planDefaultPlayerLayout({ ...input(width), extraSteps: 1 })).toMatchObject({ skips: false, queue: true });

    expect(planDefaultPlayerLayout({ ...roomy, extraSteps: DEFAULT_PLAYER_LAYOUT_STEP_COUNT + 5 }))
      .toEqual(planDefaultPlayerLayout({ ...roomy, extraSteps: DEFAULT_PLAYER_LAYOUT_STEP_COUNT }));
    expect(planDefaultPlayerLayout({ ...roomy, extraSteps: DEFAULT_PLAYER_LAYOUT_STEP_COUNT })).toMatchObject({ chatLabel: false, chip: false });
  });
});
