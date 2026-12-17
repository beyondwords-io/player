import { test, expect } from "@playwright/test";
import stubAuthService from "../support/stubAuthService";

const audio = [{ id: 1, url: "http://example.com/a.mp3", contentType: "audio/mpeg", duration: 60 }];
const video = [{ id: 2, url: "http://example.com/a.mp4", contentType: "video/mp4", duration: 60, videoSize: { width: 1280, height: 720 } }];

test.beforeEach(async ({ page }) => {
  await page.goto("http://localhost:8000");
  await waitForStylesToLoad(page);

  await page.evaluate(() => {
    window.disableAnimation = true;
    window.disableMediaLoad = true;
    BeyondWords.Player.destroyAll();
  });
});

test("default player cross-surface agent behaviour", async ({ page }) => {
  const authRequests = await stubAuthService(page);
  await page.evaluate((audio) => {
    window.__elevenLabsClientStub = {
      Conversation: {
        startSession: async (config) => {
          if (!config.textOnly) {
            setTimeout(() => config.onStatusChange?.({ status: "connected" }), 20);
          }
          return {
            sendUserMessage: () => {},
            sendUserActivity: () => {},
            setMicMuted: () => {},
            endSession: async () => {},
          };
        },
      },
    };
    const widget = document.createElement("div");
    widget.id = "agent-widget";
    document.body.appendChild(widget);

    new BeyondWords.Player({
      target: ".beyondwords-player",
      playerStyle: "default",
      widgetStyle: "default",
      widgetTarget: "#agent-widget",
      embedMode: "audio-agent",
      agentId: "agent_test",
      playbackState: "playing",
      content: [{ title: "Article", audio }],
    });
  }, audio);

  const inline = page.locator(".beyondwords-player .default-player");
  const widget = page.locator("#agent-widget .default-player");

  await inline.locator(".chat-button").click();
  await inline.locator("input").fill("What happened?");
  await inline.locator("button[aria-label='Send']").click();
  await expect(inline.locator(".reader-row")).toHaveCount(1);
  await expect.poll(() => authRequests.map(request => request.mode)).toEqual(["text"]);

  await widget.locator(".chat-button").click();
  await expect(widget.locator(".reader-row")).toHaveCount(1);
  await expect(widget.locator(".reader-row")).toContainText("What happened?");

  // Start afresh for a voice call: article audio pauses when the call begins,
  // cannot be restarted underneath it, and resumes when the call ends.
  await page.evaluate((audio) => {
    BeyondWords.Player.destroyAll();
    document.querySelector("#agent-widget")?.remove();

    new BeyondWords.Player({
      target: ".beyondwords-player",
      playerStyle: "default",
      embedMode: "audio-agent",
      agentId: "agent_test",
      playbackState: "playing",
      content: [{ title: "Article", audio }],
    });
  }, audio);

  // Scope to the inline player: the page is still scrolled to the bottom from
  // the widget interactions above, so the fresh player is out of view and can
  // elect its own bottom widget - a second .default-player, rendered inside
  // the same target - at any moment.
  const player = page.locator(".beyondwords-player .default-player:not(.fixed)");
  await player.locator(".chat-button").click();
  await player.locator(".voice").click();
  await expect(player.locator(".strip-label")).toContainText("Listening");
  expect(authRequests.map(request => request.mode)).toEqual(["text", "voice"]);
  await expect.poll(() => playback(page)).toBe("paused");

  await player.locator(".play-pause").click();
  await page.waitForTimeout(100);
  expect(await playback(page), "article playback stays paused during the call").toEqual("paused");
  await expect(player.locator(".strip-label")).toContainText("Listening");

  await player.locator(".pill", { hasText: "End" }).click();
  await expect.poll(() => playback(page)).toBe("playing");
});

test("default player mixed-media playlist behaviour", async ({ page }) => {
  await page.evaluate(({ audio, video }) => {
    const widget = document.createElement("div");
    widget.id = "video-widget";
    document.body.appendChild(widget);

    new BeyondWords.Player({
      target: ".beyondwords-player",
      playerStyle: "default",
      widgetStyle: "default",
      widgetTarget: "#video-widget",
      video: true,
      embedMode: "audio",
      content: [
        { title: "Audio only", audio, video: [], summarization: { audio, video } },
        { title: "Has video", audio, video },
      ],
    });
  }, { audio, video });

  const widget = page.locator("#video-widget .default-player");
  await expect(widget.locator(".video-frame")).toHaveCount(0);
  await expect(widget.locator(".bar")).toHaveCount(1);

  await page.evaluate(() => BeyondWords.Player.instances()[0].summary = true);
  await expect(widget.locator(".video-frame")).toHaveCount(1);
});

