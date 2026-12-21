import RealAgentClient from "../../src/helpers/realAgentClient";
import MockAgentClient from "./mockAgentClient";

// A fake with the SDK's exact surface: startSession resolves to a
// conversation, and the tests fire the callbacks the way the platform would.
const fakeSdk = () => {
  const calls = { configs: [], conversations: [] };

  const sdk = {
    Conversation: {
      startSession: async (config) => {
        const conversation = {
          config,
          sent: [],
          activityCount: 0,
          micMuted: null,
          ended: false,
          sendUserMessage: (text) => conversation.sent.push(text),
          sendUserActivity: () => { conversation.activityCount += 1; },
          setMicMuted: (muted) => { conversation.micMuted = muted; },
          endSession: async () => { conversation.ended = true; },

          emitStatus: (status) => config.onStatusChange?.({ status }),
          emitMode: (mode) => config.onModeChange?.({ mode }),
          emitMessage: (message, role, eventId = 1) => config.onMessage?.({ message, role, source: role === "agent" ? "ai" : "user", event_id: eventId }),
          emitPart: (type, text, eventId = 1) => config.onAgentChatResponsePart?.({ type, text, event_id: eventId }),
          emitCorrection: (corrected, eventId = 1, original = "x") => config.onAgentResponseCorrection?.({ original_agent_response: original, corrected_agent_response: corrected, event_id: eventId }),
          emitMCPToolCall: (payload) => config.onMCPToolCall?.(payload),
          emitAgentToolResponse: (payload) => config.onAgentToolResponse?.(payload),
          emitDisconnect: (details = { reason: "agent" }) => config.onDisconnect?.(details),
        };

        calls.configs.push(config);
        calls.conversations.push(conversation);
        return conversation;
      },
    },
  };

  return { sdk, calls };
};

// A fake AuthApiClient with the auth service's two answers: a signed websocket
// url for text, a WebRTC token for voice. Each call returns a distinct
// credential, as the real one does.
const fakeAuthClient = (calls = { modes: [], sessions: [] }) => ({
  agentSession: async ({ mode, ...credentials }) => {
    calls.modes.push(mode);
    calls.sessions.push(credentials);
    const n = calls.modes.length;

    return mode === "voice"
      ? { connection_type: "webrtc", conversation_token: `token_${n}`, livekit_url: "wss://livekit.rtc.eu.residency.elevenlabs.io", expires_at: 1790597571 }
      : { connection_type: "websocket", signed_url: `wss://api.elevenlabs.io/v1/convai/conversation?conversation_signature=sig_${n}`, expires_at: 1790597571 };
  },
});

const newClient = (overrides = {}) => {
  const { sdk, calls } = fakeSdk();
  calls.modes = [];
  calls.sessions = [];

  const client = new RealAgentClient({
    agentId: "agent_123",
    authClient: fakeAuthClient(calls),
    loadSdk: async () => sdk,
    dynamicVariables: () => ({ project_id: 54044, content_id: "content-uuid", title: "A story", source_id: undefined }),
    ...overrides,
  });

  return { client, calls };
};

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

