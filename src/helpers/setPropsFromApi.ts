import PlayerApiClient from "../api_clients/playerApiClient";
import AuthApiClient, { type AccessSession } from "../api_clients/authApiClient";
import getUserSession from "./getUserSession";
import snakeCaseKeys from "./snakeCaseKeys";
import resolveTheme from "./resolveTheme";
import { normalizeThemePreference, palettesFromApi } from "./default_theme/palettes";
import newEvent from "./newEvent";
import rewriteMediaUrl from "./rewriteMediaUrl";
import mediaDuration from "./mediaDuration";

const accessSessionCache = new WeakMap<object, AccessSession & { key: string; }>();

const isAccessSessionExpired = ({ expires_at }: AccessSession) => expires_at < Date.now() / 1000;

const getAccessToken = async (player): Promise<string | null> => {
  if (typeof player.authProvider !== "string") return null;

  const key = JSON.stringify([player.authProvider, player.authApiUrl, player.projectId, player.authToken]);
  const cached = accessSessionCache.get(player);
  if (cached?.key === key && !isAccessSessionExpired(cached)) return cached.access_token;
  accessSessionCache.delete(player);

  const userSession = await getUserSession(player.authProvider, player.authToken);
  if (!userSession) return null;

  let accessSession: AccessSession;
  try {
    const authClient = new AuthApiClient({ authApiUrl: player.authApiUrl, projectId: player.projectId });
    accessSession = await authClient.verify({
      integrationType: userSession.authProvider,
      sessionToken: userSession.sessionToken,
    });
  } catch (error) {
    console.warn(`BeyondWords.Player: could not verify the ${player.authProvider} session:`, error);
    return null;
  }

  accessSessionCache.set(player, { ...accessSession, key });
  return accessSession.access_token;
};

const appendContinuousPlaybackContentFromApi = async (player) => {
  if (!player.playerApiUrl || !player.projectId) { return; }
  if (player.continuousPlaybackMode === "none" || !player.content || player.content.length >= 99 || player.contentIndex !== player.content.length - 1) { return; }

  const contentItem = player.content[player.content.length - 1];
  if (!contentItem || !contentItem.continuousPlaybackContentId || player.content.some(({ id }) => id === contentItem.continuousPlaybackContentId)) { return; }

  if (player.pendingContinuousPlaybackContentId) { return; }
  player.pendingContinuousPlaybackContentId = contentItem.continuousPlaybackContentId;

  const identifiers = [{ content_id: contentItem.continuousPlaybackContentId }];

  const accessToken = await getAccessToken(player);
  const client = new PlayerApiClient({
    playerApiUrl: player.playerApiUrl,
    accessToken: accessToken,
    accessTier: player.accessTier,
    projectId: player.projectId,
    summary: player.summary,
    mediaFormat: player.playerStyle === "video" ? "video" : undefined,
    videoSize: player.videoSizes?.[0],
    initialContentId: player.initialProps?.contentId,
    initialSourceId: player.initialProps?.sourceId,
    initialSourceUrl: player.initialProps?.sourceUrl,
    clientSideEnabled: player.clientSideEnabled,
    previewToken: player.previewToken,
    continuousPlaybackMode: player.continuousPlaybackMode,
    wordHighlightsEnabled: player.wordHighlightsEnabled,
  });
  const data = await fetchData(client, identifiers).catch(() => {});
  delete player.pendingContinuousPlaybackContentId;

  if (!data?.content) { return; }

  appendContentProp(player, data);

  set(player, "playlistToggle", "hide");
  set(player, "playlistStyle", "hide");
};

// The latest request per player. Identifiers can change while a lookup is in
// flight (a single-page app moving on), and the response for the old ones
// must not overwrite the new.
const latestRequests = new WeakMap<object, object>();

