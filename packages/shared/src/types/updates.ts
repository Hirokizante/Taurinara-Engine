export interface TaurinaraBuild {
  installType: "taurinara";
  currentBuild: string;
  builtAt: string | null;
  channel: null;
  channels: [];
  updateAvailable: false;
  applyAvailable: false;
}

export type InstalledUpdateChannel = { channel: "stable" | "staging" } | TaurinaraBuild;
