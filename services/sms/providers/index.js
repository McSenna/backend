"use strict";

const { smsConfig } = require("../../../config/sms");
const { SmsProviderError } = require("./providerError");
const { createSemaphoreProvider } = require("./semaphore");

// Add a provider here: it needs send({ phone, message }) -> { providerMessageId, status }
// and fetchStatus(id) -> { status }, throwing SmsProviderError. Nothing else changes.
const FACTORIES = Object.freeze({ semaphore: createSemaphoreProvider });

/** The configured provider, or a not_configured error the worker records on the text. */
const resolveProvider = ({ fetchImpl } = {}) => {
  const config = smsConfig();
  const factory = FACTORIES[config.provider];
  if (!factory || !config.apiKey || !config.apiUrl) {
    throw new SmsProviderError("not_configured", `SMS provider "${config.provider}" is not configured`);
  }
  return factory({ ...config, ...(fetchImpl ? { fetchImpl } : {}) });
};

module.exports = { resolveProvider };