describe("realAgentClient", () => {
  it("has the same public surface as the mock client", () => {
    const real = new RealAgentClient({ agentId: "agent_123" });
    const mock = new MockAgentClient();

    for (const method of ["subscribe", "startSession", "sendUserMessage", "sendUserActivity", "setMicMuted", "interrupt", "endSession", "cancelConnect", "appendLocked"]) {
      expect(typeof real[method], method).toEqual("function");
      expect(typeof mock[method], method).toEqual("function");
    }

    expect(real.state).toEqual(mock.state);
    expect(real.canInterrupt).toEqual(false);
    expect(mock.canInterrupt).toEqual(true);
  });

  it("does not load the SDK or create placeholder replies without an agent id", async () => {
    const loadSdk = vi.fn();
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const client = new RealAgentClient({ loadSdk });

    client.sendUserMessage("Anyone there?");
    await client.startSession();

    expect(loadSdk).not.toHaveBeenCalled();
    expect(client.state).toMatchObject({ kind: "none", status: "idle", thread: [] });
    expect(warn).toHaveBeenCalledTimes(2);
  });

  it("starts a text session on the first typed send and flushes the message once connected", async () => {
    const { client, calls } = newClient();

    client.sendUserMessage("What happened?");

    // The rows appear immediately, before the session resolves.
    expect(client.state.kind).toEqual("text");
    expect(client.state.status).toEqual("idle");
    expect(client.state.thread.map((row) => row.role)).toEqual(["reader", "agent"]);
    expect(client.state.thread[1]).toMatchObject({ typing: true, streaming: true, spoken: false, citations: [] });

    await settle();

    expect(calls.configs).toHaveLength(1);
    expect(calls.modes, "a text credential was requested").toEqual(["text"]);
    expect(calls.configs[0]).toMatchObject({ connectionType: "websocket", signedUrl: "wss://api.elevenlabs.io/v1/convai/conversation?conversation_signature=sig_1", textOnly: true });
    expect(calls.configs[0].agentId, "the agent id never reaches the SDK").toBeUndefined();
    expect(calls.configs[0].dynamicVariables).toEqual({ project_id: 54044, content_id: "content-uuid", title: "A story" });
    expect(calls.conversations[0].sent).toEqual(["What happened?"]);
  });

  it("opens a voice call with the WebRTC token and server from the auth service", async () => {
    const { client, calls } = newClient();

    await client.startSession();

    expect(calls.modes).toEqual(["voice"]);
    expect(calls.configs[0]).toMatchObject({ connectionType: "webrtc", conversationToken: "token_1", livekitUrl: "wss://livekit.rtc.eu.residency.elevenlabs.io" });
    expect(calls.configs[0].signedUrl).toBeUndefined();
    expect(calls.configs[0].textOnly).toBeUndefined();
  });

  it("asks for a fresh credential on every session, since each is single-use", async () => {
    const { client, calls } = newClient();

    client.sendUserMessage("First?");
    await settle();
    client.endSession();
    client.sendUserMessage("Second?");
    await settle();

    expect(calls.modes).toEqual(["text", "text"]);
    expect(calls.configs.map((config) => config.signedUrl)).toEqual([
      "wss://api.elevenlabs.io/v1/convai/conversation?conversation_signature=sig_1",
      "wss://api.elevenlabs.io/v1/convai/conversation?conversation_signature=sig_2",
    ]);
  });

  it("asks for an anonymous session when the player has no auth provider", async () => {
    const { client, calls } = newClient();

    await client.startSession();

    expect(calls.sessions).toEqual([{ integrationType: undefined, sessionToken: undefined }]);
  });

  it("sends the reader's session token with the auth request, as verify does", async () => {
    const fetchMock = vi.fn(async () => ({ status: 200, text: async () => "ghost_session_token" }));
    vi.stubGlobal("fetch", fetchMock);

    const { client, calls } = newClient({ authProvider: "ghost" });
    await client.startSession();

    expect(fetchMock).toHaveBeenCalledWith("/members/api/session");
    expect(calls.sessions).toEqual([{ integrationType: "ghost", sessionToken: "ghost_session_token" }]);
    expect(calls.configs[0]).toMatchObject({ connectionType: "webrtc", conversationToken: "token_1" });

    vi.unstubAllGlobals();
  });

  it("sends the token the embed supplies, for a provider that takes one", async () => {
    const withToken = newClient({ authProvider: "dn_media", authToken: "dn_token" });
    await withToken.client.startSession();

    const withoutToken = newClient({ authProvider: "dn_media", authToken: null });
    await withoutToken.client.startSession();

    expect(withToken.calls.sessions).toEqual([{ integrationType: "dn_media", sessionToken: "dn_token" }]);
    expect(withoutToken.calls.sessions, "no token, an anonymous session").toEqual([{ integrationType: undefined, sessionToken: undefined }]);
  });

  it("falls back to an anonymous session when the provider has no token", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => ({ status: 401, text: async () => "" })));

    const { client, calls } = newClient({ authProvider: "ghost" });
    await client.startSession();

    expect(calls.sessions).toEqual([{ integrationType: undefined, sessionToken: undefined }]);
    expect(calls.configs, "the session still opens").toHaveLength(1);

    vi.unstubAllGlobals();
  });

  it("treats a refused auth request as a failed connect", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const authClient = { agentSession: async () => { throw new Error("Failed to fetch https://auth.example.com/agent/session"); } };

    const text = newClient({ authClient });
    text.client.sendUserMessage("What happened?");
    await settle();

    expect(text.calls.configs, "the SDK was never asked to connect").toHaveLength(0);
    expect(text.client.state).toMatchObject({ kind: "none", status: "idle" });
    expect(text.client.state.thread, "the question stays, the blank bubble goes").toMatchObject([{ role: "reader", text: "What happened?" }]);

    const voice = newClient({ authClient });
    await voice.client.startSession();

    expect(voice.calls.configs).toHaveLength(0);
    expect(voice.client.state).toMatchObject({ kind: "none", status: "idle" });
    expect(warn).toHaveBeenCalledTimes(2);
  });

  it("never connects when the connect is cancelled while auth is still answering", async () => {
    let resolveAuth;
    const authClient = { agentSession: () => new Promise((resolve) => { resolveAuth = resolve; }) };
    const { client, calls } = newClient({ authClient });

    client.startSession();
    await settle();
    client.cancelConnect();

    resolveAuth({ connection_type: "webrtc", conversation_token: "token_late" });
    await settle();

    expect(calls.configs).toHaveLength(0);
    expect(client.state).toMatchObject({ kind: "none", status: "idle" });
  });

  it("passes the API-provided agent overrides supported by the SDK", async () => {
    const sessionConfig = {
      firstMessage: "Hello from Zoe",
      model: "gemini-2.0-flash",
      systemPrompt: "Answer from the article",
      language: "fr",
      voiceId: "voice_123",
      voiceModelId: "eleven_turbo_v2",
    };

    const text = newClient({ sessionConfig });
    text.client.sendUserMessage("Que s'est-il passé ?");
    await settle();

    expect(text.calls.configs[0].overrides).toEqual({
      agent: {
        prompt: { prompt: "Answer from the article", llm: "gemini-2.0-flash" },
        firstMessage: "",
        language: "fr",
      },
      tts: { voiceId: "voice_123" },
    });

    const voice = newClient({ sessionConfig });
    await voice.client.startSession();

    expect(voice.calls.configs[0].overrides.agent.firstMessage).toEqual("Hello from Zoe");
    expect(voice.calls.configs[0].overrides.tts).toEqual({ voiceId: "voice_123" });
  });

  it("streams a text reply from response parts and ignores the duplicate whole message", async () => {
    const { client, calls } = newClient();

    client.sendUserMessage("What happened?");
    await settle();
    const conversation = calls.conversations[0];

    conversation.emitPart("start", "", 7);
    conversation.emitPart("delta", "It ", 7);
    conversation.emitPart("delta", "launched.", 7);

    expect(client.state.thread[1]).toMatchObject({ text: "It launched.", typing: false, streaming: true });

    conversation.emitPart("stop", "", 7);
    conversation.emitMessage("It launched.", "agent", 7);

    expect(client.state.thread).toHaveLength(2);
    expect(client.state.thread[1]).toMatchObject({ text: "It launched.", streaming: false });
    expect(client.state.announced).toEqual("It launched.");
  });

  it("ignores the empty agent message sent while the platform's tools run", async () => {
    const { client, calls } = newClient();

    client.sendUserMessage("What are today's top stories?");
    await settle();
    const conversation = calls.conversations[0];

    // Observed live: an empty agent_response arrives first, then the real
    // reply streams. The pending bubble must wait for the real one.
    conversation.emitMessage("", "agent");
    expect(client.state.thread[1]).toMatchObject({ text: "", streaming: true });

    conversation.emitPart("start", "", 2);
    conversation.emitPart("delta", "Here are the top stories.", 2);
    conversation.emitPart("stop", "", 2);

    expect(client.state.thread).toHaveLength(2);
    expect(client.state.thread[1]).toMatchObject({ text: "Here are the top stories.", streaming: false });
  });

  it("keeps the reply open through the platform's empty tool-call turn", async () => {
    const { client, calls } = newClient();

    client.sendUserMessage("What are today's top stories?");
    await settle();
    const conversation = calls.conversations[0];

    // Observed live: start/stop with no deltas while tools run, then the
    // same event_id starts again with the real answer.
    conversation.emitPart("start", "", 2);
    conversation.emitPart("stop", "", 2);
    expect(client.state.thread).toHaveLength(2);
    expect(client.state.thread[1]).toMatchObject({ text: "", streaming: true });

    conversation.emitPart("start", "", 2);
    conversation.emitPart("delta", "Here are the top stories.", 2);
    conversation.emitPart("stop", "", 2);

    expect(client.state.thread).toHaveLength(2);
    expect(client.state.thread[1]).toMatchObject({ text: "Here are the top stories.", streaming: false });
    expect(client.state.announced).toEqual("Here are the top stories.");
  });

  it("turns successful MCP article results into citations for the matching answer", async () => {
    const { client, calls } = newClient();

    client.sendUserMessage("What are today's top stories?");
    await settle();
    const conversation = calls.conversations[0];

    conversation.emitMCPToolCall({
      state: "success",
      result: [{
        type: "text",
        text: JSON.stringify({ articles: [
          { title: "First story", sourceUrl: "https://news.example/first" },
          { title: "Second story", sourceUrl: "https://news.example/second" },
        ] }),
      }],
    });
    conversation.emitPart("start", "", 12);
    conversation.emitPart("delta", "The Second story has the latest details.", 12);
    conversation.emitPart("stop", "", 12);

    expect(client.state.thread[1]).toMatchObject({
      citations: [{ title: "Second story", url: "https://news.example/second" }],
      streaming: false,
    });
  });

  it("accepts the full ElevenLabs tool payload and deduplicates repeated events", async () => {
    const { client, calls } = newClient();

    client.sendUserMessage("Send the article");
    await settle();
    const conversation = calls.conversations[0];
    const event = {
      event_id: 14,
      is_error: false,
      full_tool_result: JSON.stringify({
        content: [{
          type: "text",
          text: JSON.stringify({ title: "The article", sourceUrl: "https://news.example/article" }),
        }],
      }),
    };

    conversation.emitPart("start", "", 14);
    conversation.emitAgentToolResponse(event);
    conversation.emitAgentToolResponse(event);
    conversation.emitPart("delta", "Here is the article.", 14);
    conversation.emitPart("stop", "", 14);

    expect(client.state.thread[1].citations).toEqual([
      { title: "The article", url: "https://news.example/article" },
    ]);
  });

  it("drops an unanswered bubble when the reader asks again mid-turn", async () => {
    const { client, calls } = newClient();

    client.sendUserMessage("First question");
    await settle();
    const conversation = calls.conversations[0];

    conversation.emitPart("start", "", 2);
    conversation.emitPart("stop", "", 2);

    client.sendUserMessage("Second question");

    expect(client.state.thread.map((row) => [row.role, row.text])).toEqual([
      ["reader", "First question"],
      ["reader", "Second question"],
      ["agent", ""],
    ]);

    conversation.emitPart("start", "", 3);
    conversation.emitPart("delta", "Answering the second.", 3);
    conversation.emitPart("stop", "", 3);

    expect(client.state.thread[2]).toMatchObject({ text: "Answering the second.", streaming: false });
  });

  it("fills the pending reply from a whole message when the platform sends no parts", async () => {
    const { client, calls } = newClient();

    client.sendUserMessage("What happened?");
    await settle();

    calls.conversations[0].emitMessage("It launched.", "agent");

    expect(client.state.thread).toHaveLength(2);
    expect(client.state.thread[1]).toMatchObject({ text: "It launched.", streaming: false, typing: false });
    expect(client.state.announced).toEqual("It launched.");
  });

  it("accepts a whole-message reply after an earlier turn used response parts", async () => {
    const { client, calls } = newClient();

    client.sendUserMessage("First question");
    await settle();
    const conversation = calls.conversations[0];

    conversation.emitPart("start", "", 1);
    conversation.emitPart("delta", "First answer.", 1);
    conversation.emitPart("stop", "", 1);

    client.sendUserMessage("Second question");
    conversation.emitMessage("Second answer.", "agent", 2);

    expect(client.state.thread.map((row) => [row.role, row.text])).toEqual([
      ["reader", "First question"],
      ["agent", "First answer."],
      ["reader", "Second question"],
      ["agent", "Second answer."],
    ]);
    expect(client.state.thread.at(-1)).toMatchObject({ streaming: false, typing: false });
    expect(client.state.announced).toEqual("Second answer.");
  });

  it("does not correlate reused event ids to a reply from an ended session", async () => {
    const { client, calls } = newClient();

    client.sendUserMessage("First session question");
    await settle();
    calls.conversations[0].emitPart("start", "", 1);
    calls.conversations[0].emitPart("delta", "First session answer.", 1);
    calls.conversations[0].emitPart("stop", "", 1);
    client.endSession();

    client.sendUserMessage("Second session question");
    await settle();
    calls.conversations[1].emitMessage("Second session answer.", "agent", 1);

    expect(client.state.thread.map((row) => [row.role, row.text])).toEqual([
      ["reader", "First session question"],
      ["agent", "First session answer."],
      ["reader", "Second session question"],
      ["agent", "Second session answer."],
    ]);
    expect(client.state.thread.at(-1)).toMatchObject({ streaming: false, typing: false });
  });

  it("runs a voice call through connecting, listening and talking", async () => {
    const { client, calls } = newClient();

    client.startSession();
    expect(client.state).toMatchObject({ kind: "voice", status: "connecting" });

    await settle();
    const conversation = calls.conversations[0];
    expect(conversation.config.textOnly).toBeUndefined();

    conversation.emitStatus("connected");
    expect(client.state.status).toEqual("listening");
    expect(client.state.thread).toHaveLength(0);

    conversation.emitMessage("What changed this week?", "user");
    expect(client.state.thread).toMatchObject([{ role: "reader", text: "What changed this week?" }]);

    conversation.emitMode("speaking");
    expect(client.state.status).toEqual("talking");

    conversation.emitMessage("Quite a lot.", "agent");
    expect(client.state.thread[1]).toMatchObject({ role: "agent", text: "Quite a lot.", spoken: true, streaming: false });

    conversation.emitMode("listening");
    expect(client.state.status).toEqual("listening");
  });

  it("keeps typed asks inside the call and marks the reply spoken", async () => {
    const { client, calls } = newClient();

    client.startSession();
    await settle();
    const conversation = calls.conversations[0];
    conversation.emitStatus("connected");

    client.setMicMuted(true);
    expect(conversation.micMuted).toEqual(true);
    expect(client.state.muted).toEqual(true);

    client.sendUserMessage("And in writing?");
    expect(client.state.kind).toEqual("voice");
    expect(conversation.sent).toEqual(["And in writing?"]);
    expect(client.state.thread[1]).toMatchObject({ role: "agent", spoken: true });
  });

  it("marks the break between conversations when switching kinds", async () => {
    const { client, calls } = newClient();

    client.sendUserMessage("Hello");
    await settle();

    client.startSession();
    await settle();

    expect(calls.conversations[0].ended).toEqual(true);

    calls.conversations[1].emitStatus("connected");
    const dividers = client.state.thread.filter((row) => row.role === "divider");
    expect(dividers).toMatchObject([{ text: "New voice chat — nothing carries over" }]);
  });

  it("ends the session on demand and marks where a call stopped", async () => {
    const { client, calls } = newClient();

    client.startSession();
    await settle();
    const conversation = calls.conversations[0];
    conversation.emitStatus("connected");

    client.endSession();

    expect(conversation.ended).toEqual(true);
    expect(client.state).toMatchObject({ kind: "none", status: "idle" });
    expect(client.state.thread.at(-1)).toMatchObject({ role: "divider", text: "Chat ended" });

    // Stale callbacks from the closed conversation change nothing.
    conversation.emitMode("speaking");
    expect(client.state.status).toEqual("idle");
  });

  it("does not mark ended text conversations", async () => {
    const { client, calls } = newClient();

    client.sendUserMessage("Hello");
    await settle();
    calls.conversations[0].emitPart("start", "", 1);
    calls.conversations[0].emitPart("stop", "", 1);

    client.endSession();

    expect(client.state.thread.filter((row) => row.role === "divider")).toHaveLength(0);
  });

  it("never opens a session when the connect is cancelled straight away", async () => {
    const { client, calls } = newClient();

    client.startSession();
    client.cancelConnect();

    expect(client.state).toMatchObject({ kind: "none", status: "idle" });

    await settle();

    expect(calls.configs).toHaveLength(0);
    expect(client.state.thread).toHaveLength(0);
  });

  it("closes a session that resolves after the connect was cancelled", async () => {
    let conversation;
    let resolveSession;

    const sdk = {
      Conversation: {
        startSession: (config) => new Promise((resolve) => {
          conversation = { config, ended: false, endSession: async () => { conversation.ended = true; } };
          resolveSession = () => resolve(conversation);
        }),
      },
    };

    const client = new RealAgentClient({ agentId: "agent_123", authClient: fakeAuthClient(), loadSdk: async () => sdk });

    client.startSession();
    await settle();
    client.cancelConnect();

    resolveSession();
    await settle();

    expect(conversation.ended).toEqual(true);
    expect(client.state).toMatchObject({ kind: "none", status: "idle" });
    expect(client.state.thread).toHaveLength(0);
  });

  it("recovers when the session cannot start", async () => {
    const failingSdk = { Conversation: { startSession: async () => { throw new Error("mic denied"); } } };
    const client = new RealAgentClient({ agentId: "agent_123", authClient: fakeAuthClient(), loadSdk: async () => failingSdk });

    client.startSession();
    await settle();

    expect(client.state).toMatchObject({ kind: "none", status: "idle" });
    expect(client.state.thread).toHaveLength(0);
  });

  it("keeps the question but drops the blank bubble when a text session fails", async () => {
    const failingSdk = { Conversation: { startSession: async () => { throw new Error("agent not found"); } } };
    const client = new RealAgentClient({ agentId: "agent_missing", authClient: fakeAuthClient(), loadSdk: async () => failingSdk });

    client.sendUserMessage("What happened?");
    await settle();

    expect(client.state).toMatchObject({ kind: "none", status: "idle" });
    expect(client.state.thread).toMatchObject([{ role: "reader", text: "What happened?" }]);
  });

  it("stops the local reveal and ignores every later event from that turn", async () => {
    const { client, calls } = newClient();

    client.sendUserMessage("What happened?");
    await settle();
    const conversation = calls.conversations[0];

    conversation.emitPart("start", "", 3);
    conversation.emitPart("delta", "It ", 3);

    client.interrupt();
    expect(client.state.thread[1]).toMatchObject({ text: "It ", streaming: false });

    conversation.emitPart("delta", "launched.", 3);
    conversation.emitMessage("It launched.", "agent", 3);
    conversation.emitCorrection("It launched after all.", 3, "It launched.");
    expect(client.state.thread[1].text).toEqual("It ");
  });

  it("drops a blank interrupted reply and suppresses its turn once it starts", async () => {
    const { client, calls } = newClient();

    client.sendUserMessage("What happened?");
    await settle();
    const conversation = calls.conversations[0];

    client.interrupt();
    expect(client.state.thread.map((row) => row.role)).toEqual(["reader"]);

    conversation.emitPart("start", "", 3);
    conversation.emitPart("delta", "It launched.", 3);
    conversation.emitPart("stop", "", 3);
    conversation.emitMessage("It launched.", "agent", 3);
    expect(client.state.thread.map((row) => row.role)).toEqual(["reader"]);

    client.sendUserMessage("What happened next?");
    conversation.emitPart("start", "", 4);
    conversation.emitPart("delta", "It landed.", 4);
    conversation.emitPart("stop", "", 4);

    expect(client.state.thread.map((row) => [row.role, row.text])).toEqual([
      ["reader", "What happened?"],
      ["reader", "What happened next?"],
      ["agent", "It landed."],
    ]);
  });

  it("applies the agent's own corrections to the last reply", async () => {
    const { client, calls } = newClient();

    client.sendUserMessage("What happened?");
    await settle();
    const conversation = calls.conversations[0];

    conversation.emitPart("start", "", 1);
    conversation.emitPart("delta", "It launched yesterday.", 1);
    conversation.emitPart("stop", "", 1);

    conversation.emitCorrection("It launched");
    expect(client.state.thread[1].text).toEqual("It launched");
    expect(client.state.announced).toEqual("It launched");
  });

  it("applies a delayed correction to its own turn instead of the next pending reply", async () => {
    const { client, calls } = newClient();

    client.startSession();
    await settle();
    const conversation = calls.conversations[0];
    conversation.emitStatus("connected");

    conversation.emitMessage("First question", "user", 10);
    conversation.emitMessage("A long first answer.", "agent", 11);

    client.sendUserMessage("Second question");
    conversation.emitCorrection("A short first answer.", 11, "A long first answer.");
    conversation.emitMessage("The second answer.", "agent", 12);

    expect(client.state.thread.map((row) => [row.role, row.text])).toEqual([
      ["reader", "First question"],
      ["agent", "A short first answer."],
      ["reader", "Second question"],
      ["agent", "The second answer."],
    ]);
    expect(client.state.thread.at(-1)).toMatchObject({ streaming: false, typing: false });
    expect(client.state.announced).toEqual("The second answer.");
  });

  it("marks the thread when the server ends the call", async () => {
    const { client, calls } = newClient();

    client.startSession();
    await settle();
    calls.conversations[0].emitStatus("connected");

    calls.conversations[0].emitDisconnect();

    expect(client.state).toMatchObject({ kind: "none", status: "idle" });
    expect(client.state.thread.at(-1)).toMatchObject({ role: "divider", text: "Chat ended" });
  });

  it("hangs up by itself when a call sits silent", async () => {
    const { client, calls } = newClient({ silenceTimeoutMs: 5 });

    client.startSession();
    await settle();
    calls.conversations[0].emitStatus("connected");

    await new Promise((resolve) => setTimeout(resolve, 20));

    expect(client.state.kind).toEqual("none");
    expect(client.state.thread.at(-1)).toMatchObject({ role: "divider", text: "Chat ended" });
  });

  describe("muting the mic", () => {
    const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

    const liveCall = async (overrides = {}) => {
      const { client, calls } = newClient(overrides);

      client.startSession();
      await settle();
      const conversation = calls.conversations[0];
      conversation.emitStatus("connected");

      return { client, calls, conversation };
    };

    it("turns the SDK's mic off and on without leaving the call", async () => {
      const { client, conversation } = await liveCall();

      client.setMicMuted(true);
      expect(conversation.micMuted).toEqual(true);
      expect(client.state).toMatchObject({ kind: "voice", status: "listening", muted: true });

      client.setMicMuted(false);
      expect(conversation.micMuted).toEqual(false);
      expect(client.state.muted).toEqual(false);
    });

    it("never touches the mic in a text conversation, whose SDK throws on it", async () => {
      const { client, calls } = newClient();

      client.sendUserMessage("Hello");
      await settle();

      client.setMicMuted(true);

      expect(calls.conversations[0].micMuted).toEqual(null);
      expect(client.state.muted).toEqual(false);
    });

    it("forgets the mute when the call ends, drops or is cancelled", async () => {
      const ended = await liveCall();
      ended.client.setMicMuted(true);
      ended.client.endSession();
      expect(ended.client.state.muted).toEqual(false);

      const dropped = await liveCall();
      dropped.client.setMicMuted(true);
      dropped.conversation.emitDisconnect();
      expect(dropped.client.state.muted).toEqual(false);

      const { client } = newClient();
      client.startSession();
      client.setMicMuted(true);
      client.cancelConnect();
      expect(client.state.muted).toEqual(false);
    });

    it("starts the next call unmuted", async () => {
      const { client, calls } = await liveCall();

      client.setMicMuted(true);
      client.endSession();
      client.startSession();
      await settle();
      calls.conversations[1].emitStatus("connected");

      expect(client.state.muted).toEqual(false);
      expect(calls.conversations[1].micMuted).toEqual(null);
    });

    it("applies a mute made before the SDK handed the conversation back", async () => {
      const { client, calls } = newClient();

      // Through player.agentClient a mute can land while connecting, and the
      // SDK reports "connected" before startSession resolves.
      client.startSession();
      client.setMicMuted(true);
      expect(client.state).toMatchObject({ status: "connecting", muted: true });

      await settle();

      expect(calls.conversations[0].micMuted).toEqual(true);
    });

    it("stops showing muted when the SDK could not mute", async () => {
      const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
      const { client, calls, conversation } = await liveCall();

      client.setMicMuted(true);
      conversation.config.onError("Failed to set input muted state", new Error("no track"));

      expect(client.state).toMatchObject({ kind: "voice", muted: false });

      // Other errors, and errors from a call that has since ended, say
      // nothing about this call's mic.
      client.setMicMuted(true);
      conversation.config.onError("Something else broke", {});
      expect(client.state.muted).toEqual(true);

      client.endSession();
      client.startSession();
      await settle();
      calls.conversations[1].emitStatus("connected");
      client.setMicMuted(true);
      conversation.config.onError("Failed to set input muted state", new Error("stale"));
      expect(client.state.muted).toEqual(true);

      warn.mockRestore();
    });

    it("gives a muted call longer before hanging up", async () => {
      const { client } = await liveCall({ silenceTimeoutMs: 10, mutedSilenceTimeoutMs: 80 });

      client.setMicMuted(true);
      await wait(40);
      expect(client.state.kind).toEqual("voice");

      await wait(80);
      expect(client.state.kind).toEqual("none");
      expect(client.state.thread.at(-1)).toMatchObject({ role: "divider", text: "Chat ended" });
    });

    it("goes back to the usual wait once unmuted", async () => {
      const { client } = await liveCall({ silenceTimeoutMs: 10, mutedSilenceTimeoutMs: 1000 });

      client.setMicMuted(true);
      client.setMicMuted(false);
      await wait(40);

      expect(client.state.kind).toEqual("none");
    });

    it("waits twice the silence timeout when muted unless told otherwise", () => {
      expect(newClient({ silenceTimeoutMs: 7 }).client.mutedSilenceTimeoutMs).toEqual(14);
      expect(newClient({ silenceTimeoutMs: 7, mutedSilenceTimeoutMs: 9 }).client.mutedSilenceTimeoutMs).toEqual(9);
    });
  });

  it("suppresses the configured greeting for text sessions but not for calls", async () => {
    const { client, calls } = newClient();

    client.sendUserMessage("What happened?");
    await settle();

    expect(calls.configs[0].overrides).toEqual({ agent: { firstMessage: "" } });

    client.startSession();
    await settle();

    expect(calls.configs[1].textOnly).toBeUndefined();
    expect(calls.configs[1].overrides).toBeUndefined();
  });

  it("reconnects without the override when the agent's settings refuse it", async () => {
    const { client, calls } = newClient();

    client.sendUserMessage("What happened?");
    await settle();

    // Observed live: the session connects, then the platform closes it.
    calls.conversations[0].emitStatus("connected");
    calls.conversations[0].emitDisconnect({
      reason: "error",
      message: "Override for field 'first_message' is not allowed by config.",
      context: { type: "close", code: 1008 },
    });
    await settle();

    expect(calls.configs).toHaveLength(2);
    expect(calls.configs[1].overrides).toBeUndefined();
    expect(calls.configs[1].signedUrl, "the retry used a fresh credential").not.toEqual(calls.configs[0].signedUrl);
    expect(calls.conversations[1].sent, "the question is replayed").toEqual(["What happened?"]);

    // The reader's bubble survived the reconnect, and the reply lands in it.
    expect(client.state.thread.map((row) => row.role)).toEqual(["reader", "agent"]);

    calls.conversations[1].emitPart("start", "", 1);
    calls.conversations[1].emitPart("delta", "It launched.", 1);
    calls.conversations[1].emitPart("stop", "", 1);

    expect(client.state.thread).toHaveLength(2);
    expect(client.state.thread[1]).toMatchObject({ text: "It launched.", streaming: false });

    // The refusal is remembered: later sessions skip the override outright.
    client.endSession();
    client.sendUserMessage("And another thing?");
    await settle();

    expect(calls.configs).toHaveLength(3);
    expect(calls.configs[2].overrides).toBeUndefined();
  });

  it("treats other error disconnects normally, without a retry", async () => {
    const { client, calls } = newClient();

    client.sendUserMessage("What happened?");
    await settle();
    calls.conversations[0].emitDisconnect({ reason: "error", message: "The connection dropped." });
    await settle();

    expect(calls.configs).toHaveLength(1);
    expect(client.state).toMatchObject({ kind: "none", status: "idle" });
    expect(client.state.thread.map((row) => row.role), "no blank bubble stays behind").toEqual(["reader"]);
  });

  it("answers locked questions with the offer and no session", async () => {
    const { client, calls } = newClient();

    client.appendLocked("What happened?");
    await settle();

    expect(calls.configs).toHaveLength(0);
    expect(client.state.thread).toMatchObject([{ role: "reader", text: "What happened?" }, { role: "locked" }]);
  });
});
