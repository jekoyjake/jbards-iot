import 'dart:async';

import 'package:flutter/foundation.dart';
import 'package:supabase_flutter/supabase_flutter.dart';

import 'models.dart';

SupabaseClient get sb => Supabase.instance.client;

/// Projects, devices and live values, kept up to date by Supabase Realtime (like the website's IotStore).
class Store extends ChangeNotifier {
  static final Store i = Store._();
  Store._();

  List<Project> projects = [];
  List<Device> devices = [];
  final Map<String, Map<int, String>> values = {}; // deviceId → pin → value
  bool loaded = false;
  String? error;
  RealtimeChannel? _ch;

  Project? project(String id) => projects.where((p) => p.id == id).firstOrNull;
  Device? device(String id) => devices.where((d) => d.id == id).firstOrNull;
  String? value(String deviceId, int? pin) => pin == null ? null : values[deviceId]?[pin];

  Future<void> load() async {
    try {
      final r = await Future.wait([
        sb.from('templates').select().order('created_at'),
        sb.from('devices').select().order('created_at'),
        sb.from('device_state').select('device_id,pin,value'),
      ]);
      projects = r[0].map((e) => Project.fromJson(e)).toList();
      devices = r[1].map((e) => Device.fromJson(e)).toList();
      // Devices other people shared with you (no secrets). Missing before the sharing update: ignored.
      try {
        final shared = await Future.wait([sb.rpc('jb_shared_templates'), sb.rpc('jb_shared_devices')]);
        for (final t in (shared[0] as List? ?? [])) {
          if (!projects.any((p) => p.id == t['id'])) projects.add(Project.fromJson((t as Map).cast<String, dynamic>()));
        }
        for (final d in (shared[1] as List? ?? [])) {
          if (!devices.any((x) => x.id == d['id'])) devices.add(Device.fromJson((d as Map).cast<String, dynamic>()));
        }
      } catch (_) {}
      values.clear();
      for (final s in r[2]) {
        (values[s['device_id'] as String] ??= {})[(s['pin'] as num).toInt()] = '${s['value'] ?? ''}';
      }
      error = null;
      loaded = true;
      _listen();
    } catch (e) {
      error = '$e';
    }
    notifyListeners();
  }

  void _listen() {
    if (_ch != null) return;
    _ch = sb
        .channel('jb-live-app')
        .onPostgresChanges(
            event: PostgresChangeEvent.all,
            schema: 'public',
            table: 'device_state',
            callback: (p) {
              final r = p.newRecord;
              if (r['device_id'] == null) return;
              (values[r['device_id'] as String] ??= {})[(r['pin'] as num).toInt()] = '${r['value'] ?? ''}';
              notifyListeners();
            })
        .onPostgresChanges(
            event: PostgresChangeEvent.all,
            schema: 'public',
            table: 'devices',
            callback: (p) {
              final r = p.newRecord;
              if (r['id'] == null) return;
              final d = Device.fromJson(r);
              final i = devices.indexWhere((x) => x.id == d.id);
              i >= 0 ? devices[i] = d : devices.add(d);
              notifyListeners();
            })
        .onPostgresChanges(
            event: PostgresChangeEvent.update,
            schema: 'public',
            table: 'templates',
            callback: (p) {
              final r = p.newRecord;
              final i = projects.indexWhere((x) => x.id == r['id']);
              if (i >= 0) {
                projects[i] = Project.fromJson({...projects[i].raw, ...r});
                notifyListeners();
              }
            })
        .subscribe();
  }

  /// Sends a value to the device (the same row the website writes).
  Future<void> write(String deviceId, int? pin, String value) async {
    if (pin == null || pin < 0) return;
    if (devices.any((d) => d.id == deviceId && d.viewOnly)) return;   // shared as viewer
    (values[deviceId] ??= {})[pin] = value;
    notifyListeners();
    await sb.from('device_state').upsert({
      'device_id': deviceId, 'pin': pin, 'value': value, 'source': 'app',
      'updated_at': DateTime.now().toUtc().toIso8601String(),
    });
  }

  /// Saves a project's dashboard widgets (every device of the project shows them).
  Future<void> saveWidgets(Project p, List<DashWidget> widgets) async {
    final row = await sb
        .from('templates')
        .update({'widgets': widgets.map((w) => w.raw).toList(), 'updated_at': DateTime.now().toUtc().toIso8601String()})
        .eq('id', p.id)
        .select()
        .single();
    final i = projects.indexWhere((x) => x.id == p.id);
    if (i >= 0) projects[i] = Project.fromJson(row);
    notifyListeners();
  }

  /// History for charts: the server's telemetry_series (about 240 points).
  Future<List<(DateTime, double)>> history(String deviceId, int pin, Duration range) async {
    final from = DateTime.now().subtract(range);
    final bucket = (range.inSeconds / 240).round().clamp(5, 1 << 30);
    final rows = await sb.rpc('telemetry_series', params: {
      'p_device': deviceId, 'p_pin': pin, 'p_from': from.toUtc().toIso8601String(), 'p_bucket_seconds': bucket,
    }) as List;
    return rows.map((r) => (DateTime.parse(r['t']).toLocal(), (r['v'] as num).toDouble())).toList();
  }

  Future<void> signOut() async {
    if (_ch != null) await sb.removeChannel(_ch!);
    _ch = null;
    projects = [];
    devices = [];
    values.clear();
    loaded = false;
    await sb.auth.signOut();
    notifyListeners();
  }
}
