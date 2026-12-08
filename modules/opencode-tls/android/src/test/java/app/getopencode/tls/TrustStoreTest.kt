package app.getopencode.tls

import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Assert.assertEquals
import org.junit.Assert.fail
import org.junit.Before
import org.junit.Test
import java.io.ByteArrayInputStream
import java.security.cert.CertificateFactory
import javax.net.ssl.X509TrustManager

class TrustStoreTest {
  private val pem = """
-----BEGIN CERTIFICATE-----
MIIC9jCCAd6gAwIBAgIUJDbF19mbDGDMr2PeapgwyK2gNnswDQYJKoZIhvcNAQEL
BQAwEjEQMA4GA1UEAwwHVGVzdCBDQTAgFw0yNjEyMDcxNjIxMThaGA8yMTI2MTEx
MzE2MjExOFowEjEQMA4GA1UEAwwHVGVzdCBDQTCCASIwDQYJKoZIhvcNAQEBBQAD
ggEPADCCAQoCggEBAM7Ne8nlaLdHUbmzGnOLnaMB5PP5YPvOwCVdnxd8eM+Ls1oH
qu+OqeP8eOUM7yqrZ2Qmr9Mq+afObe6mEB22gma48S9FX4f12+epm9+DgHtlxmV9
SJVQ518GoZgolYXhqP4GdA/OSVaj5iPTpNjugo2kocdNElbqY/0mzceGOCO0Ymm9
bX9kufvWvLm9K/eWswifOfABbZOMaJx/D+A60NIkXAQlPyU0YcfRpTF7Sn9EBpyI
e/4z50iroQCwOtlYvPJVTmM5gbRkaI4Od5y65JGkgCkyyohtNNGpRLVOkEcCngsd
CZ+1N3pRY3CcejMzn0uheBlJXHp30tDhTDfht90CAwEAAaNCMEAwDwYDVR0TAQH/
BAUwAwEB/zAOBgNVHQ8BAf8EBAMCAQYwHQYDVR0OBBYEFN7dXVc4oOZbB1ytLjCB
4CKPe0W/MA0GCSqGSIb3DQEBCwUAA4IBAQBsR+VrwtWSkhQtwU1eU3v7r7wAuPZ3
9IX1t09FaC5qiq7lrow62Po9eU/91w9Ojno8OVDAhGP8AjOdRnTfzg+XaKQQTpau
rNLSBSG+Y2DaixBTDdo7z2JPQ0k55zKYRSSHsQrp5Msengg+B5TGdXj9P+6Rabcr
pLF0T6Z/8R4z87mrZQOkdjc4HaJ1ccl8arU2u6/DtvRqEtuqoIH93JNTz9SfO11n
6pZLM7ehF9juE3URiU+ntZF90HLSUPw5lOj+lIY9rvuLR9+2ymKgIvnV+uHBxfuQ
nh6i2vTfAocngUP3hziOGFQRbdEnnAeyF1SxWfetP4Rzdwre+qnZRsLO
-----END CERTIFICATE-----
  """.trimIndent()

  private fun cert(): java.security.cert.X509Certificate {
    val factory = CertificateFactory.getInstance("X.509")
    return factory.generateCertificate(ByteArrayInputStream(pem.toByteArray())) as java.security.cert.X509Certificate
  }

  @Before
  fun reset() {
    listOf("example.test:8443", "example.test:9443", "example.test:10443", "other.test:8443").forEach { TrustStore.clear(it) }
  }

  @Test
  fun defaultSystemTrustIsNonEmpty() {
    val issuers = TrustStore.combinedTrustManager().acceptedIssuers
    assertTrue(issuers.isNotEmpty())
  }

  @Test
  fun importedCaAccepted() {
    val origin = "example.test:8443"
    TrustStore.set(origin, listOf(cert()))
    assertNotNull(TrustStore.contextFor(origin))
    TrustStore.combinedTrustManager().checkServerTrusted(arrayOf(cert()), "RSA")
  }

  @Test
  fun crossOriginHasNoDedicatedContext() {
    val origin = "example.test:8443"
    TrustStore.set(origin, listOf(cert()))
    assertNull(TrustStore.contextFor("other.test:8443"))
  }

  @Test
  fun removedCaRejected() {
    val origin = "example.test:9443"
    TrustStore.set(origin, listOf(cert()))
    TrustStore.clear(origin)
    assertNull(TrustStore.contextFor(origin))
    try {
      TrustStore.combinedTrustManager().checkServerTrusted(arrayOf(cert()), "RSA")
      fail("expected rejection")
    } catch (_: Exception) {
      // expected
    }
  }

  @Test
  fun defaultTrustUnchangedAfterSetAndClear() {
    val before = TrustStore.combinedTrustManager().acceptedIssuers.size
    val origin = "example.test:10443"
    TrustStore.set(origin, listOf(cert()))
    val during = TrustStore.combinedTrustManager().acceptedIssuers.size
    assertTrue(during >= before)
    TrustStore.clear(origin)
    val after = TrustStore.combinedTrustManager().acceptedIssuers.size
    assertEquals(before, after)
  }

  @Test
  fun importedCaConfinedToOrigin() {
    val origin = "example.test:8443"
    TrustStore.set(origin, listOf(cert()))
    assertNotNull(TrustStore.contextFor(origin))
    assertNull(TrustStore.contextFor("other.test:8443"))
    TrustStore.clear(origin)
  }

}