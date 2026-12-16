import 'package:flutter/material.dart';

import '../models.dart';
import '../store.dart';
import '../theme.dart';
import '../widgets/dash_widgets.dart';
import 'devices.dart';

/// A device's dashboard: its project's widgets, live. Edit mode changes the project's dashboard.
class DashboardScreen extends StatefulWidget {
  final String deviceId;
  const DashboardScreen({super.key, required this.deviceId});
  @override
  State<DashboardScreen> createState() => _DashboardScreenState();
}

class _DashboardScreenState extends State<DashboardScreen> {
  List<DashWidget>? _draft; // non-null while editing
  bool _saving = false;

  static List<DashWidget> _ordered(List<DashWidget> ws) =>
      [...ws]..sort((a, b) => a.y != b.y ? a.y.compareTo(b.y) : a.x.compareTo(b.x));

  /// Phone layout: 2 columns; a widget wider than 4 of the 12 web columns takes the full row.
  static int span(DashWidget w) => w.w > 4 ? 2 : 1;

  void _startEdit(Project p) => setState(() => _draft = _ordered(p.widgets).map((w) => DashWidget(Map.of(w.raw))).toList());

  Future<void> _save(Project p) async {
    final ws = _draft!;
    // Pack in order on the 12-column grid, so the website shows the same order.
    var x = 0, y = 0, rowH = 0;
    for (final w in ws) {
      if (x + w.w > 12) { x = 0; y += rowH; rowH = 0; }
      w.raw['x'] = x;
      w.raw['y'] = y;
      x += w.w;
      if (w.h > rowH) rowH = w.h;
    }
    setState(() => _saving = true);
    try {
      await Store.i.saveWidgets(p, ws);
      if (mounted) setState(() => _draft = null);
      _toast('Dashboard saved for every device of ${p.name}');
    } catch (e) {
      _toast('Could not save: $e');
    } finally {
      if (mounted) setState(() => _saving = false);
    }
  }

