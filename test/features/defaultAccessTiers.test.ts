import { test, expect } from "@playwright/test";

// A tier's segment_limit is enforced on every media tick, so the only way to
// know it still holds - and that it no longer stops a summary dead - is to play
// the ticks. Media cannot load in CI, so the time updates are driven by hand.
test("default player access tier behaviour", async ({ page }) => {
  await page.goto("http://localhost:8000");

  await waitForStylesToLoad(page);

  // The article, then the summary, whose timeline starts again at zero: the
  // shape the /player endpoint returns.
  const segments = [
    { section: "title", marker: "t", startTime: 0, duration: 5 },
    { section: "body", marker: "b1", startTime: 5, duration: 20 },
    { section: "body", marker: "b2", startTime: 25, duration: 19 },
    { section: "body", marker: "b3", startTime: 44, duration: 21 },
    { section: "summary", marker: "s1", startTime: 0, duration: 6.5 },
    { section: "summary", marker: "s2", startTime: 6.5, duration: 13 },
    { section: "summary", marker: "s3", startTime: 19.5, duration: 11 },
  ];

  // Anonymous readers of this project get two segments.
  const previewOfTheArticle = await playThrough(page, { segments, summary: false, segmentLimit: 2, times: [1, 6, 26] });

  expect(previewOfTheArticle.stoppedAt, "the article stops at its limit").toEqual(26);
  expect(previewOfTheArticle.reachedLimit).toEqual(true);

  // An image has nothing to listen to, so it doesn't use up the limit: three
  // segments are heard, although the image makes the third of them the fourth
  // in the list. It is on the timeline with next to no duration.
  const withAnImage = [
    { section: "title", marker: "t", contentType: "text", startTime: 0, duration: 5 },
    { section: "body", marker: "b1", contentType: "text", startTime: 5, duration: 20 },
    { section: "body", marker: "i1", contentType: "image", startTime: 25, duration: 0.03 },
    { section: "body", marker: "b2", contentType: "text", startTime: 25.03, duration: 19 },
    { section: "body", marker: "b3", contentType: "text", startTime: 44, duration: 21 },
  ];
  const previewWithAnImage = await playThrough(page, { segments: withAnImage, summary: false, segmentLimit: 3, times: [1, 6, 26, 45] });

  expect(previewOfTheArticle.timeLabel, "the preview is shown to end where it will").toEqual("0:01 / 0:25");
  expect(previewWithAnImage.stoppedAt, "an image isn't counted towards the limit").toEqual(45);
  expect(previewWithAnImage.reachedLimit).toEqual(true);
  expect(previewWithAnImage.timeLabel, "nor towards where the preview is shown to end").toEqual("0:01 / 0:44");

  // A video that plays in the background of what follows it isn't counted
  // either. One that plays as a clip of its own is, so it is where this preview
  // of two segments ends.
  const withVideos = [
    { section: "title", marker: "t", contentType: "text", startTime: 0, duration: 5 },
    { section: "body", marker: "v1", contentType: "video", videoSettings: { playsInBackground: true }, startTime: 5, duration: 0.1 },
    { section: "body", marker: "b1", contentType: "text", startTime: 5.1, duration: 20 },
    { section: "body", marker: "v2", contentType: "video", videoSettings: { playsInBackground: false }, startTime: 25.1, duration: 0.1 },
    { section: "body", marker: "b2", contentType: "text", startTime: 25.2, duration: 19 },
  ];
  const previewWithVideos = await playThrough(page, { segments: withVideos, summary: false, segmentLimit: 2, times: [1, 6, 25.15, 26] });

  expect(previewWithVideos.stoppedAt, "a background video isn't counted, a video clip is").toEqual(25.15);
  expect(previewWithVideos.timeLabel).toEqual("0:01 / 0:25");

  // Four segments to hear and a limit of four: nothing is cut off, so the
  // preview is shown to end where the article does.
  const allWithinTheLimit = await playThrough(page, { segments: withAnImage, summary: false, segmentLimit: 4, times: [1, 6, 26, 45] });

  expect(allWithinTheLimit.reachedLimit, "an article within its limit plays to the end").toEqual(false);
  expect(allWithinTheLimit.timeLabel).toEqual("0:01 / 1:00");

  const wholeSummary = await playThrough(page, { segments, summary: true, segmentLimit: 2, times: [1, 7, 20, 29] });

  expect(wholeSummary.reachedLimit, "the summary is not truncated by the article's limit").toEqual(false);
  expect(wholeSummary.stoppedAt, "the summary keeps playing").toEqual(null);
  expect(wholeSummary.playbackState).toEqual("playing");

  // A title-only tier locks the article but still lets the summary run, which is
  // the paywall the summary exists for.
  const titleOnly = await playThrough(page, { segments, summary: false, segmentLimit: 0, times: [1] });
  const summaryUnderTitleOnly = await playThrough(page, { segments, summary: true, segmentLimit: 0, times: [1, 20] });

  expect(titleOnly.reachedLimit, "the article is locked to its title").toEqual(true);
  expect(summaryUnderTitleOnly.reachedLimit, "the summary still plays").toEqual(false);

  // With no tier, the article plays to the end.
  const fullAccess = await playThrough(page, { segments, summary: false, segmentLimit: undefined, times: [1, 26, 50] });
  expect(fullAccess.reachedLimit).toEqual(false);

  // The limit stops playback and rewinds to zero, so the bar cannot read the
  // preview-ended state off the time: it has to hear the event. The label is the
  // publisher's own CTA text, so nothing here needs translating.
  expect(previewOfTheArticle.barAfterwards, "a spent preview offers the upgrade").toEqual({
    label: "Subscribe to keep listening",
    isLink: true,
    locked: true,
  });

  expect(titleOnly.barAfterwards, "a title-only tier offers it from the start").toEqual({
    label: "Subscribe to keep listening",
    isLink: true,
    locked: true,
  });

  expect(wholeSummary.barAfterwards.locked, "the summary is not sold back to the reader").toEqual(false);
  expect(fullAccess.barAfterwards.locked, "full access is not locked").toEqual(false);

  // With no CTA text from the publisher, the bar keeps its translated title
  // rather than inventing English.
  const withoutCtaText = await playThrough(page, { segments, summary: false, segmentLimit: 0, times: [1], accessCtaText: undefined });
  expect(withoutCtaText.barAfterwards.label).toEqual("Listen to this article");

  // Offering one variant selects it, rather than silently playing the other.
  const chosen = await page.evaluate(async () => {
    BeyondWords.Player.destroyAll();
    const player = new BeyondWords.Player({ target: ".beyondwords-player", playerStyle: "default", variants: ["summary"] });
    await new Promise((resolve) => setTimeout(resolve, 200));

    return { summary: player.summary, variants: player.variants };
  });

  expect(chosen, "variants: [summary] plays the summary").toEqual({ summary: true, variants: ["summary"] });
});

