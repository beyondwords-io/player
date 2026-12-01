import { test, expect } from "@playwright/test";
import stubAuthService from "../support/stubAuthService";

// A control can be perfectly rendered, perfectly labelled, and still not be
// clickable, because something invisible is on top of it. Screenshots cannot see
// that and axe does not look for it: the .icon-button touch floor once resolved
// against the whole bar and swallowed every click on it, including pause.
//
// So for every control, ask the browser what it would actually hit.
//
// The title says accessibility on purpose: that is what ./bin/test_accessibility
// and the CI step grep for, and target size and operability are what this checks.
test("default player pointer target accessibility", async ({ page }) => {
  await page.goto("http://localhost:8000");

  await waitForStylesToLoad(page);
  await resetPlayerProps(page);

  const audio = [{ id: 123, url: "http://example.com/audio.mp3", contentType: "audio/mpeg", duration: 30 }];

  // The summary variant is what puts the Version menu in the bar.
  const singleItem = [{ title: "A reasonable length podcast title", audio, summarization: { audio, video: [] } }];
  const playlistItems = [singleItem[0], { title: "Another playlist item", audio }, { title: "A third item", audio }];
  const advert = [{ clickThroughUrl: "https://example.com", audio }];

  const base = {
    playerStyle: "default",
    widgetStyle: "none",
    widgetPosition: null,
    embedMode: "audio-agent",
    agentId: "agent_test",
    theme: "light",
    radius: 8,
    agentQuestionsLimit: null,
    agentVoiceSecondsLimit: null,
    adverts: [],
    advertIndex: -1,
    duration: 30,
    currentTime: 10,
    contentIndex: 0,
    content: singleItem,
    playbackState: "playing",
  };

  // The states that put different controls in the bar, and the widths that fold
  // them into the overflow menu. Every control that appears is checked, so this
  // covers the transport, progress, skips, speed, queue, chat, menus and the
  // caption row without naming them.
  const states = [
    { name: "stopped", params: { ...base, playbackState: "stopped" } },
    { name: "playing", params: base },
    { name: "playing, audio only", params: { ...base, embedMode: "audio" } },
    { name: "playing a playlist", params: { ...base, content: playlistItems } },
    { name: "playing an advert", params: { ...base, adverts: advert, advertIndex: 0, duration: 15 } },
    { name: "playing, preview access", params: { ...base, segmentLimit: 2 } },
  ];

  for (const width of [512, 360]) {
    for (const { name, params } of states) {
      const problems = await surveyControls(page, params, width);

      expect(problems, `${name} at ${width}px`).toEqual([]);
      process.stdout.write(".");
    }
  }

  // And the whole point: the button labelled pause has to pause.
  await surveyControls(page, base, 512);

  const transport = await page.locator(".default-player button[aria-label='Pause audio']").boundingBox();
  await page.mouse.click(transport.x + transport.width / 2, transport.y + transport.height / 2);
  await page.waitForTimeout(200);

  expect(await page.evaluate(() => BeyondWords.Player.instances()[0].playbackState)).toEqual("paused");
  expect(await page.locator(".default-player .menu").count()).toEqual(0);

  // A menu has to be reachable, and dismissable from the control that opened it.
  // Docked at the bottom of the window it has to open upwards, or its items are
  // laid out past the edge of the screen where nothing can click them.
  for (const { name, params } of [
    { name: "inline", params: { ...base, playbackState: "stopped", variants: ["article", "summary"] } },
    { name: "bottom widget", params: { ...base, widgetStyle: "default", widgetPosition: "center", variants: ["article", "summary"] } },
  ]) {
    await surveyControls(page, params, 512);

    const trigger = await menuTrigger(page);
    expect(trigger, `${name} has a menu trigger`).toBeTruthy();

    await page.mouse.click(trigger.x + trigger.width / 2, trigger.y + trigger.height / 2);
    await page.waitForTimeout(250);

    expect(await menuProblems(page), `${name} menu items`).toEqual([]);

    await page.mouse.click(trigger.x + trigger.width / 2, trigger.y + trigger.height / 2);
    await page.waitForTimeout(250);

    expect(await page.locator(".default-player .menu").count(), `${name} menu closes from its trigger`).toEqual(0);
    process.stdout.write(".");
  }
});

