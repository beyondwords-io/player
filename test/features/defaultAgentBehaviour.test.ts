import { test, expect } from "@playwright/test";
import stubAuthService from "../support/stubAuthService";

// The agent's interaction rules, which no screenshot can show: a locked agent
// still takes the question and answers with the publisher's offer, and the
// shortcuts list is the publisher's questions rather than invented commands.
test("default player agent behaviour", async ({ page }) => {
  await stubAuthService(page);
  await page.goto("http://localhost:8000");
  await waitForStylesToLoad(page);

  // Production always uses the ElevenLabs-backed client. Stub its loader seam
  // here so the UI behaviour stays deterministic without shipping a mock.
  await page.evaluate(() => {
    let eventId = 0;
    window.__elevenLabsClientStub = {
      Conversation: {
        startSession: async (config) => {
          if (!config.textOnly && window.__agentAutoConnect !== false) {
            setTimeout(() => config.onStatusChange?.({ status: "connected" }), 20);
            if (window.__agentAutoUtterance !== false) {
              const id = ++eventId;
              setTimeout(() => config.onMessage?.({ message: "What changed since last week's story?", role: "user", source: "user", event_id: id }), 300);
              setTimeout(() => config.onModeChange?.({ mode: "speaking" }), 350);
              setTimeout(() => config.onAgentChatResponsePart?.({ type: "start", text: "", event_id: id }), 375);
              setTimeout(() => config.onAgentChatResponsePart?.({ type: "delta", text: "Quite ", event_id: id }), 450);
              setTimeout(() => config.onAgentChatResponsePart?.({ type: "delta", text: "a lot.", event_id: id }), 750);
              setTimeout(() => {
                config.onAgentChatResponsePart?.({ type: "stop", text: "", event_id: id });
                config.onModeChange?.({ mode: "listening" });
              }, 900);
            }
          }

          return {
            sendUserMessage: () => {
              const id = ++eventId;
              setTimeout(() => config.onAgentChatResponsePart?.({ type: "start", text: "", event_id: id }), 100);
              setTimeout(() => config.onAgentChatResponsePart?.({ type: "delta", text: "A test ", event_id: id }), 200);
              setTimeout(() => config.onAgentChatResponsePart?.({ type: "delta", text: "answer.", event_id: id }), 800);
              setTimeout(() => config.onAgentChatResponsePart?.({ type: "stop", text: "", event_id: id }), 1_200);
            },
            sendUserActivity: () => {},
            setMicMuted: () => {},
            endSession: async () => {},
          };
        },
      },
    };
  });

  const shortcuts = ["What are today's headlines?", "Catch me up on this story", "What's new in my topics?"];
  const cta = { agentCtaText: "Subscribe to ask questions", agentCtaUrl: "https://example.com/agent" };

  // Both surfaces behave the same: the bar's panel and the agent-only embed.
  for (const embedMode of ["agent", "audio-agent"]) {
    await openPanel(page, { embedMode, agentQuestionsLimit: 0, agentVoiceSecondsLimit: 0, shortcuts, ...cta });

    expect(await panelState(page), `${embedMode}: a locked agent still invites a question`).toEqual({
      chips: shortcuts,
      canType: true,
      thread: [],
      ctaHref: null,
    });

    await page.locator(".default-player .empty-chips button").first().click();
    await page.waitForTimeout(350);

    expect(await panelState(page), `${embedMode}: and answers it with the publisher's offer`).toEqual({
      chips: [],
      canType: false,
      thread: ["What are today's headlines?", "Subscribe to ask questions"],
      ctaHref: "https://example.com/agent",
    });

    // Typing gets there too, not just the chips.
    await openPanel(page, { embedMode, agentQuestionsLimit: 0, agentVoiceSecondsLimit: 0, shortcuts, ...cta });

    const input = page.locator(".default-player .composer input").first();
    await input.click();
    await input.type("Who is involved?");
    await input.press("Enter");
    await page.waitForTimeout(350);

    const typed = await panelState(page);
    expect(typed.thread[0], `${embedMode}: the question they typed is kept`).toEqual("Who is involved?");
    expect(typed.ctaHref, `${embedMode}: with the same offer`).toEqual("https://example.com/agent");
    expect(typed.canType, `${embedMode}: and the composer closes behind it`).toEqual(false);

    // An unlocked agent is unaffected.
    await openPanel(page, { embedMode, agentQuestionsLimit: null, agentVoiceSecondsLimit: null, shortcuts, ...cta });
    await page.locator(".default-player .empty-chips button").first().click();
    await page.waitForTimeout(400);

    const answered = await panelState(page);
    expect(answered.canType, `${embedMode}: full access keeps its composer`).toEqual(true);
    expect(answered.thread[1], `${embedMode}: and gets a real answer`).not.toEqual("Subscribe to ask questions");
  }

  // Text questions and voice seconds are independent allowances.
  await openPanel(page, { embedMode: "audio-agent", agentQuestionsLimit: 1, agentVoiceSecondsLimit: 0, agentVoice: true });
  expect(await page.locator(".default-player .voice").count(), "zero voice seconds hides voice").toEqual(0);

  await openPanel(page, { embedMode: "audio-agent", agentQuestionsLimit: 1, agentVoiceSecondsLimit: 60, agentVoice: true });
  expect(await page.locator(".default-player .voice").count(), "a question limit does not hide metered voice").toEqual(1);

  await openPanel(page, { embedMode: "audio-agent", agentQuestionsLimit: 0, agentVoiceSecondsLimit: 60, agentVoice: true });
  expect(await page.locator(".default-player .voice").count(), "voice remains when text is unavailable").toEqual(1);
  expect(await page.locator(".default-player .composer input").isDisabled(), "only the text input is disabled").toEqual(true);

  await openPanel(page, { embedMode: "audio-agent", agentQuestionsLimit: 1, agentVoiceSecondsLimit: 0, shortcuts, ...cta });
  await page.locator(".default-player .empty-chips button").first().click();
  await page.waitForTimeout(400);
  expect(await page.locator(".default-player .composer.spent").count(), "the shared question allowance is spent after one ask").toEqual(1);

  await openPanel(page, { embedMode: "audio-agent", agentQuestionsLimit: 0, agentVoiceSecondsLimit: 1, agentVoice: true, ...cta });
  await page.locator(".default-player .voice").click();
  await page.waitForFunction(() => document.querySelector(".default-player .strip")?.textContent?.includes("Listening"), null, { timeout: 3000 });
  await page.waitForSelector(".default-player .composer.spent", { timeout: 3000 });
  expect(await page.locator(".default-player .strip").count(), "spending the voice allowance ends the call").toEqual(0);

  // Whose words the offer uses: the agent's own, or the article's, or none.
  await openPanel(page, { embedMode: "audio-agent", agentQuestionsLimit: 0, agentVoiceSecondsLimit: 0, shortcuts, accessCtaText: "Subscribe to keep listening", accessCtaUrl: "https://example.com/subscribe" });
  await page.locator(".default-player .empty-chips button").first().click();
  await page.waitForTimeout(350);

  expect(await panelState(page), "with no agent CTA it inherits the article's").toEqual({
    chips: [],
    canType: false,
    thread: ["What are today's headlines?", "Subscribe to keep listening"],
    ctaHref: "https://example.com/subscribe",
  });

  await openPanel(page, { embedMode: "audio-agent", agentQuestionsLimit: 0, agentVoiceSecondsLimit: 0, shortcuts, accessCtaText: "Subscribe to keep listening", accessCtaUrl: "https://example.com/subscribe", ...cta });
  await page.locator(".default-player .empty-chips button").first().click();
  await page.waitForTimeout(350);

  expect((await panelState(page)).ctaHref, "the agent's own CTA wins").toEqual("https://example.com/agent");

  // With nothing configured the answer is the lock alone: no invented copy and
  // no link that goes nowhere.
  await openPanel(page, { embedMode: "audio-agent", agentQuestionsLimit: 0, agentVoiceSecondsLimit: 0, shortcuts });
  await page.locator(".default-player .empty-chips button").first().click();
  await page.waitForTimeout(350);

  const bare = await panelState(page);
  expect(bare.thread[0]).toEqual("What are today's headlines?");
  expect(bare.thread[1]).toEqual("");
  expect(bare.ctaHref).toEqual(null);
  expect(bare.canType).toEqual(false);

  // Shortcuts: pressing / lists the publisher's questions and typing narrows
  // them. No slugs, so nothing to collide and nothing to translate.
  await openPanel(page, { embedMode: "agent", agentQuestionsLimit: null, agentVoiceSecondsLimit: null, shortcuts });

  const input = page.locator(".default-player .composer input").first();
  await input.click();
  await input.press("/");
  await page.waitForTimeout(200);

  expect(await shortcutRows(page), "the whole list, as written").toEqual(shortcuts);

  await input.type("catch");
  await page.waitForTimeout(200);

  expect(await shortcutRows(page), "narrowed by what was typed").toEqual(["Catch me up on this story"]);

  await input.press("Enter");
  await page.waitForTimeout(350);

  expect((await panelState(page)).thread[0], "Enter takes the question, not the search").toEqual("Catch me up on this story");

  // A search that matches nothing gets out of the way.
  await input.press("/");
  await input.type("zzz");
  await page.waitForTimeout(200);

  expect(await page.locator(".default-player .shortcuts").count()).toEqual(0);

  // Voice is a call, not dictation: a session starts on the first user act,
  // never on opening the panel; the two kinds are separate conversations; and
  // collapsing the panel neither hangs up nor loses the thread.
  await page.evaluate(() => {
    window.disableAnimation = false;
    window.__agentSilenceTimeoutMs = undefined;
    window.__agentAutoUtterance = true;
  });

  // Cancel abandons before anything starts: no session, no divider, no rows.
  await page.evaluate(() => { window.__agentAutoConnect = false; });
  await openPanel(page, { embedMode: "audio-agent", agentQuestionsLimit: null, agentVoiceSecondsLimit: null, shortcuts });
  await page.locator(".default-player .voice").click();

  await page.waitForSelector(".default-player .strip", { timeout: 2000 });
  expect(await stripText(page), "the composer becomes the call strip in place").toContain("Connecting");

  await page.locator(".default-player .pill", { hasText: "Cancel" }).click();
  await page.waitForTimeout(200);

  expect(await page.locator(".default-player .strip").count(), "Cancel returns the composer").toEqual(0);
  expect((await panelState(page)).thread, "and nothing is marked in the thread").toEqual([]);
  await page.evaluate(() => { window.__agentAutoConnect = true; });

  // The full loop: connect, listen, the utterance lands as a message (no
  // word-by-word transcript), the spoken reply arrives, and the call returns
  // to listening with no local interrupt control the SDK cannot support.
  await page.locator(".default-player .voice").click();
  await page.waitForFunction(() => document.querySelector(".default-player .strip")?.textContent?.includes("Listening"), null, { timeout: 3000 });

  expect(await page.locator(".default-player .thread .partial").count(), "no partial transcript in the strip").toEqual(0);

  await page.waitForFunction(() => document.querySelector(".default-player .strip")?.textContent?.includes("Talking"), null, { timeout: 6000 });

  const midCall = await panelState(page);
  expect(midCall.thread[0], "the utterance lands whole").toEqual("What changed since last week's story?");
  expect(await page.locator(".default-player .strip-interrupt").count(), "live calls have no fake tap-to-interrupt control").toEqual(0);

  await page.waitForFunction(() => document.querySelector(".default-player .strip")?.textContent?.includes("Listening"), null, { timeout: 3000 });
  expect(await page.evaluate(() => !document.querySelector(".default-player .cursor")), "the reply finished cleanly").toEqual(true);

  // Typing mid-call needs no mode: the composer sits under the call row, the
  // typed ask stays in the same conversation, and the waveform is gone - there
  // is no second conversation to start.
  expect(await page.locator(".default-player .composer input").count(), "the composer is there during the call").toEqual(1);
  expect(await page.locator(".default-player .voice").count(), "no waveform mid-call").toEqual(0);

  const callInput = page.locator(".default-player .composer input").first();
  await callInput.click();
  await callInput.type("Who is involved?");
  await callInput.press("Enter");

  await page.waitForFunction(() => (
    [...document.querySelectorAll(".default-player .thread > div")].some((row) => row.textContent.includes("Who is involved?"))
  ), null, { timeout: 2000 });

  await page.waitForFunction(() => document.querySelector(".default-player .strip")?.textContent?.includes("Listening"), null, { timeout: 3000 });

  // Collapse never hangs up: the bar says a call is running, reopening finds
  // the thread and the strip, and End marks where the call stopped.
  await page.locator(".default-player .chat-button").click();
  await page.waitForTimeout(400);

  expect(await page.evaluate(() => getComputedStyle(document.querySelector(".default-player .chat-button .orb")).animationDuration), "the orb's quicker breath says so").toEqual("1.6s");

  await page.locator(".default-player .chat-button").click();
  await page.waitForSelector(".default-player .strip", { timeout: 2000 });

  const reopened = await panelState(page);
  expect(reopened.thread.length, "the thread survived the collapse").toBeGreaterThan(0);

  await page.locator(".default-player .pill", { hasText: "End" }).click();
  await page.waitForTimeout(300);

  const ended = await panelState(page);
  expect(ended.thread.at(-1), "the call marks its end in the thread").toEqual("Chat ended");
  expect(await page.locator(".default-player .composer input").count(), "the composer returns").toBeGreaterThan(0);
  expect(await page.locator(".default-player .voice").count(), "a fresh call can follow a finished one").toEqual(1);

  await page.locator(".default-player .voice").click();
  await page.waitForFunction(() => document.querySelector(".default-player .strip")?.textContent?.includes("Listening"), null, { timeout: 3000 });

  expect((await panelState(page)).thread, "the divider says nothing carries over").toContain("New voice chat — nothing carries over");
  await page.locator(".default-player .pill", { hasText: "End" }).click();
  await page.waitForTimeout(300);

  // Separate conversations: once a typed exchange exists there is no voice
  // entry to hand it to.
  await openPanel(page, { embedMode: "audio-agent", agentQuestionsLimit: null, agentVoiceSecondsLimit: null, shortcuts });
  await page.locator(".default-player .empty-chips button").first().click();
  await page.waitForFunction(() => !document.querySelector(".default-player .cursor") && document.querySelectorAll(".default-player .thread > div").length >= 2, null, { timeout: 3000 });

  expect(await page.locator(".default-player .voice").count(), "a text conversation removes the voice entry").toEqual(0);

  // Article audio pauses for the length of the call - not per exchange - and
  // ~30s of silence hangs up by itself (shortened through the test seam).
  await page.evaluate(() => {
    window.__agentSilenceTimeoutMs = 900;
    window.__agentAutoUtterance = false;
  });
  await openPanel(page, { embedMode: "audio-agent", agentQuestionsLimit: null, agentVoiceSecondsLimit: null, shortcuts, playbackState: "playing", duration: 60, currentTime: 5 });

  await page.locator(".default-player .voice").click();
  await page.waitForFunction(() => document.querySelector(".default-player .strip")?.textContent?.includes("Listening"), null, { timeout: 3000 });

  expect(await playback(page), "the article pauses when the call starts").toEqual("paused");

  await page.waitForFunction(() => !document.querySelector(".default-player .strip"), null, { timeout: 3000 });

  expect((await panelState(page)).thread.at(-1), "silence ended the call").toEqual("Chat ended");
  expect(await playback(page), "and the article resumes at call end").toEqual("playing");

  // A muted reader is still there, just not talking: the call waits twice as
  // long before it counts as abandoned, then hangs up all the same.
  await openPanel(page, { embedMode: "audio-agent", agentQuestionsLimit: null, agentVoiceSecondsLimit: null, shortcuts });
  await page.locator(".default-player .voice").click();
  await page.waitForFunction(() => document.querySelector(".default-player .strip")?.textContent?.includes("Listening"), null, { timeout: 3000 });
  await page.locator(".default-player .strip .mic").click();
  expect(await stripText(page)).toContain("Muted");

  await page.waitForTimeout(1_200);
  expect(await page.locator(".default-player .strip").count(), "muted, the call outlasts the usual silence").toEqual(1);

  await page.waitForFunction(() => !document.querySelector(".default-player .strip"), null, { timeout: 3000 });
  expect((await panelState(page)).thread.at(-1), "but not forever").toEqual("Chat ended");
  await page.evaluate(() => {
    window.__agentSilenceTimeoutMs = undefined;
    window.__agentAutoUtterance = true;
    window.disableAnimation = true;
  });

  // The answer is revealed as it arrives, not animated from a string the panel
  // already has: dots while the agent composes, then the text behind a caret.
  await page.evaluate(() => { window.disableAnimation = false; });
  await openPanel(page, { embedMode: "agent", agentQuestionsLimit: null, agentVoiceSecondsLimit: null, shortcuts });
  await page.locator(".default-player .empty-chips button").first().click();

  await page.waitForSelector(".default-player .typing", { timeout: 2000 });
  expect(await answerLength(page), "nothing is written while it composes").toEqual(0);

  await page.waitForSelector(".default-player .cursor", { timeout: 3000 });
  const midway = await answerLength(page);

  await page.waitForFunction(() => !document.querySelector(".default-player .cursor"), null, { timeout: 3000 });
  const finished = await answerLength(page);

  expect(midway, "the first deltas are on screen before the last").toBeGreaterThan(0);
  expect(finished, "and it keeps filling in").toBeGreaterThan(midway);
  expect(await page.locator(".default-player .typing").count(), "the dots give way to the answer").toEqual(0);

  // Every animation in the player is a keyframe animation, and StyleReset's
  // all: initial is !important, which beats one. So each animated element has to
  // carry the class that exempts it.
  expect(await moves(page, ".default-player .orb", "transform"), "the orb breathes").toBeGreaterThan(1);

  // The caret has to be sampled while an answer is still arriving.
  await openPanel(page, { embedMode: "agent", agentQuestionsLimit: null, agentVoiceSecondsLimit: null, shortcuts });
  await page.locator(".default-player .empty-chips button").first().click();
  await page.waitForSelector(".default-player .cursor", { timeout: 3000 });

  expect(await moves(page, ".default-player .cursor", "opacity"), "the caret blinks").toBeGreaterThan(1);

  // And holds still when the reader asked for that.
  await page.emulateMedia({ reducedMotion: "reduce" });
  await openPanel(page, { embedMode: "agent", agentQuestionsLimit: null, agentVoiceSecondsLimit: null, shortcuts });

  expect(await moves(page, ".default-player .orb", "transform"), "reduced motion holds it").toEqual(1);
  await page.emulateMedia({ reducedMotion: "no-preference" });
});

