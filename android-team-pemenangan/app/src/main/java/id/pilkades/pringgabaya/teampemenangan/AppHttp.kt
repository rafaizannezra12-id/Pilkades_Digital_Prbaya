package id.pilkades.pringgabaya.teampemenangan

import okhttp3.Dns
import okhttp3.OkHttpClient
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.RequestBody.Companion.toRequestBody
import okhttp3.Request
import java.net.InetAddress
import java.net.UnknownHostException
import java.util.concurrent.TimeUnit

/**
 * Resolves API hosts through public DNS-over-HTTPS only.
 * The API hostname remains in the HTTPS URL, preserving TLS SNI and certificate checks.
 * System DNS is deliberately not used as a fallback for API hosts because it may
 * return an intercepted or stale address and silently recreate the connection failure.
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

    private fun query(provider: String, hostname: String, type: String): List<InetAddress> {
        val url = when (provider) {
            "cloudflare" -> "https://cloudflare-dns.com/dns-query?name=$hostname&type=$type"
            else -> "https://dns.google/resolve?name=$hostname&type=$type"
        }
        val request = Request.Builder().url(url)
            .header("Accept", "application/dns-json")
            .build()
        dohClient.newCall(request).execute().use { response ->
            if (!response.isSuccessful) {
                throw UnknownHostException("Resolver $provider: HTTP ${response.code}")
            }
            val json = org.json.JSONObject(response.body?.string().orEmpty())
            val status = json.optInt("Status", 0)
            if (status != 0) throw UnknownHostException("Resolver $provider: DNS status $status")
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

        val addresses = linkedSetOf<InetAddress>()
        val failures = mutableListOf<String>()
        for (provider in listOf("cloudflare", "google")) {
            try {
                addresses.addAll(query(provider, hostname, "A"))
                addresses.addAll(query(provider, hostname, "AAAA"))
            } catch (e: Exception) {
                failures.add("$provider: ${e.message ?: e.javaClass.simpleName}")
            }
        }
        if (addresses.isNotEmpty()) return addresses.toList()

        val detail = failures.joinToString("; ").ifBlank { "kedua resolver tidak memberikan alamat IP" }
        throw UnknownHostException(
            "DNS aman gagal untuk $hostname. $detail. DNS bawaan perangkat tidak digunakan."
        )
    }

    fun post(url: String, payload: org.json.JSONObject, bearer: String, apiKey: String = ""): org.json.JSONObject {
        val body = payload.toString().toRequestBody("application/json; charset=utf-8".toMediaType())
        val requestBuilder = Request.Builder().url(url).post(body)
            .header("Accept", "application/json")
        if (bearer.isNotBlank()) requestBuilder.header("Authorization", "Bearer $bearer")
        if (apiKey.isNotBlank()) requestBuilder.header("apikey", apiKey)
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
