import { test, expect } from "@playwright/test";

// An intro, an outro and an advert are each separated from what plays next to
// them by a pause, so that one doesn't cut straight into the other. Its length
// is the pauseBetweenMedia setting, which the Player API sets to 0.3s here. The
// pause is counted from when something was last heard, so playback doesn't
// start with one and media that failed to play doesn't add one. Google IMA is
// stubbed: each VAST advert plays for 300ms, or fails like a no-fill when its
// URL says so, and window.whileVastPlays runs 100ms in. The Player API is mocked
// and every clip is generated silence, so nothing touches the network.

const imaStub = `(() => {
  const T = { ADS_MANAGER_LOADED: "loaded", AD_ERROR: "error", STARTED: "started", AD_PROGRESS: "progress", CLICK: "click", PAUSED: "paused", CONTENT_RESUME_REQUESTED: "resume" };
  class Emitter { listeners = {}; addEventListener(type, f) { (this.listeners[type] ||= []).push(f); } emit(type, e) { (this.listeners[type] || []).forEach(f => f(e)); } }

  class AdsManager extends Emitter {
    constructor(url) { super(); this.url = url; }
    init() {} resize() {} resume() {} pause() {} destroy() { this.destroyed = true; }
    start() {
      window.started("vast:" + new URL(this.url).pathname.split("/").pop(), this);
      setTimeout(() => this.destroyed || this.emit(T.STARTED, { getAd: () => ({ getCompanionAds: () => [] }) }), 20);
      setTimeout(() => this.destroyed || window.whileVastPlays?.(), 100);
      setTimeout(() => this.destroyed || (window.stopped(this), this.emit(T.CONTENT_RESUME_REQUESTED, {})), 300);
    }
  }

  class AdsLoader extends Emitter {
    requestAds({ adTagUrl }) {
      const error = { getError: () => ({ getMessage: () => "No ads VAST response", getErrorCode: () => 303 }) };
      const loaded = { getAdsManager: () => new AdsManager(adTagUrl) };
      setTimeout(() => adTagUrl.includes("/no-fill/") ? this.emit(T.AD_ERROR, error) : this.emit(T.ADS_MANAGER_LOADED, loaded), 10);
    }
  }

  window.google = { ima: {
    settings: { setDisableCustomPlaybackForIOS10Plus() {} },
    AdDisplayContainer: class { initialize() {} },
    AdsLoader, AdsRequest: class {}, AdsRenderingSettings: class {},
    AdsManagerLoadedEvent: { Type: T }, AdErrorEvent: { Type: T }, AdEvent: { Type: T },
    CompanionAdSelectionSettings: Object.assign(class {}, { ResourceType: {}, CreativeType: {}, SizeCriteria: {} }),
    ViewMode: { NORMAL: "normal" },
  } };
})();`;

test.beforeEach(async ({ page }) => {
  await page.route(/imasdk\.googleapis\.com/, route => route.fulfill({ contentType: "application/javascript", body: imaStub }));
  await page.goto("http://localhost:8000");
  await waitForStylesToLoad(page);

  await page.evaluate(() => {
    window.disableAnimation = true;
    BeyondWords.Player.destroyAll();
  });
});

test("transition pause behaviour: an intro, a pre-roll, the content, a post-roll and an outro are each a pause apart", async ({ page }) => {
  await loadPlayer(page, { intro: true, outro: true, ads: ["custom:pre-roll", "custom:post-roll"] });

  await pressPlay(page);
  await expectHeard(page, ["intro", "pause", "ad:pre-roll", "pause", "content#0", "pause", "ad:post-roll", "pause", "outro"]);

  // Custom adverts aren't played twice.
  await pressPlay(page);
  await expectHeard(page, ["intro", "pause", "content#0", "pause", "outro"]);
});

test("transition pause behaviour: a mid-roll has a pause on either side", async ({ page }) => {
  await loadPlayer(page, { long: true, ads: ["custom:mid-roll"] });

  await pressPlay(page);
  await expectHeard(page, ["content#0", "pause", "ad:mid-roll", "pause", "content#0"]);
});

test("transition pause behaviour: VAST adverts have the same pauses", async ({ page }) => {
  await loadPlayer(page, { long: true, ads: ["vast:pre-roll", "vast:mid-roll", "vast:post-roll"] });

  await pressPlay(page);
  await expectHeard(page, ["vast:pre-roll", "pause", "content#0", "pause", "vast:mid-roll", "pause", "content#0", "pause", "vast:post-roll"]);
});

test("transition pause behaviour: a post-roll and the outro after it are one pause apart", async ({ page }) => {
  // The content is restored at its end in between, and ends again straight away.
  await loadPlayer(page, { outro: true, ads: ["vast:post-roll"] });

  await pressPlay(page);
  await expectHeard(page, ["content#0", "pause", "vast:post-roll", "pause", "outro"]);
});