const setPropsFromApi = async (player) => {
  if (!player.playerApiUrl || !player.projectId) { return; }

  const identifiers = identifiersArray(player);

  // If no identifiers have been set then identify the content using the page URL.
  if (identifiers.length === 0) {
    player.sourceUrl = window.location.href;
    return;
  }

  const request = {};
  latestRequests.set(player, request);
  const superseded = () => latestRequests.get(player) !== request;

  const accessToken = await getAccessToken(player);
  if (superseded()) { return; }
  const client = new PlayerApiClient({
    playerApiUrl: player.playerApiUrl,
    accessToken: accessToken,
    accessTier: player.accessTier,
    projectId: player.projectId,
    summary: player.summary,
    mediaFormat: player.playerStyle === "video" ? "video" : undefined,
    videoSize: player.videoSizes?.[0],
    initialContentId: player.initialProps?.contentId,
    initialSourceId: player.initialProps?.sourceId,
    initialSourceUrl: player.initialProps?.sourceUrl,
    clientSideEnabled: player.clientSideEnabled,
    previewToken: player.previewToken,
    continuousPlaybackMode: player.continuousPlaybackMode,
    wordHighlightsEnabled: player.wordHighlightsEnabled,
  });
  let lookupStatus;
  const data = await fetchData(client, identifiers).catch((error) => { lookupStatus = error?.status; });
  if (superseded()) { return; }

  // Nothing matched. An embed that wants the agent anyway asks for the
  // project on its own, unless the response it has already carries it. Only
  // an answer that found nothing counts: an API that could not be reached is
  // no reason to put the agent where an article may be.
  const nothingMatched = data !== undefined || lookupStatus === 404;
  const projectData = !hasContent(data) && nothingMatched && wantsAgentWithoutContent(player)
    ? (data?.settings ? data : await client.byProject().catch(() => {}))
    : undefined;
  if (superseded()) { return; }

  // Kept for tooling (see the control panel): the response verbatim, the URL it
  // came from, and every value the API tried to set. Also set when no content
  // came back, so a 404 or an empty response is still inspectable.
  player.apiPayload = projectData || data;
  player.apiRequestUrl = client.lastRequestUrl;
  player.apiProps = {};

  if (!hasContent(data)) {
    if (agentServedWithoutContent(player, projectData)) {
      handleAgentWithoutContent(player, projectData);
    } else {
      handleNoContent(player);
    }

    return;
  }

  // The player allows you to override props from the API by adding them in the script tag.
  // For example, you could add { backgroundCollor: "yellow" } to set a different color.
  //
  // If player.backgroundColor is changed again later and a new API request is made, this
  // change will only persist if it was initially overridden in the script tag.
  setProps(player, data);

  // Cleared only once the content is in place, so the interface never sees a
  // moment with neither content nor the agent to show (see
  // handleAgentWithoutContent).
  player.showingAgentWithoutContent = false;
  handleContent(player);
};

// An empty list is no content too: treating it as content would announce
// ContentAvailable for nothing and leave the default style's skeleton up.
const hasContent = (data) => Array.isArray(data?.content) && data.content.length > 0;

// The embed asks for the agent on pages BeyondWords has no content for:
// alongside audio where there is some (showAgentWithoutContent), or as the
// agent-only embed, which has nothing to play wherever it is.
const wantsAgentWithoutContent = (player) => (
  player.showAgentWithoutContent === true || player.initialProps?.embedMode === "agent"
);

// Only an agent the project actually serves, offered in the widget, in the
// default style the agent lives in. An agentId in the embed cannot switch on
// an agent the dashboard has switched off.
const agentServedWithoutContent = (player, data) => {
  if (!data?.settings || !data.conversational_agent?.elevenlabs_agent_id) { return false; }

  // Read the embed's overrides the way set() applies them: any defined value
  // wins, null included. An embed can turn the agent off, but not on.
  const resolved = (key, apiValue) => (
    typeof player.initialProps?.[key] !== "undefined" ? player.initialProps[key] : apiValue
  );

  const agentId = resolved("agentId", data.conversational_agent.elevenlabs_agent_id);
  const playerStyle = resolved("playerStyle", data.settings.player_style);
  const embedMode = resolved("embedMode", data.settings.embed_mode);

  return !!agentId && playerStyle === "default" && !!embedMode && embedMode !== "audio";
};

