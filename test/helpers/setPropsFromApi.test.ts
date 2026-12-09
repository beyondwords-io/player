import setPropsFromApi, { identifiersArray, fetchData } from "../../src/helpers/setPropsFromApi";
import { PLAYER_COLOR_PRESETS, VIDEO_COLOR_PRESET } from "../../src/helpers/default_theme/palettes";

const mocks = vi.hoisted(() => ({ fetchJson: vi.fn() }));
vi.mock("../../src/helpers/fetchJson", () => ({ default: mocks.fetchJson }));

describe("setPropsFromApi", () => {
  describe("identifiersArray", () => {
    it("returns an array of snake case identifiers from the player props", () => {
      const mockPlayer = {
        contentId: 1,
        playlistId: 2,
        sourceId: 3,
        sourceUrl: "https://example.com/a",
        playlist: [
          { contentId: 4 },
          { playlistId: 5 },
          { sourceId: 6 },
          { sourceUrl: "https://example.com/b" },
        ]
      };

      expect(identifiersArray(mockPlayer)).toEqual([
        { content_id: 1 },
        { playlist_id: 2 },
        { source_id: 3 },
        { source_url: "https://example.com/a" },
        { content_id: 4 },
        { playlist_id: 5 },
        { source_id: 6 },
        { source_url: "https://example.com/b" },
      ]);
    });

    it("de-duplicates identifiers", () => {
      const mockPlayer = {
        contentId: 1,
        playlistId: 1,
        sourceId: 1,
        sourceUrl: "https://example.com/a",
        playlist: [
          { contentId: 1 },
          { playlistId: 1 },
          { sourceId: 1 },
          { sourceUrl: "https://example.com/a" },
          { contentId: 1 },
          { playlistId: 1 },
          { sourceId: 1 },
          { sourceUrl: "https://example.com/a" },
        ]
      };

      expect(identifiersArray(mockPlayer)).toEqual([
        { content_id: 1 },
        { playlist_id: 1 },
        { source_id: 1 },
        { source_url: "https://example.com/a" },
      ]);
    });
  });

  describe("fetchData", () => {
    let calls;
    beforeEach(() => calls = []);

    const mockClient = {
      byIdentifiers: arg => { calls.push("byIdentifiers", arg); return "result"; },
      byContentId:   arg => { calls.push("byContentId",   arg); return "result"; },
      byPlaylistId:  arg => { calls.push("byPlaylistId",  arg); return "result"; },
      bySourceId:    arg => { calls.push("bySourceId",    arg); return "result"; },
      bySourceUrl:   arg => { calls.push("bySourceUrl",   arg); return "result"; },
    };

    it("can fetch by request body and returns the result", () => {
      const result = fetchData(mockClient, [{ content_id: 123 }, { playlist_id: 456 }]);

      expect(calls).toEqual(["byIdentifiers", [{ content_id: 123 }, { playlist_id: 456 }]]);
      expect(result).toEqual("result");
    });

    it("can fetch by content_id and returns the result", () => {
      const result = fetchData(mockClient, [{ content_id: 123 }]);

      expect(calls).toEqual(["byContentId", 123]);
      expect(result).toEqual("result");
    });

    it("can fetch by playlist_id and returns the result", () => {
      const result = fetchData(mockClient, [{ playlist_id: 123 }]);

      expect(calls).toEqual(["byPlaylistId", 123]);
      expect(result).toEqual("result");
    });

    it("can fetch by source_id and returns the result", () => {
      const result = fetchData(mockClient, [{ source_id: 123 }]);

      expect(calls).toEqual(["bySourceId", 123]);
      expect(result).toEqual("result");
    });

    it("can fetch by source_url and returns the result", () => {
      const result = fetchData(mockClient, [{ source_url: "https://example.com" }]);

      expect(calls).toEqual(["bySourceUrl", "https://example.com"]);
      expect(result).toEqual("result");
    });
  });

  describe("applying a response", () => {
    const payload = {
      language: "fr",
      content: [{
        id: "c1",
        title: "A title",
        audio: [{ id: 1, url: "https://example.com/a.mp3", content_type: "audio/mpeg", duration: 30000 }],
        video: [],
        segments: [],
      }],
      settings: {
        theme: "light",
        player_style: "large",
        light_theme: { text_color: "#111111", background_color: "#ffffff", icon_color: "#222222", highlight_color: "#ffff00", word_highlight_color: "#00ffff" },
        dark_theme: { text_color: "#eeeeee", background_color: "#111111", icon_color: "#dddddd" },
        video_theme: { text_color: "#ffffff", background_color: "#000000", icon_color: "#ffffff" },
      },
      video_settings: { logo_image_position: "top-left" },
    };

    const mockPlayer = (initialProps = {}) => ({
      playerApiUrl: "https://api.example.com/projects/{id}/player",
      projectId: 7,
      contentId: "c1",
      content: [],
      contentIndex: 0,
      onEvent: () => {},
      initialProps,
      ...initialProps,
    });

    beforeEach(() => mocks.fetchJson.mockResolvedValue(payload));

    it("keeps the response, the request URL and every value the API set", async () => {
      const player = mockPlayer();
      await setPropsFromApi(player);

      expect(player.apiPayload).toEqual(payload);
      expect(player.apiRequestUrl).toEqual("https://api.example.com/projects/7/player/by_content_id/c1");
      expect(player.apiProps.backgroundColor).toEqual("#ffffff");
      expect(player.apiProps.contentLanguage).toEqual("fr");
      expect(player.backgroundColor).toEqual("#ffffff");
      expect(player.projectTheme).toEqual("light");
      expect(player.apiLightTheme).toEqual({
        ...PLAYER_COLOR_PRESETS.light,
        textColor: "#111111",
        backgroundColor: "#ffffff",
        iconColor: "#222222",
        highlightColor: "#ffff00",
        wordHighlightColor: "#00ffff",
      });
      expect(player.apiDarkTheme).toEqual({
        ...PLAYER_COLOR_PRESETS.dark,
        textColor: "#eeeeee",
        backgroundColor: "#111111",
        iconColor: "#dddddd",
      });
      expect(player.apiVideoTheme).toEqual(VIDEO_COLOR_PRESET);
    });

    it("records what the API asked for even when an override wins", async () => {
      const player = mockPlayer({ backgroundColor: "yellow", playerStyle: "default" });
      await setPropsFromApi(player);

      expect(player.backgroundColor).toEqual("yellow");
      expect(player.playerStyle).toEqual("default");

      expect(player.apiProps.backgroundColor).toEqual("#ffffff");
      expect(player.apiProps.playerStyle).toEqual("large");
    });

    it("maps the pause between media, which is in milliseconds, and zero turns it off", async () => {
      mocks.fetchJson.mockResolvedValue({ ...payload, settings: { ...payload.settings, pause_between_media: 0 } });

      const player = { ...mockPlayer(), pauseBetweenMedia: 1000 };
      await setPropsFromApi(player);

      expect(player.pauseBetweenMedia).toEqual(0);
      expect(player.apiProps.pauseBetweenMedia).toEqual(0);
    });

    it("keeps a pause between media that the embed set over the one from the API", async () => {
      mocks.fetchJson.mockResolvedValue({ ...payload, settings: { ...payload.settings, pause_between_media: 500 } });

      const player = mockPlayer({ pauseBetweenMedia: 0 });
      await setPropsFromApi(player);

      expect(player.pauseBetweenMedia).toEqual(0);
      expect(player.apiProps.pauseBetweenMedia).toEqual(500);
    });

    it("says what each segment is, so that an access tier's limit can leave out what isn't heard", async () => {
      const segments = [
        { marker: "a", section: "body", content_type: "text", start_time: 0, duration: 1000, video_settings: {} },
        { marker: "b", section: "body", content_type: "image", start_time: 1000, duration: 26, video_settings: { enabled: true } },
        { marker: "c", section: "body", content_type: "video", start_time: 1026, duration: 26, video_settings: { enabled: true, volume: 0, plays_in_background: true, hides_background_images: true, crop_coordinates: { "16:9": [0, 0, 100, 100] } } },
        { marker: "d", section: "body", content_type: "video", start_time: 1052, duration: 26, video_settings: { plays_in_background: false } },
        { marker: "e", section: "body", start_time: 1078, duration: 1000 }, // From before the API sent it.
      ];
      mocks.fetchJson.mockResolvedValue({ ...payload, content: [{ ...payload.content[0], segments }] });

      const player = mockPlayer();
      await setPropsFromApi(player);

      const mapped = player.content[0].segments;

      expect(mapped.map(({ marker, contentType }) => [marker, contentType])).toEqual([
        ["a", "text"], ["b", "image"], ["c", "video"], ["d", "video"], ["e", undefined],
      ]);
      expect(mapped.map(({ videoSettings }) => videoSettings)).toEqual([
        { playsInBackground: undefined }, { playsInBackground: undefined }, { playsInBackground: true }, { playsInBackground: false }, { playsInBackground: undefined },
      ]);
    });

    it("keeps the response inspectable when no content comes back", async () => {
      mocks.fetchJson.mockResolvedValue({ content: null });

      const player = mockPlayer();
      await setPropsFromApi(player);

      expect(player.apiPayload).toEqual({ content: null });
      expect(player.apiRequestUrl).toContain("by_content_id/c1");
      expect(player.content).toEqual([]);
    });

    it("clears an API-provided agent when a later response has no content", async () => {
      const player = mockPlayer();
      mocks.fetchJson.mockResolvedValueOnce({
        ...payload,
        conversational_agent: { elevenlabs_agent_id: "agent_previous" },
      });

      await setPropsFromApi(player);
      expect(player.agentId).toEqual("agent_previous");

      mocks.fetchJson.mockResolvedValueOnce({ content: null });
      await setPropsFromApi(player);

      expect(player.agentId).toBeUndefined();
      expect(player.apiProps.agentId).toBeUndefined();
    });

    it("records when the project's agent is switched off, apart from agentId", async () => {
      // The dashboard has the agent off: the saved agent embed mode still
      // arrives, with the key but no id.
      const player = mockPlayer({ agentId: "agent_from_embed" });
      mocks.fetchJson.mockResolvedValueOnce({
        ...payload,
        settings: { ...payload.settings, embed_mode: "agent" },
        conversational_agent: { elevenlabs_agent_id: null, name: null },
      });
      await setPropsFromApi(player);

      expect(player.agentSwitchedOff).toEqual(true);
      expect(player.embedMode).toEqual("agent");
      // The embed's agentId is kept as an override, so a later response with
      // the agent on can use it again; the flag is what keeps the chat away.
      expect(player.agentId).toEqual("agent_from_embed");

      mocks.fetchJson.mockResolvedValueOnce({ ...payload, conversational_agent: { elevenlabs_agent_id: "agent_123" } });
      await setPropsFromApi(player);
      expect(player.agentSwitchedOff).toEqual(false);

      // A response without the key says nothing either way.
      mocks.fetchJson.mockResolvedValueOnce({ ...payload });
      await setPropsFromApi(player);
      expect(player.agentSwitchedOff).toEqual(false);

      // A page with no content keeps what the project was last known to have.
      mocks.fetchJson.mockResolvedValueOnce({ ...payload, conversational_agent: { elevenlabs_agent_id: null } });
      await setPropsFromApi(player);
      mocks.fetchJson.mockResolvedValueOnce({ content: null });
      await setPropsFromApi(player);
      expect(player.agentSwitchedOff).toEqual(true);
    });

    it("maps the new settings, access tier and agent metadata", async () => {
      mocks.fetchJson.mockResolvedValueOnce({
        ...payload,
        settings: {
          ...payload.settings,
          radius: 12,
          light_theme: {
            ...payload.settings.light_theme,
            accent_color: "#123456",
            accent_text_color: "#ffffff",
            agent_color: "#111111,#222222",
          },
          disclosure_text: "AI generated",
          disclosure_link: "https://example.com/disclosure",
          agent_avatar_url: "https://example.com/avatar.png",
          agent_placeholder: "Ask us anything",
          agent_shortcuts: ["What happened?", "Why now?"],
          info_text: "Answers may be inaccurate",
          agent_voice_enabled: false,
          variants: ["article", "summary"],
          embed_mode: "audio-agent",
          widget_embed_mode: "agent",
        },
        access_tier: {
          slug: "subscribed",
          segment_limit: 5,
          cta_text: "Subscribe",
          cta_url: "https://example.com/subscribe",
          player_agent: {
            cta_text: "Upgrade to ask more",
            cta_url: "https://example.com/agent",
            questions_limit: 3,
            seconds_limit: 90,
          },
        },
        conversational_agent: {
          elevenlabs_agent_id: "agent_123",
          name: "Zoe",
          first_message: "Hello",
          model: "gemini-2.0-flash",
          system_prompt: "Answer from the article",
          language: { code: "en" },
          voice: { voice_id: "voice_123", model_id: "eleven_turbo_v2" },
        },
      });

      const player = mockPlayer();
      await setPropsFromApi(player);

      expect(player).toMatchObject({
        radius: 12,
        accentColor: "#123456",
        accentTextColor: "#ffffff",
        disclosureText: "AI generated",
        disclosureLink: "https://example.com/disclosure",
        agentColor: "#111111,#222222",
        agentAvatar: "https://example.com/avatar.png",
        agentPlaceholder: "Ask us anything",
        shortcuts: ["What happened?", "Why now?"],
        infoText: "Answers may be inaccurate",
        agentVoice: false,
        variants: ["article", "summary"],
        embedMode: "audio-agent",
        widgetEmbedMode: "agent",
        segmentLimit: 5,
        accessCtaText: "Subscribe",
        accessCtaUrl: "https://example.com/subscribe",
        agentCtaText: "Upgrade to ask more",
        agentCtaUrl: "https://example.com/agent",
        agentQuestionsLimit: 3,
        agentVoiceSecondsLimit: 90,
        agentId: "agent_123",
        agentName: "Zoe",
        agentSessionConfig: {
          firstMessage: "Hello",
          model: "gemini-2.0-flash",
          systemPrompt: "Answer from the article",
          language: "en",
          voiceId: "voice_123",
          voiceModelId: "eleven_turbo_v2",
        },
      });
    });

    it("uses access_tier as the sole source of tier response data", async () => {
      mocks.fetchJson.mockResolvedValueOnce({
        ...payload,
        settings: {
          ...payload.settings,
          access_tier: "deprecated-tier",
          segment_limit: 9,
        },
        access_tier: {
          slug: "anonymous",
          segment_limit: 2,
          cta_text: "Subscribe",
          cta_url: "https://example.com/subscribe",
          player_agent: {
            cta_text: "Upgrade",
            cta_url: "https://example.com/agent",
            questions_limit: 3,
            seconds_limit: 60,
          },
        },
      });

      const player = mockPlayer({ accessTier: "requested-tier" });
      await setPropsFromApi(player);

      expect(player).toMatchObject({
        accessTier: "requested-tier",
        segmentLimit: 2,
        accessCtaText: "Subscribe",
        accessCtaUrl: "https://example.com/subscribe",
        agentCtaText: "Upgrade",
        agentCtaUrl: "https://example.com/agent",
        agentQuestionsLimit: 3,
        agentVoiceSecondsLimit: 60,
      });
      expect(player).not.toHaveProperty("resolvedAccessTier");
    });

    it("keeps nested literal values exact", async () => {
      mocks.fetchJson.mockResolvedValueOnce({
        ...payload,
        settings: {
          ...payload.settings,
          light_theme: {
            ...payload.settings.light_theme,
            text_color: "#111",
            secondary_text_color: "invalid secondary",
            subtle_color: "",
            link_color: "low-contrast-link",
            agent_color: "linear-gradient(1deg, red, red)",
            accent_color: "nested-accent",
            accent_text_color: "nested-accent-text",
          },
          dark_theme: {
            ...payload.settings.dark_theme,
            agent_color: "dark-agent",
            accent_color: "dark-accent",
            accent_text_color: "dark-accent-text",
          },
          video_theme: {
            ...payload.settings.video_theme,
            background_color: "video-background",
            subtle_color: "video-subtle",
          },
        },
      });

      const player = mockPlayer();
      await setPropsFromApi(player);

      expect(player.apiLightTheme).toMatchObject({
        textColor: "#111",
        secondaryTextColor: "invalid secondary",
        subtleColor: "",
        linkColor: "low-contrast-link",
        agentColor: "linear-gradient(1deg, red, red)",
        accentColor: "nested-accent",
        accentTextColor: "nested-accent-text",
      });
      expect(player.apiDarkTheme).toMatchObject({
        agentColor: "dark-agent",
        accentColor: "dark-accent",
        accentTextColor: "dark-accent-text",
      });
      expect(player.apiVideoTheme).toMatchObject({ backgroundColor: "video-background", subtleColor: "video-subtle" });
    });

    it("maps complete Light and Dark palettes for adverts", async () => {
      mocks.fetchJson.mockResolvedValueOnce({
        ...payload,
        ads: [{
          id: "ad-1",
          type: "audio",
          placement: "pre-roll",
          theme: "auto",
          click_through_url: "https://example.com",
          light_theme: { text_color: "ad-light" },
          dark_theme: { text_color: "ad-dark" },
          video_theme: { background_color: "ad-video" },
          audio: [],
          video: [],
        }],
      });

      const player = mockPlayer();
      await setPropsFromApi(player);

      expect(player.adverts[0]).toMatchObject({
        theme: "auto",
        lightTheme: { ...PLAYER_COLOR_PRESETS.light, textColor: "ad-light" },
        darkTheme: { ...PLAYER_COLOR_PRESETS.dark, textColor: "ad-dark" },
        videoTheme: { ...VIDEO_COLOR_PRESET, backgroundColor: "ad-video" },
      });
    });

    describe("durations", () => {
      // No access to the media: the API still sends the durations (in ms).
      const withoutMedia = {
        ...payload,
        content: [{
          id: "c1",
          title: "A title",
          duration: 120000,
          audio: [],
          video: [],
          summarization: { duration: 45000, audio: [], video: [] },
          segments: [],
        }],
      };

      const withMedia = {
        ...payload,
        content: [{
          ...payload.content[0],
          summarization: {
            audio: [{ id: 2, url: "https://example.com/s.mp3", content_type: "audio/mpeg", duration: 15000 }],
            video: [],
          },
        }],
      };

      it("maps the top-level durations to seconds when there is no media", async () => {
        mocks.fetchJson.mockResolvedValueOnce(withoutMedia);

        const player = mockPlayer();
        await setPropsFromApi(player);

        expect(player.content[0].audio).toEqual([]);
        expect(player.content[0].video).toEqual([]);
        expect(player.content[0].duration).toEqual(120);
        expect(player.content[0].summarization.duration).toEqual(45);
      });

      it("sets the duration of the article when there is no media", async () => {
        mocks.fetchJson.mockResolvedValueOnce(withoutMedia);

        const player = mockPlayer();
        await setPropsFromApi(player);

        expect(player.duration).toEqual(120);
      });

      it("sets the duration of the summary when it is selected", async () => {
        mocks.fetchJson.mockResolvedValueOnce(withoutMedia);

        const player = mockPlayer({ summary: true });
        await setPropsFromApi(player);

        expect(player.duration).toEqual(45);
      });

      it("falls back to the first media's duration without a top-level duration", async () => {
        mocks.fetchJson.mockResolvedValue(withMedia);

        const article = mockPlayer();
        await setPropsFromApi(article);

        expect(article.content[0].duration).toEqual(30);
        expect(article.content[0].summarization.duration).toEqual(15);
        expect(article.duration).toEqual(30);

        const summary = mockPlayer({ summary: true });
        await setPropsFromApi(summary);

        expect(summary.duration).toEqual(15);
      });

      // The API sends null for a duration it does not know yet.
      it("falls back to the first media's duration when the top-level durations are null", async () => {
        const content = withMedia.content[0];
        const withNullDurations = {
          ...withMedia,
          content: [{ ...content, duration: null, summarization: { ...content.summarization, duration: null } }],
        };

        mocks.fetchJson.mockResolvedValue(withNullDurations);

        const article = mockPlayer();
        await setPropsFromApi(article);

        expect(article.content[0].duration).toEqual(30);
        expect(article.content[0].summarization.duration).toEqual(15);
        expect(article.duration).toEqual(30);

        const summary = mockPlayer({ summary: true });
        await setPropsFromApi(summary);

        expect(summary.duration).toEqual(15);
      });

      it("sets the durations to 0 when they are null and there is no media", async () => {
        const content = withoutMedia.content[0];
        const withNullDurations = {
          ...withoutMedia,
          content: [{ ...content, duration: null, summarization: { ...content.summarization, duration: null } }],
        };

        mocks.fetchJson.mockResolvedValue(withNullDurations);

        const article = mockPlayer();
        await setPropsFromApi(article);

        expect(article.content[0].duration).toEqual(0);
        expect(article.content[0].summarization.duration).toEqual(0);
        expect(article.duration).toEqual(0);

        const summary = mockPlayer({ summary: true });
        await setPropsFromApi(summary);

        expect(summary.duration).toEqual(0);
      });
    });
  });

  describe("the agent on a page without content", () => {
    // What production answers for by_identifiers/[]: the project, no content.
    const project = {
      language: "en",
      content: [],
      playlist: null,
      ads: [{ id: 9, type: "standard", placement: "pre-roll", audio: [], video: [] }],
      continuous_playback_content_id: null,
      settings: {
        theme: "light",
        player_style: "default",
        embed_mode: "audio-agent",
        widget_embed_mode: "auto",
        intros_outros: [{ placement: "intro", audio: [{ url: "https://example.com/intro.mp3" }] }],
        agent_placeholder: null,
        agent_shortcuts: ["What's new today?"],
        agent_voice_enabled: true,
        variants: ["article"],
      },
      video_settings: { logo_image_position: "top-right" },
      conversational_agent: { elevenlabs_agent_id: "agent_kit", name: "Kit", first_message: "Hi", language: { code: "en" } },
      access_tier: { slug: "anonymous", player_agent: { questions_limit: 3, seconds_limit: 120, cta_text: "Subscribe", cta_url: "https://example.com/subscribe" } },
    };

    const notFound = () => Promise.reject(Object.assign(new Error("Failed to fetch"), { status: 404 }));
    const unreachable = () => Promise.reject(Object.assign(new Error("Failed to fetch"), { status: undefined }));

    const mockPlayer = (initialProps = {}, props = {}) => {
      const events = [];

      return {
        playerApiUrl: "https://api.example.com/projects/{id}/player",
        projectId: 7,
        sourceUrl: "https://publisher.example/",
        content: [],
        contentIndex: 0,
        events,
        onEvent: (event) => events.push(event.type),
        initialProps,
        ...initialProps,
        ...props,
      };
    };

    const requestedPaths = () => mocks.fetchJson.mock.calls.map(([url]) => url.replace("https://api.example.com/projects/7/player/", ""));

    beforeEach(() => mocks.fetchJson.mockReset());

    it("asks for the project when an embed that wants the agent finds no content", async () => {
      mocks.fetchJson.mockImplementationOnce(notFound).mockResolvedValueOnce(project);

      const player = mockPlayer({}, { showAgentWithoutContent: true });
      await setPropsFromApi(player);

      expect(requestedPaths()).toEqual([`by_source_url/${encodeURIComponent("https://publisher.example/")}`, "by_identifiers/%5B%5D"]);
      expect(player.events).toEqual(["AgentAvailableWithoutContent"]);
      expect(player.showingAgentWithoutContent).toEqual(true);
      expect(player.agentId).toEqual("agent_kit");
      expect(player.agentName).toEqual("Kit");
      expect(player.agentQuestionsLimit).toEqual(3);
      expect(player.agentVoiceSecondsLimit).toEqual(120);
      expect(player.agentCtaText).toEqual("Subscribe");
      expect(player.shortcuts).toEqual(["What's new today?"]);
      expect(player.playerStyle).toEqual("default");

      // Nothing to play: no content, and none of what goes with content.
      expect(player.content).toEqual([]);
      expect(player.adverts).toEqual([]);
      expect(player.introsOutros).toEqual([]);

      expect(player.apiPayload).toEqual(project);
      expect(player.apiRequestUrl).toEqual("https://api.example.com/projects/7/player/by_identifiers/%5B%5D");
    });

    it("asks for the project at the reader's access tier", async () => {
      mocks.fetchJson.mockImplementationOnce(notFound).mockResolvedValueOnce(project);

      const player = mockPlayer({ accessTier: "subscribed" }, { showAgentWithoutContent: true });
      await setPropsFromApi(player);

      expect(requestedPaths()[1]).toEqual("by_identifiers/%5B%5D?access_tier=subscribed");
    });

    it("treats an agent-only embed as asking for the agent too", async () => {
      mocks.fetchJson.mockImplementationOnce(notFound).mockResolvedValueOnce(project);

      const player = mockPlayer({ embedMode: "agent" });
      await setPropsFromApi(player);

      expect(player.events).toEqual(["AgentAvailableWithoutContent"]);
      expect(player.embedMode).toEqual("agent");
    });

    it("changes nothing for an embed that did not ask", async () => {
      mocks.fetchJson.mockImplementationOnce(notFound);

      const player = mockPlayer({}, { agentId: "agent_earlier" });
      await setPropsFromApi(player);

      expect(requestedPaths()).toHaveLength(1);
      expect(player.events).toEqual(["NoContentAvailable"]);
      expect(player.agentId).toBeUndefined();
      expect(player.showingAgentWithoutContent).toEqual(false);
    });

    it("does not show an agent the project has not switched on", async () => {
      mocks.fetchJson.mockImplementationOnce(notFound).mockResolvedValueOnce({
        ...project,
        conversational_agent: { ...project.conversational_agent, elevenlabs_agent_id: null },
      });

      // An agentId in the embed cannot switch it on either.
      const player = mockPlayer({ agentId: "agent_from_embed" }, { showAgentWithoutContent: true });
      await setPropsFromApi(player);

      expect(player.events).toEqual(["NoContentAvailable"]);
      expect(player.showingAgentWithoutContent).toEqual(false);
    });

    it("follows the dashboard when it offers no agent in the widget", async () => {
      const audioOnly = { ...project, settings: { ...project.settings, embed_mode: "audio" } };

      mocks.fetchJson.mockImplementationOnce(notFound).mockResolvedValueOnce(audioOnly);
      const sitewide = mockPlayer({}, { showAgentWithoutContent: true });
      await setPropsFromApi(sitewide);
      expect(sitewide.events).toEqual(["NoContentAvailable"]);

      // An embed that sets the mode itself has made that choice for the page.
      mocks.fetchJson.mockImplementationOnce(notFound).mockResolvedValueOnce(audioOnly);
      const agentOnly = mockPlayer({ embedMode: "agent" });
      await setPropsFromApi(agentOnly);
      expect(agentOnly.events).toEqual(["AgentAvailableWithoutContent"]);
    });

    it("needs the default style, which is the only one with an agent", async () => {
      const standard = { ...project, settings: { ...project.settings, player_style: "standard" } };

      mocks.fetchJson.mockImplementationOnce(notFound).mockResolvedValueOnce(standard);
      const fromDashboard = mockPlayer({}, { showAgentWithoutContent: true });
      await setPropsFromApi(fromDashboard);
      expect(fromDashboard.events).toEqual(["NoContentAvailable"]);

      mocks.fetchJson.mockImplementationOnce(notFound).mockResolvedValueOnce(standard);
      const fromEmbed = mockPlayer({ playerStyle: "default" }, { showAgentWithoutContent: true });
      await setPropsFromApi(fromEmbed);
      expect(fromEmbed.events).toEqual(["AgentAvailableWithoutContent"]);
    });

    it("uses an empty response it already has instead of asking again", async () => {
      mocks.fetchJson.mockResolvedValueOnce(project);

      const player = mockPlayer({}, { showAgentWithoutContent: true, sourceUrl: undefined, playlist: [{ sourceId: "a" }, { sourceId: "b" }] });
      await setPropsFromApi(player);

      expect(requestedPaths()).toHaveLength(1);
      expect(requestedPaths()[0]).toMatch(/^by_identifiers\/%5B%7B/);
      expect(player.events).toEqual(["AgentAvailableWithoutContent"]);
    });

    it("only falls back when the lookup found nothing, not when it failed", async () => {
      for (const failure of [unreachable, () => Promise.reject(Object.assign(new Error("Failed to fetch"), { status: 503 }))]) {
        mocks.fetchJson.mockReset();
        mocks.fetchJson.mockImplementationOnce(failure).mockResolvedValueOnce(project);

        const player = mockPlayer({}, { showAgentWithoutContent: true });
        await setPropsFromApi(player);

        expect(requestedPaths()).toHaveLength(1);
        expect(player.events).toEqual(["NoContentAvailable"]);
      }
    });

    it("lets the embed switch the agent off, but not on", async () => {
      mocks.fetchJson.mockImplementationOnce(notFound).mockResolvedValueOnce(project);

      const player = mockPlayer({ agentId: null }, { showAgentWithoutContent: true });
      await setPropsFromApi(player);

      expect(player.events).toEqual(["NoContentAvailable"]);
    });

    it("asks for the project without the import headers the lookup sent", async () => {
      mocks.fetchJson.mockImplementationOnce(notFound).mockResolvedValueOnce(project);

      const player = mockPlayer({}, { showAgentWithoutContent: true, clientSideEnabled: true });
      await setPropsFromApi(player);

      const [[, lookup], [, projectRequest]] = mocks.fetchJson.mock.calls;
      expect(lookup.headers).toMatchObject({ "X-Import": true });
      expect(projectRequest.headers).toEqual({});
    });

    it("drops a response for identifiers that have since changed", async () => {
      let answerProject;
      mocks.fetchJson
        .mockImplementationOnce(notFound)
        .mockImplementationOnce(() => new Promise((resolve) => { answerProject = () => resolve(project); }))
        .mockResolvedValueOnce({ ...project, content: [{ id: "c1", title: "An article", audio: [], video: [], segments: [] }] });

      // The home page's lookup is still waiting on the project when the
      // reader moves on to an article, whose single lookup lands first.
      const player = mockPlayer({}, { showAgentWithoutContent: true });
      const home = setPropsFromApi(player);
      await new Promise((resolve) => setTimeout(resolve, 0));

      player.sourceUrl = "https://publisher.example/an-article";
      await setPropsFromApi(player);
      answerProject();
      await home;

      expect(player.events).toEqual(["ContentAvailable"]);
      expect(player.content.map(({ id }) => id)).toEqual(["c1"]);
      expect(player.showingAgentWithoutContent).not.toEqual(true);
    });

    it("falls back to nothing when the project cannot be fetched", async () => {
      mocks.fetchJson.mockImplementationOnce(notFound).mockImplementationOnce(notFound);

      const player = mockPlayer({}, { showAgentWithoutContent: true });
      await setPropsFromApi(player);

      expect(player.events).toEqual(["NoContentAvailable"]);
      expect(player.agentId).toBeUndefined();
    });

    it("goes back to the article when a later page has content", async () => {
      mocks.fetchJson.mockImplementationOnce(notFound).mockResolvedValueOnce(project);

      const player = mockPlayer({}, { showAgentWithoutContent: true });
      await setPropsFromApi(player);
      expect(player.showingAgentWithoutContent).toEqual(true);

      mocks.fetchJson.mockResolvedValueOnce({
        ...project,
        content: [{ id: "c1", title: "An article", audio: [], video: [], segments: [] }],
      });
      player.sourceUrl = "https://publisher.example/an-article";
      await setPropsFromApi(player);

      expect(player.showingAgentWithoutContent).toEqual(false);
      expect(player.content.map(({ id }) => id)).toEqual(["c1"]);
      expect(player.events).toEqual(["AgentAvailableWithoutContent", "ContentAvailable"]);
    });

    it("never announces an empty content list as content", async () => {
      mocks.fetchJson.mockResolvedValueOnce(project);

      const player = mockPlayer({}, { sourceUrl: undefined, playlist: [{ sourceId: "a" }, { sourceId: "b" }] });
      await setPropsFromApi(player);

      expect(player.events).toEqual(["NoContentAvailable"]);
      expect(player.content).toEqual([]);
    });
  });
});