test("transition pause behaviour: playback starts without a pause, and neither is there one between playlist items", async ({ page }) => {
  await loadPlayer(page, { content: 2, playlist: true });

  await pressPlay(page);
  await expectHeard(page, ["content#0", "content#1"]);
});

test("transition pause behaviour: an advert between playlist items has a pause on either side", async ({ page }) => {
  // VAST adverts aren't skipped as played media, so the post-roll plays between the items too.
  await loadPlayer(page, { content: 2, playlist: true, ads: ["vast:post-roll"] });

  await pressPlay(page);
  await expectHeard(page, ["content#0", "pause", "vast:post-roll", "pause", "content#1", "pause", "vast:post-roll"]);
});

test("transition pause behaviour: an outro that plays after each playlist item has a pause on either side", async ({ page }) => {
  await loadPlayer(page, { content: 2, playlist: true, outro: "after-each" });

  await pressPlay(page);
  await expectHeard(page, ["content#0", "pause", "outro", "pause", "content#1", "pause", "outro"]);
});

test("transition pause behaviour: an article picked during a post-roll starts after a pause", async ({ page }) => {
  // The first article isn't restored at its end, where it would have to play straight away.
  await loadPlayer(page, { content: 2, long: true, playlist: true, segmentLimit: 1, ads: ["vast:post-roll"] });
  await pressWhileVastPlays(page, { type: "PressedPlaylistItem", index: 1 });

  await pressPlay(page);
  await expectHeard(page, ["content#0", "pause", "vast:post-roll", "pause", "content#1", "pause", "vast:post-roll"]);
});

test("transition pause behaviour: content without media leaves one pause between what plays either side of it", async ({ page }) => {
  await loadPlayer(page, { media: false, intro: true, outro: true, ads: ["custom:pre-roll", "custom:post-roll"] });

  await pressPlay(page);
  await expectHeard(page, ["intro", "pause", "ad:pre-roll", "pause", "ad:post-roll", "pause", "outro"]);
});

test("transition pause behaviour: a title-only tier leaves one pause between its pre-roll and its post-roll", async ({ page }) => {
  // The content has to start for its limit to be reached, which is after the pause.
  await loadPlayer(page, { segmentLimit: 0, ads: ["custom:pre-roll", "custom:post-roll"] });

  await pressPlay(page);
  await expectHeard(page, ["ad:pre-roll", "pause", "ad:post-roll"]);
});

test("transition pause behaviour: playback doesn't start with a pause when the outro is the first thing heard", async ({ page }) => {
  await loadPlayer(page, { media: false, outro: true });

  await pressPlay(page);
  await expectHeard(page, ["outro"]);
});

test("transition pause behaviour: a pre-roll that fails isn't followed by a pause", async ({ page }) => {
  await loadPlayer(page, { ads: ["no-fill:pre-roll"] });

  await pressPlay(page);
  await expectHeard(page, ["content#0"]);
});

test("transition pause behaviour: a pre-roll that fails after an intro leaves the pause after the intro", async ({ page }) => {
  await loadPlayer(page, { intro: true, ads: ["no-fill:pre-roll"] });

  await pressPlay(page);
  await expectHeard(page, ["intro", "pause", "content#0"]);
});

test("transition pause behaviour: a post-roll that fails doesn't replay the content, and the outro is one pause after it", async ({ page }) => {
  // The content is restored at its end while the pause before the post-roll is
  // under way. If it were held there it would start over once the pause is up.
  await loadPlayer(page, { outro: true, ads: ["no-fill:post-roll"] });

  await pressPlay(page);
  await expectHeard(page, ["content#0", "pause", "outro"]);
});

test("transition pause behaviour: a hidden page has no pauses, and a pause under way ends when the page is hidden", async ({ page }) => {
  // Its timers are throttled, or suspended on a locked phone, and nothing else would start the media.
  await loadPlayer(page, { intro: true, outro: true });

  // Listeners run after the event is handled, so the pause after the intro is under way by then.
  await page.evaluate(() => {
    const handle = player.addEventListener("PlaybackEnded", () => {
      player.removeEventListener("PlaybackEnded", handle);
      Object.defineProperty(document, "hidden", { get: () => true });
      document.dispatchEvent(new Event("visibilitychange"));
    });
  });

  await pressPlay(page);
  await expectHeard(page, ["intro", "content#0", "outro"]);
});