test("default player advertiser chip responsive behaviour", async ({ page }) => {
  await page.goto("http://localhost:8000");
  await waitForStylesToLoad(page);

  // The chip survives the ad at a wide embed, folds when the bar is narrow,
  // and returns on expansion. A preview tier must not change that behavior.
  for (const limit of [undefined, 2]) {
    await finishAdvert(page, limit);
    const chip = page.locator(".default-player .persistent-chip");

    for (const width of [512, 320, 512]) {
      await page.evaluate((width) => {
        const target = BeyondWords.Player.instances()[0].target;
        // max-width alone is capped by the viewport on mobile, so it never
        // actually exercised the claimed 512px layout there.
        target.style.width = `${width}px`;
        target.style.maxWidth = "none";
      }, width);
      await expect.poll(() => page.locator(".default-player .bar").evaluate(bar => Math.round(bar.getBoundingClientRect().width))).toBe(width);
      await expect(chip, `advertiser chip at ${width}px with segmentLimit ${limit}`).toHaveCount(width === 512 ? 1 : 0);
      if (width === 512) { await expect(chip).toHaveAttribute("href", "https://example.com/roasters"); }
    }
  }
});

// Loads content, plays, and reports whether the segment limit cut it off.
const playThrough = async (page, params) => await page.evaluate(async (params) => {
  const { segments, summary, segmentLimit, times, accessCtaText } = params;
  const audio = [{ id: 1, url: "http://example.com/a.mp3", contentType: "audio/mpeg", duration: 60 }];

  BeyondWords.Player.destroyAll();
  const player = new BeyondWords.Player({ target: ".beyondwords-player" });

  // A narrow bar shows the time that remains instead, or folds it away.
  player.target.style.width = "512px";
  player.target.style.maxWidth = "none";

  let reachedLimit = false;
  let stoppedAt = null;
  let timeLabel = null;

  player.addEventListener("SegmentLimitReached", () => reachedLimit = true);

  Object.assign(player, {
    playerStyle: "default",
    content: [{ title: "An article", audio, summarization: { audio, video: [] }, segments }],
    summary,
    segmentLimit,
    accessCtaUrl: "https://example.com/subscribe",
    accessCtaText: "accessCtaText" in params ? accessCtaText : "Subscribe to keep listening",
    duration: summary ? 30 : 60,
    playbackState: "playing",
  });

  await new Promise((resolve) => setTimeout(resolve, 300));

  const media = document.querySelector(".beyondwords-player audio, .beyondwords-player video");

  for (const time of times) {
    if (player.playbackState !== "playing") { break; }

    player.currentTime = time;
    await new Promise((resolve) => setTimeout(resolve, 60));

    media?.dispatchEvent(new Event("timeupdate"));
    await new Promise((resolve) => setTimeout(resolve, 120));

    if (player.playbackState !== "playing" && stoppedAt === null) { stoppedAt = time; }
    timeLabel ??= document.querySelector(".default-player .time")?.textContent.trim() || null;
  }

  const bar = document.querySelector(".default-player");

  return {
    reachedLimit,
    stoppedAt,
    timeLabel,
    playbackState: player.playbackState,
    barAfterwards: {
      label: bar?.querySelector(".title")?.textContent.trim() || null,
      isLink: !!bar?.querySelector(".title.tier-cta"),
      locked: !!bar?.querySelector(".tier-lock"),
    },
  };
}, params);

