package app.getopencode.tls

import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import com.facebook.react.modules.network.OkHttpClientProvider
import java.io.IOException
import java.security.KeyStore
import java.security.cert.X509Certificate
import javax.net.ssl.TrustManagerFactory
import javax.net.ssl.X509TrustManager
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer
import okhttp3.tls.HandshakeCertificates
import okhttp3.tls.HeldCertificate
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Assert.fail
import org.junit.Test
import org.junit.runner.RunWith

/**
 * Exercises the production Android trust path with real TLS handshakes:
 * the OkHttp client factory installed by [OpencodeTlsModule] and the
 * origin-scoped anchors in [TrustStore].
 */
@RunWith(AndroidJUnit4::class)
class ExpoFetchTrustInstrumentedTest {
  private val context: android.content.Context
    get() = InstrumentationRegistry.getInstrumentation().targetContext

  @Test
  fun okHttpClientProviderUsesHostTrustSocketFactory() {
    // Another test may have created the cached provider client through
    // TrustStore.evictConnections(); the factory install is what is under test.
    OkHttpClientProvider::class.java.getDeclaredField("client").apply {
      isAccessible = true
      set(null, null)
    }

    OpencodeTlsModule()

    val client = OkHttpClientProvider.createClient(context)
    assertTrue("Expo fetch client must use HostTrustSocketFactory", client.sslSocketFactory is HostTrustSocketFactory)
  }

  @Test
  fun importedCaAppliesToItsOriginOnlyAndIsRemoved() {
    val ca = HeldCertificate.Builder().certificateAuthority(1).commonName("Test CA").build()
    val localhostLeaf = HeldCertificate.Builder()
      .signedBy(ca)
      .commonName("localhost")
      .addSubjectAlternativeName("localhost")
      .build()
    val loopbackLeaf = HeldCertificate.Builder()
      .signedBy(ca)
      .commonName("127.0.0.1")
      .addSubjectAlternativeName("127.0.0.1")
      .build()

    val intendedServer = MockWebServer()
    val otherServer = MockWebServer()
    intendedServer.useHttps(HandshakeCertificates.Builder().heldCertificate(localhostLeaf).build().sslSocketFactory(), false)
    otherServer.useHttps(HandshakeCertificates.Builder().heldCertificate(loopbackLeaf).build().sslSocketFactory(), false)
    intendedServer.enqueue(MockResponse().setResponseCode(200).setBody("ok"))
    otherServer.enqueue(MockResponse().setResponseCode(200).setBody("ok"))
    intendedServer.start()
    otherServer.start()

    val intendedOrigin = "localhost:${intendedServer.port}"
    val otherOrigin = "127.0.0.1:${otherServer.port}"
    val client = productionClient()

    try {
      // Baseline: the private CA is not a system anchor, so the handshake fails.
      assertGetFails(client, "https://$intendedOrigin/")

      // Importing the CA for this origin makes the same request succeed.
      TrustStore.set(intendedOrigin, listOf(ca.certificate))
      assertEquals(200, get(client, "https://$intendedOrigin/").use { it.code })

      // A different origin signed by the same CA is still rejected: anchors
      // are scoped to host:port, not global.
      assertGetFails(client, "https://$otherOrigin/")

      // Removing the CA restores the baseline rejection.
      TrustStore.clear(intendedOrigin)
      assertGetFails(client, "https://$intendedOrigin/")

      // System trust is unchanged: only platform issuers remain and no
      // dedicated context exists for either origin.
      val issuers = TrustStore.combinedTrustManager().acceptedIssuers
      assertEquals(platformIssuers().toSet(), issuers.toSet())
      assertTrue(issuers.none { it.encoded.contentEquals(ca.certificate.encoded) })
      assertNull(TrustStore.contextFor(intendedOrigin))
      assertNull(TrustStore.contextFor(otherOrigin))
    } finally {
      TrustStore.clear(intendedOrigin)
      TrustStore.clear(otherOrigin)
      intendedServer.shutdown()
      otherServer.shutdown()
    }
  }

  private fun productionClient(): OkHttpClient =
    OkHttpClientProvider.createClientBuilder()
      .sslSocketFactory(TrustStore.socketFactory, TrustStore.combinedTrustManager())
      .connectionPool(TrustStore.connectionPool)
      .build()

  private fun get(client: OkHttpClient, url: String) =
    client.newCall(Request.Builder().url(url).build()).execute()

  private fun assertGetFails(client: OkHttpClient, url: String) {
    try {
      get(client, url).use { fail("expected TLS rejection for $url, got ${it.code}") }
    } catch (_: IOException) {
      // Expected: certificate unknown / trust anchor not found.
    }
  }

  private fun platformIssuers(): Set<X509Certificate> {
    val factory = TrustManagerFactory.getInstance(TrustManagerFactory.getDefaultAlgorithm())
    factory.init(null as KeyStore?)
    return factory.trustManagers.filterIsInstance<X509TrustManager>().first().acceptedIssuers.toSet()
  }
}
