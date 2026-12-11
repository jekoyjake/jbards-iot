import 'package:flutter/material.dart';

/// The website's colours: deep navy background, cyan accent.
const cPrimary = Color(0xFF22D3EE);
const cBg = Color(0xFF05070D);
const cSurface = Color(0xFF0D1220);
const cBorder = Color(0xFF1E293B);
const cMuted = Color(0xFF94A3B8);
const cOk = Color(0xFF34D399);
const cWarn = Color(0xFFFBBF24);
const cBad = Color(0xFFF87171);

Color hexColor(String? hex, [Color fallback = cPrimary]) {
  if (hex == null) return fallback;
  final h = hex.replaceFirst('#', '');
  final v = int.tryParse(h.length == 6 ? 'FF$h' : h, radix: 16);
  return v == null ? fallback : Color(v);
}

String colorHex(Color c) =>
    '#${(c.r * 255).round().toRadixString(16).padLeft(2, '0')}${(c.g * 255).round().toRadixString(16).padLeft(2, '0')}${(c.b * 255).round().toRadixString(16).padLeft(2, '0')}';

ThemeData appTheme(Brightness b) {
  final dark = b == Brightness.dark;
  final scheme = ColorScheme.fromSeed(seedColor: cPrimary, brightness: b).copyWith(
    primary: cPrimary,
    onPrimary: cBg,
    surface: dark ? cSurface : Colors.white,
  );
  return ThemeData(
    colorScheme: scheme,
    useMaterial3: true,
    scaffoldBackgroundColor: dark ? cBg : const Color(0xFFF4F7FB),
    cardTheme: CardThemeData(
      color: dark ? cSurface : Colors.white,
      elevation: 0,
      margin: EdgeInsets.zero,
      shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(16), side: BorderSide(color: dark ? cBorder : const Color(0xFFE2E8F0))),
    ),
    appBarTheme: AppBarTheme(backgroundColor: dark ? cBg : const Color(0xFFF4F7FB), elevation: 0, scrolledUnderElevation: 0),
    inputDecorationTheme: InputDecorationTheme(
      border: OutlineInputBorder(borderRadius: BorderRadius.circular(10)),
      isDense: true,
    ),
    navigationBarTheme: NavigationBarThemeData(backgroundColor: dark ? cSurface : Colors.white, indicatorColor: cPrimary.withValues(alpha: .2)),
  );
}
