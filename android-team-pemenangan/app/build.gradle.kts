plugins { id("com.android.application"); id("org.jetbrains.kotlin.android") }

dependencies { implementation("com.squareup.okhttp3:okhttp:4.12.0") }
val identityApiUrl = providers.gradleProperty("IDENTITY_API_URL").orElse("https://ynvxmbxkxqsrwtnrdyhp.supabase.co/functions/v1/login-username").get()
val appApiUrl = providers.gradleProperty("TEAM_API_URL").orElse("https://ynvxmbxkxqsrwtnrdyhp.supabase.co/functions/v1/pemenangan-team-api").get()
val supabaseAnonKey = providers.gradleProperty("SUPABASE_ANON_KEY").orElse("sb_publishable_08YHRSUcnnksORSL-mluzw_MfAtrxJE").get()
android {
    namespace = "id.pilkades.pringgabaya.teampemenangan"
    compileSdk = 35
    defaultConfig {
        applicationId = "id.pilkades.pringgabaya.teampemenangan"
        minSdk = 23
        targetSdk = 35
        versionCode = 1
        versionName = "1.0.0"
        buildConfigField("String", "IDENTITY_API_URL", "\"$identityApiUrl\"")
        buildConfigField("String", "TEAM_API_URL", "\"$appApiUrl\"")
        buildConfigField("String", "SUPABASE_ANON_KEY", "\"$supabaseAnonKey\"")
    }
    buildFeatures { buildConfig = true }
    buildTypes { debug { applicationIdSuffix = ".debug"; versionNameSuffix = "-debug" }; release { isMinifyEnabled = false } }
    compileOptions { sourceCompatibility = JavaVersion.VERSION_17; targetCompatibility = JavaVersion.VERSION_17 }
    kotlinOptions { jvmTarget = "17" }
}
