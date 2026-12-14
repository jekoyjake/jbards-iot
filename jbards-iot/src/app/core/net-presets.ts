// Web API presets and JSON path helpers. Copied from supabase/functions/_shared/net.ts
// (the server builds the real request; the app uses this for labels, suggestions and Demo mode).
// Keep both files in step.

export interface MapRow { path: string; v: number; scale?: number }

export interface Preset {
  id: string;
  label: string;
  /** Builds the URL from the module's settings (lat / lon / base / to / ...). */
  url: (o: Record<string, unknown>) => string;
  /** Suggested fields to map, shown in the app. */
  fields: { path: string; label: string; unit?: string }[];
}

const num = (v: unknown, def: number) => {
  const n = Number(v);
  return Number.isFinite(n) ? n : def;
};
const lat = (o: Record<string, unknown>) => Math.max(-90, Math.min(90, num(o['lat'], 14.5995))).toFixed(4);
const lon = (o: Record<string, unknown>) => Math.max(-180, Math.min(180, num(o['lon'], 120.9842))).toFixed(4);
const code = (v: unknown, def: string) => (typeof v === 'string' && /^[A-Za-z]{3}$/.test(v) ? v.toUpperCase() : def);

export const PRESETS: Preset[] = [
  {
    id: 'weather', label: 'Weather now',
    url: (o) => `https://api.open-meteo.com/v1/forecast?latitude=${lat(o)}&longitude=${lon(o)}&current=temperature_2m,relative_humidity_2m,rain,wind_speed_10m,is_day,weather_code&timezone=auto`,
    fields: [
      { path: 'current.temperature_2m', label: 'Outside temperature', unit: '°C' },
      { path: 'current.relative_humidity_2m', label: 'Outside humidity', unit: '%' },
      { path: 'current.rain', label: 'Rain', unit: 'mm' },
      { path: 'current.wind_speed_10m', label: 'Wind', unit: 'km/h' },
      { path: 'current.is_day', label: 'Daytime (1/0)' },
    ],
  },
  {
    id: 'forecast', label: 'Rain forecast (today and tomorrow)',
    url: (o) => `https://api.open-meteo.com/v1/forecast?latitude=${lat(o)}&longitude=${lon(o)}&daily=precipitation_probability_max,precipitation_sum,temperature_2m_max,temperature_2m_min&forecast_days=2&timezone=auto`,
    fields: [
      { path: 'daily.precipitation_probability_max[0]', label: 'Rain chance today', unit: '%' },
      { path: 'daily.precipitation_probability_max[1]', label: 'Rain chance tomorrow', unit: '%' },
      { path: 'daily.temperature_2m_max[0]', label: 'High today', unit: '°C' },
      { path: 'daily.temperature_2m_min[0]', label: 'Low today', unit: '°C' },
    ],
  },
  {
    id: 'sun', label: 'Sunrise and sunset',
    url: (o) => `https://api.open-meteo.com/v1/forecast?latitude=${lat(o)}&longitude=${lon(o)}&daily=sunrise,sunset&forecast_days=1&timezone=auto`,
    fields: [
      { path: 'daily.sunrise[0]', label: 'Sunrise' },
      { path: 'daily.sunset[0]', label: 'Sunset' },
    ],
  },
  {
    id: 'rate', label: 'Exchange rate',
    url: (o) => `https://open.er-api.com/v6/latest/${code(o['base'], 'USD')}`,
    fields: [
      { path: 'rates.PHP', label: 'USD → PHP' },
      { path: 'rates.EUR', label: 'USD → EUR' },
    ],
  },
  {
    id: 'quake', label: 'Earthquakes near me (24 h)',
    url: (o) => `https://earthquake.usgs.gov/fdsnws/event/1/query?format=geojson&latitude=${lat(o)}&longitude=${lon(o)}&maxradiuskm=${Math.max(10, Math.min(1000, num(o['km'], 300)))}&minmagnitude=3&orderby=time&limit=20&starttime=${new Date(Date.now() - 86400e3).toISOString().slice(0, 19)}`,
    fields: [
      { path: 'features.length', label: 'Earthquakes (24 h)' },
      { path: 'features[0].properties.mag', label: 'Latest magnitude' },
      { path: 'features[0].properties.place', label: 'Latest place' },
    ],
  },
  {
    id: 'prayer', label: 'Prayer times',
    url: (o) => `https://api.aladhan.com/v1/timings?latitude=${lat(o)}&longitude=${lon(o)}&method=${Math.round(num(o['method'], 3))}`,
    fields: [
      { path: 'data.timings.Fajr', label: 'Fajr' },
      { path: 'data.timings.Dhuhr', label: 'Dhuhr' },
      { path: 'data.timings.Asr', label: 'Asr' },
      { path: 'data.timings.Maghrib', label: 'Maghrib' },
      { path: 'data.timings.Isha', label: 'Isha' },
    ],
  },
];

/** "current.temp", "hourly.rain[0]", "items[-1].name", "features.length". */
export function getPath(obj: unknown, path: string): unknown {
  const parts = String(path ?? '').trim().replace(/\[(-?\d+)\]/g, '.$1').split('.').filter((p) => p !== '');
  let cur: unknown = obj;
  for (const p of parts) {
    if (cur === null || cur === undefined) return undefined;
    if (Array.isArray(cur)) {
      if (p === 'length') { cur = cur.length; continue; }
      const i = Number(p);
      if (!Number.isInteger(i)) return undefined;
      cur = cur[i < 0 ? cur.length + i : i];
    } else if (typeof cur === 'object') {
      cur = (cur as Record<string, unknown>)[p];
    } else if (typeof cur === 'string' && p === 'length') {
      cur = cur.length;
    } else return undefined;
  }
  return cur;
}

/** A JSON value as datastream text; undefined = leave the datastream as it is. */
export function toValue(v: unknown, scale?: number): string | undefined {
  if (v === undefined || v === null) return undefined;
  if (typeof v === 'boolean') return v ? '1' : '0';
  const s = scale !== undefined && scale !== null && Number.isFinite(Number(scale)) && Number(scale) !== 0 && Number(scale) !== 1 ? Number(scale) : null;
  if (typeof v === 'number') return Number.isFinite(v) ? String(+((s ? v * s : v).toFixed(6))) : undefined;
  if (typeof v === 'string') {
    if (s && v.trim() !== '' && Number.isFinite(Number(v))) return String(+((Number(v) * s).toFixed(6)));
    return v.slice(0, 1024);
  }
  return JSON.stringify(v).slice(0, 1024);
}

/** Datastream values for a reply ({ V5: "31.2" }) and the paths that were missing. */
export function mapValues(json: unknown, rows: MapRow[] = []): { values: Record<string, string>; missing: string[] } {
  const values: Record<string, string> = {}, missing: string[] = [];
  for (const r of rows) {
    if (!Number.isInteger(r.v) || r.v < 0 || r.v > 255) continue;
    const val = toValue(getPath(json, r.path), r.scale);
    if (val === undefined) missing.push(r.path); else values['V' + r.v] = val;
  }
  return { values, missing };
}