test("default player translation behaviour localizes the agent copy", async ({ page }) => {
  await page.goto("http://localhost:8000");
  await waitForStylesToLoad(page);

  await page.evaluate(async () => {
    const audio = [{ id: 1, url: "http://example.com/a.mp3", contentType: "audio/mpeg", duration: 60 }];

    BeyondWords.Player.destroyAll();
    const player = new BeyondWords.Player({ target: ".beyondwords-player" });

    Object.assign(player, {
      playerStyle: "default",
      playerLanguage: "fr",
      embedMode: "audio-agent",
      agentId: "agent_test",
      content: [{ title: "Un article", audio }],
      shortcuts: ["Que s'est-il passé ?"],
    });

    await new Promise((resolve) => setTimeout(resolve, 400));
  });

  const root = page.locator(".default-player");
  await expect(root.locator(".title")).toHaveText("Écoutez cet article");
  await expect(root.locator(".play-pause")).toHaveAttribute("aria-label", "Lire l'audio");

  const chat = root.locator(".chat-button");
  await expect(chat).toHaveAttribute("aria-label", "Discutez de cet article");
  await chat.click();

  await expect(root.locator(".composer input")).toHaveAttribute(
    "placeholder",
    "Renseignez-vous sur cet article ou sur tout ce que nous avons couvert…"
  );
  await expect(root.locator(".slash")).toHaveAttribute("aria-label", "Raccourcis");
});

