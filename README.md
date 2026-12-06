# E-EKDNavPro (English & Enhanced)

**E-EKDNavPro** is an English-localized and feature-enhanced edition of **EKDNavPro** for Android cycling navigation and **EKD01** Bluetooth display integration—built and used to record, navigate, and time my mountain bike rides.

## 🙏 Credits & Acknowledgments
A huge thank-you to **[@txikiton1-ctrl](https://github.com)** for creating the original **[EKDNavPro](https://github.com)** project! All of the core architecture, map rendering, BRouter integration, and EKD01 Bluetooth Low Energy (BLE) navigation protocol come from their great work.

## ✨ What's New in E-EKDNavPro
* **Full English Experience & US Imperial Units:** Every screen, turn-by-turn prompt, voice instruction, elevation profile, distance (`mi` / `ft`), and speedometer readout (`mph`) has been translated into English and converted to US Imperial units.
* **Mainland USA Geocoding & Trail-Ready Routing:** Address searches are optimized for the United States, and routing combines multi-profile BRouter fallbacks with automatic **Valhalla (`bicycle` / `auto`)** routing—ensuring trailheads, fire roads, and mountain bike trails across the mainland US calculate smoothly without dead-end errors.
* **Mountain Bike Ride Recording & Turn-by-Turn Replay:** Tap **Start Ride** (which glows green while actively recording) to capture live GPS tracks with a directional heading arrow and blue trail fill, or load external `.gpx` routes that automatically save into your **Saved Rides** library for one-tap replay.
* **Smart Auto-Pause & Moving Time:** Automatically pauses the ride clock when you stop on the trail (below `1.5 mph`) to hydrate or let wildlife pass, and resumes counting true **Moving Time** as soon as you roll again.
* **Live Personal Best (`PR`) Pace Comparison:** When replaying a saved route, the planned trail displays in red and fills in blue as you ride it, while a live timer shows in real time whether you are ahead of or behind your best moving time on that trail.
* **Reliability Improvements:** Resolved navigation start/stop crashes, tightened GPX file picker filtering, and improved error handling during route recalculations.

## 🛠️ Building from Source
1. Install dependencies and build the web assets:
   ```bash
   npm install
   npm run build
   npx cap sync android
   ```
2. Build the Android debug APK:
   ```bash
   cd android && ./gradlew assembleDebug
   ```
   The compiled APK will be output to `android/app/build/outputs/apk/debug/app-debug.apk`.