  void _toast(String m) { if (mounted) ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(m))); }

  @override
  Widget build(BuildContext context) {
    return ListenableBuilder(
      listenable: Store.i,
      builder: (context, _) {
        final d = Store.i.device(widget.deviceId);
        final p = d == null ? null : Store.i.project(d.templateId);
        if (d == null || p == null) return Scaffold(appBar: AppBar(), body: const Center(child: Text('Device not found')));
        final editing = _draft != null;
        return PopScope(
          canPop: !editing,
          onPopInvokedWithResult: (popped, _) { if (!popped) setState(() => _draft = null); },
          child: Scaffold(
            appBar: AppBar(
              title: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                Text(d.name, style: const TextStyle(fontWeight: FontWeight.w800)),
                Text(editing ? 'Editing ${p.name}' : p.name, style: const TextStyle(fontSize: 12, color: cMuted)),
              ]),
              actions: editing
                  ? [
                      TextButton(onPressed: _saving ? null : () => setState(() => _draft = null), child: const Text('Cancel')),
                      Padding(
                        padding: const EdgeInsets.only(right: 8),
                        child: FilledButton(onPressed: _saving ? null : () => _save(p), child: Text(_saving ? 'Saving…' : 'Save')),
                      ),
                    ]
                  : [
                      Padding(padding: const EdgeInsets.only(right: 4), child: StatusBadge(online: d.online)),
                      if (d.sharedRole == null) IconButton(tooltip: 'Edit dashboard', icon: const Icon(Icons.edit_outlined), onPressed: () => _startEdit(p)),
                      if (d.viewOnly) const Padding(padding: EdgeInsets.only(right: 12), child: Icon(Icons.visibility_outlined, color: cMuted)),
                    ],
            ),
            floatingActionButton: editing
                ? FloatingActionButton.extended(onPressed: () => _addWidget(p), icon: const Icon(Icons.add), label: const Text('Add widget'))
                : null,
            body: editing ? _editor(p) : _live(d, p),
          ),
        );
      },
    );
  }

  /* ---------------- live dashboard ---------------- */
  Widget _live(Device d, Project p) {
    final ws = _ordered(p.widgets);
    return RefreshIndicator(
      onRefresh: Store.i.load,
      child: ListView(padding: const EdgeInsets.all(12), children: [
        if (!d.online)
          Container(
            margin: const EdgeInsets.only(bottom: 12),
            padding: const EdgeInsets.all(12),
            decoration: BoxDecoration(color: cWarn.withValues(alpha: .12), borderRadius: BorderRadius.circular(rLg)),
            child: const Row(children: [
              Icon(Icons.wifi_off, size: 18, color: cWarn),
              SizedBox(width: 8),
              Expanded(child: Text('Device is offline. Controls are delivered when it reconnects.')),
            ]),
          ),
        if (ws.isEmpty)
          Padding(
            padding: const EdgeInsets.only(top: 120),
            child: Column(children: [
              const Text('No widgets yet', style: TextStyle(color: cMuted)),
              const SizedBox(height: 12),
              FilledButton.icon(onPressed: () => _startEdit(p), icon: const Icon(Icons.add), label: const Text('Add widgets')),
            ]),
          ),
        LayoutBuilder(builder: (context, c) {
          final cols = c.maxWidth > 700 ? 4 : 2;
          final unit = (c.maxWidth - (cols - 1) * 10) / cols;
          return Wrap(
            spacing: 10,
            runSpacing: 10,
            children: [
              for (final w in ws)
                SizedBox(
                  width: cols == 4 ? (w.w / 3).ceil().clamp(1, 4) * unit + ((w.w / 3).ceil().clamp(1, 4) - 1) * 10 : (span(w) == 2 ? c.maxWidth : unit),
                  height: heightFor(w),
                  child: DashCard(widget: w, device: d, project: p),
                ),
            ],
          );
        }),
        const SizedBox(height: 24),
      ]),
    );
  }

  /* ---------------- edit mode ---------------- */
  Widget _editor(Project p) {
    final ws = _draft!;
    return ReorderableListView.builder(
      padding: const EdgeInsets.fromLTRB(12, 12, 12, 96),
      itemCount: ws.length,
      onReorderItem: (a, b) => setState(() => ws.insert(b, ws.removeAt(a))),
      header: const Padding(
        padding: EdgeInsets.only(bottom: 8),
        child: Text('Hold and drag to reorder. Changes apply to every device of this project.', style: TextStyle(color: cMuted, fontSize: 13)),
      ),
      itemBuilder: (context, i) {
        final w = ws[i];
        final ds = p.ds(w.pin);
        final type = widgetCatalog[w.type]?.$1 ?? w.type;
        return Card(
          key: ValueKey(w.id),
          margin: const EdgeInsets.only(bottom: 8),
          child: ListTile(
            leading: Icon(iconFor(w.type), color: hexColor(ds?.color)),
            title: Text(w.title.isEmpty ? type : w.title, style: const TextStyle(fontWeight: FontWeight.w700)),
            subtitle: Text('$type · ${ds != null ? 'V${ds.pin} ${ds.name}' : w.pins.isNotEmpty ? w.pins.map((x) => 'V$x').join(', ') : 'no datastream'} · ${w.w > 4 ? 'full width' : 'half width'}'),
            onTap: () => _editWidget(p, w),
            trailing: Row(mainAxisSize: MainAxisSize.min, children: [
              IconButton(
                tooltip: w.w > 4 ? 'Make half width' : 'Make full width',
                icon: Icon(w.w > 4 ? Icons.close_fullscreen : Icons.open_in_full, size: 20),
                onPressed: () => setState(() => w.w = w.w > 4 ? 3 : 6),
              ),
              IconButton(
                tooltip: 'Remove',
                icon: const Icon(Icons.delete_outline, size: 20, color: cBad),
                onPressed: () => setState(() => ws.remove(w)),
              ),
              ReorderableDragStartListener(index: i, child: const Icon(Icons.drag_handle, color: cMuted)),
            ]),
          ),
        );
      },
    );
  }

  Future<void> _addWidget(Project p) async {
    final type = await showModalBottomSheet<String>(
      context: context,
      showDragHandle: true,
      builder: (context) => SafeArea(
        child: GridView.count(
          crossAxisCount: 3,
          shrinkWrap: true,
          padding: const EdgeInsets.all(12),
          children: [
            for (final e in widgetCatalog.entries)
              InkWell(
                borderRadius: BorderRadius.circular(rLg),
                onTap: () => Navigator.pop(context, e.key),
                child: Column(mainAxisAlignment: MainAxisAlignment.center, children: [
                  Icon(iconFor(e.key), size: 28, color: cPrimary),
                  const SizedBox(height: 6),
                  Text(e.value.$1, textAlign: TextAlign.center, style: const TextStyle(fontSize: 12)),
                ]),
              ),
          ],
        ),
      ),
    );
    if (type == null) return;
    final (label, w, h) = widgetCatalog[type]!;
    final nw = DashWidget({
      'id': 'w${DateTime.now().microsecondsSinceEpoch.toRadixString(36)}',
      'type': type, 'title': label, 'x': 0, 'y': 0, 'w': w, 'h': h,
    });
    if (type == 'chart' || type == 'joystick' || type == 'camera') {
      nw.pins = [];
    }
    final ok = await _editWidget(p, nw, isNew: true);
    if (ok == true) setState(() => _draft!.add(nw));
  }

  /// Title, datastream(s) and options of one widget.
  Future<bool?> _editWidget(Project p, DashWidget w, {bool isNew = false}) {
    final title = TextEditingController(text: w.title);
    final labels = TextEditingController(text: ((w.opt('labels') as List?) ?? ['Off', 'Auto', 'On']).join(', '));
    final multi = w.type == 'chart';
    final pair = w.type == 'joystick' || w.type == 'camera';
    final pairNames = w.type == 'joystick' ? ['X (left / right)', 'Y (forward / back)'] : ['Take photo', 'Live view'];
    int? pin = w.pin;
    final pins = [...w.pins];
    while (pair && pins.length < 2) { pins.add(-1); }
    return showModalBottomSheet<bool>(
      context: context,
      isScrollControlled: true,
      showDragHandle: true,
      builder: (context) => StatefulBuilder(builder: (context, set) {
        DropdownButtonFormField<int> pick(String label, int? value, void Function(int?) on) => DropdownButtonFormField<int>(
              initialValue: p.ds(value) == null ? null : value,
              decoration: InputDecoration(labelText: label),
              items: [for (final d in p.datastreams) DropdownMenuItem(value: d.pin, child: Text('V${d.pin} · ${d.name}'))],
              onChanged: on,
            );
        return Padding(
          padding: EdgeInsets.fromLTRB(16, 0, 16, 16 + MediaQuery.of(context).viewInsets.bottom),
          child: SingleChildScrollView(
            child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
              Text(isNew ? 'New ${widgetCatalog[w.type]?.$1 ?? w.type}' : 'Edit widget', style: Theme.of(context).textTheme.titleLarge),
              const SizedBox(height: 16),
              TextField(controller: title, decoration: const InputDecoration(labelText: 'Title')),
              const SizedBox(height: 12),
              if (p.datastreams.isEmpty)
                const Text('This project has no datastreams yet. Add them on the website first.', style: TextStyle(color: cWarn))
              else if (multi) ...[
                const Text('Datastreams to plot', style: TextStyle(color: cMuted)),
                for (final d in p.datastreams)
                  CheckboxListTile(
                    dense: true,
                    contentPadding: EdgeInsets.zero,
                    value: pins.contains(d.pin),
                    title: Text('V${d.pin} · ${d.name}'),
                    onChanged: (v) => set(() => v == true ? pins.add(d.pin) : pins.remove(d.pin)),
                  ),
              ] else if (pair) ...[
                pick(pairNames[0], pins[0], (v) => set(() => pins[0] = v ?? -1)),
                const SizedBox(height: 12),
                pick(pairNames[1], pins[1], (v) => set(() => pins[1] = v ?? -1)),
              ] else if (w.type != 'map')
                pick('Datastream', pin, (v) => set(() => pin = v)),
              if (w.type == 'segmented') ...[
                const SizedBox(height: 12),
                TextField(controller: labels, decoration: const InputDecoration(labelText: 'Choices (comma separated)', helperText: 'Sends 0, 1, 2… in this order')),
              ],
              const SizedBox(height: 20),
              FilledButton(
                onPressed: () {
                  w.title = title.text.trim();
                  if (multi || pair) {
                    w.pins = pins;
                  } else {
                    w.pin = pin;
                  }
                  if (w.type == 'segmented') {
                    w.raw['options'] = {...w.options, 'labels': labels.text.split(',').map((s) => s.trim()).where((s) => s.isNotEmpty).toList()};
                  }
                  Navigator.pop(context, true);
                  setState(() {});
                },
                child: Text(isNew ? 'Add' : 'Done'),
              ),
            ]),
          ),
        );
      }),
    );
  }
}