const identifiersArray = (player) => {
  const identifiers = [];

  if (player.contentId)  { identifiers.push({ content_id: player.contentId }); }
  if (player.playlistId) { identifiers.push({ playlist_id: player.playlistId }); }
  if (player.sourceId)   { identifiers.push({ source_id: player.sourceId }); }
  if (player.sourceUrl)  { identifiers.push({ source_url: player.sourceUrl }); }
  if (player.playlist)   { identifiers.push(...snakeCaseKeys(player.playlist)); }

  return [...new Set(identifiers.map(JSON.stringify))].map(JSON.parse);
};

const fetchData = (client, identifiers) => {
  const identifier = identifiers[0];

  if (identifiers.length > 1) { return client.byIdentifiers(identifiers); }
  if (identifier.content_id)  { return client.byContentId(identifier.content_id); }
  if (identifier.playlist_id) { return client.byPlaylistId(identifier.playlist_id); }
  if (identifier.source_id)   { return client.bySourceId(identifier.source_id); }
  if (identifier.source_url)  { return client.bySourceUrl(identifier.source_url); }
};

// agentSwitchedOff is left as the last response had it: with no content there
// is no agent to show either way, and the loading skeleton for the next page
// goes by what the project was last known to have.
const handleNoContent = (player) => {
  player.showingAgentWithoutContent = false;
  resetSomeProps(player);
  setContentProp(player);
  setAdvertsProp(player);
  set(player, "agentId", undefined);
  set(player, "agentName", undefined);
  set(player, "agentSessionConfig", {});
  set(player, "accessCtaText", undefined);
  set(player, "accessCtaUrl", undefined);
  set(player, "agentCtaText", undefined);
  set(player, "agentCtaUrl", undefined);
  set(player, "agentQuestionsLimit", null);
  set(player, "agentVoiceSecondsLimit", null);

  player.onEvent?.(newEvent({
    type: "NoContentAvailable",
    description: "No published and processed content is available for the identifiers.",
    initiatedBy: "browser",
  }));
};

// The project's look, agent and access tier, with nothing to play: no
// content, and none of the adverts or intros that go with content. The event
// is not NoContentAvailable, so an embed that hides itself on that event does
// not hide the agent it asked for.
//
// The flag goes up before the content goes: every assignment re-renders, and
// a moment with no content and no flag would unmount the interface mid-update.
// Svelte then brings the half-removed one back with stale props and a stuck
// outro that swallows every click.
const handleAgentWithoutContent = (player, data) => {
  player.showingAgentWithoutContent = true;
  setProps(player, { ...data, content: [], ads: [], settings: { ...data.settings, intros_outros: [] } });

  player.onEvent?.(newEvent({
    type: "AgentAvailableWithoutContent",
    description: "No content matched the identifiers, so the player shows the project's agent on its own.",
    initiatedBy: "browser",
  }));
};

const handleContent = (player) => {
  player.onEvent?.(newEvent({
    type: "ContentAvailable",
    description: "Content was loaded into the player and is ready to be played.",
    initiatedBy: "browser",
  }));
};

