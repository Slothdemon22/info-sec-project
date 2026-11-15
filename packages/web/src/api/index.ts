import { ApiClient } from "./client";
import { createEndpoints } from "./endpoints";

export * from "./client";
export * from "./endpoints";
export * from "./types";

/** The shared client and endpoints used by the running app. Tests build their own with a fake fetch. */
export const client = new ApiClient();
export const api = createEndpoints(client);
