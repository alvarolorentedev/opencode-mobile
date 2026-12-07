package app.getopencode.tls

import com.facebook.react.modules.network.OkHttpClientProvider
import java.security.KeyStore
import java.security.cert.X509Certificate
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.atomic.AtomicInteger
import javax.net.ssl.SSLContext
import javax.net.ssl.SSLSocketFactory
import javax.net.ssl.TrustManagerFactory
import javax.net.ssl.X509ExtendedTrustManager
import javax.net.ssl.X509TrustManager
import okhttp3.ConnectionPool

object TrustStore {
  private val anchors = ConcurrentHashMap<String, List<X509Certificate>>()
  private val contexts = ConcurrentHashMap<String, SSLContext>()
  private val system: X509TrustManager = defaultTrustManager()
  private val defaultFactory: SSLSocketFactory = SSLContext.getInstance("TLS").apply { init(null, null, null) }.socketFactory

  private val anchorVersionCounter = AtomicInteger(0)

  @Volatile
  private var anchorVersion: Int = 0

  private var cachedCustomVersion: Int = -1
  private var cachedCustomManager: X509TrustManager? = null
  private val customManagerLock = Any()

  val socketFactory: HostTrustSocketFactory by lazy { HostTrustSocketFactory(defaultFactory) }

  val connectionPool: ConnectionPool = ConnectionPool()

  fun originKey(host: String, port: Int): String {
    val normalized = if (host.contains(':') && !host.startsWith("[")) "[$host]" else host
    return "$normalized:$port"
  }

  fun set(origin: String, certificates: List<X509Certificate>) {
    anchors[origin] = certificates
    contexts.clear()
    anchorVersion = anchorVersionCounter.incrementAndGet()
    evictConnections()
  }

  fun clear(origin: String) {
    anchors.remove(origin)
    contexts.clear()
    anchorVersion = anchorVersionCounter.incrementAndGet()
    evictConnections()
  }

  fun contextFor(origin: String): SSLContext? {
    val certificates = anchors[origin] ?: return null
    if (certificates.isEmpty()) return null
    return contexts.getOrPut(origin) { buildContext(certificates) }
  }

  fun contextForCertificates(certificates: List<X509Certificate>): SSLContext = buildContext(certificates)

  fun systemContext(): SSLContext = SSLContext.getInstance("TLS").apply {
    init(null, arrayOf(HostTrustManager(system, null, emptyList())), null)
  }

  fun allTrustAnchors(): List<X509Certificate> =
    anchors.values.flatten().distinctBy { it.encoded.contentToString() }

  fun combinedTrustManager(): X509TrustManager = combinedManager

  fun defaultSocketFactory(): SSLSocketFactory = defaultFactory

  private val combinedManager: X509ExtendedTrustManager = object : X509ExtendedTrustManager() {
    private fun accept(chain: Array<X509Certificate>, authType: String) {
      try {
        this@TrustStore.system.checkServerTrusted(chain, authType)
        return
      } catch (_: java.security.cert.CertificateException) {
        // Fall through to the imported anchors.
      }
      val currentAnchors = this@TrustStore.allTrustAnchors()
      val custom = if (currentAnchors.isNotEmpty()) this@TrustStore.customTrustManagerForVersion(this@TrustStore.anchorVersion, currentAnchors) else null
      if (custom != null) {
        try {
          custom.checkServerTrusted(chain, authType)
          return
        } catch (_: java.security.cert.CertificateException) {
          // Fall through to an exact leaf anchor match.
        }
      }
      if (chain.isNotEmpty() && currentAnchors.any { it.encoded.contentEquals(chain[0].encoded) }) {
        chain[0].checkValidity()
        return
      }
      throw java.security.cert.CertificateException("Trust anchor for certification path not found.")
    }

    override fun checkClientTrusted(chain: Array<X509Certificate>, authType: String) = this@TrustStore.system.checkClientTrusted(chain, authType)
    override fun checkServerTrusted(chain: Array<X509Certificate>, authType: String) = accept(chain, authType)
    override fun checkClientTrusted(chain: Array<X509Certificate>, authType: String, socket: java.net.Socket?) = this@TrustStore.system.checkClientTrusted(chain, authType)
    override fun checkServerTrusted(chain: Array<X509Certificate>, authType: String, socket: java.net.Socket?) = accept(chain, authType)
    override fun checkClientTrusted(chain: Array<X509Certificate>, authType: String, engine: javax.net.ssl.SSLEngine?) = this@TrustStore.system.checkClientTrusted(chain, authType)
    override fun checkServerTrusted(chain: Array<X509Certificate>, authType: String, engine: javax.net.ssl.SSLEngine?) = accept(chain, authType)
    override fun getAcceptedIssuers(): Array<X509Certificate> {
      val currentAnchors = this@TrustStore.allTrustAnchors()
      val custom = if (currentAnchors.isNotEmpty()) this@TrustStore.customTrustManagerForVersion(this@TrustStore.anchorVersion, currentAnchors) else null
      return this@TrustStore.system.acceptedIssuers + (custom?.acceptedIssuers ?: emptyArray<X509Certificate>())
    }
  }

  private fun buildContext(certificates: List<X509Certificate>): SSLContext {
    val trustManager = HostTrustManager(system, customTrustManager(certificates), certificates)
    return SSLContext.getInstance("TLS").apply {
      init(null, arrayOf(trustManager), null)
    }
  }

  private fun customTrustManager(certificates: List<X509Certificate>): X509TrustManager? {
    if (certificates.isEmpty()) return null
    return try {
      val keyStore = KeyStore.getInstance(KeyStore.getDefaultType())
      keyStore.load(null, null)
      certificates.forEachIndexed { index, certificate ->
        keyStore.setCertificateEntry("opencode-ca-$index", certificate)
      }
      val factory = TrustManagerFactory.getInstance(TrustManagerFactory.getDefaultAlgorithm())
      factory.init(keyStore)
      factory.trustManagers.filterIsInstance<X509TrustManager>().firstOrNull()
    } catch (_: Exception) {
      null
    }
  }

  private fun customTrustManagerForVersion(version: Int, certificates: List<X509Certificate>): X509TrustManager? {
    synchronized(customManagerLock) {
      if (version == cachedCustomVersion) return cachedCustomManager
      val manager = customTrustManager(certificates)
      cachedCustomVersion = version
      cachedCustomManager = manager
      return manager
    }
  }

  private fun defaultTrustManager(): X509TrustManager {
    val factory = TrustManagerFactory.getInstance(TrustManagerFactory.getDefaultAlgorithm())
    factory.init(null as KeyStore?)
    return factory.trustManagers.filterIsInstance<X509TrustManager>().first()
  }

  private fun evictConnections() {
    try {
      OkHttpClientProvider.getOkHttpClient().connectionPool.evictAll()
    } catch (_: Exception) {
      // A client may not exist yet; the next request creates one with the
      // current trust configuration.
    }
    try {
      connectionPool.evictAll()
    } catch (_: Exception) {
      // Shared pool may be unused; ignore.
    }
  }
}