test("default player playlist rows stay inside the player surface", async ({ page }) => {
  await page.evaluate((audio) => {
    new BeyondWords.Player({
      target: ".beyondwords-player",
      playerStyle: "default",
      widgetStyle: "none",
      playlistStyle: "show",
      content: [
        { title: "First item", audio },
        { title: "Second item", audio },
        { title: "Third item", audio },
      ],
    });
  }, audio);

  const surface = await page.locator(".default-player .surface").boundingBox();
  const rows = page.locator(".default-player .queue .row");
  const rowCount = await rows.count();

  expect(rowCount).toEqual(3);
  await expect(rows.locator(".index")).toHaveCount(0);
  await expect(rows.locator(".play-glyph")).toHaveCount(2);
  await expect(rows.locator(".play-glyph").first()).toBeVisible();
  for (let index = 0; index < rowCount; index += 1) {
    const box = await rows.nth(index).boundingBox();
    expect(box.x).toBeGreaterThanOrEqual(surface.x);
    expect(box.x + box.width).toBeLessThanOrEqual(surface.x + surface.width);
  }
});

test("default player applies playlist visibility and row settings", async ({ page }) => {
  await page.evaluate((audio) => {
    new BeyondWords.Player({
      target: ".beyondwords-player",
      playerStyle: "default",
      widgetStyle: "none",
      playlistStyle: "auto-2-2",
      playlistToggle: "hide",
      content: [
        { title: "First item", audio },
        { title: "Second item", audio },
        { title: "Third item", audio },
      ],
    });
  }, audio);

  const player = page.locator(".default-player");
  const queue = player.locator(".queue");
  await expect(queue).toBeVisible();
  await expect(player.getByRole("button", { name: "Toggle playlist" })).toHaveCount(0);
  await expect(queue).toHaveCSS("overflow-y", "auto");
  await expect.poll(async () => queue.evaluate((element) => ({
    clientHeight: element.clientHeight,
    scrollHeight: element.scrollHeight,
  }))).toEqual({ clientHeight: 94, scrollHeight: 134 });
});

test("default player runtime theme behaviour uses literal palettes and live Auto", async ({ page }) => {
  await page.emulateMedia({ colorScheme: "light" });
  await page.evaluate((audio) => {
    new BeyondWords.Player({
      target: ".beyondwords-player",
      playerStyle: "default",
      widgetStyle: "none",
      theme: "auto",
      lightTheme: { backgroundColor: "rgb(241, 242, 243)", textColor: "#111" },
      darkTheme: { backgroundColor: "rgb(31, 32, 33)", textColor: "#eee" },
      content: [{ title: "Article", audio }],
    });
  }, audio);

  const surface = page.locator(".default-player .surface");
  await expect(surface).toHaveCSS("background-color", "rgb(241, 242, 243)");

  await page.emulateMedia({ colorScheme: "dark" });
  await expect(surface).toHaveCSS("background-color", "rgb(31, 32, 33)");

  await page.evaluate(() => BeyondWords.Player.instances()[0].theme = "light");
  await expect(surface).toHaveCSS("background-color", "rgb(241, 242, 243)");

  await page.evaluate(() => {
    const player = BeyondWords.Player.instances()[0];
    player.theme = undefined;
    player.projectTheme = "dark";
    player.darkTheme.backgroundColor = "rgb(41, 42, 43)";
  });
  await expect(surface).toHaveCSS("background-color", "rgb(41, 42, 43)");
});

test("default player caption stays transparent in Dark mode", async ({ page }) => {
  await page.evaluate((audio) => {
    new BeyondWords.Player({
      target: ".beyondwords-player",
      playerStyle: "default",
      widgetStyle: "none",
      theme: "dark",
      darkTheme: {
        backgroundColor: "rgb(120, 0, 0)",
        secondaryTextColor: "rgb(0, 80, 200)",
      },
      content: [{ title: "Article", audio }],
    });
  }, audio);

  const player = page.locator(".default-player");
  await expect(player.locator(".surface")).toHaveCSS("background-color", "rgb(120, 0, 0)");
  await expect(player.locator(".caption")).toHaveCSS("background-color", "rgba(0, 0, 0, 0)");
  await expect(player.locator(".caption a")).toHaveCSS("color", "rgb(0, 80, 200)");
});

test("default player agent orbs do not derive rings from backgrounds", async ({ page }) => {
  await page.evaluate(({ audio, video }) => {
    new BeyondWords.Player({
      target: ".beyondwords-player",
      playerStyle: "default",
      widgetStyle: "none",
      embedMode: "audio-agent",
      agentId: "agent_test",
      lightTheme: {
        backgroundColor: "rgb(20, 20, 20)",
        agentColor: "rgb(20, 20, 20)",
      },
      content: [{ title: "Audio", audio }],
    });

    const videoTarget = document.createElement("div");
    videoTarget.id = "ringless-video";
    document.body.appendChild(videoTarget);
    const videoPlayer = new BeyondWords.Player({
      target: videoTarget,
      playerStyle: "default",
      widgetStyle: "none",
      embedMode: "audio-agent",
      agentId: "agent_test",
      video: true,
      lightTheme: {
        backgroundColor: "rgb(20, 20, 20)",
        agentColor: "rgb(20, 20, 20)",
      },
      content: [{ title: "Video", audio, video }],
    });
    videoPlayer.loadedMedia = { ...video[0], format: "video" };
  }, { audio, video });

  await expect(page.locator(".beyondwords-player .bar .orb")).toHaveCSS("box-shadow", "none");
  await expect(page.locator("#ringless-video .video-frame .orb")).toHaveCSS("box-shadow", "none");
});