// A call replaces the composer with a strip: the agent's orb, what is
// happening, the time left, the mic toggle and End. The label is the only part
// allowed to give way, so at the narrowest width every control in the strip
// still has to be on the player and reachable, whatever the strip is saying.
test("default player call strip pointer target accessibility", async ({ page }) => {
  await stubAuthService(page);
  await page.goto("http://localhost:8000");

  await waitForStylesToLoad(page);
  await page.evaluate(() => {
    window.__elevenLabsClientStub = {
      Conversation: {
        startSession: async (config) => {
          window.__callConfig = config;
          setTimeout(() => config.onStatusChange?.({ status: "connected" }), 20);
          return { sendUserMessage: () => {}, sendUserActivity: () => {}, setMicMuted: () => {}, endSession: async () => {} };
        },
      },
    };
  });

  const audio = [{ id: 123, url: "http://example.com/audio.mp3", contentType: "audio/mpeg", duration: 30 }];

  for (const embedMode of ["agent", "audio-agent"]) {
    for (const width of [512, 360]) {
      await page.evaluate(async ([embedMode, audio]) => {
        BeyondWords.Player.destroyAll();
        const player = new BeyondWords.Player({ target: ".beyondwords-player" });

        // A voice allowance puts the time-left counter in the strip too.
        Object.assign(player, {
          playerStyle: "default",
          widgetStyle: "none",
          embedMode,
          agentId: "agent_test",
          agentQuestionsLimit: null,
          agentVoiceSecondsLimit: 600,
          content: [{ title: "A reasonable length podcast title", audio }],
        });

        await document.fonts.ready;
        await new Promise((resolve) => setTimeout(resolve, 300));
      }, [embedMode, audio]);

      await page.evaluate((width) => {
        BeyondWords.Player.instances()[0].target.style.maxWidth = `${width}px`;
      }, width);

      const chat = page.locator(".default-player .chat-button");
      if (await chat.count()) { await chat.click(); }

      await page.locator(".default-player .composer .voice").click();
      await page.waitForFunction(() => document.querySelector(".default-player .strip .mic"), null, { timeout: 3000 });

      for (const [state, act] of [
        ["listening", async () => {}],
        ["talking", async () => page.evaluate(() => window.__callConfig.onModeChange({ mode: "speaking" }))],
        ["talking, muted", async () => page.locator(".default-player .strip .mic").click()],
        ["listening, muted", async () => page.evaluate(() => window.__callConfig.onModeChange({ mode: "listening" }))],
      ]) {
        await act();
        await page.waitForTimeout(100);

        expect(await stripProblems(page), `${embedMode}, ${state} at ${width}px`).toEqual([]);
        process.stdout.write(".");
      }

      await page.locator(".default-player .strip .pill:not(.mic)").click();
    }
  }

  // German's Mute and Unmute are long. On a phone the pill keeps only its icon
  // and its words become its label, and the strip still fits.
  await page.evaluate(async (audio) => {
    BeyondWords.Player.destroyAll();
    const player = new BeyondWords.Player({ target: ".beyondwords-player" });
    Object.assign(player, {
      playerStyle: "default", widgetStyle: "none", embedMode: "agent", agentId: "agent_test", playerLanguage: "de",
      agentQuestionsLimit: null, agentVoiceSecondsLimit: 600, content: [{ title: "A title", audio }],
    });
    player.target.style.maxWidth = "320px";
    await document.fonts.ready;
    await new Promise((resolve) => setTimeout(resolve, 300));
  }, audio);

  await page.locator(".default-player .composer .voice").click();
  await page.waitForFunction(() => document.querySelector(".default-player .strip .mic"), null, { timeout: 3000 });

  const mic = page.locator(".default-player .strip .mic");
  for (const label of ["Stummschalten", "Ton einschalten"]) {
    if (label === "Ton einschalten") { await mic.click(); }
    await page.waitForTimeout(150);

    expect(await mic.getAttribute("aria-label"), "its words become its label").toEqual(label);
    expect((await mic.textContent()).trim(), "and leave the pill").toEqual("");
    expect(await stripProblems(page), `German at 320px: ${label}`).toEqual([]);
  }
});