const setProps = (player, data) => {
  const settings = data.settings;
  const apiPalettes = palettesFromApi(settings);
  const selectedTheme = resolveTheme(settings.theme);
  const themeColors = selectedTheme === "dark" ? apiPalettes.darkTheme : apiPalettes.lightTheme;
  const videoColors = apiPalettes.videoTheme;

  resetSomeProps(player);
  setContentProp(player, data);
  setAdvertsProp(player, data);

  const content = player.content[player.contentIndex];

  set(player, "playerStyle", settings.player_style);
  set(player, "playerTitle", data.playlist?.title || settings.player_title);
  set(player, "titleEnabled", settings.title_enabled);
  set(player, "callToAction", settings.call_to_action === "Listen to this article" ? null : settings.call_to_action);
  set(player, "skipButtonStyle", settings.skip_button_style);
  set(player, "downloadFormats", settings.download_button_enabled ? ["mp3"] : []);
  set(player, "introsOutros", rewriteIntrosOutrosUrls(settings.intros_outros, player.mediaCustomUrl));
  set(player, "outroPlaybackMode", settings.outro_playback_mode);
  set(player, "pauseBetweenMedia", settings.pause_between_media);
  set(player, "persistentAdImage", settings.persistent_ad_image);
  set(player, "duration", mediaDuration(player.summary ? content?.summarization : content));
  set(player, "widgetStyle", settings.widget_style);
  set(player, "widgetPosition", settings.widget_position);
  set(player, "projectTheme", normalizeThemePreference(settings.theme));
  set(player, "apiLightTheme", apiPalettes.lightTheme);
  set(player, "apiDarkTheme", apiPalettes.darkTheme);
  set(player, "apiVideoTheme", apiPalettes.videoTheme);
  // Public aliases make the effective management contract visible to tooling
  // and let resetSetting restore API palettes without another request.
  player.apiProps.theme = normalizeThemePreference(settings.theme);
  player.apiProps.lightTheme = apiPalettes.lightTheme;
  player.apiProps.darkTheme = apiPalettes.darkTheme;
  player.apiProps.videoTheme = apiPalettes.videoTheme;
  // Flat props remain populated for legacy player styles and integrations.
  set(player, "textColor", themeColors.textColor);
  set(player, "backgroundColor", themeColors.backgroundColor);
  set(player, "iconColor", themeColors.iconColor);
  set(player, "highlightColor", themeColors.highlightColor);
  set(player, "videoTextColor", videoColors.textColor);
  set(player, "videoBackgroundColor", videoColors.backgroundColor);
  set(player, "videoIconColor", videoColors.iconColor);
  set(player, "logoIconEnabled", settings.logo_icon_enabled);
  set(player, "logoImagePosition", data.video_settings.logo_image_position);
  set(player, "wordHighlightsEnabled", settings.word_highlights_enabled);
  set(player, "wordHighlightColor", themeColors.wordHighlightColor);
  set(player, "highlightSections", settings.segment_highlights_enabled ? "all" : "none");
  set(player, "clickableSections", settings.segment_playback_enabled ? "all" : "none");
  set(player, "segmentWidgetSections", "none");
  set(player, "analyticsConsent", analyticsConsent(settings));
  set(player, "analyticsCustomUrl", settings.analytics_custom_url);
  set(player, "analyticsTag", settings.analytics_tag);
  set(player, "analyticsUrl", settings.analytics_url);
  set(player, "analyticsId", settings.analytics_id);
  set(player, "segmentLimit", data.access_tier?.segment_limit);
  set(player, "contentLanguage", data.language);

  set(player, "radius", settings.radius);
  set(player, "accentColor", themeColors.accentColor);
  set(player, "accentTextColor", themeColors.accentTextColor);
  set(player, "disclosureText", settings.disclosure_text);
  set(player, "disclosureLink", settings.disclosure_link);
  set(player, "agentColor", themeColors.agentColor);
  set(player, "agentAvatar", settings.agent_avatar_url);
  set(player, "agentPlaceholder", settings.agent_placeholder);
  set(player, "shortcuts", settings.agent_shortcuts);
  set(player, "infoText", settings.info_text);
  set(player, "agentVoice", settings.agent_voice_enabled);
  set(player, "variants", settings.variants);
  set(player, "embedMode", settings.embed_mode);
  set(player, "widgetEmbedMode", settings.widget_embed_mode);

  const accessTier = data.access_tier;
  const playerAgent = accessTier?.player_agent;
  set(player, "accessCtaText", accessTier?.cta_text);
  set(player, "accessCtaUrl", accessTier?.cta_url);
  set(player, "agentCtaText", playerAgent?.cta_text);
  set(player, "agentCtaUrl", playerAgent?.cta_url);
  set(player, "agentQuestionsLimit", playerAgent?.questions_limit);
  set(player, "agentVoiceSecondsLimit", playerAgent?.seconds_limit);

  // Key always present; the id only when the project's agent is enabled. A
  // response with the key but no id says the dashboard has the agent off.
  // That is kept apart from agentId, which an embed may override, because an
  // embed's own agentId cannot switch the agent back on (see hasAgent in
  // Player.svelte), and a later response may switch it on again.
  player.agentSwitchedOff = "conversational_agent" in data && !data.conversational_agent?.elevenlabs_agent_id;
  set(player, "agentId", data.conversational_agent?.elevenlabs_agent_id ?? undefined);
  set(player, "agentName", data.conversational_agent?.name);
  set(player, "agentSessionConfig", agentSessionConfig(data.conversational_agent));
};

