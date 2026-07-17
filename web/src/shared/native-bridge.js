export const NATIVE_HOST_NAME = "com.stayfocused.bridge";

const nativeHostUnavailablePattern =
  /native messaging host (?:.* )?not found|access to the specified native messaging host is forbidden|failed to start native messaging host|native host has exited/i;

const defaultSendNativeMessage = (hostName, message) =>
  chrome.runtime.sendNativeMessage(hostName, message);

const assertSuccessfulResponse = (response) => {
  if (!response || response.ok !== true) {
    throw new Error(
      response?.error ?? "The native configuration bridge returned an invalid response.",
    );
  }
  return response;
};

const getConfigResponse = (response) => {
  assertSuccessfulResponse(response);
  if (
    !response.config ||
    typeof response.config !== "object" ||
    Array.isArray(response.config)
  ) {
    throw new Error(
      response?.error ??
        "The native configuration bridge returned an invalid response.",
    );
  }
  return response.config;
};

const getStatusResponse = (response) => {
  assertSuccessfulResponse(response);
  if (response.pausedUntil === null || response.pausedUntil === undefined) {
    return { pauseUntilMs: null };
  }
  if (!Number.isFinite(response.pausedUntil) || response.pausedUntil <= 0) {
    throw new Error("The native configuration bridge returned an invalid pause deadline.");
  }
  return { pauseUntilMs: response.pausedUntil * 1_000 };
};

export const isNativeHostUnavailableError = (error) =>
  nativeHostUnavailablePattern.test(error?.message ?? String(error));

export const createNativeBridge = ({
  hostName = NATIVE_HOST_NAME,
  sendNativeMessage = defaultSendNativeMessage,
} = {}) => {
  const request = async (message, parseResponse, unavailableResult) => {
    try {
      const response = await sendNativeMessage(hostName, message);
      return { available: true, ...parseResponse(response) };
    } catch (error) {
      if (isNativeHostUnavailableError(error)) {
        return { available: false, ...unavailableResult };
      }
      throw error;
    }
  };

  const requestConfig = (message) =>
    request(message, (response) => ({ config: getConfigResponse(response) }), {
      config: null,
    });

  const requestStatus = (message) =>
    request(message, getStatusResponse, { pauseUntilMs: null });

  return Object.freeze({
    clearPause: () => requestStatus({ type: "clearPause" }),
    getConfig: () => requestConfig({ type: "getConfig" }),
    getStatus: () => requestStatus({ type: "getStatus" }),
    initializeConfig: (config) =>
      requestConfig({ type: "initializeConfig", config }),
    patchConfig: (patch) => requestConfig({ type: "patchConfig", patch }),
    setConfig: (config) => requestConfig({ type: "setConfig", config }),
    setPause: (pauseUntilMs) =>
      requestStatus({ type: "setPause", pausedUntil: pauseUntilMs / 1_000 }),
  });
};

export const nativeBridge = createNativeBridge();