test("default player tier lock uses the icon palette role", async ({ page }) => {
  await page.evaluate((audio) => {
    new BeyondWords.Player({
      target: ".beyondwords-player",
      playerStyle: "default",
      widgetStyle: "none",
      segmentLimit: 0,
      lightTheme: {
        iconColor: "rgb(0, 128, 0)",
        secondaryTextColor: "rgb(255, 165, 0)",
      },
      content: [{ title: "Article", audio }],
    });
  }, audio);

  const lockPaths = page.locator(".default-player .tier-lock path");
  await expect(lockPaths).toHaveCount(2);
  await expect(lockPaths.first()).toHaveAttribute("stroke", "rgb(0, 128, 0)");
});

test("default player progress and status icons use the icon palette role", async ({ page }) => {
  await page.evaluate((audio) => {
    new BeyondWords.Player({
      target: ".beyondwords-player",
      playerStyle: "default",
      widgetStyle: "none",
      embedMode: "audio-agent",
      agentId: "agent_test",
      playbackState: "playing",
      currentTime: 30,
      duration: 60,
      agentQuestionsLimit: 0,
      agentQuestionsRemaining: 0,
      agentVoice: false,
      agentVoiceSecondsLimit: 0,
      agentVoiceSecondsRemaining: 0,
      lightTheme: {
        textColor: "rgb(200, 0, 0)",
        secondaryTextColor: "rgb(255, 165, 0)",
        iconColor: "rgb(0, 128, 0)",
      },
      content: [{ title: "Article", audio }],
    });
  }, audio);

  const player = page.locator(".default-player");
  // Content initialization resets playback time. Seek after it has settled
  // so the test actually renders a non-empty progress fill.
  await page.evaluate(() => BeyondWords.Player.instances()[0].currentTime = 30);
  await expect(player.locator(".progress-track .fill")).toHaveCSS("background-color", "rgb(0, 128, 0)");
  await expect(player.locator(".chat-button > svg path").first()).toHaveAttribute("stroke", "rgb(0, 128, 0)");

  await player.locator(".chat-button").click();
  await player.locator("input").fill("What happened?");
  await player.locator("button[aria-label='Send']").click();
  await expect(player.locator(".locked-answer svg path").first()).toHaveAttribute("stroke", "rgb(0, 128, 0)");
  await expect(player.locator(".composer.spent > svg path").first()).toHaveAttribute("stroke", "rgb(0, 128, 0)");

  await page.evaluate(() => window.dispatchEvent(new Event("offline")));
  await expect(player.locator(".offline-note svg path").first()).toHaveAttribute("stroke", "rgb(0, 128, 0)");
  await expect(player.locator(".progress-track .fill")).toHaveCSS("background-color", "rgb(0, 128, 0)");
});

test("default player clips its fill to the progress track shape", async ({ page }) => {
  await page.evaluate((audio) => {
    new BeyondWords.Player({
      target: ".beyondwords-player",
      playerStyle: "default",
      widgetStyle: "none",
      playbackState: "paused",
      currentTime: 0,
      duration: 60,
      content: [{ title: "Article", audio }],
    });
  }, audio);

  const track = page.locator(".default-player .progress-track");
  await expect(track).toHaveAttribute("aria-valuenow", "0");
  await expect(track.locator(".fill")).toHaveCount(0);

  await page.evaluate(() => BeyondWords.Player.instances()[0].currentTime = 0.5);
  await expect(track).toHaveAttribute("aria-valuenow", "0");
  await expect(track).toHaveCSS("overflow", "hidden");
  await expect(track.locator(".fill")).toHaveCSS("border-radius", "0px");
  await expect(track.locator(".fill")).toHaveAttribute("style", /width: 0\.8333/);

  await page.evaluate(() => BeyondWords.Player.instances()[0].currentTime = 30);
  await expect(track.locator(".fill")).toHaveCount(1);
  await expect(track.locator(".fill")).toHaveAttribute("style", /width: 50%/);
});

test("default player video progress uses the video icon palette role", async ({ page }) => {
  await page.evaluate(({ audio, video }) => {
    const player = new BeyondWords.Player({
      target: ".beyondwords-player",
      playerStyle: "default",
      widgetStyle: "none",
      video: true,
      videoTheme: {
        textColor: "rgb(200, 0, 0)",
        iconColor: "rgb(0, 128, 0)",
      },
      content: [{ title: "Video", audio, video }],
    });

    Object.assign(player, {
      loadedMedia: { ...video[0], format: "video" },
      playbackState: "paused",
      currentTime: 30,
      duration: 60,
    });
  }, { audio, video });

  const frame = page.locator(".default-player .video-frame");
  await expect(frame.locator(".title")).toHaveCSS("color", "rgb(200, 0, 0)");
  await expect(frame.locator(".progress-track .fill")).toHaveCSS("background-color", "rgb(0, 128, 0)");
  await expect(frame.locator(".progress-track")).toHaveCSS("outline-color", "rgb(0, 128, 0)");
});