// The live client drives the panel through the ElevenLabs SDK's callbacks. The SDK is
// stubbed at its loader seam, so this exercises everything but the network.
test("default player live agent behaviour", async ({ page }) => {
  const authRequests = await stubAuthService(page);
  await page.goto("http://localhost:8000");
  await waitForStylesToLoad(page);

  await page.evaluate(() => {
    window.__sdkLog = [];

    window.__elevenLabsClientStub = {
      Conversation: {
        startSession: async (config) => {
          window.__sdkLog.push({
            event: "start",
            agentId: config.agentId,
            connectionType: config.connectionType,
            signedUrl: config.signedUrl,
            conversationToken: config.conversationToken,
            textOnly: !!config.textOnly,
            dynamicVariables: config.dynamicVariables,
          });
          window.__conversationConfig = config;

          if (!config.textOnly) {
            setTimeout(() => config.onStatusChange?.({ status: "connected" }), 30);
          }

          return {
            sendUserMessage: (text) => {
              window.__sdkLog.push({ event: "message", text });

              setTimeout(() => {
                config.onMCPToolCall?.({
                  state: "success",
                  result: [{
                    type: "text",
                    text: JSON.stringify({ title: "A live answer", sourceUrl: "https://publisher.example/a-live-answer" }),
                  }],
                });
                config.onAgentChatResponsePart?.({ type: "start", text: "", event_id: 1 });
                config.onAgentChatResponsePart?.({ type: "delta", text: "A live ", event_id: 1 });
                config.onAgentChatResponsePart?.({ type: "delta", text: "answer.", event_id: 1 });
                config.onAgentChatResponsePart?.({ type: "stop", text: "", event_id: 1 });
              }, 50);
            },
            sendUserActivity: () => {},
            setMicMuted: (muted) => { window.__sdkLog.push({ event: "mute", muted }); },
            endSession: async () => { window.__sdkLog.push({ event: "end" }); },
          };
        },
      },
    };
  });

  // Without an agentId there is no agent to talk to, so there is no chat at
  // all, and nothing touches the SDK or the auth service.
  await openPanel(page, { embedMode: "audio-agent", agentId: undefined });
  expect(await page.locator(".default-player .chat-button").count(), "no agentId, no Chat").toEqual(0);
  expect(await page.locator(".default-player .composer").count(), "no agentId, no composer").toEqual(0);
  expect(await page.evaluate(() => window.__sdkLog), "no agentId, no SDK").toEqual([]);
  expect(authRequests, "no agentId, no auth request").toEqual([]);

  // With one, opening the panel still connects nothing; the first typed send
  // asks the auth service for a text credential and starts a session carrying
  // it and the page's context. The agent id itself never reaches the SDK.
  // (No projectId here: setting one would fetch content from /player, so the
  // auth body carries null in its place.)
  await openPanel(page, {
    embedMode: "audio-agent",
    agentId: "agent_wired123",
    apiPayload: { access_tier: { slug: "subscribed" } },
  });
  expect(await page.evaluate(() => window.__sdkLog), "opening the panel is free").toEqual([]);
  expect(authRequests, "opening the panel asks auth for nothing").toEqual([]);

  const wiredInput = page.locator(".default-player .composer input").first();
  await wiredInput.click();
  await wiredInput.type("What happened?");
  await wiredInput.press("Enter");
  await page.waitForTimeout(500);

  const log = await page.evaluate(() => window.__sdkLog);
  expect(authRequests).toEqual([{ project_id: null, mode: "text" }]);
  expect(log[0]).toMatchObject({ event: "start", connectionType: "websocket", signedUrl: "wss://stub.example/convai?mode=text", textOnly: true });
  expect(log[0].agentId).toBeUndefined();
  expect(log[0].dynamicVariables).toMatchObject({
    bw_channel: "player",
    bw_access_tier: "subscribed",
    title: "An article",
  });
  expect(log[1]).toMatchObject({ event: "message", text: "What happened?" });

  const answered = await panelState(page);
  expect(answered.thread, "the reply streamed in from response parts").toEqual(["What happened?", "A live answer."]);
  expect(await page.locator(".default-player .citation").getAttribute("href"), "the MCP article became a citation").toEqual("https://publisher.example/a-live-answer");

  // A provider that takes the reader's token from the embed sends it with the
  // request, as it goes to /verify.
  await openPanel(page, { embedMode: "audio-agent", agentId: "agent_wired123", authProvider: "dn_media", authToken: "dn_token" });
  authRequests.length = 0;

  const askWithToken = async (question) => {
    const input = page.locator(".default-player .composer input").first();
    await input.click();
    await input.type(question);
    await input.press("Enter");
    await page.waitForTimeout(500);
  };

  await askWithToken("Who wrote this?");

  expect(authRequests, "the reader's token goes with the request").toEqual([
    { project_id: null, mode: "text", integration_type: "dn_media", session_token: "dn_token" },
  ]);
  expect((await panelState(page)).thread).toEqual(["Who wrote this?", "A live answer."]);

  // A new token is a different reader, or the same one with different access:
  // the conversation starts over, and the next session carries the new token.
  await page.evaluate(() => { window.__sdkLog = []; });
  authRequests.length = 0;
  await page.evaluate(() => { BeyondWords.Player.instances()[0].authToken = "dn_token_renewed"; });
  await page.waitForTimeout(300);

  expect(await page.evaluate(() => window.__sdkLog.map((entry) => entry.event)), "the old reader's session was closed").toEqual(["end"]);
  expect((await panelState(page)).thread, "and their thread went with it").toEqual([]);
  expect(authRequests, "a new token alone asks auth for nothing").toEqual([]);

  await askWithToken("And when?");

  expect(authRequests, "the next session carries the new token").toEqual([
    { project_id: null, mode: "text", integration_type: "dn_media", session_token: "dn_token_renewed" },
  ]);

  // A voice call runs on the SDK's status and mode: connecting, listening,
  // talking - and the strip never promises a tap the SDK cannot deliver.
  await openPanel(page, { embedMode: "audio-agent", agentId: "agent_wired123" });
  await page.evaluate(() => { window.__sdkLog = []; });
  authRequests.length = 0;

  await page.locator(".default-player .composer .voice").click();
  await page.waitForTimeout(300);

  expect(await page.evaluate(() => window.__sdkLog.map((entry) => entry.event)), "the waveform opened a voice session").toEqual(["start"]);
  expect(authRequests, "a call asks for a voice credential").toEqual([{ project_id: null, mode: "voice" }]);
  expect(await page.evaluate(() => window.__sdkLog[0])).toMatchObject({ connectionType: "webrtc", conversationToken: "stub-token-voice" });
  expect(await stripText(page), "and the call is live").toContain("Listening");

  await page.evaluate(() => window.__conversationConfig.onMessage({ message: "What changed this week?", role: "user", source: "user" }));
  await page.evaluate(() => window.__conversationConfig.onModeChange({ mode: "speaking" }));
  await page.waitForTimeout(100);

  expect(await stripText(page)).toContain("Talking — speak over it");
  expect(await page.locator(".default-player .strip-interrupt").count(), "no tap-to-interrupt on the live agent").toEqual(0);

  await page.evaluate(() => window.__conversationConfig.onMessage({ message: "Quite a lot.", role: "agent", source: "ai" }));
  await page.evaluate(() => window.__conversationConfig.onModeChange({ mode: "listening" }));
  await page.waitForTimeout(100);

  const call = await panelState(page);
  expect(call.thread).toEqual(["What changed this week?", "Quite a lot."]);
  expect(await stripText(page)).toContain("Listening");

  // The mic toggle mutes the reader through the SDK and keeps the call live.
  // Speaking over the agent can't work muted, so the strip says Muted even
  // while the agent talks.
  const mic = page.locator(".default-player .strip .mic");
  const mutes = async () => await page.evaluate(() => window.__sdkLog.filter((entry) => entry.event === "mute").map((entry) => entry.muted));
  expect((await mic.textContent()).trim()).toEqual("Mute");

  await mic.click();
  await page.waitForTimeout(100);

  expect(await mutes(), "the mic went off through the SDK").toEqual([true]);
  expect((await mic.textContent()).trim(), "and says how to undo it").toEqual("Unmute");
  expect(await stripText(page)).toContain("Muted");

  await page.evaluate(() => window.__conversationConfig.onModeChange({ mode: "speaking" }));
  await page.waitForTimeout(100);
  expect(await stripText(page), "muted outranks the talking hint").toContain("Muted");
  await page.evaluate(() => window.__conversationConfig.onModeChange({ mode: "listening" }));

  await mic.click();
  await page.waitForTimeout(100);

  expect(await mutes(), "and back on").toEqual([true, false]);
  expect((await mic.textContent()).trim()).toEqual("Mute");
  expect(await stripText(page)).toContain("Listening");

  // End hangs up through the SDK and marks the thread.
  await page.locator(".default-player .strip .pill", { hasText: "End" }).click();
  await page.waitForTimeout(200);

  expect(await page.evaluate(() => window.__sdkLog.map((entry) => entry.event))).toEqual(["start", "mute", "mute", "end"]);
  expect((await panelState(page)).thread.at(-1)).toEqual("Chat ended");
  expect(await page.locator(".default-player .composer input").count(), "the composer came back").toBeGreaterThan(0);
});