// The strip's controls are pills and discs, so their corners are not theirs:
// sample the centre and the middle of each edge, which are inside any of them.
// The Mute pill is shorter than a fingertip, so its 44px floor is sampled too,
// just above and below it, and on every side once it is down to its icon:
// nothing else may take those presses.
const stripProblems = async (page) => await page.evaluate(() => {
  const strip = document.querySelector(".default-player .strip");
  const style = getComputedStyle(strip);
  const bounds = strip.getBoundingClientRect();
  const left = bounds.left + parseFloat(style.paddingLeft);
  const right = bounds.right - parseFloat(style.paddingRight);
  const problems = [];

  const hits = (control, x, y) => {
    const hit = document.elementFromPoint(Math.round(x), Math.round(y));
    return hit === control || control.contains(hit);
  };

  strip.querySelectorAll("button, .counter").forEach((control) => {
    const box = control.getBoundingClientRect();
    const name = control.getAttribute("aria-label") || control.textContent.trim();
    if (box.left < left - 0.5 || box.right > right + 0.5) { problems.push(`${name} runs into the strip's padding`); }
    if (box.width < 1) { problems.push(`${name} was squeezed out`); }
    if (control.tagName !== "BUTTON") { return; }

    const { x, y, width, height } = box;
    [
      ["centre", x + width / 2, y + height / 2],
      ["left edge", x + 3, y + height / 2],
      ["right edge", x + width - 3, y + height / 2],
      ["top edge", x + width / 2, y + 3],
      ["bottom edge", x + width / 2, y + height - 3],
    ].forEach(([at, px, py]) => {
      if (!hits(control, px, py)) { problems.push(`${name}: its ${at} is covered`); }
    });
  });

  const mic = strip.querySelector(".mic");
  const box = mic.getBoundingClientRect();
  const iconOnly = mic.classList.contains("compact");
  if ((iconOnly ? box.width + 16 : box.width) < 44 || box.height + 16 < 44) { problems.push(`the mic's floor is under 44px`); }

  [
    ["above", box.x + box.width / 2, box.y - 6],
    ["below", box.x + box.width / 2, box.bottom + 6],
    ...(iconOnly ? [
      ["left", box.x - 6, box.y + box.height / 2],
      ["right", box.right + 6, box.y + box.height / 2],
    ] : []),
  ].forEach(([at, px, py]) => {
    if (!hits(mic, px, py)) { problems.push(`the mic's floor ${at} it is taken by something else`); }
  });

  return problems;
});

// The video treatment has no bar: the same controls sit over the picture and
// fade out, and the picture itself is the play/pause target. So the overlay has
// to stop taking presses when it is invisible, and start again when it is not.
test("default player video pointer target accessibility", async ({ page, hasTouch }) => {
  await page.goto("http://localhost:8000");

  await waitForStylesToLoad(page);
  await resetPlayerProps(page);
  await showVideo(page);

  const frame = await page.locator(".default-player .video-frame").boundingBox();
  expect(Math.round(frame.height), "the frame holds the video's aspect ratio").toEqual(Math.round(frame.width * 9 / 16));

  // Invisible overlay: the picture takes the press, so the video plays.
  expect(await overlayState(page)).toEqual({ visible: false, hittable: [], pressAt85Percent: "frame-box" });

  // Hovering reveals it, and then every control has to work.
  await page.mouse.move(frame.x + frame.width / 2, frame.y + frame.height / 2);
  await page.waitForTimeout(400);

  const revealed = await overlayState(page);
  expect(revealed.visible).toEqual(true);
  expect(revealed.hittable.length, "controls are clickable once revealed").toBeGreaterThan(2);
  expect(await surveyControls(page, {}, 512)).toEqual([]);

  const maximize = await page.locator(".default-player button[aria-label='Maximize video']").boundingBox();
  await page.mouse.click(maximize.x + maximize.width / 2, maximize.y + maximize.height / 2);
  await page.waitForTimeout(200);

  expect(await page.evaluate(() => window.__pressed), "a real click reaches the maximize button").toContain("PressedMaximize");

  // Fullscreen fills the screen. The track shares a row with transport and
  // Chat, so it need not occupy half of a phone's viewport; verify seeking
  // and that each control stays inside the picture instead.
  const fullscreen = await enterFullScreen(page);
  expect(fullscreen.frame, "the frame fills the fullscreen viewport").toEqual(fullscreen.viewport);
  expect(fullscreen.seekWidth, "the seek track has a width in fullscreen").toBeGreaterThan(0);
  expect(fullscreen.controlsWithinFrame, "the controls sit over the picture").toEqual(true);

  const track = page.locator(".default-player .controls [role='slider']");
  for (const ratio of [0.25, 0.75]) {
    // Pausing keeps the overlay visible while testing a touch-only device.
    await page.evaluate(() => {
      BeyondWords.Player.instances()[0].playbackState = "paused";
      window.__pressed = [];
    });
    const box = await track.boundingBox();
    const position = { x: box.width * ratio, y: box.height / 2 };
    if (hasTouch) { await track.tap({ position }); }
    else { await track.click({ position }); }

    // Pointer coordinates can round to a pixel on a narrow mobile track.
    await expect.poll(() => page.evaluate(() => BeyondWords.Player.instances()[0].currentTime))
      .toBeCloseTo(30 * ratio, 0);
    expect(await page.evaluate(() => window.__pressed)).toContain("PressedProgressBar");
    expect(await page.evaluate(() => BeyondWords.Player.instances()[0].isFullScreen)).toBe(true);
  }
});