test("default player advert badges use the subtle outline role", async ({ page }) => {
  await page.evaluate((audio) => {
    const palette = {
      secondaryTextColor: "rgb(255, 165, 0)",
      subtleColor: "rgb(0, 80, 200)",
      linkColor: "rgb(180, 0, 180)",
    };
    const advert = {
      clickThroughUrl: "https://example.com",
      audio,
      theme: "light",
      lightTheme: palette,
    };

    new BeyondWords.Player({
      target: ".beyondwords-player",
      playerStyle: "default",
      widgetStyle: "none",
      lightTheme: palette,
      adverts: [advert],
      content: [{ title: "Article", audio }],
    });
  }, audio);

  // Start the advert after content initialization, just as playback does.
  // Initializing directly in an advert also initializes the content index,
  // which clears the previous advert used by the persistent chip.
  await page.evaluate(() => Object.assign(BeyondWords.Player.instances()[0], {
    playbackState: "playing",
    currentTime: 5,
    duration: 30,
    advertIndex: 0,
  }));

  const badge = page.locator(".default-player .ad-badge");
  await expect(badge).toHaveCSS("color", "rgb(255, 165, 0)");
  await expect(badge).toHaveCSS("border-color", "rgb(0, 80, 200)");

  await page.evaluate(() => BeyondWords.Player.instances()[0].advertIndex = -1);
  const persistentBadge = page.locator(".default-player .persistent-chip .ad-badge");
  await expect(persistentBadge).toHaveCSS("border-color", "rgb(0, 80, 200)");
});

test("media preference changes do not replace sources after playback starts", async ({ page }) => {
  const sources = await page.evaluate(async ({ audio, video }) => {
    window.disableMediaLoad = false;

    const player = new BeyondWords.Player({
      target: ".beyondwords-player",
      playerStyle: "default",
      video: false,
      currentTime: 10,
      playbackState: "paused",
      content: [{ title: "Article", audio, video }],
    });

    const sourceUrls = () => Array.from(document.querySelectorAll(".media-element source"), source => source.getAttribute("src"));

    await new Promise(resolve => setTimeout(resolve, 100));
    const before = sourceUrls();
    player.video = true;
    await new Promise(resolve => setTimeout(resolve, 100));

    return { before, after: sourceUrls() };
  }, { audio, video });

  expect(sources.before).toHaveLength(1);
  expect(sources.before[0]).toContain("a.mp3");
  expect(sources.after).toEqual(sources.before);
});

test("inline video elects its widget after it is scrolled out of view", async ({ page }) => {
  await page.evaluate(({ audio, video }) => {
    window.scrollTo(0, 0);

    const player = new BeyondWords.Player({
      target: ".beyondwords-player",
      playerStyle: "default",
      widgetStyle: "default",
      video: true,
      content: [{ title: "Article", audio, video }],
    });

    Object.assign(player, {
      loadedMedia: { ...video[0], format: "video" },
      playbackState: "playing",
      currentTime: 10,
      duration: 60,
    });
  }, { audio, video });

  await expect(page.locator(".beyondwords-player .default-player:not(.fixed) .video-frame")).toHaveCount(1);

  await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
  await expect(page.locator(".default-player.fixed .video-frame")).toHaveCount(1);

  await page.evaluate(() => window.scrollTo(0, 0));
  await expect(page.locator(".default-player.fixed")).toHaveCount(0);
});

// Scrolling back and forth past the player can bring the widget back within
// its 150ms fade-out. Its fly-in then starts without the fade ever ending,
// and it must not be left marked as leaving, which turns off its clicks.
test("a widget brought back while it fades out still takes clicks", async ({ page }) => {
  // Narrow enough that the harness hides its control panel over the corner.
  await page.setViewportSize({ width: 1000, height: 800 });

  await page.evaluate(async ({ audio }) => {
    window.disableAnimation = false;
    const player = new BeyondWords.Player({ target: ".beyondwords-player", playerStyle: "default", widgetStyle: "default", content: [{ title: "Article", audio }] });
    const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

    await wait(400);
    player.showBottomWidget = true;
    await wait(600);
    player.showBottomWidget = false;
    await wait(50);
    player.showBottomWidget = true;
    await wait(800);
  }, { audio });

  const widget = page.locator(".default-player.fixed");
  await expect(widget).toHaveCount(1);
  expect(await widget.evaluate((node) => ({ leaving: node.classList.contains("leaving"), animating: node.classList.contains("animating") })))
    .toEqual({ leaving: false, animating: false });

  // Playwright refuses a click whose target would not receive it.
  await widget.locator(".play-pause").click({ trial: true });
});

