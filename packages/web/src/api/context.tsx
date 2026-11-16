import { createContext, useContext, type ReactNode } from "react";
import { api as defaultApi, client as defaultClient } from "./index";
import type { ApiClient } from "./client";
import type { Endpoints } from "./endpoints";

/** Lets a screen get the server connection from its surroundings, so tests can supply a fake one. */
interface ApiContextValue {
  api: Endpoints;
  client: ApiClient;
}

const ApiContext = createContext<ApiContextValue>({ api: defaultApi, client: defaultClient });

export function ApiProvider({ api, client, children }: { api: Endpoints; client: ApiClient; children: ReactNode }) {
  return <ApiContext.Provider value={{ api, client }}>{children}</ApiContext.Provider>;
}

export function useApi(): ApiContextValue {
  return useContext(ApiContext);
}
