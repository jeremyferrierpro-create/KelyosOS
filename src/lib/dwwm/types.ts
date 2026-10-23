export type DwwmActivity = "AT1_FRONT" | "AT2_BACK" | "METHODOLOGY";

export interface DwwmCompetency {
  code: string; // Ex: AT1-C1, AT2-C3...
  activity: DwwmActivity;
  title: string;
  description: string;
  keywords: string[];
  referencePaths?: string[];
}

export interface DwwmScanResult {
  sourceDirectory: string;
  isAccessible: boolean;
  totalFilesFound: number;
  indexedCompetencies: DwwmCompetency[];
  scannedAt: string;
}
