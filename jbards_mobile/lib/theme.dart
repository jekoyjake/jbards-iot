import 'package:flutter/material.dart';

/// The website's colours: deep navy background, cyan accent.
const cPrimary = Color(0xFFFF5B1F);
const cBg = Color(0xFF121211);
const cSurface = Color(0xFF1C1C1A);
const cBorder = Color(0xFF2E2E2B);
const cMuted = Color(0xFFA8A59C);
const cOk = Color(0xFF2FB36F);
const cWarn = Color(0xFFF0B429);
const cBad = Color(0xFFE5484D);

Color hexColor(String? hex, [Color fallback = cPrimary]) {
  if (hex == null) return fallback;
  final h = hex.replaceFirst('#', '');
  final v = int.tryParse(h.length == 6 ? 'FF$h' : h, radix: 16);
  return v == null ? fallback : Color(v);
}

String colorHex(Color c) =>
    '#${(c.r * 255).round().toRadixString(16).padLeft(2, '0')}${(c.g * 255).round().toRadixString(16).padLeft(2, '0')}${(c.b * 255).round().toRadixString(16).padLeft(2, '0')}';

/// Radius scale: tags 4 · buttons & inputs 8 · cards 12 · dialogs 16.
const double rSm = 4, rMd = 8, rLg = 12, rXl = 16;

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
    scaffoldBackgroundColor: dark ? cBg : const Color(0xFFF6F4EF),
    cardTheme: CardThemeData(
      color: dark ? cSurface : Colors.white,
      elevation: 0,
      margin: EdgeInsets.zero,
      shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(rLg), side: BorderSide(color: dark ? cBorder : const Color(0xFFE5E1D8))),
    ),
    appBarTheme: AppBarTheme(backgroundColor: dark ? cBg : const Color(0xFFF6F4EF), elevation: 0, scrolledUnderElevation: 0),
    inputDecorationTheme: InputDecorationTheme(
      border: OutlineInputBorder(borderRadius: BorderRadius.circular(rMd)),
      isDense: true,
    ),
    filledButtonTheme: FilledButtonThemeData(style: FilledButton.styleFrom(shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(rMd)))),
    outlinedButtonTheme: OutlinedButtonThemeData(style: OutlinedButton.styleFrom(shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(rMd)))),
    textButtonTheme: TextButtonThemeData(style: TextButton.styleFrom(shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(rMd)))),
    elevatedButtonTheme: ElevatedButtonThemeData(style: ElevatedButton.styleFrom(shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(rMd)))),
    dialogTheme: DialogThemeData(shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(rXl))),
    chipTheme: ChipThemeData(shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(rSm))),
    navigationBarTheme: NavigationBarThemeData(backgroundColor: dark ? cSurface : Colors.white, indicatorColor: cPrimary.withValues(alpha: .2)),
  );
}