// A homepage or section front has no BeyondWords content. An embed that asks
// for the agent there gets the project's agent on its own; one that does not
// ask still shows nothing, as before.
test("default player agent without content behaviour", async ({ page }) => {
  const authRequests = await stubAuthService(page);
  const playerRequests = [];
  let project = {
    language: "en",
    content: [],
    playlist: null,
    ads: [],
    continuous_playback_content_id: null,
    // The settings keys production serves with every response.
    settings: {
      theme: "light", player_style: "default", embed_mode: "audio-agent", widget_embed_mode: "auto", widget_style: "none",
      variants: ["article"], intros_outros: [], radius: 8, title_enabled: false, logo_icon_enabled: true, skip_button_style: "auto",
      analytics_enabled: false, agent_voice_enabled: true, agent_shortcuts: [], agent_placeholder: null,
    },
    video_settings: { logo_image_position: "top-right" },
    conversational_agent: { elevenlabs_agent_id: "agent_kit", name: null },
    access_tier: { slug: "anonymous", player_agent: { questions_limit: null, seconds_limit: null } },
  };

  await page.route("https://api.beyondwords.io/v1/projects/54178/player/**", async (route) => {
    const path = new URL(route.request().url()).pathname.replace("/v1/projects/54178/player/", "");
    playerRequests.push(path);

    if (path === "by_identifiers/%5B%5D") {
      await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(project) });
    } else {
      await route.fulfill({ status: 404, contentType: "application/json", body: "{}" });
    }
  });

  await page.goto("http://localhost:8000");
  await waitForStylesToLoad(page);

  await page.evaluate(() => {
    window.__sdkLog = [];
    window.__elevenLabsClientStub = {
      Conversation: {
        startSession: async (config) => {
          window.__sdkLog.push({ event: "start", textOnly: !!config.textOnly, dynamicVariables: config.dynamicVariables });
          return { sendUserMessage: (text) => window.__sdkLog.push({ event: "message", text }), sendUserActivity: () => {}, setMicMuted: () => {}, endSession: async () => {} };
        },
      },
    };
  });

  const mount = async (options) => await page.evaluate(async (options) => {
    window.__events = [];
    BeyondWords.Player.destroyAll();
    const player = new BeyondWords.Player({ target: ".beyondwords-player", projectId: 54178, ...options });
    player.addEventListener("<any>", (event) => window.__events.push(event.type));
    await new Promise((resolve) => setTimeout(resolve, 800));
    return window.__events.filter((type) => /Content/.test(type));
  }, options);

  // Asked for: the page lookup finds nothing, so the project is fetched once
  // and its agent shows on its own, inviting questions about the archive.
  expect(await mount({ showAgentWithoutContent: true })).toEqual(["AgentAvailableWithoutContent"]);
  expect(playerRequests).toHaveLength(2);
  expect(playerRequests[0]).toMatch(/^by_source_url\//);
  expect(playerRequests[1]).toEqual("by_identifiers/%5B%5D");
  expect(await page.locator(".default-player .agent-prompt").textContent()).toEqual("Ask about anything we've covered");

  const input = page.locator(".default-player .composer input").first();
  expect(await input.getAttribute("placeholder")).toEqual("Ask about anything we've covered…");
  expect(await page.locator(".default-player .play-pause, .default-player .chat-button").count(), "nothing to play").toEqual(0);

  // A question starts a text session for the real project, and tells the
  // agent there is no article on this page.
  await input.click();
  await input.type("What's new today?");
  await input.press("Enter");
  await page.waitForTimeout(300);

  expect(authRequests).toEqual([{ project_id: 54178, mode: "text" }]);
  expect(await page.evaluate(() => window.__sdkLog)).toMatchObject([
    { event: "start", textOnly: true, dynamicVariables: { content_id: "none", project_id: 54178, bw_access_tier: "anonymous" } },
    { event: "message", text: "What's new today?" },
  ]);

  // The agent's name, when the project has one, heads the panel as usual.
  project = { ...project, conversational_agent: { elevenlabs_agent_id: "agent_kit", name: "Kit" } };
  await mount({ embedMode: "agent" });
  expect(await page.locator(".default-player .agent-prompt").textContent()).toEqual("Ask Kit");

  // Not asked for: one lookup, NoContentAvailable, and nothing on the page.
  playerRequests.length = 0;
  expect(await mount({})).toEqual(["NoContentAvailable"]);
  expect(playerRequests).toHaveLength(1);
  expect(await page.locator(".default-player").count()).toEqual(0);

  // Asked for, but the dashboard offers no agent in the widget.
  project = { ...project, settings: { ...project.settings, embed_mode: "audio" } };
  expect(await mount({ showAgentWithoutContent: true })).toEqual(["NoContentAvailable"]);
  expect(await page.locator(".default-player").count()).toEqual(0);
});