const resetSomeProps = (player) => {
  set(player, "contentIndex", 0);
  set(player, "introsOutrosIndex", -1);
  set(player, "advertIndex", -1);
  set(player, "persistentIndex", -1);
  set(player, "duration", 0);
  set(player, "currentTime", 0);
  set(player, "playbackState", "stopped");
  set(player, "currentSegment", undefined);
  set(player, "hoveredSegment", undefined);
};

const appendContentProp = (player, data) => {
  set(player, "content", [
    ...(player.content ?? []), 
    ...mapContentProp(player, data)
  ]);
};

const setContentProp = (player, data) => {
  set(player, "content", mapContentProp(player, data));
};

const mapContentProp = (player, data) => {
  const contentArray = data?.content || [];
  const { mediaCustomUrl } = player;

  return contentArray.map((item) => ({
    id: item.id,
    continuousPlaybackContentId: data.continuous_playback_content_id,
    title: item.title,
    imageUrl: data.playlist?.image_url || data.settings?.image_url || item.image_url,
    sourceId: item.source_id,
    sourceUrl: item.source_url,
    adsEnabled: item.ads_enabled,
    duration: mediaDuration(item) / 1000,
    audio: item.audio.map((audio) => ({
      id: audio.id,
      url: localOrRemoteUrl(rewriteMediaUrl(audio.url, mediaCustomUrl), audio.base64_file, audio.content_type),
      contentType: audio.content_type,
      duration: audio.duration ? audio.duration / 1000 : 0,
    })),
    video: item.video.map((video) => ({
      id: video.id,
      url: localOrRemoteUrl(rewriteMediaUrl(video.url, mediaCustomUrl), video.base64_file, video.content_type),
      contentType: video.content_type,
      duration: video.duration ? video.duration / 1000 : 0,
      videoSize: video.video_size,
    })),
    summarization: {
      duration: mediaDuration(item.summarization) / 1000,
      audio: (item.summarization?.audio || []).map((audio) => ({
        id: audio.id,
        url: localOrRemoteUrl(rewriteMediaUrl(audio.url, mediaCustomUrl), audio.base64_file, audio.content_type),
        contentType: audio.content_type,
        duration: audio.duration ? audio.duration / 1000 : 0,
      })) ?? [],
      video: (item.summarization?.video || []).map((video) => ({
        id: video.id,
        url: localOrRemoteUrl(rewriteMediaUrl(video.url, mediaCustomUrl), video.base64_file, video.content_type),
        contentType: video.content_type,
        duration: video.duration ? video.duration / 1000 : 0,
        videoSize: video.video_size,
      })),
    },
    segments: item.segments.map((segment) => ({
      text: segment.text,
      marker: segment.marker,
      xpath: segment.xpath,
      md5: segment.md5,
      section: segment.section,
      contentType: segment.content_type,
      videoSettings: {
        playsInBackground: segment.video_settings?.plays_in_background,
      },
      startTime: typeof segment.start_time === "number" ? segment.start_time / 1000 : null,
      duration: typeof segment.duration === "number" ? segment.duration / 1000 : null,
      words: (segment.words || []).map((word) => ({
        text: word.text,
        startTime: typeof word.start_time === "number" ? word.start_time / 1000 : 0,
        duration: typeof word.duration === "number" ? word.duration / 1000 : 0,
      })),
    })),
  }));
};