test("default bar folds Chat using the rendered label width", async ({ page }) => {
  await page.evaluate((audio) => {
    const target = document.querySelector(".beyondwords-player");
    target.style.width = "320px";
    target.style.maxWidth = "none";

    new BeyondWords.Player({
      target,
      playerStyle: "default",
      embedMode: "audio-agent",
      agentId: "agent_test",
      playbackState: "stopped",
      content: [{ title: "Article", audio }],
    });
  }, audio);

  const renderedChatLabel = page.locator(".default-player .bar .chat-label");
  await expect(renderedChatLabel).toHaveCount(1);

  await page.evaluate(() => {
    // Inline + important: a stylesheet cannot outrank the player's own CSS,
    // which is all !important behind the .bwp prefix chain.
    const sizerLabel = document.querySelector(".chat-width-sizer .chat-label");
    sizerLabel.style.setProperty("font-size", "80px", "important");
  });

  await expect(renderedChatLabel).toHaveCount(0);
});

test("default player API video alias behaviour", async ({ page }) => {
  await page.route("https://api.beyondwords.io/**", async (route) => {
    const playerStyle = route.request().url().includes("c-default") ? "default" : "standard";

    await route.fulfill({
      contentType: "application/json",
      body: JSON.stringify({
        language: "en",
        content: [{
          id: "content",
          title: "Article",
          audio: [{ id: 1, url: "https://example.com/a.mp3", content_type: "audio/mpeg", duration: 60000 }],
          video: [],
          segments: [],
        }],
        settings: {
          theme: "light",
          player_style: playerStyle,
          light_theme: {},
          video_theme: {},
          intros_outros: [],
        },
        video_settings: {},
      }),
    });
  });

  const state = await page.evaluate(async () => {
    const load = async (contentId) => {
      const player = new BeyondWords.Player({
        target: ".beyondwords-player",
        projectId: 7,
        contentId,
        video: true,
      });

      for (let i = 0; i < 100 && player.content.length === 0; i += 1) {
        await new Promise((resolve) => setTimeout(resolve, 20));
      }

      const result = {
        playerStyle: player.playerStyle,
        video: player.video,
        initialPlayerStyle: player.initialProps.playerStyle,
        apiPlayerStyle: player.apiProps?.playerStyle,
      };

      player.destroy();
      return result;
    };

    return {
      defaultStyle: await load("c-default"),
      legacyStyle: await load("c-standard"),
    };
  });

  expect(state).toEqual({
    defaultStyle: {
      playerStyle: "default",
      video: true,
      initialPlayerStyle: undefined,
      apiPlayerStyle: "default",
    },
    legacyStyle: {
      playerStyle: "video",
      video: true,
      initialPlayerStyle: undefined,
      apiPlayerStyle: "standard",
    },
  });
});

// S-9197. The bar has to fit whatever it is given: once the planner has folded
// everything else, the time folds into the slider rather than push Chat off
// the edge. The AI-voice disclosure is a transparency notice, so it wraps
// rather than being cut off. And the text follows the reader's own default
// font size, set here the way the browser's font settings set it.
// Run in the page: whether everything in the bar is inside its padding box
// on both sides (the bar overflows at its left in a right-to-left page), and
// nothing in the title column, such as the time, runs out of the column into
// the controls. Boxes with no size are not displayed and reach nowhere.
const measureFit = () => {
  const reachesPast = (elements, start, end) => [...elements].some((element) => {
    const rect = element.getBoundingClientRect();
    return (rect.width || rect.height) && (rect.left < start - 0.5 || rect.right > end + 0.5);
  });

  const bar = document.querySelector(".default-player .bar");
  const box = bar.getBoundingClientRect();
  const style = getComputedStyle(bar);
  const column = bar.querySelector(".title-col").getBoundingClientRect();
  const rows = [...bar.querySelectorAll(".title-col .title-row, .title-col .progress-row")];

  const root = document.querySelector(".default-player").getBoundingClientRect();
  const caption = document.querySelector(".default-player .caption");

  return {
    barFits: !reachesPast(bar.children, box.left + parseFloat(style.paddingLeft), box.right - parseFloat(style.paddingRight))
      && !rows.some((row) => reachesPast(row.children, column.left, column.right)),
    captionFits: !caption || !reachesPast(caption.querySelectorAll("*"), root.left, root.right),
  };
};