// A single-page app keeps one player and changes its identifiers. Moving into,
// out of, or within the content-less state must re-render the interface for
// the new state, and leave it usable: no stale copy, no dead clicks.
test("default player agent without content across page changes", async ({ page }) => {
  await stubAuthService(page);

  const project = {
    language: "en",
    content: [],
    playlist: null,
    ads: [],
    continuous_playback_content_id: null,
    settings: {
      theme: "light", player_style: "default", embed_mode: "audio-agent", widget_embed_mode: "auto", widget_style: "none",
      variants: ["article"], intros_outros: [], radius: 8, title_enabled: false, logo_icon_enabled: true, skip_button_style: "auto",
      analytics_enabled: false, agent_voice_enabled: true, agent_shortcuts: [], agent_placeholder: null,
    },
    video_settings: { logo_image_position: "top-right" },
    conversational_agent: { elevenlabs_agent_id: "agent_kit", name: null },
    access_tier: { slug: "anonymous", player_agent: { questions_limit: null, seconds_limit: null } },
  };
  const article = {
    ...project,
    content: [{ id: "7f1c2a9e-3b4d-4e5f-8a6b-1c2d3e4f5a6b", title: "An article", audio: [{ id: 1, url: "https://example.com/a.mp3", content_type: "audio/mpeg", duration: 60000 }], video: [], segments: [] }],
  };

  await page.route("https://api.beyondwords.io/v1/projects/54178/player/**", async (route) => {
    const path = decodeURIComponent(new URL(route.request().url()).pathname.replace("/v1/projects/54178/player/", ""));
    const body = path === "by_identifiers/[]" ? project : path.includes("an-article") ? article : null;

    await route.fulfill({ status: body ? 200 : 404, contentType: "application/json", body: JSON.stringify(body || {}) });
  });

  await page.goto("http://localhost:8000");
  await waitForStylesToLoad(page);

  const state = async () => await page.evaluate(() => {
    const player = document.querySelector(".default-player");
    if (!player) { return "nothing"; }

    const input = player.querySelector(".composer input");
    return {
      prompt: player.querySelector(".agent-prompt")?.textContent || null,
      bar: !!player.querySelector(".bar"),
      leaving: player.classList.contains("leaving"),
      clickable: getComputedStyle(input || player).pointerEvents !== "none",
    };
  });

  const set = async (props) => {
    await page.evaluate((props) => Object.assign(BeyondWords.Player.instances()[0], props), props);
    await page.waitForTimeout(600);
  };

  const onArticle = { prompt: null, bar: true, leaving: false, clickable: true };
  const onHome = { prompt: "Ask about anything we've covered", bar: false, leaving: false, clickable: true };

  await page.evaluate(() => {
    BeyondWords.Player.destroyAll();
    new BeyondWords.Player({ target: ".beyondwords-player", projectId: 54178, sourceUrl: "https://publisher.example/an-article", showAgentWithoutContent: true });
  });
  await page.waitForTimeout(600);
  expect(await state(), "an article").toEqual(onArticle);

  await set({ sourceUrl: "https://publisher.example/" });
  expect(await state(), "article to home").toEqual(onHome);

  // Paywall integrations resolve the reader's tier after the page loads.
  await set({ accessTier: "subscribed" });
  expect(await state(), "the tier changes at home").toEqual(onHome);

  await set({ sourceUrl: "https://publisher.example/an-article" });
  expect(await state(), "home to article").toEqual(onArticle);

  await set({ sourceUrl: "https://publisher.example/" });
  await page.locator(".default-player .composer input").first().click({ timeout: 2000 });
  expect(await state(), "and back home, still usable").toEqual(onHome);
});