test("transition pause behaviour: pausing during the pause keeps the next media from starting", async ({ page }) => {
  await loadPlayer(page, { intro: true });

  await page.evaluate(() => {
    document.addEventListener("ended", () => setTimeout(() => player.playbackState = "paused", 100), { capture: true, once: true });
  });

  await pressPlay(page);
  await expect.poll(() => page.evaluate(() => player.playbackState)).toBe("paused");

  // Well past the end of the pause: the content was chosen but none of it played.
  await page.waitForTimeout(600);
  expect(await page.evaluate(() => [window.heard, player.introsOutrosIndex, video().paused, video().played.length])).toEqual([["intro"], -1, true, 0]);

  await pressPlay(page);
  await expectHeard(page, ["content#0"]);
});

test("transition pause behaviour: the player's own pauseBetweenMedia replaces the one from the Player API, and zero turns the pause off", async ({ page }) => {
  // Twice as long as the Player API's, so two pauses are counted for each.
  await loadPlayer(page, { intro: true, outro: true, props: { pauseBetweenMedia: 600 } });

  await pressPlay(page);
  await expectHeard(page, ["intro", "pause", "pause", "content#0", "pause", "pause", "outro"]);

  await page.evaluate(() => player.pauseBetweenMedia = 0);

  await pressPlay(page);
  await expectHeard(page, ["intro", "content#0", "outro"]);
});

test("transition pause behaviour: the pause is as long as the Player API says", async ({ page }) => {
  await loadPlayer(page, { intro: true, settings: { pause_between_media: 600 } });

  await pressPlay(page);
  await expectHeard(page, ["intro", "pause", "pause", "content#0"]);
});

// content: the number of articles. long: whether they last two seconds, which
// puts a mid-roll a second in. media: whether they have any audio. outro: true,
// or "after-each" to play it after every article. segmentLimit: an access tier's
// limit. ads: "<kind>:<placement>", where kind is vast, no-fill
// (a VAST advert that fails) or custom. props: more settings for the player.
// settings: more settings in the Player API's response. Every clip has its own
// duration so that its URL is unique: played media is tracked by URL.
const loadPlayer = async (page, { content = 1, long = false, media = true, intro = false, outro = false, ads = [], segmentLimit, playlist = false, props = {}, settings = {} }) => {
  const labels = {};
  const audio = (label, duration = 400 + 20 * Object.keys(labels).length) => {
    const url = silentAudio(duration);
    labels[url] = label;
    return [{ id: Object.keys(labels).length, url, content_type: "audio/wav", duration }];
  };

  const half = long ? 1000 : 200;

  const item = (i) => ({
    id: `00000000-0000-4000-8000-00000000000${i}`, title: `Item ${i}`, ads_enabled: true,
    audio: media ? audio(`content#${i}`, long ? 2 * half + 20 * i : undefined) : [], video: [],
    summarization: { audio: [], video: [] },
    segments: [
      { marker: `item-${i}-a`, section: "body", start_time: 0, duration: half },
      { marker: `item-${i}-b`, section: "body", start_time: half, duration: half },
    ],
  });

  const advert = (ad, i) => {
    const [kind, placement] = ad.split(":");
    if (kind === "custom") { return { id: i + 1, type: "custom", placement, audio: audio(`ad:${placement}`), video: [] }; }
    return { id: i + 1, type: "vast", placement, vast_url: `https://vast.invalid/${kind}/${placement}`, audio: [], video: [] };
  };

  const response = {
    language: "en",
    settings: {
      player_style: "standard", theme: "light", embed_mode: "audio", variants: ["article"],
      analytics_enabled: false, outro_playback_mode: outro === "after-each" ? outro : "after-all",
      pause_between_media: 300,
      intros_outros: [
        ...(intro ? [{ placement: "pre-roll", audio: audio("intro"), video: [] }] : []),
        ...(outro ? [{ placement: "post-roll", audio: audio("outro"), video: [] }] : []),
      ],
      ...settings,
    },
    video_settings: { logo_image_position: "top-right" },
    ...(typeof segmentLimit === "number" ? { access_tier: { slug: "anonymous", segment_limit: segmentLimit, cta_text: "Subscribe", cta_url: null, summary: { allowed: true } } } : {}),
    ads: ads.map(advert),
    content: Array.from({ length: content }, (_, i) => item(i)),
  };

  await page.route(/api\.beyondwords\.io\/v1\/projects\/\d+\/player\//, route => route.fulfill({
    contentType: "application/json",
    headers: { "access-control-allow-origin": "*" },
    body: JSON.stringify(response),
  }));

  await page.evaluate(([labels, playlist, props]) => {
    window.player = new BeyondWords.Player({
      target: ".beyondwords-player",
      widgetStyle: "none",
      projectId: 1,
      minDurationForMidroll: 0,
      minTimeUntilEndForMidroll: 0.5,
      ...(playlist ? { playlistId: 1 } : { contentId: "00000000-0000-4000-8000-000000000000" }),
      ...props,
    });
    window.video = () => document.querySelector(".beyondwords-player video");

    // What was heard, in order: each clip once it stops, after a "pause" for
    // every 0.3s between the one before it stopping, or play being pressed, and
    // it being told to play. That is sooner than its sound starts, which takes
    // the browser a while the first time. A clip is heard once the browser has
    // rendered 0.1s of it since then: content restored at its end after a
    // post-roll ends again without playing. A clip the player cut short, e.g.
    // for a mid-roll, stopped at its last time update, where the player counts
    // from: its pause or emptied event comes later. The IMA stub reports its own
    // adverts, which the media element's events mustn't stop: it is emptied as a
    // VAST advert starts.
    let clip = null;
    let silentSince = null;

    window.heard = [];
    window.resetHeard = () => { window.heard = []; clip = null; };
    player.addEventListener("PressedPlay", () => silentSince = performance.now());

    const renderedSeconds = (media) => {
      let total = 0;
      for (let i = 0; i < media.played.length; i += 1) { total += media.played.end(i) - media.played.start(i); }
      return total;
    };

    window.started = (label, source) => {
      const media = source instanceof HTMLMediaElement;
      clip ||= { label, source, at: performance.now(), heard: !media, rendered: media ? renderedSeconds(source) : 0 };
    };
    window.stopped = (source) => {
      if (clip?.source !== source) { return; }

      const { label, at, heard, playingAt } = clip;
      clip = null;
      if (!heard) { return; }

      const pauses = Math.floor((at - silentSince + 10) / 300);
      window.heard.push(...Array(pauses).fill("pause"), label);
      silentSince = (source instanceof HTMLMediaElement && !source.ended && playingAt) || performance.now();
    };

    document.addEventListener("play", ({ target }) => window.started(labels[target.currentSrc], target), true);
    document.addEventListener("loadstart", ({ target }) => { if (clip?.source === target) { clip.rendered = 0; } }, true);
    document.addEventListener("timeupdate", ({ target }) => {
      if (clip?.source !== target) { return; }
      if (!target.paused) { clip.playingAt = performance.now(); }
      if (renderedSeconds(target) - clip.rendered >= 0.1) { clip.heard = true; }
    }, true);
    for (const type of ["pause", "ended", "emptied"]) { document.addEventListener(type, ({ target }) => window.stopped(target), true); }
  }, [labels, playlist, props]);

  await expect.poll(() => page.evaluate(() => player.content.length)).toBe(content);
};

