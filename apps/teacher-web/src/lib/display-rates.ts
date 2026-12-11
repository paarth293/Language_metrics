import { createDisplayRateService, displayRateConfigFromEnv } from "@repo/pricing";
import { getRedisClient } from "./redis-client";

/** Exchange rates for showing prices, shared across instances through Redis when it is up. */
export const displayRates = createDisplayRateService({
  config: displayRateConfigFromEnv(process.env),
  cache: {
    get: async (key) => (await getRedisClient()?.get(key)) ?? null,
    set: async (key, value, ttlSeconds) => {
      await getRedisClient()?.set(key, value, "EX", ttlSeconds);
    },
  },
});