test("default player falls back to audio when the project's agent is off", async ({ page }) => {
  await stubAuthService(page);

  const settings = {
    theme: "light", player_style: "default", embed_mode: "audio-agent", widget_embed_mode: "auto", widget_style: "none",
    variants: ["article"], intros_outros: [], radius: 8, title_enabled: false, logo_icon_enabled: true, skip_button_style: "auto",
    analytics_enabled: false, agent_voice_enabled: true, agent_shortcuts: [], agent_placeholder: null,
  };
  const project = (agentId, overrides = {}) => ({
    language: "en",
    content: [],
    playlist: null,
    ads: [],
    continuous_playback_content_id: null,
    settings: { ...settings, ...overrides },
    video_settings: { logo_image_position: "top-right" },
    conversational_agent: { elevenlabs_agent_id: agentId, name: null },
    access_tier: { slug: "anonymous", player_agent: { questions_limit: null, seconds_limit: null } },
  });
  const article = (agentId, overrides = {}) => ({
    ...project(agentId, overrides),
    content: [{ id: "7f1c2a9e-3b4d-4e5f-8a6b-1c2d3e4f5a6b", title: "An article", audio: [{ id: 1, url: "https://example.com/a.mp3", content_type: "audio/mpeg", duration: 60000 }], video: [], segments: [] }],
  });

  // Each page of the publisher's site is a source URL with its own answer.
  const pages = {
    "agent-on": article("agent_kit"),
    "agent-off": article(null),
    "agent-only-off": article(null, { embed_mode: "agent" }),
    // An item with no media: nothing to play, or, with title-only access, the
    // publisher's offer instead of the audio.
    "agent-only-off-no-media": { ...article(null, { embed_mode: "agent" }), content: [{ id: "8a2d3b0f-4c5e-4f60-9b7c-2d3e4f5a6b7c", title: "An article", audio: [], video: [], segments: [] }] },
    "agent-only-off-locked": {
      ...article(null, { embed_mode: "agent" }),
      content: [{ id: "8a2d3b0f-4c5e-4f60-9b7c-2d3e4f5a6b7c", title: "An article", duration: 60000, audio: [], video: [], segments: [] }],
      access_tier: { slug: "anonymous", segment_limit: 0, cta_text: "Subscribe to listen", cta_url: "https://publisher.example/subscribe", player_agent: { questions_limit: null, seconds_limit: null } },
    },
    "widget-agent-on": article("agent_kit", { widget_style: "default", widget_position: "auto", widget_embed_mode: "agent" }),
    "widget-agent-off": article(null, { widget_style: "default", widget_position: "auto", widget_embed_mode: "agent" }),
  };
  let slow = null;

  await page.route("https://api.beyondwords.io/v1/projects/54178/player/**", async (route) => {
    const path = decodeURIComponent(new URL(route.request().url()).pathname.replace("/v1/projects/54178/player/", ""));
    if (path === "by_identifiers/[]") {
      await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(project(null, { embed_mode: "agent" })) });
      return;
    }

    const key = Object.keys(pages).find((name) => path.endsWith(`/${name}`));
    if (path.endsWith("/slow")) { await new Promise((resolve) => { slow = resolve; }); }
    const body = path.endsWith("/slow") ? pages["agent-on"] : pages[key];
    await route.fulfill({ status: body ? 200 : 404, contentType: "application/json", body: JSON.stringify(body || {}) });
  });

  await page.goto("http://localhost:8000");
  await waitForStylesToLoad(page);

  const state = async () => await page.evaluate(() => {
    const player = document.querySelector(".beyondwords-player .default-player");
    const skeleton = document.querySelector(".beyondwords-player .skeleton-bar");
    if (!player) { return skeleton ? { skeleton: true, skeletonChat: !!skeleton.querySelector(".chat-block") } : "nothing"; }

    return {
      bar: !!player.querySelector(".bar"),
      chat: !!player.querySelector(".chat-button"),
      agentOnly: !!player.querySelector(".agent-header"),
      panel: !!player.querySelector(".composer"),
    };
  });

  const create = async (props) => {
    await page.evaluate((props) => {
      BeyondWords.Player.destroyAll();
      new BeyondWords.Player({ target: ".beyondwords-player", projectId: 54178, ...props });
    }, props);
    await page.waitForTimeout(600);
  };

  const go = async (name) => {
    await page.evaluate((name) => { BeyondWords.Player.instances()[0].sourceUrl = `https://publisher.example/${name}`; }, name);
    await page.waitForTimeout(600);
  };

  const audioOnly = { bar: true, chat: false, agentOnly: false, panel: false };

  // The project's agent is off: its saved agent embed mode still arrives, but
  // with no agent id, so the bar is audio only.
  await create({ sourceUrl: "https://publisher.example/agent-off" });
  expect(await state(), "audio-agent, agent off").toEqual(audioOnly);

  // An agentId in the embed cannot switch it back on.
  await create({ sourceUrl: "https://publisher.example/agent-off", agentId: "agent_embed" });
  expect(await state(), "an embed's agentId, agent off").toEqual(audioOnly);
  expect(await page.evaluate(() => BeyondWords.Player.instances()[0].agentClient.agentId), "no client for it").toEqual(undefined);

  // The agent-only embed mode falls back to the audio bar where there is
  // audio, whether the project or the embed asked for it...
  await create({ sourceUrl: "https://publisher.example/agent-only-off" });
  expect(await state(), "agent mode from the project, agent off").toEqual(audioOnly);

  await create({ sourceUrl: "https://publisher.example/agent-off", embedMode: "agent" });
  expect(await state(), "agent mode from the embed, agent off").toEqual(audioOnly);

  // ...and shows nothing where there is nothing to play: no content, or an
  // item with no media. A reader who may not play the audio yet still gets
  // the publisher's offer.
  await create({ sourceUrl: "https://publisher.example/missing", embedMode: "agent" });
  expect(await state(), "agent mode, no content, agent off").toEqual("nothing");

  await create({ sourceUrl: "https://publisher.example/agent-only-off-no-media" });
  expect(await state(), "agent mode, no media, agent off").toEqual("nothing");

  await create({ sourceUrl: "https://publisher.example/agent-only-off-locked" });
  expect(await state(), "agent mode, title-only access, agent off").toEqual(audioOnly);
  expect(await page.locator(".default-player .bar").textContent(), "the offer").toContain("Subscribe to listen");

  // Moving between pages: an open chat closes when the agent goes, and comes
  // back closed rather than springing open again.
  await create({ sourceUrl: "https://publisher.example/agent-on" });
  await page.locator(".default-player .chat-button").click();
  await page.waitForTimeout(400);
  expect(await state(), "agent on, chat open").toEqual({ bar: true, chat: true, agentOnly: false, panel: true });

  await go("agent-off");
  expect(await state(), "to a page with the agent off").toEqual(audioOnly);

  await go("agent-on");
  expect(await state(), "back to a page with the agent on").toEqual({ bar: true, chat: true, agentOnly: false, panel: false });

  // While an article loads with nothing on screen (the first page, or after a
  // page with no content), the skeleton holds a place for Chat only while the
  // project's agent was last known to be on.
  await page.evaluate(() => { BeyondWords.Player.destroyAll(); });
  await page.evaluate(() => {
    new BeyondWords.Player({ target: ".beyondwords-player", projectId: 54178, playerStyle: "default", embedMode: "audio-agent", sourceUrl: "https://publisher.example/slow" });
  });
  await page.waitForTimeout(300);
  expect(await state(), "loading, agent not yet known").toEqual({ skeleton: true, skeletonChat: true });
  slow();
  await page.waitForTimeout(600);

  // An embed that switches the agent off holds no place for it either.
  await page.evaluate(() => { BeyondWords.Player.destroyAll(); });
  await page.evaluate(() => {
    new BeyondWords.Player({ target: ".beyondwords-player", projectId: 54178, playerStyle: "default", embedMode: "audio-agent", agentId: null, sourceUrl: "https://publisher.example/slow" });
  });
  await page.waitForTimeout(300);
  expect(await state(), "loading, the embed switched the agent off").toEqual({ skeleton: true, skeletonChat: false });
  slow();
  await page.waitForTimeout(600);
  expect(await state(), "loaded, the embed switched the agent off").toEqual(audioOnly);

  await page.evaluate(() => { BeyondWords.Player.destroyAll(); });
  await page.evaluate(() => {
    new BeyondWords.Player({ target: ".beyondwords-player", projectId: 54178, playerStyle: "default", embedMode: "audio-agent", sourceUrl: "https://publisher.example/slow" });
  });
  await page.waitForTimeout(300);
  slow();
  await page.waitForTimeout(600);

  await go("agent-off");
  await go("missing");
  expect(await state(), "a page with no content").toEqual("nothing");
  await page.evaluate(() => { BeyondWords.Player.instances()[0].sourceUrl = "https://publisher.example/slow"; });
  await page.waitForTimeout(300);
  expect(await state(), "loading, agent last known off").toEqual({ skeleton: true, skeletonChat: false });
  slow();
  await page.waitForTimeout(600);
  expect(await state(), "loaded, agent on").toEqual({ bar: true, chat: true, agentOnly: false, panel: false });

  // The sticky widget follows the same rule, whatever its own embed mode.
  const widget = async (name) => {
    await page.evaluate(() => window.scrollTo(0, 0));
    await create({ sourceUrl: `https://publisher.example/${name}` });
    await page.evaluate(() => Object.assign(BeyondWords.Player.instances()[0], { playbackState: "playing", currentTime: 10, duration: 60 }));
    await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
    await expect(page.locator(".default-player.fixed")).toHaveCount(1);

    const result = await page.evaluate(() => {
      const fixed = document.querySelector(".default-player.fixed");
      return { bar: !!fixed.querySelector(".bar"), agentOnly: !!fixed.querySelector(".agent-header"), chat: !!fixed.querySelector(".chat-button") };
    });
    await page.evaluate(() => window.scrollTo(0, 0));
    return result;
  };

  expect(await widget("widget-agent-on"), "agent widget, agent on").toEqual({ bar: false, agentOnly: true, chat: false });
  expect(await widget("widget-agent-off"), "agent widget, agent off").toEqual({ bar: true, agentOnly: false, chat: false });
});