// The widget's geometry has three ways to go wrong that no screenshot covers:
// the sliding video is positioned by MediaElement while its frame is positioned
// by DefaultInterface, the margin string feeds CSS in two shapes, and a closing
// widget hangs around for its fade.
test("default player widget geometry accessibility", async ({ page }) => {
  await page.goto("http://localhost:8000");

  await waitForStylesToLoad(page);
  await resetPlayerProps(page);

  // The picture must sit exactly behind the frame that takes its presses.
  const geometry = await page.evaluate(async () => {
    const audio = [{ id: 1, url: "http://example.com/a.mp3", contentType: "audio/mpeg", duration: 60 }];
    const video = [{ id: 2, url: "http://example.com/a.mp4", contentType: "video/mp4", duration: 60, videoSize: { name: "16:9", width: 1280, height: 720 } }];

    const player = BeyondWords.Player.instances()[0];
    Object.assign(player, {
      playerStyle: "default", video: true, embedMode: "audio", widgetStyle: "default", widgetPosition: "auto",
      showBottomWidget: true, content: [{ title: "A video", audio, video }],
      loadedMedia: { ...video[0], format: "video" },
      playbackState: "playing", duration: 60, currentTime: 5,
    });
    window.scrollTo(0, 99999);
    await new Promise((resolve) => setTimeout(resolve, 500));

    const frame = document.querySelector(".default-player.fixed .frame-box").getBoundingClientRect();
    const media = document.querySelector(".media-element.behind-sliding-widget").getBoundingClientRect();
    const overlap = Math.max(0, Math.min(frame.right, media.right) - Math.max(frame.left, media.left))
      * Math.max(0, Math.min(frame.bottom, media.bottom) - Math.max(frame.top, media.top));

    return Math.round(100 * overlap / (frame.width * frame.height));
  });

  expect(geometry, "the sliding video sits behind its frame").toBeGreaterThanOrEqual(95);

  // Any margin string the manifest offers must still anchor the bar to the
  // bottom edge: a multi-part value used to void the bottom declaration and
  // leave the widget at its static position.
  for (const margin of ["16px", "32px 16px", "10px 20px 30px 40px"]) {
    const anchored = await page.evaluate(async (margin) => {
      const audio = [{ id: 1, url: "http://example.com/a.mp3", contentType: "audio/mpeg", duration: 60 }];

      BeyondWords.Player.destroyAll();
      const player = new BeyondWords.Player({ target: ".beyondwords-player" });
      Object.assign(player, {
        playerStyle: "default", widgetStyle: "default", widgetPosition: "center", widgetMargin: margin,
        showBottomWidget: true, content: [{ title: "A", audio }], playbackState: "playing", duration: 60, currentTime: 5,
      });
      window.scrollTo(0, 99999);
      await new Promise((resolve) => setTimeout(resolve, 400));

      const rect = document.querySelector(".default-player.fixed").getBoundingClientRect();
      return window.innerHeight - rect.bottom;
    }, margin);

    expect(anchored, `widgetMargin "${margin}" keeps the bar at the bottom edge`).toBeLessThanOrEqual(64);
    expect(anchored, `widgetMargin "${margin}" leaves the margin gap`).toBeGreaterThanOrEqual(0);
  }

  // A closing widget must take no presses while it fades out.
  const closing = await page.evaluate(async () => {
    const player = BeyondWords.Player.instances()[0];
    await new Promise((resolve) => setTimeout(resolve, 100));

    const widget = document.querySelector(".default-player.fixed");
    const pause = [...widget.querySelectorAll("button")].find((b) => (b.getAttribute("aria-label") || "").includes("Pause"));
    const r = pause.getBoundingClientRect();

    player.showBottomWidget = false;
    await new Promise((resolve) => setTimeout(resolve, 40));

    const hit = document.elementFromPoint(Math.round(r.x + r.width / 2), Math.round(r.y + r.height / 2));
    const stillThere = document.querySelector(".default-player.fixed");

    return {
      fading: !!stillThere,
      hitsWidget: !!stillThere && stillThere.contains(hit),
    };
  });

  if (closing.fading) {
    expect(closing.hitsWidget, "a press during the fade goes to the page, not the dead widget").toEqual(false);
  }
});



