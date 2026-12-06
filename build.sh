# Install dependencies
npm install

# Build web assets and sync to Android project
npm run android:sync

# Open Android project in Android Studio (optional)
npm run android:open

# Build the APK manually using Gradle
cd android
./gradlew -p android :app:assembleDebug
