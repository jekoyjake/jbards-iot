import { Automation, Device, Template } from '../models';

/** Seed data for demo mode: three realistic products and five devices. */
export function demoSeed(): { templates: Template[]; devices: Device[]; automations: Automation[]; state: Record<string, Record<number, string>> } {
  const now = new Date().toISOString();
  const greenhouse: Template = {
    id: 'tpl-greenhouse', name: 'Smart Greenhouse', description: 'Climate, irrigation and grow-light controller',
    hardware: 'ESP32', connection: 'WiFi', icon: 'leaf', color: '#34d399', appId: '', appKey: '', createdAt: now,
    datastreams: [
      { pin: 0, name: 'Temperature', dataType: 'double', min: -10, max: 60, unit: '°C', decimals: 1, color: '#f472b6' },
      { pin: 1, name: 'Humidity', dataType: 'double', min: 0, max: 100, unit: '%', decimals: 0, color: '#22d3ee' },
      { pin: 2, name: 'Soil moisture', dataType: 'double', min: 0, max: 100, unit: '%', decimals: 0, color: '#a3e635' },
      { pin: 3, name: 'Water pump', dataType: 'bool', min: 0, max: 1, writable: true, color: '#60a5fa' },
      { pin: 4, name: 'Grow light', dataType: 'int', min: 0, max: 255, writable: true, color: '#fbbf24' },
      { pin: 5, name: 'Fan mode', dataType: 'int', min: 0, max: 2, writable: true, color: '#8b5cf6' },
      { pin: 6, name: 'Console', dataType: 'string', writable: true },
      { pin: 7, name: 'Location', dataType: 'location' },
      { pin: 8, name: 'Light colour', dataType: 'color', writable: true, defaultValue: '#8b5cf6' },
    ],
    widgets: [
      { id: 'w1', type: 'gauge', title: 'Temperature', pin: 0, x: 0, y: 0, w: 3, h: 3, options: { warn: 32, crit: 40 } },
      { id: 'w2', type: 'gauge', title: 'Humidity', pin: 1, x: 3, y: 0, w: 3, h: 3 },
      { id: 'w3', type: 'value', title: 'Soil moisture', pin: 2, x: 6, y: 0, w: 3, h: 3 },
      { id: 'w4', type: 'switch', title: 'Water pump', pin: 3, x: 9, y: 0, w: 3, h: 3, options: { onLabel: 'PUMPING', offLabel: 'IDLE' } },
      { id: 'w5', type: 'chart', title: 'Climate history', pins: [0, 1, 2], x: 0, y: 3, w: 8, h: 4 },
      { id: 'w6', type: 'color', title: 'Light colour', pin: 8, x: 8, y: 3, w: 4, h: 4 },
      { id: 'w7', type: 'slider', title: 'Grow light', pin: 4, x: 0, y: 7, w: 6, h: 2 },
      { id: 'w8', type: 'segmented', title: 'Fan mode', pin: 5, x: 6, y: 7, w: 6, h: 2, options: { labels: ['Off', 'Eco', 'Turbo'] } },
      { id: 'w9', type: 'terminal', title: 'Device console', pin: 6, x: 0, y: 9, w: 6, h: 4 },
      { id: 'w10', type: 'map', title: 'Site', pin: 7, x: 6, y: 9, w: 6, h: 4 },
    ],
  };
  const energy: Template = {
    id: 'tpl-energy', name: 'Energy Monitor', description: 'Three-phase power meter with smart relay',
    hardware: 'ESP32-S3', connection: 'WiFi', icon: 'bolt', color: '#fbbf24', appId: '', appKey: '', createdAt: now,
    datastreams: [
      { pin: 0, name: 'Voltage', dataType: 'double', min: 180, max: 260, unit: 'V', decimals: 1, color: '#22d3ee' },
      { pin: 1, name: 'Current', dataType: 'double', min: 0, max: 30, unit: 'A', decimals: 2, color: '#f472b6' },
      { pin: 2, name: 'Power', dataType: 'double', min: 0, max: 7000, unit: 'W', decimals: 0, color: '#fbbf24' },
      { pin: 3, name: 'Main relay', dataType: 'bool', min: 0, max: 1, writable: true, color: '#34d399' },
      { pin: 4, name: 'Energy today', dataType: 'double', min: 0, max: 100, unit: 'kWh', decimals: 2, color: '#8b5cf6' },
      { pin: 5, name: 'Overload', dataType: 'bool', min: 0, max: 1, color: '#f87171' },
    ],
    widgets: [
      { id: 'e1', type: 'value', title: 'Power', pin: 2, x: 0, y: 0, w: 4, h: 3 },
      { id: 'e2', type: 'gauge', title: 'Voltage', pin: 0, x: 4, y: 0, w: 3, h: 3, options: { warn: 245, crit: 252 } },
      { id: 'e3', type: 'gauge', title: 'Current', pin: 1, x: 7, y: 0, w: 3, h: 3, options: { warn: 20, crit: 26 } },
      { id: 'e4', type: 'led', title: 'Overload', pin: 5, x: 10, y: 0, w: 2, h: 3 },
      { id: 'e5', type: 'chart', title: 'Load profile', pins: [2], x: 0, y: 3, w: 9, h: 4 },
      { id: 'e6', type: 'switch', title: 'Main relay', pin: 3, x: 9, y: 3, w: 3, h: 2 },
      { id: 'e7', type: 'value', title: 'Energy today', pin: 4, x: 9, y: 5, w: 3, h: 2 },
    ],
  };
  const air: Template = {
    id: 'tpl-air', name: 'Air Quality Node', description: 'PM2.5 / CO₂ / VOC indoor sensor',
    hardware: 'Raspberry Pi Pico W', connection: 'WiFi', icon: 'wind', color: '#22d3ee', appId: '', appKey: '', createdAt: now,
    datastreams: [
      { pin: 0, name: 'PM2.5', dataType: 'double', min: 0, max: 250, unit: 'µg/m³', decimals: 0, color: '#f472b6' },
      { pin: 1, name: 'CO₂', dataType: 'double', min: 400, max: 3000, unit: 'ppm', decimals: 0, color: '#22d3ee' },
      { pin: 2, name: 'VOC index', dataType: 'double', min: 0, max: 500, decimals: 0, color: '#8b5cf6' },
      { pin: 3, name: 'Air status', dataType: 'string' },
      { pin: 4, name: 'Purifier', dataType: 'bool', min: 0, max: 1, writable: true, color: '#34d399' },
    ],
    widgets: [
      { id: 'a1', type: 'gauge', title: 'PM2.5', pin: 0, x: 0, y: 0, w: 3, h: 3, options: { warn: 35, crit: 55 } },
      { id: 'a2', type: 'gauge', title: 'CO₂', pin: 1, x: 3, y: 0, w: 3, h: 3, options: { warn: 1000, crit: 1500 } },
      { id: 'a3', type: 'label', title: 'Air status', pin: 3, x: 6, y: 0, w: 3, h: 3 },
      { id: 'a4', type: 'button', title: 'Purifier boost', pin: 4, x: 9, y: 0, w: 3, h: 3 },
      { id: 'a5', type: 'chart', title: 'Air quality', pins: [0, 2], x: 0, y: 3, w: 12, h: 4 },
    ],
  };

  const dev = (id: string, templateId: string, name: string, tags: string[], lat: number, lng: number, status: 'online' | 'offline', fw: string): Device => ({
    id, templateId, name, tags, lat, lng, status, firmwareVersion: fw, ip: '192.168.1.' + (20 + Math.floor(Math.random() * 200)),
    authToken: crypto.randomUUID().replaceAll('-', ''), lastSeenAt: now, createdAt: now,
  });

  const devices = [
    dev('dev-gh-alpha', greenhouse.id, 'Greenhouse Alpha', ['farm', 'zone-a'], 14.5995, 120.9842, 'online', '2.4.1'),
    dev('dev-gh-beta', greenhouse.id, 'Greenhouse Beta', ['farm', 'zone-b'], 14.6091, 121.0223, 'online', '2.4.1'),
    dev('dev-energy-main', energy.id, 'Main Panel', ['building', 'critical'], 14.5547, 121.0244, 'online', '1.9.0'),
    dev('dev-air-lab', air.id, 'Lab Air Node', ['indoor'], 14.6507, 121.0494, 'online', '0.8.3'),
    dev('dev-air-garage', air.id, 'Garage Air Node', ['indoor'], 14.5176, 121.0509, 'offline', '0.8.2'),
  ];

  const state: Record<string, Record<number, string>> = {
    'dev-gh-alpha': { 0: '27.4', 1: '64', 2: '48', 3: '0', 4: '180', 5: '1', 7: '14.5995,120.9842', 8: '#8b5cf6' },
    'dev-gh-beta': { 0: '29.1', 1: '58', 2: '36', 3: '0', 4: '120', 5: '2', 7: '14.6091,121.0223', 8: '#22d3ee' },
    'dev-energy-main': { 0: '229.8', 1: '11.4', 2: '2620', 3: '1', 4: '18.4', 5: '0' },
    'dev-air-lab': { 0: '12', 1: '640', 2: '90', 3: 'Good', 4: '0' },
    'dev-air-garage': { 0: '41', 1: '980', 2: '160', 3: 'Moderate', 4: '0' },
  };

  const automations: Automation[] = [
    {
      id: 'auto-dry-soil', name: 'Irrigate when soil is dry', enabled: true, cooldownSec: 60, createdAt: now,
      trigger: { type: 'datastream', deviceId: 'dev-gh-alpha', pin: 2, op: '<', value: 30 },
      actions: [
        { type: 'set_pin', deviceId: 'dev-gh-alpha', pin: 3, value: '1' },
        { type: 'notify', level: 'info', message: 'Soil below 30% — pump started on Greenhouse Alpha' },
      ],
    },
    {
      id: 'auto-overheat', name: 'Greenhouse overheat alert', enabled: true, cooldownSec: 300, createdAt: now,
      trigger: { type: 'datastream', deviceId: 'dev-gh-beta', pin: 0, op: '>', value: 33 },
      actions: [
        { type: 'set_pin', deviceId: 'dev-gh-beta', pin: 5, value: '2' },
        { type: 'notify', level: 'critical', message: 'Greenhouse Beta above 33 °C — fan set to Turbo' },
      ],
    },
    {
      id: 'auto-lights-off', name: 'Lights off at night', enabled: false, cooldownSec: 60, createdAt: now,
      trigger: { type: 'schedule', time: '22:00', days: [0, 1, 2, 3, 4, 5, 6] },
      actions: [{ type: 'set_pin', deviceId: 'dev-gh-alpha', pin: 4, value: '0' }],
    },
  ];

  return { templates: [greenhouse, energy, air], devices, automations, state };
}
