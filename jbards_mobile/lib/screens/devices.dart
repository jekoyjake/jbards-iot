import 'package:flutter/material.dart';

import '../models.dart';
import '../store.dart';
import '../theme.dart';
import 'dashboard.dart';

class DevicesScreen extends StatelessWidget {
  const DevicesScreen({super.key});
  @override
  Widget build(BuildContext context) {
    return ListenableBuilder(
      listenable: Store.i,
      builder: (context, _) {
        final s = Store.i;
        final online = s.devices.where((d) => d.online).length;
        return Scaffold(
          appBar: AppBar(
            title: const Text('Devices', style: TextStyle(fontWeight: FontWeight.w800)),
            actions: [
              if (s.loaded)
                Padding(
                  padding: const EdgeInsets.only(right: 16),
                  child: Text('$online / ${s.devices.length} online', style: const TextStyle(color: cMuted, fontSize: 13)),
                ),
            ],
          ),
          body: RefreshIndicator(
            onRefresh: s.load,
            child: !s.loaded
                ? ListView(children: [
                    const SizedBox(height: 160),
                    Center(child: s.error != null ? _Msg('Could not load your devices.\n${s.error}') : const CircularProgressIndicator()),
                  ])
                : s.devices.isEmpty
                    ? ListView(children: const [SizedBox(height: 160), _Msg('No devices yet.\nAdd one on jbards-iot.web.app → Devices.')])
                    : ListView.separated(
                        padding: const EdgeInsets.all(16),
                        itemCount: s.devices.length,
                        separatorBuilder: (_, _) => const SizedBox(height: 10),
                        itemBuilder: (_, i) => _DeviceTile(s.devices[i], s.project(s.devices[i].templateId)),
                      ),
          ),
        );
      },
    );
  }
}

class _Msg extends StatelessWidget {
  final String text;
  const _Msg(this.text);
  @override
  Widget build(BuildContext context) => Padding(
        padding: const EdgeInsets.all(24),
        child: Text(text, textAlign: TextAlign.center, style: const TextStyle(color: cMuted, height: 1.5)),
      );
}

class _DeviceTile extends StatelessWidget {
  final Device d;
  final Project? p;
  const _DeviceTile(this.d, this.p);
  @override
  Widget build(BuildContext context) {
    final c = hexColor(p?.color);
    return Card(
      clipBehavior: Clip.antiAlias,
      child: InkWell(
        onTap: () => Navigator.push(context, MaterialPageRoute(builder: (_) => DashboardScreen(deviceId: d.id))),
        child: Padding(
          padding: const EdgeInsets.all(14),
          child: Row(children: [
            Container(
              width: 44, height: 44,
              decoration: BoxDecoration(color: c.withValues(alpha: .15), borderRadius: BorderRadius.circular(rLg)),
              child: Icon(Icons.memory, color: c),
            ),
            const SizedBox(width: 14),
            Expanded(
              child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                Text(d.name, style: const TextStyle(fontWeight: FontWeight.w700, fontSize: 16)),
                const SizedBox(height: 2),
                Text(d.sharedRole != null ? 'Shared by ${d.sharedBy ?? 'someone'} · ${d.sharedRole}' : '${p?.name ?? '—'} · ${p?.hardware ?? ''}',
                    style: const TextStyle(color: cMuted, fontSize: 13), overflow: TextOverflow.ellipsis),
              ]),
            ),
            StatusBadge(online: d.online),
            const Icon(Icons.chevron_right, color: cMuted),
          ]),
        ),
      ),
    );
  }
}

class StatusBadge extends StatelessWidget {
  final bool online;
  const StatusBadge({super.key, required this.online});
  @override
  Widget build(BuildContext context) {
    final c = online ? cOk : cMuted;
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 3),
      decoration: BoxDecoration(color: c.withValues(alpha: .14), borderRadius: BorderRadius.circular(rSm)),
      child: Row(mainAxisSize: MainAxisSize.min, children: [
        Container(width: 7, height: 7, decoration: BoxDecoration(color: c, shape: BoxShape.circle)),
        const SizedBox(width: 5),
        Text(online ? 'online' : 'offline', style: TextStyle(color: c, fontSize: 12, fontWeight: FontWeight.w700)),
      ]),
    );
  }
}