// The agent on its own folds down to its header, like a chat window floating
// over the page. Folding never ends a call: the call keeps its strip, so the
// reader can still see the mic is on, mute it, or hang up.
test("default player agent fold behaviour", async ({ page }) => {
  await setUpFold(page);
  const mount = (props = {}, options = {}) => mountAgentOnly(page, props, options);
  const fold = (selector = ".default-player") => foldState(page, selector);
  const toggle = () => toggleFold(page);

  // In the page, the header folds the panel and brings it back, and the
  // caret points the way the panel will go.
  await mount();
  expect(await fold(), "open").toEqual({ expanded: "true", prop: false, caret: "up", panel: true, strip: null });
  expect(await page.locator(".default-player .agent-toggle").getAttribute("aria-label"), "the prompt is its name").toEqual(null);
  expect(await page.locator(".default-player .agent-toggle").textContent()).toContain("Ask about this article");

  await toggle();
  expect(await fold(), "folded").toEqual({ expanded: "false", prop: true, caret: "down", panel: false, strip: null });

  await toggle();
  expect(await fold(), "open again").toEqual({ expanded: "true", prop: false, caret: "up", panel: true, strip: null });

  // An embed can start it folded, and assigning the prop folds it either way.
  await mount({ initial: { agentMinimized: true } });
  expect(await fold(), "starts folded").toMatchObject({ expanded: "false", prop: true, panel: false });

  await page.evaluate(() => { BeyondWords.Player.instances()[0].agentMinimized = false; });
  await page.waitForTimeout(100);
  expect(await fold(), "unfolded by the embed").toMatchObject({ expanded: "true", panel: true });

  // Floating at the bottom of the window, the panel grows upward and folding
  // drops it to the bottom edge, so the caret is the other way round.
  await mount({}, { floating: true });
  expect(await fold(), "floating, open").toMatchObject({ expanded: "true", caret: "down" });

  await toggle();
  expect(await fold(), "floating, folded").toMatchObject({ expanded: "false", caret: "up" });
  const header = await page.locator(".default-player .agent-header").boundingBox();
  expect(Math.round(header.y + header.height), "it sits on its container's bottom edge").toEqual(800 - 16);

  // Escape folds it, and focus goes to the header that brings it back rather
  // than vanishing with the composer.
  await mount();
  await page.locator(".default-player .composer input").click();
  await page.keyboard.press("Escape");
  await page.waitForTimeout(100);
  expect(await fold(), "Escape").toMatchObject({ expanded: "false", panel: false });
  expect(await page.evaluate(() => document.activeElement?.classList.contains("agent-toggle")), "focus on the header").toEqual(true);

  await page.keyboard.press("Enter");
  await page.waitForTimeout(100);
  expect(await fold(), "Enter brings it back").toMatchObject({ expanded: "true", panel: true });

  // A call outlives folding: the strip stays, and works.
  await mount();
  await page.locator(".default-player .voice").click();
  await page.waitForFunction(() => document.querySelector(".default-player .strip")?.textContent?.includes("Listening"), null, { timeout: 3000 });

  await toggle();
  expect(await fold(), "folded mid-call").toEqual({ expanded: "false", prop: true, caret: "down", panel: false, strip: "Listening… Mute End" });

  await page.locator(".default-player .strip .mic").click();
  await page.waitForTimeout(100);
  expect((await fold()).strip, "muted from the folded strip").toEqual("Muted Unmute End");

  await page.locator(".default-player .strip .pill", { hasText: "End" }).click();
  await page.waitForTimeout(300);
  expect(await fold(), "hung up from the folded strip").toEqual({ expanded: "false", prop: true, caret: "down", panel: false, strip: null });

  // Folding the panel slides it shut, as unfolding slides it open: the style
  // reset must not catch it on the way out. The bar's chat panel too.
  const closesSliding = async (trigger, selector) => await page.evaluate(async ([trigger, selector]) => {
    document.querySelector(trigger).click();
    const seen = [];
    for (let frame = 0; frame < 6; frame++) {
      await new Promise((resolve) => requestAnimationFrame(resolve));
      const panel = document.querySelector(selector);
      if (panel) { seen.push(panel.classList.contains("animating") && getComputedStyle(panel).animationName !== "none"); }
    }
    return seen.length > 0 && seen.every(Boolean);
  }, [trigger, selector]);

  await mount({}, { animate: true });
  expect(await closesSliding(".default-player .agent-toggle", ".default-player .agent-body"), "the agent panel").toEqual(true);

  // Changing its mind halfway (fold, then unfold before the slide ends) still
  // settles: nothing is left marked as animating, out of the style reset.
  await mount({}, { animate: true });
  expect(await page.evaluate(async () => {
    const toggle = document.querySelector(".default-player .agent-toggle");
    toggle.click();
    await new Promise((resolve) => setTimeout(resolve, 60));
    toggle.click();
    await new Promise((resolve) => setTimeout(resolve, 600));
    return document.querySelectorAll(".default-player.animating, .default-player .chat-unfold.animating").length;
  }), "reversed halfway").toEqual(0);

  await mount({ later: { embedMode: "audio-agent" } }, { animate: true });
  await page.locator(".default-player .chat-button").click();
  await page.waitForTimeout(400);
  expect(await closesSliding(".default-player .chat-button", ".default-player .chat-unfold"), "the bar's chat panel").toEqual(true);

  // The docked widget showing the agent folds with its header kept at the
  // bottom, beside the hairline, and has the widget's close button.
  await mount({ later: { embedMode: "audio", widgetStyle: "default", widgetPosition: "auto", widgetEmbedMode: "agent" } });
  await page.evaluate(() => Object.assign(BeyondWords.Player.instances()[0], { playbackState: "playing", currentTime: 10, duration: 60 }));
  await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
  await expect(page.locator(".default-player.fixed .agent-header")).toHaveCount(1);

  const docked = async () => await page.evaluate(() => {
    const widget = document.querySelector(".default-player.fixed");
    const header = widget.querySelector(".agent-header").getBoundingClientRect();
    const hairline = widget.querySelector(".agent-body .hairline")?.getBoundingClientRect();

    return {
      caret: widget.querySelector(".agent-caret").classList.contains("flipped") ? "up" : "down",
      headerBottom: Math.round(header.bottom),
      hairlineOnHeader: hairline ? Math.round(hairline.bottom) === Math.round(header.top) : null,
      close: widget.querySelector(".agent-close button")?.getAttribute("aria-label") || null,
    };
  });

  expect(await docked(), "docked, open").toEqual({ caret: "down", headerBottom: 800 - 16, hairlineOnHeader: true, close: "Close widget" });

  await page.locator(".default-player.fixed .agent-toggle").click();
  await page.waitForTimeout(100);
  expect(await docked(), "docked, folded").toEqual({ caret: "up", headerBottom: 800 - 16, hairlineOnHeader: null, close: "Close widget" });

  await page.locator(".default-player.fixed .agent-close button").click();
  await page.waitForTimeout(400);
  expect(await page.locator(".default-player.fixed").count(), "closed").toEqual(0);
  expect(await page.evaluate(() => BeyondWords.Player.instances()[0].widgetStyle)).toEqual("closed-by-user");
});

// The awkward moments of folding: a panel that has changed height since it
// opened, a floating container shown after the player loads, a fold the page
// asks for, the reader's draft, and focus when a folded call ends.
test("default player agent fold edge cases behaviour", async ({ page }) => {
  await setUpFold(page);

  // Folding slides from the panel's height now, not from when it opened, and
  // takes the folding time, not the unfolding time.
  const foldFrames = async (trigger) => await page.evaluate(async (trigger) => {
    const body = () => document.querySelector(".default-player .agent-body");
    const before = Math.round(body().getBoundingClientRect().height);
    if (trigger === "header") {
      document.querySelector(".default-player .agent-toggle").click();
    } else {
      [...document.querySelectorAll(".default-player .strip .pill")].find((pill) => pill.textContent.trim() === "End").click();
    }

    const heights = [];
    let duration = null;
    for (let frame = 0; frame < 12 && body(); frame++) {
      await new Promise((resolve) => requestAnimationFrame(resolve));
      if (!body()) { break; }
      heights.push(Math.round(body().getBoundingClientRect().height));
      if (getComputedStyle(body()).animationName !== "none") { duration = duration || getComputedStyle(body()).animationDuration; }
    }

    return { before, tallest: Math.max(...heights), duration };
  }, trigger);

  const unfoldThenWait = async () => {
    await toggleFold(page);
    await page.waitForTimeout(400);
  };

  // A conversation grows the panel after it opened.
  await mountAgentOnly(page, { initial: { agentMinimized: true } }, { animate: true });
  await unfoldThenWait();
  const input = page.locator(".default-player .composer input");
  await input.click();
  await input.type("What's new?");
  await input.press("Enter");
  await page.waitForTimeout(700);
  const grown = await foldFrames("header");
  expect(grown.tallest, `after a conversation: ${JSON.stringify(grown)}`).toBeLessThanOrEqual(grown.before + 1);
  expect(grown.duration, "in the folding time").toEqual("0.18s");

  // A call ends while the panel is folded down to its strip.
  await mountAgentOnly(page, { initial: { agentMinimized: true } }, { animate: true });
  await unfoldThenWait();
  await page.locator(".default-player .voice").click();
  await page.waitForFunction(() => document.querySelector(".default-player .strip")?.textContent?.includes("Listening"), null, { timeout: 3000 });
  await toggleFold(page);
  await page.waitForTimeout(300);
  const ended = await foldFrames("end");
  expect(ended.tallest, `a call ended while folded: ${JSON.stringify(ended)}`).toBeLessThanOrEqual(ended.before + 1);

  // Ending a folded call from the keyboard leaves focus on the header.
  await mountAgentOnly(page);
  await page.locator(".default-player .voice").click();
  await page.waitForFunction(() => document.querySelector(".default-player .strip")?.textContent?.includes("Listening"), null, { timeout: 3000 });
  await toggleFold(page);
  await page.locator(".default-player .strip .pill", { hasText: "End" }).focus();
  await page.keyboard.press("Enter");
  await page.waitForTimeout(300);
  expect(await foldState(page), "the call ended").toMatchObject({ expanded: "false", strip: null });
  expect(await page.evaluate(() => document.activeElement?.classList.contains("agent-toggle")), "focus on the header").toEqual(true);

  // A floating container the page shows after the player has loaded.
  await mountAgentOnly(page, {}, { floating: true, hidden: true });
  await page.evaluate(() => { document.querySelector("#floating").style.display = "block"; });
  await page.waitForTimeout(200);
  expect((await foldState(page)).caret, "shown after loading, open").toEqual("down");

  // A floating panel taller than its window runs off the top. It is still
  // anchored at the bottom, and folding it does not turn the caret around.
  await page.setViewportSize({ width: 1280, height: 150 });
  await mountAgentOnly(page, { later: { shortcuts: ["What's new?", "Catch me up", "Surprise me"] } }, { floating: true });
  expect(await page.evaluate(() => document.querySelector("#floating").getBoundingClientRect().top < 0), "it overflows").toEqual(true);
  expect((await foldState(page)).caret, "taller than the window, open").toEqual("down");
  await toggleFold(page);
  expect((await foldState(page)).caret, "and folded").toEqual("up");
  await page.setViewportSize({ width: 1280, height: 800 });

  // A panel that loads floating does not spin its caret into place.
  const turns = await page.evaluate(async () => {
    BeyondWords.Player.destroyAll();
    document.querySelector("#floating")?.remove();
    window.disableAnimation = false;

    const wrapper = document.createElement("div");
    wrapper.id = "floating";
    wrapper.style.cssText = "position: fixed; right: 16px; bottom: 16px; width: 400px; z-index: 999";
    const target = document.createElement("div");
    target.style.cssText = "margin: 0; max-width: none";
    wrapper.appendChild(target);
    document.body.appendChild(wrapper);

    const player = new BeyondWords.Player({ target });
    Object.assign(player, { playerStyle: "default", agentId: "agent_test", embedMode: "agent", content: [{ title: "An article", audio: [{ id: 1, url: "http://example.com/a.mp3", contentType: "audio/mpeg", duration: 60 }] }] });

    const seen = [];
    for (let frame = 0; frame < 30; frame++) {
      await new Promise((resolve) => requestAnimationFrame(resolve));
      const caret = document.querySelector(".default-player .agent-caret");
      if (caret) { seen.push(getComputedStyle(caret).transform); }
    }
    return [...new Set(seen)];
  });
  expect(turns, "one angle from the first frame").toHaveLength(1);

  // The page folds it while the reader has scrolled away from it: focus
  // leaves the composer without dragging the page back up to the panel (the
  // page only closes up by what the panel lost).
  await mountAgentOnly(page);
  await page.locator(".default-player .composer input").click();
  await page.evaluate(() => window.scrollTo(0, 600));
  expect(await page.evaluate(async () => {
    BeyondWords.Player.instances()[0].agentMinimized = true;
    await new Promise((resolve) => setTimeout(resolve, 100));
    const toggle = document.querySelector(".default-player .agent-toggle");
    return { headerOutOfView: toggle.getBoundingClientRect().bottom < 0, focus: document.activeElement === toggle };
  }), "folded by the page").toEqual({ headerOutOfView: true, focus: true });

  // The reader's draft survives a fold.
  await mountAgentOnly(page, { later: { shortcuts: ["What's new?", "Catch me up"] } });
  const draft = page.locator(".default-player .composer input");
  await draft.click();
  await draft.type("Half a question");
  await page.keyboard.press("Escape");
  await page.keyboard.press("Enter");
  await page.waitForTimeout(100);
  expect(await draft.inputValue(), "the draft").toEqual("Half a question");

  // Escape on a shortcut closes the list, not the panel.
  await draft.fill("");
  await draft.press("/");
  await page.waitForTimeout(100);
  await page.locator(".default-player .shortcuts .shortcut-row").first().focus();
  await page.keyboard.press("Escape");
  await page.waitForTimeout(100);
  expect(await page.evaluate(() => ({
    list: !!document.querySelector(".default-player .shortcuts"),
    expanded: document.querySelector(".default-player .agent-toggle").getAttribute("aria-expanded"),
    focus: document.activeElement?.classList.contains("input"),
  })), "Escape on a shortcut").toEqual({ list: false, expanded: "true", focus: true });
});