// Finish a pre-roll through the media event so the persistent chip is backed
// by a real advert transition, rather than manually setting persistentIndex.
const finishAdvert = async (page, segmentLimit) => await page.evaluate(async (segmentLimit) => {
  const audio = [{ id: 1, url: "http://example.com/a.mp3", contentType: "audio/mpeg", duration: 60 }];

  BeyondWords.Player.destroyAll();
  const player = new BeyondWords.Player({ target: ".beyondwords-player" });

  Object.assign(player, {
    playerStyle: "default",
    widgetStyle: "none",
    embedMode: "audio-agent",
    agentId: "agent_test",
    content: [{ title: "An article", audio, adsEnabled: true, segments: [
      { section: "title", marker: "t", startTime: 0, duration: 5 },
      { section: "body", marker: "b1", startTime: 5, duration: 20 },
      { section: "body", marker: "b2", startTime: 25, duration: 20 },
    ] }],
    adverts: [{ id: 9, type: "custom", placement: "pre-roll", clickThroughUrl: "https://example.com/roasters", audio }],
    duration: 60,
    currentTime: 0,
    playbackState: "playing",
    advertIndex: 0,
    segmentLimit,
  });

  await new Promise((resolve) => setTimeout(resolve, 300));

  document.querySelector(".beyondwords-player audio, .beyondwords-player video").dispatchEvent(new Event("ended"));
  await new Promise((resolve) => setTimeout(resolve, 450));
}, segmentLimit);

const waitForStylesToLoad = async (page) => {
  await page.evaluate(async () => {
    await new Promise(resolve => {
      setInterval(() => BeyondWords.Player._styleLoaded && resolve(), 100);
      window.disableAnimation = true;
      window.disableMediaLoad = true;
    });
  });
};
