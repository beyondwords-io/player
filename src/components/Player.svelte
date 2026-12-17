<!-- svelte-ignore unused-export-let -->
<script>
  import { onDestroy, onMount } from "svelte";
  import MediaElement from "./MediaElement.svelte";
  import UserInterface from "./UserInterface.svelte";
  import DefaultInterface from "./default_player/DefaultInterface.svelte";
  import DefaultSkeleton from "./default_player/Skeleton.svelte";
  import ExternalWidget from "./ExternalWidget.svelte";
  import ControlPanel from "./ControlPanel.svelte";
  import MediaSession from "./MediaSession.svelte";
  import GoogleAnalytics from "./GoogleAnalytics.svelte";
  import SetDaxListenerId from "./SetDaxListenerId.svelte";
  import StyleReset from "./StyleReset.svelte";
  import SegmentContainers from "../helpers/segmentContainers";
  import SegmentClickables from "../helpers/segmentClickables";
  import SegmentHighlights from "../helpers/segmentHighlights";
  import identifiersEvent from "../helpers/identifiersEvent";
  import newEvent from "../helpers/newEvent";
  import RealAgentClient from "../helpers/realAgentClient";
  import sectionEnabled from "../helpers/sectionEnabled";
  import { findByQuery }  from "../helpers/resolveTarget";
  import { knownPlayerStyle } from "../helpers/playerStyles";
  import { isDigitalAdExchange} from "../helpers/vastUrlParams";
  import { setLocale } from "../helpers/translate";
  import { resolveDefaultWidgetGeometry } from "../helpers/defaultWidgetGeometry";
  import { subscribeMediaQuery } from "../helpers/mediaQuery";
  import deriveTokens from "../helpers/default_theme/deriveTokens";
  import {
    completePlayerTheme,
    completeVideoTheme,
    normalizeThemePreference,
    resolveThemePreference,
  } from "../helpers/default_theme/palettes";
  import AgentAllowanceState from "../helpers/agentAllowanceState";
  import AuthApiClient from "../api_clients/authApiClient";

  // Please document all settings and keep in-sync with the developer docs:
  // https://github.com/beyondwords-core/docs/blob/main/docs-and-guides/distribution/player/sdk/javascript/player-settings.mdx
  export let playerApiUrl = "https://api.beyondwords.io/v1/projects/{id}/player";
  export let authApiUrl = "https://auth.beyondwords.io";
  export let authProvider = undefined;
  export let authToken = undefined;
  export let projectId = undefined;
  export let contentId = undefined;
  export let playlistId = undefined;
  export let sourceId = undefined;
  export let sourceUrl = undefined;
  export let playlist = [];
  export let summary = false;
  export let clientSideEnabled = false;
  export let continuousPlaybackMode = "auto";
  export let showUserInterface = true;
  export let showBottomWidget = false;
  export let showCloseWidget = true;
  export let playerStyle = "standard";
  export let videoSizes = [];
  export let playerTitle = undefined;
  export let titleEnabled = true;
  export let callToAction = undefined;
  export let playerLanguage = undefined;
  export let skipButtonStyle = "auto";
  export let playlistStyle = "auto-5-4";
  export let playlistToggle = "auto";
  export let downloadFormats = [];
  export let durationFormat = undefined;
  export let mediaSession = "auto";
  export let content = [];
  export let contentIndex = 0;
  export let introsOutros = [];
  export let introsOutrosIndex = -1;
  export let adverts = [];
  export let advertIndex = -1;
  export let preloadAdvertIndex = -1;
  export let minDurationForMidroll = 2 * 60;
  export let minTimeUntilEndForMidroll = 10;
  export let outroPlaybackMode = "after-all";
  export let pauseBetweenMedia = 1000; // The silence, in milliseconds, either side of an intro, an outro or an advert.
  export let persistentAdImage = false;
  export let persistentIndex = -1;
  export let duration = 0;
  export let currentTime = 0;
  export let playbackState = "stopped";
  export let playbackRate = 1;
  export let playbackRates = [0.5, 0.6, 0.7, 0.8, 0.9, 1, 1.1, 1.2, 1.3, 1.4, 1.5, 2, 2.5, 3];
  export let widgetStyle = "standard";
  export let widgetPosition = "auto";
  export let widgetWidth = "auto";
  export let widgetMargin = "16px";
  export let widgetTarget = undefined;
  export let textColor = "#111";
  export let backgroundColor = "#f5f5f5";
  export let iconColor = "rgba(0, 0, 0, 0.8)";
  export let highlightColor = "#eee";
  export let videoTextColor = "white";
  export let videoBackgroundColor = "black";
  export let videoIconColor = "white";
  export let logoIconEnabled = true;
  export let highlightSections = "all";
  export let clickableSections = "all";
  export let segmentWidgetSections = "body";
  export let segmentWidgetPosition = "7-oclock";
  export let currentSegment = undefined;
  export let hoveredSegment = undefined;
  export let loadedMedia = undefined;
  export let previewToken = undefined;
  export let wordHighlightsEnabled = false;
  export let wordHighlightColor = undefined;
  export let advertConsent = "personalized";
  export let analyticsConsent = "allowed";
  export let analyticsCustomUrl = undefined;
  export let analyticsDeviceType = "auto";
  export let analyticsTag = undefined;
  export let mediaCustomUrl = undefined;
  export let segmentLimit = undefined;
  export let captureErrors = true;
  export let onError = () => {};
  export let transitions = [];
  export let controlPanel = undefined;

  // Settings for the "default" player style. The /player API supplies the
  // project baseline; script-tag and preview values remain overrides.
  export let video = false;
  export let embedMode = "audio";
  export let widgetEmbedMode = "auto";
  export let accessCtaText = undefined;
  export let accessCtaUrl = undefined;

  // The agent can be sold separately, so it has its own pair. Unset, they
  // inherit the ones above.
  export let agentCtaText = undefined;
  export let agentCtaUrl = undefined;

  // Served as conversational_agent.elevenlabs_agent_id by /player. It says the
  // project has an agent; sessions themselves are opened with a credential
  // from the auth service (authApiUrl), never with this id.
  export let agentId = undefined;

  // On a page BeyondWords has no content for (a homepage, a section front),
  // show the project's agent on its own instead of nothing. The project still
  // has to serve the agent and offer it in the widget. embedMode "agent" in
  // the embed asks for the same, since it has nothing to play anyway.
  export let showAgentWithoutContent = false;

  // The agent shown on its own (above, embedMode "agent", or a widget whose
  // embed mode is "agent") folds down to its header, and the reader can fold
  // and unfold it. Set this to start it folded, for an agent that floats over
  // the page. After that it holds the reader's choice, and assigning it folds
  // or unfolds the panel. A call carries on while it is folded.
  export let agentMinimized = false;
  // Undefined means "follow the project". Assign light/dark/auto to override
  // it at runtime; assign null/undefined to restore the project preference.
  export let theme = undefined;
  export let lightTheme = {};
  export let darkTheme = {};
  export let videoTheme = {};
  export let radius = 8;
  export let agentColor = undefined;
  export let agentAvatar = undefined;
  export let accentColor = undefined;
  export let accentTextColor = undefined;
  export let agentQuestionsLimit = null;
  export let agentVoiceSecondsLimit = null;
  export let agentVoice = true;
  export let agentPlaceholder = undefined;
  export let agentName = undefined;
  export let agentSessionConfig = {};
  export let shortcuts = [];
  export let infoText = undefined;
  export let disclosureText = undefined;
  export let disclosureLink = undefined;
  export let variants = [];
  export const addEventListener = (...args) => controller.addEventListener(...args);
  export const removeEventListener = (...args) => controller.removeEventListener(...args);

  // These are set automatically.
  export let initialProps = {};
  export let videoPlayerStyleAlias = undefined;

  // The last /player response, the URL it came from, and every value it tried
  // to set (including ones an override rejected). For tooling only: ignored
  // props, so they never reach events or analytics.
  export let apiPayload = undefined;
  export let apiRequestUrl = undefined;
  export let apiProps = undefined;

  // API-owned colour state is intentionally separate from public SDK
  // overrides. Refetching content can update the project without erasing a
  // runtime theme or palette assignment.
  export let projectTheme = "light";
  export let apiLightTheme = {};
  export let apiDarkTheme = {};
  export let apiVideoTheme = {};
  export let resolvedLightTheme = {};
  export let resolvedDarkTheme = {};
  export let resolvedVideoTheme = {};
  export let resolvedThemePreference = "light";

  export let showMediaSession = false;
  // Set by setPropsFromApi when nothing matched but the project's agent is
  // shown on its own (see showAgentWithoutContent).
  export let showingAgentWithoutContent = false;
  // Set by setPropsFromApi when the project's /player response says its agent
  // is switched off (see hasAgent).
  export let agentSwitchedOff = false;
  export let segmentLimitReached = false;
  export let metadataLoaded = false;
  export let isFullScreen = false;
  export let mediaElement = undefined;
  export let userInterface = undefined;
  export let widgetInterface = undefined;
  export let controller = undefined;
  export let logoImagePosition = undefined;
  export let analyticsUrl = undefined;
  export let analyticsId = undefined;
  export let platform = "web";
  export let vendorIdentifier = undefined;
  export let bundleIdentifier = undefined;
  export let contentLanguage = "en";
  export let listenSessionId = undefined;
  export let sessionCreatedAt = undefined;
  export let companionAdvert = undefined;
  export let isNewListen = false;
  export let prevPercentage = 0;
  export let segmentWidgets = [];
  export let segmentContainers = new SegmentContainers(arr => segmentWidgets = arr);
  export let segmentClickables = new SegmentClickables();
  export let segmentHighlights = new SegmentHighlights();
  export const onEvent = e => controller.processEvent({ emittedFrom, ...e });

  // The inline player and its widget are two views of one conversation. Keep
  // the client above both interfaces so scrolling between them cannot fork the
  // thread or leave a hidden voice session running.
  //
  // An agent id can arrive after mount, and so can the project the auth
  // service is asked about, so swapping the live client ends whatever the old
  // client had open. A new authToken swaps it too: it is a different reader,
  // or the same one with different access.
  //
  // Public, but replaced on every swap: AgentClientChanged fires after each
  // one, and subscribers must resubscribe to the new player.agentClient.
  export let agentClient = new RealAgentClient();
  let pausedForAgentCall = false;

  const syncAgentClient = (id, sessionConfig, authApiUrl, authProvider, authToken, projectId) => {
    const wantedId = typeof id === "string" && id.trim().length > 0 ? id.trim() : null;
    const currentId = agentClient.agentId?.trim() || null;
    const wantedConfigKey = JSON.stringify(sessionConfig || {});
    const currentConfigKey = agentClient.sessionConfigKey;
    const wantedAuthKey = JSON.stringify([authApiUrl, authProvider, authToken, projectId]);
    const currentAuthKey = JSON.stringify([agentClient.authClient?.baseUrl, agentClient.authProvider, agentClient.authToken, agentClient.authClient?.projectId]);
    if (wantedId === currentId && wantedConfigKey === currentConfigKey && wantedAuthKey === currentAuthKey) { return; }

    agentClient.endSession();
    agentClient = new RealAgentClient({
      agentId: wantedId || undefined,
      authClient: new AuthApiClient({ authApiUrl, projectId }),
      authProvider,
      authToken,
      sessionConfig,
      dynamicVariables: agentDynamicVariables,
    });

    onEvent(newEvent({
      type: "AgentClientChanged",
      description: "The agent client was replaced, so subscribers must resubscribe to the new one.",
      initiatedBy: "browser",
    }));
  };

  // MCP routing plus per-page prompt context, read at session start so the
  // resolved access tier and loaded content are both available by then.
  const agentDynamicVariables = () => ({
    bw_channel: "player",
    bw_access_tier: apiPayload?.access_tier?.slug,
    project_id: projectId,
    // The agent's instructions read "none" as "you cannot see the reader's
    // page"; leaving it out could stop a session starting at all.
    content_id: contentItem?.id ?? "none",
    source_id: contentItem?.sourceId,
    title: contentItem?.title,
  });

  $: agentCallLive = $agentClient.kind === "voice";
  $: agentVoiceSessionLive = agentCallLive && $agentClient.status !== "connecting";
  $: syncAgentCallPlayback(agentCallLive, playbackState);

  export const agentAllowance = new AgentAllowanceState({
    onVoiceExhausted: () => agentClient.endSession("budget"),
  });

  let normalizedAgentQuestionsLimit = null;
  let agentQuestionsRemaining = null;
  let normalizedAgentVoiceSecondsLimit = null;
  let agentVoiceSecondsRemaining = null;
  const unsubscribeAgentAllowance = agentAllowance.subscribe((allowance) => {
    normalizedAgentQuestionsLimit = allowance.questionsLimit;
    agentQuestionsRemaining = allowance.questionsRemaining;
    normalizedAgentVoiceSecondsLimit = allowance.voiceSecondsLimit;
    agentVoiceSecondsRemaining = allowance.voiceSecondsRemaining;
  });
  $: agentAllowance.configure({
    identity: JSON.stringify([
      projectId, contentId, playlistId, sourceId, sourceUrl, accessTier, apiPayload?.access_tier?.slug,
      agentQuestionsLimit, agentVoiceSecondsLimit,
    ]),
    questionsLimit: agentQuestionsLimit,
    voiceSecondsLimit: agentVoiceSecondsLimit,
  });
  $: agentAllowance.setVoiceLive(agentVoiceSessionLive);

  const useAgentQuestion = () => agentAllowance.useQuestion();

  const syncAgentCallPlayback = (live, state) => {
    // The transport stays visible beside Chat. If it is pressed during a call,
    // immediately restore the call's pause instead of letting both audio
    // streams play together.
    if (live && state === "playing") {
      pausedForAgentCall = true;

      onEvent(newEvent({
        type: "PressedPause",
        description: "The pause button was pressed.",
        initiatedBy: "user",
      }));
    }

    if (!live && pausedForAgentCall) {
      pausedForAgentCall = false;

      onEvent(newEvent({
        type: "PressedPlay",
        description: "The play button was pressed.",
        initiatedBy: "user",
      }));
    }
  };

  let accessTierRevision = 0;
  export let accessTier = undefined;
  export const getAccessTier = () => accessTier;
  export const setAccessTier = (value, emitIdentifiersEvent = true) => {
    accessTier = value; 
    if (emitIdentifiersEvent) accessTierRevision++;
  };

  // Mirrors the default widget's mobile dock, so the sliding video follows it.
  let dockedViewport = false;
  onMount(() => {
    return subscribeMediaQuery("(max-width: 640px)", (matches) => dockedViewport = matches);
  });

  // Theme auto is live rather than a one-off choice made while deserializing
  // /player. The same resolved mode is shared by the inline and widget views.
  let systemDark = false;
  onMount(() => subscribeMediaQuery("(prefers-color-scheme: dark)", (matches) => systemDark = matches));

  const legacyColorDefaults = {
    textColor: "#111",
    backgroundColor: "#f5f5f5",
    iconColor: "rgba(0, 0, 0, 0.8)",
    highlightColor: "#eee",
    wordHighlightColor: undefined,
    agentColor: undefined,
    accentColor: undefined,
    accentTextColor: undefined,
    videoTextColor: "white",
    videoBackgroundColor: "black",
    videoIconColor: "white",
  };

  // Exact historical defaults such as #111 and #eee still count when they
  // were explicitly supplied. API-populated flat props do not masquerade as
  // SDK overrides, while later direct assignments do.
  const flatSdkValue = (key, value) => {
    if (Object.prototype.hasOwnProperty.call(initialProps, key)) { return value; }
    if (apiProps && Object.prototype.hasOwnProperty.call(apiProps, key)) {
      return value === apiProps[key] ? undefined : value;
    }
    return value === legacyColorDefaults[key] ? undefined : value;
  };

  $: legacyPaletteOverrides = {
    textColor: flatSdkValue("textColor", textColor),
    backgroundColor: flatSdkValue("backgroundColor", backgroundColor),
    iconColor: flatSdkValue("iconColor", iconColor),
    highlightColor: flatSdkValue("highlightColor", highlightColor),
    wordHighlightColor: flatSdkValue("wordHighlightColor", wordHighlightColor),
    agentColor: flatSdkValue("agentColor", agentColor),
    accentColor: flatSdkValue("accentColor", accentColor),
    accentTextColor: flatSdkValue("accentTextColor", accentTextColor),
  };
  $: legacyVideoOverrides = {
    textColor: flatSdkValue("videoTextColor", videoTextColor),
    backgroundColor: flatSdkValue("videoBackgroundColor", videoBackgroundColor),
    iconColor: flatSdkValue("videoIconColor", videoIconColor),
  };
  $: resolvedLightTheme = completePlayerTheme("light", apiLightTheme, legacyPaletteOverrides, lightTheme);
  $: resolvedDarkTheme = completePlayerTheme("dark", apiDarkTheme, legacyPaletteOverrides, darkTheme);
  $: resolvedVideoTheme = completeVideoTheme(apiVideoTheme, legacyVideoOverrides, videoTheme);
  $: resolvedThemePreference = normalizeThemePreference(theme ?? projectTheme);
  $: resolvedTheme = resolveThemePreference(resolvedThemePreference, systemDark);
  $: activePlayerTheme = resolvedTheme === "dark" ? resolvedDarkTheme : resolvedLightTheme;

  // Hides the default-style boot skeleton once the API reports no content.
  let noContentAvailable = false;
  onMount(() => addEventListener("NoContentAvailable", () => noContentAvailable = true));
  $: projectId, contentId, playlistId, sourceId, sourceUrl, noContentAvailable = false;

  // A tier's limit stops playback and rewinds to zero, so by the time anything
  // renders the time no longer says the preview ran out. Remember the event.
  onMount(() => addEventListener("SegmentLimitReached", () => segmentLimitReached = true));
  $: projectId, contentId, playlistId, sourceId, sourceUrl, contentIndex, summary, segmentLimitReached = false;

  $: setLocale(playerLanguage);

  // Explicit SDK summary settings (including the loadContentAs alias) take
  // precedence over the dashboard's variants. Otherwise select the sole
  // variant before identifiers are requested, when it is already known.
  $: if (typeof initialProps.summary === "undefined" && variants.length === 1) {
    summary = variants[0] === "summary";
  }

  $: contentItem = content[contentIndex];
  $: activeIntroOrOutro = introsOutros[introsOutrosIndex];
  $: activeAdvert = adverts[advertIndex];
  $: preloadAdvert = adverts[preloadAdvertIndex];
  $: persistentAdvert = adverts[persistentIndex];

  $: isAdvert = activeAdvert && playbackState !== "stopped";
  $: isAudio = loadedMedia?.format === "audio";
  $: isVideo = loadedMedia?.format === "video";

  $: hasDaxAdverts = adverts.some(ad => isDigitalAdExchange(ad.vastUrl));
  $: setDaxListenerId = hasDaxAdverts && advertConsent === "personalized";

  $: interfaceStyle = isFullScreen && playerStyle !== "default" ? "video" : playerStyle;
  $: showWidget = showBottomWidget || widgetTarget;

  $: isScreen = interfaceStyle === "screen";
  $: isLarge = interfaceStyle === "large";

  $: maxImageSize = isScreen ? 120 : isLarge ? 80 : 0;

  // With no content the only thing worth showing is the agent, and only when
  // the API said so (see showAgentWithoutContent).
  $: agentOnlyWithoutContent = showingAgentWithoutContent && content.length === 0 && interfaceStyle === "default";
  $: showStaticInterface = showUserInterface && knownPlayerStyle(interfaceStyle) && (content.length > 0 || agentOnlyWithoutContent)
    && !(interfaceStyle === "default" && embedMode === "agent" && agentOnlyWithNothingToPlay);

  // Svelte sets bind:this to null when a component is destroyed. A swapped
  // interface is destroyed after its outro, so that null arrives after the new
  // interface has bound and would clear it (e.g. the API sets playerStyle to
  // "default" after content). Keep the latest interface and ignore the null.
  let boundInterface = undefined;
  let latestInterface = undefined;
  $: if (boundInterface) { latestInterface = boundInterface; }
  $: userInterface = showStaticInterface ? latestInterface : undefined;

  // The widget is the same bar recomposed, so the default style always carries
  // into it. "none" and the closed-by-user sentinel still switch it off.
  $: widgetIsOff = widgetStyle === "none" || widgetStyle === "closed-by-user";
  $: inheritedWidgetStyle = !widgetStyle || widgetStyle === "auto" ? playerStyle : widgetStyle;
  $: effectiveWidgetStyle = widgetIsOff ? widgetStyle
    : playerStyle === "default" ? "default"
    : inheritedWidgetStyle;

  // The agent surfaces need an agent. The API sends no agent id when the
  // project's agent is off, and an agentId in the embed cannot switch on one
  // the dashboard has switched off. Without one, the agent embed modes fall
  // back to the audio bar; with nothing to play either, there is nothing to
  // show (see showStaticInterface).
  $: hasAgent = !agentSwitchedOff && typeof agentId === "string" && agentId.trim().length > 0;
  $: activeEmbedMode = hasAgent ? embedMode : "audio";

  // The widget's agent surfaces can be configured separately; auto inherits.
  $: requestedWidgetEmbedMode = !widgetEmbedMode || widgetEmbedMode === "auto" ? embedMode : widgetEmbedMode;
  $: effectiveWidgetEmbedMode = hasAgent ? requestedWidgetEmbedMode : "audio";

  // The agent-only embed falls back to audio only where there is audio: media
  // to play, or the publisher's offer to a reader who may not play it yet
  // (title-only access arrives with no media). Otherwise it shows nothing, as
  // on a page with no content. The other modes always showed the bar.
  $: hasSomethingToPlay = segmentLimit === 0 || introsOutros?.length > 0
    || content.some((item) => [item, item?.summarization].some((variant) => variant?.audio?.length || variant?.video?.length));
  $: agentOnlyWithNothingToPlay = !hasAgent && !hasSomethingToPlay;

  $: showWidgetInterface = showUserInterface && showWidget && knownPlayerStyle(effectiveWidgetStyle) && content.length > 0
    && !(effectiveWidgetStyle === "default" && requestedWidgetEmbedMode === "agent" && agentOnlyWithNothingToPlay);

  $: widgetTarget = findByQuery(widgetTarget, "widget");
  $: controlPanel = findByQuery(controlPanel, "control panel");

  $: widgetShowsVideo = effectiveWidgetStyle === "video"
    || (effectiveWidgetStyle === "default" && video === true && hasVideoContent);
  $: videoBehindWidget = showWidget && widgetShowsVideo && !isFullScreen;
  // loadedMedia outlives the content it came from, so after a video article
  // the agent shown on its own would otherwise sit on a transparent surface.
  $: videoBehindStatic = !agentOnlyWithoutContent && (interfaceStyle === "video" || (interfaceStyle === "default" && isVideo)) && !videoBehindWidget;

  // The sliding video and the default widget bar must land on the same rect,
  // so the geometry the default style implies is resolved once, here, and both
  // components are told the same thing. Legacy styles pass through unchanged.
  $: widgetIsDefault = effectiveWidgetStyle === "default";
  $: ({
    position: resolvedWidgetPosition,
    width: resolvedWidgetWidth,
    margin: resolvedWidgetMargin,
  } = resolveDefaultWidgetGeometry({
    docked: dockedViewport,
    isDefault: widgetIsDefault,
    margin: widgetMargin,
    position: widgetPosition,
    width: widgetWidth,
  }));

  $: showClose = showCloseWidget && effectiveWidgetStyle !== "small" && !isAdvert;
  $: emittedFrom = videoBehindWidget ? "bottom-widget" : "inline-player";

  // Must stay below emittedFrom: the swap during initialisation emits
  // AgentClientChanged, and the event is invalid until emittedFrom is set.
  $: syncAgentClient(hasAgent ? agentId : undefined, agentSessionConfig, authApiUrl, authProvider, authToken, projectId);

  $: currentVideoContent = summary ? contentItem?.summarization?.video : contentItem?.video;
  $: hasVideoContent = (currentVideoContent || []).length > 0;
  $: videoMightBeShown = playerStyle === "video" || effectiveWidgetStyle === "video" || ((playerStyle === "default" || effectiveWidgetStyle === "default") && video === true);
  $: videoRoot = videoBehindWidget ? widgetTarget : null; // null will be shown inline (static)
  $: aspectRatio = isVideo && loadedMedia.videoSize ? (loadedMedia.videoSize.width / loadedMedia.videoSize.height) : (16 / 9);

  $: showVideoPoster = isAudio && videoMightBeShown && metadataLoaded;
  $: videoPosterImage = showVideoPoster ? (isAdvert && activeAdvert?.imageUrl || contentItem?.imageUrl) : "";

  $: projectId, contentId, playlistId, sourceId, sourceUrl, playlist, previewToken, authToken, accessTierRevision, onEvent(identifiersEvent());

  $: lastHovered = hoveredSegment || lastHovered;
  $: currentSegment, currentAllowedInWidget && resetHovered();

  const resetHovered = () => lastHovered = hoveredSegment;

  $: currentAllowedInWidget = sectionEnabled("current", currentSegment, segmentWidgetSections);
  $: hoveredAllowedInWidget = sectionEnabled("hovered", lastHovered, segmentWidgetSections);

  $: widgetSegment = (hoveredAllowedInWidget && lastHovered) || (currentAllowedInWidget && currentSegment);

  $: widgetIsCurrent = widgetSegment?.marker === currentSegment?.marker;
  $: showRealTimeInWidget = widgetIsCurrent || activeAdvert || activeIntroOrOutro;

  $: segmentContainers.update(widgetSegment, segmentWidgetSections, segmentWidgetPosition, playerStyle);
  $: segmentClickables.update(hoveredSegment, clickableSections);

  // In-article highlighting is part of the default style's colour contract, so
  // an unconfigured project gets the theme's lime rather than the legacy props.
  $: defaultTokens = playerStyle === "default"
    ? deriveTokens({ theme: resolvedTheme, palette: activePlayerTheme, videoTheme: resolvedVideoTheme })
    : undefined;

  $: activeHighlightColor = defaultTokens?.highlight || highlightColor;
  $: activeWordHighlightColor = defaultTokens?.wordHighlight || wordHighlightColor;

  $: wordHighlightsActive = wordHighlightsEnabled && !!activeWordHighlightColor;
  $: currentActiveMarker = isAdvert || activeIntroOrOutro ? null : currentSegment?.marker;
  $: segmentHighlights.update("current", currentSegment, { sections: [highlightSections], background: activeHighlightColor, wordHighlightColor: activeWordHighlightColor, currentTime, activeMarker: currentActiveMarker, wordHighlightsEnabled: wordHighlightsActive });
  $: segmentHighlights.update("hovered", hoveredSegment, { sections: [highlightSections, clickableSections], background: activeHighlightColor, wordHighlightColor: activeWordHighlightColor, currentTime, activeMarker: currentActiveMarker, wordHighlightsEnabled: wordHighlightsActive });

  onDestroy(() => {
    unsubscribeAgentAllowance();
    agentAllowance.destroy();
    agentClient.endSession();
    segmentContainers.reset();
    segmentClickables.reset();
    segmentHighlights.reset("current");
    segmentHighlights.reset("hovered");
  });
