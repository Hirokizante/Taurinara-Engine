import { useQuery } from "@tanstack/react-query";
import type { InstalledUpdateChannel } from "@marinara-engine/shared";
import { api, requestTimeoutSignal } from "../lib/api-client";

const updateChannelKey = ["update-channel"] as const;

export function useInstalledUpdateChannel() {
  return useQuery({
    queryKey: updateChannelKey,
    queryFn: ({ signal }) =>
      api.get<InstalledUpdateChannel>("/updates/channel", { signal: requestTimeoutSignal(10_000, signal) }),
    // Local metadata works offline. Let Settings offer Retry as soon as the deadline expires.
    networkMode: "always",
    retry: false,
    staleTime: 30_000,
  });
}