const showVideo = async (page) => await page.evaluate(async () => {
  const player = BeyondWords.Player.instances()[0];
  const videoSize = { name: "16:9", width: 1280, height: 720 };
  const audio = [{ id: 1, url: "http://example.com/a.mp3", contentType: "audio/mpeg", duration: 30 }];
  const video = [{ id: 2, url: "http://example.com/a.mp4", contentType: "video/mp4", duration: 30, videoSize }];

  window.__pressed = [];
  player.addEventListener("<any>", (event) => window.__pressed.push(event.type));

  Object.assign(player, {
    playerStyle: "default", video: true, widgetStyle: "none", widgetPosition: null, embedMode: "audio-agent", agentId: "agent_test",
    content: [{ title: "A video article", audio, video }],
    playbackState: "playing", duration: 30, currentTime: 10,
    // What the media element would report once a video source had loaded.
    loadedMedia: { id: 2, url: "http://example.com/a.mp4", contentType: "video/mp4", duration: 30, format: "video", videoSize },
  });

  await new Promise((resolve) => setTimeout(resolve, 400));
});

const overlayState = async (page) => await page.evaluate(() => {
  const frame = document.querySelector(".default-player .video-frame");
  const controls = frame.querySelector(".controls");

  const hittable = [...controls.querySelectorAll("button, [role='slider']")].filter((el) => {
    const r = el.getBoundingClientRect();
    if (!r.width || !r.height) { return false; }

    const hit = document.elementFromPoint(Math.round(r.x + r.width / 2), Math.round(r.y + r.height / 2));
    return hit === el || el.contains(hit);
  }).map((el) => el.getAttribute("aria-label"));

  // Pressing the picture is how playback toggles, so a press below the middle
  // has to reach the frame rather than the title or the time.
  const r = frame.getBoundingClientRect();
  const below = document.elementFromPoint(Math.round(r.x + r.width / 2), Math.round(r.y + r.height * 0.85));

  return {
    visible: controls.classList.contains("visible"),
    hittable,
    pressAt85Percent: (below?.className || "").toString().split(" ")[0],
  };
});

const enterFullScreen = async (page) => await page.evaluate(async () => {
  const player = BeyondWords.Player.instances()[0];

  // Headless cannot really go fullscreen, so apply what the browser's
  // :fullscreen rules would apply to the element. They are UA !important
  // declarations, which is why these have to be important too.
  player.target.setAttribute("style", [
    "position: fixed", "inset: 0", "margin: 0", "max-width: none",
    "width: 100%", "height: 100%", "z-index: 2147483647",
  ].map((declaration) => `${declaration} !important`).join("; "));

  player.target.classList.add("maximized");
  player.isFullScreen = true;

  await new Promise((resolve) => setTimeout(resolve, 400));

  const frame = document.querySelector(".default-player .video-frame").getBoundingClientRect();
  const controls = document.querySelector(".default-player .controls").getBoundingClientRect();
  const track = document.querySelector(".default-player .controls [role='slider']");

  return {
    viewport: { width: window.innerWidth, height: window.innerHeight },
    frame: { width: Math.round(frame.width), height: Math.round(frame.height) },
    seekWidth: track ? Math.round(track.getBoundingClientRect().width) : 0,
    controlsWithinFrame: [controls, ...Array.from(document.querySelectorAll(".default-player .controls button, .default-player .controls [role='slider']"), el => el.getBoundingClientRect())]
      .every(box => box.left >= frame.left - 1 && box.right <= frame.right + 1 && box.top >= frame.top - 1 && box.bottom <= frame.bottom + 1),
  };
});

const menuTrigger = async (page) => await page.evaluate(() => {
  const root = document.querySelector(".default-player.fixed") || document.querySelector(".default-player");

  const trigger = [...root.querySelectorAll("button")].find((el) => (
    el.hasAttribute("aria-expanded") && !/chat/i.test(el.getAttribute("aria-label") || "")
  ));
  if (!trigger) { return null; }

  const r = trigger.getBoundingClientRect();
  return { x: r.x, y: r.y, width: r.width, height: r.height };
});