// How many distinct values a property takes over ~1s: 1 means it is not moving.
const moves = async (page, selector, property) => await page.evaluate(async ([selector, property]) => {
  const element = document.querySelector(selector);
  if (!element) { return 0; }

  const seen = new Set();

  for (let i = 0; i < 6; i++) {
    seen.add(getComputedStyle(element)[property]);
    await new Promise((resolve) => setTimeout(resolve, 160));
  }

  return seen.size;
}, [selector, property]);

const stripText = async (page) => await page.evaluate(() => (
  document.querySelector(".default-player .strip")?.textContent?.trim() || ""
));

const playback = async (page) => await page.evaluate(() => BeyondWords.Player.instances()[0].playbackState);

const answerLength = async (page) => await page.evaluate(() => {
  const answer = [...document.querySelectorAll(".default-player .thread > div")].at(-1);
  return (answer?.querySelector(".answer-col")?.textContent || "").trim().length;
});

// Mounts the player and opens the chat panel, whichever surface holds it.
const openPanel = async (page, params) => {
  await page.evaluate(async (params) => {
    const audio = [{ id: 1, url: "http://example.com/a.mp3", contentType: "audio/mpeg", duration: 60 }];

    BeyondWords.Player.destroyAll();
    const player = new BeyondWords.Player({ target: ".beyondwords-player" });

    Object.assign(player, {
      playerStyle: "default",
      agentId: "agent_test",
      content: [{ title: "An article", audio }],
      ...params,
    });

    await new Promise((resolve) => setTimeout(resolve, 400));
  }, params);

  // The agent-only embed is the panel; the bar has to be asked for it.
  const button = page.locator(".default-player .chat-button");
  if (await button.count()) {
    await button.click();
    await page.waitForTimeout(350);
  }
};

const panelState = async (page) => await page.evaluate(() => {
  const root = document.querySelector(".default-player");

  return {
    chips: [...root.querySelectorAll(".empty-chips button")].map((chip) => chip.textContent.trim()),
    canType: !!root.querySelector(".composer:not(.spent) input"),
    thread: [...root.querySelectorAll(".thread > div")].map((row) => {
      const copy = row.cloneNode(true);
      copy.querySelectorAll(".citation").forEach((citation) => citation.remove());
      return copy.textContent.trim();
    }),
    ctaHref: root.querySelector(".thread .locked-answer a, .composer.spent a")?.getAttribute("href") || null,
  };
});

const shortcutRows = async (page) => await page.evaluate(() => (
  [...document.querySelectorAll(".default-player .shortcuts .shortcut-row")].map((row) => row.textContent.trim())
));

// The fold tests' page: the voice and text sessions stubbed, so a call can
// start and a question gets an answer that grows the thread.
const setUpFold = async (page) => {
  await stubAuthService(page);
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("http://localhost:8000");
  await waitForStylesToLoad(page);

  await page.evaluate(() => {
    let eventId = 0;
    window.__elevenLabsClientStub = {
      Conversation: {
        startSession: async (config) => {
          if (!config.textOnly) { setTimeout(() => config.onStatusChange?.({ status: "connected" }), 20); }
          return {
            sendUserMessage: () => {
              const id = ++eventId;
              setTimeout(() => config.onAgentChatResponsePart?.({ type: "start", text: "", event_id: id }), 50);
              setTimeout(() => config.onAgentChatResponsePart?.({ type: "delta", text: "An answer long enough to take a line or two of the panel, so the thread grows.", event_id: id }), 100);
              setTimeout(() => config.onAgentChatResponsePart?.({ type: "stop", text: "", event_id: id }), 150);
            },
            sendUserActivity: () => {},
            setMicMuted: () => {},
            endSession: async () => {},
          };
        },
      },
    };
  });
};

// The agent-only embed, in the page or in a publisher's floating container
// (hidden at first, if asked). props.initial goes to the constructor, and
// props.later is assigned once it exists, as an embed's runtime changes are.
const mountAgentOnly = async (page, props = {}, { floating = false, hidden = false, animate = false } = {}) => {
  await page.evaluate(async ([props, floating, hidden, animate]) => {
    BeyondWords.Player.destroyAll();
    document.querySelector("#floating")?.remove();
    window.disableAnimation = !animate;
    window.scrollTo(0, 0);

    let target = ".beyondwords-player";
    if (floating) {
      const wrapper = document.createElement("div");
      wrapper.id = "floating";
      wrapper.style.cssText = `position: fixed; right: 16px; bottom: 16px; width: 400px; z-index: 999; display: ${hidden ? "none" : "block"}`;
      target = document.createElement("div");
      // The harness page spaces out .beyondwords-player, which the target becomes.
      target.style.cssText = "margin: 0; max-width: none";
      wrapper.appendChild(target);
      document.body.appendChild(wrapper);
    }

    const player = new BeyondWords.Player({ target, ...props.initial });
    Object.assign(player, {
      playerStyle: "default",
      agentId: "agent_test",
      embedMode: "agent",
      content: [{ title: "An article", audio: [{ id: 1, url: "http://example.com/a.mp3", contentType: "audio/mpeg", duration: 60 }] }],
      ...props.later,
    });

    await new Promise((resolve) => setTimeout(resolve, 400));
  }, [props, floating, hidden, animate]);
};

const foldState = async (page, selector = ".default-player") => await page.evaluate((selector) => {
  const root = document.querySelector(selector);
  const toggle = root.querySelector(".agent-toggle");

  return {
    expanded: toggle.getAttribute("aria-expanded"),
    prop: BeyondWords.Player.instances()[0].agentMinimized,
    caret: root.querySelector(".agent-caret").classList.contains("flipped") ? "up" : "down",
    panel: !!root.querySelector(".composer input"),
    strip: root.querySelector(".strip")?.textContent.replace(/\s+/g, " ").trim() || null,
  };
}, selector);

const toggleFold = async (page) => {
  await page.locator(".default-player .agent-toggle").click();
  await page.waitForTimeout(100);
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
