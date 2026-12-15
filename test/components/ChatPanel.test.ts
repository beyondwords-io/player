import { tick } from "svelte";
import { writable } from "svelte/store";
import ChatPanel from "../../src/components/default_player/ChatPanel.svelte";
import MockAgentClient from "../helpers/mockAgentClient";
import deriveTokens from "../../src/helpers/default_theme/deriveTokens";

describe("ChatPanel", () => {
  it("renders subsequent agent state notifications", async () => {
    vi.useFakeTimers();
    window.disableAnimation = true;
    const target = document.createElement("div");
    const agentClient = new MockAgentClient();
    const component = new ChatPanel({
      target,
      props: {
        tokens: { radius: {} },
        agentClient,
        agentQuestionsLimit: null,
        agentVoiceSecondsLimit: null,
        agentQuestionsRemaining: null,
        agentVoiceSecondsRemaining: null,
      },
    });

    agentClient.startSession();
    await vi.advanceTimersByTimeAsync(0);
    await tick();

    expect(target.querySelector(".strip")?.textContent).toContain("Listening");
    component.$destroy();
    delete window.disableAnimation;
    vi.useRealTimers();
  });

  it("applies text and voice allowances independently", async () => {
    const target = document.createElement("div");
    const component = new ChatPanel({
      target,
      props: {
        tokens: { radius: {} },
        agentClient: new MockAgentClient(),
        agentQuestionsLimit: 1,
        agentVoiceSecondsLimit: 60,
        agentQuestionsRemaining: 1,
        agentVoiceSecondsRemaining: 60,
        agentVoice: true,
      },
    });

    expect(target.querySelector(".voice")).not.toBeNull();
    expect(target.querySelector("input").disabled).toEqual(false);

    component.$set({ agentQuestionsRemaining: 0 });
    await tick();

    expect(target.querySelector(".voice")).not.toBeNull();
    expect(target.querySelector("input").disabled).toEqual(true);

    component.$set({ agentVoiceSecondsRemaining: 0 });
    await tick();

    expect(target.querySelector(".voice")).toBeNull();
    expect(target.querySelector(".composer.spent")).not.toBeNull();
    component.$destroy();
  });

  it("uses the icon color for voice and submit controls", () => {
    const target = document.createElement("div");
    const tokens = deriveTokens({ palette: {
      backgroundColor: "white",
      textColor: "blue",
      iconColor: "red",
    } });
    const component = new ChatPanel({
      target,
      props: {
        tokens,
        agentClient: new MockAgentClient(),
      },
    });

    expect(target.querySelector(".voice path").getAttribute("stroke")).toEqual("red");
    expect(target.querySelector(".voice").style.background).toEqual(tokens.subtle);
    expect(target.querySelector(".send").style.background).toEqual("red");
    expect(target.querySelector(".send path").getAttribute("stroke")).toEqual("white");
    component.$destroy();
  });

  describe("the mic toggle in a call", () => {
    const SLASH = "M4.5 4.5l15 15";

    const renderPanel = (props = {}) => {
      const target = document.createElement("div");
      const agentClient = props.agentClient || new MockAgentClient();
      const component = new ChatPanel({
        target,
        props: {
          tokens: { radius: {} },
          agentQuestionsLimit: null,
          agentVoiceSecondsLimit: null,
          agentQuestionsRemaining: null,
          agentVoiceSecondsRemaining: null,
          ...props,
          agentClient,
        },
      });

      return { target, agentClient, component };
    };

    // The live client: no tap-to-interrupt, states set from outside.
    const liveClient = (state = {}) => {
      const store = writable({ kind: "voice", status: "listening", muted: false, thread: [], announced: "", ...state });

      return {
        canInterrupt: false,
        subscribe: store.subscribe,
        set: (next) => store.update((current) => ({ ...current, ...next })),
        setMicMuted: vi.fn(),
        sendUserActivity: () => {},
        endSession: () => {},
      };
    };

    beforeEach(() => {
      vi.useFakeTimers();
      window.disableAnimation = true;
    });

    afterEach(() => {
      delete window.disableAnimation;
      vi.useRealTimers();
    });

    it("is offered only once the call is live", async () => {
      const { target, agentClient, component } = renderPanel();

      expect(target.querySelector(".mic")).toBeNull();

      agentClient.startSession();
      await tick();
      expect(target.querySelector(".strip")?.textContent).toContain("Connecting");
      expect(target.querySelector(".mic")).toBeNull();

      await vi.advanceTimersByTimeAsync(0);
      await tick();

      const mic = target.querySelector(".strip .mic");
      expect(mic).not.toBeNull();
      // Its words are its name: no aria-label or pressed state on top.
      expect(mic.textContent.trim()).toEqual("Mute");
      expect(mic.hasAttribute("aria-label")).toEqual(false);
      expect(mic.hasAttribute("aria-pressed")).toEqual(false);
      component.$destroy();
    });

    it("mutes the reader's mic from the strip and says so", async () => {
      const { target, agentClient, component } = renderPanel();

      agentClient.startSession();
      await vi.advanceTimersByTimeAsync(0);
      await tick();

      const mic = target.querySelector(".strip .mic");
      expect(mic.querySelector(`path[d="${SLASH}"]`)).toBeNull();

      mic.click();
      await tick();

      expect(agentClient.state.muted).toEqual(true);
      expect(agentClient.state.kind).toEqual("voice");
      expect(mic.textContent.trim()).toEqual("Unmute");
      expect(mic.querySelector(`path[d="${SLASH}"]`)).not.toBeNull();
      expect(target.querySelector(".strip .strip-label").textContent).toEqual("Muted");

      mic.click();
      await tick();

      expect(agentClient.state.muted).toEqual(false);
      expect(mic.textContent.trim()).toEqual("Mute");
      expect(target.querySelector(".strip .strip-label").textContent).toEqual("Listening…");
      component.$destroy();
    });

    it("hangs up a muted call with End, and the next call starts unmuted", async () => {
      const { target, agentClient, component } = renderPanel();

      agentClient.startSession();
      await vi.advanceTimersByTimeAsync(0);
      await tick();

      target.querySelector(".strip .mic").click();
      await tick();
      target.querySelector(".strip .pill:not(.mic)").click();
      await tick();

      expect(agentClient.state).toMatchObject({ kind: "none", muted: false });
      expect(target.querySelector(".mic")).toBeNull();

      agentClient.startSession();
      await vi.advanceTimersByTimeAsync(0);
      await tick();

      expect(target.querySelector(".strip .mic").textContent.trim()).toEqual("Mute");
      component.$destroy();
    });

    it("says the live agent is talking, unless the reader is muted", async () => {
      const agentClient = liveClient({ status: "talking" });
      const { target, component } = renderPanel({ agentClient });

      expect(target.querySelector(".strip .strip-label").textContent).toEqual("Talking — speak over it");
      expect(target.querySelector(".strip-interrupt")).toBeNull();

      agentClient.set({ muted: true });
      await tick();

      // Speaking over the agent can't work with the mic off.
      expect(target.querySelector(".strip .strip-label").textContent).toEqual("Muted");

      target.querySelector(".strip .mic").click();
      expect(agentClient.setMicMuted).toHaveBeenCalledWith(false);
      component.$destroy();
    });

    it("styles the toggle like the strip's other controls", async () => {
      const tokens = deriveTokens({ palette: { backgroundColor: "white", textColor: "blue", iconColor: "red" } });
      const agentClient = liveClient();
      const { target, component } = renderPanel({ tokens, agentClient });

      const mic = target.querySelector(".strip .mic");
      const pill = target.querySelector(".strip .pill:not(.mic)");
      expect(mic.style.borderColor).toEqual(pill.style.borderColor);
      expect(mic.style.getPropertyValue("--bg")).toEqual("transparent");
      expect(mic.querySelector("path").getAttribute("stroke")).toEqual("red");

      agentClient.set({ muted: true });
      await tick();

      expect(mic.style.getPropertyValue("--bg")).toEqual(tokens.pressed);
      expect(mic.querySelector("path").getAttribute("stroke")).toEqual("red");
      component.$destroy();
    });
  });

  // A folded agent panel keeps a live call within reach and nothing else.
  it("keeps only a live call's strip when folded (callOnly)", async () => {
    vi.useFakeTimers();
    window.disableAnimation = true;
    const target = document.createElement("div");
    const agentClient = new MockAgentClient();
    const component = new ChatPanel({
      target,
      props: { tokens: { radius: {} }, agentClient, shortcuts: ["What's new?"], callOnly: true },
    });

    const shown = () => ({
      chips: !!target.querySelector(".empty-chips"),
      thread: !!target.querySelector(".live-region"),
      composer: !!target.querySelector(".composer input"),
      strip: target.querySelector(".strip")?.textContent.replace(/\s+/g, " ").trim() || null,
      line: target.querySelector(".strip")?.classList.contains("call-only") ?? null,
    });

    expect(shown(), "no call: nothing at all").toEqual({ chips: false, thread: false, composer: false, strip: null, line: null });

    agentClient.startSession();
    await tick();
    expect(shown().strip, "connecting can be cancelled").toEqual("Connecting… Cancel");

    await vi.advanceTimersByTimeAsync(0);
    await tick();
    expect(shown(), "in a call: the strip, without its own line").toEqual({ chips: false, thread: false, composer: false, strip: "Listening… Mute End", line: true });

    component.$set({ callOnly: false });
    await tick();
    expect(shown(), "unfolded: the whole panel").toEqual({ chips: true, thread: true, composer: true, strip: "Listening… Mute End", line: false });

    component.$destroy();
    delete window.disableAnimation;
    vi.useRealTimers();
  });

  it("invites questions about the archive when there is no article", async () => {
    const target = document.createElement("div");
    const component = new ChatPanel({
      target,
      props: { tokens: { radius: {} }, agentClient: new MockAgentClient(), hasContent: false },
    });

    expect(target.querySelector("input").placeholder).toEqual("Ask about anything we've covered…");

    component.$set({ hasContent: true });
    await tick();
    expect(target.querySelector("input").placeholder).toEqual("Ask about this article, or anything we've covered…");

    // The publisher's own placeholder wins either way.
    component.$set({ hasContent: false, agentPlaceholder: "Ask our newsroom" });
    await tick();
    expect(target.querySelector("input").placeholder).toEqual("Ask our newsroom");
    component.$destroy();
  });
});