const menuProblems = async (page) => await page.evaluate(() => {
  const panel = document.querySelector(".default-player .menu");
  if (!panel) { return ["the menu did not open"]; }

  return [...panel.querySelectorAll("button")].flatMap((item) => {
    const r = item.getBoundingClientRect();
    const hit = document.elementFromPoint(Math.round(r.x + r.width / 2), Math.round(r.y + r.height / 2));
    const label = item.textContent.trim().slice(0, 24);

    if (r.bottom > window.innerHeight || r.top < 0) { return [`${label} is laid out off the screen`]; }
    if (hit === item || item.contains(hit)) { return []; }

    return [`${label} is covered by ${hit ? `${hit.tagName}.${(hit.className || "").toString().slice(0, 20)}` : "nothing"}`];
  });
});

// Returns a description of every control the browser would not deliver a click
// to, plus any hit-area expander that grew beyond the control it belongs to.
const surveyControls = async (page, params, width) => {
  return await page.evaluate(async ([params, width]) => {
    const player = BeyondWords.Player.instances()[0];
    Object.entries(params).forEach(([key, value]) => player[key] = value);

    player.target.style.maxWidth = `${width}px`;
    await new Promise((resolve) => setTimeout(resolve, 250));

    const problems = [];
    const controls = [...document.querySelectorAll(".beyondwords-player button, .beyondwords-player [role='button'], .beyondwords-player [role='slider'], .beyondwords-player a[href]")];

    controls.forEach((control) => {
      const box = control.getBoundingClientRect();

      const offScreen = box.bottom < 0 || box.top > window.innerHeight || box.right < 0 || box.left > window.innerWidth;
      if (!box.width || !box.height || offScreen || control.checkVisibility?.() === false) { return; }

      const label = control.getAttribute("aria-label") || control.textContent.trim().slice(0, 24) || control.className.toString().slice(0, 24);

      // The centre and each corner, pulled in far enough to allow for rounding
      // and border radius. Thin progress tracks can be shorter than 6px, so
      // the corner samples must stay inside their actual bounds.
      const insetX = Math.min(3, box.width / 2);
      const insetY = Math.min(3, box.height / 2);
      const points = [
        { at: "centre", x: box.x + box.width / 2, y: box.y + box.height / 2 },
        { at: "top left", x: box.x + insetX, y: box.y + insetY },
        { at: "top right", x: box.right - insetX, y: box.y + insetY },
        { at: "bottom left", x: box.x + insetX, y: box.bottom - insetY },
        { at: "bottom right", x: box.right - insetX, y: box.bottom - insetY },
      ];

      points.forEach(({ at, x, y }) => {
        const hit = document.elementFromPoint(Math.round(x), Math.round(y));
        if (hit === control || control.contains(hit)) { return; }

        const stealer = hit ? `${hit.tagName}[${hit.getAttribute?.("aria-label") || (hit.className || "").toString().slice(0, 24)}]` : "nothing";
        problems.push(`${label}: its ${at} is covered by ${stealer}`);
      });

      // An absolutely positioned ::before or ::after is how the touch floor is
      // added; it must resolve against the control, not an ancestor.
      ["::before", "::after"].forEach((pseudo) => {
        const style = getComputedStyle(control, pseudo);
        if (style.content === "none" || style.position !== "absolute") { return; }

        const grew = parseFloat(style.width) > box.width + 32 || parseFloat(style.height) > box.height + 32;
        if (grew) { problems.push(`${label}: its ${pseudo} is ${style.width} x ${style.height}, but the control is only ${Math.round(box.width)} x ${Math.round(box.height)}`); }
      });
    });

    return problems;
  }, [params, width]);
};

const waitForStylesToLoad = async (page) => {
  await page.evaluate(async () => {
    await new Promise(resolve => {
      setInterval(() => BeyondWords.Player._styleLoaded && resolve(), 100);
      window.disableAnimation = true;
      window.disableMediaLoad = true;
    });
  });
};

const resetPlayerProps = async (page) => {
  await page.evaluate(async () => {
    BeyondWords.Player.destroyAll();
    new BeyondWords.Player({ target: ".beyondwords-player" });
    await document.fonts.ready;
    await new Promise(resolve => setTimeout(resolve, 500));
  });
};