const pressPlay = async (page) => {
  await page.evaluate(() => window.resetHeard());
  await page.locator(".beyondwords-player .play-pause-button").first().click();
};

// The first VAST advert to play sends these user events, in order, while it plays.
const pressWhileVastPlays = (page, ...events) => page.evaluate((events) => {
  window.whileVastPlays = async () => {
    delete window.whileVastPlays;
    for (const event of events) {
      await player.onEvent({ id: crypto.randomUUID(), createdAt: new Date().toISOString(), status: "pending", description: "Pressed during the advert.", initiatedBy: "user", ...event });
    }
  };
}, events);

const state = (page) => page.evaluate(() => ({ heard: window.heard, playbackState: player.playbackState }));

// Playback stops and stays stopped.
const expectHeard = async (page, heard) => {
  await expect.poll(() => state(page), { timeout: 15000 }).toEqual({ heard, playbackState: "stopped" });
  await page.waitForTimeout(1000);
  expect(await state(page)).toEqual({ heard, playbackState: "stopped" });
};

// PCM silence, as a data URL so that no request is made for the media.
const silentAudio = (milliseconds) => {
  const bytes = 2 * Math.round(8 * milliseconds);
  const audio = Buffer.alloc(44 + bytes);
  audio.write("RIFF", 0);
  audio.writeUInt32LE(audio.length - 8, 4);
  audio.write("WAVEfmt ", 8);
  audio.writeUInt32LE(16, 16);
  audio.writeUInt16LE(1, 20);
  audio.writeUInt16LE(1, 22);
  audio.writeUInt32LE(8000, 24);
  audio.writeUInt32LE(16000, 28);
  audio.writeUInt16LE(2, 32);
  audio.writeUInt16LE(16, 34);
  audio.write("data", 36);
  audio.writeUInt32LE(bytes, 40);
  return `data:audio/wav;base64,${audio.toString("base64")}`;
};

const waitForStylesToLoad = async (page) => {
  await page.evaluate(async () => {
    await new Promise(resolve => {
      setInterval(() => BeyondWords.Player._styleLoaded && resolve(), 100);
    });
  });
};
