plugins { id("com.android.application"); id("org.jetbrains.kotlin.android") }
val identityApiUrl = providers.gradleProperty("IDENTITY_API_URL").orElse("https://pilkades-pemenangan-identity.rafaizannezra12.workers.dev").get()
val appApiUrl = providers.gradleProperty("MONITOR_API_URL").orElse("https://pilkades-monitor-pemenangan-api.rafaizannezra12.workers.dev").get()
val supabaseAnonKey = providers.gradleProperty("SUPABASE_ANON_KEY").orElse("sb_publishable_kIniJFu7UWBgnfQ3MTX20A_RqKiewbf").get()
android {
    namespace = "id.pilkades.pringgabaya.pemantaupemenangan"
    compileSdk = 35
    defaultConfig {
        applicationId = "id.pilkades.pringgabaya.pemantaupemenangan"
        minSdk = 23
        targetSdk = 35
        versionCode = 2
        versionName = "1.0.1"
        buildConfigField("String", "IDENTITY_API_URL", "\"$identityApiUrl\"")
        buildConfigField("String", "MONITOR_API_URL", "\"$appApiUrl\"")
        buildConfigField("String", "SUPABASE_ANON_KEY", "\"$supabaseAnonKey\"")
    }
    buildFeatures { buildConfig = true }
    buildTypes { debug { applicationIdSuffix = ".debug"; versionNameSuffix = "-debug" }; release { isMinifyEnabled = false } }
    compileOptions { sourceCompatibility = JavaVersion.VERSION_17; targetCompatibility = JavaVersion.VERSION_17 }
    kotlinOptions { jvmTarget = "17" }
}

dependencies {
    implementation("com.squareup.okhttp3:okhttp:4.12.0")
    implementation("com.squareup.okhttp3:okhttp-dnsoverhttps:4.12.0")
}
