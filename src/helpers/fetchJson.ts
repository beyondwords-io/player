import throwError from "../helpers/throwError";

const fetchJson = async (url, fetchOptions = {}) => {
  const response = await fetch(url, fetchOptions).catch(() => undefined);
  const json = await response?.json().catch(() => {});

  if (response?.status !== 200) {
    try {
      throwError(`Failed to fetch ${url}`, {
        ...fetchOptions,
        responseStatus: response?.status,
        responseJson: json,
      });
    } catch (error) {
      // Callers that treat "not found" differently from "unreachable" need
      // the status without parsing the message.
      error.status = response?.status;
      throw error;
    }
  }

  return json;
};

const postJson = (url, data) => (
  fetchJson(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(data, (_, v) => v === undefined ? null : v),
  })
);

export default fetchJson;
export { postJson };
