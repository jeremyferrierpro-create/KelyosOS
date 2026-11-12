/**
 * Feature 057 — adaptateur PUR de la réponse `weather.openmeteo` (Open-Meteo).
 *
 * La passerelle rend une charge JSON assainie et bornée ; cette fonction ne touche
 * jamais le réseau. Elle traduit les codes météo WMO en libellés français et borne
 * chaque champ — une valeur absente ou aberrante devient `null`, jamais un NaN.
 */

export interface WeatherNow {
  temperatureC: number | null;
  apparentC: number | null;
  humidityPct: number | null;
  windKmh: number | null;
  /** Code WMO numérique renvoyé par le fournisseur. */
  code: number | null;
  /** Libellé français court dérivé du code WMO. */
  label: string;
}

/** Codes WMO weather_code → libellé FR (table publique du fournisseur). */
const WMO_LABELS: Record<number, string> = {
  0: "ciel dégagé",
  1: "plutôt dégagé",
  2: "partiellement nuageux",
  3: "couvert",
  45: "brouillard",
  48: "brouillard givrant",
  51: "bruine légère",
  53: "bruine modérée",
  55: "bruine forte",
  56: "bruine verglaçante légère",
  57: "bruine verglaçante forte",
  61: "pluie faible",
  63: "pluie modérée",
  65: "pluie forte",
  66: "pluie verglaçante faible",
  67: "pluie verglaçante forte",
  71: "neige faible",
  73: "neige modérée",
  75: "neige forte",
  77: "grains de neige",
  80: "averses faibles",
  81: "averses modérées",
  82: "averses fortes",
  85: "averses de neige faibles",
  86: "averses de neige fortes",
  95: "orage",
  96: "orage avec grêle",
  99: "orage violent avec grêle",
};

function num(v: unknown, min: number, max: number): number | null {
  const n = typeof v === "number" ? v : typeof v === "string" ? Number(v) : NaN;
  return Number.isFinite(n) && n >= min && n <= max ? n : null;
}

/** Charge brute Open-Meteo `/v1/forecast` → instant météo borné, ou null si illisible. */
export function fromOpenMeteo(data: unknown): WeatherNow | null {
  const d = (data ?? {}) as Record<string, unknown>;
  const current = (d.current ?? {}) as Record<string, unknown>;
  if (Object.keys(current).length === 0) return null;
  const code = num(current.weather_code, 0, 99);
  return {
    temperatureC: num(current.temperature_2m, -90, 60),
    apparentC: num(current.apparent_temperature, -100, 70),
    humidityPct: num(current.relative_humidity_2m, 0, 100),
    windKmh: num(current.wind_speed_10m, 0, 300),
    code,
    label: code !== null ? (WMO_LABELS[code] ?? `code ${code}`) : "inconnue",
  };
}
