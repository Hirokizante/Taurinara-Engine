import { useQuery } from "@tanstack/react-query";
import type { InstalledUpdateChannel } from "@marinara-engine/shared";
import { api, requestTimeoutSignal } from "../lib/api-client";
import { appUpdateKeys } from "../lib/query-keys";

export function useInstalledUpdateChannel() {
  return useQuery({
    queryKey: appUpdateKeys.channel,
    queryFn: ({ signal }) =>
      api.get<InstalledUpdateChannel>("/updates/channel", { signal: requestTimeoutSignal(10_000, signal) }),
    // Local metadata works offline. Let Settings offer Retry as soon as the deadline expires.
    networkMode: "always",
    retry: false,
    staleTime: 30_000,
  });
}