test("default player narrow width and text size behaviour", async ({ page, browserName }) => {
  test.skip(browserName !== "chromium", "The reader's default font size is set through the Chrome DevTools Protocol.");

  const cdp = await page.context().newCDPSession(page);
  const disclosureText = "This article is narrated using an AI-generated voice.";
  await page.addScriptTag({ content: `window.measureFit = ${measureFit.toString()};` });

  const check = async (font, width, playbackState, { direction = "ltr", props = {} } = {}) => await page.evaluate(async ([font, width, playbackState, direction, props, audio, disclosureText]) => {
    BeyondWords.Player.destroyAll();
    const player = new BeyondWords.Player({ target: ".beyondwords-player" });
    Object.assign(player, {
      playerStyle: "default",
      widgetStyle: "none",
      embedMode: "audio-agent",
      agentId: "agent_test",
      disclosureText,
      content: [{ title: "A reasonable length podcast title", audio }],
      duration: 412,
      currentTime: 65,
      playbackState,
      ...props,
    });
    player.target.style.maxWidth = `${width}px`;
    player.target.style.direction = direction;

    await document.fonts.ready;
    await new Promise((resolve) => setTimeout(resolve, 400));

    // How much of the disclosure is on screen, against the width its text
    // needs on one line in its own font. An ellipsis or a clip would leave
    // words off; wrapping only drops the space at each line break.
    const disclosure = document.querySelector(".default-player .caption-text");
    let lines = [];
    let disclosureWhole = true;
    if (disclosure) {
      const style = getComputedStyle(disclosure);
      const context = document.createElement("canvas").getContext("2d");
      context.font = `${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
      context.letterSpacing = style.letterSpacing;
      const needed = context.measureText(disclosure.textContent).width;
      const space = context.measureText(" ").width;
      lines = [...disclosure.getClientRects()];
      disclosureWhole = lines.reduce((sum, rect) => sum + rect.width, 0) + space * (lines.length - 1) >= needed - 1.5;
    }

    const bar = document.querySelector(".default-player .bar");
    const time = bar.querySelector(".time:not(.visually-hidden)");
    const size = (element) => element && parseFloat(getComputedStyle(element).fontSize);
    const attribution = document.querySelector(".default-player .caption > .caption-link");
    const advertLink = bar.querySelector(".advert-link");

    const result = {
      where: `${playbackState} ${direction} at ${width}px with ${font}px text`,
      ...window.measureFit(),
      disclosureWhole,
      disclosureLines: lines.length,
      attributionBelow: !!lines.length && attribution.getBoundingClientRect().top >= lines.at(-1).bottom - 1,
      // How far a wrapped attribution sits below the disclosure: a focused
      // link's ring reaches 4px out.
      attributionGap: lines.length ? attribution.getBoundingClientRect().top - document.querySelector(".default-player .caption-left").getBoundingClientRect().bottom : null,
      captionHeight: document.querySelector(".default-player .caption").getBoundingClientRect().height,
      time: !!time,
      timeSize: size(time),
      captionSize: size(disclosure),
      titleSize: size(bar.querySelector(".title")),
      speed: !!bar.querySelector(".speed-button"),
      advertLinkWidth: advertLink?.getBoundingClientRect().width,
    };

    player.target.style.direction = "";
    return result;
  }, [font, width, playbackState, direction, props, audio, disclosureText]);

  for (const font of [16, 24, 32]) {
    await cdp.send("Page.setFontSizes", { fontSizes: { standard: font, fixed: 13 } });
    const scale = font / 16;

    for (const width of [200, 254, 320, 480]) {
      for (const [playbackState, direction] of [["stopped", "ltr"], ["playing", "ltr"], ["playing", "rtl"]]) {
        const result = await check(font, width, playbackState, { direction });

        expect(result.barFits, `the bar fits: ${result.where}`).toEqual(true);
        expect(result.captionFits, `the caption stays inside the player: ${result.where}`).toEqual(true);
        expect(result.disclosureWhole, `the disclosure is all there: ${result.where}`).toEqual(true);
        expect(result.captionSize, `the caption follows the text size: ${result.where}`).toEqual(10 * scale);
        if (result.time) { expect(result.timeSize, `the time follows the text size: ${result.where}`).toEqual(11 * scale); }
        if (result.titleSize) { expect(result.titleSize, `the title follows the text size: ${result.where}`).toEqual(14 * scale); }
      }
    }
  }

  await cdp.send("Page.setFontSizes", { fontSizes: { standard: 16, fixed: 13 } });

  // At the usual size the time only folds when it has to: the column gives up
  // its floor first.
  expect((await check(16, 320, "playing")).time, "kept where it fits").toEqual(true);
  expect((await check(16, 254, "playing")).time, "kept once the column gives up its floor").toEqual(true);
  expect((await check(16, 200, "playing")).time, "folded once nothing else is left").toEqual(false);

  // A time over an hour long can need more than the column's estimate. Speed
  // folds for it, leaving the shorter remaining time, rather than the time
  // going while speed stays.
  const hourLong = await check(16, 456, "playing", { props: { duration: 7200, currentTime: 3900 } });
  expect(hourLong.barFits, "an hour-long time fits").toEqual(true);
  expect(hourLong.time, "an hour-long time is kept").toEqual(true);
  expect(hourLong.speed, "speed folds for it").toEqual(false);

  // An advert's link keeps a couple of characters: the time folds first.
  const advert = await check(16, 198, "playing", { props: { adverts: [{ clickThroughUrl: "https://example.com", audio }], advertIndex: 0, duration: 15, currentTime: 3 } });
  expect(advert.advertLinkWidth, "the advert link is not squeezed to nothing").toBeGreaterThan(20);

  // The disclosure wraps rather than truncates, beside the attribution while
  // it has about 20 characters of room, and above it once it does not.
  const wide = await check(16, 480, "stopped");
  const middle = await check(16, 320, "stopped");
  const narrow = await check(16, 200, "stopped");
  expect(wide.attributionBelow, "the attribution shares the disclosure's line when wide").toEqual(false);
  expect(middle.disclosureLines, "the disclosure wraps beside the attribution").toBeGreaterThan(1);
  expect(middle.attributionBelow, "the attribution stays beside a wrapped disclosure").toEqual(false);
  expect(narrow.disclosureLines, "the disclosure wraps").toBeGreaterThan(1);
  expect(narrow.attributionBelow, "the attribution has its own line when narrow").toEqual(true);
  expect(narrow.attributionGap, "far enough below for a focus ring").toBeGreaterThanOrEqual(3.5);

  // With no disclosure, the attribution is the caption's only line, however
  // narrow the player and large the text.
  await cdp.send("Page.setFontSizes", { fontSizes: { standard: 32, fixed: 13 } });
  const logoOnly = { props: { disclosureText: null } };
  const logoOnlyWide = await check(32, 480, "stopped", logoOnly);
  const logoOnlyNarrow = await check(32, 254, "stopped", logoOnly);
  expect(logoOnlyNarrow.captionFits, "a logo-only caption stays inside the player").toEqual(true);
  expect(logoOnlyNarrow.captionHeight, "a logo-only caption keeps one line").toEqual(logoOnlyWide.captionHeight);
  await cdp.send("Page.setFontSizes", { fontSizes: { standard: 16, fixed: 13 } });
});

test("default player keeps keyboard focus as its bar refits", async ({ page }) => {
  const setUp = async (currentTime) => page.evaluate(async ([currentTime, audio]) => {
    BeyondWords.Player.destroyAll();
    const player = new BeyondWords.Player({ target: ".beyondwords-player" });
    Object.assign(player, {
      playerStyle: "default",
      widgetStyle: "none",
      embedMode: "audio-agent",
      agentId: "agent_test",
      content: [{ title: "A reasonable length podcast title", audio }],
      duration: 7200,
      currentTime,
      playbackState: "playing",
    });
    player.target.style.maxWidth = "456px";
    await document.fonts.ready;
    await new Promise((resolve) => setTimeout(resolve, 400));
  }, [currentTime, audio]);

  const tickTo = async (selector, currentTime) => page.evaluate(async ([selector, currentTime]) => {
    const focused = document.querySelector(`.default-player .bar ${selector}`);
    focused.focus();
    BeyondWords.Player.instances()[0].currentTime = currentTime;
    await new Promise((resolve) => setTimeout(resolve, 300));

    const active = document.activeElement;
    return { same: active === focused, options: !!active?.matches(".default-player .bar .options"), speed: !!document.querySelector(".default-player .bar .speed-button") };
  }, [selector, currentTime]);

  // An hour into two hours, speed has had to fold into Options to make room
  // for the time. The time's digits changing does not rebuild the bar.
  await setUp(3600);
  const ticked = await tickTo(".options", 3601);
  expect(ticked.speed, "speed is folded").toEqual(false);
  expect(ticked.same, "Options keeps focus as the time ticks").toEqual(true);

  // When the time grows to an hour and speed folds while it has focus, focus
  // follows it into Options.
  await setUp(3598);
  const folded = await tickTo(".speed-button", 3600);
  expect(folded.speed, "speed folds at 1:00:00").toEqual(false);
  expect(folded.options, "focus moves to Options").toEqual(true);

  await page.evaluate(() => { document.querySelector(".beyondwords-player").style.maxWidth = ""; });
});

test("default player bar fit is not thrown by the host page", async ({ page }) => {
  await page.addScriptTag({ content: `window.measureFit = ${measureFit.toString()};` });

  const check = async (width, { hostStyle = "", hiddenFirst = false, hiddenUpdate = null, holdAnimating = false, props = {} } = {}) => await page.evaluate(async ([width, hostStyle, hiddenFirst, hiddenUpdate, holdAnimating, props, audio]) => {
    const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

    BeyondWords.Player.destroyAll();
    const target = document.querySelector(".beyondwords-player");
    target.setAttribute("style", `max-width: ${holdAnimating ? width + 1 : width}px; ${hostStyle}`);
    if (hiddenFirst) { target.style.display = "none"; }

    const player = new BeyondWords.Player({ target });
    Object.assign(player, {
      playerStyle: "default",
      widgetStyle: "none",
      embedMode: "audio-agent",
      agentId: "agent_test",
      content: [{ title: "A reasonable length podcast title", audio }],
      duration: 412,
      currentTime: 65,
      playbackState: "playing",
      ...props,
    });

    await document.fonts.ready;
    await wait(400);

    if (hiddenFirst) {
      target.style.display = "";
      await wait(400);
    }

    // Hidden, then changed so the bar is fitted again while it has no box,
    // as in a collapsed section, then shown at the same width.
    if (hiddenUpdate) {
      target.style.display = "none";
      await wait(100);
      Object.assign(player, hiddenUpdate);
      await wait(200);
      target.style.display = "";
      await wait(400);
    }

    // The root skips the style reset while it animates, which for an inline
    // player is about one frame: too short to catch reliably. Hold it there
    // and resize, so the fold plan is made while it is animating.
    const root = document.querySelector(".default-player");
    let rootFontSize;
    if (holdAnimating) {
      root.classList.add("animating");
      rootFontSize = getComputedStyle(root).fontSize;
      target.style.maxWidth = `${width}px`;
      await wait(250);
    }

    const bar = document.querySelector(".default-player .bar");
    const caption = document.querySelector(".default-player .caption");
    const result = {
      ...window.measureFit(),
      rootFontSize,
      speed: !!bar?.querySelector(".speed-button"),
      time: !!bar?.querySelector(".time:not(.visually-hidden)"),
      timeStatus: bar?.querySelector(".time[role=status]")?.textContent ?? null,
      captionHeight: caption?.getBoundingClientRect().height,
    };

    root.classList.remove("animating");
    target.setAttribute("style", "");
    return result;
  }, [width, hostStyle, hiddenFirst, hiddenUpdate, holdAnimating, props, audio]);

  // The host's text size is not the reader's: the player plans its bar the
  // same way whatever text the host sets, even while it is animating.
  const plain = await check(460, { holdAnimating: true });
  for (const hostStyle of ["font-size: 20px", "font-size: 14px", "font: 20px monospace"]) {
    const result = await check(460, { holdAnimating: true, hostStyle });
    expect(result.rootFontSize, `the player's own text size under ${hostStyle}`).toEqual(plain.rootFontSize);
    expect(result.speed, `the fold plan under ${hostStyle}`).toEqual(plain.speed);
  }
  expect((await check(440, { holdAnimating: true, hostStyle: "font-size: 14px" })).speed, "a smaller host font at 440px").toEqual((await check(440, { holdAnimating: true })).speed);

  // A page scaled down by a transform or zoom has room for the same bar.
  // CI's Chromium 120 predates standardized CSS zoom (Chrome 128), where rects
  // and padding are both unzoomed, so there only the transform check bites.
  expect((await check(512, { hostStyle: "transform: scale(0.8); transform-origin: 0 0" })).time, "a transform").toEqual(true);
  expect((await check(512, { hostStyle: "zoom: 0.8" })).time, "a zoom").toEqual(true);

  // A right-to-left page overflows at the bar's left, which is checked too.
  const rtl = await check(230, { hostStyle: "direction: rtl" });
  expect(rtl.barFits, "a right-to-left page").toEqual(true);
  expect(rtl.time, "folds like a left-to-right one").toEqual((await check(230)).time);

  // A player that was hidden when it was set up is fitted once it is shown.
  // 600px is the component's initial width, the one width at which showing
  // it does not otherwise trigger a fresh fit.
  expect((await check(600, { hiddenFirst: true })).time, "shown after being hidden").toEqual(true);
  // Changed while hidden to an hour-long time that needs more room once shown:
  // the time is kept (it was not folded while hidden) and speed folds for it
  // (the bar is fitted again once it has a size).
  const changedWhileHidden = await check(456, { hiddenUpdate: { duration: 7200, currentTime: 3900 } });
  expect(changedWhileHidden.time, "shown after changing while hidden: the time").toEqual(true);
  expect(changedWhileHidden.speed, "shown after changing while hidden: speed").toEqual(false);
  expect(changedWhileHidden.barFits, "shown after changing while hidden: fits").toEqual(true);

  // A folded advert countdown is hidden from view but still announced.
  const advert = await check(180, { props: { adverts: [{ clickThroughUrl: "https://example.com", audio }], advertIndex: 0, duration: 15 } });
  expect(advert.time, "the advert's time is folded").toEqual(false);
  expect(advert.timeStatus, "and still announced").toContain("left");

  // A linked disclosure is as tall without the attribution as with it.
  const linked = { disclosureText: "Narrated by an AI voice.", disclosureLink: "https://example.com" };
  const withLogo = await check(512, { props: { ...linked, logoIconEnabled: true } });
  const withoutLogo = await check(512, { props: { ...linked, logoIconEnabled: false } });
  expect(withoutLogo.captionHeight, "the caption's height").toEqual(withLogo.captionHeight);
});

const playback = async (page) => page.evaluate(() => BeyondWords.Player.instances()[0].playbackState);

const waitForStylesToLoad = async (page) => {
  await page.evaluate(async () => {
    await new Promise(resolve => {
      setInterval(() => BeyondWords.Player._styleLoaded && resolve(), 100);
    });
  });
};