const setAdvertsProp = (player, data) => {
  const advertsArray = data?.ads || [];
  const { mediaCustomUrl } = player;

  set(player, "adverts", advertsArray.map((item) => {
    const isVast = item.type === "vast";
    const palettes = palettesFromApi(item);
    const theme = normalizeThemePreference(item.theme);
    const resolvedTheme = resolveTheme(theme);
    const themeColors = resolvedTheme === "dark" ? palettes.darkTheme : palettes.lightTheme;
    const videoColors = palettes.videoTheme;

    return {
      id: item.id,
      type: item.type,
      placement: item.placement,
      vastUrl: isVast ? item.vast_url : null,
      clickThroughUrl: !isVast ? item.click_through_url : null,
      imageUrl: item.image_url,
      theme,
      lightTheme: palettes.lightTheme,
      darkTheme: palettes.darkTheme,
      videoTheme: palettes.videoTheme,
      textColor: themeColors.textColor,
      backgroundColor: themeColors.backgroundColor,
      iconColor: themeColors.iconColor,
      videoTextColor: videoColors.textColor,
      videoBackgroundColor: videoColors.backgroundColor,
      videoIconColor: videoColors.iconColor,
      audio: isVast ? [] : (item.audio || item.media).map((audio) => ({
        id: audio.id,
        url: localOrRemoteUrl(rewriteMediaUrl(audio.url, mediaCustomUrl), audio.base64_file, audio.content_type),
        contentType: audio.content_type,
        duration: audio.duration ? audio.duration / 1000 : 0,
      })),
      video: isVast ? [] : (item.video || []).map((video) => ({
        id: video.id,
        url: localOrRemoteUrl(rewriteMediaUrl(video.url, mediaCustomUrl), video.base64_file, video.content_type),
        contentType: video.content_type,
        duration: video.duration ? video.duration / 1000 : 0,
        videoSize: video.video_size,
      })),
    };
  }));
};

const agentSessionConfig = (agent) => {
  if (!agent) { return {}; }

  return {
    firstMessage: agent.first_message,
    model: agent.model,
    systemPrompt: agent.system_prompt,
    language: agent.language?.code,
    voiceId: agent.voice?.voice_id,
    voiceModelId: agent.voice?.model_id,
  };
};

const rewriteIntrosOutrosUrls = (introsOutros, mediaCustomUrl) => {
  if (!introsOutros || !mediaCustomUrl) { return introsOutros; }

  return introsOutros.map((item) => ({
    ...item,
    audio: (item.audio || []).map((audio) => ({ ...audio, url: rewriteMediaUrl(audio.url, mediaCustomUrl) })),
    video: (item.video || []).map((video) => ({ ...video, url: rewriteMediaUrl(video.url, mediaCustomUrl) })),
  }));
};

const set = (player, propName, value) => {
  // Record what the API asked for, even when an override stops it being
  // applied, so tooling can show both values and restore the API's one.
  if (player.apiProps) { player.apiProps[propName] = value; }

  // `video: true` historically aliases to playerStyle: "video", but in the
  // default style it is a boolean preference. When no playerStyle was supplied
  // explicitly, let the API disambiguate while retaining the legacy fallback
  // for every non-default API style.
  const videoPlayerStyleAlias = player.videoPlayerStyleAlias;
  const playerStyleWasOverridden = typeof player.initialProps?.playerStyle !== "undefined";
  if (propName === "playerStyle" && videoPlayerStyleAlias && !playerStyleWasOverridden) {
    player[propName] = value === "default" ? value : videoPlayerStyleAlias;
    return;
  }

  const overridden = typeof player.initialProps?.[propName] !== "undefined";
  if (!overridden) { player[propName] = value; }
};

const analyticsConsent = ({ analytics_enabled, analytics_uuid_enabled }) => {
  if (!analytics_enabled)      { return "none"; }
  if (!analytics_uuid_enabled) { return "without-local-storage"; }

  return "allowed";
};

const localOrRemoteUrl = (remoteUrl, base64, contentType) => {
  if (!base64) { return remoteUrl; }

  try {
    const absolutePath = remoteUrl.replace(/\.m3u8$/, "");
    const relativePath = absolutePath.split("/").pop();

    const originalM3u8 = atob(base64);
    const replacedM3u8 = originalM3u8.replaceAll(relativePath, absolutePath);

    const m3u8Blob = new Blob([replacedM3u8], { type: contentType });
    const localUrl = URL.createObjectURL(m3u8Blob);

    return localUrl;
  } catch (error) {
    console.warn(`BeyondWords.Player: ${error}`);
    return remoteUrl;
  }
};

export default setPropsFromApi;
export { identifiersArray, fetchData, appendContinuousPlaybackContentFromApi };
