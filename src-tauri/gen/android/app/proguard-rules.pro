# Add project specific ProGuard rules here.
# You can control the set of applied configuration files using the
# proguardFiles setting in build.gradle.
#
# For more details, see
#   http://developer.android.com/guide/developing/tools/proguard.html

# If your project uses WebView with JS, uncomment the following
# and specify the fully qualified class name to the JavaScript interface
# class:
#-keepclassmembers class fqcn.of.javascript.interface.for.webview {
#   public *;
#}

# Uncomment this to preserve the line number information for
# debugging stack traces.
#-keepattributes SourceFile,LineNumberTable

# If you keep the line number information, uncomment this to
# hide the original source file name.
#-renamesourcefileattribute SourceFile

# WorkManager + Room: prevent R8 from renaming/stripping reflectively instantiated
# WorkDatabase_Impl and Initializers (used by androidx.startup.InitializationProvider
# and QuranLab cloud DeliveryWorker).
-keep class androidx.work.impl.WorkDatabase { *; }
-keep class androidx.work.impl.WorkDatabase_Impl { *; }
-keep class * extends androidx.room.RoomDatabase {
    public <init>();
}
-keep class * extends androidx.work.ListenableWorker {
    public <init>(android.content.Context, androidx.work.WorkerParameters);
}
-keep class androidx.work.WorkManagerInitializer { *; }
-keep class androidx.startup.** { *; }

# Keep QuranLab TajweedFormer SDK & Matloo Tasmee plugin classes/JNI members intact.
-keep class ai.quranlab.** { *; }
-dontwarn ai.quranlab.**
-keep class com.matloo.tasmee.** { *; }