</script>

<ExternalWidget prepend root={videoRoot}>
  {#key playerLanguage}
    <MediaElement
      bind:this={mediaElement}
      {onEvent}
      {videoSizes}
      {content}
      {contentIndex}
      {segmentLimit}
      {summary}
      {activeIntroOrOutro}
      {preloadAdvert}
      {activeAdvert}
      {advertConsent}
      {maxImageSize}
      {projectId}
      {playlistId}
      contentId={contentItem?.id}
      {contentLanguage}
      {platform}
      {vendorIdentifier}
      {bundleIdentifier}
      bind:playbackState
      bind:duration
      bind:currentTime
      bind:playbackRate
      bind:prevPercentage
      bind:metadataLoaded
      {showUserInterface}
      {videoBehindWidget}
      {videoBehindStatic}
      {videoMightBeShown}
      {aspectRatio}
      {isFullScreen}
      widgetPosition={resolvedWidgetPosition}
      widgetWidth={resolvedWidgetWidth}
      widgetMargin={resolvedWidgetMargin}
      {widgetTarget} />
  {/key}
</ExternalWidget>

{#if showStaticInterface && interfaceStyle === "default"}
  {#key playerLanguage}
    <DefaultInterface
      bind:this={boundInterface}
      bind:agentMinimized
      {onEvent}
      {agentClient}
      embedMode={agentOnlyWithoutContent ? "agent" : activeEmbedMode}
      {analyticsId}
      theme={resolvedTheme}
      {systemDark}
      lightTheme={resolvedLightTheme}
      darkTheme={resolvedDarkTheme}
      videoTheme={resolvedVideoTheme}
      {radius}
      {content}
      {contentIndex}
      {summary}
      {duration}
      {currentTime}
      {playbackState}
      {playbackRate}
      {playbackRates}
      {skipButtonStyle}
      {playlistStyle}
      {playlistToggle}
      {downloadFormats}
      {playerTitle}
      {titleEnabled}
      {callToAction}
      {variants}
      {agentAvatar}
      agentQuestionsLimit={normalizedAgentQuestionsLimit}
      agentVoiceSecondsLimit={normalizedAgentVoiceSecondsLimit}
      {agentQuestionsRemaining}
      {agentVoiceSecondsRemaining}
      onAgentQuestion={useAgentQuestion}
      {agentVoice}
      {agentPlaceholder}
      {agentName}
      {shortcuts}
      {infoText}
      {disclosureText}
      {disclosureLink}
      {logoIconEnabled}
      videoIsBehind={videoBehindStatic}
      {aspectRatio}
      {activeAdvert}
      {persistentAdvert}
      {metadataLoaded}
      {segmentLimit}
      {segmentLimitReached}
      {accessCtaText}
      {accessCtaUrl}
      {agentCtaText}
      {agentCtaUrl} />
  {/key}
{:else if showStaticInterface}
  {#key playerLanguage}
    <UserInterface
      bind:this={boundInterface}
      {onEvent}
      playerStyle={interfaceStyle}
      {callToAction}
      {skipButtonStyle}
      {playlistStyle}
      {playlistToggle}
      {downloadFormats}
      {durationFormat}
      {playerTitle}
      {content}
      {contentIndex}
      {summary}
      {duration}
      {currentTime}
      {playbackState}
      {playbackRate}
      {playbackRates}
      {activeAdvert}
      {activeIntroOrOutro}
      {persistentAdvert}
      {companionAdvert}
      {analyticsId}
      {textColor}
      {backgroundColor}
      {iconColor}
      {videoTextColor}
      {videoBackgroundColor}
      {videoIconColor}
      {logoIconEnabled}
      {logoImagePosition}
      {maxImageSize}
      {isFullScreen}
      {aspectRatio}
      {videoPosterImage}
      videoIsBehind={videoBehindStatic} />
  {/key}
{:else if showUserInterface && interfaceStyle === "default" && content.length === 0 && projectId !== undefined && !noContentAvailable}
  <!-- Until the API answers the agent may not be known yet, so the chat block
       is held for an agent embed mode unless there is known to be no agent:
       the embed switched it off (agentId null or blank), or the project's
       agent was last known to be off. -->
  <DefaultSkeleton showChatBlock={embedMode !== "audio" && (hasAgent || (agentId === undefined && !agentSwitchedOff))} theme={resolvedTheme} {radius} palette={activePlayerTheme} />
{/if}

{#if showWidgetInterface && effectiveWidgetStyle === "default"}
  <ExternalWidget root={widgetTarget}>
    {#key playerLanguage}
      <DefaultInterface
        bind:this={widgetInterface}
        bind:agentMinimized
        {onEvent}
        {agentClient}
        embedMode={effectiveWidgetEmbedMode}
        {analyticsId}
        theme={resolvedTheme}
        {systemDark}
        lightTheme={resolvedLightTheme}
        darkTheme={resolvedDarkTheme}
        videoTheme={resolvedVideoTheme}
        {radius}
        isWidget={true}
        videoIsBehind={videoBehindWidget}
        {aspectRatio}
        fixedPosition={!widgetTarget && resolvedWidgetPosition}
        fixedWidth={resolvedWidgetWidth}
        fixedMargin={resolvedWidgetMargin}
        {showClose}
        {content}
        {contentIndex}
        {summary}
        {duration}
        {currentTime}
        {playbackState}
        {playbackRate}
        {playbackRates}
        {skipButtonStyle}
        {downloadFormats}
        {playerTitle}
        {titleEnabled}
        {callToAction}
        {variants}
        {agentAvatar}
        agentQuestionsLimit={normalizedAgentQuestionsLimit}
        agentVoiceSecondsLimit={normalizedAgentVoiceSecondsLimit}
        {agentQuestionsRemaining}
        {agentVoiceSecondsRemaining}
        onAgentQuestion={useAgentQuestion}
        {agentVoice}
        {agentPlaceholder}
        {agentName}
        {shortcuts}
        {infoText}
        {disclosureText}
        {disclosureLink}
        {logoIconEnabled}
        {activeAdvert}
        {persistentAdvert}
        {metadataLoaded}
        {segmentLimit}
        {segmentLimitReached}
        {accessCtaText}
        {accessCtaUrl}
        {agentCtaText}
        {agentCtaUrl} />
    {/key}
  </ExternalWidget>
{:else if showWidgetInterface}
  <ExternalWidget root={widgetTarget}>
    {#key playerLanguage}
      <UserInterface
        bind:this={widgetInterface}
        {onEvent}
        playerStyle={effectiveWidgetStyle}
        {callToAction}
        {skipButtonStyle}
        playlistStyle="hide"
        playlistToggle="hide"
        {downloadFormats}
        {durationFormat}
        {playerTitle}
        fixedPosition={!widgetTarget && widgetPosition}
        fixedWidth={widgetWidth}
        fixedMargin={widgetMargin}
        {showClose}
        {content}
        {contentIndex}
        {summary}
        {duration}
        {currentTime}
        {playbackState}
        {playbackRate}
        {playbackRates}
        {activeAdvert}
        {activeIntroOrOutro}
        {persistentAdvert}
        {companionAdvert}
        {analyticsId}
        {textColor}
        {backgroundColor}
        {iconColor}
        {videoTextColor}
        {videoBackgroundColor}
        {videoIconColor}
        {logoIconEnabled}
        {logoImagePosition}
        {maxImageSize}
        {aspectRatio}
        {videoPosterImage}
        videoIsBehind={videoBehindWidget} />
    {/key}
  </ExternalWidget>
{/if}

{#each segmentWidgets as root (root)}
  <ExternalWidget {root}>
    {#key playerLanguage}
      <UserInterface
        onEvent={e => onEvent({...e, emittedFrom: "segment-widget", widgetSegment, widgetIsCurrent })}
        playerStyle="small"
        fixedWidth={0}
        logoIconEnabled={false}
        {content}
        {contentIndex}
        {summary}
        {duration}
        currentTime={showRealTimeInWidget ? currentTime : widgetSegment.startTime}
        playbackState={showRealTimeInWidget ? playbackState : "paused"}
        {activeAdvert}
        {activeIntroOrOutro}
        {persistentAdvert}
        {companionAdvert}
        {analyticsId}
        {textColor}
        {backgroundColor}
        {iconColor}
        {videoTextColor}
        {videoBackgroundColor}
        {videoIconColor} />
    {/key}
  </ExternalWidget>
{/each}

{#if controlPanel}
  <ExternalWidget root={controlPanel}>
    <!-- Reads the player's own props and writes them back as overrides, so it
         needs the controller rather than a binding per setting. -->
    <ControlPanel bind:controlPanel {controller} />
  </ExternalWidget>
{/if}

{#if showMediaSession}
  <MediaSession
    {onEvent}
    {content}
    {contentIndex}
    {activeAdvert}
    {persistentAdvert}
    {companionAdvert}
    {duration}
    {playbackState}
    {skipButtonStyle}
    {backgroundColor}
    {iconColor}
  />
{/if}

{#if analyticsTag}
  <GoogleAnalytics {analyticsTag} />
{/if}

{#if setDaxListenerId}
  <SetDaxListenerId />
{/if}

<StyleReset />
