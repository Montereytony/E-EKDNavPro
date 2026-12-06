# EKDNavPro for Android

The Android app keeps the web interface and uses a native foreground service to keep GPS and the BLE connection to EKD01 running while the screen is off. Automatic off-route navigation applies to routes calculated by the app; GPX routes are not recalculated automatically. Voice is controlled from the interface button and uses Android's text-to-speech.

## Requirements

- Node.js and npm
- JDK 21
- Android SDK with Android API 36 and Build Tools 36

## Build

From the project folder:

```powershell
npm.cmd install
npm.cmd run android:sync
$env:JAVA_HOME = "C:\path\to\jdk-21"
$env:ANDROID_HOME = "$env:LOCALAPPDATA\Android\Sdk"
.\android\gradlew.bat -p android :app:assembleDebug
```

The debug APK is generated at `android\app\build\outputs\apk\debug\app-debug.apk`.

When starting navigation, grant precise location and notifications. Android will show a persistent notification while the service is active. The route and maps require a connection to be calculated; downloaded vector maps remain available offline within the configured limit.

Building the APK does not replace physical testing: you must check on the phone and with an EKD01 that GPS, BLE instructions, and recalculation keep working with the screen locked. Some manufacturers also apply their own battery restrictions.
