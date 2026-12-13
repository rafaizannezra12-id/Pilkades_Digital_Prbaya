package id.pilkades.pringgabaya.teampemenangan

import okhttp3.Dns
import okhttp3.OkHttpClient
import okhttp3.Request
import java.net.InetAddress
import java.net.UnknownHostException
import java.util.concurrent.TimeUnit

/**
 * Resolves application API hosts through public DNS-over-HTTPS.
 * Bootstrap IPs are used only for the two DoH providers; the original
 * hostname remains in the HTTPS URL, preserving TLS SNI and certificate checks.
 */
internal object AppHttp {
    private val cloudflareBootstrap = InetAddress.getByAddress(byteArrayOf(1, 1, 1, 1))
    private val googleBootstrap = InetAddress.getByAddress(byteArrayOf(8, 8, 8, 8))

    private val dohClient = OkHttpClient.Builder()
        .dns(object : Dns {
            override fun lookup(hostname: String): List<InetAddress> =
                when (hostname.lowercase()) {
                    "cloudflare-dns.com" -> listOf(cloudflareBootstrap)
                    "dns.google" -> listOf(googleBootstrap)
                    else -> Dns.SYSTEM.lookup(hostname)
                }
        })
        .connectTimeout(8, TimeUnit.SECONDS)
        .readTimeout(8, TimeUnit.SECONDS)
        .callTimeout(10, TimeUnit.SECONDS)
        .build()

    private val apiClient = OkHttpClient.Builder()
        .dns(object : Dns {
            override fun lookup(hostname: String): List<InetAddress> = resolve(hostname)
        })
        .connectTimeout(15, TimeUnit.SECONDS)
        .readTimeout(30, TimeUnit.SECONDS)
        .callTimeout(40, TimeUnit.SECONDS)
        .retryOnConnectionFailure(true)
        .build()

    private fun query(provider: String, hostname: String, type: String, bootstrap: InetAddress): List<InetAddress> {
        val url = when (provider) {
            "cloudflare" -> "https://cloudflare-dns.com/dns-query?name=$hostname&type=$type"
            else -> "https://dns.google/resolve?name=$hostname&type=$type"
        }
        val request = Request.Builder().url(url)
            .header("Accept", "application/dns-json")
            .build()
        dohClient.newCall(request).execute().use { response ->
            if (!response.isSuccessful) throw UnknownHostException("DNS-over-HTTPS $provider returned HTTP ${response.code}")
            val json = org.json.JSONObject(response.body?.string().orEmpty())
            if (json.optInt("Status", 0) != 0) throw UnknownHostException("DNS lookup failed for $hostname")
            val answers = json.optJSONArray("Answer") ?: return emptyList()
            val expectedType = if (type == "A") 1 else 28
            val result = mutableListOf<InetAddress>()
            for (i in 0 until answers.length()) {
                val answer = answers.optJSONObject(i) ?: continue
                if (answer.optInt("type") != expectedType) continue
                val address = answer.optString("data")
                try { result.add(InetAddress.getByName(address)) } catch (_: Exception) {}
            }
            return result
        }
    }

    private fun resolve(hostname: String): List<InetAddress> {
        if (hostname.equals("cloudflare-dns.com", true)) return listOf(cloudflareBootstrap)
        if (hostname.equals("dns.google", true)) return listOf(googleBootstrap)
        var lastError: Exception? = null
        for ((provider, bootstrap) in listOf("cloudflare" to cloudflareBootstrap, "google" to googleBootstrap)) {
            try {
                val ipv4 = query(provider, hostname, "A", bootstrap)
                if (ipv4.isNotEmpty()) return ipv4
                val ipv6 = query(provider, hostname, "AAAA", bootstrap)
                if (ipv6.isNotEmpty()) return ipv6
            } catch (e: Exception) { lastError = e }
        }
        try {
            val system = Dns.SYSTEM.lookup(hostname)
            if (system.isNotEmpty()) return system
        } catch (e: Exception) { lastError = e }
        throw UnknownHostException("Tidak dapat menemukan alamat server $hostname melalui DNS. ${lastError?.message.orEmpty()}")
    }

    fun post(url: String, payload: org.json.JSONObject, bearer: String): org.json.JSONObject {
        val body = okhttp3.RequestBody.create(
            okhttp3.MediaType.parse("application/json; charset=utf-8"),
            payload.toString()
        )
        val requestBuilder = Request.Builder().url(url).post(body)
            .header("Accept", "application/json")
        if (bearer.isNotBlank()) requestBuilder.header("Authorization", "Bearer $bearer")
        apiClient.newCall(requestBuilder.build()).execute().use { response ->
            val raw = response.body?.string().orEmpty()
            if (!response.isSuccessful) {
                val message = try { org.json.JSONObject(raw).optString("error", "HTTP ${response.code}") }
                    catch (_: Exception) { "HTTP ${response.code}" }
                throw Exception(message)
            }
            val result = org.json.JSONObject(raw)
            if (result.has("error")) throw Exception(result.optString("error"))
            return result
        }
    }
}
